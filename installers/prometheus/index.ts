import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  accessHostPorts,
  check,
  collectHost,
  composeUninstallStep,
  dockerInstallStep,
  domainProxySteps,
  domainProxyUninstallSteps,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/prometheus'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('prometheus.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Prometheus (127.0.0.1:port) ; l’URL externe de Prometheus est configurée pour ce domaine.'),
  sslField('true'),
  sslEmailField(),
  { key: 'port', label: 'Port web de Prometheus', type: 'number', default: '9090', min: 1, max: 65535, group: 'general', help: 'Configuration de base : Prometheus se surveille lui-même. Ajoutez vos cibles dans prometheus.yml.' }
]

const versions: VersionOption[] = [{ value: 'latest', label: 'Image officielle prom/prometheus:latest', detail: 'Dernière image publiée sur Docker Hub' }]

export const prometheusInstaller: InstallerModule = {
  id: 'prometheus',
  softwareId: 'prometheus',
  name: 'Prometheus',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '9090')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (portErr) checks.push(check('Port', false, portErr))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine', false, e))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.port || '9090')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const externalUrl = accessUrl(access, { host: ctx.vps.host, port })
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Prometheus (Docker Compose)',
        description: 'Configuration de base : auto-surveillance de Prometheus',
        env: { NX_BIND_IP: access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0', NX_EXTERNAL_URL: externalUrl },
        script: `mkdir -p '${DIR}/data'
chown -R 65534:65534 '${DIR}/data'
cat > '${DIR}/prometheus.yml' <<'NXCONF'
global:
  scrape_interval: 15s
scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets: ['localhost:9090']
NXCONF
cat > '${DIR}/docker-compose.yml' <<'NXCOMPOSE'
services:
  prometheus:
    image: prom/prometheus:latest
    container_name: nx-prometheus
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:9090"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./data:/prometheus
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.path=/prometheus'
      - '--web.enable-lifecycle'
      - '--web.external-url=\${NX_EXTERNAL_URL}'
NXCOMPOSE
cat > '${DIR}/.env' <<NXENV
NX_PORT=$NX_PORT
NX_BIND_IP=$NX_BIND_IP
NX_EXTERNAL_URL=$NX_EXTERNAL_URL
NXENV
chmod 600 '${DIR}/.env'
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' pull
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' up -d --remove-orphans
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps
`,
        verify: `test -s '${DIR}/prometheus.yml' && docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’API Prometheus',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 5 http://127.0.0.1:$NX_PORT/-/ready 2>/dev/null | grep -q Ready; then
    echo "Prometheus est prêt."
    break
  fi
  if [ "$i" = "10" ]; then echo "Prometheus n'est pas prêt après 20 secondes." >&2; exit 1; fi
  sleep 2
done
`,
        verify: 'echo "Prometheus opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-prometheus', upstream: 'http://127.0.0.1:$NX_PORT' }))
    const url = externalUrl
    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url,
          adminUrl: `${url}/targets`,
          version: 'latest',
          notes: [
            `Configuration : ${DIR}/prometheus.yml — données : ${DIR}/data.`,
            'Prometheus n’a pas d’authentification intégrée : limitez l’accès par pare-feu ou placez-le derrière un proxy avec authentification.',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} Nginx relaie vers 127.0.0.1:${port}.`
              : 'Accès direct par IP et port. Pour un accès HTTPS par sous-domaine, choisissez le mode « Sous-domaine ou domaine ».'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '9090')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 9090
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/-/ready')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "READY=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/-/ready 2>/dev/null || true)"; echo "VERSION=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/api/v1/status/buildinfo 2>/dev/null || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const ready = /Ready/.test(vals.READY ?? '')
    const version = vals.VERSION?.match(/"version":"([^"]+)"/)?.[1]
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API Prometheus prête', status: ready ? ('ok' as const) : ('error' as const), detail: vals.READY || 'Aucune réponse' }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, '200')
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '9090'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: `${url}/targets`,
      version: verify?.version ?? 'latest',
      notes: ['Ajoutez vos cibles de collecte dans prometheus.yml, puis rechargez le service.']
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-prometheus')]
  }
}

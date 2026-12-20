import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/prometheus'

const fields: ParamField[] = [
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
    const port = Number(ctx.params.port || '9090')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const port = Number(ctx.params.port || '9090')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    return {
      steps: [
        dockerInstallStep(),
        {
          id: 'deploy',
          title: 'Déploiement de Prometheus (Docker Compose)',
          description: 'Configuration de base : auto-surveillance de Prometheus',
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
      - "\${NX_PORT}:9090"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./data:/prometheus
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.path=/prometheus'
      - '--web.enable-lifecycle'
NXCOMPOSE
cat > '${DIR}/.env' <<NXENV
NX_PORT=$NX_PORT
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
      ],
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${port}`,
          adminUrl: `http://${ctx.vps.host}:${port}/targets`,
          version: 'latest',
          notes: [
            `Configuration : ${DIR}/prometheus.yml — données : ${DIR}/data.`,
            'Prometheus n’a pas d’authentification intégrée : limitez l’accès par pare-feu ou placez-le derrière un proxy avec authentification.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const port = Number(ctx.params.port || '9090')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "READY=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/-/ready 2>/dev/null || true)"; echo "VERSION=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/api/v1/status/buildinfo 2>/dev/null || true)"`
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
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.port || '9090'
    return {
      url: `http://${ctx.vps.host}:${port}`,
      adminUrl: `http://${ctx.vps.host}:${port}/targets`,
      version: verify?.version ?? 'latest',
      notes: ['Ajoutez vos cibles de collecte dans prometheus.yml, puis rechargez le service.']
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

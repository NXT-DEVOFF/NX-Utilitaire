import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  accessHostPorts,
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  domainProxySteps,
  domainProxyUninstallSteps,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/beszel'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('beszel.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers le hub Beszel (127.0.0.1:port).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port web du hub Beszel',
    type: 'number',
    default: '8090',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Créez le compte administrateur à la première connexion à l’interface.'
  }
]

// Official hub compose (henrygd/beszel — supplemental/docker/hub/docker-compose.yml).
const COMPOSE = `services:
  beszel:
    image: henrygd/beszel:latest
    container_name: nx-beszel
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:8090"
    volumes:
      - ./beszel_data:/beszel_data`

export const beszelInstaller: InstallerModule = {
  id: 'beszel',
  softwareId: 'beszel',
  name: 'Beszel',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image officielle henrygd/beszel:latest',
        detail: 'Hub Beszel — dernière version publiée par l’éditeur'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '8090')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      recRamMb: 512,
      minDiskGb: 1,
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
    const port = Number(p.port || '8090')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement du hub Beszel (Docker Compose)',
        description: 'Image officielle henrygd/beszel, données persistantes dans ./beszel_data',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: ['NX_PORT=$NX_PORT', 'NX_BIND_IP=$NX_BIND_IP']
        }),
        env: { NX_BIND_IP: access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0' },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’API de santé',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
CODE=000
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_PORT/api/health" || true)
  if [ "$CODE" = "200" ]; then break; fi
  sleep 2
done
if [ "$CODE" != "200" ]; then echo "Le hub Beszel ne répond pas après 60 secondes (code $CODE)." >&2; exit 1; fi
echo "Hub Beszel prêt sur le port $NX_PORT."
`,
        verify: 'echo "Beszel opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-beszel', upstream: 'http://127.0.0.1:$NX_PORT' }))
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url,
          adminUrl: url,
          version: 'latest',
          notes: [
            'Créez le compte administrateur à la première connexion à l’interface web.',
            'Pour superviser ce VPS : dans le hub, cliquez sur « Add System », copiez la commande/configuration de l’agent proposée (clé publique et jeton générés par le hub) et exécutez-la, ou connectez-vous par SSH depuis le hub.',
            `Données persistantes : ${DIR}/beszel_data.`,
            'Le hub seul ne collecte aucune métrique tant qu’aucun système (agent) n’est ajouté.',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} Nginx relaie vers 127.0.0.1:${port}.`
              : 'Accès direct par IP et port. Pour un accès HTTPS par sous-domaine, choisissez le mode « Sous-domaine ou domaine ».'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '8090')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 8090
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HCODES=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${port}/api/health || true)"; echo "HEALTH=$(curl -fsS --max-time 10 http://127.0.0.1:${port}/api/health 2>/dev/null | tr -d '\\n\\r' || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${port}/ || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const healthOk = vals.HCODES === '200'
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const version = (vals.HEALTH ?? '').match(/"version"\s*:\s*"([^"]+)"/)?.[1]
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API de santé (/api/health)', status: healthOk ? ('ok' as const) : ('error' as const), detail: vals.HEALTH || `HTTP ${vals.HCODES}` },
      { label: `Interface web (port ${port})`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '8090'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: url,
      version: verify?.version ?? 'latest',
      notes: ['Créez le compte administrateur à la première connexion. Ajoutez ensuite un système (agent) depuis l’interface pour collecter les métriques.']
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-beszel')]
  }
}

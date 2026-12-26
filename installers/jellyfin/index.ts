import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  accessHostPorts,
  certbotDeleteStep,
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  domainProxySteps,
  domainProxyUninstallSteps,
  evaluateHost,
  httpCodeSnippet,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/jellyfin'
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('jellyfin.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Jellyfin (127.0.0.1:port).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port web de Jellyfin',
    type: 'number',
    default: '8096',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Configurez le compte administrateur et les bibliothèques multimédias à la première connexion.'
  }
]

const versions: VersionOption[] = [
  { value: 'latest', label: 'Image officielle jellyfin/jellyfin:latest', detail: 'Dernière version stable publiée par l’équipe Jellyfin' }
]

// Official Jellyfin image: configuration, cache and media directories are persisted in /opt/jellyfin.
const COMPOSE = `services:
  jellyfin:
    image: jellyfin/jellyfin:latest
    container_name: nx-jellyfin
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:8096"
    volumes:
      - ./config:/config
      - ./cache:/cache
      - ./media:/media`

export const jellyfinInstaller: InstallerModule = {
  id: 'jellyfin',
  softwareId: 'jellyfin',
  name: 'Jellyfin',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '8096')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      recRamMb: 1024,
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
    const port = Number(p.port || '8096')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Jellyfin (Docker Compose)',
        description: 'Image officielle jellyfin/jellyfin, données persistantes dans ./config, ./cache et ./media',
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
        title: 'Vérification du conteneur et de l’accès web',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
# /health répond 200 pendant le démarrage (état « Degraded ») : attendre aussi l’interface web,
# qui ne répond qu’une fois les migrations et l’initialisation terminées.
${httpCodeSnippet('http://127.0.0.1:$NX_PORT/', '200|301|302|303|307|308', 40, 3)}${httpCodeSnippet('http://127.0.0.1:$NX_PORT/health', '200', 20, 3)}echo "Jellyfin répond sur le port $NX_PORT."
`,
        verify: 'echo "Jellyfin opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-jellyfin', upstream: 'http://127.0.0.1:$NX_PORT' }))
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        uninstallable: true,
        result: {
          url,
          adminUrl: url,
          version: ctx.version || 'latest',
          notes: [
            'Configurez le compte administrateur à la première connexion (assistant de démarrage Jellyfin).',
            `Déposez vos médias dans ${DIR}/media (monté sur /media dans le conteneur).`,
            `Données persistantes : ${DIR}/config et ${DIR}/cache.`
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '8096')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 8096
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HCODES=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/health || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const healthOk = vals.HCODES === '200'
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API de santé (/health)', status: healthOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HCODES}` },
      { label: 'Interface web', status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP} (port ${port})` }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, HTTP_OK)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version || 'latest' }
  },

  getResultSummary(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '8096'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: url,
      version: ctx.version || 'latest',
      notes: [
        'Configurez le compte administrateur à la première connexion (assistant de démarrage Jellyfin).',
        `Déposez vos médias dans ${DIR}/media (monté sur /media dans le conteneur).`
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const steps: PlanStep[] = [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-jellyfin')]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

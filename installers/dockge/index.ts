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

const DIR = '/opt/dockge'
const STACKS_DIR = '/opt/stacks'
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('dockge.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Dockge (127.0.0.1:port).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port web de Dockge',
    type: 'number',
    default: '5001',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Créez le compte administrateur à la première connexion à l’interface.'
  }
]

const versions: VersionOption[] = [
  { value: 'stable', label: 'Canal stable 1.x — image officielle louislam/dockge:1', detail: 'Tag officiel « 1 » publié sur Docker Hub' }
]

// Official Dockge compose (louislam/dockge) with the default stacks directory.
const COMPOSE = `services:
  dockge:
    image: louislam/dockge:1
    container_name: nx-dockge
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:5001"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/app/data
      - /opt/stacks:/opt/stacks
    environment:
      - DOCKGE_STACKS_DIR=/opt/stacks`

export const dockgeInstaller: InstallerModule = {
  id: 'dockge',
  softwareId: 'dockge',
  name: 'Dockge',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '5001')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      recRamMb: 512,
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
    const port = Number(p.port || '5001')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Dockge (Docker Compose)',
        description: 'Image officielle louislam/dockge:1, données persistantes dans ./data et piles dans /opt/stacks',
        script: `mkdir -p '${STACKS_DIR}'\n` + composeDeployScript({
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
${httpCodeSnippet('http://127.0.0.1:$NX_PORT/', HTTP_OK)}echo "Dockge répond sur le port $NX_PORT."
`,
        verify: 'echo "Dockge opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-dockge', upstream: 'http://127.0.0.1:$NX_PORT' }))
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
          version: ctx.version || 'stable',
          notes: [
            'Créez le compte administrateur à la première connexion à l’interface.',
            'Dockge monte le socket Docker de l’hôte : son compte administrateur dispose de droits équivalents à root sur le VPS.',
            `Données Dockge : ${DIR}/data. Vos piles Compose sont enregistrées dans ${STACKS_DIR} et conservées à la désinstallation.`,
            `Pour gérer une pile existante, déposez son fichier compose.yaml dans ${STACKS_DIR}/<nom>/.`
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '5001')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 5001
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'Interface web', status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP} (port ${port})` }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, HTTP_OK)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version || 'stable' }
  },

  getResultSummary(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '5001'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: url,
      version: ctx.version || 'stable',
      notes: [
        'Créez le compte administrateur à la première connexion à l’interface.',
        'Dockge monte le socket Docker de l’hôte : son compte administrateur dispose de droits équivalents à root sur le VPS.',
        `Données Dockge : ${DIR}/data. Vos piles Compose sont enregistrées dans ${STACKS_DIR} et conservées à la désinstallation.`
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const steps: PlanStep[] = [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-dockge')]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  httpCodeSnippet,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/uptime-kuma'
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  { key: 'port', label: 'Port web d’Uptime Kuma', type: 'number', default: '3001', min: 1, max: 65535, group: 'general', help: 'Créez le compte administrateur à la première connexion à l’interface.' }
]

const versions: VersionOption[] = [
  { value: 'stable', label: 'Canal stable 1.x — image officielle louislam/uptime-kuma:1', detail: 'Tag officiel « 1 » publié sur Docker Hub' }
]

const COMPOSE = `services:
  uptime-kuma:
    image: louislam/uptime-kuma:1
    container_name: nx-uptime-kuma
    restart: unless-stopped
    ports:
      - "\${NX_PORT}:3001"
    volumes:
      - ./data:/app/data`

export const uptimeKumaInstaller: InstallerModule = {
  id: 'uptime-kuma',
  softwareId: 'uptime-kuma',
  name: 'Uptime Kuma',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const port = Number(ctx.params.port || '3001')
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
    const port = Number(ctx.params.port || '3001')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    return {
      steps: [
        dockerInstallStep(),
        {
          id: 'deploy',
          title: 'Déploiement d’Uptime Kuma (Docker Compose)',
          script: composeDeployScript({ dir: DIR, composeYaml: COMPOSE, envLines: ['NX_PORT=$NX_PORT'] }),
          verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
        },
        {
          id: 'verify',
          title: 'Vérification du conteneur et de l’accès web',
          script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
${httpCodeSnippet('http://127.0.0.1:$NX_PORT/', HTTP_OK)}echo "Uptime Kuma répond sur le port $NX_PORT."
`,
          verify: 'echo "Uptime Kuma opérationnel"'
        }
      ],
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${port}`,
          adminUrl: `http://${ctx.vps.host}:${port}`,
          version: '1.x (stable)',
          notes: [
            'Créez le compte administrateur à la première connexion à l’interface web.',
            `Données persistantes : ${DIR}/data (base SQLite, monitors).`,
            'Pour un accès HTTPS, placez Uptime Kuma derrière Nginx Proxy Manager.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const port = Number(ctx.params.port || '3001')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: `Interface web (port ${port})`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext) {
    const port = ctx.params.port || '3001'
    return { url: `http://${ctx.vps.host}:${port}`, adminUrl: `http://${ctx.vps.host}:${port}`, version: '1.x (stable)', notes: ['Créez le compte administrateur à la première connexion.'] }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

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

const DIR = '/opt/portainer'
const HTTP_OK = '200|301|302|303|307|308|401|403'

const fields: ParamField[] = [
  { key: 'port', label: 'Port HTTPS de Portainer', type: 'number', default: '9443', min: 1, max: 65535, group: 'general', help: 'L’interface officielle Portainer CE utilise HTTPS sur 9443. Le compte administrateur se crée à la première connexion (dans les 5 minutes suivant le démarrage).' }
]

const versions: VersionOption[] = [{ value: 'latest', label: 'Image officielle portainer/portainer-ce:latest', detail: 'Dernière image publiée sur Docker Hub' }]

const COMPOSE = `services:
  portainer:
    image: portainer/portainer-ce:latest
    container_name: nx-portainer
    restart: unless-stopped
    ports:
      - "\${NX_PORT}:9443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - portainer_data:/data
volumes:
  portainer_data:`

export const portainerInstaller: InstallerModule = {
  id: 'portainer',
  softwareId: 'portainer',
  name: 'Portainer CE',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const port = Number(ctx.params.port || '9443')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      minDiskGb: 4,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const port = Number(ctx.params.port || '9443')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    return {
      steps: [
        dockerInstallStep(),
        {
          id: 'deploy',
          title: 'Déploiement de Portainer CE (Docker Compose)',
          script: composeDeployScript({ dir: DIR, composeYaml: COMPOSE, envLines: ['NX_PORT=$NX_PORT'] }),
          verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
        },
        {
          id: 'verify',
          title: 'Vérification du conteneur et de l’accès HTTPS',
          script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
${httpCodeSnippet('-k https://127.0.0.1:$NX_PORT/', HTTP_OK)}echo "Portainer répond sur le port $NX_PORT."
`,
          verify: 'echo "Portainer opérationnel"'
        }
      ],
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `https://${ctx.vps.host}:${port}`,
          adminUrl: `https://${ctx.vps.host}:${port}`,
          version: 'latest',
          notes: [
            'Ouvrez l’URL dans votre navigateur et créez le compte administrateur lors de la première connexion (dans les 5 minutes suivant le démarrage).',
            'En cas de délai dépassé : redémarrez le conteneur avec « docker restart nx-portainer » depuis la page Services.',
            'Le certificat est auto-signé : votre navigateur affichera un avertissement de sécurité.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const port = Number(ctx.params.port || '9443')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -k -s -o /dev/null -w '%{http_code}' --max-time 15 https://127.0.0.1:${port}/ || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|303|307|308|401|403)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: `Interface HTTPS (port ${port})`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext) {
    const port = ctx.params.port || '9443'
    return {
      url: `https://${ctx.vps.host}:${port}`,
      adminUrl: `https://${ctx.vps.host}:${port}`,
      version: 'latest',
      notes: ['Créez le compte administrateur à la première connexion.']
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

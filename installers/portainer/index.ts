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
  httpCodeSnippet,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validatePort } from '../../src/shared/validators'

const DIR = '/opt/portainer'
const HTTP_OK = '200|301|302|303|307|308|401|403'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP sur le port HTTPS 9443 (certificat auto-signé), ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('portainer.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Portainer (https://127.0.0.1:port).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port HTTPS de Portainer',
    type: 'number',
    default: '9443',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'L’interface officielle Portainer CE utilise HTTPS sur 9443. En mode sous-domaine, le port n’est publié que sur 127.0.0.1 pour Nginx. Le compte administrateur se crée à la première connexion (dans les 5 minutes suivant le démarrage).'
  }
]

const versions: VersionOption[] = [{ value: 'latest', label: 'Image officielle portainer/portainer-ce:latest', detail: 'Dernière image publiée sur Docker Hub' }]

const COMPOSE = `services:
  portainer:
    image: portainer/portainer-ce:latest
    container_name: nx-portainer
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:9443"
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
    const p = ctx.params
    const port = Number(p.port || '9443')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      minDiskGb: 4,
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
    const port = Number(p.port || '9443')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Portainer CE (Docker Compose)',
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
        title: 'Vérification du conteneur et de l’accès HTTPS',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
${httpCodeSnippet('-k https://127.0.0.1:$NX_PORT/', HTTP_OK)}echo "Portainer répond sur le port $NX_PORT."
`,
        verify: 'echo "Portainer opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-portainer', upstream: 'https://127.0.0.1:$NX_PORT', selfSignedUpstream: true }))
    const url = accessUrl(access, { host: ctx.vps.host, port, sslInIp: true })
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
            'Ouvrez l’URL dans votre navigateur et créez le compte administrateur lors de la première connexion (dans les 5 minutes suivant le démarrage).',
            'En cas de délai dépassé : redémarrez le conteneur avec « docker restart nx-portainer » depuis la page Services.',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} Nginx relaie vers Portainer (https://127.0.0.1:${port}, certificat auto-signé côté amont).`
              : 'Accès direct en HTTPS sur le port 9443 : le certificat est auto-signé, votre navigateur affichera un avertissement de sécurité.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '9443')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 9443
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -k -s -o /dev/null -w '%{http_code}' --max-time 15 https://127.0.0.1:${port}/ || true)"${webOut}`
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
    const domainCheck = domainAccessCheck(access, vals.WEB, HTTP_OK)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '9443'
    const url = accessUrl(access, { host: ctx.vps.host, port, sslInIp: true })
    return {
      url,
      adminUrl: url,
      version: 'latest',
      notes: ['Créez le compte administrateur à la première connexion.']
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-portainer')]
  }
}

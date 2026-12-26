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

const DIR = '/opt/n8n'
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('n8n.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers n8n (127.0.0.1:port).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port web de n8n',
    type: 'number',
    default: '5678',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Créez le compte propriétaire à la première connexion à l’interface.'
  }
]

const versions: VersionOption[] = [
  { value: 'latest', label: 'Image officielle docker.n8n.io/n8nio/n8n:latest', detail: 'Dernière version stable publiée par n8n' }
]

// Official n8n image with persistent /home/node/.n8n data. The public host and protocol
// follow the chosen access mode so that webhooks and the editor work behind Nginx or by IP.
const COMPOSE = `services:
  n8n:
    image: docker.n8n.io/n8nio/n8n:latest
    container_name: nx-n8n
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:5678"
    environment:
      - N8N_HOST=\${NX_N8N_HOST}
      - N8N_PORT=5678
      - N8N_PROTOCOL=\${NX_N8N_PROTOCOL}
      - N8N_SECURE_COOKIE=\${NX_N8N_SECURE_COOKIE}
      - WEBHOOK_URL=\${NX_N8N_WEBHOOK_URL}
    volumes:
      - ./n8n_data:/home/node/.n8n`

export const n8nInstaller: InstallerModule = {
  id: 'n8n',
  softwareId: 'n8n',
  name: 'n8n',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '5678')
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
    const port = Number(p.port || '5678')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const useSsl = access.mode === 'domain' && access.ssl
    const publicHost = access.mode === 'domain' ? access.domain : ctx.vps.host
    const protocol = useSsl ? 'https' : 'http'
    // Behind Nginx the public URL uses the default port; in direct IP mode the webhook URL keeps the exposed port.
    const webhookUrl = access.mode === 'domain' ? `${protocol}://${publicHost}/` : `${protocol}://${publicHost}:${port}/`
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de n8n (Docker Compose)',
        description: 'Image officielle docker.n8n.io/n8nio/n8n, données persistantes dans ./n8n_data',
        // The official image runs as node (UID/GID 1000): pre-create the bind mount with the right owner.
        script: `mkdir -p '${DIR}/n8n_data'\nchown -R 1000:1000 '${DIR}/n8n_data'\nchmod 700 '${DIR}/n8n_data'\n` + composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: [
            'NX_PORT=$NX_PORT',
            'NX_BIND_IP=$NX_BIND_IP',
            'NX_N8N_HOST=$NX_N8N_HOST',
            'NX_N8N_PROTOCOL=$NX_N8N_PROTOCOL',
            'NX_N8N_SECURE_COOKIE=$NX_N8N_SECURE_COOKIE',
            'NX_N8N_WEBHOOK_URL=$NX_N8N_WEBHOOK_URL'
          ]
        }),
        env: {
          NX_BIND_IP: access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0',
          NX_N8N_HOST: publicHost,
          NX_N8N_PROTOCOL: protocol,
          NX_N8N_SECURE_COOKIE: useSsl ? 'true' : 'false',
          NX_N8N_WEBHOOK_URL: webhookUrl
        },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’accès web',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
${httpCodeSnippet('http://127.0.0.1:$NX_PORT/healthz', '200', 30, 3)}echo "n8n répond sur le port $NX_PORT."
`,
        verify: 'echo "n8n opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-n8n', upstream: 'http://127.0.0.1:$NX_PORT' }))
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
            'Créez le compte propriétaire à la première connexion à l’interface.',
            `Données persistantes : ${DIR}/n8n_data (workflows, identifiants chiffrés, base SQLite).`,
            'L’URL des webhooks est configurée automatiquement pour le domaine ou l’adresse IP choisie.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '5678')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 5678
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HCODES=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/healthz || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ || true)"${webOut}`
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
      { label: 'API de santé (/healthz)', status: healthOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HCODES}` },
      { label: 'Interface web', status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP} (port ${port})` }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, HTTP_OK)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version || 'latest' }
  },

  getResultSummary(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '5678'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: url,
      version: ctx.version || 'latest',
      notes: [
        'Créez le compte propriétaire à la première connexion à l’interface.',
        `Données persistantes : ${DIR}/n8n_data (workflows, identifiants chiffrés, base SQLite).`
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const steps: PlanStep[] = [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-n8n')]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

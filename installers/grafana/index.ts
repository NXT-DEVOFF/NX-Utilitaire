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
import { validateComposeSecret, validatePort } from '../../src/shared/validators'

const DIR = '/opt/grafana'
const USER_RE = /^[A-Za-z0-9._-]{1,40}$/

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('grafana.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Grafana (127.0.0.1:port) ; l’URL racine de Grafana est configurée pour ce domaine.'),
  sslField('true'),
  sslEmailField(),
  { key: 'port', label: 'Port web de Grafana', type: 'number', default: '3000', min: 1, max: 65535, group: 'general' },
  { key: 'admin_user', label: 'Utilisateur administrateur', type: 'text', default: 'admin', required: true, group: 'access', help: 'Lettres, chiffres et . _ - uniquement (40 caractères max).' },
  { key: 'admin_password', label: 'Mot de passe administrateur', type: 'password', secret: true, required: true, group: 'access', validate: 'compose_secret', help: 'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Appliqué à la première initialisation.' }
]

const versions: VersionOption[] = [{ value: 'latest', label: 'Image officielle grafana/grafana-oss:latest', detail: 'Dernière image publiée sur Docker Hub' }]

const COMPOSE = `services:
  grafana:
    image: grafana/grafana-oss:latest
    container_name: nx-grafana
    restart: unless-stopped
    ports:
      - "\${NX_BIND_IP}:\${NX_PORT}:3000"
    environment:
      GF_SECURITY_ADMIN_USER: "\${GF_USER}"
      GF_SECURITY_ADMIN_PASSWORD: "\${GF_PASSWORD}"
      GF_USERS_ALLOW_SIGN_UP: "false"
      GF_SERVER_ROOT_URL: "\${NX_ROOT_URL}"
    volumes:
      - ./data:/var/lib/grafana`

export const grafanaInstaller: InstallerModule = {
  id: 'grafana',
  softwareId: 'grafana',
  name: 'Grafana',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '3000')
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
    checks.push(check('Utilisateur administrateur', USER_RE.test(p.admin_user ?? 'admin'), USER_RE.test(p.admin_user ?? 'admin') ? p.admin_user : 'Format invalide.'))
    const ep = validateComposeSecret(p.admin_password ?? '')
    checks.push(check('Mot de passe administrateur', !ep, ep ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.port || '3000')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const user = p.admin_user || 'admin'
    if (!USER_RE.test(user)) throw new Error('Utilisateur administrateur invalide.')
    const ep = validateComposeSecret(p.admin_password ?? '')
    if (ep) throw new Error(ep)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const rootUrl = accessUrl(access, { host: ctx.vps.host, port, trailingSlash: true })
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'datadir',
        title: 'Préparation du répertoire de données Grafana',
        description: 'L’image officielle Grafana s’exécute avec l’utilisateur 472 ; le répertoire monté doit lui appartenir.',
        script: `mkdir -p '${DIR}/data'\nchown -R 472:0 '${DIR}/data'\n`,
        verify: `[ -d '${DIR}/data' ] && stat -c 'propriétaire %u:%g' '${DIR}/data'`
      },
      {
        id: 'deploy',
        title: 'Déploiement de Grafana (Docker Compose)',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: ['NX_PORT=$NX_PORT', 'NX_BIND_IP=$NX_BIND_IP', 'NX_ROOT_URL=$NX_ROOT_URL', 'GF_USER=$NX_ADMIN_USER', 'GF_PASSWORD=$NX_ADMIN_PASSWORD']
        }),
        env: { NX_ROOT_URL: rootUrl, NX_BIND_IP: access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0' },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’API de santé',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
_HEALTH=""
for i in $(seq 1 60); do
  _HEALTH=$(curl -fsS --max-time 15 "http://127.0.0.1:$NX_PORT/api/health" 2>/dev/null || true)
  if printf '%s' "$_HEALTH" | grep -Eq '"database"[[:space:]]*:[[:space:]]*"ok"'; then
    echo "Base Grafana prête."
    break
  fi
  if [ "$i" = "60" ]; then echo "Grafana non prête après 180 secondes (réponse : \${_HEALTH:-aucune})." >&2; exit 1; fi
  sleep 3
done
echo "Grafana opérationnel."
`,
        verify: 'echo "Grafana opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-grafana', upstream: 'http://127.0.0.1:$NX_PORT' }))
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
          adminUrl: `${url}/login`,
          username: user,
          version: 'latest',
          notes: [
            `Utilisateur : ${user}. Le mot de passe est celui saisi dans le formulaire (appliqué à la première initialisation de la base).`,
            `Données persistantes : ${DIR}/data.`,
            'Les inscriptions publiques sont désactivées (GF_USERS_ALLOW_SIGN_UP=false).',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} Nginx relaie vers 127.0.0.1:${port}.`
              : 'Accès direct par IP et port. Pour un accès HTTPS par sous-domaine, choisissez le mode « Sous-domaine ou domaine ».'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '3000')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 3000
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/login')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HEALTH=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/api/health 2>/dev/null | tr -d '\\n\\r' || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const health = vals.HEALTH ?? ''
    // Grafana 13 returns a pretty-printed JSON body: accept spaces and line breaks around ":".
    const okDb = /"database"\s*:\s*"ok"/.test(health)
    const version = health.match(/"version"\s*:\s*"([^"]+)"/)?.[1]
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'Santé Grafana (base de données)', status: okDb ? ('ok' as const) : ('error' as const), detail: health || 'Aucune réponse' }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, '200')
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'ip')
    const port = ctx.params.port || '3000'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: `${url}/login`,
      username: ctx.params.admin_user || 'admin',
      version: verify?.version ?? 'latest',
      notes: ['Le mot de passe administrateur est celui saisi lors de l’installation (jamais journalisé).']
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-grafana')]
  }
}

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
import { accessModeField, accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField, urlHost } from '../../src/shared/access'
import { validateComposeSecret, validatePort } from '../../src/shared/validators'

const DIR = '/opt/silo'
// Pinned official release tag documented on silo.pgsty.com (component versions page, December 2026).
const SILO_VERSION = 'RELEASE.2026-12-16T00-00-00Z'
const VERSION_RE = /^RELEASE\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/
const USER_RE = /^[A-Za-z0-9_.-]{3,32}$/
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port pour la console web, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif). L’API S3 reste joignable sur l’adresse IP du VPS.'),
  domainField('silo.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers la console web Silo (127.0.0.1:port console). L’API S3 garde son adresse IP et son port.'),
  sslField('true'),
  sslEmailField(),
  { key: 'api_port', label: 'Port de l’API S3', type: 'number', default: '9000', min: 1, max: 65535, group: 'general' },
  { key: 'console_port', label: 'Port de la console web', type: 'number', default: '9001', min: 1, max: 65535, group: 'general' },
  {
    key: 'root_user',
    label: 'Compte administrateur (racine S3)',
    type: 'text',
    default: 'silo-admin',
    required: true,
    group: 'access',
    help: 'Lettres, chiffres et . _ - (3 à 32 caractères). Variable officielle MINIO_ROOT_USER.'
  },
  {
    key: 'root_password',
    label: 'Mot de passe administrateur (racine S3)',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Variable officielle MINIO_ROOT_PASSWORD, jamais journalisé.'
  }
]

export const siloInstaller: InstallerModule = {
  id: 'silo',
  softwareId: 'silo',
  name: 'Silo (stockage S3)',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: SILO_VERSION,
        label: `Silo ${SILO_VERSION} — image officielle docker.io/pgsty/silo`,
        detail: 'Release épinglée de Silo, fork communautaire maintenu de MinIO (API S3, console web, variables MINIO_*)'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const apiPort = Number(p.api_port || '9000')
    const consolePort = Number(p.console_port || '9001')
    const errs = [validatePort(apiPort), validatePort(consolePort)].filter(Boolean) as string[]
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, errs.length ? [] : [apiPort, consolePort])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (errs.length) checks.push(check('Ports', false, errs[0]))
    else if (apiPort === consolePort) checks.push(check('Ports', false, 'Les ports de l’API S3 et de la console doivent être différents.'))
    else checks.push(check('Ports choisis', true, `API S3 ${apiPort}, console ${consolePort}`))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine', false, e))
    checks.push(check('Compte administrateur', USER_RE.test(p.root_user ?? 'silo-admin'), USER_RE.test(p.root_user ?? 'silo-admin') ? p.root_user : 'Format invalide (3 à 32 caractères).'))
    const ep = validateComposeSecret(p.root_password ?? '')
    checks.push(check('Mot de passe administrateur', !ep, ep ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const version = ctx.version
    if (!VERSION_RE.test(version)) throw new Error('Version Silo invalide.')
    const apiPort = Number(p.api_port || '9000')
    const consolePort = Number(p.console_port || '9001')
    const e1 = validatePort(apiPort) ?? validatePort(consolePort)
    if (e1) throw new Error(e1)
    if (apiPort === consolePort) throw new Error('Les ports de l’API S3 et de la console doivent être différents.')
    const user = p.root_user || 'silo-admin'
    if (!USER_RE.test(user)) throw new Error('Compte administrateur invalide (3 à 32 caractères : lettres, chiffres, . _ -).')
    const ep = validateComposeSecret(p.root_password ?? '')
    if (ep) throw new Error(ep)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])

    const compose = `services:
  silo:
    image: docker.io/pgsty/silo:${version}
    container_name: nx-silo
    restart: unless-stopped
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: "\${NX_ROOT_USER}"
      MINIO_ROOT_PASSWORD: "\${NX_ROOT_PASSWORD}"
    ports:
      - "\${NX_API_BIND_IP}:\${NX_API_PORT}:9000"
      - "\${NX_CONSOLE_BIND_IP}:\${NX_CONSOLE_PORT}:9001"
    volumes:
      - ./silo_data:/data`

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Silo (stockage objet S3, Docker Compose)',
        description: `Image officielle docker.io/pgsty/silo:${version}, données dans ./silo_data`,
        script: composeDeployScript({
          dir: DIR,
          composeYaml: compose,
          envLines: [
            'NX_API_PORT=$NX_API_PORT',
            'NX_CONSOLE_PORT=$NX_CONSOLE_PORT',
            'NX_API_BIND_IP=$NX_API_BIND_IP',
            'NX_CONSOLE_BIND_IP=$NX_CONSOLE_BIND_IP',
            'NX_ROOT_USER=$NX_ROOT_USER',
            'NX_ROOT_PASSWORD=$NX_ROOT_PASSWORD'
          ]
        }),
        env: { NX_API_BIND_IP: '0.0.0.0', NX_CONSOLE_BIND_IP: access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0' },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur, de l’API S3 et de la console',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
OK=0
CODE=000
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_API_PORT/minio/health/live" || true)
  if [ "$CODE" = "200" ]; then OK=1; break; fi
  sleep 3
done
if [ "$OK" != "1" ]; then echo "L’API S3 de Silo ne répond pas après 120 secondes (code $CODE)." >&2; exit 1; fi
ANON=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_API_PORT/" || true)
if [ "$ANON" != "403" ]; then echo "L’accès anonyme à l’API S3 devrait être refusé (403), obtenu : $ANON." >&2; exit 1; fi
CONSOLE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_CONSOLE_PORT/" || true)
if [ "$CONSOLE" != "200" ] && [ "$CONSOLE" != "301" ] && [ "$CONSOLE" != "302" ] && [ "$CONSOLE" != "303" ] && [ "$CONSOLE" != "307" ] && [ "$CONSOLE" != "308" ]; then
  echo "La console Silo ne répond pas correctement (code $CONSOLE)." >&2; exit 1
fi
echo "Silo opérationnel (API S3 $NX_API_PORT, console $NX_CONSOLE_PORT)."
`,
        verify: 'echo "Silo opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-silo', upstream: 'http://127.0.0.1:$NX_CONSOLE_PORT', clientMaxBodySize: '1024m', allowed: HTTP_OK }))

    const consoleUrl = accessUrl(access, { host: ctx.vps.host, port: consolePort })
    const apiUrl = `http://${urlHost(ctx.vps.host)}:${apiPort}`
    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: consoleUrl,
          adminUrl: consoleUrl,
          username: user,
          version,
          notes: [
            `Console web : ${consoleUrl} — compte administrateur : ${user} (mot de passe saisi à l’installation, jamais journalisé).`,
            `API S3 : ${apiUrl} (compatible AWS S3 / SigV4 ; créez vos buckets dans la console ou avec un client S3).`,
            'Silo est un fork communautaire maintenu de MinIO (projet PGSTY, silo.pgsty.com) : le MinIO Community d’origine n’est plus distribué (dépôt archivé, images retirées) et Silo conserve l’API S3, la console et les variables MINIO_*.',
            access.mode === 'domain'
              ? `Nginx relaie ${consoleUrl} vers la console (127.0.0.1:${consolePort})${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'} La console n’est plus publiée que sur 127.0.0.1 ; l’API S3 reste publiée sur toutes les interfaces.`
              : 'Accès direct par IP et port. Pour un accès HTTPS par sous-domaine pour la console, choisissez le mode « Sous-domaine ou domaine ».',
            `Données persistantes : ${DIR}/silo_data. Image épinglée : docker.io/pgsty/silo:${version}.`
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const safePort = (raw: string | undefined, fallback: number): number => {
      const n = Number(raw || fallback)
      return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback
    }
    const apiPort = safePort(ctx.params.api_port, 9000)
    const consolePort = safePort(ctx.params.console_port, 9001)
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "LIVE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${apiPort}/minio/health/live || true)"; echo "ANON=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${apiPort}/ || true)"; echo "CONSOLE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${consolePort}/ || true)"; echo "IMAGE=$(docker inspect --format '{{.Config.Image}}' nx-silo 2>/dev/null || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const image = vals.IMAGE ?? ''
    const tag = image.includes(':') ? image.slice(image.lastIndexOf(':') + 1) : ''
    const version = VERSION_RE.test(tag) ? tag : undefined
    const consoleOk = /^(200|301|302|303|307|308)$/.test(vals.CONSOLE ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'API S3 vivante (/minio/health/live)', status: vals.LIVE === '200' ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.LIVE}` },
      { label: 'Accès anonyme refusé (HTTP 403)', status: vals.ANON === '403' ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.ANON}` },
      { label: `Console web (port ${consolePort})`, status: consoleOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.CONSOLE}` }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, HTTP_OK)
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? (VERSION_RE.test(ctx.version) ? ctx.version : undefined) }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'ip')
    const consolePort = ctx.params.console_port || '9001'
    const apiPort = ctx.params.api_port || '9000'
    const consoleUrl = accessUrl(access, { host: ctx.vps.host, port: consolePort })
    return {
      url: consoleUrl,
      adminUrl: consoleUrl,
      username: ctx.params.root_user || 'silo-admin',
      version: verify?.version ?? SILO_VERSION,
      notes: [
        `API S3 : http://${urlHost(ctx.vps.host)}:${apiPort} — console : ${consoleUrl}.`,
        'Le mot de passe administrateur est celui saisi lors de l’installation (jamais journalisé).'
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    return [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-silo')]
  }
}

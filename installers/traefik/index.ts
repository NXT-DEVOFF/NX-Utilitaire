import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { validateComposeSecret, validatePort } from '../../src/shared/validators'

const DIR = '/opt/traefik'
const USER_RE = /^[A-Za-z0-9._-]{1,40}$/

const fields: ParamField[] = [
  { key: 'http_port', label: 'Port HTTP public', type: 'number', default: '80', min: 1, max: 65535, group: 'general' },
  { key: 'https_port', label: 'Port HTTPS public', type: 'number', default: '443', min: 1, max: 65535, group: 'general' },
  {
    key: 'dashboard_port',
    label: 'Port du tableau de bord et de l’API',
    type: 'number',
    default: '8080',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Protégé par HTTP Basic (utilisateur et mot de passe ci-dessous).'
  },
  { key: 'dashboard_user', label: 'Utilisateur du tableau de bord', type: 'text', default: 'admin', required: true, group: 'access', help: 'Lettres, chiffres et . _ - uniquement (40 caractères max).' },
  {
    key: 'dashboard_password',
    label: 'Mot de passe du tableau de bord',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Stocké sous forme de hachage apr1 dans la configuration Traefik, jamais journalisé.'
  }
]

export const traefikInstaller: InstallerModule = {
  id: 'traefik',
  softwareId: 'traefik',
  name: 'Traefik',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'v3.8',
        label: 'Traefik v3.8 — image officielle traefik:v3.8',
        detail: 'Dernière branche 3.x documentée sur doc.traefik.io'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const ports = [Number(p.http_port || '80'), Number(p.https_port || '443'), Number(p.dashboard_port || '8080')]
    const portErrors = ports.map((x) => validatePort(x)).filter(Boolean) as string[]
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true,
      freePorts: portErrors.length ? [] : ports
    })
    if (portErrors.length) checks.push(check('Ports', false, portErrors[0]))
    else if (new Set(ports).size !== ports.length) checks.push(check('Ports', false, 'Les trois ports doivent être différents.'))
    else checks.push(check('Ports choisis', true, `HTTP ${ports[0]}, HTTPS ${ports[1]}, tableau de bord ${ports[2]}`))
    checks.push(check('Utilisateur du tableau de bord', USER_RE.test(p.dashboard_user ?? 'admin'), USER_RE.test(p.dashboard_user ?? 'admin') ? p.dashboard_user : 'Format invalide.'))
    const ep = validateComposeSecret(p.dashboard_password ?? '')
    checks.push(check('Mot de passe du tableau de bord', !ep, ep ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const ports = [Number(p.http_port || '80'), Number(p.https_port || '443'), Number(p.dashboard_port || '8080')]
    for (const port of ports) {
      const e = validatePort(port)
      if (e) throw new Error(e)
    }
    if (new Set(ports).size !== ports.length) throw new Error('Les ports HTTP, HTTPS et tableau de bord doivent être différents.')
    if (ctx.version !== 'v3.8') throw new Error('Version Traefik non prise en charge.')
    const user = p.dashboard_user || 'admin'
    if (!USER_RE.test(user)) throw new Error('Utilisateur du tableau de bord invalide.')
    const ep = validateComposeSecret(p.dashboard_password ?? '')
    if (ep) throw new Error(ep)

    const deployScript = `DIR='${DIR}'
mkdir -p "$DIR"
if ! command -v openssl >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y
    apt-get install -y openssl
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y openssl
  else
    echo "openssl est requis pour générer le hachage du mot de passe." >&2; exit 1
  fi
fi
HASH=$(printf '%s' "$NX_DASHBOARD_PASSWORD" | openssl passwd -apr1 -stdin)
HASH_ESC=$(printf '%s' "$HASH" | sed 's/\\$/$$/g')
cat > "$DIR/docker-compose.yml" <<NXCOMPOSE
services:
  traefik:
    image: traefik:v3.8
    container_name: nx-traefik
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    ports:
      - "\${NX_HTTP_PORT}:80"
      - "\${NX_HTTPS_PORT}:443"
      - "\${NX_DASHBOARD_PORT}:8080"
    environment:
      TZ: "Etc/UTC"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    command:
      - "--api.dashboard=true"
      - "--api.insecure=false"
      - "--providers.docker=true"
      - "--providers.docker.exposedbydefault=false"
      - "--entrypoints.web.address=:80"
      - "--entrypoints.websecure.address=:443"
      - "--entrypoints.traefik.address=:8080"
      - "--ping=true"
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.dashboard.entrypoints=traefik"
      - "traefik.http.routers.dashboard.rule=PathPrefix(\\\`/dashboard\\\`) || PathPrefix(\\\`/api\\\`)"
      - "traefik.http.routers.dashboard.service=api@internal"
      - "traefik.http.routers.dashboard.middlewares=dashboard-auth"
      - "traefik.http.middlewares.dashboard-auth.basicauth.users=\${NX_DASHBOARD_USER}:\${HASH_ESC}"
NXCOMPOSE
cat > "$DIR/.env" <<NXENV
NX_HTTP_PORT=$NX_HTTP_PORT
NX_HTTPS_PORT=$NX_HTTPS_PORT
NX_DASHBOARD_PORT=$NX_DASHBOARD_PORT
NX_DASHBOARD_USER=$NX_DASHBOARD_USER
NXENV
chmod 600 "$DIR/.env"
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" pull
docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" up -d --remove-orphans
`

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Traefik v3.8 (Docker Compose)',
        description: 'Provider Docker (exposedByDefault=false), tableau de bord et API protégés par HTTP Basic (hachage apr1)',
        script: deployScript,
        verify: `test -s '${DIR}/docker-compose.yml' && test -s '${DIR}/.env' && chmod 600 '${DIR}/.env' && echo "Pile Traefik créée"`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de la protection du tableau de bord',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
CODE=000
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$NX_DASHBOARD_PORT/dashboard/" || true)
  if [ "$CODE" = "401" ]; then break; fi
  sleep 2
done
if [ "$CODE" != "401" ]; then echo "Le tableau de bord n’est pas protégé comme attendu (code $CODE au lieu de 401)." >&2; exit 1; fi
docker exec nx-traefik traefik version 2>&1 | sed -n '1,2p'
echo "Tableau de bord protégé par HTTP Basic (401 sans identifiants)."
`,
        verify: 'echo "Traefik opérationnel"'
      }
    ]

    return {
      steps,
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${ports[2]}/dashboard/`,
          adminUrl: `http://${ctx.vps.host}:${ports[2]}/dashboard/`,
          username: user,
          version: 'v3.8',
          notes: [
            `Tableau de bord et API : http://${ctx.vps.host}:${ports[2]}/dashboard/ — protégés par HTTP Basic (mot de passe stocké sous forme de hachage apr1, jamais journalisé).`,
            `Ports : HTTP ${ports[0]} → 80, HTTPS ${ports[1]} → 443, tableau de bord ${ports[2]} → 8080.`,
            'Provider Docker activé avec exposedByDefault=false : ajoutez sur vos conteneurs les étiquettes traefik.enable=true et traefik.http.routers.<nom>.rule=Host(`exemple.fr`) (et le réseau Docker commun).',
            'Certificats HTTPS : configurez un resolver ACME (Let’s Encrypt) dans la configuration statique de Traefik.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const safePort = (raw: string | undefined, fallback: number): number => {
      const n = Number(raw || fallback)
      return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback
    }
    const httpPort = safePort(p.http_port, 80)
    const httpsPort = safePort(p.https_port, 443)
    const dashPort = safePort(p.dashboard_port, 8080)
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "DASH=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${dashPort}/dashboard/ || true)"; echo "API=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${dashPort}/api/overview || true)"; echo "LISTEN=$(ss -ltnH 2>/dev/null | awk '{print $4}' | sed 's/.*://' | sort -u | grep -cE '^(${httpPort}|${httpsPort}|${dashPort})$' || true)"; echo "VERSION=$(docker exec nx-traefik traefik version 2>/dev/null | awk '/Version:/{print $2; exit}' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      {
        label: 'Tableau de bord protégé (401 sans identifiants)',
        status: vals.DASH === '401' ? ('ok' as const) : ('error' as const),
        detail: `HTTP ${vals.DASH}`
      },
      {
        label: 'API protégée (401 sans identifiants)',
        status: vals.API === '401' ? ('ok' as const) : ('error' as const),
        detail: `HTTP ${vals.API}`
      },
      { label: 'Ports HTTP, HTTPS et tableau de bord en écoute', status: Number(vals.LISTEN) >= 3 ? ('ok' as const) : ('error' as const), detail: `${vals.LISTEN ?? 0}/3 port(s)` }
    ]
    const versionOk = /^\d+\.\d+/.test(vals.VERSION ?? '')
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: versionOk ? vals.VERSION : ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.dashboard_port || '8080'
    return {
      url: `http://${ctx.vps.host}:${port}/dashboard/`,
      adminUrl: `http://${ctx.vps.host}:${port}/dashboard/`,
      username: ctx.params.dashboard_user || 'admin',
      version: verify?.version ?? 'v3.8',
      notes: ['Le mot de passe du tableau de bord est celui saisi lors de l’installation (jamais journalisé).']
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

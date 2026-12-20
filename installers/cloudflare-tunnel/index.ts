import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'

const DIR = '/opt/cloudflare-tunnel'
const TOKEN_RE = /^[A-Za-z0-9+/=_-]{16,512}$/

function tokenError(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Jeton de tunnel requis.'
  if (!TOKEN_RE.test(v)) return 'Jeton de tunnel invalide (chaîne base64 d’au moins 16 caractères attendue).'
  return null
}

const fields: ParamField[] = [
  {
    key: 'tunnel_token',
    label: 'Jeton du tunnel Cloudflare (Tunnel token)',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    placeholder: 'eyJhIjoi...',
    help: 'Tableau de bord Cloudflare : Networks → Tunnels → Create a tunnel → choisir Docker → copier la valeur après --token. Le jeton est un secret : il n’est jamais journalisé et le fichier .env est en 0600.'
  }
]

const COMPOSE = `services:
  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: nx-cloudflared
    restart: unless-stopped
    network_mode: host
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: "\${NX_TUNNEL_TOKEN}"`

export const cloudflareTunnelInstaller: InstallerModule = {
  id: 'cloudflare-tunnel',
  softwareId: 'cloudflare-tunnel',
  name: 'Cloudflare Tunnel',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image officielle cloudflare/cloudflared:latest',
        detail: 'Dernière version publiée par Cloudflare sur Docker Hub'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true
    })
    const e = tokenError(ctx.params.tunnel_token ?? '')
    checks.push(check('Jeton de tunnel', !e, e ?? 'Format valide'))
    checks.push({
      label: 'Connectivité sortante',
      status: 'ok',
      detail: 'Le connecteur établit une connexion sortante vers Cloudflare (port 7844 en TCP/UDP) : aucun port entrant n’est ouvert sur le VPS.'
    })
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const token = (ctx.params.tunnel_token ?? '').trim()
    const e = tokenError(token)
    if (e) throw new Error(e)
    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement du connecteur Cloudflare Tunnel (Docker Compose)',
        description: 'Image officielle cloudflare/cloudflared, jeton fourni par variable d’environnement (fichier .env en 0600)',
        script: composeDeployScript({ dir: DIR, composeYaml: COMPOSE, envLines: ['NX_TUNNEL_TOKEN=$NX_TUNNEL_TOKEN'] }),
        verify: `test -f '${DIR}/docker-compose.yml' && test -s '${DIR}/.env' && chmod 600 '${DIR}/.env' && echo "Pile Cloudflare Tunnel créée"`
      },
      {
        id: 'verify',
        title: 'Vérification de la connexion du tunnel au réseau Cloudflare',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running || true
OK=0
for i in $(seq 1 15); do
  LOGS=$(docker logs nx-cloudflared 2>&1 || true)
  if printf '%s' "$LOGS" | grep -q 'Registered tunnel connection'; then OK=1; break; fi
  if printf '%s' "$LOGS" | grep -Eqi 'Unauthorized|Invalid tunnel secret|Provided tunnel token is not valid|invalid token|invalid character|failed to unmarshal'; then
    echo "Jeton de tunnel refusé par Cloudflare : vérifiez le jeton dans le tableau de bord Cloudflare." >&2
    exit 1
  fi
  sleep 2
done
if [ "$OK" != "1" ]; then
  echo "Le connecteur n’a pas établi de connexion au réseau Cloudflare après 30 secondes. Dernières lignes du conteneur :" >&2
  docker logs nx-cloudflared 2>&1 | tail -n 5 >&2 || true
  exit 1
fi
echo "Tunnel connecté au réseau Cloudflare."
`,
        verify: 'echo "Tunnel Cloudflare opérationnel"'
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
          version: 'latest',
          notes: [
            'Tunnel géré depuis le tableau de bord Cloudflare (Networks → Tunnels) : ajoutez un « Public hostname » et pointez-le vers le service local, par exemple http://localhost:8080 (le conteneur utilise le réseau de l’hôte).',
            'Aucun port entrant n’est ouvert sur le VPS : le connecteur initie une connexion sortante vers Cloudflare (port 7844 TCP/UDP).',
            'Le jeton de tunnel est un secret : il est stocké chiffré par NX-UTILITAIRE, transmis par variable d’environnement et jamais journalisé.',
            `Configuration : ${DIR}/docker-compose.yml et ${DIR}/.env (0600).`
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "LOGS=$(docker logs nx-cloudflared 2>&1 | tail -n 80 | tr '\\n' ' ' || true)"; echo "VERSION=$(docker exec nx-cloudflared cloudflared --version 2>/dev/null | awk '/cloudflared version/{print $3}' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const logs = vals.LOGS ?? ''
    const registered = /Registered tunnel connection/.test(logs)
    const refused = /Unauthorized|Invalid tunnel secret|Provided tunnel token is not valid|invalid token|invalid character|failed to unmarshal/i.test(logs)
    const versionOk = /^\d+\.\d+/.test(vals.VERSION ?? '')
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      {
        label: 'Tunnel enregistré auprès de Cloudflare',
        status: registered ? ('ok' as const) : ('error' as const),
        detail: registered ? 'Connexion « Registered tunnel connection » présente dans les journaux' : refused ? 'Jeton refusé par Cloudflare ou illisible : vérifiez le jeton dans le tableau de bord Cloudflare' : 'Aucune connexion enregistrée dans les journaux'
      }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: versionOk ? vals.VERSION : ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    return {
      version: verify?.version ?? 'latest',
      notes: [
        'Configurez les noms d’hôtes publics dans le tableau de bord Cloudflare (Networks → Tunnels) ; l’URL publique dépend des domaines que vous y ajoutez.',
        'NX-UTILITAIRE n’affiche jamais le jeton du tunnel.'
      ]
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

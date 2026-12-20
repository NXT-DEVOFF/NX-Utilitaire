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
import { validateComposeSecret, validateDomain, validateHost, validatePort, validateUnixUser } from '../../src/shared/validators'

const DIR = '/opt/nextcloud'

const fields: ParamField[] = [
  { key: 'port', label: 'Port web de Nextcloud', type: 'number', default: '8080', min: 1, max: 65535, group: 'general' },
  {
    key: 'admin_user',
    label: 'Utilisateur administrateur Nextcloud',
    type: 'text',
    default: 'admin',
    required: true,
    group: 'access',
    validate: 'unix_user',
    help: 'Créé automatiquement au premier démarrage (minuscules, chiffres, _ et -).'
  },
  {
    key: 'admin_password',
    label: 'Mot de passe administrateur Nextcloud',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace). Jamais journalisé.'
  },
  {
    key: 'db_password',
    label: 'Mot de passe de la base MariaDB',
    type: 'password',
    secret: true,
    required: true,
    group: 'database',
    validate: 'compose_secret',
    help: 'Utilisé pour le compte root MariaDB et le compte « nextcloud » (base interne au réseau Docker, non exposée).'
  },
  {
    key: 'domain',
    label: 'Domaine (facultatif)',
    type: 'domain',
    group: 'domain',
    placeholder: 'cloud.mondomaine.fr',
    help: 'Ajouté aux domaines de confiance de Nextcloud (accès via un reverse proxy HTTPS). L’adresse du VPS est toujours ajoutée.'
  }
]

// Official Nextcloud stack (nextcloud/docker examples): nextcloud:apache + mariadb:lts + redis:alpine + cron.
const COMPOSE = `services:
  db:
    image: mariadb:lts
    container_name: nx-nextcloud-db
    restart: unless-stopped
    command: --transaction-isolation=READ-COMMITTED
    environment:
      MARIADB_ROOT_PASSWORD: "\${NX_DB_PASSWORD}"
      MARIADB_DATABASE: "nextcloud"
      MARIADB_USER: "nextcloud"
      MARIADB_PASSWORD: "\${NX_DB_PASSWORD}"
    volumes:
      - db_data:/var/lib/mysql
  redis:
    image: redis:alpine
    container_name: nx-nextcloud-redis
    restart: unless-stopped
  app:
    image: nextcloud:apache
    container_name: nx-nextcloud
    restart: unless-stopped
    depends_on:
      - db
      - redis
    ports:
      - "\${NX_PORT}:80"
    environment:
      MYSQL_HOST: "db"
      MYSQL_DATABASE: "nextcloud"
      MYSQL_USER: "nextcloud"
      MYSQL_PASSWORD: "\${NX_DB_PASSWORD}"
      REDIS_HOST: "redis"
      NEXTCLOUD_ADMIN_USER: "\${NX_ADMIN_USER}"
      NEXTCLOUD_ADMIN_PASSWORD: "\${NX_ADMIN_PASSWORD}"
      NEXTCLOUD_TRUSTED_DOMAINS: "\${NX_TRUSTED_DOMAINS}"
    volumes:
      - nextcloud_data:/var/www/html
  cron:
    image: nextcloud:apache
    container_name: nx-nextcloud-cron
    restart: unless-stopped
    entrypoint: /cron.sh
    depends_on:
      - db
      - redis
    environment:
      MYSQL_HOST: "db"
      MYSQL_DATABASE: "nextcloud"
      MYSQL_USER: "nextcloud"
      MYSQL_PASSWORD: "\${NX_DB_PASSWORD}"
      REDIS_HOST: "redis"
    volumes:
      - nextcloud_data:/var/www/html
volumes:
  db_data:
  nextcloud_data:`

export const nextcloudInstaller: InstallerModule = {
  id: 'nextcloud',
  softwareId: 'nextcloud',
  name: 'Nextcloud',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Pile officielle nextcloud:apache + mariadb:lts + redis:alpine',
        detail: 'Images officielles Nextcloud / MariaDB / Redis (dernières versions stables)'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '8080')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      recRamMb: 2048,
      minDiskGb: 4,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    const eu = validateUnixUser(p.admin_user ?? '')
    checks.push(check('Utilisateur administrateur', !eu, eu ?? p.admin_user))
    const ep = validateComposeSecret(p.admin_password ?? '')
    checks.push(check('Mot de passe administrateur', !ep, ep ?? 'Format valide'))
    const ed = validateComposeSecret(p.db_password ?? '')
    checks.push(check('Mot de passe de la base', !ed, ed ?? 'Format valide'))
    if (p.domain) {
      const e = validateDomain(p.domain)
      checks.push(check('Domaine', !e, e ?? p.domain))
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.port || '8080')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const user = p.admin_user || 'admin'
    const eu = validateUnixUser(user)
    if (eu) throw new Error(eu)
    const ep = validateComposeSecret(p.admin_password ?? '')
    if (ep) throw new Error(ep)
    const ed = validateComposeSecret(p.db_password ?? '')
    if (ed) throw new Error(ed)
    const domain = (p.domain ?? '').trim()
    if (domain) {
      const e = validateDomain(domain)
      if (e) throw new Error(e)
    }
    const safeHost = !validateHost(ctx.vps.host) ? ctx.vps.host.trim() : ''
    const trusted = [safeHost, domain].filter(Boolean).join(' ')

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Nextcloud (Docker Compose)',
        description: 'Pile officielle : nextcloud:apache, mariadb:lts, redis:alpine et conteneur cron',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: [
            'NX_PORT=$NX_PORT',
            'NX_DB_PASSWORD=$NX_DB_PASSWORD',
            'NX_ADMIN_USER=$NX_ADMIN_USER',
            'NX_ADMIN_PASSWORD=$NX_ADMIN_PASSWORD',
            'NX_TRUSTED_DOMAINS=$NX_TRUSTED_DOMAINS'
          ]
        }),
        env: { NX_TRUSTED_DOMAINS: trusted },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification des conteneurs et de l’installation de Nextcloud',
        description: 'Le premier démarrage installe Nextcloud (base, compte administrateur) : jusqu’à 400 secondes',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
STATUS=""
for i in $(seq 1 80); do
  STATUS=$(curl -fsS --max-time 10 "http://127.0.0.1:$NX_PORT/status.php" 2>/dev/null || true)
  if printf '%s' "$STATUS" | grep -Eq '"installed"[[:space:]]*:[[:space:]]*true'; then break; fi
  if [ "$i" = "80" ]; then echo "Nextcloud n’est pas prêt après 400 secondes (réponse : \${STATUS:-aucune})." >&2; exit 1; fi
  sleep 5
done
echo "Nextcloud opérationnel sur le port $NX_PORT."
`,
        verify: 'echo "Nextcloud opérationnel"'
      }
    ]

    const scheme = domain ? 'https' : 'http'
    const url = domain ? `https://${domain}` : `http://${ctx.vps.host}:${port}`
    return {
      steps,
      meta: {
        units: ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url,
          adminUrl: `${url}/login`,
          username: user,
          version: 'latest',
          notes: [
            `Compte administrateur : ${user} (mot de passe saisi à l’installation, jamais journalisé).`,
            `Premier démarrage : 2 à 5 minutes (installation automatique de Nextcloud, MariaDB et Redis).`,
            `Domaines de confiance : ${trusted || 'adresse du VPS'}.`,
            domain
              ? 'Le domaine est déclaré dans NEXTCLOUD_TRUSTED_DOMAINS : placez un reverse proxy HTTPS devant le port choisi.'
              : 'Accès direct en HTTP par IP et port : configurez un reverse proxy HTTPS (Caddy, Traefik, Nginx Proxy Manager) avant un usage public.',
            'Données persistantes : volumes Docker db_data et nextcloud_data (supprimés à la désinstallation). Le conteneur cron exécute les tâches planifiées officielles.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '8080')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 8080
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "STATUS=$(curl -fsS --max-time 15 http://127.0.0.1:${port}/status.php 2>/dev/null | tr -d '\\n\\r' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const status = vals.STATUS ?? ''
    const installed = /"installed"\s*:\s*true/.test(status)
    const version = status.match(/"versionstring"\s*:\s*"([^"]+)"/)?.[1]
    const checks = [
      { label: 'Conteneurs en cours d’exécution', status: Number(vals.RUNNING) >= 4 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s) sur 4 attendus` },
      {
        label: 'Nextcloud installé (status.php)',
        status: installed ? ('ok' as const) : ('error' as const),
        detail: installed ? `Nextcloud ${version ?? ''}`.trim() : status || 'Aucune réponse'
      }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const domain = (ctx.params.domain ?? '').trim()
    const port = ctx.params.port || '8080'
    const url = domain ? `https://${domain}` : `http://${ctx.vps.host}:${port}`
    return {
      url,
      adminUrl: `${url}/login`,
      username: ctx.params.admin_user || 'admin',
      version: verify?.version ?? 'latest',
      notes: ['Le mot de passe administrateur est celui saisi lors de l’installation (jamais journalisé).']
    }
  },

  async uninstall() {
    return [composeUninstallStep(DIR)]
  }
}

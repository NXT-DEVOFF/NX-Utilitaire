import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, composeUninstallStep, dockerInstallStep, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { validateComposeSecret, validateDomain, validateEmail, validatePort } from '../../src/shared/validators'

// FeatherPanel — official "By hand" Docker Compose method from the vendor documentation:
// https://featherpanel.com/docs/panel/installation/docker/
// Optional reverse proxy: official nginx template from the vendor documentation:
// https://featherpanel.com/docs/panel/web-server/ (.github/docker/plaintext/nginx.conf)
// The official Compose file is downloaded from the main branch; every .env variable
// below is documented by the vendor. MARIADB_ROOT_PASSWORD keeps the default value
// expected by the Compose health check; MariaDB is not published on the host.

const DIR = '/var/www/featherpanel'
const COMPOSE_URL = 'https://raw.githubusercontent.com/MythicalLTD/FeatherPanel/main/docker-compose.yml'
const HTTP_OK = '200|301|302|303|307|308'

const fields: ParamField[] = [
  {
    key: 'domain',
    label: 'Domaine du panneau (facultatif)',
    type: 'domain',
    group: 'domain',
    placeholder: 'panel.mondomaine.fr',
    help: 'Si renseigné, Nginx est installé devant FeatherPanel (proxy vers 127.0.0.1:port), avec HTTPS facultatif. Laissez vide pour un accès direct par IP et port.'
  },
  { key: 'ssl', label: 'Activer HTTPS (Let’s Encrypt via Nginx)', type: 'checkbox', default: 'true', group: 'domain', help: 'Nécessite un domaine pointé vers ce VPS. Désactivez pour un accès direct sans domaine.' },
  { key: 'ssl_email', label: 'E-mail Let’s Encrypt', type: 'email', group: 'domain', placeholder: 'admin@mondomaine.fr', help: 'Requis si HTTPS est activé.' },
  {
    key: 'port',
    label: 'Port publié du panneau',
    type: 'number',
    default: '4831',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Port HTTP du panneau (4831 par défaut dans la documentation officielle). Avec Nginx, le proxy relaie vers 127.0.0.1:ce port.'
  },
  {
    key: 'db_password',
    label: 'Mot de passe MariaDB (utilisateur « featherpanel »)',
    type: 'password',
    secret: true,
    required: true,
    group: 'database',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères). Utilisé uniquement à l’initialisation d’un volume vide.'
  },
  {
    key: 'redis_password',
    label: 'Mot de passe Redis',
    type: 'password',
    secret: true,
    required: true,
    group: 'database',
    validate: 'compose_secret',
    help: 'Lettres, chiffres et . _ - (8 à 64 caractères).'
  }
]

const versions: VersionOption[] = [
  {
    value: 'stable',
    label: 'Canal stable — fichier Compose officiel (branche main)',
    detail: 'Images officielles FeatherPanel (amd64 et arm64) ; aucune version figée dans la documentation'
  }
]

// Official nginx template (plaintext) with the validated domain and port injected.
function nginxSiteConfig(domain: string, port: number): string {
  return `map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name ${domain};

    # Large uploads / request bodies (prevents 413 errors)
    client_max_body_size 250M;
    client_body_buffer_size 256k;
    client_body_timeout 240s;
    large_client_header_buffers 8 64k;
    client_header_buffer_size 64k;

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket support
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_buffering off;

        # Next.js Link preload headers exceed default 4k/8k upstream header buffer
        proxy_buffer_size 128k;
        proxy_buffers 4 256k;
        proxy_busy_buffers_size 256k;

        # Keep long-lived WebSocket / streaming connections open
        proxy_connect_timeout 10s;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}`
}

// Official nginx template (ssl) from the vendor repository: redirects HTTP to HTTPS and
// uses the Let's Encrypt certificate issued by `certbot certonly --nginx`.
function nginxSslSiteConfig(domain: string, port: number): string {
  return `map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name ${domain};
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name ${domain};

    ssl_certificate     /etc/letsencrypt/live/${domain}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${domain}/privkey.pem;
    ssl_session_cache shared:le_nginx_SSL:10m;
    ssl_session_timeout 1440m;
    ssl_session_tickets off;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384;

    client_max_body_size 250M;
    client_body_buffer_size 256k;
    client_body_timeout 240s;
    large_client_header_buffers 8 64k;
    client_header_buffer_size 64k;

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket support
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        proxy_buffering off;

        # Next.js Link preload headers exceed default 4k/8k upstream header buffer
        proxy_buffer_size 128k;
        proxy_buffers 4 256k;
        proxy_busy_buffers_size 256k;

        # Keep long-lived WebSocket / streaming connections open
        proxy_connect_timeout 10s;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}`
}

export const featherPanelInstaller: InstallerModule = {
  id: 'featherpanel',
  softwareId: 'featherpanel',
  name: 'FeatherPanel',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return versions
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '4831')
    const portErr = validatePort(port)
    const domain = (p.domain ?? '').trim()
    const ssl = p.ssl === 'true'
    const freePorts: number[] = []
    if (!portErr) freePorts.push(port)
    if (domain) freePorts.push(80)
    if (ssl) freePorts.push(443)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      versions: { ubuntu: ['22.04', '24.04', '25.04', '25.10', '26.04'], debian: ['11', '12', '13'] },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      minDiskGb: 4,
      systemd: true,
      freePorts
    })
    if (portErr) checks.push(check('Port du panneau', false, portErr))
    if (domain) {
      const ed = validateDomain(domain)
      checks.push(check('Domaine du panneau', !ed, ed ?? domain))
    }
    if (ssl && !domain) {
      checks.push(check('HTTPS', false, 'Un domaine est requis pour activer HTTPS (ou désactivez HTTPS pour un accès direct par le port).'))
    }
    if (ssl) {
      const ee = validateEmail(p.ssl_email ?? '')
      checks.push(check('E-mail Let’s Encrypt', !ee, ee ?? p.ssl_email))
    }
    const ep = validateComposeSecret(p.db_password ?? '')
    checks.push(check('Mot de passe MariaDB', !ep, ep ?? 'Format valide'))
    const er = validateComposeSecret(p.redis_password ?? '')
    checks.push(check('Mot de passe Redis', !er, er ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    if (ctx.version !== 'stable') throw new Error('Version FeatherPanel invalide (canal stable uniquement).')
    const port = Number(p.port || '4831')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const domain = (p.domain ?? '').trim()
    const ssl = p.ssl === 'true'
    if (domain) {
      const ed = validateDomain(domain)
      if (ed) throw new Error(ed)
    }
    if (ssl && !domain) throw new Error('Un domaine est requis pour activer HTTPS (ou désactivez HTTPS pour un accès direct par le port).')
    if (ssl) {
      const ee = validateEmail(p.ssl_email ?? '')
      if (ee) throw new Error('E-mail Let’s Encrypt requis pour activer HTTPS.')
    }
    const ed = validateComposeSecret(p.db_password ?? '')
    if (ed) throw new Error(ed)
    const er = validateComposeSecret(p.redis_password ?? '')
    if (er) throw new Error(er)

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Téléchargement du Compose officiel et démarrage de FeatherPanel',
        description: 'docker-compose.yml officiel (branche main), fichier .env protégé, puis docker compose up -d',
        script: `if [ -f '${DIR}/.env' ] || [ -f '${DIR}/docker-compose.yml' ] || docker volume ls -q --filter 'name=^featherpanel_' 2>/dev/null | grep . >/dev/null; then
  echo "Une installation FeatherPanel existe déjà (fichiers dans ${DIR} ou volumes featherpanel_*). Désinstallez-la d’abord : réécrire .env désynchroniserait les mots de passe de la base existante." >&2
  exit 1
fi
umask 077
mkdir -p '${DIR}'
cd '${DIR}'
curl -fsSL -o docker-compose.yml '${COMPOSE_URL}'
test -s docker-compose.yml
if ! grep -q 'featherpanel' docker-compose.yml; then
  echo "Le fichier Compose téléchargé ne correspond pas à FeatherPanel." >&2
  exit 1
fi
umask 077
cat > .env <<NXENV
MARIADB_ROOT_PASSWORD=featherpanel_root
MARIADB_DATABASE=featherpanel
MARIADB_USER=featherpanel
MARIADB_PASSWORD=$NX_DB_PASSWORD
REDIS_PASSWORD=$NX_REDIS_PASSWORD
FEATHERPANEL_PANEL_PORT=$NX_PORT
NXENV
chmod 600 .env
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' pull
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' up -d --remove-orphans
docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps
`,
        verify: `test -s '${DIR}/docker-compose.yml' && test -s '${DIR}/.env' && docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification des conteneurs et de l’interface (premier démarrage : environ 5 à 10 minutes)',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
for i in $(seq 1 150); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$NX_PORT/" || true)
  case "$CODE" in ${HTTP_OK}) echo "FeatherPanel répond (HTTP $CODE)."; break ;; esac
  if [ "$i" = "150" ]; then echo "FeatherPanel ne répond pas après 10 minutes (dernier code HTTP : $CODE)." >&2; exit 1; fi
  sleep 4
done
`,
        verify: 'echo "FeatherPanel opérationnel"'
      }
    ]

    if (domain) {
      steps.push({
        id: 'nginx',
        title: 'Installation de Nginx et configuration du proxy (modèle officiel FeatherPanel)',
        description: 'Proxy vers 127.0.0.1:port, WebSockets, envois jusqu’à 250 Mo, buffers adaptés aux en-têtes Next.js',
        script: `if ! command -v apt-get >/dev/null 2>&1; then
  echo "Distribution non prise en charge : Ubuntu ou Debian est requis." >&2; exit 1
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx curl ca-certificates openssl
systemctl enable --now nginx
cat > /etc/nginx/sites-available/featherpanel.conf <<'NXNGINX'
${nginxSiteConfig(domain, port)}
NXNGINX
ln -sf /etc/nginx/sites-available/featherpanel.conf /etc/nginx/sites-enabled/featherpanel.conf
if [ -L /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
nginx -t
systemctl reload nginx
`,
        verify: `nginx -t 2>&1 | grep successful >/dev/null && systemctl is-active --quiet nginx && grep -q 'proxy_pass http://127.0.0.1:${port};' /etc/nginx/sites-available/featherpanel.conf && echo "Nginx configuré"`
      })
      if (ssl) {
        // Official FeatherPanel method: certonly (no rewrite of the site file containing `map`),
        // then the vendor SSL template with the Let's Encrypt certificate paths (readonly renewal by Certbot).
        steps.push({
          id: 'ssl',
          title: 'Certificat Let’s Encrypt (Certbot) et activation du modèle Nginx SSL officiel',
          description: 'certbot certonly --nginx puis modèle SSL officiel (redirection HTTP → HTTPS, TLS 1.2/1.3)',
          script: `if ! command -v certbot >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y certbot python3-certbot-nginx
fi
certbot certonly --nginx -d "$NX_DOMAIN" --non-interactive --agree-tos -m "$NX_SSL_EMAIL"
test -s "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem"
cat > /etc/nginx/sites-available/featherpanel.conf <<'NXNGINX'
${nginxSslSiteConfig(domain, port)}
NXNGINX
ln -sf /etc/nginx/sites-available/featherpanel.conf /etc/nginx/sites-enabled/featherpanel.conf
nginx -t
systemctl reload nginx
certbot certificates --cert-name "$NX_DOMAIN" | sed -n '1,12p'
`,
          verify: `test -s "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" && nginx -t 2>&1 | grep successful >/dev/null && openssl x509 -in "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" -noout -subject -dates && grep -q 'listen 443 ssl' /etc/nginx/sites-available/featherpanel.conf`
        })
      }
      const scheme = ssl ? 'https' : 'http'
      const webPort = ssl ? 443 : 80
      steps.push({
        id: 'web',
        title: `Vérification de l’accès ${ssl ? 'HTTPS' : 'HTTP'} par le domaine (résolution locale)`,
        description: 'La requête vise Nginx local (127.0.0.1) avec le nom de domaine : elle ne dépend pas de la boucle DNS publique.',
        script: `CODE=$(curl -s -o /dev/null -w '%{http_code}' --resolve ${domain}:${webPort}:127.0.0.1 --max-time 20 '${scheme}://${domain}/' || true)
echo "Code HTTP : $CODE"
case "$CODE" in ${HTTP_OK}) echo "Accès par le domaine opérationnel (${scheme}://${domain})." ;; *) echo "Vérification HTTP échouée (code $CODE)" >&2; exit 1 ;; esac
`,
        verify: `nginx -t 2>&1 | grep successful >/dev/null && echo "Nginx opérationnel"`
      })
    }

    const scheme = ssl ? 'https' : 'http'
    const url = domain ? `${scheme}://${domain}` : `http://${ctx.vps.host}:${port}`
    const notes = [
      'Premier démarrage : environ 5 minutes (migrations de la base par le conteneur backend).',
      'Ouvrez l’URL puis inscrivez-vous : le premier compte créé devient administrateur. Créez-le avant d’ouvrir l’URL à d’autres.',
      `Fichier Compose officiel : ${DIR}/docker-compose.yml — configuration : ${DIR}/.env (droits 600). Les données sont dans les volumes Docker nommés featherpanel_*.`,
      'MARIADB_ROOT_PASSWORD conserve la valeur « featherpanel_root » attendue par le contrôle de santé du fichier Compose officiel. La base MariaDB n’est pas publiée sur l’hôte.'
    ]
    if (domain) {
      notes.push(
        `Nginx (modèle officiel) relaie ${url} vers 127.0.0.1:${port}. Le port ${port} reste publié sur l’hôte : limitez-le par pare-feu si vous utilisez le proxy.`
      )
      if (ssl) notes.push('Certificat Let’s Encrypt installé par Certbot (renouvellement automatique).')
    } else {
      notes.push('Accès direct en HTTP : ajoutez un domaine (ou un proxy comme Nginx Proxy Manager) pour HTTPS.')
    }
    return {
      steps,
      meta: {
        units: domain ? ['docker', 'nginx'] : ['docker'],
        composeDir: DIR,
        supportsUpdate: false,
        uninstallable: true,
        result: {
          url,
          adminUrl: url,
          version: 'stable',
          notes
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const port = Number(ctx.params.port || '4831')
    const domain = (ctx.params.domain ?? '').trim()
    const domainOk = Boolean(domain) && !validateDomain(domain)
    const ssl = ctx.params.ssl === 'true' && domainOk
    const scheme = ssl ? 'https' : 'http'
    const webPort = ssl ? 443 : 80
    // Local probe (--resolve): validates nginx + certificate without depending on public DNS hairpin.
    const webProbe = domainOk
      ? `; echo "NGINX=$(systemctl is-active nginx 2>/dev/null || true)"; echo "WEB=$(curl -s -o /dev/null -w '%{http_code}' --resolve ${domain}:${webPort}:127.0.0.1 --max-time 15 '${scheme}://${domain}/' 2>/dev/null || true)"`
      : ''
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/ 2>/dev/null || true)"; echo "COMPOSE=$(test -s '${DIR}/docker-compose.yml' && echo ok || echo absent)"${webProbe}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = HTTP_OK.split('|').includes(vals.HTTP ?? '')
    const checks = [
      { label: 'Fichier Compose officiel présent', status: vals.COMPOSE === 'ok' ? ('ok' as const) : ('error' as const) },
      { label: 'Conteneurs en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'Réponse HTTP locale du panneau', status: httpOk ? ('ok' as const) : ('error' as const), detail: vals.HTTP || 'Aucune réponse' }
    ]
    if (domainOk) {
      checks.push({ label: 'Service nginx actif', status: vals.NGINX === 'active' ? ('ok' as const) : ('error' as const), detail: vals.NGINX })
      checks.push({
        label: `Accès par le domaine (${scheme}://${domain})`,
        status: HTTP_OK.split('|').includes(vals.WEB ?? '') ? ('ok' as const) : ('error' as const),
        detail: vals.WEB || 'Aucune réponse'
      })
    }
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.port || '4831'
    const domain = (ctx.params.domain ?? '').trim()
    const domainOk = Boolean(domain) && !validateDomain(domain)
    const ssl = ctx.params.ssl === 'true' && domainOk
    const url = domainOk ? `${ssl ? 'https' : 'http'}://${domain}` : `http://${ctx.vps.host}:${port}`
    return {
      url,
      adminUrl: url,
      version: verify?.version ?? 'stable',
      notes: [
        'Le premier compte inscrit dans l’interface devient administrateur.',
        'Les identifiants de base de données et Redis sont ceux saisis lors de l’installation (jamais journalisés).'
      ]
    }
  },

  async uninstall(ctx: InstallerContext) {
    const steps: PlanStep[] = [composeUninstallStep(DIR)]
    const domain = (ctx.params.domain ?? '').trim()
    if (domain) {
      steps.push({
        id: 'uninstall-nginx',
        title: 'Suppression de la configuration Nginx de FeatherPanel',
        script: `rm -f /etc/nginx/sites-enabled/featherpanel.conf /etc/nginx/sites-available/featherpanel.conf
if command -v nginx >/dev/null 2>&1; then
  nginx -t && systemctl reload nginx || true
else
  echo "Nginx absent : rien à recharger."
fi
`
      })
    }
    return steps
  }
}

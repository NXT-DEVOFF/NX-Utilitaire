import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { accessHostPorts, certbotDeleteStep, certbotStep, check, collectHost, evaluateHost, httpCodeSnippet, makePreflight } from '../../src/main/deployment/installerKit'
import { githubReleases } from '../../src/main/updates/versionService'
import { accessModeField, accessUrl, domainField, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validateAppPassword, validateEmail, validateHost, validateSqlPassword, validateUnixUser } from '../../src/shared/validators'

const fields: ParamField[] = [
  accessModeField('domain', 'Accès par sous-domaine/domaine derrière Nginx, ou accès direct par l’adresse IP du VPS sur le port 80.'),
  domainField('panel.mondomaine.fr', 'Requis en mode sous-domaine : Nginx sert le panel sur le port 80 (et 443 avec HTTPS).'),
  sslField('true'),
  sslEmailField(),
  { key: 'admin_email', label: 'E-mail de l’administrateur', type: 'email', required: true, group: 'access', placeholder: 'admin@mondomaine.fr' },
  { key: 'admin_username', label: 'Nom d’utilisateur administrateur', type: 'text', required: true, group: 'access', validate: 'unix_user', placeholder: 'nxadmin' },
  { key: 'admin_first_name', label: 'Prénom administrateur', type: 'text', required: true, group: 'access', placeholder: 'Alex' },
  { key: 'admin_last_name', label: 'Nom administrateur', type: 'text', required: true, group: 'access', placeholder: 'Martin' },
  { key: 'admin_password', label: 'Mot de passe administrateur', type: 'password', secret: true, required: true, group: 'access', validate: 'app_password', help: '10 caractères minimum, sans espace.' },
  { key: 'db_password', label: 'Mot de passe de l’utilisateur MariaDB « pterodactyl »', type: 'password', secret: true, required: true, group: 'database', validate: 'sql_password', help: 'Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).' }
]

const NAME_RE = /^[\p{L} '’-]{1,50}$/u
const PANEL_DIR = '/var/www/pterodactyl'
const PANEL_UNIT = '/etc/systemd/system/pteroq.service'
const PANEL_CRON = '/etc/cron.d/pterodactyl'
const PANEL_NGINX = '/etc/nginx/sites-available/pterodactyl.conf'

function validAdminName(value: string | undefined): boolean {
  const v = (value ?? '').trim()
  return v.length > 0 && NAME_RE.test(v) && /\p{L}/u.test(v)
}

export function buildPanelSteps(version: string, ssl: boolean, panelUrl: string, serverName: string, webProbe: string): PlanStep[] {
  const steps: PlanStep[] = [
    {
      id: 'system',
      title: 'Installation des dépendances, de PHP 8.3 et de Composer',
      description: 'PHP 8.3 depuis les dépôts de la distribution ou le dépôt Sury (Debian, Ubuntu 22.04/26.04), installeur Composer vérifié par signature',
      script: `export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl apt-transport-https ca-certificates gnupg git unzip tar lsb-release cron
. /etc/os-release
BASE_CODENAME="\${VERSION_CODENAME:-}"
case " \${ID_LIKE:-} " in
  *" ubuntu "*) BASE_CODENAME="\${UBUNTU_CODENAME:-\${VERSION_CODENAME:-}}" ;;
  *" debian "*) BASE_CODENAME="\${DEBIAN_CODENAME:-\${VERSION_CODENAME:-}}" ;;
esac
if [ -z "$BASE_CODENAME" ]; then BASE_CODENAME=$(lsb_release -sc); fi
if ! apt-cache show php8.3-cli >/dev/null 2>&1; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://packages.sury.org/php/apt.gpg | gpg --dearmor --yes -o /etc/apt/keyrings/sury-php.gpg
  chmod a+r /etc/apt/keyrings/sury-php.gpg
  echo "deb [signed-by=/etc/apt/keyrings/sury-php.gpg] https://packages.sury.org/php/ $BASE_CODENAME main" > /etc/apt/sources.list.d/sury-php.list
  apt-get update -y
fi
apt-get install -y php8.3-cli php8.3-gd php8.3-mysql php8.3-mbstring php8.3-bcmath php8.3-xml php8.3-curl php8.3-zip php8.3-intl php8.3-sqlite3 php8.3-fpm php8.3-opcache php8.3-redis
if command -v update-alternatives >/dev/null 2>&1; then
  update-alternatives --set php /usr/bin/php8.3 >/dev/null 2>&1 || true
fi
if ! command -v php >/dev/null 2>&1; then
  ln -sf /usr/bin/php8.3 /usr/local/bin/php
fi
hash -r
if ! command -v composer >/dev/null 2>&1; then
  EXPECTED=$(curl -fsSL https://composer.github.io/installer.sig)
  curl -fsSL https://getcomposer.org/installer -o /tmp/composer-setup.php
  ACTUAL=$(php8.3 -r "echo hash_file('sha384', '/tmp/composer-setup.php');")
  if [ "$EXPECTED" != "$ACTUAL" ]; then
    echo "Signature du programme d'installation Composer invalide." >&2
    rm -f /tmp/composer-setup.php
    exit 1
  fi
  php8.3 /tmp/composer-setup.php --quiet --install-dir=/usr/local/bin --filename=composer
  rm -f /tmp/composer-setup.php
fi
systemctl enable --now php8.3-fpm cron
php -v | sed -n '1p'
composer --version
`,
      verify: 'php -v | sed -n "1p" && composer --version && systemctl is-active --quiet php8.3-fpm && systemctl is-active --quiet cron'
    },
    {
      id: 'database',
      title: 'Installation de MariaDB et Redis, création de la base',
      script: `apt-get install -y mariadb-server mariadb-client redis-server
systemctl enable --now mariadb redis-server
mariadb <<NXSQL
CREATE DATABASE IF NOT EXISTS panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'pterodactyl'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER 'pterodactyl'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
CREATE USER IF NOT EXISTS 'pterodactyl'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER 'pterodactyl'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
GRANT ALL PRIVILEGES ON panel.* TO 'pterodactyl'@'127.0.0.1';
GRANT ALL PRIVILEGES ON panel.* TO 'pterodactyl'@'localhost';
FLUSH PRIVILEGES;
NXSQL
echo "Base panel et utilisateur pterodactyl prêts."
`,
      verify: `mariadb -N -e "SHOW DATABASES LIKE 'panel';" | grep -qx panel && REDISCLI_AUTH= redis-cli ping | grep -q PONG && echo "MariaDB et Redis opérationnels"`
    },
    {
      id: 'nginx',
      title: 'Installation de Nginx',
      script: `apt-get install -y nginx
systemctl enable --now nginx
nginx -t
`
    },
    {
      id: 'download',
      title: 'Téléchargement de Pterodactyl depuis la source officielle',
      description: 'Release GitHub officielle pterodactyl/panel',
      script: `mkdir -p ${PANEL_DIR}
find ${PANEL_DIR} -mindepth 1 -maxdepth 1 ! -name '.env' -exec rm -rf {} +
curl -fsSL -o /tmp/panel.tar.gz "https://github.com/pterodactyl/panel/releases/download/${version}/panel.tar.gz"
tar -xzf /tmp/panel.tar.gz -C ${PANEL_DIR}
rm -f /tmp/panel.tar.gz
test -f ${PANEL_DIR}/artisan
echo "Pterodactyl ${version} extrait."
`
    },
    {
      id: 'composer',
      title: 'Installation des dépendances Composer',
      script: `cd ${PANEL_DIR}
COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction
`,
      verify: `test -f ${PANEL_DIR}/vendor/autoload.php && echo "Dépendances Composer installées"`
    },
    {
      id: 'configure',
      title: 'Configuration de Pterodactyl (environnement, base de données, Redis)',
      script: `cd ${PANEL_DIR}
[ -f .env ] || cp .env.example .env
set_env() {
  key="$1"; value="$2"
  if grep -q "^\${key}=" .env; then
    sed -i "s|^\${key}=.*|\${key}=\${value}|" .env
  else
    printf '%s=%s\\n' "$key" "$value" >> .env
  fi
}
set_env APP_ENV production
set_env APP_DEBUG false
set_env APP_URL "$NX_PANEL_URL"
set_env APP_TIMEZONE UTC
set_env APP_ENVIRONMENT_ONLY true
set_env DB_CONNECTION mysql
set_env DB_HOST 127.0.0.1
set_env DB_PORT 3306
set_env DB_DATABASE panel
set_env DB_USERNAME pterodactyl
set_env DB_PASSWORD "$NX_DB_PASSWORD"
set_env REDIS_HOST 127.0.0.1
set_env REDIS_PORT 6379
set_env REDIS_PASSWORD null
set_env CACHE_DRIVER file
set_env CACHE_STORE file
set_env SESSION_DRIVER file
set_env QUEUE_CONNECTION redis
set_env HASHIDS_SALT "$(openssl rand -hex 16)"
chown -R www-data:www-data ${PANEL_DIR}
chmod -R 775 ${PANEL_DIR}/storage ${PANEL_DIR}/bootstrap/cache
chmod 640 ${PANEL_DIR}/.env
runuser -u www-data -- php8.3 artisan key:generate --force
runuser -u www-data -- php8.3 artisan migrate --seed --force
runuser -u www-data -- php8.3 artisan --version
`,
              env: { NX_PANEL_URL: panelUrl },
        verify: `cd ${PANEL_DIR} && grep -q "^APP_KEY=base64:" .env && echo "Clé applicative générée"`
      },
    {
      id: 'admin',
      title: 'Création du compte administrateur',
      script: `cd ${PANEL_DIR}
EXISTS=$(mariadb -N -B -e "SELECT COUNT(*) FROM panel.users WHERE email='$NX_ADMIN_EMAIL';")
if [ "$EXISTS" = "0" ]; then
  runuser -u www-data -- php8.3 artisan p:user:make --email="$NX_ADMIN_EMAIL" --username="$NX_ADMIN_USERNAME" --name-first="$NX_ADMIN_FIRST_NAME" --name-last="$NX_ADMIN_LAST_NAME" --password="$NX_ADMIN_PASSWORD" --admin=1
  echo "Compte administrateur créé."
else
  echo "Le compte administrateur existe déjà : création ignorée."
fi
`,
      verify: `mariadb -N -B -e "SELECT COUNT(*) FROM panel.users WHERE email='$NX_ADMIN_EMAIL' AND root_admin = 1;" | grep -qx 1 && echo "Administrateur vérifié en base"`
    },
    {
      id: 'cron_queue',
      title: 'Configuration des tâches Cron et du worker de files d’attente',
      script: `cat > ${PANEL_CRON} <<'NXCRON'
* * * * * www-data /usr/bin/php8.3 ${PANEL_DIR}/artisan schedule:run >> /dev/null 2>&1
NXCRON
chmod 644 ${PANEL_CRON}
cat > ${PANEL_UNIT} <<'NXUNIT'
[Unit]
Description=Pterodactyl Queue Worker
After=redis-server.service mariadb.service

[Service]
User=www-data
Group=www-data
Restart=always
ExecStart=/usr/bin/php8.3 ${PANEL_DIR}/artisan queue:work --queue=high,standard,low --sleep=3 --tries=3
StartLimitInterval=180
StartLimitBurst=30
RestartSec=5s

[Install]
WantedBy=multi-user.target
NXUNIT
systemctl daemon-reload
systemctl enable --now pteroq.service
`,
      verify: `systemctl is-active --quiet pteroq.service && test -f ${PANEL_CRON} && echo "Worker et cron actifs"`
    },
    {
      id: 'nginx_config',
      title: 'Configuration de Nginx pour le panel (domaine ou adresse IP)',
      env: { NX_SERVER_NAME: serverName },
      script: `cat > ${PANEL_NGINX} <<NXNGINX
server {
    listen 80;
    listen [::]:80;
    server_name \${NX_SERVER_NAME};

    root ${PANEL_DIR}/public;
    index index.php;
    charset utf-8;

    location / {
        try_files \\$uri \\$uri/ /index.php?\\$query_string;
    }

    location = /favicon.ico { access_log off; log_not_found off; }
    location = /robots.txt  { access_log off; log_not_found off; }

    access_log off;
    error_log  /var/log/nginx/pterodactyl.app-error.log error;

    client_max_body_size 100m;
    client_body_timeout 120s;
    sendfile off;

    location ~ \\.php\\$ {
        fastcgi_split_path_info ^(.+\\.php)(/.+)\\$;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param PHP_VALUE "upload_max_filesize = 100M \\n post_max_size=100M";
        fastcgi_param SCRIPT_FILENAME \\$document_root\\$fastcgi_script_name;
        fastcgi_param HTTP_PROXY "";
        fastcgi_intercept_errors off;
        fastcgi_buffer_size 16k;
        fastcgi_buffers 4 16k;
        fastcgi_connect_timeout 300;
        fastcgi_send_timeout 300;
        fastcgi_read_timeout 300;
    }

    location ~ /\\.ht {
        deny all;
    }
}
NXNGINX
ln -sf ${PANEL_NGINX} /etc/nginx/sites-enabled/pterodactyl.conf
if [ "$NX_SERVER_NAME" = "_" ] && [ -L /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
nginx -t
systemctl reload nginx
`,
      verify: 'nginx -t 2>&1 | grep successful >/dev/null && echo "Configuration Nginx valide"'
    }
  ]
  if (ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
  steps.push({
    id: 'verify',
    title: 'Vérification des services et de l’accès au panel',
    script: `systemctl is-active --quiet nginx php8.3-fpm mariadb redis-server pteroq
cd ${PANEL_DIR}
runuser -u www-data -- php8.3 artisan --version
${httpCodeSnippet(webProbe, '200|301|302|303|307|308')}PAGE=$(curl -k -s --max-time 20 ${webProbe} || true)
if ! printf '%s' "$PAGE" | grep -qi 'pterodactyl'; then echo "La page du panel Pterodactyl n’est pas servie par Nginx (site par défaut ?)." >&2; exit 1; fi
echo "Panel opérationnel."
`,
    verify: 'systemctl is-active --quiet pteroq.service'
  })
  return steps
}

export const pterodactylInstaller: InstallerModule = {
  id: 'pterodactyl',
  softwareId: 'pterodactyl',
  name: 'Pterodactyl Panel',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    const releases = await githubReleases('pterodactyl/panel', 5)
    return releases.map((r) => ({
      value: r.tag,
      label: `${r.tag}${/^v1\./.test(r.tag) ? ' (branche 1.x)' : /^v2\./.test(r.tag) ? ' (branche 2.x)' : ''}`,
      detail: r.publishedAt ? `Publiée le ${r.publishedAt.slice(0, 10)}` : undefined
    }))
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const access = resolveAccess(p, 'domain')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, [80])
    // Pterodactyl 2.x requires MariaDB 10.11+ (absent from Debian 11); 1.x still supports Debian 11.
    const isV2 = /^v2\./.test(ctx.version)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      versions: {
        ubuntu: ['22.04', '24.04', '26.04'],
        debian: isV2 ? ['12', '13'] : ['11', '12', '13']
      },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 2048,
      recRamMb: 4096,
      minDiskGb: 8,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) checks.push(check('Version Pterodactyl', false, `Version invalide : ${ctx.version}`))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine du panel', false, e))
    const ea = validateEmail(p.admin_email ?? '')
    checks.push(check('E-mail administrateur', !ea, ea ?? p.admin_email))
    const eu = validateUnixUser(p.admin_username ?? '')
    checks.push(check('Nom d’utilisateur administrateur', !eu, eu ?? p.admin_username))
    const firstOk = validAdminName(p.admin_first_name)
    const lastOk = validAdminName(p.admin_last_name)
    const nameHelp = 'Requis : lettres, espaces, apostrophe et tiret uniquement (50 caractères max).'
    checks.push(check('Prénom administrateur', firstOk, firstOk ? (p.admin_first_name ?? '').trim() : nameHelp))
    checks.push(check('Nom administrateur', lastOk, lastOk ? (p.admin_last_name ?? '').trim() : nameHelp))
    const ep = validateAppPassword(p.admin_password ?? '')
    checks.push(check('Mot de passe administrateur', !ep, ep ?? `Longueur ${p.admin_password?.length ?? 0} caractères`))
    const ed = validateSqlPassword(p.db_password ?? '')
    checks.push(check('Mot de passe MariaDB', !ed, ed ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) throw new Error('Version Pterodactyl invalide.')
    const access = resolveAccess(p, 'domain')
    if (access.errors.length) throw new Error(access.errors[0])
    const e1 = validateEmail(p.admin_email ?? '') ?? validateUnixUser(p.admin_username ?? '') ?? validateAppPassword(p.admin_password ?? '') ?? validateSqlPassword(p.db_password ?? '')
    if (e1) throw new Error(e1)
    if (!validAdminName(p.admin_first_name) || !validAdminName(p.admin_last_name)) throw new Error('Prénom ou nom administrateur invalide.')
    const ssl = access.ssl
    const safeHost = !validateHost(ctx.vps.host.trim()) ? ctx.vps.host.trim() : 'localhost'
    const baseUrl = accessUrl(access, { host: safeHost })
    const serverName = access.mode === 'domain' ? access.domain : '_'
    const webProbe =
      access.mode === 'domain'
        ? ssl
          ? `--resolve "${access.domain}:443:127.0.0.1" "https://${access.domain}/"`
          : `-H "Host: ${access.domain}" "http://127.0.0.1/"`
        : `"http://127.0.0.1/"`
    return {
      steps: buildPanelSteps(ctx.version, ssl, baseUrl, serverName, webProbe),
      meta: {
        units: ['nginx', 'php8.3-fpm', 'mariadb', 'redis-server', 'pteroq'],
        uninstallable: true,
        result: {
          url: baseUrl,
          adminUrl: `${baseUrl}/admin`,
          email: p.admin_email,
          username: p.admin_username,
          version: ctx.version,
          notes: [
            'Pterodactyl utilise MariaDB (base « panel », utilisateur « pterodactyl »), Redis, PHP 8.3, Nginx, le worker pteroq et le cron.',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'}`
              : 'Accès direct par l’adresse IP du VPS sur le port 80 (aucun domaine requis).',
            'Étape suivante : créez un nœud dans le panel (Admin → Nodes) puis installez Pterodactyl Wings avec l’ID et le jeton du nœud.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const access = resolveAccess(p, 'domain')
    const scheme = access.ssl ? 'https' : 'http'
    const codeCmd =
      access.mode === 'domain'
        ? access.ssl
          ? `curl -k -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve ${access.domain}:443:127.0.0.1 https://${access.domain}/`
          : `curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H 'Host: ${access.domain}' http://127.0.0.1/`
        : `curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1/`
    const res = await ctx.exec(
      `echo "UNITS=$(systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq 2>/dev/null | tr '\\n' ',' || true)"; echo "VERSION=$(cd ${PANEL_DIR} && runuser -u www-data -- php8.3 artisan --version 2>/dev/null | head -n 1 || true)"; echo "HTTP=$(${codeCmd} || true)"; echo "CRON=$(test -f ${PANEL_CRON} && echo ok || echo absent)"`,
      { sudo: true }
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const units = (vals.UNITS ?? '').split(',').filter(Boolean)
    const allActive = units.length === 5 && units.every((u) => u === 'active')
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const accessLabel = access.mode === 'domain' ? `Accès ${scheme}://${access.domain}` : 'Accès http://127.0.0.1/'
    const checks = [
      { label: 'Services (Nginx, PHP-FPM, MariaDB, Redis, pteroq)', status: allActive ? ('ok' as const) : ('error' as const), detail: units.join(', ') || 'aucun' },
      { label: 'Application Pterodactyl', status: vals.VERSION ? ('ok' as const) : ('error' as const), detail: vals.VERSION },
      { label: accessLabel, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` },
      { label: 'Tâche Cron', status: vals.CRON === 'ok' ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'domain')
    const safeHost = !validateHost(ctx.vps.host.trim()) ? ctx.vps.host.trim() : 'localhost'
    const baseUrl = accessUrl(access, { host: safeHost })
    return {
      url: baseUrl,
      adminUrl: `${baseUrl}/admin`,
      username: ctx.params.admin_username,
      email: ctx.params.admin_email,
      version: verify?.version ?? ctx.version,
      notes: ['Conservez l’adresse du panel et l’e-mail administrateur. Le mot de passe n’est jamais enregistré dans les journaux.']
    }
  },

  async uninstall(ctx: InstallerContext): Promise<PlanStep[]> {
    const access = resolveAccess(ctx.params, 'domain')
    const steps: PlanStep[] = [
      {
        id: 'uninstall',
        title: 'Désinstallation de Pterodactyl Panel',
        description: 'Arrête et retire le worker pteroq, le cron, le site Nginx et les fichiers du panel. MariaDB, Redis, PHP-FPM, Nginx et la base « panel » sont conservés.',
        script: `systemctl disable --now pteroq.service >/dev/null 2>&1 || true
rm -f ${PANEL_UNIT}
systemctl daemon-reload >/dev/null 2>&1 || true
rm -f ${PANEL_CRON}
rm -f /etc/nginx/sites-enabled/pterodactyl.conf ${PANEL_NGINX} /etc/nginx/conf.d/pterodactyl.conf
if command -v nginx >/dev/null 2>&1; then
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
fi
rm -rf ${PANEL_DIR}
echo "Pterodactyl Panel désinstallé (MariaDB, Redis, PHP-FPM, Nginx et la base « panel » sont conservés)."
`,
        verify: `! systemctl is-active --quiet pteroq.service 2>/dev/null && test ! -e ${PANEL_UNIT} && test ! -e ${PANEL_CRON} && test ! -e ${PANEL_NGINX} && test ! -e /etc/nginx/sites-enabled/pterodactyl.conf && test ! -e /etc/nginx/conf.d/pterodactyl.conf && test ! -d ${PANEL_DIR} && echo "Pterodactyl retiré"`
      }
    ]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

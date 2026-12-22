import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { accessHostPorts, certbotDeleteStep, certbotStep, check, collectHost, evaluateHost, httpCodeSnippet, makePreflight } from '../../src/main/deployment/installerKit'
import { phpMyAdminVersions } from '../../src/main/updates/versionService'
import { accessModeField, accessUrl, domainField, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validateHost, validateIpList, validatePort, validateUnixUser } from '../../src/shared/validators'

const fields: ParamField[] = [
  accessModeField('domain', 'Accès par sous-domaine/domaine derrière Nginx, ou accès direct par l’adresse IP du VPS sur le port 80.'),
  domainField('pma.mondomaine.fr', 'Requis en mode sous-domaine : Nginx sert phpMyAdmin sur le port 80 (et 443 avec HTTPS).'),
  sslField('true'),
  sslEmailField(),
  {
    key: 'db_mode',
    label: 'Serveur de base de données',
    type: 'select',
    default: 'local',
    group: 'database',
    options: [
      { label: 'Local — MariaDB sur ce VPS (installé si absent)', value: 'local' },
      { label: 'Externe — serveur MariaDB/MySQL existant', value: 'external' }
    ]
  },
  { key: 'db_host', label: 'Adresse du serveur SQL externe', type: 'text', default: '127.0.0.1', group: 'database', validate: 'host', placeholder: '10.0.0.5 ou db.mondomaine.fr', help: 'Utilisé uniquement en mode externe.' },
  { key: 'db_port', label: 'Port SQL', type: 'number', default: '3306', min: 1, max: 65535, group: 'database' },
  {
    key: 'web_user',
    label: 'Utilisateur de l’authentification HTTP',
    type: 'text',
    default: 'pmaadmin',
    required: true,
    group: 'access',
    validate: 'unix_user',
    help: 'Protège l’accès à phpMyAdmin avant la page de connexion SQL.'
  },
  { key: 'web_password', label: 'Mot de passe de l’authentification HTTP', type: 'password', secret: true, required: true, group: 'access', validate: 'app_password' },
  { key: 'allowed_ips', label: 'Restriction IP (facultatif)', type: 'text', group: 'advanced', validate: 'ip_list', placeholder: '203.0.113.10, 10.0.0.0/24', help: 'Laissez vide pour aucun filtrage. Sinon, seules ces adresses IP/CIDR pourront accéder à phpMyAdmin.' }
]

export const phpMyAdminInstaller: InstallerModule = {
  id: 'phpmyadmin',
  softwareId: 'phpmyadmin',
  name: 'phpMyAdmin',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    const versions = await phpMyAdminVersions()
    return versions.map((v) => ({ value: v.version, label: `phpMyAdmin ${v.version}`, detail: v.date ? `Publiée le ${v.date}` : undefined }))
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const access = resolveAccess(p, 'domain')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, [80])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      minVersions: { ubuntu: '22.04', debian: '12' },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine', false, e))
    const eu = validateUnixUser(p.web_user ?? '')
    checks.push(check('Utilisateur HTTP', !eu, eu ?? p.web_user))
    if ((p.db_mode ?? 'local') === 'external') {
      const eh = validateHost(p.db_host ?? '') ?? validatePort(p.db_port || '3306')
      checks.push(check('Serveur SQL externe', !eh, eh ?? `${p.db_host}:${p.db_port || '3306'}`))
    }
    if (p.allowed_ips) {
      const ei = validateIpList(p.allowed_ips)
      checks.push(check('Restriction IP', !ei, ei ?? p.allowed_ips))
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const version = ctx.version
    if (!/^5\.\d+\.\d+$/.test(version)) throw new Error('Version phpMyAdmin invalide.')
    const access = resolveAccess(p, 'domain')
    if (access.errors.length) throw new Error(access.errors[0])
    const ssl = access.ssl
    const steps: PlanStep[] = [
      {
        id: 'packages',
        title: 'Installation des dépendances (Nginx, PHP, outils)',
        script: `apt-get update -y
apt-get install -y nginx php-fpm php-mysql php-mbstring php-zip php-gd php-json php-curl unzip tar apache2-utils curl ca-certificates openssl
if [ "$NX_DB_MODE" = "local" ] && ! systemctl is-active --quiet mariadb 2>/dev/null; then
  apt-get install -y mariadb-server
  systemctl enable --now mariadb
fi
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl enable --now nginx "php\${PHP_VER}-fpm"
echo "PHP \${PHP_VER} prêt."
`,
        verify: `PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;'); systemctl is-active --quiet nginx "php\${PHP_VER}-fpm" && php -v | sed -n '1p'`
      },
      {
        id: 'download',
        title: 'Téléchargement de phpMyAdmin depuis la source officielle',
        description: 'files.phpmyadmin.net — archive officielle all-languages',
        script: `PMA_VERSION="$NX_VERSION"
rm -rf /usr/share/phpmyadmin
mkdir -p /usr/share/phpmyadmin
curl -fsSL -o /tmp/phpmyadmin.tar.gz "https://files.phpmyadmin.net/phpMyAdmin/\${PMA_VERSION}/phpMyAdmin-\${PMA_VERSION}-all-languages.tar.gz"
tar -xzf /tmp/phpmyadmin.tar.gz -C /usr/share/phpmyadmin --strip-components=1
rm -f /tmp/phpmyadmin.tar.gz
test -f /usr/share/phpmyadmin/index.php
echo "phpMyAdmin \${PMA_VERSION} extrait."
`
      },
      {
        id: 'configure',
        title: 'Configuration de phpMyAdmin, de l’authentification et de Nginx',
        script: `PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
BLOWFISH=$(openssl rand -hex 16)
DB_HOST="$NX_DB_HOST"; [ -z "$DB_HOST" ] && DB_HOST="127.0.0.1"
DB_PORT="$NX_DB_PORT"; [ -z "$DB_PORT" ] && DB_PORT="3306"
if [ "$NX_DB_MODE" = "local" ]; then DB_HOST="127.0.0.1"; DB_PORT="3306"; fi
CONF=/usr/share/phpmyadmin/config.inc.php
printf '%s\\n' '<?php' 'declare(strict_types=1);' > "$CONF"
printf '%s\\n' "\\$cfg['blowfish_secret'] = '\${BLOWFISH}';" >> "$CONF"
printf '%s\\n' "\\$i = 0;" >> "$CONF"
printf '%s\\n' "\\$i++;" >> "$CONF"
printf '%s\\n' "\\$cfg['Servers'][\\$i]['host'] = '\${DB_HOST}';" >> "$CONF"
printf '%s\\n' "\\$cfg['Servers'][\\$i]['port'] = '\${DB_PORT}';" >> "$CONF"
printf '%s\\n' "\\$cfg['Servers'][\\$i]['auth_type'] = 'cookie';" >> "$CONF"
printf '%s\\n' "\\$cfg['Servers'][\\$i]['compress'] = false;" >> "$CONF"
printf '%s\\n' "\\$cfg['Servers'][\\$i]['AllowNoPassword'] = false;" >> "$CONF"
printf '%s\\n' "\\$cfg['UploadDir'] = '';" "\\$cfg['SaveDir'] = '';" >> "$CONF"
SERVER_NAME="_"
if [ "$NX_ACCESS_MODE" = "domain" ]; then SERVER_NAME="$NX_DOMAIN"; fi
printf '%s\\n' "$NX_WEB_PASSWORD" | htpasswd -i -B -c /etc/nginx/.htpasswd-pma "$NX_WEB_USER" >/dev/null
chown root:www-data /etc/nginx/.htpasswd-pma
chmod 640 /etc/nginx/.htpasswd-pma
mkdir -p /etc/nginx/snippets
: > /etc/nginx/snippets/nx-pma-allow.conf
if [ -n "$NX_ALLOWED_IPS" ]; then
  OLDIFS=$IFS; IFS=','
  for ip in $NX_ALLOWED_IPS; do
    ip=$(printf '%s' "$ip" | tr -d ' ')
    [ -n "$ip" ] && printf 'allow %s;\\n' "$ip" >> /etc/nginx/snippets/nx-pma-allow.conf
  done
  IFS=$OLDIFS
  printf 'deny all;\\n' >> /etc/nginx/snippets/nx-pma-allow.conf
fi
cat > /etc/nginx/sites-available/nx-phpmyadmin.conf <<NXNGINX
server {
    listen 80;
    listen [::]:80;
    server_name \${SERVER_NAME};
    root /usr/share/phpmyadmin;
    index index.php index.html;
    access_log /var/log/nginx/nx-phpmyadmin.access.log;
    error_log /var/log/nginx/nx-phpmyadmin.error.log;
    client_max_body_size 64m;
    auth_basic "NX-UTILITAIRE - phpMyAdmin";
    auth_basic_user_file /etc/nginx/.htpasswd-pma;
    include /etc/nginx/snippets/nx-pma-allow.conf;
    location / { try_files \\$uri \\$uri/ =404; }
    location ~ \\.php\\$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/run/php/php\${PHP_VER}-fpm.sock;
        fastcgi_read_timeout 120s;
    }
    location ~ /\\.(?!well-known) { deny all; }
}
NXNGINX
ln -sf /etc/nginx/sites-available/nx-phpmyadmin.conf /etc/nginx/sites-enabled/nx-phpmyadmin.conf
if [ "$NX_ACCESS_MODE" = "ip" ] && [ -L /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
nginx -t
systemctl reload nginx
chown -R www-data:www-data /usr/share/phpmyadmin
echo "Configuration appliquée."
`,
        verify: `nginx -t 2>&1 | grep successful >/dev/null && test -s /etc/nginx/.htpasswd-pma && test -s /usr/share/phpmyadmin/config.inc.php && echo "Nginx et phpMyAdmin configurés"`
      }
    ]
    if (ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
    const urlExpr =
      access.mode === 'domain'
        ? ssl
          ? `--resolve "${access.domain}:443:127.0.0.1" "https://${access.domain}/"`
          : `-H "Host: ${access.domain}" "http://127.0.0.1/"`
        : `"http://127.0.0.1/"`
    steps.push({
      id: 'verify',
      title: 'Vérification du service et de l’accès web',
      script: `systemctl is-active --quiet nginx
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl is-active --quiet "php\${PHP_VER}-fpm"
${httpCodeSnippet(urlExpr, '401|403')}`,
      verify: 'echo "Service phpMyAdmin opérationnel"'
    })
    const baseUrl = accessUrl(access, { host: ctx.vps.host })
    return {
      steps,
      meta: {
        units: ['nginx'],
        uninstallable: true,
        result: {
          url: baseUrl,
          adminUrl: baseUrl,
          username: p.web_user,
          version,
          notes: [
            'Double authentification : HTTP Basic (utilisateur ci-dessus), puis connexion SQL sur la page phpMyAdmin.',
            p.allowed_ips ? `Accès limité aux adresses IP : ${p.allowed_ips}` : 'Aucune restriction IP configurée.',
            access.mode === 'domain'
              ? access.ssl
                ? 'Accès par le domaine avec HTTPS Let’s Encrypt (redirection HTTP vers HTTPS par Certbot).'
                : 'Accès par le domaine en HTTP : activez l’option SSL pour chiffrer les échanges.'
              : 'Accès direct par l’adresse IP du VPS sur le port 80 (aucun domaine requis).'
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
      `echo "NGINX=$(systemctl is-active nginx 2>/dev/null || true)"; echo "FPM=$(systemctl is-active "php$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')-fpm" 2>/dev/null || true)"; echo "HTTP=$(${codeCmd} || true)"; echo "VER=$(test -f /usr/share/phpmyadmin/index.php && echo ok || echo absent)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    // Without HTTP credentials the vhost must answer 401 (or 403 when an IP allowlist is configured);
    // a 200 here would mean another site (for example the default Nginx page) is served instead.
    const httpOk = /^(401|403)$/.test(vals.HTTP ?? '')
    const accessLabel = access.mode === 'domain' ? `Accès ${scheme}://${access.domain}` : 'Accès http://127.0.0.1/'
    const checks = [
      { label: 'Service nginx actif', status: vals.NGINX === 'active' ? ('ok' as const) : ('error' as const), detail: vals.NGINX },
      { label: 'PHP-FPM actif', status: vals.FPM === 'active' ? ('ok' as const) : ('error' as const), detail: vals.FPM },
      { label: accessLabel, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` },
      { label: 'Fichiers phpMyAdmin', status: vals.VER === 'ok' ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'domain')
    const url = accessUrl(access, { host: ctx.vps.host })
    return {
      url,
      adminUrl: url,
      username: ctx.params.web_user,
      version: verify?.version ?? ctx.version,
      notes: [
        'Connectez-vous d’abord avec l’authentification HTTP, puis avec un compte SQL autorisé.',
        'La base de données n’est jamais exposée directement : phpMyAdmin se connecte au serveur SQL configuré.'
      ]
    }
  },

  async update(ctx: InstallerContext): Promise<PlanStep[]> {
    const version = ctx.version
    if (!/^5\.\d+\.\d+$/.test(version)) throw new Error('Version phpMyAdmin invalide.')
    return [
      {
        id: 'update',
        title: `Mise à jour de phpMyAdmin vers ${version}`,
        description: 'Télécharge l’archive officielle, conserve config.inc.php puis bascule vers la nouvelle version. Nginx, PHP et l’authentification HTTP restent inchangés.',
        env: { NX_VERSION: version },
        script: `if [ ! -s /usr/share/phpmyadmin/config.inc.php ] && [ -s /usr/share/phpmyadmin.old/config.inc.php ]; then
  rm -rf /usr/share/phpmyadmin
  mv /usr/share/phpmyadmin.old /usr/share/phpmyadmin
fi
test -s /usr/share/phpmyadmin/config.inc.php
rm -rf /usr/share/phpmyadmin.new /usr/share/phpmyadmin.old
mkdir -p /usr/share/phpmyadmin.new
if ! curl -fsSL "https://files.phpmyadmin.net/phpMyAdmin/\${NX_VERSION}/phpMyAdmin-\${NX_VERSION}-all-languages.tar.gz" | tar -xz -C /usr/share/phpmyadmin.new --strip-components=1; then
  rm -rf /usr/share/phpmyadmin.new
  echo "Téléchargement de phpMyAdmin échoué." >&2
  exit 1
fi
if [ ! -s /usr/share/phpmyadmin.new/index.php ]; then
  rm -rf /usr/share/phpmyadmin.new
  echo "Archive phpMyAdmin invalide." >&2
  exit 1
fi
cp -p /usr/share/phpmyadmin/config.inc.php /usr/share/phpmyadmin.new/config.inc.php
chown -R www-data:www-data /usr/share/phpmyadmin.new
mv /usr/share/phpmyadmin /usr/share/phpmyadmin.old
if ! mv /usr/share/phpmyadmin.new /usr/share/phpmyadmin; then
  rm -rf /usr/share/phpmyadmin.new
  mv /usr/share/phpmyadmin.old /usr/share/phpmyadmin
  echo "Basculement vers la nouvelle version impossible : ancienne version restaurée." >&2
  exit 1
fi
rm -rf /usr/share/phpmyadmin.old
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
if systemctl is-active --quiet "php\${PHP_VER}-fpm" 2>/dev/null; then
  systemctl reload "php\${PHP_VER}-fpm" >/dev/null 2>&1 || true
fi
echo "phpMyAdmin \${NX_VERSION} installé."
`,
        verify: 'test -s /usr/share/phpmyadmin/index.php && test -s /usr/share/phpmyadmin/config.inc.php && test ! -e /usr/share/phpmyadmin.old && echo "phpMyAdmin à jour"'
      }
    ]
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'domain')
    const steps: PlanStep[] = [
      {
        id: 'uninstall',
        title: 'Désinstallation de phpMyAdmin',
        description: 'Retire le site, l’authentification HTTP et les fichiers phpMyAdmin. Nginx, PHP et la base de données ne sont pas supprimés.',
        script: `rm -f /etc/nginx/sites-enabled/nx-phpmyadmin.conf /etc/nginx/sites-available/nx-phpmyadmin.conf
rm -f /etc/nginx/.htpasswd-pma /etc/nginx/snippets/nx-pma-allow.conf
rm -rf /usr/share/phpmyadmin
if command -v nginx >/dev/null 2>&1; then
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
fi
echo "phpMyAdmin désinstallé (Nginx, PHP et les bases de données sont conservés)."
`,
        verify: 'test ! -e /usr/share/phpmyadmin/index.php && test ! -e /etc/nginx/sites-available/nx-phpmyadmin.conf && echo "phpMyAdmin retiré"'
      }
    ]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

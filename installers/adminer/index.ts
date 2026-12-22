import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { accessHostPorts, certbotDeleteStep, certbotStep, check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { githubReleases } from '../../src/main/updates/versionService'
import {
  accessModeField,
  accessUrl,
  domainField,
  resolveAccess,
  sslEmailField,
  sslField
} from '../../src/shared/access'
import { validateAppPassword, validatePort, validateUnixUser } from '../../src/shared/validators'

const fields: ParamField[] = [
  accessModeField('ip', 'Accès direct par IP et port, ou par un sous-domaine derrière Nginx (HTTPS Let’s Encrypt facultatif).'),
  domainField('adminer.mondomaine.fr', 'Requis en mode sous-domaine : Nginx sert Adminer sur le port 80 (et 443 avec HTTPS).'),
  sslField('false', 'Requiert un domaine pointé vers le VPS et le port 80 (défi HTTP-01 de Certbot).'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port HTTP d’Adminer (mode adresse IP)',
    type: 'number',
    default: '80',
    min: 1,
    max: 65535,
    group: 'general',
    accessOnly: 'ip',
    help: 'Le port doit être libre : si Nginx occupe déjà le port 80 (autre site), choisissez un autre port. Utilisé uniquement en mode adresse IP.'
  },
  {
    key: 'web_user',
    label: 'Utilisateur de l’authentification HTTP',
    type: 'text',
    default: 'dbadmin',
    required: true,
    group: 'access',
    validate: 'unix_user',
    help: 'Protège l’accès à Adminer avant la page de connexion SQL.'
  },
  {
    key: 'web_password',
    label: 'Mot de passe de l’authentification HTTP',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    validate: 'app_password'
  }
]

export const adminerInstaller: InstallerModule = {
  id: 'adminer',
  softwareId: 'adminer',
  name: 'Adminer',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    const releases = await githubReleases('vrana/adminer', 5)
    return releases.map((r) => ({
      value: r.version,
      label: `Adminer ${r.version}`,
      detail: r.publishedAt ? `Publiée le ${r.publishedAt.slice(0, 10)} — fichier PHP unique officiel` : 'Fichier PHP unique officiel'
    }))
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const access = resolveAccess(p, 'ip')
    const port = Number(p.port || '80')
    const portErr = validatePort(port)
    // The service port is only used in IP mode; domain mode goes through Nginx on 80/443.
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, access.mode === 'domain' || portErr ? [] : [port])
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
    if (access.mode === 'ip' && portErr) checks.push(check('Port', false, portErr))
    const eu = validateUnixUser(p.web_user ?? '')
    checks.push(check('Utilisateur HTTP', !eu, eu ?? p.web_user))
    const ep = validateAppPassword(p.web_password ?? '')
    checks.push(check('Mot de passe HTTP', !ep, ep ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const version = ctx.version
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Version Adminer invalide.')
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const port = Number(p.port || '80')
    if (access.mode === 'ip') {
      const portErr = validatePort(port)
      if (portErr) throw new Error(portErr)
    }
    const eUser = validateUnixUser(p.web_user ?? '')
    if (eUser) throw new Error(eUser)
    const ePass = validateAppPassword(p.web_password ?? '')
    if (ePass) throw new Error(ePass)
    const probeArgs =
      access.mode === 'domain'
        ? access.ssl
          ? `-k --resolve "${access.domain}:443:127.0.0.1" "https://${access.domain}/"`
          : `-H "Host: ${access.domain}" "http://127.0.0.1/"`
        : `-H "Host: _" "http://127.0.0.1:${port}/"`

    const steps: PlanStep[] = [
      {
        id: 'packages',
        title: 'Installation des dépendances (Nginx, PHP, outils)',
        script: `apt-get update -y
apt-get install -y nginx php-fpm php-mysql php-pgsql php-sqlite3 php-mbstring unzip curl ca-certificates openssl apache2-utils
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl enable --now nginx "php\${PHP_VER}-fpm"
echo "PHP \${PHP_VER} prêt."
`,
        verify: `PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;'); systemctl is-active --quiet nginx "php\${PHP_VER}-fpm" && php -v | sed -n '1p'`
      },
      {
        id: 'download',
        title: 'Téléchargement d’Adminer depuis la source officielle',
        description: 'Release GitHub officielle vrana/adminer — fichier PHP unique',
        script: `ADMINER_VERSION="$NX_VERSION"
mkdir -p /usr/share/adminer
rm -f /usr/share/adminer/index.php
curl -fsSL -o /usr/share/adminer/index.php "https://github.com/vrana/adminer/releases/download/v\${ADMINER_VERSION}/adminer-\${ADMINER_VERSION}.php"
test -s /usr/share/adminer/index.php
php -l /usr/share/adminer/index.php >/dev/null
chown -R www-data:www-data /usr/share/adminer
echo "Adminer \${ADMINER_VERSION} téléchargé."
`,
        verify: 'test -s /usr/share/adminer/index.php && php -l /usr/share/adminer/index.php >/dev/null && echo "Fichier Adminer valide"'
      },
      {
        id: 'configure',
        title: 'Configuration de l’authentification HTTP et de Nginx',
        script: `PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
LISTEN_PORT="$NX_PORT"
if [ "$NX_ACCESS_MODE" = "domain" ]; then LISTEN_PORT=80; fi
SERVER_NAME="_"
if [ "$NX_ACCESS_MODE" = "domain" ] && [ -n "$NX_DOMAIN" ]; then SERVER_NAME="$NX_DOMAIN"; fi
printf '%s\\n' "$NX_WEB_PASSWORD" | htpasswd -i -B -c /etc/nginx/.htpasswd-adminer "$NX_WEB_USER" >/dev/null
chown root:www-data /etc/nginx/.htpasswd-adminer
chmod 640 /etc/nginx/.htpasswd-adminer
cat > /etc/nginx/sites-available/nx-adminer.conf <<NXNGINX
server {
    listen \${LISTEN_PORT};
    listen [::]:\${LISTEN_PORT};
    server_name \${SERVER_NAME};
    root /usr/share/adminer;
    index index.php;
    access_log /var/log/nginx/nx-adminer.access.log;
    error_log /var/log/nginx/nx-adminer.error.log;
    client_max_body_size 64m;
    auth_basic "NX-UTILITAIRE - Adminer";
    auth_basic_user_file /etc/nginx/.htpasswd-adminer;
    location / { try_files \\$uri \\$uri/ =404; }
    location ~ \\.php\\$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/run/php/php\${PHP_VER}-fpm.sock;
        fastcgi_read_timeout 120s;
    }
    location ~ /\\.(?!well-known) { deny all; }
}
NXNGINX
if [ "$LISTEN_PORT" = "80" ] && [ "$NX_ACCESS_MODE" != "domain" ] && [ -L /etc/nginx/sites-enabled/default ]; then
  rm -f /etc/nginx/sites-enabled/default
fi
ln -sf /etc/nginx/sites-available/nx-adminer.conf /etc/nginx/sites-enabled/nx-adminer.conf
nginx -t
systemctl reload nginx
echo "Configuration appliquée."
`,
        verify: `nginx -t 2>&1 | grep successful >/dev/null && test -s /etc/nginx/.htpasswd-adminer && test -s /usr/share/adminer/index.php && echo "Nginx et Adminer configurés"`
      }
    ]
    if (access.ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
    steps.push({
      id: 'verify',
      title: 'Vérification du service et de l’accès protégé',
      script: `systemctl is-active --quiet nginx
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl is-active --quiet "php\${PHP_VER}-fpm"
UNAUTH=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 ${probeArgs} || true)
if [ "$UNAUTH" != "401" ]; then echo "L’accès sans identifiants devrait renvoyer 401 (obtenu : $UNAUTH)." >&2; exit 1; fi
OK=0
CODE=000
for i in $(seq 1 20); do
  CODE=$(curl -s -u "$NX_WEB_USER:$NX_WEB_PASSWORD" -o /tmp/nx-adminer-check.html -w '%{http_code}' --max-time 15 ${probeArgs} || true)
  if [ "$CODE" = "200" ] && grep -qi 'adminer' /tmp/nx-adminer-check.html 2>/dev/null; then OK=1; break; fi
  sleep 2
done
rm -f /tmp/nx-adminer-check.html
if [ "$OK" != "1" ]; then echo "Adminer ne répond pas correctement avec les identifiants (code $CODE)." >&2; exit 1; fi
echo "Adminer répond (HTTP 200 après authentification, 401 sans identifiants)."
`,
      verify: 'echo "Adminer opérationnel"'
    })

    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      steps,
      meta: {
        units: ['nginx'],
        uninstallable: true,
        result: {
          url,
          adminUrl: url,
          username: p.web_user,
          version,
          notes: [
            'Double protection : authentification HTTP (identifiants ci-dessus), puis page de connexion Adminer (système, serveur, utilisateur SQL, mot de passe).',
            'Adminer gère MySQL/MariaDB, PostgreSQL et SQLite. Pour une base locale, utilisez le serveur « 127.0.0.1 » et le port correspondant.',
            access.mode === 'domain'
              ? `Domaine : ${access.domain}${access.ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP (activez HTTPS pour chiffrer les échanges).'}`
              : `Accès direct par IP sur le port ${port} (aucun domaine renseigné).`,
            access.mode === 'domain' && access.ssl
              ? 'Certificat renouvelé automatiquement par Certbot.'
              : access.mode === 'domain'
                ? 'Pour HTTPS, cochez l’option SSL et renseignez un e-mail Let’s Encrypt.'
                : 'Pour un accès par sous-domaine avec HTTPS, choisissez le mode « Sous-domaine ou domaine ».'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const access = resolveAccess(p, 'ip')
    const portNum = Number(p.port || '80')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 80
    const curlArgs =
      access.mode === 'domain'
        ? access.ssl
          ? `-k --resolve '${access.domain}:443:127.0.0.1' 'https://${access.domain}/'`
          : `-H 'Host: ${access.domain}' 'http://127.0.0.1/'`
        : `-H 'Host: _' 'http://127.0.0.1:${port}/'`
    const res = await ctx.exec(
      `echo "NGINX=$(systemctl is-active nginx 2>/dev/null || true)"; echo "FPM=$(systemctl is-active "php$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')-fpm" 2>/dev/null || true)"; echo "UNAUTH=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 ${curlArgs} || true)"; echo "FILE=$(test -s /usr/share/adminer/index.php && echo ok || echo absent)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Service nginx actif', status: vals.NGINX === 'active' ? ('ok' as const) : ('error' as const), detail: vals.NGINX },
      { label: 'PHP-FPM actif', status: vals.FPM === 'active' ? ('ok' as const) : ('error' as const), detail: vals.FPM },
      { label: 'Authentification HTTP active (401 sans identifiants)', status: vals.UNAUTH === '401' ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.UNAUTH}` },
      { label: 'Fichier Adminer présent', status: vals.FILE === 'ok' ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const p = ctx.params
    const access = resolveAccess(p, 'ip')
    const port = p.port || '80'
    const url = accessUrl(access, { host: ctx.vps.host, port })
    return {
      url,
      adminUrl: url,
      username: p.web_user,
      version: verify?.version ?? ctx.version,
      notes: ['Connectez-vous d’abord avec l’authentification HTTP, puis sur la page Adminer avec un compte SQL autorisé.']
    }
  },

  async update(ctx: InstallerContext): Promise<PlanStep[]> {
    const version = ctx.version
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Version Adminer invalide.')
    return [
      {
        id: 'update',
        title: `Mise à jour d’Adminer vers ${version}`,
        description: 'Télécharge le fichier PHP officiel, le valide puis remplace uniquement /usr/share/adminer/index.php. L’authentification HTTP et Nginx ne changent pas.',
        env: { NX_VERSION: version },
        script: `mkdir -p /usr/share/adminer
TMP=$(mktemp /tmp/nx-adminer-update.XXXXXX.php)
if ! curl -fsSL -o "$TMP" "https://github.com/vrana/adminer/releases/download/v\${NX_VERSION}/adminer-\${NX_VERSION}.php" || ! test -s "$TMP" || ! php -l "$TMP" >/dev/null; then
  rm -f "$TMP"
  echo "Téléchargement ou validation d’Adminer échoué." >&2
  exit 1
fi
install -m 644 -o www-data -g www-data "$TMP" /usr/share/adminer/index.php
rm -f "$TMP"
echo "Adminer \${NX_VERSION} installé."
`,
        verify: 'test -s /usr/share/adminer/index.php && php -l /usr/share/adminer/index.php >/dev/null && echo "Fichier Adminer valide"'
      }
    ]
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const steps: PlanStep[] = [
      {
        id: 'uninstall',
        title: 'Désinstallation d’Adminer',
        description: 'Retire le site, l’authentification HTTP et le fichier Adminer. Nginx et PHP ne sont pas supprimés.',
        script: `rm -f /etc/nginx/sites-enabled/nx-adminer.conf /etc/nginx/sites-available/nx-adminer.conf /etc/nginx/.htpasswd-adminer
rm -rf /usr/share/adminer
if command -v nginx >/dev/null 2>&1; then
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
fi
echo "Adminer désinstallé (Nginx et PHP sont conservés)."
`,
        verify: 'test ! -e /usr/share/adminer/index.php && test ! -e /etc/nginx/sites-available/nx-adminer.conf && echo "Adminer retiré"'
      }
    ]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

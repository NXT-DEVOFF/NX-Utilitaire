import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { certbotStep, check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { githubReleases } from '../../src/main/updates/versionService'
import { validateAppPassword, validateDomain, validateEmail, validatePort, validateUnixUser } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'port',
    label: 'Port HTTP d’Adminer',
    type: 'number',
    default: '80',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Le port doit être libre : si Nginx occupe déjà le port 80 (autre site), choisissez un autre port.'
  },
  {
    key: 'domain',
    label: 'Domaine d’Adminer',
    type: 'domain',
    group: 'domain',
    placeholder: 'adminer.mondomaine.fr',
    help: 'Facultatif. Sans domaine, Adminer répond sur l’adresse IP du VPS et le port choisi. Requis pour HTTPS.'
  },
  {
    key: 'ssl',
    label: 'Activer HTTPS (Let’s Encrypt)',
    type: 'checkbox',
    default: 'false',
    group: 'domain',
    help: 'Requiert un domaine pointé vers le VPS et le port 80 (défi HTTP-01 de Certbot).'
  },
  {
    key: 'ssl_email',
    label: 'E-mail Let’s Encrypt',
    type: 'email',
    group: 'domain',
    placeholder: 'admin@mondomaine.fr',
    help: 'Requis si HTTPS est activé.'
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
    const port = Number(p.port || '80')
    const portErr = validatePort(port)
    const ssl = p.ssl === 'true'
    const domain = (p.domain ?? '').trim()
    const ports: number[] = []
    if (!portErr) ports.push(port)
    if (ssl && port === 80 && !ports.includes(443)) ports.push(443)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      versions: { ubuntu: ['22.04', '24.04'], debian: ['12', '13'] },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      minDiskGb: 2,
      systemd: true,
      freePorts: ports
    })
    if (portErr) checks.push(check('Port', false, portErr))
    if (domain) {
      const e = validateDomain(domain)
      checks.push(check('Domaine', !e, e ?? domain))
    }
    if (ssl) {
      if (!domain) checks.push(check('HTTPS', false, 'Un domaine est requis pour activer HTTPS.'))
      if (port !== 80) checks.push(check('HTTPS', false, 'Certbot exige le port 80 : utilisez le port 80 ou désactivez HTTPS.'))
      const e = validateEmail(p.ssl_email ?? '')
      checks.push(check('E-mail Let’s Encrypt', !e, e ?? p.ssl_email))
    }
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
    const port = Number(p.port || '80')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const ssl = p.ssl === 'true'
    const domain = (p.domain ?? '').trim()
    if (domain) {
      const e = validateDomain(domain)
      if (e) throw new Error(e)
    }
    if (ssl) {
      if (!domain) throw new Error('Un domaine est requis pour activer HTTPS.')
      if (port !== 80) throw new Error('Certbot exige le port 80 : utilisez le port 80 ou désactivez HTTPS.')
      const e = validateEmail(p.ssl_email ?? '')
      if (e) throw new Error(e)
    }
    const eUser = validateUnixUser(p.web_user ?? '')
    if (eUser) throw new Error(eUser)
    const ePass = validateAppPassword(p.web_password ?? '')
    if (ePass) throw new Error(ePass)
    const scheme = ssl && domain ? 'https' : 'http'
    const hostHeader = domain || '_'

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
SERVER_NAME="$NX_DOMAIN"
[ -z "$SERVER_NAME" ] && SERVER_NAME="_"
printf '%s\\n' "$NX_WEB_PASSWORD" | htpasswd -i -B -c /etc/nginx/.htpasswd-adminer "$NX_WEB_USER" >/dev/null
chown root:www-data /etc/nginx/.htpasswd-adminer
chmod 640 /etc/nginx/.htpasswd-adminer
cat > /etc/nginx/sites-available/nx-adminer.conf <<NXNGINX
server {
    listen \${NX_PORT};
    listen [::]:\${NX_PORT};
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
if [ "$NX_PORT" = "80" ] && [ -z "$NX_DOMAIN" ] && [ -L /etc/nginx/sites-enabled/default ]; then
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
    if (ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
    steps.push({
      id: 'verify',
      title: 'Vérification du service et de l’accès protégé',
      script: `systemctl is-active --quiet nginx
PHP_VER=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl is-active --quiet "php\${PHP_VER}-fpm"
if [ "$NX_SSL" = "true" ]; then
  ARGS=(-k --resolve "$NX_DOMAIN:443:127.0.0.1" "https://$NX_DOMAIN/")
else
  ARGS=(-H "Host: \${SERVER_HOST}" "http://127.0.0.1:$NX_PORT/")
fi
UNAUTH=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "\${ARGS[@]}" || true)
if [ "$UNAUTH" != "401" ]; then echo "L’accès sans identifiants devrait renvoyer 401 (obtenu : $UNAUTH)." >&2; exit 1; fi
OK=0
CODE=000
for i in $(seq 1 20); do
  CODE=$(curl -s -u "$NX_WEB_USER:$NX_WEB_PASSWORD" -o /tmp/nx-adminer-check.html -w '%{http_code}' --max-time 15 "\${ARGS[@]}" || true)
  if [ "$CODE" = "200" ] && grep -qi 'adminer' /tmp/nx-adminer-check.html 2>/dev/null; then OK=1; break; fi
  sleep 2
done
rm -f /tmp/nx-adminer-check.html
if [ "$OK" != "1" ]; then echo "Adminer ne répond pas correctement avec les identifiants (code $CODE)." >&2; exit 1; fi
echo "Adminer répond (HTTP 200 après authentification, 401 sans identifiants)."
`.replace('${SERVER_HOST}', hostHeader),
      verify: 'echo "Adminer opérationnel"'
    })

    return {
      steps,
      meta: {
        units: ['nginx'],
        supportsUpdate: false,
        uninstallable: false,
        result: {
          url: domain ? `${scheme}://${domain}${!ssl ? `:${port}` : ''}` : `http://${ctx.vps.host}:${port}`,
          adminUrl: domain ? `${scheme}://${domain}${!ssl ? `:${port}` : ''}` : `http://${ctx.vps.host}:${port}`,
          username: p.web_user,
          version,
          notes: [
            'Double protection : authentification HTTP (identifiants ci-dessus), puis page de connexion Adminer (système, serveur, utilisateur SQL, mot de passe).',
            'Adminer gère MySQL/MariaDB, PostgreSQL et SQLite. Pour une base locale, utilisez le serveur « 127.0.0.1 » et le port correspondant.',
            domain ? `Domaine : ${domain}${ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'}` : `Accès direct par IP sur le port ${port} (aucun domaine renseigné).`,
            ssl ? 'Certificat renouvelé automatiquement par Certbot.' : 'Pour HTTPS, renseignez un domaine sur le port 80 et activez l’option SSL.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const ssl = p.ssl === 'true'
    const rawDomain = (p.domain ?? '').trim()
    const domain = rawDomain && !validateDomain(rawDomain) ? rawDomain : ''
    const portNum = Number(p.port || '80')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 80
    const curlArgs = ssl && domain
      ? `-k --resolve '${domain}:443:127.0.0.1' 'https://${domain}/'`
      : domain
        ? `-H 'Host: ${domain}' 'http://127.0.0.1:${port}/'`
        : `'http://127.0.0.1:${port}/'`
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
    const ssl = p.ssl === 'true'
    const domain = (p.domain ?? '').trim()
    const port = p.port || '80'
    const url = domain ? `${ssl ? 'https' : 'http'}://${domain}${ssl ? '' : `:${port}`}` : `http://${ctx.vps.host}:${port}`
    return {
      url,
      adminUrl: url,
      username: p.web_user,
      version: verify?.version ?? ctx.version,
      notes: ['Connectez-vous d’abord avec l’authentification HTTP, puis sur la page Adminer avec un compte SQL autorisé.']
    }
  }
}

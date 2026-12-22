import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { accessMode, accessModeField, domainField, sslEmailField, urlHost } from '../../src/shared/access'
import { validateDomain, validateEmail, validatePort } from '../../src/shared/validators'

const TARGET_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$/

function validTarget(value: string): boolean {
  const v = value.trim()
  if (!TARGET_RE.test(v)) return false
  const port = Number(v.slice(v.lastIndexOf(':') + 1))
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

const fields: ParamField[] = [
  {
    key: 'site_mode',
    label: 'Type de site',
    type: 'select',
    default: 'static',
    group: 'general',
    options: [
      { label: 'Site statique (page d’accueil de démonstration)', value: 'static' },
      { label: 'Proxy inverse vers une application', value: 'proxy' }
    ]
  },
  {
    key: 'proxy_target',
    label: 'Cible du proxy inverse (hôte:port)',
    type: 'text',
    default: '',
    group: 'general',
    placeholder: '127.0.0.1:3000',
    help: 'Requis en mode proxy inverse. Exemple : 127.0.0.1:3000 pour une application locale.'
  },
  accessModeField(
    'ip',
    'Sans domaine, Caddy sert le site en HTTP sur le port choisi. Avec un sous-domaine pointé vers le VPS, Caddy obtient et renouvelle automatiquement le certificat HTTPS (ports 80 et 443 requis).'
  ),
  domainField('caddy.mondomaine.fr', 'Requis en mode sous-domaine : Caddy sert le site pour ce domaine avec HTTPS automatique (Let’s Encrypt).'),
  {
    ...sslEmailField(),
    help: 'Facultatif, recommandé avec un domaine (avis d’expiration du certificat).'
  },
  {
    key: 'port',
    label: 'Port HTTP (mode adresse IP)',
    type: 'number',
    default: '80',
    min: 1,
    max: 65535,
    group: 'general',
    accessOnly: 'ip',
    help: 'Utilisé uniquement lorsque le mode d’accès est « Adresse IP » (exemple : 8080).'
  }
]

export const caddyInstaller: InstallerModule = {
  id: 'caddy',
  softwareId: 'caddy',
  name: 'Caddy',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'stable',
        label: 'Dépôt APT officiel Caddy (canal stable)',
        detail: 'Dépôt Cloudsmith officiel du projet Caddy — dernière version stable 2.x'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '80')
    const portErr = validatePort(port)
    const mode = accessMode(p, 'ip')
    const rawDomain = (p.domain ?? '').trim()
    const ports = mode === 'domain' ? [80, 443] : portErr ? [] : [port]
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      minVersions: { ubuntu: '20.04', debian: '11' },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true,
      freePorts: ports
    })
    if (mode === 'domain') {
      if (!rawDomain) checks.push(check('Domaine', false, 'Un domaine est requis pour un accès par sous-domaine ou domaine (ou choisissez l’accès par adresse IP).'))
      else {
        const e = validateDomain(rawDomain)
        checks.push(check('Domaine', !e, e ?? rawDomain))
      }
    } else if (portErr) checks.push(check('Port', false, portErr))
    if (p.ssl_email) {
      const e = validateEmail(p.ssl_email)
      checks.push(check('E-mail ACME', !e, e ?? p.ssl_email))
    }
    if ((p.site_mode ?? 'static') === 'proxy') {
      const ok = validTarget(p.proxy_target ?? '')
      checks.push(check('Cible du proxy inverse', ok, ok ? p.proxy_target : 'Format attendu : hôte:port (exemple 127.0.0.1:3000).'))
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const siteMode = p.site_mode === 'proxy' ? 'proxy' : 'static'
    const target = (p.proxy_target ?? '').trim()
    if (siteMode === 'proxy' && !validTarget(target)) throw new Error('Cible du proxy inverse invalide (format hôte:port, exemple 127.0.0.1:3000).')
    const mode = accessMode(p, 'ip')
    const rawDomain = (p.domain ?? '').trim()
    let domain = ''
    if (mode === 'domain') {
      if (!rawDomain) throw new Error('Un domaine est requis pour un accès par sous-domaine ou domaine (ou choisissez l’accès par adresse IP).')
      const e = validateDomain(rawDomain)
      if (e) throw new Error(e)
      domain = rawDomain
    }
    const email = domain ? (p.ssl_email ?? '').trim() : ''
    if (email) {
      const e = validateEmail(email)
      if (e) throw new Error(e)
    }
    const port = Number(p.port || '80')
    if (mode === 'ip') {
      const e = validatePort(port)
      if (e) throw new Error(e)
    }
    const url = domain ? `https://${domain}` : `http://${urlHost(ctx.vps.host)}:${port}`

    const steps: PlanStep[] = [
      {
        id: 'install',
        title: 'Installation de Caddy depuis le dépôt APT officiel',
        description: 'Dépôt Cloudsmith caddy/stable (clé de signature et source APT officielles)',
        script: `apt-get update -y
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y
apt-get install -y caddy
systemctl enable caddy
echo "Caddy installé."
`,
        verify: 'caddy version | sed -n "1p"'
      },
      {
        id: 'configure',
        title: 'Configuration du Caddyfile et du site',
        description: 'Site statique de démonstration ou proxy inverse, HTTPS automatique si un domaine est renseigné',
        env: { NX_DOMAIN: domain },
        script: `mkdir -p /srv/nxcaddy
cat > /srv/nxcaddy/index.html <<'NXHTML'
<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><title>NX-UTILITAIRE — Caddy</title></head>
<body><h1>NX-UTILITAIRE — Caddy</h1><p>Serveur web Caddy opérationnel.</p></body>
</html>
NXHTML
if id caddy >/dev/null 2>&1; then chown -R caddy:caddy /srv/nxcaddy; else chown -R www-data:www-data /srv/nxcaddy; fi
chmod -R a+rX /srv/nxcaddy
if [ -n "$NX_DOMAIN" ]; then SITE_ADDR="$NX_DOMAIN"; else SITE_ADDR=":$NX_PORT"; fi
{
  if [ -n "$NX_DOMAIN" ] && [ -n "$NX_SSL_EMAIL" ]; then
    printf '{\\n\\temail %s\\n}\\n\\n' "$NX_SSL_EMAIL"
  fi
  printf '%s {\\n' "$SITE_ADDR"
  if [ "$NX_SITE_MODE" = "proxy" ]; then
    printf '\\treverse_proxy %s\\n' "$NX_PROXY_TARGET"
  else
    printf '\\troot * /srv/nxcaddy\\n\\tfile_server\\n'
  fi
  printf '}\\n'
} > /etc/caddy/Caddyfile
caddy fmt --overwrite /etc/caddy/Caddyfile >/dev/null 2>&1 || true
caddy validate --config /etc/caddy/Caddyfile
systemctl restart caddy
echo "Caddyfile appliqué."
`,
        verify: 'caddy validate --config /etc/caddy/Caddyfile 2>&1 | grep "Valid configuration" >/dev/null && systemctl is-active --quiet caddy && echo "Caddy actif"'
      },
      {
        id: 'verify',
        title: 'Vérification du service et de l’accès web',
        env: { NX_DOMAIN: domain },
        script: `systemctl is-active --quiet caddy
if [ -n "$NX_DOMAIN" ]; then
  URL_ARGS=(-k --resolve "$NX_DOMAIN:443:127.0.0.1" "https://$NX_DOMAIN/")
else
  URL_ARGS=("http://127.0.0.1:$NX_PORT/")
fi
CODE=000
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "\${URL_ARGS[@]}" || true)
  if [ "$CODE" = "200" ]; then break; fi
  sleep 2
done
if [ "$CODE" != "200" ]; then echo "Caddy ne répond pas correctement (code $CODE)." >&2; exit 1; fi
echo "Caddy répond (HTTP 200)."
`,
        verify: 'echo "Caddy opérationnel"'
      }
    ]

    return {
      steps,
      meta: {
        units: ['caddy'],
        uninstallable: true,
        result: {
          url,
          adminUrl: url,
          version: 'stable',
          notes: [
            domain
              ? `Caddy sert le site pour ${domain} avec HTTPS automatique (certificat Let’s Encrypt obtenu et renouvelé par Caddy).`
              : `Caddy sert le site en HTTP sur le port ${port} (aucun domaine renseigné, pas de certificat).`,
            siteMode === 'proxy' ? `Proxy inverse vers ${target}.` : 'Site statique : page d’accueil dans /srv/nxcaddy/index.html.',
            'Configuration : /etc/caddy/Caddyfile. Données et certificats : /var/lib/caddy.',
            'Le pare-feu du VPS n’a pas été modifié.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const rawDomain = (ctx.params.domain ?? '').trim()
    const domain = accessMode(ctx.params, 'ip') === 'domain' && rawDomain && !validateDomain(rawDomain) ? rawDomain : ''
    const portNum = Number(ctx.params.port || '80')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 80
    const curlArgs = domain
      ? `-k --resolve '${domain}:443:127.0.0.1' 'https://${domain}/'`
      : `'http://127.0.0.1:${port}/'`
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active caddy 2>/dev/null || true)"; echo "TEST=$(caddy validate --config /etc/caddy/Caddyfile 2>&1 | tr '\\n' ' ' || true)"; echo "VERSION=$(caddy version 2>/dev/null | awk '{print $1}' || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 ${curlArgs} || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Service caddy actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Configuration Caddyfile valide', status: /Valid configuration/.test(vals.TEST ?? '') ? ('ok' as const) : ('error' as const), detail: vals.TEST },
      { label: `Accès ${domain ? `https://${domain}` : `http://127.0.0.1:${port}`}`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    const version = (vals.VERSION ?? '').replace(/^v/, '') || undefined
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const rawDomain = (ctx.params.domain ?? '').trim()
    const domain = accessMode(ctx.params, 'ip') === 'domain' && rawDomain && !validateDomain(rawDomain) ? rawDomain : ''
    const port = ctx.params.port || '80'
    const url = domain ? `https://${domain}` : `http://${urlHost(ctx.vps.host)}:${port}`
    return {
      url,
      adminUrl: url,
      version: verify?.version ?? 'stable',
      notes: [
        domain ? 'HTTPS automatique activé par Caddy (certificat Let’s Encrypt).' : `Site HTTP sur le port ${port}.`,
        'Configuration : /etc/caddy/Caddyfile.'
      ]
    }
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation de Caddy',
        description: 'Arrête Caddy, retire le paquet, le dépôt APT officiel, le Caddyfile et le site /srv/nxcaddy.',
        script: `systemctl disable --now caddy >/dev/null 2>&1 || true
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get remove -y caddy >/dev/null 2>&1 || apt-get remove -y caddy
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
rm -f /etc/apt/sources.list.d/caddy-stable.list /usr/share/keyrings/caddy-stable-archive-keyring.gpg
rm -rf /srv/nxcaddy /etc/caddy /var/lib/caddy
echo "Caddy désinstallé."
`,
        verify: '! systemctl is-active --quiet caddy 2>/dev/null && ! command -v caddy >/dev/null 2>&1 && echo "Caddy retiré"'
      }
    ]
  }
}

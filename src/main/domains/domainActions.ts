import { get } from '../database/db'
import { getVps } from '../ssh/vpsService'
import { runVpsScript } from '../ssh/scriptRunner'
import { audit } from '../security/audit'
import { certbotStep, nginxProxyStep, nginxProxyUninstallStep } from '../deployment/installerKit'
import { validateEmail, validatePort } from '@shared/validators'
import type { CertificateRenewalResult, DomainProxyInput, DomainProxyResult } from '@shared/types'

interface DomainRow {
  id: string
  name: string
  vps_id: string
}

function getDomainRow(id: string): DomainRow {
  const strId = String(id ?? '').trim()
  if (!strId) throw new Error('Domaine requis.')
  const row = get<DomainRow>('SELECT id, name, vps_id FROM domains WHERE id = ?', [strId])
  if (!row) throw new Error('Domaine introuvable.')
  return row
}

function slugForDomain(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `nx-${slug || 'site'}`
}

function compact(text: string, limit = 900): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean
}

function parseNotAfter(text: string): string {
  const match = text.match(/notAfter=(.+)/)
  if (!match) return ''
  const date = new Date(match[1].trim())
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

/**
 * Generates the Nginx reverse-proxy virtual host for a registered domain
 * (optional Let's Encrypt certificate via Certbot) and verifies the remote configuration.
 */
export async function configureDomainProxy(input: DomainProxyInput): Promise<DomainProxyResult> {
  const row = getDomainRow(input?.domainId)
  const port = Number(input?.port)
  const portErr = validatePort(port)
  if (portErr) throw new Error(portErr)
  if (port === 80 || port === 443) throw new Error('Choisissez le port local du service (par exemple 3000) : les ports 80 et 443 sont réservés à Nginx.')
  const ssl = Boolean(input?.ssl)
  const email = String(input?.email ?? '').trim()
  if (ssl) {
    const emailErr = validateEmail(email)
    if (emailErr) throw new Error(`E-mail Let’s Encrypt : ${emailErr}`)
  }
  const vps = getVps(row.vps_id)
  const domain = row.name
  const slug = slugForDomain(domain)
  const baseEnv: Record<string, string> = { NX_DOMAIN: domain }

  const nginx = nginxProxyStep({ slug, upstream: `http://127.0.0.1:${port}` })
  const nginxRes = await runVpsScript(vps.id, nginx.script, { env: { ...baseEnv }, timeoutMs: 240000 })
  if (nginxRes.code !== 0) {
    throw new Error(`Génération de la configuration Nginx impossible : ${compact(nginxRes.stderr || nginxRes.stdout) || 'échec de la commande.'}`)
  }

  if (ssl) {
    const certRes = await runVpsScript(vps.id, certbotStep('ssl', 'Certificat Let’s Encrypt').script, {
      env: { ...baseEnv, NX_SSL_EMAIL: email },
      timeoutMs: 300000
    })
    if (certRes.code !== 0) {
      // Rollback: do not leave an HTTP-only virtual host after a requested SSL setup failed.
      const rollback = await runVpsScript(vps.id, nginxProxyUninstallStep(slug).script, { env: { ...baseEnv }, timeoutMs: 60000 }).catch(() => null)
      const rollbackNote = rollback?.code === 0 ? ' La configuration Nginx a été retirée.' : ' La configuration Nginx partielle n’a pas pu être retirée.'
      throw new Error(`Configuration Nginx générée, mais le certificat SSL a échoué : ${compact(certRes.stderr || certRes.stdout) || 'échec de Certbot.'}.${rollbackNote}`)
    }
  }

  const verifyScript = `CONF="/etc/nginx/sites-available/${slug}.conf"
if [ ! -d /etc/nginx/sites-available ]; then CONF="/etc/nginx/conf.d/${slug}.conf"; fi
test -s "$CONF"
grep -q "server_name $NX_DOMAIN;" "$CONF"
nginx -t
systemctl is-active --quiet nginx
echo "CONF=$CONF"
if [ -f "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" ]; then
  openssl x509 -in "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" -noout -enddate
fi
`
  const verify = await runVpsScript(vps.id, verifyScript, { env: { ...baseEnv }, timeoutMs: 60000 })
  if (verify.code !== 0) {
    throw new Error(`Configuration Nginx${ssl ? ' / SSL' : ''} non vérifiée après génération : ${compact(verify.stderr || verify.stdout) || 'échec de la vérification.'}`)
  }
  const confMatch = verify.stdout.match(/CONF=(.+)/)
  const configFile = confMatch ? confMatch[1].trim() : `/etc/nginx/sites-available/${slug}.conf`
  const certificateExpiresAt = ssl ? parseNotAfter(verify.stdout) : ''
  const scheme = ssl ? 'https' : 'http'
  const message = ssl
    ? `Configuration Nginx et certificat SSL générés pour ${domain} (proxy vers 127.0.0.1:${port}).`
    : `Configuration Nginx générée pour ${domain} (HTTP, proxy vers 127.0.0.1:${port}).`
  audit('domain.proxy', `Nginx${ssl ? ' + SSL' : ''} configuré pour ${domain} → 127.0.0.1:${port} (${configFile})`)
  return {
    domainId: row.id,
    domain,
    upstreamPort: port,
    ssl,
    configFile,
    url: `${scheme}://${domain}`,
    certificateExpiresAt: certificateExpiresAt || undefined,
    message
  }
}

/** Forces Let's Encrypt certificate renewal for a domain through Certbot, then reloads Nginx. */
export async function renewDomainCertificate(domainId: string): Promise<CertificateRenewalResult> {
  const row = getDomainRow(domainId)
  const vps = getVps(row.vps_id)
  const domain = row.name
  const script = `if ! command -v certbot >/dev/null 2>&1; then
  echo "Certbot n’est pas installé sur ce VPS." >&2
  exit 1
fi
if [ ! -f "/etc/letsencrypt/renewal/$NX_DOMAIN.conf" ]; then
  echo "Aucun certificat Let’s Encrypt géré par Certbot pour $NX_DOMAIN." >&2
  exit 1
fi
RENEW_FLAGS=""
CERTBOT_HELP=$(certbot renew --help 2>&1 || true)
case "$CERTBOT_HELP" in
  *--no-random-sleep-on-renew*) RENEW_FLAGS="--no-random-sleep-on-renew" ;;
esac
certbot renew --cert-name "$NX_DOMAIN" --non-interactive --force-renewal $RENEW_FLAGS
openssl x509 -in "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" -noout -enddate
certbot certificates --cert-name "$NX_DOMAIN" | sed -n '1,12p'
`
  const res = await runVpsScript(vps.id, script, { env: { NX_DOMAIN: domain }, timeoutMs: 900000 })
  if (res.code !== 0) {
    throw new Error(`Renouvellement du certificat impossible : ${compact(res.stderr || res.stdout) || 'échec de Certbot.'}`)
  }
  const expiresAt = parseNotAfter(res.stdout)
  audit('domain.renew', `Certificat renouvelé pour ${domain}${expiresAt ? ` (expire le ${expiresAt})` : ''}`)
  const reloadScript = `if command -v nginx >/dev/null 2>&1; then
  nginx -t
  systemctl reload nginx
fi
echo "Nginx rechargé."
`
  const reload = await runVpsScript(vps.id, reloadScript, { env: { NX_DOMAIN: domain }, timeoutMs: 60000 })
  if (reload.code !== 0) {
    throw new Error(`Certificat renouvelé, mais rechargement Nginx impossible : ${compact(reload.stderr || reload.stdout) || 'échec du rechargement.'}`)
  }
  const message = expiresAt
    ? `Certificat renouvelé pour ${domain} ; nouvelle expiration le ${new Date(expiresAt).toLocaleDateString('fr-FR')}.`
    : `Certificat renouvelé pour ${domain}.`
  return { domainId: row.id, domain, expiresAt, message }
}

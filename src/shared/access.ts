import type { ParamField } from './types'
import { validateDomain, validateEmail } from './validators'

// Shared "access mode" choice for web-facing installers: direct access by VPS IP address
// or access through a subdomain/domain (with Nginx reverse proxy and optional Let's Encrypt).

export type AccessMode = 'ip' | 'domain'

export const ACCESS_MODE_KEY = 'access_mode'

/** Fields that only make sense when the service is exposed through a domain. */
export const ACCESS_HIDDEN_IN_IP_MODE = ['domain', 'ssl', 'ssl_email'] as const

export const ACCESS_MODE_CHOICES: { value: AccessMode; label: string; description: string }[] = [
  {
    value: 'ip',
    label: 'Adresse IP du VPS',
    description: 'Accès direct par l’adresse IP et le port du service. Aucun domaine ni certificat requis.'
  },
  {
    value: 'domain',
    label: 'Sous-domaine ou domaine',
    description: 'Accès par un nom de domaine pointé vers le VPS, avec HTTPS Let’s Encrypt facultatif.'
  }
]

export function accessModeField(defaultMode: AccessMode = 'ip', help?: string): ParamField {
  return {
    key: ACCESS_MODE_KEY,
    label: 'Mode d’accès',
    type: 'select',
    default: defaultMode,
    group: 'domain',
    options: ACCESS_MODE_CHOICES.map((c) => ({ label: c.label, value: c.value, description: c.description })),
    help: help ?? 'Choisissez l’accès par adresse IP (aucun domaine requis) ou par sous-domaine/domaine (nom pointé vers le VPS).'
  }
}

export function domainField(placeholder: string, help?: string): ParamField {
  return {
    key: 'domain',
    label: 'Sous-domaine ou domaine',
    type: 'domain',
    group: 'domain',
    placeholder,
    help: help ?? 'Nom pointé vers l’adresse IP du VPS (enregistrement A chez votre registrar). Exemple : app.mondomaine.fr.'
  }
}

export function sslField(defaultValue: 'true' | 'false' = 'true', help?: string): ParamField {
  return {
    key: 'ssl',
    label: 'Activer HTTPS (Let’s Encrypt)',
    type: 'checkbox',
    default: defaultValue,
    group: 'domain',
    help: help ?? 'Certificat gratuit Let’s Encrypt, renouvelé automatiquement. Requiert que le domaine pointe vers le VPS et que les ports 80 et 443 soient libres.'
  }
}

export function sslEmailField(): ParamField {
  return {
    key: 'ssl_email',
    label: 'E-mail Let’s Encrypt',
    type: 'email',
    group: 'domain',
    placeholder: 'admin@mondomaine.fr',
    help: 'Requis si HTTPS est activé (avis d’expiration du certificat).'
  }
}

/** Effective access mode. Params without access_mode keep the legacy behaviour: domain if one is given. */
export function accessMode(params: Record<string, string>, fallback: AccessMode = 'ip'): AccessMode {
  if (params.access_mode === 'ip') return 'ip'
  if (params.access_mode === 'domain') return 'domain'
  return (params.domain ?? '').trim() ? 'domain' : fallback
}

export interface AccessResolution {
  mode: AccessMode
  /** Validated domain, empty in IP mode or when the domain is missing/invalid. */
  domain: string
  /** HTTPS requested and usable (domain mode, valid domain and e-mail). */
  ssl: boolean
  errors: string[]
}

/** Resolves and validates the access settings of a web-facing installer. */
export function resolveAccess(params: Record<string, string>, fallback: AccessMode = 'ip'): AccessResolution {
  const mode = accessMode(params, fallback)
  const raw = (params.domain ?? '').trim()
  const errors: string[] = []
  let domain = ''
  if (mode === 'domain') {
    if (!raw) errors.push('Un domaine est requis pour un accès par sous-domaine ou domaine (ou choisissez l’accès par adresse IP).')
    else {
      const e = validateDomain(raw)
      if (e) errors.push(e)
      else domain = raw
    }
  }
  let ssl = false
  if (mode === 'domain' && params.ssl === 'true' && domain) {
    const e = validateEmail(params.ssl_email ?? '')
    if (e) errors.push('E-mail Let’s Encrypt requis pour activer HTTPS.')
    else ssl = true
  }
  return { mode, domain, ssl, errors }
}

/** True when the field is relevant for the selected access mode (used by the install wizard). */
export function isFieldVisible(field: ParamField, mode: AccessMode | null): boolean {
  if (field.key === ACCESS_MODE_KEY) return true
  if (!mode) return true
  if (field.accessOnly && field.accessOnly !== mode) return false
  if (mode === 'ip' && (ACCESS_HIDDEN_IN_IP_MODE as readonly string[]).includes(field.key)) return false
  return true
}

/** Formats a host (IPv6 addresses are wrapped in brackets) for use inside a URL. */
export function urlHost(host: string): string {
  const h = host.trim()
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h
}

/** Public URL of a service: scheme + domain in domain mode, scheme + host[:port] in IP mode. */
export function accessUrl(
  access: AccessResolution,
  opts: { host: string; port?: number | string; sslInIp?: boolean; trailingSlash?: boolean }
): string {
  const slash = opts.trailingSlash ? '/' : ''
  if (access.mode === 'domain' && access.domain) return `${access.ssl ? 'https' : 'http'}://${access.domain}${slash}`
  const port = opts.port === undefined || opts.port === '' ? '' : `:${opts.port}`
  return `${opts.sslInIp ? 'https' : 'http'}://${urlHost(opts.host)}${port}${slash}`
}

/** Systemd units to report: base units, plus nginx in domain mode. */
export function accessUnits(access: AccessResolution, base: string[]): string[] {
  return access.mode === 'domain' ? [...base, 'nginx'] : base
}

/** Shell arguments for a local curl probe of the domain (HTTPS with --resolve, HTTP with Host header); empty in IP mode. */
export function domainProbeArgs(access: AccessResolution, path = '/'): string {
  if (access.mode !== 'domain' || !access.domain) return ''
  const p = /^\/[A-Za-z0-9/_.-]*$/.test(path) ? path : '/'
  return access.ssl
    ? `--resolve ${access.domain}:443:127.0.0.1 https://${access.domain}${p}`
    : `-H 'Host: ${access.domain}' http://127.0.0.1${p}`
}

/** Appends `WEB=<code>` (HTTP code of the local domain probe) to a final-check command; empty in IP mode. */
export function domainProbeCapture(access: AccessResolution, path = '/'): string {
  const args = domainProbeArgs(access, path)
  return args ? `; echo "WEB=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 ${args} || true)"` : ''
}

export interface DomainAccessCheck {
  label: string
  status: 'ok' | 'error'
  detail: string
}

/** Final-check entry for the domain probe (null in IP mode or without a valid domain). */
export function domainAccessCheck(
  access: AccessResolution,
  web: string | undefined,
  allowed = '200|301|302|303|307|308'
): DomainAccessCheck | null {
  if (access.mode !== 'domain' || !access.domain) return null
  const ok = allowed.split('|').includes(web ?? '')
  return {
    label: `Accès par le domaine (${access.ssl ? 'https' : 'http'}://${access.domain})`,
    status: ok ? 'ok' : 'error',
    detail: web ? `HTTP ${web}` : 'Aucune réponse'
  }
}

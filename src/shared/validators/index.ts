import type { ParamField } from '../types'

// Pure validation helpers shared by the main process and the renderer.

export const RE_DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
export const RE_EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i
export const RE_IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
export const RE_HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i
export const RE_UNIX_USER = /^[a-z_][a-z0-9_-]{0,31}$/
export const RE_SQL_IDENTIFIER = /^[a-z_][a-z0-9_]{0,30}$/
export const RE_SQL_PASSWORD = /^[A-Za-z0-9_.@#%+=:,\-]{8,64}$/
export const RE_COMPOSE_SECRET = /^[A-Za-z0-9_.\-]{8,64}$/
export const RE_URL = /^https?:\/\/[^\s/$.?#][^\s]*$/i
export const RE_CIDR_V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(\/(3[0-2]|[12]?\d))?$/

export function hasControlChars(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(value)
}

export function validateHost(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Adresse requise.'
  if (RE_IPV4.test(v)) return null
  if (/^\d+(\.\d+){3}$/.test(v)) return 'Adresse IP ou nom d’hôte invalide.'
  if (RE_HOSTNAME.test(v)) return null
  if (/^[0-9a-f:]+$/i.test(v) && v.includes(':')) return null // IPv6
  return 'Adresse IP ou nom d’hôte invalide.'
}

export function validateDomain(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Domaine requis.'
  if (!RE_DOMAIN.test(v)) return 'Domaine invalide (exemple : panel.mondomaine.fr).'
  return null
}

export function validateEmail(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Adresse e-mail requise.'
  if (v.length > 254 || !RE_EMAIL.test(v)) return 'Adresse e-mail invalide.'
  return null
}

export function validatePort(value: number | string): string | null {
  const n = typeof value === 'string' ? Number(value) : value
  if (!Number.isInteger(n) || n < 1 || n > 65535) return 'Port invalide (1 à 65535).'
  return null
}

export function validateUnixUser(value: string): string | null {
  const v = value.trim()
  if (!RE_UNIX_USER.test(v)) return 'Nom d’utilisateur Linux invalide (minuscules, chiffres, _ et -).'
  if (v === 'root') return 'Le compte root n’est pas autorisé ici.'
  return null
}

export function validateSqlIdentifier(value: string): string | null {
  if (!RE_SQL_IDENTIFIER.test(value)) return 'Identifiant SQL invalide (minuscules, chiffres et _, 32 caractères max, sans commencer par un chiffre).'
  return null
}

/** Password used inside SQL statements and compose env files: no quotes, $, spaces or shell characters. */
export function validateSqlPassword(value: string): string | null {
  if (value.length < 8) return 'Mot de passe trop court (8 caractères minimum).'
  if (!RE_SQL_PASSWORD.test(value)) return 'Utilisez uniquement lettres, chiffres et . _ @ # % + = : , - (8 à 64 caractères).'
  return null
}

export function validateComposeSecret(value: string): string | null {
  if (!RE_COMPOSE_SECRET.test(value)) return 'Utilisez lettres, chiffres et . _ - (8 à 64 caractères, sans $ ni espace).'
  return null
}

/** Password for application admin accounts. Never contains control characters. */
export function validateAppPassword(value: string, min = 10): string | null {
  if (value.length < min) return `Mot de passe trop court (${min} caractères minimum).`
  if (value.length > 72) return 'Mot de passe trop long (72 caractères maximum).'
  if (hasControlChars(value)) return 'Le mot de passe contient des caractères interdits.'
  if (/\s/.test(value)) return 'Le mot de passe ne doit pas contenir d’espace.'
  return null
}

export function validateUrl(value: string): string | null {
  const v = value.trim()
  if (!/^https?:\/\/[^\s]+$/i.test(v)) return 'URL invalide (http:// ou https://).'
  return null
}

export function validatePath(value: string): string | null {
  if (!/^\/[A-Za-z0-9._\/-]{1,120}$/.test(value) || value.includes('..') || value === '/') {
    return 'Chemin absolu invalide (exemple : /opt/mon-service).'
  }
  return null
}

export function validateLabel(value: string): string | null {
  const v = value.trim()
  if (v.length < 2 || v.length > 50) return 'Nom trop court ou trop long (2 à 50 caractères).'
  if (!/^[A-Za-z0-9À-ÿ ._-]+$/.test(v)) return 'Caractères autorisés : lettres, chiffres, espaces, . _ -'
  return null
}

export function validateIpList(value: string): string | null {
  const parts = value.split(',').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return 'Indiquez au moins une adresse IP.'
  if (parts.length > 50) return 'Trop d’adresses (50 maximum).'
  for (const p of parts) {
    if (!RE_CIDR_V4.test(p)) return `Adresse IP ou CIDR IPv4 invalide : ${p}`
  }
  return null
}

export function validatePositiveInt(value: string | number, min: number, max: number): string | null {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(n) || n < min || n > max) return `Valeur invalide (${min} à ${max}).`
  return null
}

/** Validates a single installer field value. Empty optional values are accepted. */
export function validateField(field: ParamField, raw: string | undefined): string | null {
  const value = raw ?? ''
  if (field.type === 'checkbox') return null
  const trimmed = value.trim()
  if (!trimmed) return field.required ? `${field.label} est requis.` : null
  if (value.length > 4096) return `${field.label} est trop long.`
  if (field.type !== 'textarea' && hasControlChars(value)) return `${field.label} contient des caractères interdits.`
  switch (field.validate) {
    case 'domain':
    case 'host':
      return field.validate === 'domain' ? validateDomain(trimmed) : validateHost(trimmed)
    case 'email':
      return validateEmail(trimmed)
    case 'url':
      return validateUrl(trimmed)
    case 'port':
      return validatePort(trimmed)
    case 'ip_list':
      return validateIpList(trimmed)
    case 'unix_user':
      return validateUnixUser(trimmed)
    case 'sql_identifier':
      return validateSqlIdentifier(trimmed)
    case 'sql_password':
      return validateSqlPassword(value)
    case 'compose_secret':
      return validateComposeSecret(value)
    case 'app_password':
      return validateAppPassword(value)
    case 'numeric':
      return /^\d{1,10}$/.test(trimmed) ? null : `${field.label} doit être un nombre.`
    case 'label':
      return validateLabel(trimmed)
    case 'path':
      return validatePath(trimmed)
    default:
      break
  }
  switch (field.type) {
    case 'email':
      return validateEmail(trimmed)
    case 'domain':
      return validateDomain(trimmed)
    case 'url':
      return validateUrl(trimmed)
    case 'number': {
      if (!/^-?\d+$/.test(trimmed)) return `${field.label} doit être un nombre entier.`
      const n = Number(trimmed)
      if (field.min !== undefined && n < field.min) return `${field.label} doit être au moins ${field.min}.`
      if (field.max !== undefined && n > field.max) return `${field.label} doit être au plus ${field.max}.`
      return null
    }
    case 'password':
      if (field.validate === 'app_password') return validateAppPassword(value)
      return hasControlChars(value) || /\s/.test(value) ? `${field.label} ne doit pas contenir d’espace.` : null
    case 'textarea':
      if (hasControlChars(value) && value.includes('\u0000')) return `${field.label} contient des caractères interdits.`
      return null
    default:
      return hasControlChars(value) ? `${field.label} contient des caractères interdits.` : null
  }
}

export function validateParams(fields: ParamField[], params: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of fields) {
    const err = validateField(field, params[field.key])
    if (err) errors.push(err)
  }
  return errors
}

export function secretFieldKeys(fields: ParamField[]): string[] {
  return fields.filter((f) => f.secret || f.type === 'password').map((f) => f.key)
}

export function isSecretKey(key: string): boolean {
  return /(password|passwd|passphrase|token|secret|private_?key|api_?key)/i.test(key)
}

/** Escapes a value for a single-quoted POSIX shell word. */
export function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** Converts a param key to the NX_* environment variable used by installer scripts. */
export function envKey(key: string): string {
  return `NX_${key.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`
}

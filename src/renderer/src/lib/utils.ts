import { getLanguage, t } from './i18n'

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Strips Electron IPC prefixes from error messages for display. */
export function errText(err: unknown): string {
  const fallback = t('Erreur inconnue')
  let msg = err instanceof Error ? err.message : String(err ?? fallback)
  msg = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '')
  msg = msg.replace(/^(AppUpdateError|Error|UnhandledError):\s*/i, '')
  return msg.trim() || fallback
}

export function formatBytes(bytes: number): string {
  const english = getLanguage() === 'en'
  if (!Number.isFinite(bytes) || bytes <= 0) return english ? '0 B' : '0 o'
  const units = english ? ['B', 'KB', 'MB', 'GB', 'TB'] : ['o', 'Ko', 'Mo', 'Go', 'To']
  let i = 0
  let value = bytes
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

function locale(): string {
  return getLanguage() === 'en' ? 'en-GB' : 'fr-FR'
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const loc = locale()
  return d.toLocaleDateString(loc, { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })
}

export function formatTime(ts: number | string): string {
  const d = typeof ts === 'number' ? new Date(ts) : new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function timeAgo(iso: string): string {
  const d = new Date(iso)
  const diff = Date.now() - d.getTime()
  if (Number.isNaN(diff)) return ''
  if (diff < 45_000) return t('à l’instant')
  const min = Math.floor(diff / 60_000)
  if (min < 60) return t('il y a {min} min', { min })
  const hours = Math.floor(min / 60)
  if (hours < 24) return t('il y a {hours} h', { hours })
  const days = Math.floor(hours / 24)
  if (days < 7) return t('il y a {days} j', { days })
  return formatDate(iso)
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h} h ${m} min`
  if (m > 0) return `${m} min ${s} s`
  return `${s} s`
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  const dayUnit = getLanguage() === 'en' ? 'd' : 'j'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const min = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} ${dayUnit} ${hours} h`
  if (hours > 0) return `${hours} h ${min} min`
  return `${min} min`
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1)}…`
}

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}

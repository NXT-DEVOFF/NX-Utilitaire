import fs from 'fs'
import { all, run } from '../database/db'
import { initAudit } from '../security/audit'
import type { Settings } from '@shared/types'

let defaults: Settings | null = null

export function initSettings(defaultsIn: Settings): void {
  defaults = defaultsIn
  fs.mkdirSync(defaultsIn.logsDir, { recursive: true })
  fs.mkdirSync(defaultsIn.backupsDir, { recursive: true })
}

export function getSettings(): Settings {
  if (!defaults) throw new Error('Paramètres non initialisés.')
  const rows = all<{ key: string; value: string }>('SELECT key, value FROM settings')
  const stored: Record<string, unknown> = {}
  for (const row of rows) {
    try {
      stored[row.key] = JSON.parse(row.value)
    } catch {
      stored[row.key] = row.value
    }
  }
  const merged: Settings = { ...defaults, ...stored }
  if (merged.language !== 'fr' && merged.language !== 'en') merged.language = 'fr'
  if (merged.theme !== 'dark' && merged.theme !== 'light') merged.theme = 'dark'
  // directories must exist
  try {
    fs.mkdirSync(merged.backupsDir, { recursive: true })
  } catch {
    merged.backupsDir = defaults.backupsDir
  }
  try {
    fs.mkdirSync(merged.logsDir, { recursive: true })
  } catch {
    merged.logsDir = defaults.logsDir
  }
  return merged
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const current = getSettings()
  const next: Settings = { ...current }
  if (patch.language !== undefined) {
    if (patch.language !== 'fr' && patch.language !== 'en') throw new Error('Langue d’interface invalide. Langues disponibles : français, anglais.')
    next.language = patch.language
  }
  if (patch.theme !== undefined) {
    if (patch.theme !== 'dark' && patch.theme !== 'light') throw new Error('Thème invalide. Thèmes disponibles : sombre, clair.')
    next.theme = patch.theme
  }
  if (patch.notifications !== undefined) next.notifications = Boolean(patch.notifications)
  if (patch.simulationMode !== undefined) next.simulationMode = Boolean(patch.simulationMode)
  if (patch.defaultSsl !== undefined) next.defaultSsl = Boolean(patch.defaultSsl)
  if (patch.monitoringEnabled !== undefined) next.monitoringEnabled = Boolean(patch.monitoringEnabled)
  if (patch.monitoringIntervalMin !== undefined) {
    const n = Number(patch.monitoringIntervalMin)
    if (!Number.isInteger(n) || n < 1 || n > 1440) throw new Error('L’intervalle de surveillance doit être entre 1 et 1440 minutes.')
    next.monitoringIntervalMin = n
  }
  if (patch.certExpiryDays !== undefined) {
    const n = Number(patch.certExpiryDays)
    if (!Number.isInteger(n) || n < 1 || n > 90) throw new Error('Le seuil d’alerte des certificats doit être entre 1 et 90 jours.')
    next.certExpiryDays = n
  }
  if (patch.maxConcurrentSsh !== undefined) {
    const n = Number(patch.maxConcurrentSsh)
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error('Le nombre de connexions SSH simultanées doit être entre 1 et 10.')
    next.maxConcurrentSsh = n
  }
  if (patch.sshTimeoutSec !== undefined) {
    const n = Number(patch.sshTimeoutSec)
    if (!Number.isInteger(n) || n < 5 || n > 120) throw new Error('Le délai SSH doit être entre 5 et 120 secondes.')
    next.sshTimeoutSec = n
  }
  if (patch.backupsDir !== undefined) {
    const dir = String(patch.backupsDir).trim()
    if (!dir) throw new Error('Répertoire de sauvegardes invalide.')
    fs.mkdirSync(dir, { recursive: true })
    next.backupsDir = dir
  }
  if (patch.logsDir !== undefined) {
    const dir = String(patch.logsDir).trim()
    if (!dir) throw new Error('Répertoire de logs invalide.')
    fs.mkdirSync(dir, { recursive: true })
    next.logsDir = dir
  }
  for (const key of Object.keys(next) as (keyof Settings)[]) {
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(next[key])])
  }
  // The audit log file follows the configured logs directory immediately.
  if (patch.logsDir !== undefined) initAudit(next.logsDir)
  return next
}

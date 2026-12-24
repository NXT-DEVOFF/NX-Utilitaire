import crypto from 'crypto'
import { all, get, run, flush } from '../database/db'
import { addActivity, audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { createNotification, backupScheduleNotificationKey } from '../monitoring/notificationService'
import { getVps } from '../ssh/vpsService'
import { validateLabel } from '@shared/validators'
import { BACKUP_PRESETS, createBackup } from './backupService'
import type { BackupSchedule, BackupScheduleFrequency, BackupScheduleInput } from '@shared/types'

// Local scheduler: runs while the Electron app is open. No cron job is installed on the VPS.

interface BackupScheduleRow {
  id: string
  vps_id: string
  vps_name: string
  label: string
  includes_json: string
  frequency: string
  time_of_day: string
  interval_hours: number
  enabled: number
  next_run_at: string
  last_run_at: string
  last_status: string
  last_error: string
  last_backup_id: string
  created_at: string
  updated_at: string
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const SCHEDULE_SELECT = `SELECT s.id, s.vps_id, COALESCE(v.name, s.vps_name) AS vps_name, s.label, s.includes_json,
  s.frequency, s.time_of_day, s.interval_hours, s.enabled, s.next_run_at, s.last_run_at, s.last_status,
  s.last_error, s.last_backup_id, s.created_at, s.updated_at
  FROM backup_schedules s LEFT JOIN vps v ON v.id = s.vps_id`

function parseIncludes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rowToSchedule(r: BackupScheduleRow): BackupSchedule {
  return {
    id: r.id,
    vpsId: r.vps_id,
    vpsName: r.vps_name,
    label: r.label,
    includes: parseIncludes(r.includes_json),
    frequency: r.frequency === 'hours' ? 'hours' : 'daily',
    timeOfDay: r.time_of_day,
    intervalHours: r.interval_hours,
    enabled: Boolean(r.enabled),
    nextRunAt: r.next_run_at,
    lastRunAt: r.last_run_at,
    lastStatus: r.last_status === 'success' || r.last_status === 'failed' ? r.last_status : '',
    lastError: r.last_error,
    lastBackupId: r.last_backup_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

function getScheduleRow(id: string): BackupScheduleRow {
  const row = get<BackupScheduleRow>(`${SCHEDULE_SELECT} WHERE s.id = ?`, [id])
  if (!row) throw new Error('Planification introuvable.')
  return row
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? 'Erreur inconnue')
  const clean = msg.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, 500) : 'Erreur inconnue'
}

// Guards against corrupted rows: an invalid schedule must never run again every minute.
function rowConfigError(row: BackupScheduleRow): string {
  if (row.frequency !== 'daily' && row.frequency !== 'hours') return 'fréquence invalide'
  if (row.frequency === 'daily' && !TIME_RE.test(row.time_of_day)) return 'heure invalide'
  if (row.frequency === 'hours' && (!Number.isInteger(row.interval_hours) || row.interval_hours < 1 || row.interval_hours > 168)) {
    return 'intervalle invalide'
  }
  return ''
}

/** Computes the next execution time as an ISO string. Daily times use the local timezone of this computer. */
export function computeNextRun(
  frequency: BackupScheduleFrequency,
  timeOfDay: string,
  intervalHours: number,
  from: Date = new Date()
): string {
  if (frequency === 'daily') {
    const m = TIME_RE.exec(timeOfDay)
    if (!m) throw new Error('Heure invalide (format attendu : HH:MM).')
    const next = new Date(from.getFullYear(), from.getMonth(), from.getDate(), Number(m[1]), Number(m[2]), 0, 0)
    if (next.getTime() <= from.getTime()) next.setDate(next.getDate() + 1)
    return next.toISOString()
  }
  if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 168) {
    throw new Error('Intervalle invalide (nombre entier de 1 à 168 heures).')
  }
  return new Date(from.getTime() + intervalHours * 3600_000).toISOString()
}

interface NormalizedSchedule {
  vpsId: string
  vpsName: string
  label: string
  includes: string[]
  frequency: BackupScheduleFrequency
  timeOfDay: string
  intervalHours: number
  enabled: boolean
}

function normalizeInput(input: BackupScheduleInput, existing?: BackupScheduleRow): NormalizedSchedule {
  const vpsId = String(input?.vpsId ?? '').trim()
  if (!vpsId) throw new Error('Choisissez un VPS.')
  let vps: ReturnType<typeof getVps>
  try {
    vps = getVps(vpsId)
  } catch {
    throw new Error('VPS introuvable.')
  }
  const label = String(input?.label ?? '').trim()
  const labelErr = validateLabel(label)
  if (labelErr) throw new Error(labelErr)
  const includes = Array.from(
    new Set(Array.isArray(input?.includes) ? input.includes.filter((x): x is string => typeof x === 'string') : [])
  )
  if (includes.length === 0) throw new Error('Sélectionnez au moins un élément à sauvegarder.')
  for (const inc of includes) {
    if (!BACKUP_PRESETS[inc]) throw new Error(`Élément de sauvegarde inconnu : ${inc}`)
  }
  const rawFrequency = String(input?.frequency ?? '')
  if (rawFrequency !== 'daily' && rawFrequency !== 'hours') {
    throw new Error('Fréquence invalide (quotidienne ou intervalle en heures).')
  }
  const frequency: BackupScheduleFrequency = rawFrequency
  let timeOfDay = ''
  let intervalHours = 0
  if (frequency === 'daily') {
    timeOfDay = String(input?.timeOfDay ?? '').trim()
    if (!TIME_RE.test(timeOfDay)) throw new Error('Heure invalide (format attendu : HH:MM).')
  } else {
    intervalHours = Number(input?.intervalHours)
    if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 168) {
      throw new Error('Intervalle invalide (nombre entier de 1 à 168 heures).')
    }
  }
  const enabled = input?.enabled === undefined ? (existing ? Boolean(existing.enabled) : true) : input.enabled === true
  return { vpsId, vpsName: vps.name, label, includes, frequency, timeOfDay, intervalHours, enabled }
}

export function listBackupSchedules(): BackupSchedule[] {
  return all<BackupScheduleRow>(`${SCHEDULE_SELECT} ORDER BY s.created_at ASC`).map(rowToSchedule)
}

export function saveBackupSchedule(input: BackupScheduleInput): BackupSchedule {
  const requestedId = typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : ''
  const existing = requestedId ? getScheduleRow(requestedId) : undefined
  const now = new Date()
  const data = normalizeInput(input ?? ({} as BackupScheduleInput), existing)
  // Renaming or changing backup items must not postpone an unchanged active schedule.
  const timingUnchanged = Boolean(
    existing &&
      existing.enabled &&
      data.enabled &&
      existing.frequency === data.frequency &&
      existing.time_of_day === data.timeOfDay &&
      existing.interval_hours === data.intervalHours &&
      existing.next_run_at
  )
  const nextRunAt =
    timingUnchanged && existing
      ? existing.next_run_at
      : computeNextRun(data.frequency, data.timeOfDay, data.intervalHours, now)
  const timestamp = now.toISOString()
  const id = existing ? existing.id : crypto.randomUUID()
  if (existing) {
    run(
      `UPDATE backup_schedules SET vps_id = ?, vps_name = ?, label = ?, includes_json = ?, frequency = ?, time_of_day = ?,
       interval_hours = ?, enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?`,
      [
        data.vpsId,
        data.vpsName,
        data.label,
        JSON.stringify(data.includes),
        data.frequency,
        data.timeOfDay,
        data.intervalHours,
        data.enabled ? 1 : 0,
        nextRunAt,
        timestamp,
        id
      ]
    )
    audit('backup.schedule.update', `Planification « ${data.label} » modifiée pour ${data.vpsName}`)
  } else {
    run(
      `INSERT INTO backup_schedules (id, vps_id, vps_name, label, includes_json, frequency, time_of_day, interval_hours,
       enabled, next_run_at, last_run_at, last_status, last_error, last_backup_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '', ?, ?)`,
      [
        id,
        data.vpsId,
        data.vpsName,
        data.label,
        JSON.stringify(data.includes),
        data.frequency,
        data.timeOfDay,
        data.intervalHours,
        data.enabled ? 1 : 0,
        nextRunAt,
        timestamp,
        timestamp
      ]
    )
    audit('backup.schedule.create', `Planification « ${data.label} » créée pour ${data.vpsName}`)
  }
  addActivity(
    'backup',
    'info',
    `Planification « ${data.label} » ${existing ? 'modifiée' : 'créée'} pour « ${data.vpsName} »`,
    data.vpsId,
    data.vpsName
  )
  emitEvent({ type: 'activity' })
  flush()
  return rowToSchedule(getScheduleRow(id))
}

export function removeBackupSchedule(id: string): void {
  const row = getScheduleRow(id)
  run('DELETE FROM backup_schedules WHERE id = ?', [id])
  audit('backup.schedule.delete', `Planification « ${row.label} » supprimée (${row.vps_name})`)
  flush()
}

const activeRuns = new Set<string>()

async function executeSchedule(row: BackupScheduleRow): Promise<BackupSchedule> {
  if (activeRuns.has(row.id)) throw new Error('Cette planification est déjà en cours d’exécution.')
  const configError = rowConfigError(row)
  if (configError) {
    const now = new Date()
    const failure = `Planification invalide (${configError}) : corrigez-la puis réactivez-la.`
    run(
      `UPDATE backup_schedules SET last_run_at = ?, last_status = 'failed', last_error = ?, last_backup_id = '',
       next_run_at = ?, enabled = 0, updated_at = ? WHERE id = ?`,
      [
        now.toISOString(),
        failure,
        new Date(now.getTime() + 24 * 3600_000).toISOString(),
        now.toISOString(),
        row.id
      ]
    )
    audit('backup.schedule.failed', `Planification « ${row.label} » invalide (${row.vps_name})`)
    addActivity('backup', 'error', `Sauvegarde planifiée « ${row.label} » désactivée : ${failure}`, row.vps_id, row.vps_name)
    createNotification({
      kind: 'backup',
      level: 'error',
      title: 'Sauvegarde en échec',
      message: `La sauvegarde planifiée « ${row.label} » a été désactivée sur « ${row.vps_name} » : ${failure}`,
      targetKey: `backup:${row.id}`,
      vpsId: row.vps_id,
      vpsName: row.vps_name,
      dedupKey: backupScheduleNotificationKey(row.id, now.toISOString())
    })
    emitEvent({ type: 'activity' })
    flush()
    throw new Error(failure)
  }
  activeRuns.add(row.id)
  const vpsName = row.vps_name
  let succeeded = false
  let backupId = ''
  let failure = ''
  try {
    const includes = parseIncludes(row.includes_json)
    const backup = await createBackup({ vpsId: row.vps_id, label: row.label, includes }, { notifyFailure: false })
    backupId = backup.id
    succeeded = true
  } catch (err) {
    failure = errorText(err)
  } finally {
    activeRuns.delete(row.id)
  }
  const finishedAt = new Date()
  const frequency: BackupScheduleFrequency = row.frequency === 'hours' ? 'hours' : 'daily'
  const nextRunAt = computeNextRun(frequency, row.time_of_day, row.interval_hours, finishedAt)
  run(
    `UPDATE backup_schedules SET vps_name = ?, last_run_at = ?, last_status = ?, last_error = ?, last_backup_id = ?,
     next_run_at = ?, updated_at = ? WHERE id = ?`,
    [
      vpsName,
      finishedAt.toISOString(),
      succeeded ? 'success' : 'failed',
      failure,
      backupId,
      nextRunAt,
      finishedAt.toISOString(),
      row.id
    ]
  )
  if (succeeded) {
    audit('backup.schedule.run', `Sauvegarde planifiée « ${row.label} » exécutée sur ${vpsName}`)
  } else {
    audit('backup.schedule.failed', `Sauvegarde planifiée « ${row.label} » échouée sur ${vpsName}`)
    addActivity(
      'backup',
      'error',
      `Sauvegarde planifiée « ${row.label} » échouée sur « ${vpsName} » : ${failure}`,
      row.vps_id,
      vpsName
    )
    createNotification({
      kind: 'backup',
      level: 'error',
      title: 'Sauvegarde en échec',
      message: `La sauvegarde planifiée « ${row.label} » a échoué sur « ${vpsName} » : ${failure}`,
      targetKey: `backup:${row.id}`,
      vpsId: row.vps_id,
      vpsName,
      dedupKey: backupScheduleNotificationKey(row.id, finishedAt.toISOString())
    })
    emitEvent({ type: 'activity' })
  }
  flush()
  if (!succeeded) throw new Error(failure)
  return rowToSchedule(getScheduleRow(row.id))
}

/** Runs one schedule immediately (manual "Run now"), records the result and moves the next run forward. */
export async function runBackupScheduleNow(id: string): Promise<BackupSchedule> {
  const row = getScheduleRow(id)
  return executeSchedule(row)
}

let ticking = false

/**
 * Executes every enabled schedule whose next run is due. Failures are recorded on the schedule
 * and one failed backup never blocks the following schedules.
 */
export async function runDueBackupSchedules(now: Date = new Date()): Promise<number> {
  if (ticking) return 0
  ticking = true
  try {
    const due = all<BackupScheduleRow>(
      `${SCHEDULE_SELECT} WHERE s.enabled = 1 AND s.next_run_at <= ? ORDER BY s.next_run_at ASC`,
      [now.toISOString()]
    )
    let processed = 0
    for (const row of due) {
      if (activeRuns.has(row.id)) continue
      try {
        await executeSchedule(row)
      } catch {
        // The failure is already stored on the schedule and logged in activities.
      }
      processed++
    }
    return processed
  } finally {
    ticking = false
  }
}

let timer: NodeJS.Timeout | null = null

export function startBackupScheduler(intervalMs = 60_000): void {
  if (timer) return
  const safeTick = (): void => {
    void runDueBackupSchedules().catch(() => undefined)
  }
  safeTick()
  timer = setInterval(safeTick, Math.max(1000, intervalMs))
  timer.unref?.()
}

export function stopBackupScheduler(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

/** True while a scheduled or manual backup is running or due schedules are being processed. */
export function isBackupSchedulerBusy(): boolean {
  return ticking || activeRuns.size > 0
}

/** Lets the app delay quit until the backup in progress has stored its result (bounded wait). */
export async function waitForBackupSchedulerIdle(timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + Math.max(0, timeoutMs)
  while (isBackupSchedulerBusy() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

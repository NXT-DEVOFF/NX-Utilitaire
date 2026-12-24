import crypto from 'crypto'
import { Notification } from 'electron'
import { all, get, run, flush } from '../database/db'
import { audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { getSettings } from '../services/settings'
import type { MonitorNotification, MonitoringKind } from '@shared/types'

// Persistent notification center. Monitoring alerts and failed backups create rows here.
// Display preferences (toasts and Windows notifications) follow the "notifications" setting.

interface NotificationRow {
  id: string
  ts: string
  kind: string
  level: string
  title: string
  message: string
  target_key: string
  vps_id: string | null
  vps_name: string
  dedup_key: string
  read_at: string
}

export interface CreateNotificationInput {
  kind: MonitoringKind
  level: 'warn' | 'error'
  title: string
  message: string
  targetKey?: string
  vpsId?: string | null
  vpsName?: string
  dedupKey?: string
}

export const MONITORING_KINDS: MonitoringKind[] = ['service', 'site', 'certificate', 'backup']

export function isMonitoringKind(value: unknown): value is MonitoringKind {
  return typeof value === 'string' && (MONITORING_KINDS as string[]).includes(value)
}

function rowToNotification(r: NotificationRow): MonitorNotification {
  return {
    id: r.id,
    ts: r.ts,
    kind: isMonitoringKind(r.kind) ? r.kind : 'service',
    level: r.level === 'warn' ? 'warn' : 'error',
    title: r.title,
    message: r.message,
    targetKey: r.target_key,
    vpsId: r.vps_id ?? '',
    vpsName: r.vps_name,
    readAt: r.read_at
  }
}

function getNotificationRow(id: string): NotificationRow | undefined {
  return get<NotificationRow>('SELECT * FROM notifications WHERE id = ?', [id])
}

/** Stable keys shared by the backup services and the regular monitor to avoid duplicate alerts. */
export function backupScheduleNotificationKey(scheduleId: string, failureStamp: string): string {
  return `backup-schedule:${scheduleId}:${failureStamp || 'unknown'}`
}

export function backupRecordNotificationKey(backupId: string, failureStamp: string): string {
  return `backup-record:${backupId}:${failureStamp || 'unknown'}`
}

function cleanText(value: unknown, max: number): string {
  const text = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function desktopNotify(notification: MonitorNotification): void {
  try {
    if (!getSettings().notifications) return
    if (typeof Notification !== 'function' || !Notification.isSupported()) return
    new Notification({ title: cleanText(notification.title, 120), body: cleanText(notification.message, 240) }).show()
  } catch {
    // Desktop notifications are best effort (session, permissions, headless tests).
  }
}

/** Inserts a notification unless an identical alert already exists (dedupKey). Returns null when skipped. */
export function createNotification(input: CreateNotificationInput): MonitorNotification | null {
  const dedupKey = String(input.dedupKey ?? '').trim()
  if (dedupKey && get<{ id: string }>('SELECT id FROM notifications WHERE dedup_key = ?', [dedupKey])) {
    return null
  }
  const id = crypto.randomUUID()
  const ts = new Date().toISOString()
  const kind: MonitoringKind = isMonitoringKind(input.kind) ? input.kind : 'service'
  const level: 'warn' | 'error' = input.level === 'warn' ? 'warn' : 'error'
  const title = cleanText(input.title, 120) || 'Alerte de surveillance'
  const message = cleanText(input.message, 1000)
  run(
    `INSERT INTO notifications (id, ts, kind, level, title, message, target_key, vps_id, vps_name, dedup_key, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`,
    [
      id,
      ts,
      kind,
      level,
      title,
      message,
      String(input.targetKey ?? '').trim(),
      input.vpsId ?? null,
      cleanText(input.vpsName, 120),
      dedupKey
    ]
  )
  audit('monitoring.notify', `${title} — ${message}`)
  const row = getNotificationRow(id)
  if (!row) return null
  const notification = rowToNotification(row)
  emitEvent({ type: 'notification', notification })
  emitEvent({ type: 'activity' })
  desktopNotify(notification)
  return notification
}

export function listNotifications(limit = 50): MonitorNotification[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)))
  return all<NotificationRow>('SELECT * FROM notifications ORDER BY ts DESC, rowid DESC LIMIT ?', [safeLimit]).map(rowToNotification)
}

export function countUnreadNotifications(): number {
  return get<{ c: number }>("SELECT COUNT(*) AS c FROM notifications WHERE read_at = ''")?.c ?? 0
}

/** Marks one notification (id) or all notifications (no id) as read. */
export function markNotificationsRead(id?: string | null): void {
  const ts = new Date().toISOString()
  const target = typeof id === 'string' ? id.trim() : ''
  if (target) run("UPDATE notifications SET read_at = ? WHERE id = ? AND read_at = ''", [ts, target])
  else run("UPDATE notifications SET read_at = ? WHERE read_at = ''", [ts])
  flush()
  emitEvent({ type: 'activity' })
}

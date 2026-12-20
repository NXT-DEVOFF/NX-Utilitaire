import fs from 'fs'
import path from 'path'
import { all, run } from '../database/db'
import type { Activity } from '@shared/types'

// Local audit journal stored in SQLite and appended to a log file in the logs directory.

let auditFile = ''

export function initAudit(logsDir: string): void {
  auditFile = path.join(logsDir, 'audit.log')
  fs.mkdirSync(logsDir, { recursive: true })
}

export function audit(action: string, detail: string): void {
  const ts = new Date().toISOString()
  try {
    run('INSERT INTO audit_log (ts, action, detail) VALUES (?, ?, ?)', [ts, action, detail])
  } catch {
    // never fail an action because of audit logging
  }
  if (auditFile) {
    try {
      fs.mkdirSync(path.dirname(auditFile), { recursive: true })
      fs.appendFileSync(auditFile, `${ts} ${action} ${detail.replace(/[\r\n]+/g, ' ')}\n`, 'utf8')
    } catch {
      // ignore file errors
    }
  }
}

export function addActivity(type: string, level: Activity['level'], message: string, vpsId?: string | null, vpsName?: string): Activity {
  const ts = new Date().toISOString()
  run('INSERT INTO activities (ts, type, level, message, vps_id, vps_name) VALUES (?, ?, ?, ?, ?, ?)', [
    ts,
    type,
    level,
    message,
    vpsId ?? null,
    vpsName ?? ''
  ])
  return { id: 0, ts, type, level, message, vpsId: vpsId ?? null, vpsName: vpsName ?? '' }
}

export function listActivities(limit = 20): Activity[] {
  return all<Activity>('SELECT id, ts, type, level, message, vps_id AS vpsId, vps_name AS vpsName FROM activities ORDER BY id DESC LIMIT ?', [limit])
}

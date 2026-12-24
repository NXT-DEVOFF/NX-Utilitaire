import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { all, get, run, flush } from '../database/db'
import { addActivity, audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { createNotification, backupRecordNotificationKey } from '../monitoring/notificationService'
import { getSettings } from '../services/settings'
import { getVps, ensureSession } from '../ssh/vpsService'
import { downloadToFile, sha256File } from '../ssh/sshManager'
import { execVps, runVpsScript } from '../ssh/scriptRunner'
import { shellSingleQuote, validateLabel } from '@shared/validators'
import { BACKUP_ARCHIVE_PATH_RE, buildBackupScript } from './backupScript'
import type { Backup } from '@shared/types'

export const BACKUP_PRESETS: Record<string, { label: string; path: string }> = {
  etc: { label: 'Configurations système (/etc)', path: '/etc' },
  www: { label: 'Sites web (/var/www)', path: '/var/www' },
  opt: { label: 'Services et données Docker Compose (/opt)', path: '/opt' },
  docker_volumes: { label: 'Volumes Docker (/var/lib/docker/volumes)', path: '/var/lib/docker/volumes' },
  databases: { label: 'Bases de données (dump MariaDB/MySQL)', path: '' }
}

interface BackupRow {
  id: string
  vps_id: string
  vps_name: string
  label: string
  remote_path: string
  local_path: string
  size_bytes: number
  sha256: string
  includes_json: string
  status: Backup['status']
  note: string
  failed_at: string
  created_at: string
}

/** Strictly increasing timestamp for a new failure, so a recurrence gets a new notification key. */
function nextFailureStamp(previous: string | undefined): string {
  const now = Date.now()
  const prev = new Date(previous ?? '').getTime()
  return new Date(Number.isFinite(prev) && now <= prev ? prev + 1 : now).toISOString()
}

function rowToBackup(r: BackupRow): Backup {
  let includes: string[] = []
  try {
    includes = JSON.parse(r.includes_json) as string[]
  } catch {
    includes = []
  }
  return {
    id: r.id,
    vpsId: r.vps_id,
    vpsName: r.vps_name,
    label: r.label,
    remotePath: r.remote_path,
    localPath: r.local_path,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    includes,
    status: r.status,
    note: r.note,
    createdAt: r.created_at
  }
}

function getBackupRow(id: string): BackupRow {
  const row = get<BackupRow>('SELECT * FROM backups WHERE id = ?', [id])
  if (!row) throw new Error('Sauvegarde introuvable.')
  return row
}

export function listBackups(): Backup[] {
  return all<BackupRow>('SELECT * FROM backups ORDER BY created_at DESC').map(rowToBackup)
}

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'sauvegarde'
  )
}

export async function createBackup(
  args: { vpsId: string; label: string; includes: string[] },
  options: { notifyFailure?: boolean } = {}
): Promise<Backup> {
  const vps = getVps(args.vpsId)
  const label = String(args.label ?? '').trim()
  const labelErr = validateLabel(label)
  if (labelErr) throw new Error(labelErr)
  const includes = Array.from(new Set(args.includes ?? []))
  if (includes.length === 0) throw new Error('Sélectionnez au moins un élément à sauvegarder.')
  for (const inc of includes) {
    if (!BACKUP_PRESETS[inc]) throw new Error(`Élément de sauvegarde inconnu : ${inc}`)
  }
  const paths = includes.map((k) => BACKUP_PRESETS[k].path).filter(Boolean)
  const includeDb = includes.includes('databases')
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const name = `${slug(label)}-${stamp}`
  const script = buildBackupScript(name, paths, includeDb)
  // A manual failure is notified here; scheduled runs notify through the schedule instead.
  const fail = (err: unknown): never => {
    const message = err instanceof Error ? err.message : String(err)
    if (options.notifyFailure !== false) {
      const failedAt = new Date().toISOString()
      createNotification({
        kind: 'backup',
        level: 'error',
        title: 'Sauvegarde en échec',
        message: `La sauvegarde « ${label} » sur « ${vps.name} » a échoué : ${message}`,
        targetKey: `backup-manual:${vps.id}`,
        vpsId: vps.id,
        vpsName: vps.name,
        dedupKey: `backup-manual:${vps.id}:${label}:${failedAt}`
      })
      addActivity('backup', 'error', `Sauvegarde « ${label} » échouée sur « ${vps.name} » : ${message}`, vps.id, vps.name)
      emitEvent({ type: 'activity' })
    }
    throw err
  }
  let res: Awaited<ReturnType<typeof runVpsScript>>
  try {
    res = await runVpsScript(vps.id, script, { timeoutMs: 30 * 60 * 1000 })
  } catch (err) {
    return fail(err)
  }
  if (res.code !== 0) {
    const msg = (res.stderr || res.stdout || '').trim().split('\n').slice(-3).join(' ')
    return fail(new Error(`Sauvegarde échouée sur « ${vps.name} » : ${msg || `code ${res.code}`}`))
  }
  const remotePath = res.stdout.match(/NX_BACKUP_PATH=(.+)/)?.[1]?.trim() ?? ''
  const size = Number(res.stdout.match(/NX_BACKUP_SIZE=(\d+)/)?.[1] ?? 0)
  const sha = res.stdout.match(/NX_BACKUP_SHA=([0-9a-f]{64})/)?.[1] ?? ''
  if (!BACKUP_ARCHIVE_PATH_RE.test(remotePath) || !sha) return fail(new Error('La sauvegarde n’a pas produit d’archive vérifiable.'))
  const id = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  run(
    `INSERT INTO backups (id, vps_id, vps_name, label, remote_path, local_path, size_bytes, sha256, includes_json, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, 'created', ?, ?)`,
    [id, vps.id, vps.name, label, remotePath, size, sha, JSON.stringify(includes), 'Archive créée sur le VPS. Téléchargez-la pour la conserver hors du serveur.', createdAt]
  )
  audit('backup.create', `Sauvegarde ${label} créée sur ${vps.name} (${remotePath})`)
  addActivity('backup', 'success', `Sauvegarde « ${label} » créée sur « ${vps.name} »`, vps.id, vps.name)
  emitEvent({ type: 'activity' })
  flush()
  return rowToBackup(getBackupRow(id))
}

export async function downloadBackup(id: string): Promise<Backup> {
  const row = getBackupRow(id)
  if (!BACKUP_ARCHIVE_PATH_RE.test(row.remote_path)) throw new Error('Chemin d’archive invalide dans l’enregistrement.')
  const settings = getSettings()
  const fileName = path.basename(row.remote_path)
  const localPath = path.join(settings.backupsDir, fileName)
  const { session } = await ensureSession(row.vps_id)
  await downloadToFile(session, row.remote_path, localPath)
  const localSha = await sha256File(localPath)
  const size = fs.statSync(localPath).size
  if (row.sha256 && localSha !== row.sha256) {
    // Never keep a file with the final archive name when its content does not match.
    try {
      fs.rmSync(localPath, { force: true })
    } catch {
      // ignore
    }
    const failedNote = 'Échec de vérification après téléchargement : empreinte différente. Fichier local supprimé.'
    const failedAt = nextFailureStamp(row.failed_at)
    run("UPDATE backups SET status = 'failed', note = ?, failed_at = ?, local_path = '' WHERE id = ?", [failedNote, failedAt, id])
    createNotification({
      kind: 'backup',
      level: 'error',
      title: 'Sauvegarde en échec',
      message: `Le téléchargement de la sauvegarde « ${row.label} » sur « ${row.vps_name} » est corrompu (empreinte différente).`,
      targetKey: `backup-record:${id}`,
      vpsId: row.vps_id,
      vpsName: row.vps_name,
      dedupKey: backupRecordNotificationKey(id, failedAt)
    })
    flush()
    throw new Error('Le fichier téléchargé est corrompu (empreinte SHA-256 différente).')
  }
  run("UPDATE backups SET status = 'downloaded', local_path = ?, size_bytes = ?, note = ? WHERE id = ?", [
    localPath,
    size,
    'Archive téléchargée et empreinte SHA-256 vérifiée.',
    id
  ])
  audit('backup.download', `Sauvegarde ${row.label} téléchargée dans ${localPath}`)
  flush()
  return rowToBackup(getBackupRow(id))
}

export async function verifyBackup(id: string): Promise<Backup> {
  const row = getBackupRow(id)
  if (!BACKUP_ARCHIVE_PATH_RE.test(row.remote_path)) throw new Error('Chemin d’archive invalide dans l’enregistrement.')
  const res = await execVps(row.vps_id, `sha256sum ${shellSingleQuote(row.remote_path)} 2>/dev/null | awk '{print $1}'`, { sudo: true, timeoutMs: 60000 })
  const remoteSha = res.stdout.trim()
  let ok = Boolean(remoteSha) && remoteSha === row.sha256
  let note = ok ? 'Intégrité vérifiée sur le VPS (SHA-256 identique).' : 'Archive distante absente ou empreinte différente.'
  if (ok && row.local_path && fs.existsSync(row.local_path)) {
    const localSha = await sha256File(row.local_path)
    if (localSha !== row.sha256) {
      ok = false
      note = 'La copie locale est corrompue (SHA-256 différent de l’archive distante).'
    } else {
      note = 'Intégrité vérifiée sur le VPS et sur la copie locale (SHA-256 identiques).'
    }
  }
  const failedAt = ok ? row.failed_at : nextFailureStamp(row.failed_at)
  run('UPDATE backups SET status = ?, note = ?, failed_at = ? WHERE id = ?', [ok ? 'verified' : 'failed', note, failedAt, id])
  if (!ok) {
    createNotification({
      kind: 'backup',
      level: 'error',
      title: 'Sauvegarde en échec',
      message: `La vérification de la sauvegarde « ${row.label} » sur « ${row.vps_name} » a échoué : ${note}`,
      targetKey: `backup-record:${row.id}`,
      vpsId: row.vps_id,
      vpsName: row.vps_name,
      dedupKey: backupRecordNotificationKey(row.id, failedAt)
    })
  }
  flush()
  return rowToBackup(getBackupRow(id))
}

export async function removeBackup(id: string): Promise<void> {
  const row = getBackupRow(id)
  try {
    if (BACKUP_ARCHIVE_PATH_RE.test(row.remote_path)) {
      await execVps(row.vps_id, `rm -f -- ${shellSingleQuote(row.remote_path)}`, { sudo: true, timeoutMs: 30000 })
    }
  } catch {
    // remote file may be gone or VPS offline; still remove local record
  }
  if (row.local_path) {
    try {
      fs.rmSync(row.local_path, { force: true })
    } catch {
      // ignore
    }
  }
  run('DELETE FROM backups WHERE id = ?', [id])
  audit('backup.delete', `Sauvegarde ${row.label} supprimée`)
  flush()
}

import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron APIs are replaced so the real database and main-process modules run under Node.
vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

// SSH is replaced: no network connection is ever opened by these tests.
vi.mock('../src/main/ssh/sshManager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/ssh/sshManager')>()
  return {
    ...actual,
    getSession: vi.fn(async (vpsId: string) => ({ vpsId, client: {}, isRoot: true, sudoPassword: '', sudoNoPass: null, closed: false })),
    downloadToFile: vi.fn(async () => undefined),
    uploadBuffer: vi.fn(async () => undefined),
    execRaw: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
    disconnectSession: vi.fn()
  }
})

vi.mock('../src/main/ssh/scriptRunner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/ssh/scriptRunner')>()
  return {
    ...actual,
    execVps: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
    runVpsScript: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
  }
})

import { initDatabase, closeDatabase, run, all } from '../src/main/database/db'
import { initSettings } from '../src/main/services/settings'
import { initAudit } from '../src/main/security/audit'
import * as vpsService from '../src/main/ssh/vpsService'
import * as backups from '../src/main/backups/backupService'
import { downloadToFile } from '../src/main/ssh/sshManager'
import { execVps, runVpsScript } from '../src/main/ssh/scriptRunner'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-backup-flow-'))
const backupsDir = path.join(tmp, 'backups')
const ARCHIVE_CONTENT = Buffer.from('contenu-archive-de-test-nx-utilitaire', 'utf8')
const ARCHIVE_SHA = crypto.createHash('sha256').update(ARCHIVE_CONTENT).digest('hex')
const REMOTE_PATH = '/var/backups/nx-utilitaire/sauvegarde-test-20261219120000.tar.gz'

let vpsId = ''

function okStdout(remotePath = REMOTE_PATH, sha = ARCHIVE_SHA, size = ARCHIVE_CONTENT.length): string {
  return `NX_BACKUP_PATH=${remotePath}\nNX_BACKUP_SIZE=${size}\nNX_BACKUP_SHA=${sha}\n`
}

beforeAll(async () => {
  await initDatabase(tmp)
  initSettings({
    language: 'fr',
    theme: 'dark',
    notifications: true,
    simulationMode: false,
    monitoringEnabled: true,
    monitoringIntervalMin: 5,
    certExpiryDays: 14,
    maxConcurrentSsh: 2,
    backupsDir,
    logsDir: path.join(tmp, 'logs'),
    sshTimeoutSec: 30,
    defaultSsl: true
  })
  initAudit(path.join(tmp, 'logs'))
  vpsId = vpsService.createVps({ name: 'VPS Backup Flow', host: '203.0.113.50', port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' }).id
})

afterAll(() => {
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

beforeEach(() => {
  vi.mocked(runVpsScript).mockReset()
  vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: okStdout(), stderr: '' })
  vi.mocked(execVps).mockReset()
  vi.mocked(execVps).mockResolvedValue({ code: 0, stdout: `${ARCHIVE_SHA}\n`, stderr: '' })
  vi.mocked(downloadToFile).mockReset()
  vi.mocked(downloadToFile).mockImplementation(async (_session, _remote, local) => {
    fs.mkdirSync(path.dirname(local), { recursive: true })
    fs.writeFileSync(local, ARCHIVE_CONTENT)
  })
  run('DELETE FROM backups')
  run('DELETE FROM notifications')
  fs.rmSync(backupsDir, { recursive: true, force: true })
  fs.mkdirSync(backupsDir, { recursive: true })
})

describe('Sauvegardes — parcours complet (SSH simulé)', () => {
  it('crée une archive distante vérifiable et enregistre ses métadonnées', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc', 'www', 'databases'] })
    expect(created.status).toBe('created')
    expect(created.remotePath).toBe(REMOTE_PATH)
    expect(created.sha256).toBe(ARCHIVE_SHA)
    expect(created.sizeBytes).toBe(ARCHIVE_CONTENT.length)
    expect(created.includes).toEqual(['etc', 'www', 'databases'])
    expect(created.localPath).toBe('')
    // Le script réellement exécuté sur le VPS contient l'archive, les chemins et le dump SQL.
    const call = vi.mocked(runVpsScript).mock.calls[0]
    const script = String(call[1])
    expect(script).toContain('DIR=/var/backups/nx-utilitaire')
    expect(script).toContain('for p in /etc /var/www; do')
    expect(script).toContain('mariadb-dump')
    expect(script).not.toContain('DemoPass123!')
    expect(String(call[0])).toBe(vpsId)
    expect(backups.listBackups().map((b) => b.id)).toEqual([created.id])
    // Les doublons de sélection sont fusionnés.
    vi.mocked(runVpsScript).mockClear()
    const dedup = await backups.createBackup({ vpsId, label: 'Doublons', includes: ['etc', 'etc'] })
    expect(dedup.includes).toEqual(['etc'])
    expect(String(vi.mocked(runVpsScript).mock.calls[0][1])).not.toContain('mariadb-dump')
  })

  it('signale une commande distante en échec sans créer d’enregistrement', async () => {
    vi.mocked(runVpsScript).mockResolvedValue({ code: 1, stdout: '', stderr: 'ligne 1\nRien à sauvegarder : chemins absents.' })
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc'] })).rejects.toThrow(/Sauvegarde échouée.*Rien à sauvegarder/)
    expect(backups.listBackups()).toEqual([])
    // A manual failure creates a persistent alert even though no backup record exists.
    const alerts = all<{ kind: string; level: string; title: string; message: string; target_key: string; dedup_key: string }>(
      'SELECT * FROM notifications WHERE target_key = ?',
      [`backup-manual:${vpsId}`]
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('backup')
    expect(alerts[0].level).toBe('error')
    expect(alerts[0].title).toBe('Sauvegarde en échec')
    expect(alerts[0].message).toContain('Sauvegarde test')
    expect(alerts[0].message).toContain('Rien à sauvegarder')
    expect(alerts[0].dedup_key).toMatch(new RegExp(`^backup-manual:${vpsId}:Sauvegarde test:`))
  })

  it('refuse une réponse distante sans empreinte ou avec un chemin d’archive hors du répertoire prévu', async () => {
    vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: 'NX_BACKUP_PATH=/var/backups/nx-utilitaire/ok.tar.gz\nNX_BACKUP_SHA=\n', stderr: '' })
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc'] })).rejects.toThrow(/vérifiable/)
    vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: okStdout("/etc/passwd; touch /tmp/pwned"), stderr: '' })
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc'] })).rejects.toThrow(/vérifiable/)
    vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: okStdout('/var/backups/nx-utilitaire/../evil.tar.gz'), stderr: '' })
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc'] })).rejects.toThrow(/vérifiable/)
    expect(backups.listBackups()).toEqual([])
  })

  it('télécharge l’archive, vérifie l’empreinte locale, puis vérifie l’intégrité distante et locale', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc'] })
    const downloaded = await backups.downloadBackup(created.id)
    const expectedLocal = path.join(backupsDir, path.basename(REMOTE_PATH))
    expect(downloaded.status).toBe('downloaded')
    expect(downloaded.localPath).toBe(expectedLocal)
    expect(fs.existsSync(expectedLocal)).toBe(true)
    expect(downloaded.sizeBytes).toBe(ARCHIVE_CONTENT.length)
    expect(downloaded.note).toMatch(/empreinte SHA-256 vérifiée/)
    const dlCall = vi.mocked(downloadToFile).mock.calls[0]
    expect(String(dlCall[1])).toBe(REMOTE_PATH)
    expect(String(dlCall[2])).toBe(expectedLocal)

    const verified = await backups.verifyBackup(created.id)
    expect(verified.status).toBe('verified')
    expect(verified.note).toMatch(/VPS et sur la copie locale/)
    const shaCmd = String(vi.mocked(execVps).mock.calls[0][1])
    expect(shaCmd).toContain(`sha256sum '${REMOTE_PATH}'`)

    // Copie locale altérée : la vérification suivante doit échouer.
    fs.writeFileSync(expectedLocal, Buffer.from('corrompu', 'utf8'))
    const badLocal = await backups.verifyBackup(created.id)
    expect(badLocal.status).toBe('failed')
    expect(badLocal.note).toMatch(/copie locale est corrompue/)
    const failedAt = all<{ failed_at: string }>('SELECT failed_at FROM backups WHERE id = ?', [created.id])[0].failed_at
    expect(failedAt).toBeTruthy()
    const alerts = all<{ kind: string; level: string; title: string; target_key: string; dedup_key: string; message: string }>(
      'SELECT * FROM notifications WHERE target_key = ?',
      [`backup-record:${created.id}`]
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('backup')
    expect(alerts[0].level).toBe('error')
    expect(alerts[0].title).toBe('Sauvegarde en échec')
    expect(alerts[0].message).toContain('Sauvegarde test')
    expect(alerts[0].dedup_key).toBe(`backup-record:${created.id}:${failedAt}`)
  })

  it('refuse un téléchargement dont l’empreinte diffère et marque la sauvegarde en échec', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Sauvegarde corrompue', includes: ['www'] })
    vi.mocked(downloadToFile).mockImplementation(async (_session, _remote, local) => {
      fs.mkdirSync(path.dirname(local), { recursive: true })
      fs.writeFileSync(local, Buffer.from('mauvais-contenu', 'utf8'))
    })
    await expect(backups.downloadBackup(created.id)).rejects.toThrow(/corrompu/)
    const row = backups.listBackups().find((b) => b.id === created.id)!
    expect(row.status).toBe('failed')
    expect(row.note).toMatch(/empreinte différente/)
    expect(row.localPath).toBe('')
    expect(fs.existsSync(path.join(backupsDir, path.basename(REMOTE_PATH)))).toBe(false)
    const failedAt = all<{ failed_at: string }>('SELECT failed_at FROM backups WHERE id = ?', [created.id])[0].failed_at
    const alerts = all<{ kind: string; level: string; title: string; target_key: string; dedup_key: string; message: string }>(
      'SELECT * FROM notifications WHERE target_key = ?',
      [`backup-record:${created.id}`]
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('backup')
    expect(alerts[0].level).toBe('error')
    expect(alerts[0].title).toBe('Sauvegarde en échec')
    expect(alerts[0].message).toContain('Sauvegarde corrompue')
    expect(alerts[0].dedup_key).toBe(`backup-record:${created.id}:${failedAt}`)
  })

  it('refuse toute action distante sur un enregistrement dont le chemin d’archive est hors du répertoire prévu', async () => {
    const id = 'bk-ligne-alteree'
    const now = new Date().toISOString()
    run(
      `INSERT INTO backups (id, vps_id, vps_name, label, remote_path, local_path, size_bytes, sha256, includes_json, status, note, created_at)
       VALUES (?, ?, 'VPS Backup Flow', 'Ligne altérée', '/etc/shadow', '', 0, ?, '["etc"]', 'created', '', ?)`,
      [id, vpsId, 'a'.repeat(64), now]
    )
    await expect(backups.downloadBackup(id)).rejects.toThrow(/Chemin d’archive invalide/)
    await expect(backups.verifyBackup(id)).rejects.toThrow(/Chemin d’archive invalide/)
    expect(vi.mocked(downloadToFile)).not.toHaveBeenCalled()
    expect(vi.mocked(execVps)).not.toHaveBeenCalled()
    await backups.removeBackup(id)
    expect(vi.mocked(execVps)).not.toHaveBeenCalled()
    expect(backups.listBackups().some((b) => b.id === id)).toBe(false)
  })

  it('vérifie signale une archive distante absente ou modifiée', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Sauvegarde absente', includes: ['opt'] })
    vi.mocked(execVps).mockResolvedValue({ code: 0, stdout: '\n', stderr: '' })
    const missing = await backups.verifyBackup(created.id)
    expect(missing.status).toBe('failed')
    expect(missing.note).toMatch(/absente ou empreinte différente/)
    vi.mocked(execVps).mockResolvedValue({ code: 0, stdout: `${'0'.repeat(64)}\n`, stderr: '' })
    const changed = await backups.verifyBackup(created.id)
    expect(changed.status).toBe('failed')
    // Each failure attempt gets its own timestamp, so a repeat failure notifies again.
    const failedAt = all<{ failed_at: string }>('SELECT failed_at FROM backups WHERE id = ?', [created.id])[0].failed_at
    const alerts = all<{ dedup_key: string }>('SELECT dedup_key FROM notifications WHERE target_key = ?', [
      `backup-record:${created.id}`
    ])
    expect(alerts).toHaveLength(2)
    expect(alerts.some((a) => a.dedup_key === `backup-record:${created.id}:${failedAt}`)).toBe(true)
    expect(missing.note).toMatch(/absente ou empreinte différente/)
  })

  it('supprime l’archive distante, la copie locale et l’enregistrement, même si le VPS ne répond pas', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Sauvegarde à supprimer', includes: ['etc'] })
    const downloaded = await backups.downloadBackup(created.id)
    await backups.removeBackup(created.id)
    const rmCmd = String(vi.mocked(execVps).mock.calls.at(-1)![1])
    expect(rmCmd).toBe(`rm -f -- '${REMOTE_PATH}'`)
    expect(fs.existsSync(downloaded.localPath)).toBe(false)
    expect(backups.listBackups().some((b) => b.id === created.id)).toBe(false)

    const second = await backups.createBackup({ vpsId, label: 'Sauvegarde hors ligne', includes: ['etc'] })
    vi.mocked(execVps).mockRejectedValue(new Error('Connexion SSH impossible.'))
    await backups.removeBackup(second.id)
    expect(backups.listBackups().some((b) => b.id === second.id)).toBe(false)
  })
})

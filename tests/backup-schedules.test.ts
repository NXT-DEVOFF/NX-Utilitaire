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
import * as schedules from '../src/main/backups/backupScheduleService'
import { runVpsScript } from '../src/main/ssh/scriptRunner'
import type { BackupScheduleInput } from '../src/shared/types'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-backup-schedule-'))
const logsDir = path.join(tmp, 'logs')
const backupsDir = path.join(tmp, 'backups')
const ARCHIVE_SHA = 'a'.repeat(64)
const OK_STDOUT = `NX_BACKUP_PATH=/var/backups/nx-utilitaire/sauvegarde-planifiee-20261222120000.tar.gz\nNX_BACKUP_SIZE=123\nNX_BACKUP_SHA=${ARCHIVE_SHA}\n`

let vpsId = ''

function baseInput(overrides: Partial<BackupScheduleInput> = {}): BackupScheduleInput {
  return {
    vpsId,
    label: 'Sauvegarde planifiée',
    includes: ['etc', 'databases'],
    frequency: 'daily',
    timeOfDay: '02:30',
    intervalHours: 0,
    enabled: true,
    ...overrides
  }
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
    logsDir,
    sshTimeoutSec: 30,
    defaultSsl: true
  })
  initAudit(logsDir)
  vpsId = vpsService.createVps({ name: 'VPS Planifié', host: '203.0.113.60', port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' }).id
})

afterAll(() => {
  schedules.stopBackupScheduler()
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

beforeEach(() => {
  vi.mocked(runVpsScript).mockReset()
  vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: OK_STDOUT, stderr: '' })
  run('DELETE FROM backups')
  run('DELETE FROM backup_schedules')
  run('DELETE FROM notifications')
  run('DELETE FROM vps WHERE id <> ?', [vpsId])
})

describe('Planification des sauvegardes — calcul et validation', () => {
  it('calcule la prochaine exécution quotidienne ou par intervalle', () => {
    const from = new Date(2026, 11, 22, 10, 0, 0)
    const sameDay = new Date(schedules.computeNextRun('daily', '11:30', 0, from))
    expect(sameDay.getFullYear()).toBe(2026)
    expect(sameDay.getMonth()).toBe(11)
    expect(sameDay.getDate()).toBe(22)
    expect(sameDay.getHours()).toBe(11)
    expect(sameDay.getMinutes()).toBe(30)

    const later = new Date(2026, 11, 22, 12, 0, 0)
    const nextDay = new Date(schedules.computeNextRun('daily', '11:30', 0, later))
    expect(nextDay.getDate()).toBe(23)
    expect(nextDay.getHours()).toBe(11)
    expect(nextDay.getMinutes()).toBe(30)

    // At the exact scheduled minute, the next run is tomorrow.
    const exact = new Date(2026, 11, 22, 11, 30, 0)
    expect(new Date(schedules.computeNextRun('daily', '11:30', 0, exact)).getDate()).toBe(23)

    const hours = schedules.computeNextRun('hours', '', 6, from)
    expect(new Date(hours).getTime() - from.getTime()).toBe(6 * 3600_000)
    expect(() => schedules.computeNextRun('daily', '25:00', 0, from)).toThrow(/Heure invalide/)
    expect(() => schedules.computeNextRun('hours', '', 0, from)).toThrow(/Intervalle invalide/)
  })

  it('refuse les planifications invalides', () => {
    expect(() => schedules.saveBackupSchedule(baseInput({ vpsId: 'inconnu' }))).toThrow(/VPS introuvable/)
    expect(() => schedules.saveBackupSchedule(baseInput({ label: 'a' }))).toThrow(/Nom trop court/)
    expect(() => schedules.saveBackupSchedule(baseInput({ includes: [] }))).toThrow(/au moins un élément/)
    expect(() => schedules.saveBackupSchedule(baseInput({ includes: ['etc', 'inconnu'] }))).toThrow(/inconnu/)
    expect(() => schedules.saveBackupSchedule(baseInput({ frequency: 'weekly' as never }))).toThrow(/Fréquence invalide/)
    expect(() => schedules.saveBackupSchedule(baseInput({ timeOfDay: '9:5' }))).toThrow(/Heure invalide/)
    expect(() => schedules.saveBackupSchedule(baseInput({ frequency: 'hours', timeOfDay: '', intervalHours: 0 }))).toThrow(/Intervalle invalide/)
    expect(() => schedules.saveBackupSchedule(baseInput({ frequency: 'hours', timeOfDay: '', intervalHours: 169 }))).toThrow(/Intervalle invalide/)
    expect(() => schedules.saveBackupSchedule(baseInput({ frequency: 'hours', timeOfDay: '', intervalHours: 1.5 }))).toThrow(/Intervalle invalide/)
    expect(schedules.listBackupSchedules()).toEqual([])
  })

  it('crée, modifie et conserve la date prévue quand seuls le nom ou les éléments changent', () => {
    const created = schedules.saveBackupSchedule(
      baseInput({ includes: ['etc', 'etc', 'databases'], frequency: 'hours', timeOfDay: '', intervalHours: 12 })
    )
    expect(created).toMatchObject({
      vpsId,
      vpsName: 'VPS Planifié',
      label: 'Sauvegarde planifiée',
      includes: ['etc', 'databases'],
      frequency: 'hours',
      timeOfDay: '',
      intervalHours: 12,
      enabled: true,
      lastRunAt: '',
      lastStatus: '',
      lastError: '',
      lastBackupId: ''
    })
    expect(new Date(created.nextRunAt).getTime()).toBeGreaterThan(Date.now())

    // Same timing and still enabled: renaming must not push the next run back.
    const renamed = schedules.saveBackupSchedule({
      id: created.id,
      vpsId,
      label: 'Sauvegarde renommée',
      includes: ['etc', 'www'],
      frequency: 'hours',
      timeOfDay: '',
      intervalHours: 12,
      enabled: true
    })
    expect(renamed.id).toBe(created.id)
    expect(renamed.label).toBe('Sauvegarde renommée')
    expect(renamed.includes).toEqual(['etc', 'www'])
    expect(renamed.nextRunAt).toBe(created.nextRunAt)
    expect(renamed.createdAt).toBe(created.createdAt)

    // Changing the timing recomputes the next run.
    const changed = schedules.saveBackupSchedule({
      id: created.id,
      vpsId,
      label: 'Sauvegarde renommée',
      includes: ['etc'],
      frequency: 'daily',
      timeOfDay: '04:15',
      enabled: true
    })
    expect(changed.frequency).toBe('daily')
    expect(changed.timeOfDay).toBe('04:15')
    expect(changed.intervalHours).toBe(0)
    expect(changed.nextRunAt).not.toBe(created.nextRunAt)

    // Disabling then enabling computes a fresh next run.
    const disabled = schedules.saveBackupSchedule({
      id: created.id,
      vpsId,
      label: 'Sauvegarde renommée',
      includes: ['etc'],
      frequency: 'daily',
      timeOfDay: '04:15',
      enabled: false
    })
    expect(disabled.enabled).toBe(false)
    const enabled = schedules.saveBackupSchedule({
      id: created.id,
      vpsId,
      label: 'Sauvegarde renommée',
      includes: ['etc'],
      frequency: 'daily',
      timeOfDay: '04:15',
      enabled: true
    })
    expect(enabled.enabled).toBe(true)
    expect(schedules.listBackupSchedules()).toHaveLength(1)
    expect(() => schedules.saveBackupSchedule({ ...baseInput(), id: 'planif-inconnue' })).toThrow(/introuvable/)
  })

  it('supprime une planification et nettoie celles d’un VPS supprimé', () => {
    const created = schedules.saveBackupSchedule(baseInput())
    schedules.removeBackupSchedule(created.id)
    expect(schedules.listBackupSchedules()).toEqual([])
    expect(() => schedules.removeBackupSchedule(created.id)).toThrow(/introuvable/)

    const otherId = vpsService.createVps({ name: 'VPS Autre', host: '203.0.113.61', port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' }).id
    const other = schedules.saveBackupSchedule(baseInput({ vpsId: otherId, label: 'Sauvegarde autre VPS' }))
    vpsService.removeVps(otherId)
    expect(schedules.listBackupSchedules().some((s) => s.id === other.id)).toBe(false)
  })
})

describe('Planification des sauvegardes — exécution', () => {
  it('exécute les planifications actives arrivées à échéance et ignore les désactivées', async () => {
    const active = schedules.saveBackupSchedule(baseInput())
    const disabled = schedules.saveBackupSchedule(baseInput({ label: 'Sauvegarde inactive', enabled: false }))
    // Move both next runs into the past to simulate the due time.
    run("UPDATE backup_schedules SET next_run_at = '2000-01-01T00:00:00.000Z'")

    const processed = await schedules.runDueBackupSchedules()
    expect(processed).toBe(1)
    const saved = backups.listBackups()
    expect(saved).toHaveLength(1)
    expect(saved[0].label).toBe('Sauvegarde planifiée')
    expect(saved[0].sha256).toBe(ARCHIVE_SHA)

    const updated = schedules.listBackupSchedules().find((s) => s.id === active.id)!
    expect(updated.lastStatus).toBe('success')
    expect(updated.lastBackupId).toBe(saved[0].id)
    expect(updated.lastError).toBe('')
    expect(updated.lastRunAt).toBeTruthy()
    expect(new Date(updated.nextRunAt).getTime()).toBeGreaterThan(Date.now())

    const untouched = schedules.listBackupSchedules().find((s) => s.id === disabled.id)!
    expect(untouched.lastRunAt).toBe('')
    expect(untouched.lastStatus).toBe('')
    expect(untouched.lastBackupId).toBe('')

    // Nothing is due anymore right after the run.
    expect(await schedules.runDueBackupSchedules()).toBe(0)
    expect(backups.listBackups()).toHaveLength(1)
    // A successful backup does not create a failure notification.
    expect(all('SELECT * FROM notifications')).toEqual([])
  })

  it('enregistre un échec sans bloquer les autres planifications ni créer de sauvegarde', async () => {
    const first = schedules.saveBackupSchedule(baseInput({ label: 'Sauvegarde A' }))
    const second = schedules.saveBackupSchedule(baseInput({ label: 'Sauvegarde B' }))
    run("UPDATE backup_schedules SET next_run_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [first.id])
    run("UPDATE backup_schedules SET next_run_at = '2000-01-02T00:00:00.000Z' WHERE id = ?", [second.id])
    vi.mocked(runVpsScript)
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'Disque plein sur le VPS' })
      .mockResolvedValueOnce({ code: 0, stdout: OK_STDOUT, stderr: '' })

    const processed = await schedules.runDueBackupSchedules()
    expect(processed).toBe(2)
    const rows = schedules.listBackupSchedules()
    const failed = rows.find((s) => s.id === first.id)!
    expect(failed.lastStatus).toBe('failed')
    expect(failed.lastError).toMatch(/Sauvegarde échouée.*Disque plein/)
    expect(failed.lastBackupId).toBe('')
    expect(failed.lastRunAt).toBeTruthy()
    expect(new Date(failed.nextRunAt).getTime()).toBeGreaterThan(Date.now())

    const ok = rows.find((s) => s.id === second.id)!
    expect(ok.lastStatus).toBe('success')
    expect(backups.listBackups()).toHaveLength(1)
    expect(backups.listBackups()[0].label).toBe('Sauvegarde B')
    expect(all("SELECT * FROM activities WHERE level = 'error' AND message LIKE '%Sauvegarde A%'").length).toBeGreaterThan(0)

    // The failed schedule creates one immediate notification, with a stable dedup key.
    const alerts = all<{ kind: string; level: string; title: string; message: string; target_key: string; dedup_key: string }>(
      'SELECT * FROM notifications'
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('backup')
    expect(alerts[0].level).toBe('error')
    expect(alerts[0].title).toBe('Sauvegarde en échec')
    expect(alerts[0].target_key).toBe(`backup:${first.id}`)
    expect(alerts[0].dedup_key).toBe(`backup-schedule:${first.id}:${failed.lastRunAt}`)
    expect(alerts[0].message).toContain('Sauvegarde A')
    expect(alerts[0].message).toContain('Disque plein')
  })

  it('exécute une planification à la demande et signale l’échec', async () => {
    const created = schedules.saveBackupSchedule(baseInput({ label: 'Sauvegarde manuelle planifiée', enabled: false }))
    const res = await schedules.runBackupScheduleNow(created.id)
    expect(res.lastStatus).toBe('success')
    expect(res.lastBackupId).toBe(backups.listBackups()[0].id)
    expect(backups.listBackups()[0].label).toBe('Sauvegarde manuelle planifiée')

    vi.mocked(runVpsScript).mockResolvedValue({ code: 1, stdout: '', stderr: 'SSH coupé' })
    await expect(schedules.runBackupScheduleNow(created.id)).rejects.toThrow(/SSH coupé/)
    const failed = schedules.listBackupSchedules().find((s) => s.id === created.id)!
    expect(failed.lastStatus).toBe('failed')
    expect(failed.lastError).toMatch(/SSH coupé/)
    expect(failed.lastBackupId).toBe('')
    expect(backups.listBackups()).toHaveLength(1)
    const alerts = all<{ target_key: string; dedup_key: string; title: string }>(
      'SELECT target_key, dedup_key, title FROM notifications WHERE target_key = ?',
      [`backup:${created.id}`]
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].title).toBe('Sauvegarde en échec')
    expect(alerts[0].dedup_key).toBe(`backup-schedule:${created.id}:${failed.lastRunAt}`)
    await expect(schedules.runBackupScheduleNow('inconnue')).rejects.toThrow(/introuvable/)
  })

  it('désactive une planification corrompue au lieu de la relancer chaque minute', async () => {
    const created = schedules.saveBackupSchedule(baseInput())
    run("UPDATE backup_schedules SET time_of_day = '99:99', next_run_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [created.id])
    expect(await schedules.runDueBackupSchedules()).toBe(1)
    expect(backups.listBackups()).toEqual([])
    const row = schedules.listBackupSchedules()[0]
    expect(row.enabled).toBe(false)
    expect(row.lastStatus).toBe('failed')
    expect(row.lastError).toMatch(/Planification invalide.*heure invalide/)
    expect(row.lastRunAt).toBeTruthy()
    expect(new Date(row.nextRunAt).getTime()).toBeGreaterThan(Date.now())
    expect(await schedules.runDueBackupSchedules()).toBe(0)
    expect(backups.listBackups()).toEqual([])
    const alerts = all<{ target_key: string; dedup_key: string; message: string }>(
      'SELECT target_key, dedup_key, message FROM notifications WHERE target_key = ?',
      [`backup:${created.id}`]
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].dedup_key).toBe(`backup-schedule:${created.id}:${row.lastRunAt}`)
    expect(alerts[0].message).toContain('désactivée')
  })

  it('le planificateur local exécute les échéances au démarrage puis s’arrête', async () => {
    schedules.saveBackupSchedule(baseInput({ label: 'Sauvegarde minuterie' }))
    run("UPDATE backup_schedules SET next_run_at = '2000-01-01T00:00:00.000Z'")
    schedules.startBackupScheduler(60_000)
    try {
      await schedules.waitForBackupSchedulerIdle(5000)
    } finally {
      schedules.stopBackupScheduler()
    }
    expect(schedules.isBackupSchedulerBusy()).toBe(false)
    expect(backups.listBackups()).toHaveLength(1)
    expect(backups.listBackups()[0].label).toBe('Sauvegarde minuterie')
    expect(schedules.listBackupSchedules()[0].lastStatus).toBe('success')
    await schedules.waitForBackupSchedulerIdle(100)
  })
})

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
    uploadBuffer: vi.fn(async () => undefined),
    execRaw: vi.fn(async () => ({ code: 0, stdout: '0\n', stderr: '' })),
    downloadToFile: vi.fn(async () => undefined),
    disconnectSession: vi.fn()
  }
})

vi.mock('../src/main/ssh/scriptRunner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/ssh/scriptRunner')>()
  return {
    ...actual,
    execVps: vi.fn(async () => ({ code: 0, stdout: 'nx-grafana running\n', stderr: '' })),
    runVpsScript: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
  }
})

const registryState = vi.hoisted(() => ({ real: null as unknown as (id: string) => import('../src/shared/interfaces/installer').InstallerModule }))

vi.mock('../src/main/deployment/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/deployment/registry')>()
  registryState.real = actual.getInstaller
  return { ...actual, getInstaller: vi.fn(actual.getInstaller) }
})

import { initDatabase, closeDatabase, run, get } from '../src/main/database/db'
import { initSettings, getSettings, updateSettings } from '../src/main/services/settings'
import { initAudit, audit } from '../src/main/security/audit'
import * as vpsService from '../src/main/ssh/vpsService'
import * as domains from '../src/main/domains/domainService'
import * as backups from '../src/main/backups/backupService'
import * as services from '../src/main/services/serviceManager'
import { execVps } from '../src/main/ssh/scriptRunner'
import { uploadBuffer, execRaw } from '../src/main/ssh/sshManager'
import { getInstaller } from '../src/main/deployment/registry'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-admin-test-'))
const logsDir = path.join(tmp, 'logs')
const backupsDir = path.join(tmp, 'backups')

const encrypt = (value: string): string => Buffer.from(`enc:${value}`, 'utf8').toString('base64')

beforeAll(async () => {
  await initDatabase(tmp)
  initSettings({
    language: 'fr',
    theme: 'dark',
    notifications: true,
    simulationMode: false,
    maxConcurrentSsh: 2,
    backupsDir,
    logsDir,
    sshTimeoutSec: 30,
    defaultSsl: true
  })
  initAudit(logsDir)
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
  vi.mocked(execVps).mockClear()
  vi.mocked(uploadBuffer).mockClear()
  vi.mocked(execRaw).mockClear()
  vi.mocked(getInstaller).mockImplementation(registryState.real)
  vi.mocked(execVps).mockImplementation(async (_vpsId: string, command: string) => {
    if (command.includes('ps --format')) return { code: 0, stdout: 'nx-grafana running\n', stderr: '' }
    if (command.includes('systemctl is-active')) return { code: 0, stdout: 'active\n', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  })
})

function makeVps(name: string, host: string): string {
  return vpsService.createVps({ name, host, port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' }).id
}

interface InstOpts {
  installerId: string
  softwareId: string
  softwareName: string
  version: string
  vpsId: string
  status?: string
  simulation?: number
  meta?: Record<string, unknown>
  result?: Record<string, unknown>
  publicParams?: Record<string, unknown>
}

function insertInstallation(id: string, opts: InstOpts): void {
  const now = new Date().toISOString()
  run(
    `INSERT INTO installations (id, vps_id, vps_name, software_id, software_name, installer_id, version, status, current_step, total_steps, step_title,
      public_params_json, params_enc, meta_json, result_json, error, simulation, created_at, started_at, finished_at)
     VALUES (?, ?, 'VPS Test', ?, ?, ?, ?, ?, 0, 1, '', ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    [
      id,
      opts.vpsId,
      opts.softwareId,
      opts.softwareName,
      opts.installerId,
      opts.version,
      opts.status ?? 'success',
      JSON.stringify(opts.publicParams ?? {}),
      encrypt('{}'),
      JSON.stringify(opts.meta ?? {}),
      JSON.stringify(opts.result ?? {}),
      opts.simulation ?? 0,
      now,
      now,
      now
    ]
  )
}

describe('Paramètres', () => {
  it('valide les modifications et persiste les valeurs', () => {
    expect(() => updateSettings({ language: 'en' as never })).toThrow(/française/)
    expect(() => updateSettings({ theme: 'light' as never })).toThrow(/à venir/i)
    expect(() => updateSettings({ maxConcurrentSsh: 0 })).toThrow(/entre 1 et 10/)
    expect(() => updateSettings({ maxConcurrentSsh: 11 })).toThrow(/entre 1 et 10/)
    expect(() => updateSettings({ sshTimeoutSec: 2 })).toThrow(/entre 5 et 120/)
    const next = updateSettings({ maxConcurrentSsh: 5, sshTimeoutSec: 45, notifications: false })
    expect(next.maxConcurrentSsh).toBe(5)
    expect(next.sshTimeoutSec).toBe(45)
    expect(next.notifications).toBe(false)
    const reread = getSettings()
    expect(reread.maxConcurrentSsh).toBe(5)
    expect(reread.sshTimeoutSec).toBe(45)
    expect(reread.notifications).toBe(false)
  })

  it('déplace le fichier du journal d’audit quand le répertoire des logs change', () => {
    const newLogs = path.join(tmp, 'logs-2')
    updateSettings({ logsDir: newLogs })
    audit('test.logsdir', 'vérification du nouveau répertoire')
    expect(fs.existsSync(path.join(newLogs, 'audit.log'))).toBe(true)
    expect(fs.readFileSync(path.join(newLogs, 'audit.log'), 'utf8')).toContain('test.logsdir')
    updateSettings({ logsDir })
    audit('test.logsdir', 'retour à l’ancien répertoire')
    expect(fs.readFileSync(path.join(logsDir, 'audit.log'), 'utf8')).toContain('retour à l’ancien répertoire')
  })
})

describe('Domaines', () => {
  it('valide, crée, liste et supprime un domaine', () => {
    const vpsId = makeVps('VPS Domaines', '203.0.113.30')
    expect(() => domains.createDomain({ name: 'pas un domaine', vpsId, type: 'main' })).toThrow(/Domaine/)
    expect(() => domains.createDomain({ name: 'app.example.com', vpsId, type: 'autre' as never })).toThrow(/Type de domaine/)
    expect(() => domains.createDomain({ name: 'app.example.com', vpsId: 'vps-inconnu', type: 'main' })).toThrow(/introuvable/i)
    const created = domains.createDomain({ name: ' App.Example.com ', vpsId, type: 'main' })
    expect(created.name).toBe('app.example.com')
    expect(created.vpsName).toBe('VPS Domaines')
    expect(created.vpsHost).toBe('203.0.113.30')
    expect(() => domains.createDomain({ name: 'app.example.com', vpsId, type: 'sub' })).toThrow(/déjà enregistré/)
    expect(domains.listDomains().some((d) => d.id === created.id)).toBe(true)
    domains.removeDomain(created.id)
    expect(domains.listDomains().some((d) => d.id === created.id)).toBe(false)
    expect(() => domains.removeDomain(created.id)).toThrow(/introuvable/)
  })
})

describe('Sauvegardes — validation', () => {
  it('refuse un VPS inconnu, un nom invalide, une sélection vide ou inconnue', async () => {
    const vpsId = makeVps('VPS Backup', '203.0.113.31')
    await expect(backups.createBackup({ vpsId: 'vps-inconnu', label: 'Sauvegarde test', includes: ['etc'] })).rejects.toThrow(/introuvable/i)
    await expect(backups.createBackup({ vpsId, label: 'x', includes: ['etc'] })).rejects.toThrow(/Nom/)
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: [] })).rejects.toThrow(/au moins un élément/)
    await expect(backups.createBackup({ vpsId, label: 'Sauvegarde test', includes: ['etc', 'inconnu'] })).rejects.toThrow(/inconnu/)
    await expect(backups.downloadBackup('bk-inconnu')).rejects.toThrow(/introuvable/)
    await expect(backups.verifyBackup('bk-inconnu')).rejects.toThrow(/introuvable/)
    expect(backups.listBackups()).toEqual([])
    // Aucune commande distante n’a été lancée par ces validations.
    expect(vi.mocked(execVps)).not.toHaveBeenCalled()
  })
})

describe('Services — état, actions et désinstallation', () => {
  it('liste un service Docker installé avec son état réel (SSH simulé)', async () => {
    const vpsId = makeVps('VPS Services', '203.0.113.32')
    insertInstallation('svc-grafana', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', supportsUpdate: false, uninstallable: true },
      result: { url: 'http://203.0.113.32:3000', adminUrl: 'http://203.0.113.32:3000/login', version: 'latest' }
    })
    insertInstallation('svc-redis', {
      installerId: 'redis',
      softwareId: 'redis',
      softwareName: 'Redis',
      version: 'distro',
      vpsId,
      meta: { units: ['redis-server'], supportsUpdate: false, uninstallable: false }
    })
    // Une installation simulée n’est jamais un service.
    insertInstallation('svc-simule', { installerId: 'grafana', softwareId: 'grafana', softwareName: 'Grafana', version: 'latest', vpsId, simulation: 1 })
    // Une installation échouée non plus.
    insertInstallation('svc-echec', { installerId: 'grafana', softwareId: 'grafana', softwareName: 'Grafana', version: 'latest', vpsId, status: 'failed' })

    const list = await services.listServices()
    expect(list.map((s) => s.installationId).sort()).toEqual(['svc-grafana', 'svc-redis'])
    const grafana = list.find((s) => s.installationId === 'svc-grafana')!
    expect(grafana.status).toBe('running')
    expect(grafana.type).toBe('docker')
    expect(grafana.uninstallable).toBe(true)
    expect(grafana.installedVersion).toBe('latest')
    const redis = list.find((s) => s.installationId === 'svc-redis')!
    expect(redis.status).toBe('running')
    expect(redis.type).toBe('systemd')
    expect(redis.uninstallable).toBe(false)

    await expect(services.getServiceStatus('svc-echec')).rejects.toThrow(/pas installé/)
    const status = await services.getServiceStatus('svc-grafana')
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBe('latest')
  })

  it('redémarre un service, signale les échecs et valide les actions', async () => {
    const vpsId = makeVps('VPS Actions', '203.0.113.33')
    insertInstallation('svc-action', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', supportsUpdate: false, uninstallable: true },
      result: { url: 'http://203.0.113.33:3000', version: 'latest' }
    })
    await expect(services.serviceAction('svc-action', 'invalide' as never)).rejects.toThrow(/Action invalide/)
    await expect(services.serviceAction('svc-inconnu', 'restart')).rejects.toThrow(/introuvable/)
    const restarted = await services.serviceAction('svc-action', 'restart')
    expect(restarted.status).toBe('running')
    expect(vi.mocked(execVps).mock.calls.some((c) => String(c[1]).includes('docker compose') && String(c[1]).trim().endsWith(' restart'))).toBe(true)

    vi.mocked(execVps).mockImplementation(async (_vpsId: string, command: string) => {
      if (command.includes('ps --format')) return { code: 0, stdout: 'nx-grafana running\n', stderr: '' }
      return { code: 1, stdout: '', stderr: 'daemon error' }
    })
    await expect(services.serviceAction('svc-action', 'stop')).rejects.toThrow(/échouée/)
  })

  it('refuse la désinstallation non prise en charge, puis désinstalle une pile Docker et la retire', async () => {
    const vpsId = makeVps('VPS Uninstall', '203.0.113.34')
    insertInstallation('svc-sys', {
      installerId: 'redis',
      softwareId: 'redis',
      softwareName: 'Redis',
      version: 'distro',
      vpsId,
      meta: { units: ['redis-server'], supportsUpdate: false, uninstallable: false }
    })
    await expect(services.uninstallService('svc-sys')).rejects.toThrow(/À venir/)

    insertInstallation('svc-g-2', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', supportsUpdate: false, uninstallable: true },
      result: { url: 'http://203.0.113.34:3000', version: 'latest' }
    })
    await services.uninstallService('svc-g-2')
    const meta = JSON.parse(get<{ meta_json: string }>('SELECT meta_json FROM installations WHERE id = ?', ['svc-g-2'])!.meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    // Le script de désinstallation a réellement été envoyé et exécuté avec sudo/root.
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const scriptUpload = uploads.find((u) => u.p.endsWith('.sh'))
    expect(scriptUpload).toBeDefined()
    expect(scriptUpload!.body).toContain('/opt/grafana')
    expect(scriptUpload!.body).toContain('docker compose')
    expect(scriptUpload!.body).toContain('down -v')
    const bashCall = vi.mocked(execRaw).mock.calls.find((c) => String(c[1]).startsWith('bash '))
    expect(bashCall).toBeDefined()
    expect(String(bashCall![1])).toContain(scriptUpload!.p)
    expect((await services.listServices()).some((s) => s.installationId === 'svc-g-2')).toBe(false)
    await expect(services.uninstallService('svc-g-2')).rejects.toThrow(/déjà désinstallé/)
  })

  it('refuse toute désinstallation sur une installation échouée ou simulée', async () => {
    const vpsId = makeVps('VPS Guard', '203.0.113.36')
    const meta = { units: ['docker'], composeDir: '/opt/grafana', supportsUpdate: false, uninstallable: true }
    insertInstallation('svc-guard-failed', { installerId: 'grafana', softwareId: 'grafana', softwareName: 'Grafana', version: 'latest', vpsId, status: 'failed', meta })
    insertInstallation('svc-guard-sim', { installerId: 'grafana', softwareId: 'grafana', softwareName: 'Grafana', version: 'latest', vpsId, simulation: 1, meta })
    await expect(services.uninstallService('svc-guard-failed')).rejects.toThrow(/pas installé/)
    await expect(services.uninstallService('svc-guard-sim')).rejects.toThrow(/pas installé/)
    expect(vi.mocked(uploadBuffer)).not.toHaveBeenCalled()
    expect(vi.mocked(execRaw)).not.toHaveBeenCalled()
  })

  it('vérifie les mises à jour : versions non numériques signalées sans fausse mise à jour', async () => {
    const vpsId = makeVps('VPS Updates', '203.0.113.35')
    insertInstallation('svc-upd', {
      installerId: 'redis',
      softwareId: 'redis',
      softwareName: 'Redis',
      version: 'distro',
      vpsId,
      meta: { units: ['redis-server'], supportsUpdate: false, uninstallable: false }
    })
    const list = await services.checkServiceUpdates()
    const row = list.find((s) => s.installationId === 'svc-upd')!
    expect(row.status).toBe('running')
    expect(row.installedVersion).toBe('distro')
    expect(row.latestVersion).toBe('distro')
    expect(row.updateAvailable).toBe(false)
    expect(row.updateError).toBeUndefined()
  })

  it('détecte une version numérique plus récente et signale une erreur de récupération des versions', async () => {
    const vpsId = makeVps('VPS Versions', '203.0.113.37')
    insertInstallation('svc-num', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: '1.0.0',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', supportsUpdate: true, uninstallable: true },
      result: { url: 'http://203.0.113.37:3000', version: '1.0.0' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'grafana'
        ? { ...registryState.real('grafana'), getAvailableVersions: async () => [{ value: '2.1.0', label: '2.1.0', detail: 'test' }] }
        : registryState.real(id)
    )
    const newer = (await services.checkServiceUpdates()).find((s) => s.installationId === 'svc-num')!
    expect(newer.installedVersion).toBe('1.0.0')
    expect(newer.latestVersion).toBe('2.1.0')
    expect(newer.updateAvailable).toBe(true)
    expect(newer.updateError).toBeUndefined()

    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'grafana'
        ? {
            ...registryState.real('grafana'),
            getAvailableVersions: async () => {
              throw new Error('GitHub indisponible (HTTP 503).')
            }
          }
        : registryState.real(id)
    )
    const failed = (await services.checkServiceUpdates()).find((s) => s.installationId === 'svc-num')!
    expect(failed.updateError).toContain('503')
    expect(failed.updateAvailable).toBeFalsy()
  })
})

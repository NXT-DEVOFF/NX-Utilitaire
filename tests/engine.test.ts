import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// Electron APIs are replaced so the real engine, database and validators can run under Node.
vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { initDatabase, closeDatabase, run, get } from '../src/main/database/db'
import { initSettings } from '../src/main/services/settings'
import { initAudit } from '../src/main/security/audit'
import * as engine from '../src/main/deployment/engine'
import { getInstaller } from '../src/main/deployment/registry'
import * as vpsService from '../src/main/ssh/vpsService'
import { SOFTWARE_BY_ID } from '../src/shared/catalog'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-engine-test-'))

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
    backupsDir: path.join(tmp, 'backups'),
    logsDir: path.join(tmp, 'logs'),
    sshTimeoutSec: 5,
    defaultSsl: true
  })
  initAudit(path.join(tmp, 'logs'))
})

afterAll(() => {
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

function makeVps(name: string, host: string): string {
  const v = vpsService.createVps({ name, host, port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' })
  return v.id
}

function insertInstallation(id: string, status: string, vpsId: string, simulation = 0): void {
  run(
    `INSERT INTO installations (id, vps_id, vps_name, software_id, software_name, installer_id, version, status, current_step, total_steps, step_title,
      public_params_json, params_enc, meta_json, result_json, error, simulation, created_at, started_at, finished_at)
     VALUES (?, ?, 'VPS Test', 'redis', 'Redis', 'redis', 'distro', ?, 0, 1, '', '{}', '', '{}', '{}', '', ?, ?, NULL, NULL)`,
    [id, vpsId, status, simulation, new Date().toISOString()]
  )
}

async function waitForStatus(id: string, statuses: string[], timeoutMs: number): Promise<ReturnType<typeof engine.getInstallation>> {
  const start = Date.now()
  for (;;) {
    const inst = engine.getInstallation(id)
    if (statuses.includes(inst.status)) return inst
    if (Date.now() - start > timeoutMs) throw new Error(`Délai dépassé : statut actuel « ${inst.status} »`)
    await new Promise((r) => setTimeout(r, 80))
  }
}

describe('Moteur de déploiement', () => {
  it('normalizeParams : applique les valeurs par défaut, normalise les cases à cocher et ignore les clés inconnues', () => {
    const installer = getInstaller('pterodactyl')
    const norm = engine.normalizeParams(installer, { ssl: 'on', domain: '  panel.example.com  ', inconnu: 'x' })
    expect(norm.ssl).toBe('true')
    expect(norm.domain).toBe('panel.example.com')
    expect('inconnu' in norm).toBe(false)
    expect(norm.db_password).toBe('')
    const defaults = engine.normalizeParams(installer, {})
    expect(defaults.ssl).toBe('true')
    expect(engine.normalizeParams(installer, { ssl: '0' }).ssl).toBe('false')
  })

  it('refuse un logiciel inconnu, un logiciel « À venir », une version non officielle et des identifiants partiels', async () => {
    const vpsId = makeVps('VPS Validation', '203.0.113.20')
    await expect(engine.startDeployments({ softwareId: 'inconnu', vpsIds: [vpsId], version: 'x', params: {} })).rejects.toThrow(/Logiciel inconnu/)
    // Tous les services du catalogue sont désormais disponibles : on force temporairement le statut « À venir » pour tester le refus.
    const gitlab = SOFTWARE_BY_ID['gitlab']
    const previousStatus = gitlab.status
    gitlab.status = 'coming_soon'
    try {
      await expect(engine.startDeployments({ softwareId: 'gitlab', vpsIds: [vpsId], version: 'latest', params: {} })).rejects.toThrow(/À venir/)
    } finally {
      gitlab.status = previousStatus
    }
    await expect(engine.startDeployments({ softwareId: 'redis', vpsIds: [vpsId], version: '99.0.0', params: {} })).rejects.toThrow(/version officielle/)
    await expect(engine.startDeployments({ softwareId: 'redis', vpsIds: [], version: 'distro', params: {} })).rejects.toThrow(/au moins un VPS/)
    await expect(
      engine.startDeployments({ softwareId: 'mysql', vpsIds: [vpsId], version: 'distro', params: { db_name: 'app_db', db_user: 'app_user', db_password: '' } })
    ).rejects.toThrow(/trois vides/)
  })

  it('simulation complète : file d’attente, plan, journal, résultat et chiffrement des paramètres', async () => {
    const vpsId = makeVps('VPS Simulation', '203.0.113.21')
    const created = await engine.startDeployments({
      softwareId: 'redis',
      vpsIds: [vpsId],
      version: 'distro',
      params: { redis_password: 'RedisPass_2026' },
      simulate: true
    })
    expect(created).toHaveLength(1)
    expect(created[0].simulation).toBe(true)
    // Le mot de passe n’est jamais exposé dans les paramètres publics.
    expect(JSON.stringify(created[0].params)).not.toContain('RedisPass_2026')

    const final = await waitForStatus(created[0].id, ['simulated', 'failed'], 10000)
    expect(final.status).toBe('simulated')
    expect(final.currentStep).toBe(final.totalSteps)
    expect(final.totalSteps).toBeGreaterThan(0)
    expect(final.error).toBe('')
    expect(final.result.notes?.some((n) => n.includes('Simulation uniquement'))).toBe(true)
    const logs = engine.getInstallationLogs(final.id)
    expect(logs.some((l) => l.message.includes('[SIMULATION]'))).toBe(true)
    expect(logs.some((l) => l.message.includes('RedisPass_2026'))).toBe(false)
    expect(logs.some((l) => l.level === 'success')).toBe(true)
  })

  it('récupération au démarrage : les installations « running » et « queued » deviennent « interrupted »', () => {
    const vpsId = makeVps('VPS Recovery', '203.0.113.22')
    insertInstallation('inst-run-1', 'running', vpsId)
    insertInstallation('inst-queue-1', 'queued', vpsId)
    insertInstallation('inst-ok-1', 'success', vpsId)
    run("UPDATE vps SET status = 'installing' WHERE id = ?", [vpsId])

    expect(engine.recoverInterruptedInstallations()).toBe(2)
    const running = engine.getInstallation('inst-run-1')
    expect(running.status).toBe('interrupted')
    expect(running.error).toContain('Application fermée')
    expect(running.finishedAt).toBeTruthy()
    expect(engine.getInstallation('inst-queue-1').status).toBe('interrupted')
    expect(engine.getInstallation('inst-ok-1').status).toBe('success')
    expect(vpsService.getVps(vpsId).status).toBe('unknown')
    expect(engine.getInstallationLogs('inst-run-1').some((l) => l.level === 'warn')).toBe(true)
    // Une deuxième exécution ne change plus rien.
    expect(engine.recoverInterruptedInstallations()).toBe(0)
  })

  it('annulation, suppression et reprise : règles d’état respectées', async () => {
    const vpsId = makeVps('VPS Cycle', '203.0.113.23')
    insertInstallation('inst-q-2', 'queued', vpsId)
    await engine.cancelInstallation('inst-q-2')
    expect(engine.getInstallation('inst-q-2').status).toBe('cancelled')
    expect(engine.getInstallation('inst-q-2').error).toContain('Annulée avant le démarrage')

    insertInstallation('inst-run-2', 'running', vpsId)
    await expect(engine.deleteInstallation('inst-run-2')).rejects.toThrow(/Impossible de supprimer/)
    await expect(engine.deleteInstallation('inst-q-2')).resolves.toBeUndefined()
    expect(() => engine.getInstallation('inst-q-2')).toThrow(/introuvable/)
    expect(get<{ c: number }>('SELECT COUNT(*) AS c FROM installation_logs WHERE installation_id = ?', ['inst-q-2'])?.c).toBe(0)

    insertInstallation('inst-ok-2', 'success', vpsId)
    await expect(engine.resumeInstallation('inst-ok-2')).rejects.toThrow(/Seule une installation/)
    await expect(engine.resumeInstallation('inst-inconnue')).rejects.toThrow(/introuvable/)
    await expect(engine.cancelInstallation('inst-inconnue')).rejects.toThrow(/introuvable/)
  })

  it('reprise réelle : une installation interrompue (simulation) repart et se termine', async () => {
    const vpsId = makeVps('VPS Reprise', '203.0.113.24')
    const enc = Buffer.from(`enc:${JSON.stringify({ redis_password: 'RedisPass_2026' })}`, 'utf8').toString('base64')
    const now = new Date().toISOString()
    run(
      `INSERT INTO installations (id, vps_id, vps_name, software_id, software_name, installer_id, version, status, current_step, total_steps, step_title,
        public_params_json, params_enc, meta_json, result_json, error, simulation, created_at, started_at, finished_at)
       VALUES ('inst-resume-1', ?, 'VPS Reprise', 'redis', 'Redis', 'redis', 'distro', 'interrupted', 0, 1, '', '{}', ?, '{}', '{}', 'Connexion interrompue', 1, ?, ?, ?)`,
      [vpsId, enc, now, now, now]
    )
    await engine.resumeInstallation('inst-resume-1')
    const final = await waitForStatus('inst-resume-1', ['simulated', 'failed'], 10000)
    expect(final.status).toBe('simulated')
    expect(final.error).toBe('')
    expect(final.result.notes?.some((n) => n.includes('Simulation uniquement'))).toBe(true)
    const logs = engine
      .getInstallationLogs('inst-resume-1')
      .map((l) => l.message)
      .join('\n')
    expect(logs).toContain('Reprise de l’installation demandée')
    expect(logs).toContain('[SIMULATION]')
    expect(logs).not.toContain('RedisPass_2026')
  })
})

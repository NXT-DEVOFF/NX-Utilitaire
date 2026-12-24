import http from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron is replaced: desktop notifications are captured, no window is opened.
const { shownDesktop } = vi.hoisted(() => ({ shownDesktop: [] as { title: string; body: string }[] }))

vi.mock('electron', () => {
  class MockNotification {
    static isSupported(): boolean {
      return true
    }
    private readonly options: { title: string; body: string }
    constructor(options: { title: string; body: string }) {
      this.options = options
    }
    show(): void {
      shownDesktop.push(this.options)
    }
  }
  return {
    Notification: MockNotification,
    BrowserWindow: { getAllWindows: () => [] },
    dialog: { showSaveDialog: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
      decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
    }
  }
})

import { initDatabase, closeDatabase, run, all } from '../src/main/database/db'
import { initSettings, updateSettings, getSettings } from '../src/main/services/settings'
import { initAudit } from '../src/main/security/audit'
import {
  runMonitoringCheck,
  runMonitoringNow,
  runDueMonitoringCheck,
  getMonitoringStatus,
  markNotificationsRead,
  probeHttpUrl,
  probeSite,
  type MonitoringDeps,
  type ServiceMonitorSnapshot
} from '../src/main/monitoring/monitorService'
import { createNotification, listNotifications } from '../src/main/monitoring/notificationService'
import type { CertInfo } from '../src/shared/types'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-monitoring-'))
const logsDir = path.join(tmp, 'logs')
const backupsDir = path.join(tmp, 'backups')
const vpsId = 'vps-monitoring'
const T0 = new Date('2026-12-24T10:00:00.000Z')

function later(ms: number): Date {
  return new Date(T0.getTime() + ms)
}

function makeCert(domain: string, days: number, now: Date = T0): CertInfo {
  const validTo = new Date(now.getTime() + days * 86400_000).toISOString()
  const validFrom = new Date(now.getTime() - 30 * 86400_000).toISOString()
  return {
    name: domain,
    reachable: true,
    valid: days > 0,
    issuer: 'Test CA',
    subject: domain,
    validFrom,
    validTo,
    daysLeft: days,
    message: days > 0 ? 'Certificat valide.' : 'Certificat expiré.'
  }
}

function baseDeps(over: Partial<MonitoringDeps> = {}): Partial<MonitoringDeps> {
  return {
    listServiceStatuses: async () => [],
    probeSite: async (domain) => ({
      ok: true,
      url: `https://${domain}/`,
      statusCode: 200,
      detail: 'HTTP 200 via HTTPS'
    }),
    checkCertificate: async (domain) => makeCert(domain, 60),
    ...over
  }
}

function serviceSnapshot(over: Partial<ServiceMonitorSnapshot> = {}): ServiceMonitorSnapshot {
  return {
    installationId: 'inst-1',
    softwareName: 'Vaultwarden',
    vpsId,
    vpsName: 'VPS Production',
    status: 'running',
    detail: 'systemd actif',
    ...over
  }
}

function insertDomain(id: string, name: string): void {
  run('INSERT INTO domains (id, name, vps_id, type, created_at) VALUES (?, ?, ?, ?, ?)', [
    id,
    name,
    vpsId,
    'custom',
    T0.toISOString()
  ])
}

function insertInstallation(id: string, over: { status?: string; simulation?: number; publicParams?: string; meta?: string; result?: string } = {}): void {
  run(
    `INSERT INTO installations (id, vps_id, vps_name, software_id, software_name, installer_id, version, status,
       public_params_json, meta_json, result_json, simulation, created_at)
     VALUES (?, ?, 'VPS Production', 'vaultwarden', 'Vaultwarden', 'vaultwarden', '1.0.0', ?, ?, ?, ?, ?, ?)`,
    [
      id,
      vpsId,
      over.status ?? 'success',
      over.publicParams ?? '{}',
      over.meta ?? '{}',
      over.result ?? '{}',
      over.simulation ?? 0,
      T0.toISOString()
    ]
  )
}

function insertFailedSchedule(id: string, label: string, lastRunAt: string, enabled = 1): void {
  run(
    `INSERT INTO backup_schedules (id, vps_id, vps_name, label, includes_json, frequency, time_of_day, interval_hours,
       enabled, next_run_at, last_run_at, last_status, last_error, created_at, updated_at)
     VALUES (?, ?, 'VPS Production', ?, '["etc"]', 'daily', '02:30', 0, ?, ?, ?, 'failed', 'Sauvegarde échouée : Disque plein', ?, ?)`,
    [id, vpsId, label, enabled, later(3600_000).toISOString(), lastRunAt, T0.toISOString(), T0.toISOString()]
  )
}

function insertFailedBackup(id: string, label: string, note: string, failedAt = '2026-12-24T02:35:00.000Z'): void {
  run(
    `INSERT INTO backups (id, vps_id, vps_name, label, remote_path, local_path, size_bytes, sha256, includes_json, status, note, failed_at, created_at)
     VALUES (?, ?, 'VPS Production', ?, '/var/backups/nx-utilitaire/test.tar.gz', '', 0, ?, '["etc"]', 'failed', ?, ?, ?)`,
    [id, vpsId, label, 'a'.repeat(64), note, failedAt, T0.toISOString()]
  )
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
  run(
    `INSERT INTO vps (id, name, host, port, username, auth_type, created_at, updated_at)
     VALUES (?, 'VPS Production', '203.0.113.80', 22, 'root', 'password', ?, ?)`,
    [vpsId, T0.toISOString(), T0.toISOString()]
  )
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
  shownDesktop.length = 0
  for (const table of ['backups', 'backup_schedules', 'domains', 'installations', 'monitoring_state', 'monitoring_meta', 'notifications', 'activities', 'audit_log']) {
    run(`DELETE FROM ${table}`)
  }
  updateSettings({ notifications: true, monitoringEnabled: true, monitoringIntervalMin: 5, certExpiryDays: 14 })
})

describe('Surveillance — services', () => {
  it('détecte un service arrêté, notifie une seule fois puis signale le rétablissement', async () => {
    const deps = baseDeps({ listServiceStatuses: async () => [serviceSnapshot({ status: 'stopped', detail: 'systemd inactif' })] })
    const first = await runMonitoringCheck({ now: T0, deps })
    expect(first.targets).toHaveLength(1)
    const target = first.targets[0]
    expect(target.key).toBe('service:inst-1')
    expect(target.kind).toBe('service')
    expect(target.name).toBe('Vaultwarden')
    expect(target.vpsName).toBe('VPS Production')
    expect(target.status).toBe('alert')
    expect(target.code).toBe('stopped')
    expect(target.level).toBe('error')
    expect(target.message).toBe('Le service Vaultwarden est arrêté sur « VPS Production ».')
    expect(target.since).toBe(T0.toISOString())
    expect(target.detail).toBe('systemd inactif')

    expect(first.notifications).toHaveLength(1)
    const alert = first.notifications[0]
    expect(alert.kind).toBe('service')
    expect(alert.level).toBe('error')
    expect(alert.title).toBe('Service arrêté')
    expect(alert.message).toBe('Le service Vaultwarden est arrêté sur « VPS Production ».')
    expect(alert.targetKey).toBe('service:inst-1')
    expect(alert.vpsId).toBe(vpsId)
    expect(alert.readAt).toBe('')
    expect(first.unreadCount).toBe(1)
    expect(shownDesktop).toHaveLength(1)
    expect(shownDesktop[0]).toEqual({ title: 'Service arrêté', body: 'Le service Vaultwarden est arrêté sur « VPS Production ».' })
    expect(all("SELECT * FROM audit_log WHERE action = 'monitoring.notify'")).toHaveLength(1)
    expect(all("SELECT * FROM activities WHERE type = 'monitoring' AND level = 'error'")).toHaveLength(1)

    // Same alert on the next check: no new notification, no new desktop popup, state kept.
    const second = await runMonitoringCheck({ now: later(60_000), deps })
    expect(second.notifications).toHaveLength(1)
    expect(shownDesktop).toHaveLength(1)
    expect(second.targets[0].since).toBe(T0.toISOString())
    expect(second.targets[0].updatedAt).toBe(later(60_000).toISOString())

    // Recovery: alert stays in history, activity logs the recovery, no new notification.
    const upDeps = baseDeps({ listServiceStatuses: async () => [serviceSnapshot({ status: 'running' })] })
    const third = await runMonitoringCheck({ now: later(120_000), deps: upDeps })
    expect(third.targets[0].status).toBe('ok')
    expect(third.targets[0].code).toBe('running')
    expect(third.targets[0].since).toBe(later(120_000).toISOString())
    expect(third.notifications).toHaveLength(1)
    expect(shownDesktop).toHaveLength(1)
    const recoveries = all<{ message: string }>("SELECT message FROM activities WHERE type = 'monitoring' AND level = 'success'")
    expect(recoveries).toHaveLength(1)
    expect(recoveries[0].message).toContain('Service rétabli : Vaultwarden')
    expect(recoveries[0].message).toContain('VPS Production')

    // New outage after recovery: this is a new alert and notifies again.
    const fourth = await runMonitoringCheck({ now: later(180_000), deps })
    expect(fourth.notifications).toHaveLength(2)
    expect(shownDesktop).toHaveLength(2)
    expect(fourth.unreadCount).toBe(2)
  })

  it('distingue un service partiellement arrêté (avertissement) et un état inconnu (sans alerte)', async () => {
    const deps = baseDeps({
      listServiceStatuses: async () => [
        serviceSnapshot({ installationId: 'inst-partial', softwareName: 'Pterodactyl', status: 'partial' }),
        serviceSnapshot({ installationId: 'inst-unknown', softwareName: 'Ghost', status: 'unknown' })
      ]
    })
    const status = await runMonitoringCheck({ now: T0, deps })
    expect(status.targets).toHaveLength(2)
    const partial = status.targets.find((t) => t.key === 'service:inst-partial')!
    expect(partial.status).toBe('alert')
    expect(partial.code).toBe('partial')
    expect(partial.level).toBe('warn')
    expect(partial.message).toBe('Le service Pterodactyl est partiellement arrêté sur « VPS Production ».')
    const unknown = status.targets.find((t) => t.key === 'service:inst-unknown')!
    expect(unknown.status).toBe('unknown')
    expect(unknown.code).toBe('unknown')
    expect(status.notifications).toHaveLength(1)
    expect(status.notifications[0].title).toBe('Service partiellement arrêté')
    expect(status.notifications[0].level).toBe('warn')
    expect(shownDesktop).toHaveLength(1)
    expect(shownDesktop[0].title).toBe('Service partiellement arrêté')
  })

  it('conserve les états services précédents quand la collecte des services échoue', async () => {
    const stoppedDeps = baseDeps({ listServiceStatuses: async () => [serviceSnapshot({ status: 'stopped' })] })
    const first = await runMonitoringCheck({ now: T0, deps: stoppedDeps })
    expect(first.targets.find((t) => t.key === 'service:inst-1')?.status).toBe('alert')

    const failingDeps = baseDeps({
      listServiceStatuses: async () => {
        throw new Error('SSH indisponible')
      }
    })
    const second = await runMonitoringCheck({ now: later(60_000), deps: failingDeps })
    const kept = second.targets.find((t) => t.key === 'service:inst-1')
    expect(kept?.status).toBe('alert')
    expect(kept?.code).toBe('stopped')
    expect(kept?.message).toBe('Le service Vaultwarden est arrêté sur « VPS Production ».')
    expect(kept?.updatedAt).toBe(T0.toISOString())
    expect(second.notifications).toHaveLength(1)
    expect(shownDesktop).toHaveLength(1)
    expect(all("SELECT * FROM activities WHERE type = 'monitoring' AND level = 'success'")).toHaveLength(0)

    // When the service is reachable again and running, the alert resolves normally.
    const up = await runMonitoringCheck({ now: later(120_000), deps: baseDeps({ listServiceStatuses: async () => [serviceSnapshot({ status: 'running' })] }) })
    expect(up.targets.find((t) => t.key === 'service:inst-1')?.status).toBe('ok')
    expect(up.notifications).toHaveLength(1)
  })
})

describe('Surveillance — sites et certificats', () => {
  it('alerte sur un site indisponible et un certificat proche de l’expiration, puis se rétablit', async () => {
    insertDomain('dom-1', 'app.exemple.fr')
    const downDeps = baseDeps({
      probeSite: async (domain) => ({
        ok: false,
        url: `https://${domain}/`,
        statusCode: 0,
        detail: 'HTTPS : Délai dépassé ; HTTP : Délai dépassé'
      }),
      checkCertificate: async (domain) => makeCert(domain, 5)
    })
    const first = await runMonitoringCheck({ now: T0, deps: downDeps })
    expect(first.targets).toHaveLength(2)
    const site = first.targets.find((t) => t.key === 'site:app.exemple.fr')!
    expect(site.kind).toBe('site')
    expect(site.status).toBe('alert')
    expect(site.code).toBe('down')
    expect(site.level).toBe('error')
    expect(site.message).toContain('Le site app.exemple.fr ne répond pas')
    const cert = first.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(cert.kind).toBe('certificate')
    expect(cert.status).toBe('alert')
    expect(cert.code).toBe('expiring')
    expect(cert.level).toBe('warn')
    expect(cert.daysLeft).toBe(5)
    expect(cert.message).toContain('expire dans 5 jour(s)')
    expect(cert.message).toContain('14 jours')
    expect(cert.detail).toContain('Expire le 2026-12-29')

    expect(first.notifications).toHaveLength(2)
    const siteAlert = first.notifications.find((n) => n.kind === 'site')!
    expect(siteAlert.title).toBe('Site indisponible')
    expect(siteAlert.level).toBe('error')
    const certAlert = first.notifications.find((n) => n.kind === 'certificate')!
    expect(certAlert.title).toBe('Certificat proche de l’expiration')
    expect(certAlert.level).toBe('warn')
    expect(shownDesktop.map((n) => n.title).sort()).toEqual(['Certificat proche de l’expiration', 'Site indisponible'])

    // Recovery: site reachable and certificate valid beyond the threshold.
    const okDeps = baseDeps()
    const second = await runMonitoringCheck({ now: later(60_000), deps: okDeps })
    expect(second.targets.find((t) => t.key === 'site:app.exemple.fr')!.status).toBe('ok')
    expect(second.targets.find((t) => t.key === 'site:app.exemple.fr')!.code).toBe('up')
    const certOk = second.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(certOk.status).toBe('ok')
    expect(certOk.code).toBe('valid')
    expect(second.notifications).toHaveLength(2)
    const recoveries = all<{ message: string }>("SELECT message FROM activities WHERE type = 'monitoring' AND level = 'success'")
    expect(recoveries.some((a) => a.message.includes('Site rétabli : app.exemple.fr'))).toBe(true)
    expect(recoveries.some((a) => a.message.includes('Certificat rétabli : app.exemple.fr'))).toBe(true)
  })

  it('alerte sur un certificat expiré et respecte le seuil configuré', async () => {
    insertDomain('dom-1', 'app.exemple.fr')
    const expiredDeps = baseDeps({ checkCertificate: async (domain) => makeCert(domain, 0) })
    const expired = await runMonitoringCheck({ now: T0, deps: expiredDeps })
    const cert = expired.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(cert.status).toBe('alert')
    expect(cert.code).toBe('expired')
    expect(cert.level).toBe('error')
    expect(cert.daysLeft).toBe(0)
    expect(cert.message).toContain('est expiré depuis 0 jour(s)')
    const alert = expired.notifications.find((n) => n.kind === 'certificate')!
    expect(alert.title).toBe('Certificat expiré')
    expect(alert.level).toBe('error')

    // A certificate that is still valid for a few hours is “expiring”, never “expired”.
    const soonDeps = baseDeps({
      checkCertificate: async (domain) => ({
        ...makeCert(domain, 1),
        validTo: new Date(later(60_000).getTime() + 2 * 3600_000).toISOString(),
        daysLeft: 1
      })
    })
    const soon = await runMonitoringCheck({ now: later(60_000), deps: soonDeps })
    const soonCert = soon.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(soonCert.status).toBe('alert')
    expect(soonCert.code).toBe('expiring')
    expect(soonCert.level).toBe('warn')
    expect(soonCert.daysLeft).toBe(1)
    expect(soonCert.message).toContain('expire dans 1 jour(s)')
    expect(soon.notifications.some((n) => n.title === 'Certificat proche de l’expiration')).toBe(true)

    // With a 30-day threshold, a certificate valid for 20 days now raises a warning.
    updateSettings({ certExpiryDays: 30 })
    const thresholdDeps = baseDeps({ checkCertificate: async (domain) => makeCert(domain, 20, later(120_000)) })
    const warned = await runMonitoringCheck({ now: later(120_000), deps: thresholdDeps })
    const warnedCert = warned.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(warnedCert.status).toBe('alert')
    expect(warnedCert.code).toBe('expiring')
    expect(warnedCert.level).toBe('warn')
    expect(warnedCert.daysLeft).toBe(20)
    expect(warnedCert.message).toContain('seuil d’alerte : 30 jours')
    expect(warned.notifications.some((n) => n.title === 'Certificat proche de l’expiration')).toBe(true)
  })

  it('marque un certificat non vérifiable comme inconnu sans alerte', async () => {
    insertDomain('dom-1', 'app.exemple.fr')
    const unreachable = await runMonitoringCheck({
      now: T0,
      deps: baseDeps({
        checkCertificate: async (domain) => ({ ...makeCert(domain, 10), reachable: false, validTo: '', daysLeft: 0, message: 'Port 443 injoignable.' })
      })
    })
    const cert = unreachable.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(cert.status).toBe('unknown')
    expect(cert.code).toBe('unknown')
    expect(cert.message).toContain('Certificat TLS non vérifié pour app.exemple.fr')
    expect(unreachable.notifications).toHaveLength(0)
    expect(shownDesktop).toHaveLength(0)

    // A certificate check that throws is also "unknown", never a false alert.
    const thrown = await runMonitoringCheck({
      now: later(60_000),
      deps: baseDeps({
        checkCertificate: async () => {
          throw new Error('DNS introuvable')
        }
      })
    })
    expect(thrown.targets.find((t) => t.key === 'certificate:app.exemple.fr')!.status).toBe('unknown')
    expect(thrown.notifications).toHaveLength(0)

    // An unreadable expiration date is unknown too, not expired.
    const invalid = await runMonitoringCheck({
      now: later(120_000),
      deps: baseDeps({
        checkCertificate: async (domain) => ({ ...makeCert(domain, 10), validTo: 'date-invalide' })
      })
    })
    const invalidCert = invalid.targets.find((t) => t.key === 'certificate:app.exemple.fr')!
    expect(invalidCert.status).toBe('unknown')
    expect(invalidCert.message).toContain('date d’expiration illisible')
    expect(invalid.notifications).toHaveLength(0)
  })

  it('surveille les domaines enregistrés et ceux des services installés (hors simulations et désinstallés)', async () => {
    insertDomain('dom-1', 'app.exemple.fr')
    insertInstallation('inst-domain', { publicParams: '{"domain":"panel.exemple.fr"}' })
    insertInstallation('inst-url', { result: '{"url":"https://www.exemple.fr:8443/admin"}' })
    insertInstallation('inst-uninstalled', { publicParams: '{"domain":"ancien.exemple.fr"}', meta: '{"uninstalled":true}' })
    insertInstallation('inst-simulated', { publicParams: '{"domain":"simu.exemple.fr"}', simulation: 1 })
    insertInstallation('inst-failed', { status: 'failed', publicParams: '{"domain":"echec.exemple.fr"}' })

    const probed: string[] = []
    const checked: string[] = []
    const deps = baseDeps({
      probeSite: async (domain) => {
        probed.push(domain)
        return { ok: true, url: `https://${domain}/`, statusCode: 200, detail: 'HTTP 200 via HTTPS' }
      },
      checkCertificate: async (domain) => {
        checked.push(domain)
        return makeCert(domain, 90)
      }
    })
    const status = await runMonitoringCheck({ now: T0, deps })
    expect(probed.sort()).toEqual(['app.exemple.fr', 'panel.exemple.fr', 'www.exemple.fr'])
    expect(checked.sort()).toEqual(['app.exemple.fr', 'panel.exemple.fr', 'www.exemple.fr'])
    expect(status.targets.filter((t) => t.kind === 'site').map((t) => t.name).sort()).toEqual([
      'app.exemple.fr',
      'panel.exemple.fr',
      'www.exemple.fr'
    ])
    expect(status.targets.some((t) => t.key === 'site:ancien.exemple.fr')).toBe(false)
    expect(status.targets.some((t) => t.key === 'site:simu.exemple.fr')).toBe(false)
    expect(status.targets.some((t) => t.key === 'site:echec.exemple.fr')).toBe(false)
    expect(status.targets.filter((t) => t.status === 'alert')).toHaveLength(0)
  })
})

describe('Surveillance — sauvegardes', () => {
  it('détecte une planification en échec et une sauvegarde en échec, sans doublon, puis se rétablit', async () => {
    const stamp = '2026-12-24T02:30:00.000Z'
    insertFailedSchedule('sched-fail', 'Sauvegarde quotidienne', stamp)
    insertFailedSchedule('sched-disabled', 'Sauvegarde désactivée', stamp, 0)
    insertFailedBackup('bk-fail', 'Sauvegarde manuelle', 'Empreinte différente.')
    const deps = baseDeps()
    const first = await runMonitoringCheck({ now: T0, deps })
    const backups = first.targets.filter((t) => t.kind === 'backup')
    expect(backups).toHaveLength(2)
    const schedule = backups.find((t) => t.key === 'backup:sched-fail')!
    expect(schedule.status).toBe('alert')
    expect(schedule.level).toBe('error')
    expect(schedule.name).toBe('Sauvegarde quotidienne')
    expect(schedule.message).toContain('La sauvegarde planifiée « Sauvegarde quotidienne » a échoué sur « VPS Production »')
    expect(schedule.message).toContain('Disque plein')
    const record = backups.find((t) => t.key === 'backup-record:bk-fail')!
    expect(record.status).toBe('alert')
    expect(record.level).toBe('error')
    expect(record.message).toContain('La sauvegarde « Sauvegarde manuelle » est en échec sur « VPS Production »')
    expect(record.message).toContain('Empreinte différente.')
    expect(first.targets.some((t) => t.key === 'backup:sched-disabled')).toBe(false)

    expect(first.notifications).toHaveLength(2)
    expect(first.notifications.every((n) => n.kind === 'backup' && n.title === 'Sauvegarde en échec' && n.level === 'error')).toBe(true)
    const rows = all<{ target_key: string; dedup_key: string }>('SELECT target_key, dedup_key FROM notifications')
    expect(rows.find((r) => r.target_key === 'backup:sched-fail')?.dedup_key).toBe(`backup-schedule:sched-fail:${stamp}`)
    expect(rows.find((r) => r.target_key === 'backup-record:bk-fail')?.dedup_key).toBe('backup-record:bk-fail:2026-12-24T02:35:00.000Z')
    expect(shownDesktop).toHaveLength(2)

    // Second pass: same failures, no repeated notification.
    const second = await runMonitoringCheck({ now: later(60_000), deps })
    expect(second.notifications).toHaveLength(2)
    expect(shownDesktop).toHaveLength(2)

    // Schedule fixed and record verified: alerts resolve, recovery activity is logged.
    run("UPDATE backup_schedules SET last_status = 'success', last_error = '' WHERE id = 'sched-fail'")
    run("UPDATE backups SET status = 'verified', note = 'Intégrité vérifiée.' WHERE id = 'bk-fail'")
    const third = await runMonitoringCheck({ now: later(120_000), deps })
    const resolved = third.targets.filter((t) => t.kind === 'backup')
    expect(resolved).toHaveLength(1)
    expect(resolved[0].key).toBe('backup:sched-fail')
    expect(resolved[0].status).toBe('ok')
    expect(resolved[0].code).toBe('success')
    expect(resolved[0].message).toContain('a réussi sur « VPS Production »')
    expect(third.notifications).toHaveLength(2)
    expect(all("SELECT * FROM activities WHERE type = 'monitoring' AND level = 'success' AND message LIKE '%Sauvegarde rétabli%'")).toHaveLength(1)

    // The same backup fails again later: the new failure gets a new notification.
    run("UPDATE backups SET status = 'failed', note = 'Empreinte différente.', failed_at = '2026-12-24T03:00:00.000Z' WHERE id = 'bk-fail'")
    const fourth = await runMonitoringCheck({ now: later(180_000), deps })
    expect(fourth.notifications).toHaveLength(3)
    expect(all("SELECT * FROM notifications WHERE target_key = 'backup-record:bk-fail' AND dedup_key = ?", ['backup-record:bk-fail:2026-12-24T03:00:00.000Z'])).toHaveLength(1)
  })

  it('ne notifie pas une planification d’échec déjà notifiée immédiatement (même clé de dédoublonnage)', async () => {
    const stamp = '2026-12-24T02:30:00.000Z'
    insertFailedSchedule('sched-fail', 'Sauvegarde quotidienne', stamp)
    // The backup scheduler already emitted this alert when the run failed.
    const immediate = createNotification({
      kind: 'backup',
      level: 'error',
      title: 'Sauvegarde en échec',
      message: 'La sauvegarde planifiée « Sauvegarde quotidienne » a échoué sur « VPS Production » : Disque plein',
      targetKey: 'backup:sched-fail',
      vpsId,
      vpsName: 'VPS Production',
      dedupKey: `backup-schedule:sched-fail:${stamp}`
    })
    expect(immediate).not.toBeNull()
    const status = await runMonitoringCheck({ now: T0, deps: baseDeps() })
    expect(status.targets.find((t) => t.key === 'backup:sched-fail')?.status).toBe('alert')
    expect(listNotifications()).toHaveLength(1)
    expect(shownDesktop).toHaveLength(1)
  })
})

describe('Notifications — lecture et préférences', () => {
  it('marque une notification puis toutes les notifications comme lues', () => {
    const a = createNotification({ kind: 'service', level: 'error', title: 'Alerte A', message: 'Message A', dedupKey: 'test-a' })!
    const b = createNotification({ kind: 'site', level: 'warn', title: 'Alerte B', message: 'Message B', dedupKey: 'test-b' })!
    expect(createNotification({ kind: 'site', level: 'warn', title: 'Alerte B', message: 'Message B', dedupKey: 'test-b' })).toBeNull()
    expect(getMonitoringStatus().unreadCount).toBe(2)
    expect(shownDesktop).toHaveLength(2)

    const afterOne = markNotificationsRead(a.id)
    expect(afterOne.unreadCount).toBe(1)
    expect(afterOne.notifications.find((n) => n.id === a.id)?.readAt).toBeTruthy()
    expect(afterOne.notifications.find((n) => n.id === b.id)?.readAt).toBe('')

    const afterAll = markNotificationsRead(null)
    expect(afterAll.unreadCount).toBe(0)
    expect(afterAll.notifications.every((n) => n.readAt !== '')).toBe(true)
    // Marking an unknown id changes nothing.
    expect(markNotificationsRead('inconnue').unreadCount).toBe(0)
  })

  it('conserve les alertes quand les notifications sont désactivées mais ne les affiche pas', () => {
    updateSettings({ notifications: false })
    const created = createNotification({ kind: 'service', level: 'error', title: 'Service arrêté', message: 'Test sans affichage', dedupKey: 'test-off' })
    expect(created).not.toBeNull()
    expect(listNotifications()).toHaveLength(1)
    expect(shownDesktop).toHaveLength(0)
    expect(getSettings().notifications).toBe(false)
  })
})

describe('Surveillance — réglages et planification', () => {
  it('valide l’intervalle, le seuil certificat et l’activation', () => {
    expect(() => updateSettings({ monitoringIntervalMin: 0 })).toThrow(/entre 1 et 1440/)
    expect(() => updateSettings({ monitoringIntervalMin: 1441 })).toThrow(/entre 1 et 1440/)
    expect(() => updateSettings({ monitoringIntervalMin: 2.5 })).toThrow(/entre 1 et 1440/)
    expect(() => updateSettings({ certExpiryDays: 0 })).toThrow(/entre 1 et 90/)
    expect(() => updateSettings({ certExpiryDays: 91 })).toThrow(/entre 1 et 90/)
    expect(() => updateSettings({ certExpiryDays: 1.5 })).toThrow(/entre 1 et 90/)

    const updated = updateSettings({ monitoringEnabled: false, monitoringIntervalMin: 15, certExpiryDays: 30 })
    expect(updated.monitoringEnabled).toBe(false)
    expect(updated.monitoringIntervalMin).toBe(15)
    expect(updated.certExpiryDays).toBe(30)
    // A rejected update leaves the previous values untouched.
    expect(() => updateSettings({ certExpiryDays: 120 })).toThrow()
    expect(getSettings().certExpiryDays).toBe(30)
    const status = getMonitoringStatus()
    expect(status.enabled).toBe(false)
    expect(status.intervalMinutes).toBe(15)
    expect(status.certExpiryDays).toBe(30)
  })

  it('n’exécute les contrôles automatiques qu’à l’intervalle prévu et selon l’activation', async () => {
    const T1 = new Date('2026-12-25T08:00:00.000Z')
    updateSettings({ monitoringEnabled: true, monitoringIntervalMin: 5 })
    const first = await runMonitoringCheck({ now: T1 })
    expect(first.lastRunAt).toBe(T1.toISOString())
    expect(first.nextRunAt).toBe(new Date(T1.getTime() + 5 * 60_000).toISOString())
    expect(first.enabled).toBe(true)

    // Before the interval elapses, nothing runs.
    expect(await runDueMonitoringCheck(new Date(T1.getTime() + 60_000))).toBe(false)
    expect(getMonitoringStatus().lastRunAt).toBe(T1.toISOString())

    // At the interval, the check runs and the next run moves forward.
    const due = new Date(T1.getTime() + 5 * 60_000)
    expect(await runDueMonitoringCheck(due)).toBe(true)
    const afterDue = getMonitoringStatus()
    expect(afterDue.lastRunAt).toBe(due.toISOString())
    expect(afterDue.nextRunAt).toBe(new Date(due.getTime() + 5 * 60_000).toISOString())
    expect(await runDueMonitoringCheck(new Date(due.getTime() + 60_000))).toBe(false)

    // Disabled: scheduled checks and regular runs are skipped; a manual forced run still works.
    updateSettings({ monitoringEnabled: false })
    const before = getMonitoringStatus().lastRunAt
    expect(await runDueMonitoringCheck(new Date(T1.getTime() + 12 * 3600_000))).toBe(false)
    const skipped = await runMonitoringCheck({ now: new Date(T1.getTime() + 13 * 3600_000) })
    expect(skipped.lastRunAt).toBe(before)
    expect(skipped.targets).toEqual([])
    const forced = await runMonitoringNow()
    expect(forced.lastRunAt).not.toBe(before)
    expect(forced.running).toBe(false)
    expect(forced.enabled).toBe(false)
  })
})

describe('Sonde HTTP des sites', () => {
  it('classe les statuts < 500 comme disponibles, ne suit pas les redirections et gère les erreurs', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/ok' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end('ok')
      } else if (req.url === '/redir') {
        res.writeHead(302, { Location: '/ok' })
        res.end()
      } else {
        res.writeHead(503, { 'Content-Type': 'text/plain' })
        res.end('indisponible')
      }
    })
    server.on('clientError', (_err, socket) => socket.destroy())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      const ok = await probeHttpUrl(`http://127.0.0.1:${port}/ok`, 2000)
      expect(ok).toEqual({ statusCode: 200, error: '' })
      const redirect = await probeHttpUrl(`http://127.0.0.1:${port}/redir`, 2000)
      expect(redirect).toEqual({ statusCode: 302, error: '' })
      const failure = await probeHttpUrl(`http://127.0.0.1:${port}/err`, 2000)
      expect(failure).toEqual({ statusCode: 503, error: '' })
      const invalid = await probeHttpUrl('pas une url', 500)
      expect(invalid.statusCode).toBe(0)
      expect(invalid.error).toMatch(/invalide/)

      // HTTPS fails on this plain HTTP port, so the site probe falls back to HTTP.
      const site = await probeSite(`127.0.0.1:${port}`, 2000)
      expect(site.ok).toBe(true)
      expect(site.statusCode).toBe(200)
      expect(site.url).toBe(`http://127.0.0.1:${port}/`)
      expect(site.detail).toBe('HTTP 200 via HTTP')

      // Closed port: both attempts fail, the site is reported down.
      const down = await probeSite('127.0.0.1:1', 500)
      expect(down.ok).toBe(false)
      expect(down.statusCode).toBe(0)
      expect(down.detail).toContain('HTTPS')
      expect(down.detail).toContain('HTTP')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

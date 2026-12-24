import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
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
import * as domainActions from '../src/main/domains/domainActions'
import * as backups from '../src/main/backups/backupService'
import * as services from '../src/main/services/serviceManager'
import { execVps, runVpsScript } from '../src/main/ssh/scriptRunner'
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
  vi.mocked(runVpsScript).mockReset()
  vi.mocked(runVpsScript).mockResolvedValue({ code: 0, stdout: '', stderr: '' })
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
  params?: Record<string, unknown>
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
      encrypt(JSON.stringify(opts.params ?? {})),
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
    expect(() => updateSettings({ language: 'de' as never })).toThrow(/Langue/)
    expect(() => updateSettings({ theme: 'blue' as never })).toThrow(/Thème/)
    const ui = updateSettings({ language: 'en', theme: 'light' })
    expect(ui.language).toBe('en')
    expect(ui.theme).toBe('light')
    const back = updateSettings({ language: 'fr', theme: 'dark' })
    expect(back.language).toBe('fr')
    expect(back.theme).toBe('dark')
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

function bashSyntaxCheck(script: string, label: string): void {
  const res = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' })
  expect(res.status, `${label} : ${res.stderr}`).toBe(0)
}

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

  it('génère et vérifie une configuration Nginx HTTP puis SSL (SSH simulé)', async () => {
    const vpsId = makeVps('VPS Proxy', '203.0.113.40')
    const d = domains.createDomain({ name: 'app.example.com', vpsId, type: 'sub' })
    await expect(domainActions.configureDomainProxy({ domainId: d.id, port: 0, ssl: false })).rejects.toThrow(/Port invalide/)
    await expect(domainActions.configureDomainProxy({ domainId: 'inconnu', port: 3000, ssl: false })).rejects.toThrow(/introuvable/)
    await expect(domainActions.configureDomainProxy({ domainId: d.id, port: 80, ssl: false })).rejects.toThrow(/80 et 443/)
    await expect(domainActions.configureDomainProxy({ domainId: d.id, port: 3000, ssl: true, email: 'pas-un-email' })).rejects.toThrow(/E-mail/)
    expect(vi.mocked(runVpsScript)).not.toHaveBeenCalled()

    const calls: { script: string; env: Record<string, string> | undefined }[] = []
    vi.mocked(runVpsScript).mockImplementation(async (_vpsId, script, opts) => {
      calls.push({ script, env: opts?.env })
      if (script.includes('CONF="/etc/nginx/sites-available/nx-app-example-com.conf"')) {
        return { code: 0, stdout: 'CONF=/etc/nginx/sites-available/nx-app-example-com.conf\nnotAfter=Jun  1 12:00:00 2027 GMT\n', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    const http = await domainActions.configureDomainProxy({ domainId: d.id, port: 3000, ssl: false })
    expect(http).toMatchObject({
      domain: 'app.example.com',
      upstreamPort: 3000,
      ssl: false,
      url: 'http://app.example.com',
      configFile: '/etc/nginx/sites-available/nx-app-example-com.conf'
    })
    expect(calls).toHaveLength(2)
    expect(calls[0].env).toEqual({ NX_DOMAIN: 'app.example.com' })
    expect(calls[0].script).toContain('proxy_pass http://127.0.0.1:3000;')
    expect(calls[0].script).toContain('nx-app-example-com.conf')
    bashSyntaxCheck(calls[0].script, 'nginxProxyStep (domaine)')
    expect(calls[1].script).toContain('nginx -t')
    bashSyntaxCheck(calls[1].script, 'vérification proxy')

    calls.length = 0
    const ssl = await domainActions.configureDomainProxy({ domainId: d.id, port: 3000, ssl: true, email: 'admin@example.com' })
    expect(ssl.ssl).toBe(true)
    expect(ssl.url).toBe('https://app.example.com')
    expect(ssl.certificateExpiresAt).toBe('2027-06-01T12:00:00.000Z')
    expect(calls).toHaveLength(3)
    expect(calls[0].env).toEqual({ NX_DOMAIN: 'app.example.com' })
    expect(calls[1].env).toEqual({ NX_DOMAIN: 'app.example.com', NX_SSL_EMAIL: 'admin@example.com' })
    expect(calls[1].script).toContain('certbot --nginx -d "$NX_DOMAIN"')
    bashSyntaxCheck(calls[1].script, 'certbotStep (domaine)')
    expect(calls[2].script).toContain('fullchain.pem')
    bashSyntaxCheck(calls[2].script, 'vérification certificat')

    vi.mocked(runVpsScript).mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'nginx: test failed' })
    await expect(domainActions.configureDomainProxy({ domainId: d.id, port: 3000, ssl: false })).rejects.toThrow(/Nginx impossible.*nginx: test failed/)
  })

  it('retire la configuration Nginx si Certbot échoue', async () => {
    const vpsId = makeVps('VPS Rollback', '203.0.113.42')
    const d = domains.createDomain({ name: 'rollback.example.com', vpsId, type: 'sub' })
    const calls: string[] = []
    vi.mocked(runVpsScript).mockImplementation(async (_vpsId, script) => {
      calls.push(script)
      if (script.includes('certbot --nginx')) return { code: 1, stdout: '', stderr: 'Challenge failed' }
      return { code: 0, stdout: '', stderr: '' }
    })
    await expect(
      domainActions.configureDomainProxy({ domainId: d.id, port: 3000, ssl: true, email: 'admin@example.com' })
    ).rejects.toThrow(/certificat SSL a échoué.*Challenge failed.*La configuration Nginx a été retirée/)
    expect(calls).toHaveLength(3)
    expect(calls[0]).toContain('nx-rollback-example-com.conf')
    expect(calls[1]).toContain('certbot --nginx')
    expect(calls[2]).toContain('nx-rollback-example-com.conf')
    expect(calls[2]).toContain('rm -f')
    bashSyntaxCheck(calls[2], 'retrait configuration Nginx')
  })

  it('renouvelle un certificat via Certbot et valide les erreurs', async () => {
    const vpsId = makeVps('VPS Renew', '203.0.113.41')
    const d = domains.createDomain({ name: 'renew.example.com', vpsId, type: 'main' })
    await expect(domainActions.renewDomainCertificate('inconnu')).rejects.toThrow(/introuvable/)
    const calls: { script: string; env: Record<string, string> | undefined }[] = []
    vi.mocked(runVpsScript).mockImplementation(async (_vpsId, script, opts) => {
      calls.push({ script, env: opts?.env })
      if (script.includes('certbot renew')) return { code: 0, stdout: 'notAfter=Jun  1 12:00:00 2027 GMT\n', stderr: '' }
      return { code: 0, stdout: 'Nginx rechargé.\n', stderr: '' }
    })
    const res = await domainActions.renewDomainCertificate(d.id)
    expect(res).toMatchObject({ domain: 'renew.example.com', expiresAt: '2027-06-01T12:00:00.000Z' })
    expect(res.message).toContain('renew.example.com')
    expect(calls).toHaveLength(2)
    expect(calls[0].env).toEqual({ NX_DOMAIN: 'renew.example.com' })
    expect(calls[0].script).toContain('certbot renew --cert-name "$NX_DOMAIN" --non-interactive --force-renewal $RENEW_FLAGS')
    expect(calls[0].script).toContain('--no-random-sleep-on-renew')
    expect(calls[0].script).not.toContain('systemctl reload nginx')
    bashSyntaxCheck(calls[0].script, 'renouvellement certificat')
    expect(calls[1].script).toContain('systemctl reload nginx')
    expect(calls[1].script).not.toContain('|| true')
    bashSyntaxCheck(calls[1].script, 'rechargement Nginx')

    vi.mocked(runVpsScript).mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'Certbot introuvable' })
    await expect(domainActions.renewDomainCertificate(d.id)).rejects.toThrow(/Renouvellement du certificat impossible.*Certbot introuvable/)

    vi.mocked(runVpsScript)
      .mockResolvedValueOnce({ code: 0, stdout: 'notAfter=Jun  1 12:00:00 2027 GMT\n', stderr: '' })
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'Job for nginx.service failed' })
    await expect(domainActions.renewDomainCertificate(d.id)).rejects.toThrow(/Certificat renouvelé, mais rechargement Nginx impossible.*nginx.service failed/)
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
      meta: { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true },
      result: { url: 'http://203.0.113.32:3000', adminUrl: 'http://203.0.113.32:3000/login', version: 'latest' }
    })
    insertInstallation('svc-redis', {
      installerId: 'redis',
      softwareId: 'redis',
      softwareName: 'Redis',
      version: 'distro',
      vpsId,
      meta: { units: ['redis-server'], uninstallable: false }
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
    // Native installers expose uninstall(): Redis is now removable even with older stored metadata.
    expect(redis.uninstallable).toBe(true)

    await expect(services.getServiceStatus('svc-echec')).rejects.toThrow(/pas installé/)
    const status = await services.getServiceStatus('svc-grafana')
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBe('latest')
  })

  it('signale une pile Docker Compose introuvable sans afficher la sortie d’erreur brute', async () => {
    const vpsId = makeVps('VPS Compose absent', '203.0.113.132')
    insertInstallation('svc-compose-absent', {
      installerId: 'vaultwarden',
      softwareId: 'vaultwarden',
      softwareName: 'Vaultwarden',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/vaultwarden', uninstallable: true },
      result: { version: '1.38.0' }
    })
    vi.mocked(execVps).mockImplementation(async () => ({
      code: 0,
      stdout: 'compose file "/opt/vaultwarden/docker-compose.yml" is invalid: open /opt/vaultwarden/docker-compose.yml: no such file or directory\n',
      stderr: ''
    }))
    const svc = (await services.listServices()).find((s) => s.installationId === 'svc-compose-absent')!
    expect(svc.status).toBe('stopped')
    expect(svc.detail).toBe('Aucun conteneur trouvé.')
  })

  it('redémarre un service, signale les échecs et valide les actions', async () => {
    const vpsId = makeVps('VPS Actions', '203.0.113.33')
    insertInstallation('svc-action', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true },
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
      installerId: 'postgresql',
      softwareId: 'postgresql',
      softwareName: 'PostgreSQL',
      version: 'distro',
      vpsId,
      meta: { units: ['postgresql'], uninstallable: false }
    })
    await expect(services.uninstallService('svc-sys')).rejects.toThrow(/pas prise en charge/)

    insertInstallation('svc-g-2', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true },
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

  it('désinstalle un service systemd natif (WireGuard) via ses étapes dédiées', async () => {
    const vpsId = makeVps('VPS Uninstall Native', '203.0.113.37')
    insertInstallation('svc-native', {
      installerId: 'wireguard',
      softwareId: 'wireguard',
      softwareName: 'WireGuard',
      version: 'distro',
      vpsId,
      meta: { units: ['wg-quick@wg0'], uninstallable: true },
      result: { version: 'distro' }
    })
    await services.uninstallService('svc-native')
    const meta = JSON.parse(get<{ meta_json: string }>('SELECT meta_json FROM installations WHERE id = ?', ['svc-native'])!.meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const scriptUpload = uploads.find((u) => u.p.endsWith('.sh'))
    expect(scriptUpload, 'script de désinstallation envoyé').toBeDefined()
    expect(scriptUpload!.body).toContain('/etc/wireguard/wg0.conf')
    expect(scriptUpload!.body).toContain('wg-quick down wg0')
    const bashCall = vi.mocked(execRaw).mock.calls.find((c) => String(c[1]).startsWith('bash '))
    expect(bashCall).toBeDefined()
    expect(String(bashCall![1])).toContain(scriptUpload!.p)
    expect((await services.listServices()).some((s) => s.installationId === 'svc-native')).toBe(false)
    await expect(services.uninstallService('svc-native')).rejects.toThrow(/déjà désinstallé/)
  })

  it('désinstalle Pterodactyl Panel sans supprimer la base ni les services partagés', async () => {
    const vpsId = makeVps('VPS Pterodactyl', '203.0.113.43')
    const accessParams = { access_mode: 'domain', domain: 'panel.example.com', ssl: 'true', ssl_email: 'admin@example.com' }
    insertInstallation('svc-ptero', {
      installerId: 'pterodactyl',
      softwareId: 'pterodactyl',
      softwareName: 'Pterodactyl Panel',
      version: 'v1.15.3',
      vpsId,
      publicParams: accessParams,
      params: { ...accessParams, admin_email: 'admin@example.com', admin_username: 'nxadmin', admin_password: 'AdminPass_2026', db_password: 'DbPass_2026' },
      meta: { units: ['nginx', 'php8.3-fpm', 'mariadb', 'redis-server', 'pteroq'], uninstallable: true },
      result: { url: 'https://panel.example.com', version: 'v1.15.3' }
    })
    await services.uninstallService('svc-ptero')
    const meta = JSON.parse(get<{ meta_json: string }>('SELECT meta_json FROM installations WHERE id = ?', ['svc-ptero'])!.meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const scripts = uploads.filter((u) => u.p.endsWith('.sh')).map((u) => u.body).join('\n')
    expect(scripts).toContain('/etc/systemd/system/pteroq.service')
    expect(scripts).toContain('/etc/cron.d/pterodactyl')
    expect(scripts).toContain('/etc/nginx/sites-available/pterodactyl.conf')
    expect(scripts).toContain('/var/www/pterodactyl')
    expect(scripts).toContain('certbot delete --cert-name "$NX_DOMAIN" --non-interactive')
    expect(scripts).not.toMatch(/DROP DATABASE|DROP USER|apt-get (remove|purge)|dnf remove/i)
    expect((await services.listServices()).some((s) => s.installationId === 'svc-ptero')).toBe(false)
  })

  it('refuse toute désinstallation sur une installation échouée ou simulée', async () => {
    const vpsId = makeVps('VPS Guard', '203.0.113.36')
    const meta = { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true }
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
      meta: { units: ['redis-server'], uninstallable: false }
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
      meta: { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true },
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

  it('met à jour un service natif versionné (Adminer), vérifie le service et enregistre la nouvelle version', async () => {
    const vpsId = makeVps('VPS Update Native', '203.0.113.38')
    const params = { access_mode: 'ip', port: '8080', web_user: 'dbadmin', web_password: 'WebPass_2026' }
    insertInstallation('svc-adminer-upd', {
      installerId: 'adminer',
      softwareId: 'adminer',
      softwareName: 'Adminer',
      version: '6.2.0',
      vpsId,
      publicParams: { access_mode: 'ip', port: '8080', web_user: 'dbadmin' },
      params,
      meta: { units: ['nginx'], uninstallable: true },
      result: { url: 'http://203.0.113.38:8080', adminUrl: 'http://203.0.113.38:8080', username: 'dbadmin', version: '6.2.0' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'adminer'
        ? {
            ...registryState.real('adminer'),
            getAvailableVersions: async () => [
              { value: '6.3.3', label: 'Adminer 6.3.3' },
              { value: '6.2.0', label: 'Adminer 6.2.0' }
            ]
          }
        : registryState.real(id)
    )
    vi.mocked(execVps).mockImplementation(async (_vpsId: string, command: string) => {
      if (command.includes('NGINX=')) return { code: 0, stdout: 'NGINX=active\nFPM=active\nUNAUTH=401\nFILE=ok\n', stderr: '' }
      if (command.includes('systemctl is-active')) return { code: 0, stdout: 'active\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    const updated = await services.updateService('svc-adminer-upd')
    expect(updated.installedVersion).toBe('6.3.3')
    expect(updated.latestVersion).toBe('6.3.3')
    expect(updated.updateAvailable).toBe(false)
    expect(updated.updatedAt).toBeTruthy()
    expect(updated.updatable).toBe(true)
    expect(updated.updateKind).toBe('version')
    const row = get<{ version: string; result_json: string; meta_json: string }>('SELECT version, result_json, meta_json FROM installations WHERE id = ?', ['svc-adminer-upd'])!
    expect(row.version).toBe('6.3.3')
    expect(JSON.parse(row.result_json).version).toBe('6.3.3')
    expect(JSON.parse(row.meta_json).updatedAt).toBe(updated.updatedAt)
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const envUpload = uploads.find((u) => u.p.endsWith('.env'))
    expect(envUpload?.body).toContain("export NX_VERSION='6.3.3'")
    const scripts = uploads.filter((u) => u.p.endsWith('.sh')).map((u) => u.body).join('\n')
    expect(scripts).toContain('adminer-${NX_VERSION}.php')
    expect(scripts).not.toContain('htpasswd')
  })

  it('met à jour Pterodactyl Panel (1.x → 2.x) avec sauvegarde, validation et vérification après redémarrage', async () => {
    const vpsId = makeVps('VPS Update Pterodactyl', '203.0.113.42')
    const params = {
      access_mode: 'domain',
      domain: 'panel.example.com',
      ssl: 'true',
      ssl_email: 'admin@example.com',
      admin_email: 'admin@example.com',
      admin_username: 'nxadmin',
      admin_first_name: 'Alex',
      admin_last_name: 'Martin',
      admin_password: 'AdminPass_2026',
      db_password: 'DbPass_2026'
    }
    insertInstallation('svc-ptero-upd', {
      installerId: 'pterodactyl',
      softwareId: 'pterodactyl',
      softwareName: 'Pterodactyl Panel',
      version: 'v1.15.3',
      vpsId,
      publicParams: { access_mode: 'domain', domain: 'panel.example.com', ssl: 'true' },
      params,
      meta: { units: ['nginx', 'php8.3-fpm', 'mariadb', 'redis-server', 'pteroq'], uninstallable: true },
      result: { url: 'https://panel.example.com', adminUrl: 'https://panel.example.com/admin', username: 'nxadmin', email: 'admin@example.com', version: 'v1.15.3' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'pterodactyl'
        ? {
            ...registryState.real('pterodactyl'),
            getAvailableVersions: async () => [
              { value: 'v2.0.0', label: 'v2.0.0 (branche 2.x)' },
              { value: 'v1.15.3', label: 'v1.15.3 (branche 1.x)' }
            ]
          }
        : registryState.real(id)
    )
    vi.mocked(execVps).mockImplementation(async (_vpsId: string, command: string) => {
      if (command.includes('PANEL=')) {
        return { code: 0, stdout: 'UNITS=active,active,active,active,active\nVERSION=Laravel Framework 12.0.0\nPANEL=2.0.0\nHTTP=200\nCRON=ok\n', stderr: '' }
      }
      if (command.includes('systemctl is-active')) return { code: 0, stdout: 'active\nactive\nactive\nactive\nactive\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })

    const checked = (await services.checkServiceUpdates()).find((s) => s.installationId === 'svc-ptero-upd')!
    expect(checked.installedVersion).toBe('v1.15.3')
    expect(checked.latestVersion).toBe('v2.0.0')
    expect(checked.updateAvailable).toBe(true)
    expect(checked.updatable).toBe(true)
    expect(checked.updateKind).toBe('version')

    const updated = await services.updateService('svc-ptero-upd')
    expect(updated.installedVersion).toBe('v2.0.0')
    expect(updated.latestVersion).toBe('v2.0.0')
    expect(updated.updateAvailable).toBe(false)
    expect(updated.updatedAt).toBeTruthy()
    expect(updated.updatable).toBe(true)
    expect(updated.updateKind).toBe('version')
    const row = get<{ version: string; result_json: string; meta_json: string }>('SELECT version, result_json, meta_json FROM installations WHERE id = ?', ['svc-ptero-upd'])!
    expect(row.version).toBe('v2.0.0')
    expect(JSON.parse(row.result_json).version).toBe('v2.0.0')
    expect(JSON.parse(row.meta_json).updatedAt).toBe(updated.updatedAt)
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const envs = uploads.filter((u) => u.p.endsWith('.env')).map((u) => u.body)
    expect(envs.some((body) => body.includes("export NX_VERSION='v2.0.0'"))).toBe(true)
    const scripts = uploads.filter((u) => u.p.endsWith('.sh')).map((u) => u.body).join('\n')
    expect(scripts).toContain('mariadb-dump --single-transaction --routines --triggers panel')
    expect(scripts).toContain('/var/backups/nx-utilitaire')
    expect(scripts).toContain('pterodactyl-panel-$STAMP.tar.gz')
    expect(scripts).toContain('ARCHIVE_VERSION')
    expect(scripts).toContain('/var/www/pterodactyl-2.0')
    expect(scripts).toContain('artisan migrate --force')
    expect(scripts).toContain('location ^~ /assets/')
    expect(scripts).toContain('systemctl restart pteroq.service')
    expect(scripts).toContain('artisan up')
    expect(scripts).toContain("grep -qi 'pterodactyl'")
    // La vérification finale passe par la version réelle lue dans config/app.php.
    const verifyCalls = vi.mocked(execVps).mock.calls.map((c) => String(c[1])).filter((cmd) => cmd.includes('PANEL='))
    expect(verifyCalls.length).toBeGreaterThan(0)
  })

  it('refuse une vérification Pterodactyl après redémarrage qui détecte une autre version', async () => {
    const vpsId = makeVps('VPS Update Pterodactyl Fail', '203.0.113.43')
    const params = { access_mode: 'ip', domain: '', ssl: 'false', ssl_email: '' }
    insertInstallation('svc-ptero-upd-fail', {
      installerId: 'pterodactyl',
      softwareId: 'pterodactyl',
      softwareName: 'Pterodactyl Panel',
      version: 'v1.15.3',
      vpsId,
      publicParams: params,
      params,
      meta: { units: ['nginx', 'php8.3-fpm', 'mariadb', 'redis-server', 'pteroq'], uninstallable: true },
      result: { url: 'http://203.0.113.43', version: 'v1.15.3' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'pterodactyl'
        ? { ...registryState.real('pterodactyl'), getAvailableVersions: async () => [{ value: 'v2.0.0', label: 'v2.0.0' }] }
        : registryState.real(id)
    )
    vi.mocked(execVps).mockImplementation(async (_vpsId: string, command: string) => {
      if (command.includes('PANEL=')) {
        return { code: 0, stdout: 'UNITS=active,active,active,active,active\nVERSION=Laravel Framework 12.0.0\nPANEL=1.15.3\nHTTP=200\nCRON=ok\n', stderr: '' }
      }
      if (command.includes('systemctl is-active')) return { code: 0, stdout: 'active\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    })
    await expect(services.updateService('svc-ptero-upd-fail')).rejects.toThrow(/Vérification après mise à jour échouée.*Version du panel \(1\.15\.3 \(attendu : 2\.0\.0\)\)/)
    const row = get<{ version: string; result_json: string }>('SELECT version, result_json FROM installations WHERE id = ?', ['svc-ptero-upd-fail'])!
    expect(row.version).toBe('v1.15.3')
    expect(JSON.parse(row.result_json).version).toBe('v1.15.3')
  })

  it('met à jour les images d’une pile Docker Compose sans toucher aux volumes', async () => {
    const vpsId = makeVps('VPS Update Image', '203.0.113.39')
    insertInstallation('svc-img-upd', {
      installerId: 'grafana',
      softwareId: 'grafana',
      softwareName: 'Grafana',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/grafana', uninstallable: true },
      result: { url: 'http://203.0.113.39:3000', version: 'latest' }
    })
    const updated = await services.updateService('svc-img-upd')
    expect(updated.status).toBe('running')
    expect(updated.updatable).toBe(true)
    expect(updated.updateKind).toBe('image')
    expect(updated.updateAvailable).toBe(false)
    expect(updated.updatedAt).toBeTruthy()
    const uploads = vi.mocked(uploadBuffer).mock.calls.map((c) => ({ p: String(c[1]), body: Buffer.isBuffer(c[2]) ? c[2].toString('utf8') : String(c[2]) }))
    const scripts = uploads.filter((u) => u.p.endsWith('.sh')).map((u) => u.body).join('\n')
    expect(scripts).toContain("docker compose --project-directory '/opt/grafana' -f '/opt/grafana/docker-compose.yml' pull")
    expect(scripts).toContain('up -d --remove-orphans')
    expect(scripts).not.toContain('down -v')
    expect(scripts).not.toContain('rm -rf')
    const row = get<{ version: string; meta_json: string }>('SELECT version, meta_json FROM installations WHERE id = ?', ['svc-img-upd'])!
    expect(row.version).toBe('latest')
    const meta = JSON.parse(row.meta_json) as { updatedAt?: string }
    expect(meta.updatedAt).toBe(updated.updatedAt)
    expect((await services.listServices()).find((s) => s.installationId === 'svc-img-upd')?.updateKind).toBe('image')
  })

  it('refuse les mises à jour non prises en charge ou déjà à jour, et ne change rien si la vérification échoue', async () => {
    const vpsId = makeVps('VPS Update Guards', '203.0.113.40')
    insertInstallation('svc-upd-db', {
      installerId: 'postgresql',
      softwareId: 'postgresql',
      softwareName: 'PostgreSQL',
      version: 'distro',
      vpsId,
      meta: { units: ['postgresql'], uninstallable: false }
    })
    await expect(services.updateService('svc-upd-db')).rejects.toThrow(/pas prise en charge/)
    await expect(services.updateService('svc-upd-inconnu')).rejects.toThrow(/introuvable/)
    insertInstallation('svc-upd-excl', {
      installerId: 'nextcloud',
      softwareId: 'nextcloud',
      softwareName: 'Nextcloud',
      version: 'latest',
      vpsId,
      meta: { units: ['docker'], composeDir: '/opt/nextcloud', uninstallable: true }
    })
    expect((await services.listServices()).find((s) => s.installationId === 'svc-upd-excl')).toMatchObject({ updatable: false, updateKind: 'none' })
    await expect(services.updateService('svc-upd-excl')).rejects.toThrow(/pas prise en charge/)
    const params = { access_mode: 'ip', port: '8080', web_user: 'dbadmin', web_password: 'WebPass_2026' }
    insertInstallation('svc-upd-current', {
      installerId: 'adminer',
      softwareId: 'adminer',
      softwareName: 'Adminer',
      version: '6.3.3',
      vpsId,
      publicParams: { access_mode: 'ip', port: '8080', web_user: 'dbadmin' },
      params,
      meta: { units: ['nginx'], uninstallable: true },
      result: { version: '6.3.3' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'adminer'
        ? { ...registryState.real('adminer'), getAvailableVersions: async () => [{ value: '6.3.3', label: 'Adminer 6.3.3' }] }
        : registryState.real(id)
    )
    await expect(services.updateService('svc-upd-current')).rejects.toThrow(/déjà à jour/)
    expect(vi.mocked(uploadBuffer)).not.toHaveBeenCalled()
    insertInstallation('svc-upd-failverify', {
      installerId: 'adminer',
      softwareId: 'adminer',
      softwareName: 'Adminer',
      version: '6.2.0',
      vpsId,
      publicParams: { access_mode: 'ip', port: '8080', web_user: 'dbadmin' },
      params,
      meta: { units: ['nginx'], uninstallable: true },
      result: { version: '6.2.0' }
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'adminer'
        ? {
            ...registryState.real('adminer'),
            getAvailableVersions: async () => [{ value: '6.3.3', label: 'Adminer 6.3.3' }],
            verifyInstallation: async () => ({ ok: false, checks: [{ label: 'Service nginx actif', status: 'error' as const, detail: 'inactive' }] })
          }
        : registryState.real(id)
    )
    await expect(services.updateService('svc-upd-failverify')).rejects.toThrow(/Vérification après mise à jour échouée.*Service nginx actif/)
    const row = get<{ version: string; result_json: string }>('SELECT version, result_json FROM installations WHERE id = ?', ['svc-upd-failverify'])!
    expect(row.version).toBe('6.2.0')
    expect(JSON.parse(row.result_json).version).toBe('6.2.0')
  })

  it('verrouille un service pendant une mise à jour et libère le verrou à la fin', async () => {
    const vpsId = makeVps('VPS Update Lock', '203.0.113.41')
    const params = { access_mode: 'ip', port: '8080', web_user: 'dbadmin', web_password: 'WebPass_2026' }
    insertInstallation('svc-upd-lock', {
      installerId: 'adminer',
      softwareId: 'adminer',
      softwareName: 'Adminer',
      version: '6.2.0',
      vpsId,
      publicParams: { access_mode: 'ip', port: '8080', web_user: 'dbadmin' },
      params,
      meta: { units: ['nginx'], uninstallable: true },
      result: { version: '6.2.0' }
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.mocked(getInstaller).mockImplementation((id: string) =>
      id === 'adminer'
        ? {
            ...registryState.real('adminer'),
            getAvailableVersions: async () => {
              await gate
              return [{ value: '6.3.3', label: 'Adminer 6.3.3' }]
            },
            verifyInstallation: async () => ({ ok: true, checks: [], version: '6.3.3' })
          }
        : registryState.real(id)
    )
    const pending = services.updateService('svc-upd-lock')
    await expect(services.serviceAction('svc-upd-lock', 'restart')).rejects.toThrow(/déjà en cours/)
    await expect(services.uninstallService('svc-upd-lock')).rejects.toThrow(/déjà en cours/)
    await expect(services.updateService('svc-upd-lock')).rejects.toThrow(/déjà en cours/)
    release()
    const updated = await pending
    expect(updated.installedVersion).toBe('6.3.3')
    expect(updated.updateAvailable).toBe(false)
    expect((await services.listServices()).find((s) => s.installationId === 'svc-upd-lock')?.installedVersion).toBe('6.3.3')
  })
})

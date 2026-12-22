// Live integration test against a REAL Debian 12 VPS (root account). Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set.
// It runs the real application code (ssh2, deployment engine, installers, services) without mocks
// for SSH or the network. It installs software on the target server and removes Uptime Kuma at the end.
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='...' npx vitest run tests/live-vps.test.ts
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Only Electron APIs are mocked (no GUI in tests). SSH, deploy engine and installers are real.
vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

import * as vpsService from '../src/main/ssh/vpsService'
import { execVps } from '../src/main/ssh/scriptRunner'
import * as engine from '../src/main/deployment/engine'
import * as services from '../src/main/services/serviceManager'
import {
  LIVE_HOST as HOST,
  LIVE_PORT as PORT,
  LIVE_USER as USER,
  LIVE_PASS as PASSWORD,
  live,
  createLiveContext,
  setupLiveDatabase,
  closeLiveContext,
  tailLogs,
  waitInstallation
} from './helpers/liveHarness'

const ctx = createLiveContext('nx-live-vps-')
let vpsId = ''
let dockerInstallId = ''
let kumaInstallId = ''
let redisInstallId = ''
let mariadbInstallId = ''
let featherPanelInstallId = ''

live('VPS réel — parcours complet', () => {
  beforeAll(async () => {
    await setupLiveDatabase(ctx, 'VPS Test réel')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    // If a test failed after installing a removable stack, remove it so the VPS stays clean.
    for (const id of [kumaInstallId, featherPanelInstallId]) {
      if (!id) continue
      try {
        const meta = JSON.parse(engine.getInstallationRow(id).meta_json) as { uninstalled?: boolean }
        if (!meta.uninstalled) await services.uninstallService(id)
      } catch {
        // best effort only
      }
    }
    await closeLiveContext(ctx)
  })

  it('teste la connexion SSH réelle et détecte le système', async () => {
    const res = await vpsService.testConnection({ host: HOST, port: PORT, username: USER, authType: 'password', password: PASSWORD })
    expect(res.ok, res.message).toBe(true)
    expect(res.message).toMatch(/Connexion SSH réussie/)
    expect(res.fingerprint).toMatch(/^SHA256:/)
    expect(res.info?.osId).toBe('debian')
    expect(res.info?.osVersion).toBe('12')
    expect(res.info?.arch).toBe('x86_64')
    expect(res.info?.ramTotalMb).toBeGreaterThan(500)
    expect(res.info?.ports.some((p) => p.port === 22)).toBe(true)
  }, 60000)

  it('ajoute le VPS, enregistre l’empreinte et collecte les informations', async () => {
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(vps.info?.prettyName).toMatch(/Debian GNU\/Linux 12/)
    expect(vps.info?.ramTotalMb).toBeGreaterThan(500)
    expect(vps.info?.diskFreeGb).toBeGreaterThan(1)
    expect(vps.info?.sudo).toBe('root')
    expect(typeof vps.info?.docker).toBe('boolean')
    const creds = vpsService.getVpsCredentials(vpsId)
    expect(creds.hostFingerprint).toMatch(/^SHA256:/)
    // Second refresh uses the stored fingerprint without mismatch.
    const again = await vpsService.refreshVps(vpsId)
    expect(again.status).toBe('online')
  }, 90000)

  it('valide le préflight réel de Docker', async () => {
    const pre = await engine.runPreflight({ softwareId: 'docker', vpsId, version: 'official', params: {} })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    expect(pre.checks.every((c) => c.status === 'ok' || c.status === 'warn')).toBe(true)
  }, 60000)

  it('installe Docker Engine et le plugin Compose réellement sur le VPS', async () => {
    const started = await engine.startDeployments({ softwareId: 'docker', vpsIds: [vpsId], version: 'official', params: {}, simulate: false })
    expect(started).toHaveLength(1)
    dockerInstallId = started[0].id
    const done = await waitInstallation(dockerInstallId, 300000)
    expect(done.status, `${done.error} — ${tailLogs(dockerInstallId)}`).toBe('success')
    expect(done.result.version).toMatch(/^\d+\.\d+/)
    const logs = engine.getInstallationLogs(dockerInstallId)
    expect(logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale')).toBe(true)
    const refreshed = await vpsService.refreshVps(vpsId)
    expect(refreshed.info?.docker).toBe(true)
    expect(refreshed.info?.dockerVersion).toMatch(/^\d+\.\d+/)
  }, 330000)

  it('valide le préflight réel d’Uptime Kuma (Docker détecté, port 3001 libre)', async () => {
    const pre = await engine.runPreflight({ softwareId: 'uptime-kuma', vpsId, version: 'stable', params: { port: '3001' } })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
  }, 60000)

  it('installe Uptime Kuma réellement, vérifie le conteneur et l’interface web, redémarre le service', async () => {
    const started = await engine.startDeployments({ softwareId: 'uptime-kuma', vpsIds: [vpsId], version: 'stable', params: { port: '3001' }, simulate: false })
    kumaInstallId = started[0].id
    const done = await waitInstallation(kumaInstallId, 480000)
    expect(done.status, `${done.error} — ${tailLogs(kumaInstallId)}`).toBe('success')
    expect(done.result.url).toBe(`http://${HOST}:3001`)
    const list = await services.listServices()
    const kuma = list.find((s) => s.installationId === kumaInstallId)
    expect(kuma, JSON.stringify(list)).toBeDefined()
    expect(kuma!.status).toBe('running')
    expect(kuma!.type).toBe('docker')
    expect(kuma!.uninstallable).toBe(true)
    const status = await services.getServiceStatus(kumaInstallId)
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBeTruthy()
    const logs = await services.getServiceLogs(kumaInstallId)
    expect(logs).not.toBe('Aucun journal disponible.')
    expect(logs).toMatch(/uptime|kuma|sqlite|node/i)
    const restarted = await services.serviceAction(kumaInstallId, 'restart')
    // The container may briefly report another state while it starts again.
    let current = restarted.status
    for (let i = 0; i < 20 && current !== 'running'; i++) {
      await new Promise((r) => setTimeout(r, 2000))
      current = (await services.getServiceStatus(kumaInstallId)).status
    }
    expect(current).toBe('running')
    const updates = await services.checkServiceUpdates()
    const row = updates.find((s) => s.installationId === kumaInstallId)!
    expect(row.latestVersion).toBe('stable')
    expect(row.updateAvailable).toBeFalsy()
  }, 660000)

  it('désinstalle Uptime Kuma réellement et vérifie que la pile et les fichiers sont supprimés', async () => {
    await services.uninstallService(kumaInstallId)
    expect((await services.listServices()).some((s) => s.installationId === kumaInstallId)).toBe(false)
    const meta = JSON.parse(engine.getInstallationRow(kumaInstallId).meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    const dirCheck = await execVps(vpsId, "test ! -e /opt/uptime-kuma && echo clean || echo present")
    expect(dirCheck.stdout.trim()).toBe('clean')
    const containers = await execVps(vpsId, "docker ps -a --format '{{.Names}}' | grep -c '^nx-uptime-kuma$' || true")
    expect(containers.stdout.trim()).toBe('0')
  }, 120000)

  it('valide le préflight réel de Redis (dépôts Debian)', async () => {
    const pre = await engine.runPreflight({ softwareId: 'redis', vpsId, version: 'distro', params: {} })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
  }, 60000)

  it('installe Redis réellement via APT, arrête et redémarre le service systemd puis le désinstalle', async () => {
    const started = await engine.startDeployments({ softwareId: 'redis', vpsIds: [vpsId], version: 'distro', params: {}, simulate: false })
    redisInstallId = started[0].id
    const done = await waitInstallation(redisInstallId, 300000)
    expect(done.status, `${done.error} — ${tailLogs(redisInstallId)}`).toBe('success')
    const list = await services.listServices()
    const redis = list.find((s) => s.installationId === redisInstallId)
    expect(redis, JSON.stringify(list)).toBeDefined()
    expect(redis!.type).toBe('systemd')
    expect(redis!.uninstallable).toBe(true)
    expect(redis!.status).toBe('running')

    const stopped = await services.serviceAction(redisInstallId, 'stop')
    expect(stopped.status).toBe('stopped')
    const running = await services.serviceAction(redisInstallId, 'start')
    expect(running.status).toBe('running')
    const logs = await services.getServiceLogs(redisInstallId)
    expect(logs).not.toBe('Aucun journal disponible.')
    expect(logs).toMatch(/redis/i)
    const ping = await execVps(vpsId, "redis-cli ping 2>/dev/null || true")
    expect(ping.stdout.trim()).toBe('PONG')
    await services.uninstallService(redisInstallId)
    expect((await services.listServices()).some((s) => s.installationId === redisInstallId)).toBe(false)
    const gone = await execVps(vpsId, 'command -v redis-server >/dev/null 2>&1 && echo present || echo clean')
    expect(gone.stdout.trim()).toBe('clean')
  }, 330000)

  it('installe MariaDB réellement et crée la base et l’utilisateur SQL demandés', async () => {
    const params = { db_name: 'nx_test_db', db_user: 'nx_test_user', db_password: 'DbPass_2026' }
    const pre = await engine.runPreflight({ softwareId: 'mariadb', vpsId, version: 'distro', params })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    const started = await engine.startDeployments({ softwareId: 'mariadb', vpsIds: [vpsId], version: 'distro', params, simulate: false })
    mariadbInstallId = started[0].id
    const done = await waitInstallation(mariadbInstallId, 300000)
    expect(done.status, `${done.error} — ${tailLogs(mariadbInstallId)}`).toBe('success')
    const check = await execVps(vpsId, `mariadb -N -e "SHOW DATABASES LIKE 'nx_test_db'; SELECT User FROM mysql.user WHERE User='nx_test_user';" 2>&1`)
    expect(check.stdout).toContain('nx_test_db')
    expect(check.stdout).toContain('nx_test_user')
    const login = await execVps(vpsId, `mariadb -N -u nx_test_user -p'DbPass_2026' -e 'SELECT 1' 2>/dev/null`)
    expect(login.stdout.trim()).toBe('1')
    const list = await services.listServices()
    const row = list.find((s) => s.installationId === mariadbInstallId)
    expect(row, JSON.stringify(list)).toBeDefined()
    expect(row!.type).toBe('systemd')
    expect(row!.status).toBe('running')
    expect(row!.installedVersion).toMatch(/^\d+\.\d+/)
    expect(engine.getInstallationLogs(mariadbInstallId).map((l) => l.message).join('\n')).not.toContain('DbPass_2026')
  }, 330000)

  it('installe FeatherPanel réellement en accès direct par IP (Compose officiel, attente de démarrage)', async () => {
    const params = { domain: '', ssl: 'false', ssl_email: '', port: '4831', db_password: 'FpDbPass_2026', redis_password: 'FpRedisPass_2026' }
    const pre = await engine.runPreflight({ softwareId: 'featherpanel', vpsId, version: 'stable', params })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    const started = await engine.startDeployments({ softwareId: 'featherpanel', vpsIds: [vpsId], version: 'stable', params, simulate: false })
    featherPanelInstallId = started[0].id
    const done = await waitInstallation(featherPanelInstallId, 720000)
    expect(done.status, `${done.error} — ${tailLogs(featherPanelInstallId)}`).toBe('success')
    expect(done.result.url).toBe(`http://${HOST}:4831`)
    const list = await services.listServices()
    const fp = list.find((s) => s.installationId === featherPanelInstallId)
    expect(fp, JSON.stringify(list)).toBeDefined()
    expect(fp!.status).toBe('running')
    expect(fp!.type).toBe('docker')
    expect(fp!.uninstallable).toBe(true)
    const http = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:4831/ || true")
    expect(['200', '301', '302', '303', '307', '308']).toContain(http.stdout.trim())
    const perms = await execVps(vpsId, "stat -c '%a' /var/www/featherpanel/.env")
    expect(perms.stdout.trim()).toBe('600')
    const all = engine.getInstallationLogs(featherPanelInstallId).map((l) => l.message).join('\n')
    expect(all).not.toContain('FpDbPass_2026')
    expect(all).not.toContain('FpRedisPass_2026')
  }, 760000)

  it('désinstalle FeatherPanel réellement (conteneurs, volumes, fichiers)', async () => {
    await services.uninstallService(featherPanelInstallId)
    expect((await services.listServices()).some((s) => s.installationId === featherPanelInstallId)).toBe(false)
    const meta = JSON.parse(engine.getInstallationRow(featherPanelInstallId).meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    const dir = await execVps(vpsId, 'test ! -e /var/www/featherpanel && echo clean || echo present')
    expect(dir.stdout.trim()).toBe('clean')
    const volumes = await execVps(vpsId, "docker volume ls -q --filter 'name=^featherpanel_' | wc -l")
    expect(volumes.stdout.trim()).toBe('0')
    const containers = await execVps(vpsId, "docker ps -a --filter 'label=com.docker.compose.project=featherpanel' -q | wc -l")
    expect(containers.stdout.trim()).toBe('0')
  }, 180000)

  it('ne stocke aucun secret en clair dans les journaux d’installation', () => {
    for (const id of [dockerInstallId, kumaInstallId, redisInstallId, mariadbInstallId, featherPanelInstallId]) {
      const all = engine.getInstallationLogs(id).map((l) => l.message).join('\n')
      expect(all).not.toContain(PASSWORD)
      expect(all).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)
    }
  })
})

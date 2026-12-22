// Live integration test #2 against a REAL Debian 12 VPS (root account). Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set.
// It runs the real application code (ssh2, SFTP, deployment engine, installers, services, backups) without mocks
// for SSH or the network. It covers the other Debian-compatible installers (Portainer, Grafana, Prometheus,
// Nginx Proxy Manager, phpMyAdmin without SSL, Nginx), that MySQL and Pterodactyl preflights accept Debian 12
// and real SSH + SFTP backups.
// Run it alone (it must not run in parallel with tests/live-vps.test.ts on the same VPS):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='...' npx vitest run tests/live-vps-extra.test.ts
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Only Electron APIs are mocked (no GUI in tests). SSH, deploy engine, installers and backups are real.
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
import * as backups from '../src/main/backups/backupService'
import { BACKUP_ARCHIVE_PATH_RE } from '../src/main/backups/backupScript'
import { getInstaller } from '../src/main/deployment/registry'
import {
  LIVE_HOST as HOST,
  LIVE_PASS as PASSWORD,
  live,
  createLiveContext,
  setupLiveDatabase,
  closeLiveContext,
  logsText,
  tailLogs,
  waitInstallation
} from './helpers/liveHarness'

const ctx = createLiveContext('nx-live-extra-')
const backupsDir = ctx.backupsDir
let vpsId = ''
let portainerId = ''
let grafanaId = ''
let prometheusId = ''
let npmId = ''
let phpMyAdminId = ''
let nginxId = ''
const composeIds: string[] = []

async function deployAndWait(softwareId: string, version: string, params: Record<string, string>, timeoutMs: number): Promise<{ id: string; done: ReturnType<typeof engine.getInstallation> }> {
  const pre = await engine.runPreflight({ softwareId, vpsId, version, params })
  expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
  const started = await engine.startDeployments({ softwareId, vpsIds: [vpsId], version, params, simulate: false })
  expect(started).toHaveLength(1)
  const id = started[0].id
  // Docker stacks are removed in afterAll if a test fails before its uninstall step.
  if (softwareId !== 'phpmyadmin' && softwareId !== 'nginx') composeIds.push(id)
  const done = await waitInstallation(id, timeoutMs)
  expect(done.status, `${done.error} — ${tailLogs(id)}`).toBe('success')
  return { id, done }
}

async function expectService(installId: string, type: 'docker' | 'systemd', uninstallable: boolean): Promise<void> {
  const list = await services.listServices()
  const row = list.find((s) => s.installationId === installId)
  expect(row, JSON.stringify(list)).toBeDefined()
  expect(row!.status).toBe('running')
  expect(row!.type).toBe(type)
  expect(row!.uninstallable).toBe(uninstallable)
}

async function expectStackRemoved(installId: string, name: string, dir: string, container: string, volumePrefix?: string): Promise<void> {
  await services.uninstallService(installId)
  const idx = composeIds.indexOf(installId)
  if (idx >= 0) composeIds.splice(idx, 1)
  expect((await services.listServices()).some((s) => s.installationId === installId)).toBe(false)
  const meta = JSON.parse(engine.getInstallationRow(installId).meta_json) as { uninstalled?: boolean }
  expect(meta.uninstalled).toBe(true)
  const dirCheck = await execVps(vpsId, `test ! -e ${dir} && echo clean || echo present`)
  expect(dirCheck.stdout.trim(), `${name} : répertoire ${dir}`).toBe('clean')
  const containers = await execVps(vpsId, `docker ps -a --format '{{.Names}}' | grep -c '^${container}$' || true`)
  expect(containers.stdout.trim(), `${name} : conteneur ${container}`).toBe('0')
  if (volumePrefix) {
    const volumes = await execVps(vpsId, `docker volume ls -q --filter 'name=^${volumePrefix}' | wc -l`)
    expect(volumes.stdout.trim(), `${name} : volumes ${volumePrefix}*`).toBe('0')
  }
}

async function freePorts(ports: number[]): Promise<void> {
  const pattern = ports.join('|')
  const res = await execVps(vpsId, `ss -ltnH | awk '{print $4}' | grep -cE ':(${pattern})$' || true`)
  expect(res.stdout.trim(), `ports encore en écoute : ${ports.join(', ')}`).toBe('0')
}

live('VPS réel — autres installateurs et sauvegardes', () => {
  beforeAll(async () => {
    await setupLiveDatabase(ctx, 'VPS Test réel 2')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    // If a test failed before its uninstall step, remove the Docker stacks so the VPS stays clean.
    for (const id of [...composeIds]) {
      try {
        const row = engine.getInstallationRow(id)
        const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean; composeDir?: string }
        if (meta.uninstalled) continue
        if (row.status === 'success') {
          await services.uninstallService(id)
        } else if (meta.composeDir && /^\/opt\/[a-z0-9-]+$/.test(meta.composeDir)) {
          // Failed installation: it is not listed in Services, so remove its Docker stack directly.
          const dir = meta.composeDir
          await execVps(vpsId, `if [ -f '${dir}/docker-compose.yml' ]; then docker compose --project-directory '${dir}' -f '${dir}/docker-compose.yml' down -v --remove-orphans || true; fi; rm -rf '${dir}'`)
        }
      } catch {
        // best effort only
      }
    }
    await closeLiveContext(ctx)
  })

  it('se connecte au VPS réel et vérifie Docker (déjà présent ou installé par l’application)', async () => {
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(vps.info?.osId).toBe('debian')
    expect(vps.info?.osVersion).toBe('12')
    expect(vps.info?.sudo).toBe('root')
    if (vps.info?.docker !== true) {
      const started = await engine.startDeployments({ softwareId: 'docker', vpsIds: [vpsId], version: 'official', params: {}, simulate: false })
      const done = await waitInstallation(started[0].id, 300000)
      expect(done.status, `${done.error} — ${tailLogs(started[0].id)}`).toBe('success')
      const refreshed = await vpsService.refreshVps(vpsId)
      expect(refreshed.info?.docker).toBe(true)
    }
    const check = await execVps(vpsId, 'docker --version && docker compose version')
    expect(check.stdout).toMatch(/Docker version \d+\.\d+/)
    expect(check.stdout).toMatch(/Docker Compose version v?\d+\.\d+/)
  }, 400000)

  it('accepte le préflight réel de MySQL et de Pterodactyl sur Debian 12 (distribution prise en charge)', async () => {
    const mysql = await engine.runPreflight({ softwareId: 'mysql', vpsId, version: 'distro', params: {} })
    const mysqlDistro = mysql.checks.find((c) => c.label === 'Distribution Linux')
    expect(mysqlDistro?.status).toBe('ok')
    expect(mysqlDistro?.detail).toMatch(/Debian GNU\/Linux 12/)
    // Other checks may depend on the VPS state (for example port 3306 already used by MariaDB).

    const pterodactyl = await engine.runPreflight({
      softwareId: 'pterodactyl',
      vpsId,
      version: 'v1.11.11',
      params: {
        domain: 'panel.example.com',
        ssl: 'false',
        ssl_email: '',
        admin_email: 'admin@example.com',
        admin_username: 'nxadmin',
        admin_first_name: 'Alex',
        admin_last_name: 'Martin',
        admin_password: 'AdminPass_2026',
        db_password: 'DbPass_2026'
      }
    })
    // Other checks may depend on the VPS state (for example port 80 already used by Nginx).
    const pteroDistro = pterodactyl.checks.find((c) => c.label === 'Distribution Linux')
    expect(pteroDistro?.status).toBe('ok')
    expect(pteroDistro?.detail).toMatch(/Debian GNU\/Linux 12/)
  }, 120000)

  it('installe Portainer CE réellement (HTTPS 9443), vérifie le service puis le désinstalle', async () => {
    const params = { port: '9443' }
    const { id, done } = await deployAndWait('portainer', 'latest', params, 540000)
    portainerId = id
    expect(done.result.url).toBe(`https://${HOST}:9443`)
    expect(done.result.version).toBe('latest')
    expect(logsText(id)).toMatch(/Portainer répond sur le port 9443/)
    await expectService(id, 'docker', true)
    const http = await execVps(vpsId, "curl -k -s -o /dev/null -w '%{http_code}' --max-time 15 https://127.0.0.1:9443/ || true")
    expect(['200', '301', '302', '303', '307', '308', '401', '403']).toContain(http.stdout.trim())
    const image = await execVps(vpsId, "docker inspect --format '{{.Config.Image}}' nx-portainer")
    expect(image.stdout.trim()).toContain('portainer/portainer-ce')
    await expectStackRemoved(id, 'Portainer', '/opt/portainer', 'nx-portainer', 'portainer_')
    await freePorts([9443])
  }, 600000)

  it('installe Grafana réellement, vérifie la santé, la connexion administrateur puis le désinstalle', async () => {
    const params = { port: '3000', admin_user: 'nxadmin', admin_password: 'GrafanaPass_2026' }
    const { id, done } = await deployAndWait('grafana', 'latest', params, 540000)
    grafanaId = id
    expect(done.result.url).toBe(`http://${HOST}:3000`)
    expect(done.result.adminUrl).toBe(`http://${HOST}:3000/login`)
    expect(done.result.username).toBe('nxadmin')
    expect(done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    const health = await execVps(vpsId, "curl -fsS --max-time 15 http://127.0.0.1:3000/api/health || true")
    expect(health.stdout).toMatch(/"database"\s*:\s*"ok"/)
    const login = await execVps(vpsId, "curl -s --max-time 15 -u nxadmin:GrafanaPass_2026 http://127.0.0.1:3000/api/user || true")
    expect(login.stdout).toMatch(/"login"\s*:\s*"nxadmin"/)
    expect(logsText(id)).not.toContain('GrafanaPass_2026')
    await expectStackRemoved(id, 'Grafana', '/opt/grafana', 'nx-grafana')
    await freePorts([3000])
  }, 600000)

  it('installe Prometheus réellement, vérifie l’API puis le désinstalle', async () => {
    const params = { port: '9090' }
    const { id, done } = await deployAndWait('prometheus', 'latest', params, 480000)
    prometheusId = id
    expect(done.result.url).toBe(`http://${HOST}:9090`)
    expect(done.result.adminUrl).toBe(`http://${HOST}:9090/targets`)
    expect(done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    const ready = await execVps(vpsId, "curl -fsS --max-time 15 http://127.0.0.1:9090/-/ready || true")
    expect(ready.stdout).toContain('Ready')
    const config = await execVps(vpsId, "curl -fsS --max-time 15 http://127.0.0.1:9090/api/v1/status/config | grep -c 'job_name: prometheus' || true")
    expect(config.stdout.trim()).toBe('1')
    expect(logsText(id)).toMatch(/Prometheus est prêt/)
    await expectStackRemoved(id, 'Prometheus', '/opt/prometheus', 'nx-prometheus')
    await freePorts([9090])
  }, 540000)

  it('installe Nginx Proxy Manager réellement (ports personnalisés, compte admin créé au démarrage), vérifie l’API puis le désinstalle', async () => {
    // Non-default ports keep this test independent from a web server that may already listen on 80/443.
    const params = {
      http_port: '8080',
      https_port: '8443',
      admin_port: '8181',
      data_dir: '/opt/nginx-proxy-manager',
      admin_email: 'admin@example.org',
      admin_password: 'NpmAdminPass_Test'
    }
    const { id, done } = await deployAndWait('nginx-proxy-manager', 'latest', params, 600000)
    npmId = id
    expect(done.result.url).toBe(`http://${HOST}:8181`)
    expect(done.result.username).toBe('admin@example.org')
    await expectService(id, 'docker', true)
    const http = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:8181/ || true")
    expect(['200', '301', '302', '303', '307', '308']).toContain(http.stdout.trim())
    const envPerms = await execVps(vpsId, "stat -c '%a' /opt/nginx-proxy-manager/.env")
    expect(envPerms.stdout.trim()).toBe('600')
    // Mapped HTTP and HTTPS ports are listening.
    const mapped = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | sed 's/.*://' | sort -u | grep -cE '^(8080|8443)$' || true")
    expect(mapped.stdout.trim()).toBe('2')
    // The API reports setup=true (admin account exists) and the image version.
    const status = await execVps(
      vpsId,
      `for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do OUT=$(curl -s --max-time 5 http://127.0.0.1:8181/api/ || true); echo "$OUT" | grep -q '"setup":true' && break; sleep 3; done; echo "$OUT"`
    )
    expect(status.stdout).toContain('"status":"OK"')
    expect(status.stdout).toContain('"setup":true')
    expect(status.stdout).toMatch(/"version":\{"major":\d+/)
    // The admin account chosen in the form can log in and get a token.
    const token = await execVps(
      vpsId,
      `for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do OUT=$(curl -s --max-time 5 -X POST http://127.0.0.1:8181/api/tokens -H 'Content-Type: application/json' -d '{"identity":"admin@example.org","secret":"NpmAdminPass_Test"}' || true); echo "$OUT" | grep -q '"token"' && break; sleep 2; done; echo "$OUT" | grep -c '"token"' || true`
    )
    expect(token.stdout.trim()).toBe('1')
    // The former default account (removed from the official image) is refused.
    const oldDefault = await execVps(vpsId, `curl -s --max-time 10 -X POST http://127.0.0.1:8181/api/tokens -H 'Content-Type: application/json' -d '{"identity":"admin@example.com","secret":"changeme"}' || true`)
    expect(oldDefault.stdout).not.toContain('"token"')
    expect(logsText(id)).not.toContain('NpmAdminPass_Test')
    // The vendor image prints the initial password in its own container log at first boot:
    // service logs returned by the app must be redacted too.
    const svcLogs = await services.getServiceLogs(id)
    expect(svcLogs).not.toBe('Aucun journal disponible.')
    expect(svcLogs).not.toContain('NpmAdminPass_Test')
    await expectStackRemoved(id, 'Nginx Proxy Manager', '/opt/nginx-proxy-manager', 'nx-nginx-proxy-manager')
    await freePorts([8080, 8443, 8181])
  }, 660000)

  it('installe phpMyAdmin réellement sans SSL (Nginx, PHP-FPM, MariaDB locale), vérifie l’authentification HTTP puis le désinstalle', async () => {
    // A previous run of this file leaves Nginx (and phpMyAdmin) installed on the test VPS.
    // Stop it so port 80 is free for the preflight; the installer starts Nginx again.
    const nginxState = await execVps(vpsId, 'systemctl is-active nginx 2>/dev/null || true')
    if (nginxState.stdout.trim() === 'active') {
      await execVps(vpsId, 'systemctl stop nginx')
      await new Promise((r) => setTimeout(r, 1500))
    }
    const versions = await getInstaller('phpmyadmin').getAvailableVersions()
    const version = versions[0]?.value ?? ''
    expect(version).toMatch(/^5\.\d+\.\d+$/)
    const params = {
      domain: 'pma.example.com',
      ssl: 'false',
      ssl_email: '',
      db_mode: 'local',
      db_host: '127.0.0.1',
      db_port: '3306',
      web_user: 'pmaadmin',
      web_password: 'PmaWebPass_Test',
      allowed_ips: ''
    }
    const { id, done } = await deployAndWait('phpmyadmin', version, params, 720000)
    phpMyAdminId = id
    expect(done.result.url).toBe('http://pma.example.com')
    expect(done.result.adminUrl).toBe('http://pma.example.com')
    expect(done.result.username).toBe('pmaadmin')
    expect(done.result.version).toBe(version)
    await expectService(id, 'systemd', true)
    // Without credentials, HTTP Basic answers 401.
    const noAuth = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H 'Host: pma.example.com' http://127.0.0.1/ || true")
    expect(noAuth.stdout.trim()).toBe('401')
    // With the HTTP credentials, phpMyAdmin's PHP login page is served.
    const auth = await execVps(
      vpsId,
      "curl -s -u pmaadmin:PmaWebPass_Test -H 'Host: pma.example.com' -o /tmp/nx-pma-check.html -w '%{http_code}' --max-time 20 http://127.0.0.1/; echo; grep -ci 'phpMyAdmin' /tmp/nx-pma-check.html; rm -f /tmp/nx-pma-check.html"
    )
    const [code, matches] = auth.stdout.trim().split('\n').map((l) => l.trim())
    expect(code).toBe('200')
    expect(Number(matches)).toBeGreaterThan(0)
    const perms = await execVps(vpsId, "stat -c '%a' /etc/nginx/.htpasswd-pma && ls /usr/share/phpmyadmin/index.php")
    expect(perms.stdout.split('\n')[0].trim()).toBe('640')
    expect(perms.stdout).toContain('/usr/share/phpmyadmin/index.php')
    const servicesActive = await execVps(vpsId, `systemctl is-active nginx "php$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')-fpm" 2>/dev/null | tr '\\n' ',' || true`)
    expect(servicesActive.stdout).toMatch(/active,active/)
    expect(logsText(id)).not.toContain('PmaWebPass_Test')
    await services.uninstallService(id)
    expect((await services.listServices()).some((s) => s.installationId === id)).toBe(false)
    const gone = await execVps(vpsId, 'test ! -e /usr/share/phpmyadmin/index.php && test ! -e /etc/nginx/sites-enabled/nx-phpmyadmin.conf && echo clean || echo present')
    expect(gone.stdout.trim()).toBe('clean')
    const nginxStillActive = await execVps(vpsId, 'systemctl is-active nginx 2>/dev/null || true')
    expect(nginxStillActive.stdout.trim()).toBe('active')
  }, 780000)

  it('installe Nginx sur le VPS (déjà présent après phpMyAdmin), vérifie la version puis le désinstalle', async () => {
    const pre = await engine.runPreflight({ softwareId: 'nginx', vpsId, version: 'distro', params: {} })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    const started = await engine.startDeployments({ softwareId: 'nginx', vpsIds: [vpsId], version: 'distro', params: {}, simulate: false })
    nginxId = started[0].id
    const done = await waitInstallation(nginxId, 300000)
    expect(done.status, `${done.error} — ${tailLogs(nginxId)}`).toBe('success')
    expect(done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(nginxId, 'systemd', true)
    const ver = await execVps(vpsId, 'nginx -v 2>&1')
    expect(ver.stdout).toContain('nginx/')
    const conf = await execVps(vpsId, 'nginx -t 2>&1')
    expect(conf.stdout + conf.stderr).toMatch(/syntax is ok/)
    await services.uninstallService(nginxId)
    expect((await services.listServices()).some((s) => s.installationId === nginxId)).toBe(false)
    const gone = await execVps(vpsId, 'command -v nginx >/dev/null 2>&1 && echo present || echo clean')
    expect(gone.stdout.trim()).toBe('clean')
  }, 330000)

  it('crée, vérifie, télécharge par SFTP et supprime une vraie sauvegarde (configurations + dump SQL)', async () => {
    const created = await backups.createBackup({ vpsId, label: 'Test live', includes: ['etc', 'www', 'databases'] })
    expect(created.status).toBe('created')
    expect(created.remotePath).toMatch(BACKUP_ARCHIVE_PATH_RE)
    expect(created.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(created.sizeBytes).toBeGreaterThan(1000)
    expect(created.localPath).toBe('')
    expect(created.includes).toEqual(['etc', 'www', 'databases'])

    // The archive really contains /etc, /var/www and the compressed MariaDB dump.
    const listing = await execVps(vpsId, `tar -tzf '${created.remotePath}' 2>/dev/null | grep -E '^(etc/passwd|\\./databases\\.sql\\.gz)$' | sort | tr '\\n' ' '`)
    expect(listing.stdout).toContain('etc/passwd')
    expect(listing.stdout).toContain('./databases.sql.gz')

    // Remote integrity check before download.
    const onVps = await backups.verifyBackup(created.id)
    expect(onVps.status).toBe('verified')
    expect(onVps.note).toMatch(/sur le VPS/)

    // Real SFTP download to the local backups directory, with SHA-256 verification.
    const downloaded = await backups.downloadBackup(created.id)
    expect(downloaded.status).toBe('downloaded')
    expect(downloaded.localPath).toBe(path.join(backupsDir, path.basename(created.remotePath)))
    expect(fs.existsSync(downloaded.localPath)).toBe(true)
    const localSha = crypto.createHash('sha256').update(fs.readFileSync(downloaded.localPath)).digest('hex')
    expect(localSha).toBe(created.sha256)
    expect(fs.statSync(downloaded.localPath).size).toBe(created.sizeBytes)
    expect(downloaded.note).toMatch(/empreinte SHA-256 vérifiée/)

    // Integrity check on the VPS and on the local copy.
    const both = await backups.verifyBackup(created.id)
    expect(both.status).toBe('verified')
    expect(both.note).toMatch(/VPS et sur la copie locale/)

    // Removing the backup deletes the remote archive, the local file and the record.
    await backups.removeBackup(created.id)
    expect(backups.listBackups().some((b) => b.id === created.id)).toBe(false)
    expect(fs.existsSync(downloaded.localPath)).toBe(false)
    const gone = await execVps(vpsId, `test ! -e '${created.remotePath}' && echo clean || echo present`)
    expect(gone.stdout.trim()).toBe('clean')
  }, 240000)

  it('ne stocke aucun secret en clair dans les journaux des installations', () => {
    const ids = [portainerId, grafanaId, prometheusId, npmId, phpMyAdminId, nginxId].filter(Boolean)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      const all = logsText(id)
      expect(all).not.toContain(PASSWORD)
      expect(all).not.toContain('GrafanaPass_2026')
      expect(all).not.toContain('NpmAdminPass_Test')
      expect(all).not.toContain('PmaWebPass_Test')
      expect(all).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)
    }
  })
})

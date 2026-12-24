// Live integration test #7 against a REAL, disposable Debian 12/13 or Ubuntu 22.04/24.04/26.04 target (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set (and a public domain is available: NX_LIVE_DOMAIN,
// or an IPv4 target that resolves through sslip.io).
// It runs the real application code (SSH, deployment engine, Pterodactyl installer, services) without mocks for
// SSH or the network. It installs Pterodactyl 1.x for real in domain + HTTP mode, removes the /assets/ Nginx block
// to reproduce a panel installed before this release, then updates the panel in one click from the Services layer
// to the latest official stable release (1.x → 2.x official “Upgrading From 1.x” procedure).
// It checks the pre-update backup archive (database dump, .env, panel files), the preserved configuration and data,
// the Nginx /assets/ block added during the upgrade, the old /var/www/pterodactyl-1.x copy, service restarts,
// the detected version and external HTTP access. Finally it uninstalls Pterodactyl and removes the test backup.
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_UPDATE_FROM=v1.15.3 \
//     npx vitest run tests/live-pterodactyl-update.test.ts
// Optional variables: NX_LIVE_DOMAIN (default: <ip-with-dashes>.sslip.io for an IPv4 target),
// NX_PTERO_UPDATE_FROM (default: v1.15.3).
import dns from 'node:dns/promises'
import http from 'node:http'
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
import { shellSingleQuote, validateDomain } from '../src/shared/validators'
import {
  LIVE_HOST as HOST,
  LIVE_PORT as PORT,
  LIVE_USER as USER,
  LIVE_PASS as PASSWORD,
  liveWhen,
  createLiveContext,
  setupLiveDatabase,
  closeLiveContext,
  logsText,
  waitInstallation,
  type LiveContext
} from './helpers/liveHarness'

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/
const FROM_VERSION = (process.env.NX_PTERO_UPDATE_FROM ?? 'v1.15.3').trim()
const DOMAIN =
  (process.env.NX_LIVE_DOMAIN ?? '').trim() || (IPV4_RE.test(HOST) ? `${HOST.replace(/\./g, '-')}.sslip.io` : '')
const liveDomain = liveWhen(DOMAIN !== '' && validateDomain(DOMAIN) === null && /^v\d+\.\d+\.\d+$/.test(FROM_VERSION))

const ADMIN_EMAIL = 'admin@nx-test.com'
const ADMIN_USERNAME = 'nxadmin'
const ADMIN_PASSWORD = 'PteroAdmin_2026'
const DB_PASSWORD = 'PteroDb_2026'

const params = {
  access_mode: 'domain',
  domain: DOMAIN,
  ssl: 'false',
  ssl_email: '',
  admin_email: ADMIN_EMAIL,
  admin_username: ADMIN_USERNAME,
  admin_first_name: 'Alex',
  admin_last_name: 'Martin',
  admin_password: ADMIN_PASSWORD,
  db_password: DB_PASSWORD
}

let ctx: LiveContext | undefined
let vpsId = ''
let installId = ''
let targetVersion = ''
let archivePath = ''
let appKeyBefore = ''
let saltBefore = ''
let adminHashBefore = ''
let tablesBefore = 0
let migrationsBefore = 0

interface HttpResult {
  status: number
  body: string
  contentType: string
}

function fetchHttp(url: string): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 30000, agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, contentType: String(res.headers['content-type'] ?? '') }))
    })
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout HTTP : ${url}`))
    })
    req.on('error', reject)
  })
}

async function remoteVersion(dir: string): Promise<string> {
  const res = await execVps(vpsId, `grep -m1 "'version'" ${dir}/config/app.php`)
  expect(res.code, res.stderr).toBe(0)
  const match = /'version'\s*=>\s*'([^']+)'/.exec(res.stdout)
  return match?.[1] ?? ''
}

async function cleanupUpgradeArtifacts(): Promise<void> {
  if (!vpsId) return
  await execVps(
    vpsId,
    `rm -rf /var/www/pterodactyl-1.x /var/www/pterodactyl-1.x-* /var/www/pterodactyl-2.0
rm -f /var/backups/nx-utilitaire/pterodactyl-panel-* /var/backups/nx-utilitaire/pterodactyl-panel-last-backup.txt
rmdir /var/backups/nx-utilitaire 2>/dev/null || true`,
    { timeoutMs: 60000 }
  ).catch(() => undefined)
}

liveDomain('Cible Linux réelle — mise à jour en un clic de Pterodactyl Panel', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-ptero-update-')
    await setupLiveDatabase(ctx, 'Debian Pterodactyl mise à jour')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    if (installId) {
      try {
        const row = engine.getInstallationRow(installId)
        const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean }
        if (!meta.uninstalled && row.status === 'success') await services.uninstallService(installId)
      } catch {
        // best effort only
      }
    }
    await cleanupUpgradeArtifacts()
    if (ctx) await closeLiveContext(ctx)
  })

  it('se connecte à la cible prise en charge, résout le domaine et valide le préflight', async () => {
    const resolved = await dns.lookup(DOMAIN, { all: true })
    expect(resolved.length).toBeGreaterThan(0)
    if (IPV4_RE.test(HOST)) expect(resolved.some((a) => a.family === 4 && a.address === HOST)).toBe(true)

    const res = await vpsService.testConnection({ host: HOST, port: PORT, username: USER, authType: 'password', password: PASSWORD })
    expect(res.ok, res.message).toBe(true)
    expect(['debian', 'ubuntu']).toContain(res.info?.osId)
    if (res.info?.osId === 'debian') expect(['12', '13']).toContain(res.info?.osVersion)
    else expect(['22.04', '24.04', '26.04']).toContain(res.info?.osVersion)

    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')

    const pre = await engine.runPreflight({ softwareId: 'pterodactyl', vpsId, version: FROM_VERSION, params })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    expect(pre.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
  }, 120000)

  it('installe Pterodactyl 1.x en domaine HTTP et reproduit une configuration Nginx sans bloc /assets/', async () => {
    // Base de test jetable : repart d’une base « panel » vide pour installer la version 1.x proprement.
    await execVps(vpsId, 'mariadb -e "DROP DATABASE IF EXISTS panel;"', { timeoutMs: 60000 })
    const started = await engine.startDeployments({ softwareId: 'pterodactyl', vpsIds: [vpsId], version: FROM_VERSION, params, simulate: false })
    expect(started).toHaveLength(1)
    installId = started[0].id
    const done = await waitInstallation(installId, 660000)
    expect(done.status, `${done.error} — ${logsText(installId).slice(-2000)}`).toBe('success')
    expect(done.result.url).toBe(`http://${DOMAIN}`)
    expect(done.result.adminUrl).toBe(`http://${DOMAIN}/admin`)
    expect(done.result.version).toBe(FROM_VERSION)

    const installLogs = logsText(installId)
    expect(installLogs).toContain('Installation des dépendances')
    expect(installLogs).not.toContain(ADMIN_PASSWORD)
    expect(installLogs).not.toContain(DB_PASSWORD)
    expect(installLogs).not.toContain(PASSWORD)

    expect(await remoteVersion('/var/www/pterodactyl')).toBe(FROM_VERSION.replace(/^v/, ''))
    const units = await execVps(vpsId, 'systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq | paste -sd, -')
    expect(units.stdout.trim()).toBe('active,active,active,active,active')

    const envInfo = await execVps(
      vpsId,
      `stat -c '%a %U' /var/www/pterodactyl/.env && grep '^APP_KEY=' /var/www/pterodactyl/.env && grep '^HASHIDS_SALT=' /var/www/pterodactyl/.env`
    )
    const envLines = envInfo.stdout.trim().split('\n')
    expect(envLines[0]).toBe('640 www-data')
    appKeyBefore = envLines.find((l) => l.startsWith('APP_KEY=')) ?? ''
    saltBefore = envLines.find((l) => l.startsWith('HASHIDS_SALT=')) ?? ''
    expect(appKeyBefore).toMatch(/^APP_KEY=base64:/)
    expect(saltBefore).toMatch(/^HASHIDS_SALT=.+/)

    const counts = await execVps(
      vpsId,
      `mariadb -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='panel'), (SELECT COUNT(*) FROM panel.migrations), (SELECT COUNT(*) FROM panel.users WHERE email='${ADMIN_EMAIL}' AND root_admin=1);"`
    )
    const [tables, migrations, admins] = counts.stdout.trim().split(/\s+/).map(Number)
    expect(tables).toBeGreaterThanOrEqual(30)
    expect(migrations).toBeGreaterThan(0)
    expect(admins).toBe(1)
    tablesBefore = tables
    migrationsBefore = migrations
    const hash = await execVps(vpsId, `mariadb -N -B -e "SELECT password FROM panel.users WHERE email='${ADMIN_EMAIL}';"`)
    adminHashBefore = hash.stdout.trim()
    expect(adminHashBefore).toMatch(/^\$2[aby]\$/)

    const page = await fetchHttp(`http://${DOMAIN}/`)
    expect(page.status).toBe(200)
    expect(page.body).toMatch(/pterodactyl/i)

    const blockCount = await execVps(vpsId, `grep -c 'location ^~ /assets/' /etc/nginx/sites-available/pterodactyl.conf`)
    expect(blockCount.stdout.trim()).toBe('1')

    // Panneau installé avant cette version : le bloc /assets/ n’existait pas encore dans Nginx.
    const removed = await execVps(
      vpsId,
      `sed -i '/^    location .*\\/assets\\/ {$/,/^    }$/d' /etc/nginx/sites-available/pterodactyl.conf && nginx -t >/dev/null 2>&1 && systemctl reload nginx && if grep -q 'location ^~ /assets/' /etc/nginx/sites-available/pterodactyl.conf; then echo STILL; else echo REMOVED; fi`
    )
    expect(removed.stdout).toContain('REMOVED')
    const oldPage = await fetchHttp(`http://${DOMAIN}/`)
    expect(oldPage.status).toBe(200)
    expect(oldPage.body).toMatch(/pterodactyl/i)
  }, 720000)

  it('met à jour le panel en un clic vers la dernière version stable avec sauvegarde, validation et vérification', async () => {
    const list = await services.listServices()
    const before = list.find((s) => s.installationId === installId)
    expect(before, JSON.stringify(list)).toBeDefined()
    expect(before!.installedVersion).toBe(FROM_VERSION)
    expect(before!.status).toBe('running')
    expect(before!.updatable).toBe(true)
    expect(before!.updateKind).toBe('version')

    const checked = (await services.checkServiceUpdates()).find((s) => s.installationId === installId)!
    expect(checked.installedVersion).toBe(FROM_VERSION)
    expect(checked.updateError).toBeUndefined()
    expect(checked.updateAvailable, JSON.stringify(checked)).toBe(true)
    targetVersion = checked.latestVersion ?? ''
    expect(targetVersion).toMatch(/^v\d+\.\d+\.\d+$/)
    expect(targetVersion).not.toBe(FROM_VERSION)
    expect(targetVersion).toMatch(/^v2\./)
    const targetNumeric = targetVersion.replace(/^v/, '')
    const fromNumeric = FROM_VERSION.replace(/^v/, '')

    const updated = await services.updateService(installId)
    expect(updated.installedVersion).toBe(targetVersion)
    expect(updated.latestVersion).toBe(targetVersion)
    expect(updated.updateAvailable).toBe(false)
    expect(updated.updateError).toBeUndefined()
    expect(updated.updatedAt).toBeTruthy()
    expect(updated.updatable).toBe(true)
    expect(updated.updateKind).toBe('version')
    expect(updated.status).toBe('running')

    const row = engine.getInstallationRow(installId)
    expect(row.version).toBe(targetVersion)
    expect((JSON.parse(row.result_json) as { version?: string }).version).toBe(targetVersion)
    expect(JSON.parse(row.meta_json).updatedAt).toBe(updated.updatedAt)
    expect(engine.getInstallation(installId).result.version).toBe(targetVersion)

    const logs = logsText(installId)
    expect(logs).toContain(`Archive officielle Pterodactyl ${targetNumeric} validée`)
    expect(logs).toContain('Nouveau répertoire /var/www/pterodactyl-2.0 prêt')
    expect(logs).toContain('Bloc Nginx /assets/ ajouté')
    expect(logs).toContain(`Pterodactyl ${targetNumeric} installé dans /var/www/pterodactyl ; fichiers 1.x conservés dans /var/www/pterodactyl-1.x.`)
    expect(logs).toContain(`Pterodactyl ${targetNumeric} vérifié après redémarrage`)
    expect(logs).toContain('Sauvegarde Pterodactyl vérifiée')
    expect(logs).not.toContain(ADMIN_PASSWORD)
    expect(logs).not.toContain(DB_PASSWORD)
    expect(logs).not.toContain(PASSWORD)
    const backupMatch = /Sauvegarde Pterodactyl créée : (\/var\/backups\/nx-utilitaire\/pterodactyl-panel-[0-9-]+\.tar\.gz)/.exec(logs)
    expect(backupMatch, logs.slice(-1500)).toBeTruthy()
    archivePath = backupMatch![1]

    // Versions déployées et copies conservées.
    expect(await remoteVersion('/var/www/pterodactyl')).toBe(targetNumeric)
    expect(await remoteVersion('/var/www/pterodactyl-1.x')).toBe(fromNumeric)
    const structure = await execVps(
      vpsId,
      `test -f /var/www/pterodactyl/artisan && test -f /var/www/pterodactyl-1.x/.env && test ! -d /var/www/pterodactyl-2.0 && test ! -f /var/www/pterodactyl/storage/framework/down && echo STRUCT_OK`
    )
    expect(structure.stdout).toContain('STRUCT_OK')

    // Configuration conservée à l’identique (.env).
    const envAfter = await execVps(
      vpsId,
      `stat -c '%a %U' /var/www/pterodactyl/.env && grep '^APP_KEY=' /var/www/pterodactyl/.env && grep '^HASHIDS_SALT=' /var/www/pterodactyl/.env`
    )
    const envLinesAfter = envAfter.stdout.trim().split('\n')
    expect(envLinesAfter[0]).toBe('640 www-data')
    expect(envLinesAfter.find((l) => l.startsWith('APP_KEY='))).toBe(appKeyBefore)
    expect(envLinesAfter.find((l) => l.startsWith('HASHIDS_SALT='))).toBe(saltBefore)

    // Données conservées : compte administrateur, mot de passe et tables.
    const counts = await execVps(
      vpsId,
      `mariadb -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='panel'), (SELECT COUNT(*) FROM panel.migrations), (SELECT COUNT(*) FROM panel.users WHERE email='${ADMIN_EMAIL}' AND root_admin=1);"`
    )
    const [tables, migrations, admins] = counts.stdout.trim().split(/\s+/).map(Number)
    expect(tables).toBeGreaterThanOrEqual(tablesBefore)
    expect(migrations).toBeGreaterThanOrEqual(migrationsBefore)
    expect(admins).toBe(1)
    const hash = await execVps(vpsId, `mariadb -N -B -e "SELECT password FROM panel.users WHERE email='${ADMIN_EMAIL}';"`)
    expect(hash.stdout.trim()).toBe(adminHashBefore)

    // Services redémarrés, Nginx valide avec le bloc /assets/ réajouté, cron présent.
    const units = await execVps(vpsId, 'systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq | paste -sd, -')
    expect(units.stdout.trim()).toBe('active,active,active,active,active')
    const pteroq = await execVps(vpsId, 'systemctl is-enabled pteroq.service')
    expect(pteroq.stdout.trim()).toBe('enabled')
    const nginxTest = await execVps(vpsId, 'nginx -t 2>&1')
    expect(nginxTest.stdout).toContain('syntax is ok')
    const nginxInfo = await execVps(
      vpsId,
      `grep -c 'location ^~ /assets/' /etc/nginx/sites-available/pterodactyl.conf; grep -F 'try_files $uri =404;' /etc/nginx/sites-available/pterodactyl.conf | head -n 1; test -f /etc/cron.d/pterodactyl && echo CRON_OK`
    )
    expect(nginxInfo.stdout.trim().split('\n')[0]).toBe('1')
    expect(nginxInfo.stdout).toContain('try_files $uri =404;')
    expect(nginxInfo.stdout).toContain('CRON_OK')

    // Sauvegarde complète : permissions, dump SQL, .env et fichiers 1.x.
    const archiveQ = shellSingleQuote(archivePath)
    const backup = await execVps(
      vpsId,
      `set -e
stat -c '%a' /var/backups/nx-utilitaire
stat -c '%a' ${archiveQ}
tar -tzf ${archiveQ}
TMP=$(mktemp -d)
tar -xzf ${archiveQ} -C "$TMP" panel.sql panel.env panel-files.tar.gz
grep -q 'CREATE TABLE' "$TMP/panel.sql" && echo SQL_OK
grep -q '${ADMIN_EMAIL}' "$TMP/panel.sql" && echo ADMIN_IN_DUMP
grep -q '^APP_KEY=base64:' "$TMP/panel.env" && echo ENV_OK
CUR_KEY=$(grep '^APP_KEY=' /var/www/pterodactyl/.env)
BAK_KEY=$(grep '^APP_KEY=' "$TMP/panel.env")
[ "$CUR_KEY" = "$BAK_KEY" ] && echo KEY_MATCH
mkdir "$TMP/files"
tar -xzf "$TMP/panel-files.tar.gz" -C "$TMP/files"
test -f "$TMP/files/artisan" && echo FILES_OK
grep -m1 "'version'" "$TMP/files/config/app.php"
rm -rf "$TMP"`,
      { timeoutMs: 120000 }
    )
    expect(backup.code, backup.stderr).toBe(0)
    const backupLines = backup.stdout.trim().split('\n')
    expect(backupLines[0].trim()).toBe('700')
    expect(backupLines[1].trim()).toBe('600')
    expect(backup.stdout).toContain('panel.sql')
    expect(backup.stdout).toContain('panel.env')
    expect(backup.stdout).toContain('panel-files.tar.gz')
    expect(backup.stdout).toContain('SQL_OK')
    expect(backup.stdout).toContain('ADMIN_IN_DUMP')
    expect(backup.stdout).toContain('ENV_OK')
    expect(backup.stdout).toContain('KEY_MATCH')
    expect(backup.stdout).toContain('FILES_OK')
    expect(backup.stdout).toContain(`'version' => '${fromNumeric}'`)

    // Accès web réel après redémarrage (page 2.x et fichiers statiques /assets/).
    const page = await fetchHttp(`http://${DOMAIN}/`)
    expect(page.status).toBe(200)
    expect(page.body).toMatch(/pterodactyl/i)
    const assetMatch = /\/assets\/[A-Za-z0-9_./-]+\.(?:js|css)/.exec(page.body)
    expect(assetMatch, `aucune référence /assets/ dans la page 2.x (${page.body.slice(0, 300)})`).toBeTruthy()
    if (assetMatch) {
      const asset = await fetchHttp(`http://${DOMAIN}${assetMatch[0]}`)
      expect(asset.status).toBe(200)
      expect(asset.contentType).not.toMatch(/text\/html/)
    }

    const status = await services.getServiceStatus(installId)
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBe(targetVersion)
    expect(status.detail).toContain('pteroq')

    // Désinstallation par le flux réel : le panel et la copie 1.x disparaissent, la base et les sauvegardes restent.
    await services.uninstallService(installId)
    const after = await execVps(
      vpsId,
      `for p in /var/www/pterodactyl /var/www/pterodactyl-1.x /var/www/pterodactyl-2.0 /etc/systemd/system/pteroq.service /etc/cron.d/pterodactyl /etc/nginx/sites-available/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf; do
  if [ -e "$p" ]; then echo "RESTE:$p"; fi
done
echo "UNITS=$(systemctl is-active nginx php8.3-fpm mariadb redis-server 2>/dev/null | tr '\\n' ',' || true)"
echo "PTEROQ=$(systemctl is-active pteroq.service 2>/dev/null || true)"
echo "DB=$(mariadb -N -B -e "SHOW DATABASES LIKE 'panel';" 2>/dev/null || true)"
echo "BACKUP=$(test -f ${archiveQ} && echo present || echo absent)"`,
      { timeoutMs: 180000 }
    )
    expect(after.stdout).not.toContain('RESTE:')
    expect(after.stdout).toContain('UNITS=active,active,active,active,')
    expect(after.stdout).toMatch(/PTEROQ=(inactive|unknown)/)
    expect(after.stdout).toContain('DB=panel')
    expect(after.stdout).toContain('BACKUP=present')

    await cleanupUpgradeArtifacts()
    const cleaned = await execVps(vpsId, 'test ! -e /var/backups/nx-utilitaire && echo CLEAN')
    expect(cleaned.stdout).toContain('CLEAN')
  }, 900000)
})

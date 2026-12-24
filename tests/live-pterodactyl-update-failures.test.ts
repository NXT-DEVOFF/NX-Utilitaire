// Live integration test #8 against a REAL, disposable Debian 12/13 or Ubuntu 22.04/24.04/26.04 target (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set (and a public domain is available: NX_LIVE_DOMAIN,
// or an IPv4 target that resolves through sslip.io).
// It installs Pterodactyl 1.x for real in domain + HTTP mode, then checks the two real failure paths of the
// one-click update from Services:
//   1. migration failure: a SQL trigger rejects inserts into the migrations table. The update must fail,
//      restore the database and the 1.x files from the backup, keep the old recorded version and put the
//      panel back online.
//   2. restart failure: the pteroq unit is temporarily broken (ExecStartPre=/bin/false). After the migration
//      and directory switch, the restart step must detect the failure and automatically restore the 1.x
//      files and database from the backup; the recorded version must stay unchanged. The unit is repaired
//      afterwards and the old panel is checked online again.
// Each failed attempt must leave a valid backup archive. Finally the test uninstalls Pterodactyl through the
// application and removes the test backups.
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_UPDATE_FROM=v1.15.3 \
//     npx vitest run tests/live-pterodactyl-update-failures.test.ts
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
const PTEROQ_UNIT = '/etc/systemd/system/pteroq.service'
const PTEROQ_BACKUP = '/etc/systemd/system/pteroq.service.nx-live-bak'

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
let archivePath = ''
let envBefore: { modeOwner: string; appKey: string; salt: string }
let dbBefore: DbSnapshot

interface HttpResult {
  status: number
  body: string
}

interface DbSnapshot {
  tables: number
  migrations: number
  admins: number
  hash: string
}

interface BackupInfo {
  path: string
  dirMode: string
  mode: string
  entries: string[]
}

function fetchHttp(url: string): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 30000, agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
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

async function envSnapshot(): Promise<{ modeOwner: string; appKey: string; salt: string }> {
  const res = await execVps(
    vpsId,
    `stat -c '%a %U' /var/www/pterodactyl/.env && grep '^APP_KEY=' /var/www/pterodactyl/.env && grep '^HASHIDS_SALT=' /var/www/pterodactyl/.env`
  )
  expect(res.code, res.stderr).toBe(0)
  const lines = res.stdout.trim().split('\n')
  return {
    modeOwner: lines[0] ?? '',
    appKey: lines.find((l) => l.startsWith('APP_KEY=')) ?? '',
    salt: lines.find((l) => l.startsWith('HASHIDS_SALT=')) ?? ''
  }
}

async function dbSnapshot(): Promise<DbSnapshot> {
  const res = await execVps(
    vpsId,
    `mariadb -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='panel'), (SELECT COUNT(*) FROM panel.migrations), (SELECT COUNT(*) FROM panel.users WHERE email='${ADMIN_EMAIL}' AND root_admin=1);" && mariadb -N -B -e "SELECT password FROM panel.users WHERE email='${ADMIN_EMAIL}';"`
  )
  expect(res.code, res.stderr).toBe(0)
  const [counts, hash] = res.stdout.trim().split('\n')
  const [tables, migrations, admins] = counts.trim().split(/\s+/).map(Number)
  return { tables, migrations, admins, hash: hash.trim() }
}

async function expectPanelHealthy(): Promise<void> {
  const units = await execVps(vpsId, 'systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq | paste -sd, -')
  expect(units.stdout.trim()).toBe('active,active,active,active,active')
  const nginx = await execVps(vpsId, 'nginx -t 2>&1')
  expect(nginx.stdout).toContain('syntax is ok')
  const up = await execVps(vpsId, 'test ! -f /var/www/pterodactyl/storage/framework/down && echo UP')
  expect(up.stdout).toContain('UP')
  const page = await fetchHttp(`http://${DOMAIN}/`)
  expect(page.status).toBe(200)
  expect(page.body).toMatch(/pterodactyl/i)
  const artisan = await execVps(vpsId, 'cd /var/www/pterodactyl && runuser -u www-data -- php8.3 artisan --version')
  expect(artisan.code, artisan.stderr).toBe(0)
  expect(artisan.stdout).toMatch(/Laravel Framework/)
}

async function readLatestBackup(): Promise<BackupInfo> {
  const res = await execVps(
    vpsId,
    `set -e
ARCHIVE=$(cat /var/backups/nx-utilitaire/pterodactyl-panel-last-backup.txt)
test -n "$ARCHIVE"
test -s "$ARCHIVE"
echo "ARCHIVE=$ARCHIVE"
stat -c 'DIRMODE=%a' /var/backups/nx-utilitaire
stat -c 'MODE=%a' "$ARCHIVE"
tar -tzf "$ARCHIVE" | sed 's/^/ENTRY=/'`,
    { timeoutMs: 60000 }
  )
  expect(res.code, res.stderr).toBe(0)
  const lines = res.stdout.trim().split('\n')
  const value = (prefix: string): string => lines.find((l) => l.startsWith(prefix))?.slice(prefix.length) ?? ''
  return {
    path: value('ARCHIVE='),
    dirMode: value('DIRMODE='),
    mode: value('MODE='),
    entries: lines.filter((l) => l.startsWith('ENTRY=')).map((l) => l.slice('ENTRY='.length))
  }
}

async function cleanupUpgradeArtifacts(): Promise<void> {
  if (!vpsId) return
  await execVps(
    vpsId,
    `rm -f ${PTEROQ_BACKUP}
mariadb panel -e "DROP TRIGGER IF EXISTS nx_fail_migration;" 2>/dev/null || true
rm -rf /var/www/pterodactyl-1.x /var/www/pterodactyl-1.x-* /var/www/pterodactyl-2.0 /var/www/nx-ptero-files.* /var/www/nx-ptero-failed-* /tmp/nx-ptero-nginx-bak.* /tmp/nx-ptero-nginx.*
rm -f /var/backups/nx-utilitaire/pterodactyl-panel-* /var/backups/nx-utilitaire/pterodactyl-panel-last-backup.txt
rmdir /var/backups/nx-utilitaire 2>/dev/null || true`,
    { timeoutMs: 60000 }
  ).catch(() => undefined)
}

liveDomain('Cible Linux réelle — échecs réels de migration et de redémarrage lors de la mise à jour Pterodactyl', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-ptero-failures-')
    await setupLiveDatabase(ctx, 'Debian Pterodactyl échecs mise à jour')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    if (vpsId) {
      await execVps(
        vpsId,
        `if [ -f ${PTEROQ_BACKUP} ]; then mv -f ${PTEROQ_BACKUP} ${PTEROQ_UNIT}; systemctl daemon-reload >/dev/null 2>&1 || true; systemctl start pteroq.service >/dev/null 2>&1 || true; fi`,
        { timeoutMs: 60000 }
      ).catch(() => undefined)
    }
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

  it('installe Pterodactyl 1.x en domaine HTTP et enregistre l’état de référence', async () => {
    await execVps(vpsId, 'mariadb -e "DROP DATABASE IF EXISTS panel;"', { timeoutMs: 60000 })

    const started = await engine.startDeployments({ softwareId: 'pterodactyl', vpsIds: [vpsId], version: FROM_VERSION, params, simulate: false })
    expect(started).toHaveLength(1)
    installId = started[0].id
    const done = await waitInstallation(installId, 660000)
    expect(done.status, `${done.error} — ${logsText(installId).slice(-2000)}`).toBe('success')
    expect(done.result.url).toBe(`http://${DOMAIN}`)
    expect(done.result.version).toBe(FROM_VERSION)

    const installLogs = logsText(installId)
    expect(installLogs).toContain('Installation des dépendances')
    expect(installLogs).not.toContain(ADMIN_PASSWORD)
    expect(installLogs).not.toContain(DB_PASSWORD)
    expect(installLogs).not.toContain(PASSWORD)

    expect(await remoteVersion('/var/www/pterodactyl')).toBe(FROM_VERSION.replace(/^v/, ''))
    envBefore = await envSnapshot()
    expect(envBefore.modeOwner).toBe('640 www-data')
    expect(envBefore.appKey).toMatch(/^APP_KEY=base64:/)
    expect(envBefore.salt).toMatch(/^HASHIDS_SALT=.+/)
    dbBefore = await dbSnapshot()
    expect(dbBefore.tables).toBeGreaterThanOrEqual(30)
    expect(dbBefore.migrations).toBeGreaterThan(0)
    expect(dbBefore.admins).toBe(1)
    expect(dbBefore.hash).toMatch(/^\$2[aby]\$/)
    await expectPanelHealthy()
  }, 720000)

  it('échec réel de migration : la base et Pterodactyl 1.x sont restaurés automatiquement', async () => {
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
    const targetVersion = checked.latestVersion ?? ''
    expect(targetVersion).toMatch(/^v2\./)
    const targetNumeric = targetVersion.replace(/^v/, '')
    const fromNumeric = FROM_VERSION.replace(/^v/, '')

    // Injection d’une vraie erreur SQL pendant les migrations : toute insertion dans `migrations` échoue.
    const injected = await execVps(
      vpsId,
      `mariadb panel -e "DROP TRIGGER IF EXISTS nx_fail_migration; CREATE TRIGGER nx_fail_migration BEFORE INSERT ON migrations FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NX_TEST_MIGRATION_FAILURE';" && mariadb -N -B -e "SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='panel' AND trigger_name='nx_fail_migration';"`
    )
    expect(injected.code, injected.stderr).toBe(0)
    expect(injected.stdout.trim()).toBe('1')

    await expect(services.updateService(installId)).rejects.toThrow(/Migration de la base échouée/)

    const logs = logsText(installId)
    expect(logs).toContain(`Archive officielle Pterodactyl ${targetNumeric} validée`)
    expect(logs).toContain('Base « panel » restaurée depuis la sauvegarde.')
    expect(logs).toContain('Migration de la base échouée : Pterodactyl 1.x remis en ligne')
    expect(logs).not.toContain(ADMIN_PASSWORD)
    expect(logs).not.toContain(DB_PASSWORD)
    expect(logs).not.toContain(PASSWORD)

    // La version enregistrée dans NX-UTILITAIRE ne change qu’après une vérification réussie.
    const row = engine.getInstallationRow(installId)
    expect(row.version).toBe(FROM_VERSION)
    expect((JSON.parse(row.result_json) as { version?: string }).version).toBe(FROM_VERSION)
    expect((JSON.parse(row.meta_json) as { updatedAt?: string }).updatedAt).toBeUndefined()
    const status = await services.getServiceStatus(installId)
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBe(FROM_VERSION)

    // Les fichiers 1.x sont restés en place ; aucun répertoire 2.0 ni copie 1.x résiduel.
    expect(await remoteVersion('/var/www/pterodactyl')).toBe(fromNumeric)
    const structure = await execVps(
      vpsId,
      `test ! -e /var/www/pterodactyl-2.0 && test ! -e /var/www/pterodactyl-1.x && test ! -e /var/www/pterodactyl/storage/framework/down && echo STRUCT_OK`
    )
    expect(structure.stdout).toContain('STRUCT_OK')

    // Base restaurée à l’identique (tables, migrations, administrateur et empreinte du mot de passe).
    expect(await dbSnapshot()).toEqual(dbBefore)
    // La sauvegarde contient le trigger injecté (dump complet) : on le retire après vérification.
    await execVps(vpsId, `mariadb panel -e "DROP TRIGGER IF EXISTS nx_fail_migration;"`)
    const triggerLeft = await execVps(
      vpsId,
      `mariadb -N -B -e "SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='panel' AND trigger_name='nx_fail_migration';"`
    )
    expect(triggerLeft.stdout.trim()).toBe('0')
    expect(await dbSnapshot()).toEqual(dbBefore)
    expect(await envSnapshot()).toEqual(envBefore)
    await expectPanelHealthy()

    const backup = await readLatestBackup()
    archivePath = backup.path
    expect(backup.path).toMatch(/^\/var\/backups\/nx-utilitaire\/pterodactyl-panel-[0-9-]+\.tar\.gz$/)
    expect(backup.dirMode).toBe('700')
    expect(backup.mode).toBe('600')
    expect(backup.entries).toEqual(expect.arrayContaining(['panel.sql', 'panel.env', 'panel-files.tar.gz']))
  }, 600000)

  it('échec réel de redémarrage : détecté, Pterodactyl 1.x restauré automatiquement et version enregistrée inchangée', async () => {
    const checked = (await services.checkServiceUpdates()).find((s) => s.installationId === installId)!
    expect(checked.updateAvailable, JSON.stringify(checked)).toBe(true)
    const targetVersion = checked.latestVersion ?? ''
    expect(targetVersion).toMatch(/^v2\./)
    const targetNumeric = targetVersion.replace(/^v/, '')
    const fromNumeric = FROM_VERSION.replace(/^v/, '')

    // Configuration Nginx 1.x sans bloc /assets/ : l’étape de redémarrage l’ajoute puis doit
    // restaurer la configuration d’origine après l’échec.
    const stripped = await execVps(
      vpsId,
      `set -e
sed -i '/location \\^~ \\/assets\\//,/^    }/d' /etc/nginx/sites-available/pterodactyl.conf
! grep -q 'location ^~ /assets/' /etc/nginx/sites-available/pterodactyl.conf
nginx -t
systemctl reload nginx
echo NGINX_STRIPPED`
    )
    expect(stripped.code, stripped.stderr).toBe(0)
    expect(stripped.stdout).toContain('NGINX_STRIPPED')

    // Le worker pteroq refuse de démarrer : le redémarrage après migration échoue réellement.
    const injected = await execVps(
      vpsId,
      `set -e
cp -p ${PTEROQ_UNIT} ${PTEROQ_BACKUP}
sed -i '/^ExecStart=/i ExecStartPre=/bin/false' ${PTEROQ_UNIT}
systemctl daemon-reload
grep -q '^ExecStartPre=/bin/false' ${PTEROQ_UNIT} && echo INJECTED`
    )
    expect(injected.code, injected.stderr).toBe(0)
    expect(injected.stdout).toContain('INJECTED')

    await expect(services.updateService(installId)).rejects.toThrow(/Redémarrage du worker pteroq échoué/)

    const logs = logsText(installId)
    expect(logs).toContain('Nouveau répertoire /var/www/pterodactyl-2.0 prêt')
    expect(logs).toContain(`Pterodactyl ${targetNumeric} installé dans /var/www/pterodactyl`)
    expect(logs).toContain(`Échec du redémarrage : restauration de Pterodactyl ${fromNumeric} depuis la sauvegarde`)
    expect(logs).toContain(`Fichiers Pterodactyl ${fromNumeric} restaurés depuis la sauvegarde.`)
    expect(logs).toContain('Base « panel » restaurée depuis la sauvegarde.')
    expect(logs).toContain(`Pterodactyl ${fromNumeric} remis en ligne après échec du redémarrage`)
    expect(logs).not.toContain(ADMIN_PASSWORD)
    expect(logs).not.toContain(DB_PASSWORD)
    expect(logs).not.toContain(PASSWORD)

    // L’échec est enregistré dans l’installation, sans changer la version du service.
    const row = engine.getInstallationRow(installId)
    expect(row.version).toBe(FROM_VERSION)
    expect((JSON.parse(row.result_json) as { version?: string }).version).toBe(FROM_VERSION)
    expect((JSON.parse(row.meta_json) as { updatedAt?: string }).updatedAt).toBeUndefined()

    // Fichiers 1.x restaurés, répertoires de la tentative supprimés, configuration et base identiques.
    expect(await remoteVersion('/var/www/pterodactyl')).toBe(fromNumeric)
    const structure = await execVps(
      vpsId,
      `test ! -e /var/www/pterodactyl-1.x && test ! -e /var/www/pterodactyl-2.0 && test ! -e /var/www/pterodactyl-2.0-failed && test ! -e /var/www/pterodactyl/storage/framework/down && echo STRUCT_OK`
    )
    expect(structure.stdout).toContain('STRUCT_OK')
    expect(await envSnapshot()).toEqual(envBefore)
    expect(await dbSnapshot()).toEqual(dbBefore)

    // La configuration Nginx d’origine est restaurée (sans /assets/), aucun fichier temporaire
    // ne reste, et l’ancien panel répond déjà alors que l’unité pteroq est encore cassée.
    const nginxRestored = await execVps(
      vpsId,
      `set -e
! grep -q 'location ^~ /assets/' /etc/nginx/sites-available/pterodactyl.conf
if ls /var/www/nx-ptero-failed-* >/dev/null 2>&1; then exit 1; fi
if ls /var/www/nx-ptero-files.* >/dev/null 2>&1; then exit 1; fi
if ls /tmp/nx-ptero-nginx-bak.* >/dev/null 2>&1; then exit 1; fi
nginx -t >/dev/null 2>&1
echo NGINX_AND_TMP_CLEAN`
    )
    expect(nginxRestored.code, nginxRestored.stderr).toBe(0)
    expect(nginxRestored.stdout).toContain('NGINX_AND_TMP_CLEAN')
    const pteroqBroken = await execVps(vpsId, 'systemctl is-active pteroq.service || true')
    expect(pteroqBroken.stdout.trim()).not.toBe('active')
    const webAfterRollback = await fetchHttp(`http://${DOMAIN}/`)
    expect(webAfterRollback.status).toBe(200)
    expect(webAfterRollback.body).toMatch(/pterodactyl/i)
    const artisanAfterRollback = await execVps(vpsId, 'cd /var/www/pterodactyl && runuser -u www-data -- php8.3 artisan --version')
    expect(artisanAfterRollback.code, artisanAfterRollback.stderr).toBe(0)
    expect(artisanAfterRollback.stdout).toMatch(/Laravel Framework/)

    // Réparation volontaire de l’unité pteroq, puis contrôle du panel 1.x remis en ligne.
    const repaired = await execVps(
      vpsId,
      `set -e
mv -f ${PTEROQ_BACKUP} ${PTEROQ_UNIT}
systemctl daemon-reload
systemctl start pteroq.service
sleep 2
systemctl is-active --quiet pteroq.service && echo PTEROQ_UP`
    )
    expect(repaired.code, repaired.stderr).toBe(0)
    expect(repaired.stdout).toContain('PTEROQ_UP')
    await expectPanelHealthy()
    const status = await services.getServiceStatus(installId)
    expect(status.status).toBe('running')
    expect(status.installedVersion).toBe(FROM_VERSION)

    // Chaque tentative a laissé une sauvegarde complète ; la dernière est lisible et protégée.
    const count = await execVps(vpsId, `find /var/backups/nx-utilitaire -maxdepth 1 -name 'pterodactyl-panel-*.tar.gz' | wc -l`)
    expect(Number(count.stdout.trim())).toBeGreaterThanOrEqual(2)
    const backup = await readLatestBackup()
    expect(backup.path).not.toBe(archivePath)
    expect(backup.dirMode).toBe('700')
    expect(backup.mode).toBe('600')
    expect(backup.entries).toEqual(expect.arrayContaining(['panel.sql', 'panel.env', 'panel-files.tar.gz']))
  }, 900000)

  it('désinstalle Pterodactyl et nettoie les artefacts de test', async () => {
    const archiveQ = shellSingleQuote(archivePath)
    await services.uninstallService(installId)
    expect((await services.listServices()).some((s) => s.installationId === installId)).toBe(false)

    const after = await execVps(
      vpsId,
      `for p in /var/www/pterodactyl /var/www/pterodactyl-1.x /var/www/pterodactyl-2.0 /var/www/pterodactyl-2.0-failed ${PTEROQ_UNIT} ${PTEROQ_BACKUP} /etc/cron.d/pterodactyl /etc/nginx/sites-available/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf; do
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
    const cleaned = await execVps(
      vpsId,
      `test ! -e /var/backups/nx-utilitaire && test ! -e /var/www/pterodactyl && test ! -e /var/www/pterodactyl-1.x && test ! -e /var/www/pterodactyl-2.0 && test ! -e /var/www/pterodactyl-2.0-failed && test ! -e ${PTEROQ_BACKUP} && echo CLEAN`
    )
    expect(cleaned.stdout).toContain('CLEAN')
    const db = await execVps(
      vpsId,
      `mariadb -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='panel'), (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='panel' AND trigger_name='nx_fail_migration');"`
    )
    expect(db.stdout.trim().split(/\s+/).map(Number)).toEqual([dbBefore.tables, 0])
  }, 300000)
})

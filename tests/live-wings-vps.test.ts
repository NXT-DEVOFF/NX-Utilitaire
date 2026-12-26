// Live integration test for Pterodactyl Wings against a REAL VPS (root account) and a real Panel.
// Skipped unless NX_LIVE_HOST, NX_LIVE_PASS and NX_LIVE_WINGS_TOKEN are set.
// NX_LIVE_WINGS_TOKEN is a temporary Application API key (read/write on Nodes) of the target panel.
// It installs Wings v1.13.6 with the real application code (SSH, deployment engine, installer), checks the
// binary (`wings version`), the systemd service, config.yml (mode 600, node UUID/token), API and SFTP ports,
// the service list, the node online status in the panel (Admin API node system-information), runs the update
// step, checks the panel services, then uninstalls Wings (unless NX_LIVE_WINGS_KEEP=1). Run it alone:
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='...' NX_LIVE_WINGS_TOKEN='ptla_...' npx vitest run tests/live-wings-vps.test.ts
// Optional: NX_LIVE_WINGS_ADMIN_TOKEN is a temporary root administrator account API key (ptlc_...) used to
// check the node online status exactly like the panel (GET /api/admin/nodes/{id}/system-information).
// Optional: NX_LIVE_WINGS_KEEP=1 keeps Wings installed (skips the uninstall test and the cleanup).
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Only Electron APIs are mocked (no GUI in tests). SSH, deploy engine, installers and services are real.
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
import { getInstaller } from '../src/main/deployment/registry'
import {
  LIVE_HOST,
  LIVE_PASS,
  liveWhen,
  createLiveContext,
  setupLiveDatabase,
  closeLiveContext,
  logsText,
  tailLogs,
  waitInstallation,
  type LiveContext
} from './helpers/liveHarness'

const PANEL_URL = process.env.NX_LIVE_WINGS_PANEL_URL ?? 'https://paneltest.bl-host.fr'
const NODE_ID = process.env.NX_LIVE_WINGS_NODE_ID ?? '1'
const DEPLOY_TOKEN = process.env.NX_LIVE_WINGS_TOKEN ?? ''
const ADMIN_TOKEN = process.env.NX_LIVE_WINGS_ADMIN_TOKEN ?? ''
const KEEP = process.env.NX_LIVE_WINGS_KEEP === '1'
const VERSION = process.env.NX_LIVE_WINGS_VERSION ?? 'v1.13.6'
const VERSION_BARE = VERSION.replace(/^v/, '')
const VERSION_ESCAPED = VERSION_BARE.replace(/\./g, '\\.')
const PANEL_HOST = new URL(PANEL_URL).hostname
// Wings prints `wings v` followed by its embedded version; recent releases embed the leading `v` (for example `wings vv1.13.6`).
const VERSION_RE = new RegExp(`^wings vv?${VERSION_ESCAPED}$`)
const live = liveWhen(Boolean(DEPLOY_TOKEN))

let ctx: LiveContext | undefined
let vpsId = ''
let installId = ''
const params = { panel_url: PANEL_URL, node_id: NODE_ID, deploy_token: DEPLOY_TOKEN, docker_network: '' }

async function ssh(command: string): Promise<string> {
  const res = await execVps(vpsId, command, { sudo: true, timeoutMs: 30000 })
  return res.stdout.trim()
}

async function assertWingsRunning(): Promise<void> {
  expect(await ssh('systemctl is-active wings 2>&1 || true')).toBe('active')
  const version = await ssh('/usr/local/bin/wings version 2>&1 | head -n 1')
  expect(version, `wings version : ${version}`).toMatch(VERSION_RE)
  expect(await ssh("stat -c '%a' /etc/pterodactyl/config.yml")).toBe('600')
  const config = await ssh('cat /etc/pterodactyl/config.yml')
  expect(config).toMatch(/^uuid: '?[0-9a-f-]{36}'?$/m)
  expect(config).toMatch(/^token_id:/m)
  expect(config).toMatch(/^token:/m)
  expect(config).not.toContain(DEPLOY_TOKEN)
  const ports = await ssh("ss -ltnH | awk '{print $4}' | grep -E ':(8080|2022)$' | sort -u")
  expect(ports.split(/\r?\n/).some((l) => l.endsWith(':8080')), `port API 8080 absent : ${ports}`).toBe(true)
  expect(ports.split(/\r?\n/).some((l) => l.endsWith(':2022')), `port SFTP 2022 absent : ${ports}`).toBe(true)
  // Une requête non signée sur l’API Wings doit être refusée (401/403) : la API HTTPS répond donc bien.
  const apiCode = await ssh("curl -ks -o /dev/null -w '%{http_code}' --max-time 15 https://127.0.0.1:8080/api/system || true")
  expect(apiCode, 'API Wings ne répond pas sur 8080').toMatch(/^(401|403)$/)
  const sftpBanner = await ssh("timeout 3 bash -c 'cat < /dev/tcp/127.0.0.1/2022' 2>/dev/null | head -c 4 || true")
  expect(sftpBanner, 'bannière SSH du SFTP Wings absente').toBe('SSH-')
  const journal = await ssh('journalctl -u wings -n 80 --no-pager 2>&1 || true')
  expect(journal).not.toMatch(/level=fatal|panic:/)
  expect(journal, 'Wings n’a pas interrogé l’API du Panel').toMatch(/fetching list of servers from API|processing servers returned by the API/)
  expect(journal, 'serveur SFTP Wings non démarré').toContain('sftp server listening for connections')
  expect(journal, 'serveur API Wings non démarré').toContain('configuring internal webserver')
  expect(journal).not.toContain(DEPLOY_TOKEN)
  expect(journal).not.toContain(LIVE_PASS)
}

live('VPS réel — Pterodactyl Wings (installation, vérification, mise à jour, désinstallation)', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-wings-')
    await setupLiveDatabase(ctx, 'VPS Test Wings réel')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    // Sans installation créée par cette exécution (par exemple un test filtré), ne touche à rien :
    // un Wings déjà installé sur le VPS doit rester intact.
    if (!KEEP && installId) {
      try {
        const row = engine.getInstallationRow(installId)
        const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean }
        if (row.status === 'success' && !meta.uninstalled) await services.uninstallService(installId)
      } catch {
        // best effort
      }
      try {
        await execVps(
          vpsId,
          'systemctl disable --now wings >/dev/null 2>&1 || true; rm -f /etc/systemd/system/wings.service /usr/local/bin/wings; rm -rf /etc/pterodactyl; systemctl daemon-reload >/dev/null 2>&1 || true'
        )
      } catch {
        // best effort
      }
    }
    if (ctx) await closeLiveContext(ctx)
  }, 180000)

  it('se connecte au VPS, vérifie le système et l’absence de Wings avant le test', async () => {
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(['debian', 'ubuntu', 'almalinux', 'rocky', 'fedora']).toContain(vps.info?.osId)
    expect(['x86_64', 'aarch64']).toContain(vps.info?.arch)
    const state = await ssh(
      'if [ -e /usr/local/bin/wings ] || [ -e /etc/pterodactyl ] || systemctl is-active --quiet wings 2>/dev/null; then echo present; else echo absent; fi'
    )
    expect(state, 'Wings est déjà installé sur ce VPS : retirez-le (ou relancez sans NX_LIVE_WINGS_KEEP puis désinstallez) avant de relancer ce test.').toBe('absent')
  }, 60000)

  it(
    'installe Wings avec le code réel de l’application, puis vérifie binaire, service, config.yml, ports et API',
    async () => {
      const pre = await engine.runPreflight({ softwareId: 'wings', vpsId, version: VERSION, params })
      expect(pre.ok, `Wings préflight : ${JSON.stringify(pre.checks)}`).toBe(true)
      const started = await engine.startDeployments({ softwareId: 'wings', vpsIds: [vpsId], version: VERSION, params, simulate: false })
      expect(started).toHaveLength(1)
      installId = started[0].id
      const done = await waitInstallation(installId, 900000)
      expect(done.status, `Wings : ${done.error} — ${tailLogs(installId, 12)}`).toBe('success')
      expect(done.totalSteps).toBe(5)

      const logs = logsText(installId)
      for (let n = 1; n <= 5; n++) expect(logs, `étape ${n}/5 absente`).toContain(`Étape ${n}/5 terminée`)
      for (const title of [
        'Installation de Docker Engine et Docker Compose',
        'Installation du binaire Wings officiel et du service systemd',
        'Configuration du nœud via la clé Application API',
        'Démarrage du service Wings',
        'Vérification de Wings'
      ]) {
        expect(logs, `étape « ${title} » absente`).toContain(title)
      }
      expect(logs).toMatch(new RegExp(`wings vv?${VERSION_ESCAPED}`))
      expect(logs).toContain('Successfully configured wings.')
      expect(logs).not.toContain('unknown flag: --version')
      expect(logs).not.toContain(DEPLOY_TOKEN)
      expect(logs).not.toContain(LIVE_PASS)
      expect(logs).toMatch(/Configuration du nœud écrite dans \/etc\/pterodactyl\/config\.yml/)
      expect(logs).toMatch(/Fichier de configuration présent/)
      expect(logs).toMatch(/Wings actif/)

      await assertWingsRunning()

      const list = await services.listServices()
      const row = list.find((s) => s.installationId === installId)
      expect(row, `Wings absent de Services : ${JSON.stringify(list)}`).toBeDefined()
      expect(row!.status).toBe('running')
      expect(row!.type).toBe('systemd')
      expect(row!.uninstallable).toBe(true)
      expect(row!.updatable).toBe(true)
      const status = await services.getServiceStatus(installId)
      expect(status.status).toBe('running')
      expect(status.installedVersion).toBe(VERSION)

      const serviceLogs = await services.getServiceLogs(installId)
      expect(serviceLogs).not.toContain(DEPLOY_TOKEN)
      expect(serviceLogs).not.toContain(LIVE_PASS)
      expect(serviceLogs.length).toBeGreaterThan(0)
    },
    1020000
  )

  it.skipIf(!ADMIN_TOKEN)(
    'vérifie que le nœud est en ligne dans le panel (information système Wings via l’API Admin)',
    async () => {
      expect(ADMIN_TOKEN).toMatch(/^ptlc_[A-Za-z0-9]+$/)
      // Même appel que le badge « Online » du panel (useAdminNodeSystemInformation), depuis le poste :
      // le jeton admin reste en mémoire du test et n’est jamais passé sur la ligne de commande du VPS.
      const res = await fetch(`${PANEL_URL}/api/admin/nodes/${NODE_ID}/system-information`, {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, Accept: 'application/json' },
        redirect: 'manual'
      })
      const text = await res.text()
      expect(res.status, `API Admin system-information : HTTP ${res.status} ${text.slice(0, 200)}`).toBe(200)
      const info = JSON.parse(text) as { version?: string; os?: string; architecture?: string }
      expect(info.version, JSON.stringify(info)).toMatch(new RegExp(`^v?${VERSION_ESCAPED}$`))
      expect(info.os).toBe('linux')
      expect(info.architecture).toMatch(/^(amd64|arm64)$/)
    },
    60000
  )

  it(
    'exécute l’étape de mise à jour officielle de Wings (binaire revalidé par « wings version »)',
    async () => {
      const installer = getInstaller('wings')
      const steps = await installer.update!({
        vps: { id: vpsId, name: 'VPS Test Wings réel', host: LIVE_HOST, port: 22, username: 'root', domain: '' },
        params,
        version: VERSION,
        isSimulation: false,
        exec: async () => {
          throw new Error('Non utilisé')
        }
      })
      await engine.runAdhocSteps(installId, steps, 'Mise à jour')
      await assertWingsRunning()
      const logs = logsText(installId)
      expect(logs).toContain(`Wings ${VERSION} installé.`)
      expect(logs).toContain('Wings opérationnel')
      expect((await services.getServiceStatus(installId)).status).toBe('running')
    },
    300000
  )

  it(
    'vérifie la santé des services du Panel (systemd, HTTPS, certificat)',
    async () => {
      expect(await ssh('systemctl is-active docker')).toBe('active')
      const units = await ssh('systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq cron certbot.timer | sort | uniq -c')
      expect(units, `services du Panel : ${units}`).toMatch(/^\s*7 active$/m)
      const httpsCode = await ssh(`curl -s -o /dev/null -w '%{http_code}' --max-time 20 ${PANEL_URL} || true`)
      expect(httpsCode, `HTTPS ${PANEL_URL}`).toBe('200')
      const cert = await ssh('certbot certificates 2>&1 | grep -E "Certificate Name:|Expiry Date:|INVALID" || true')
      expect(cert).toContain(PANEL_HOST)
      expect(cert).not.toContain('INVALID')
    },
    120000
  )

  it.skipIf(KEEP)(
    'désinstalle Wings via Services et vérifie le nettoyage',
    async () => {
      await services.uninstallService(installId)
      const meta = JSON.parse(engine.getInstallationRow(installId).meta_json) as { uninstalled?: boolean }
      expect(meta.uninstalled).toBe(true)
      expect((await services.listServices()).some((s) => s.installationId === installId)).toBe(false)
      await expect(services.uninstallService(installId)).rejects.toThrow(/déjà désinstallé/)

      expect(await ssh('if [ -e /etc/pterodactyl ] || [ -e /usr/local/bin/wings ] || [ -e /etc/systemd/system/wings.service ]; then echo present; else echo clean; fi')).toBe('clean')
      expect(await ssh('systemctl is-active wings 2>&1 || true')).not.toBe('active')
      const ports = await ssh("ss -ltnH | awk '{print $4}' | grep -cE ':(8080|2022)$' || true")
      expect(ports).toBe('0')
    },
    300000
  )
})

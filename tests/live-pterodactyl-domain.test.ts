// Live integration test #4 against a REAL, disposable Ubuntu 22.04/24.04/26.04 or Debian 12/13 target (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set (and a public domain is available: NX_LIVE_DOMAIN,
// or an IPv4 target that resolves through sslip.io).
// It runs the real application code (SSH, deployment engine, Pterodactyl installer, services) without mocks
// for SSH or the network. It installs Pterodactyl for real in domain + HTTPS mode with a real Let’s Encrypt
// certificate, checks external HTTPS access and the automatic renewal (`certbot renew --dry-run`).
// After the renewal dry-run, it uninstalls Pterodactyl through the application and verifies that the panel, worker,
// cron, Nginx site and certificate are removed while MariaDB, Redis, PHP-FPM, Nginx and the panel database remain.
// Use a disposable test target whose ports 80 and 443 are reachable from the Internet and whose domain
// (NX_LIVE_DOMAIN) resolves to it.
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     NX_LIVE_DOMAIN=ptero.example.com NX_PTERO_VERSION=v2.0.0 npx vitest run tests/live-pterodactyl-domain.test.ts
// Optional variables: NX_LIVE_DOMAIN (default: <ip-with-dashes>.sslip.io for an IPv4 target),
// NX_PTERO_VERSION (default: v2.0.0; v1.15.3 is also supported).
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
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
const VERSION = process.env.NX_PTERO_VERSION ?? 'v2.0.0'
const DOMAIN =
  (process.env.NX_LIVE_DOMAIN ?? '').trim() || (IPV4_RE.test(HOST) ? `${HOST.replace(/\./g, '-')}.sslip.io` : '')
// The domain is validated before it is interpolated into remote shell commands; the suite is skipped if it is missing or invalid.
const liveDomain = liveWhen(DOMAIN !== '' && validateDomain(DOMAIN) === null)

const ADMIN_EMAIL = 'admin@nx-test.com'
const SSL_EMAIL = 'admin@nx-ptero-test.com'
const ADMIN_USERNAME = 'nxadmin'
const ADMIN_PASSWORD = 'PteroAdmin_2026'
const DB_PASSWORD = 'PteroDb_2026'
const IS_V1 = /^v1\./.test(VERSION)
const LOGIN_PATH = IS_V1 ? '/auth/login' : '/admin'

const params = {
  access_mode: 'domain',
  domain: DOMAIN,
  ssl: 'true',
  ssl_email: SSL_EMAIL,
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

interface ExternalResult {
  status: number
  body: string
  subjectCN?: string
  issuer?: string
  validTo?: string
  authorized?: boolean
}

// `agent: false` forces a new TLS connection with a full handshake: a resumed session returns an empty certificate.
function fetchExternal(url: string): Promise<ExternalResult> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000, agent: false }, (res) => {
      const socket = res.socket as import('node:tls').TLSSocket
      const cert = socket.getPeerCertificate()
      const rawCN = cert?.subject?.CN
      const meta = {
        subjectCN: Array.isArray(rawCN) ? rawCN[0] : rawCN,
        issuer: cert?.issuer?.O ? `${cert.issuer.O}${cert.issuer.CN ? ` (${cert.issuer.CN})` : ''}` : undefined,
        validTo: cert?.valid_to,
        authorized: socket.authorized === true
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, ...meta }))
    })
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout HTTPS externe : ${url}`))
    })
    req.on('error', reject)
  })
}

function fetchHttp(url: string): Promise<{ status: number; location: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 15000, agent: false }, (res) => {
      const status = res.statusCode ?? 0
      const location = String(res.headers.location ?? '')
      res.resume()
      res.on('end', () => resolve({ status, location }))
    })
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout HTTP : ${url}`))
    })
    req.on('error', reject)
  })
}

async function fileSha256(path: string): Promise<string> {
  const res = await execVps(vpsId, `sha256sum ${path} | awk '{print $1}'`)
  return res.stdout.trim()
}

async function nginxHash(): Promise<string> {
  return fileSha256('/etc/nginx/sites-available/pterodactyl.conf')
}

async function renewalConfHash(): Promise<string> {
  return fileSha256(`/etc/letsencrypt/renewal/${DOMAIN}.conf`)
}

async function expectExternalAccess(): Promise<void> {
  const home = await fetchExternal(`https://${DOMAIN}/`)
  expect(home.status).toBe(200)
  expect(home.body).toMatch(/pterodactyl/i)
  expect(home.authorized).toBe(true)
  expect(home.subjectCN).toBe(DOMAIN)
  expect(home.issuer).toMatch(/Let's Encrypt|ISRG/)
  expect(new Date(home.validTo ?? 0).getTime()).toBeGreaterThan(Date.now() + 30 * 86400 * 1000)
  const login = await fetchExternal(`https://${DOMAIN}${LOGIN_PATH}`)
  expect(login.status).toBe(200)
  if (IS_V1) {
    const admin = await fetchExternal(`https://${DOMAIN}/admin`)
    expect(admin.status).toBe(403)
  }
  const redirect = await fetchHttp(`http://${DOMAIN}/`)
  expect(redirect.status).toBe(301)
  expect(redirect.location).toBe(`https://${DOMAIN}/`)
}

liveDomain('Cible Linux réelle — Pterodactyl en mode domaine + HTTPS', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-ptero-domain-')
    await setupLiveDatabase(ctx, 'Ubuntu Pterodactyl domaine')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    // If a test failed after a successful installation, uninstall through the application so the target stays clean.
    if (installId) {
      try {
        const row = engine.getInstallationRow(installId)
        const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean }
        if (!meta.uninstalled && row.status === 'success') await services.uninstallService(installId)
      } catch {
        // best effort only
      }
    }
    if (ctx) await closeLiveContext(ctx)
  })

  it('se connecte à la cible Linux prise en charge et vérifie la résolution publique du domaine', async () => {
    const resolved = await dns.lookup(DOMAIN, { all: true })
    expect(resolved.length).toBeGreaterThan(0)
    if (IPV4_RE.test(HOST)) expect(resolved.some((a) => a.family === 4 && a.address === HOST)).toBe(true)

    const res = await vpsService.testConnection({ host: HOST, port: PORT, username: USER, authType: 'password', password: PASSWORD })
    expect(res.ok, res.message).toBe(true)
    expect(res.fingerprint).toMatch(/^SHA256:/)
    expect(['debian', 'ubuntu']).toContain(res.info?.osId)
    if (res.info?.osId === 'debian') expect(['12', '13']).toContain(res.info?.osVersion)
    else expect(['22.04', '24.04', '26.04']).toContain(res.info?.osVersion)
    expect(['x86_64', 'aarch64']).toContain(res.info?.arch)

    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(vps.info?.prettyName).toMatch(/Ubuntu (22\.04|24\.04|26\.04)|Debian GNU\/Linux (12|13)/)

    const ports = await execVps(vpsId, "ss -H -lnt | awk '{print $4}'")
    expect(ports.stdout).toMatch(new RegExp(`:(${PORT}|22)\\b`))
  }, 60000)

  it('refuse le préflight avec domaine ou e-mail Let’s Encrypt invalide, puis valide le préflight réel', async () => {
    const badDomain = await engine.runPreflight({
      softwareId: 'pterodactyl',
      vpsId,
      version: VERSION,
      params: { ...params, domain: 'pas un domaine' }
    })
    expect(badDomain.ok).toBe(false)
    expect(badDomain.checks.some((c) => /Domaine/.test(c.label) && c.status === 'error')).toBe(true)

    const badEmail = await engine.runPreflight({
      softwareId: 'pterodactyl',
      vpsId,
      version: VERSION,
      params: { ...params, ssl_email: '' }
    })
    expect(badEmail.ok).toBe(false)
    expect(badEmail.checks.some((c) => /Let’s Encrypt/.test(c.label) && c.status === 'error')).toBe(true)

    const ok = await engine.runPreflight({ softwareId: 'pterodactyl', vpsId, version: VERSION, params })
    expect(ok.ok, JSON.stringify(ok.checks)).toBe(true)
    expect(ok.checks.every((c) => c.status === 'ok' || c.status === 'warn')).toBe(true)
    expect(ok.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
    expect(ok.checks.find((c) => c.label === 'Port 443')?.status).toBe('ok')
    expect(ok.checks.find((c) => c.label === 'E-mail administrateur')?.detail).toBe(ADMIN_EMAIL)
    expect(ok.checks.some((c) => /Let’s Encrypt/.test(c.label) && c.status === 'error')).toBe(false)
  }, 120000)

  it('installe Pterodactyl réellement avec domaine et certificat Let’s Encrypt', async () => {
    const started = await engine.startDeployments({ softwareId: 'pterodactyl', vpsIds: [vpsId], version: VERSION, params, simulate: false })
    expect(started).toHaveLength(1)
    installId = started[0].id
    const done = await waitInstallation(installId, 600000)
    expect(done.status, `${done.error} — ${logsText(installId).slice(-2000)}`).toBe('success')
    expect(done.result.url).toBe(`https://${DOMAIN}`)
    expect(done.result.adminUrl).toBe(`https://${DOMAIN}/admin`)
    expect(done.result.version).toBe(VERSION)

    const logs = engine.getInstallationLogs(installId)
    expect(logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale')).toBe(true)
    const allLogs = logsText(installId)
    expect(allLogs).toContain('Installation du certificat SSL Let’s Encrypt')
    expect(allLogs).not.toContain(ADMIN_PASSWORD)
    expect(allLogs).not.toContain(DB_PASSWORD)
    expect(allLogs).not.toContain(PASSWORD)
    expect(allLogs).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)

    const units = await execVps(vpsId, 'systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq | paste -sd, -')
    expect(units.stdout.trim()).toBe('active,active,active,active,active')
    const enabled = await execVps(vpsId, 'systemctl is-enabled nginx php8.3-fpm mariadb redis-server pteroq | paste -sd, -')
    expect(enabled.stdout.trim()).toBe('enabled,enabled,enabled,enabled,enabled')
    const artisan = await execVps(vpsId, 'cd /var/www/pterodactyl && runuser -u www-data -- php8.3 artisan --version')
    expect(artisan.stdout).toMatch(/Laravel Framework/)
    const envInfo = await execVps(
      vpsId,
      "cd /var/www/pterodactyl && stat -c '%a' .env && grep -c '^APP_KEY=base64:' .env && grep -c '^DB_PASSWORD=.' .env"
    )
    const [envMode, appKey, dbPassword] = envInfo.stdout.trim().split('\n').map((l) => l.trim())
    expect(envMode).toBe('640')
    expect(Number(appKey)).toBe(1)
    expect(Number(dbPassword)).toBe(1)
    const appUrl = await execVps(vpsId, "grep '^APP_URL=' /var/www/pterodactyl/.env")
    expect(appUrl.stdout.trim()).toBe(`APP_URL=https://${DOMAIN}`)
    const cron = await execVps(vpsId, 'test -f /etc/cron.d/pterodactyl && echo ok')
    expect(cron.stdout.trim()).toBe('ok')

    const db = await execVps(
      vpsId,
      `mariadb -N -B -e "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='panel'), (SELECT COUNT(*) FROM panel.users WHERE email='${ADMIN_EMAIL}' AND username='${ADMIN_USERNAME}' AND root_admin=1);"`
    )
    const [tables, admins] = db.stdout.trim().split(/\s+/).map(Number)
    expect(tables).toBeGreaterThanOrEqual(30)
    expect(admins).toBe(1)
    const hash = await execVps(vpsId, `mariadb -N -B -e "SELECT password FROM panel.users WHERE email='${ADMIN_EMAIL}';"`)
    expect(hash.stdout).toMatch(/^\$2[aby]\$/)
    const verifyPass = await execVps(
      vpsId,
      `php -r '$h=$argv[1]; exit(password_verify($argv[2], $h) ? 0 : 1);' ${shellSingleQuote(hash.stdout.trim())} ${shellSingleQuote(ADMIN_PASSWORD)} && echo VERIFIED`
    )
    expect(verifyPass.stdout.trim()).toBe('VERIFIED')

    const cert = await execVps(
      vpsId,
      `openssl x509 -in /etc/letsencrypt/live/${DOMAIN}/fullchain.pem -noout -issuer -subject -dates && openssl x509 -in /etc/letsencrypt/live/${DOMAIN}/fullchain.pem -noout -checkend 2592000 >/dev/null && echo VALID_30D`
    )
    expect(cert.stdout).toMatch(/issuer=.*Let's Encrypt|issuer=.*(ISRG|R\d+|E\d+)/i)
    expect(cert.stdout).toContain(`subject=CN = ${DOMAIN}`)
    expect(cert.stdout).toContain('VALID_30D')
    expect(cert.code).toBe(0)
    const certbotList = await execVps(vpsId, `certbot certificates --cert-name ${DOMAIN}`)
    expect(certbotList.stdout).toContain(`Certificate Name: ${DOMAIN}`)
    expect(certbotList.stdout).toContain(DOMAIN)

    const renewalConf = await execVps(vpsId, `cat /etc/letsencrypt/renewal/${DOMAIN}.conf`)
    expect(renewalConf.code).toBe(0)
    expect(renewalConf.stdout).toMatch(/^authenticator = nginx$/m)
    expect(renewalConf.stdout).toMatch(/^installer = nginx$/m)
    expect(renewalConf.stdout).toContain('server = https://acme-v02.api.letsencrypt.org/directory')
    expect(renewalConf.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/fullchain.pem`)

    const timer = await execVps(
      vpsId,
      'systemctl is-enabled certbot.timer; systemctl is-active certbot.timer; systemctl list-timers --all --no-legend | grep -c certbot.timer || true'
    )
    const [timerEnabled, timerActive, timerListed] = timer.stdout.trim().split('\n').map((l) => l.trim())
    expect(timerEnabled).toBe('enabled')
    expect(timerActive, 'certbot.timer doit être active (systemd doit pouvoir démarrer les services, sans policy-rc.d)').toBe('active')
    expect(Number(timerListed)).toBeGreaterThanOrEqual(1)
    const timerUnit = await execVps(vpsId, 'systemctl cat certbot.timer')
    expect(timerUnit.stdout).toContain('OnCalendar=*-*-* 00,12:00:00')
    expect(timerUnit.stdout).toContain('Persistent=true')
    const serviceUnit = await execVps(vpsId, 'systemctl cat certbot.service 2>/dev/null | grep -E "^ExecStart="')
    expect(serviceUnit.stdout).toMatch(/certbot.*renew/)

    const nginxCfg = await execVps(vpsId, 'cat /etc/nginx/sites-available/pterodactyl.conf')
    expect(nginxCfg.stdout).toContain(`server_name ${DOMAIN};`)
    expect(nginxCfg.stdout).toMatch(/listen 443 ssl/)
    expect(nginxCfg.stdout).toMatch(/return 301 https:\/\/\$host\$request_uri/)
    expect(nginxCfg.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/fullchain.pem`)
    expect(nginxCfg.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/privkey.pem`)
    const nginxTest = await execVps(vpsId, 'nginx -t 2>&1')
    expect(nginxTest.stdout).toContain('syntax is ok')
    const redirect = await execVps(vpsId, `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 -H 'Host: ${DOMAIN}' http://127.0.0.1/`)
    expect(redirect.stdout.trim()).toBe(`301 https://${DOMAIN}/`)
    const localHttps = await execVps(
      vpsId,
      `curl -s -o /tmp/ptero-page.html -w '%{http_code}' --max-time 20 --resolve ${DOMAIN}:443:127.0.0.1 https://${DOMAIN}/ && grep -qi pterodactyl /tmp/ptero-page.html && echo PAGE_OK && rm -f /tmp/ptero-page.html`
    )
    expect(localHttps.stdout).toMatch(/200/)
    expect(localHttps.stdout).toContain('PAGE_OK')
    const localLogin = await execVps(
      vpsId,
      `curl -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve ${DOMAIN}:443:127.0.0.1 https://${DOMAIN}${LOGIN_PATH}`
    )
    expect(localLogin.stdout.trim()).toBe('200')
    if (IS_V1) {
      const localAdmin = await execVps(
        vpsId,
        `curl -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve ${DOMAIN}:443:127.0.0.1 https://${DOMAIN}/admin`
      )
      expect(localAdmin.stdout.trim()).toBe('403')
    }

    // Contrôle externe depuis la machine de test : certificat validé strictement (pas de -k).
    await expectExternalAccess()

    const list = await services.listServices()
    const svc = list.find((s) => s.installationId === installId)
    expect(svc, JSON.stringify(list)).toBeDefined()
    expect(svc!.status).toBe('running')
    expect(svc!.type).toBe('systemd')
    expect(svc!.uninstallable).toBe(true)
  }, 660000)

  it('réussit certbot renew --dry-run sans modifier le certificat ni la configuration Nginx', async () => {
    const certInfo = async (): Promise<string> => {
      const r = await execVps(vpsId, `openssl x509 -in /etc/letsencrypt/live/${DOMAIN}/fullchain.pem -noout -serial -enddate`)
      return r.stdout.trim()
    }
    const serialBefore = await certInfo()
    const nginxBefore = await nginxHash()
    const renewalBefore = await renewalConfHash()

    // Certbot adds a random delay (up to 8 minutes) before simulating a renewal in non-interactive mode.
    const dryRun = await execVps(vpsId, 'certbot renew --dry-run 2>&1; echo "DRY_RUN_EXIT=$?"', { timeoutMs: 720000 })
    const out = dryRun.stdout
    console.log('CERTBOT_DRY_RUN_OUTPUT\n' + out)
    expect(out).toContain('DRY_RUN_EXIT=0')
    expect(out).toContain(`Processing /etc/letsencrypt/renewal/${DOMAIN}.conf`)
    expect(out).toContain(`Simulating renewal of an existing certificate for ${DOMAIN}`)
    expect(out).toMatch(/Congratulations, all simulated renewals succeeded|The dry run was successful/i)
    expect(out).not.toMatch(/Simulated renewals failed|renewal failed|Some renewals failed/i)

    const serialAfter = await certInfo()
    expect(serialAfter).toBe(serialBefore)
    expect(await nginxHash()).toBe(nginxBefore)
    // Le fichier de renouvellement reste identique (aucune trace du serveur de test).
    expect(await renewalConfHash()).toBe(renewalBefore)
    const nginxTest = await execVps(vpsId, 'nginx -t 2>&1')
    expect(nginxTest.stdout).toContain('syntax is ok')
    const certbotList = await execVps(vpsId, `certbot certificates --cert-name ${DOMAIN}`)
    expect(certbotList.stdout).toContain(`Certificate Name: ${DOMAIN}`)
    expect(certbotList.stdout).toContain(DOMAIN)
    expect(certbotList.stdout).not.toMatch(/STAGING|INVALID/i)

    // Le panel répond toujours en HTTPS strict après le dry-run.
    await expectExternalAccess()

    // La minuterie d’auto-renouvellement reste active après le dry-run.
    const timer = await execVps(vpsId, 'systemctl is-enabled certbot.timer; systemctl is-active certbot.timer')
    const [timerEnabled, timerActive] = timer.stdout.trim().split('\n').map((l) => l.trim())
    expect(timerEnabled).toBe('enabled')
    expect(timerActive, 'certbot.timer doit rester active après le dry-run').toBe('active')
  }, 900000)

  it('désinstalle Pterodactyl depuis Services en conservant la base et les services partagés', async () => {
    const svc = await services.getServiceStatus(installId)
    expect(svc.uninstallable).toBe(true)
    await services.uninstallService(installId)
    expect((await services.listServices()).some((s) => s.installationId === installId)).toBe(false)
    await expect(services.uninstallService(installId)).rejects.toThrow(/déjà désinstallé/)

    const res = await execVps(
      vpsId,
      `for p in /var/www/pterodactyl /etc/systemd/system/pteroq.service /etc/cron.d/pterodactyl /etc/nginx/sites-available/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf /etc/letsencrypt/renewal/${DOMAIN}.conf /etc/letsencrypt/live/${DOMAIN}; do
  if [ -e "$p" ]; then echo "RESTE:$p"; fi
done
echo "UNITORS=$(systemctl is-active pteroq.service 2>/dev/null || true)"
echo "UNITS=$(systemctl is-active nginx php8.3-fpm mariadb redis-server 2>/dev/null | tr '\\n' ',' || true)"
echo "NGINXT=$(nginx -t 2>&1 | tr '\\n' ' ' || true)"
echo "DB=$(mariadb -N -B -e "SHOW DATABASES LIKE 'panel';" 2>/dev/null || true)"
echo "DBUSER=$(mariadb -N -B -e "SELECT User FROM mysql.user WHERE User='pterodactyl';" 2>/dev/null || true)"
echo "CERT=$(certbot certificates --cert-name ${DOMAIN} 2>&1 | tr '\\n' ' ' || true)"`,
      { timeoutMs: 180000 }
    )
    expect(res.stdout).not.toContain('RESTE:')
    expect(res.stdout).toMatch(/UNITORS=(inactive|unknown)/)
    expect(res.stdout).toContain('UNITS=active,active,active,active,')
    expect(res.stdout).toContain('syntax is ok')
    expect(res.stdout).toContain('DB=panel')
    expect(res.stdout).toContain('DBUSER=pterodactyl')
    expect(res.stdout).not.toContain(`Certificate Name: ${DOMAIN}`)
  }, 300000)
})

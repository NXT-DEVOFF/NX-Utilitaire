// Live integration test #5 against a REAL, disposable Debian 12/13 or Ubuntu 22.04/24.04/26.04 target (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set (and a public domain is available: NX_LIVE_DOMAIN,
// or an IPv4 target that resolves through sslip.io).
// It runs the real application code (SSH, deployment engine, Vaultwarden installer, services) without mocks
// for SSH or the network. It installs Vaultwarden in domain + HTTPS mode with a real Let’s Encrypt
// certificate, checks external HTTPS access and the automatic renewal timer, then uninstalls Vaultwarden
// through the application and verifies that the container, files, Nginx site and certificate are removed
// while Nginx, Docker and Certbot remain.
// Use a disposable test target whose ports 80 and 443 are reachable from the Internet and whose domain
// (NX_LIVE_DOMAIN) resolves to it.
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     NX_LIVE_DOMAIN=vault.example.com npx vitest run tests/live-vaultwarden-domain.test.ts
// Optional variables: NX_LIVE_DOMAIN (default: vault.<ip-with-dashes>.sslip.io for an IPv4 target).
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
import { validateDomain } from '../src/shared/validators'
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
const DOMAIN =
  (process.env.NX_LIVE_DOMAIN ?? '').trim() || (IPV4_RE.test(HOST) ? `vault.${HOST.replace(/\./g, '-')}.sslip.io` : '')
// The domain is validated before it is interpolated into remote shell commands; the suite is skipped if it is missing or invalid.
const liveDomain = liveWhen(DOMAIN !== '' && validateDomain(DOMAIN) === null)

const SSL_EMAIL = 'admin@nx-vw-test.com'
const params = {
  access_mode: 'domain',
  domain: DOMAIN,
  ssl: 'true',
  ssl_email: SSL_EMAIL,
  port: '8000',
  public_url: '',
  signups_allowed: 'true'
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

liveDomain('Cible Linux réelle — Vaultwarden en mode domaine + HTTPS', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-vw-domain-')
    await setupLiveDatabase(ctx, 'VPS Vaultwarden domaine')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    // If a test failed after a successful installation, uninstall through the application so the target stays clean.
    if (installId) {
      try {
        const meta = JSON.parse(engine.getInstallationRow(installId).meta_json) as { uninstalled?: boolean }
        const row = engine.getInstallationRow(installId)
        if (!meta.uninstalled && row.status === 'success') await services.uninstallService(installId)
      } catch {
        // best effort only
      }
    }
    if (ctx) await closeLiveContext(ctx)
  })

  it('se connecte à la cible prise en charge et vérifie la résolution publique du domaine', async () => {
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
  }, 60000)

  it('refuse le préflight avec domaine ou e-mail Let’s Encrypt invalide, puis valide le préflight réel', async () => {
    const badDomain = await engine.runPreflight({
      softwareId: 'vaultwarden',
      vpsId,
      version: 'latest',
      params: { ...params, domain: 'pas un domaine' }
    })
    expect(badDomain.ok).toBe(false)
    expect(badDomain.checks.some((c) => /Domaine/.test(c.label) && c.status === 'error')).toBe(true)

    const badEmail = await engine.runPreflight({
      softwareId: 'vaultwarden',
      vpsId,
      version: 'latest',
      params: { ...params, ssl_email: '' }
    })
    expect(badEmail.ok).toBe(false)
    expect(badEmail.checks.some((c) => /Let’s Encrypt/.test(c.label) && c.status === 'error')).toBe(true)

    const ok = await engine.runPreflight({ softwareId: 'vaultwarden', vpsId, version: 'latest', params })
    expect(ok.ok, JSON.stringify(ok.checks)).toBe(true)
    expect(ok.checks.every((c) => c.status === 'ok' || c.status === 'warn')).toBe(true)
    expect(ok.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
    expect(ok.checks.find((c) => c.label === 'Port 443')?.status).toBe('ok')
    expect(ok.checks.find((c) => c.label === 'Port 8000')?.status).toBe('ok')
  }, 120000)

  it('installe Vaultwarden réellement avec domaine et certificat Let’s Encrypt', async () => {
    const started = await engine.startDeployments({
      softwareId: 'vaultwarden',
      vpsIds: [vpsId],
      version: 'latest',
      params,
      simulate: false
    })
    expect(started).toHaveLength(1)
    installId = started[0].id
    const done = await waitInstallation(installId, 480000)
    expect(done.status, `${done.error} — ${logsText(installId).slice(-3000)}`).toBe('success')
    expect(done.result.url).toBe(`https://${DOMAIN}`)
    expect(done.result.adminUrl).toBe(`https://${DOMAIN}/admin`)
    // The installer reports the version label of the vaultwarden/server image (for example 1.38.0).
    expect(done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(done.result.notes?.join(' ')).toContain(`Accès par le domaine https://${DOMAIN} avec HTTPS Let’s Encrypt`)

    const logs = engine.getInstallationLogs(installId)
    expect(logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale')).toBe(true)
    const allLogs = logsText(installId)
    expect(allLogs).toContain('Installation du certificat SSL Let’s Encrypt')
    expect(allLogs).not.toContain(PASSWORD)
    expect(allLogs).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)

    const units = await execVps(vpsId, 'systemctl is-active nginx docker | paste -sd, -; systemctl is-enabled nginx docker | paste -sd, -')
    expect(units.stdout.trim().split('\n').map((l) => l.trim())).toEqual(['active,active', 'enabled,enabled'])
    const container = await execVps(vpsId, "docker inspect --format '{{.State.Status}}|{{.Config.Image}}' nx-vaultwarden")
    expect(container.stdout.trim()).toMatch(/^running\|.*vaultwarden\/server/)
    const port = await execVps(vpsId, 'docker port nx-vaultwarden 80/tcp')
    expect(port.stdout.trim()).toBe('127.0.0.1:8000')
    const bind = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | grep ':8000$' | sort -u")
    const bindLines = bind.stdout.trim().split('\n').filter(Boolean)
    expect(bindLines.length, bind.stdout).toBeGreaterThan(0)
    for (const line of bindLines) expect(line).toMatch(/^(127\.0\.0\.1|\[::1\]):8000$/)
    const env = await execVps(
      vpsId,
      "docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-vaultwarden | grep -E '^(DOMAIN|SIGNUPS_ALLOWED)=' | sort | tr '\\n' ' '"
    )
    expect(env.stdout).toContain(`DOMAIN=https://${DOMAIN}`)
    expect(env.stdout).toContain('SIGNUPS_ALLOWED=true')
    const envMode = await execVps(vpsId, "stat -c '%a' /opt/vaultwarden/.env && test -d /opt/vaultwarden/vw-data && echo DATA_OK")
    expect(envMode.stdout.trim().split('\n').map((l) => l.trim())).toEqual(['600', 'DATA_OK'])

    const alive = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8000/alive || true")
    expect(alive.stdout.trim()).toBe('200')
    const configLocal = await execVps(
      vpsId,
      "curl -s --max-time 15 -o /tmp/nx-vw-config.json -w '%{http_code}' --resolve " +
        `${DOMAIN}:443:127.0.0.1 https://${DOMAIN}/api/config; echo; grep -c '"version"' /tmp/nx-vw-config.json; rm -f /tmp/nx-vw-config.json`
    )
    const [cfgCode, cfgVersion] = configLocal.stdout.trim().split('\n').map((l) => l.trim())
    expect(cfgCode).toBe('200')
    expect(Number(cfgVersion)).toBeGreaterThan(0)
    const pageLocal = await execVps(
      vpsId,
      "curl -s -o /tmp/nx-vw-page.html -w '%{http_code}' --max-time 20 --resolve " +
        `${DOMAIN}:443:127.0.0.1 https://${DOMAIN}/; echo; grep -ci 'bitwarden\\|vaultwarden' /tmp/nx-vw-page.html; rm -f /tmp/nx-vw-page.html`
    )
    const [pageCode, pageMatches] = pageLocal.stdout.trim().split('\n').map((l) => l.trim())
    expect(pageCode).toBe('200')
    expect(Number(pageMatches)).toBeGreaterThan(0)
    const redirectLocal = await execVps(
      vpsId,
      `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 -H 'Host: ${DOMAIN}' http://127.0.0.1/`
    )
    expect(redirectLocal.stdout.trim()).toBe(`301 https://${DOMAIN}/`)

    const nginxCfg = await execVps(vpsId, 'cat /etc/nginx/sites-available/nx-vaultwarden.conf')
    expect(nginxCfg.stdout).toContain(`server_name ${DOMAIN};`)
    expect(nginxCfg.stdout).toMatch(/listen 443 ssl/)
    expect(nginxCfg.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/fullchain.pem`)
    expect(nginxCfg.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/privkey.pem`)
    expect(nginxCfg.stdout).toContain('proxy_pass http://127.0.0.1:8000;')
    expect(nginxCfg.stdout).toMatch(/return 301 https:\/\/\$host\$request_uri/)
    const nginxTest = await execVps(vpsId, 'nginx -t 2>&1')
    expect(nginxTest.stdout).toContain('syntax is ok')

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
    const renewalConf = await execVps(vpsId, `cat /etc/letsencrypt/renewal/${DOMAIN}.conf`)
    expect(renewalConf.code).toBe(0)
    expect(renewalConf.stdout).toMatch(/^authenticator = nginx$/m)
    expect(renewalConf.stdout).toMatch(/^installer = nginx$/m)
    expect(renewalConf.stdout).toContain(`/etc/letsencrypt/live/${DOMAIN}/fullchain.pem`)
    const timer = await execVps(
      vpsId,
      'systemctl is-enabled certbot.timer; systemctl is-active certbot.timer; systemctl list-timers --all --no-legend | grep -c certbot.timer || true'
    )
    const [timerEnabled, timerActive, timerListed] = timer.stdout.trim().split('\n').map((l) => l.trim())
    expect(timerEnabled).toBe('enabled')
    expect(timerActive).toBe('active')
    expect(Number(timerListed)).toBeGreaterThanOrEqual(1)

    // Contrôle externe depuis la machine de test : certificat validé strictement (pas de -k).
    const home = await fetchExternal(`https://${DOMAIN}/`)
    expect(home.status).toBe(200)
    expect(home.body).toMatch(/bitwarden|vaultwarden/i)
    expect(home.authorized).toBe(true)
    expect(home.subjectCN).toBe(DOMAIN)
    expect(home.issuer).toMatch(/Let's Encrypt|ISRG/)
    expect(new Date(home.validTo ?? 0).getTime()).toBeGreaterThan(Date.now() + 30 * 86400 * 1000)
    const configExternal = await fetchExternal(`https://${DOMAIN}/api/config`)
    expect(configExternal.status).toBe(200)
    expect(configExternal.body).toContain('"version"')
    const redirect = await fetchHttp(`http://${DOMAIN}/`)
    expect(redirect.status).toBe(301)
    expect(redirect.location).toBe(`https://${DOMAIN}/`)

    const list = await services.listServices()
    const svc = list.find((s) => s.installationId === installId)
    expect(svc, JSON.stringify(list)).toBeDefined()
    expect(svc!.status).toBe('running')
    expect(svc!.type).toBe('docker')
    expect(svc!.uninstallable).toBe(true)
    expect(svc!.domain).toBe(DOMAIN)
    expect(svc!.adminUrl).toBe(`https://${DOMAIN}/admin`)
  }, 540000)

  it('désinstalle Vaultwarden depuis Services en retirant conteneur, site Nginx et certificat', async () => {
    const svc = await services.getServiceStatus(installId)
    expect(svc.uninstallable).toBe(true)
    await services.uninstallService(installId)
    expect((await services.listServices()).some((s) => s.installationId === installId)).toBe(false)
    await expect(services.uninstallService(installId)).rejects.toThrow(/déjà désinstallé/)

    const res = await execVps(
      vpsId,
      `for p in /opt/vaultwarden /etc/nginx/sites-available/nx-vaultwarden.conf /etc/nginx/sites-enabled/nx-vaultwarden.conf /etc/letsencrypt/renewal/${DOMAIN}.conf /etc/letsencrypt/live/${DOMAIN}; do
  if [ -e "$p" ]; then echo "RESTE:$p"; fi
done
echo "CONTAINER=$(docker ps -a --format '{{.Names}}' | grep -c '^nx-vaultwarden$' || true)"
echo "PORT=$(ss -ltnH | awk '{print $4}' | grep -c ':8000$' || true)"
echo "UNITS=$(systemctl is-active nginx docker 2>/dev/null | tr '\\n' ',' || true)"
echo "NGINXT=$(nginx -t 2>&1 | tr '\\n' ' ' || true)"
echo "CERT=$(certbot certificates --cert-name ${DOMAIN} 2>&1 | tr '\\n' ' ' || true)"`,
      { timeoutMs: 180000 }
    )
    expect(res.stdout).not.toContain('RESTE:')
    expect(res.stdout).toContain('CONTAINER=0')
    expect(res.stdout).toContain('PORT=0')
    expect(res.stdout).toContain('UNITS=active,active,')
    expect(res.stdout).toContain('syntax is ok')
    expect(res.stdout).not.toContain(`Certificate Name: ${DOMAIN}`)
    // Le port 80 ne sert plus Vaultwarden (le site Nginx a été retiré).
    const webAfter = await execVps(
      vpsId,
      `curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H 'Host: ${DOMAIN}' http://127.0.0.1/ || true`
    )
    expect(webAfter.stdout.trim()).not.toBe('502')
  }, 300000)
})

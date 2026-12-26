// Live integration test against a REAL, disposable Debian 12/13, Ubuntu 22.04/24.04/26.04, AlmaLinux, Rocky Linux
// or Fedora target (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set, and three public domains can be built:
//   - by default, <service>.<ip-with-dashes>.sslip.io for an IPv4 target (dockge, jellyfin, n8n subdomains);
//   - or from NX_LIVE_DOMAIN (base domain: the tests use dockge.<base>, jellyfin.<base> and n8n.<base>);
//   - exact names can be set with NX_LIVE_DOMAIN_DOCKGE, NX_LIVE_DOMAIN_JELLYFIN and NX_LIVE_DOMAIN_N8N.
// All three names must resolve publicly to the target. HTTPS (Let’s Encrypt) is enabled by default; set
// NX_LIVE_SSL=false (and optionally NX_LIVE_SSL_EMAIL) for an HTTP-only run without certificates.
// For each service, the test checks preflight validation, installation in domain mode, local listening only
// (127.0.0.1), Nginx virtual host, local and external access through the domain, Let’s Encrypt certificate and
// certbot.timer when HTTPS is enabled, n8n public URL variables, Dockge /opt/stacks preservation, then uninstalls
// through Services and checks that the stack, files, port, Nginx site and certificate are removed while Nginx and
// Docker remain. Nginx, Docker and Certbot stay installed on the target; failed installs are cleaned in afterAll.
// Run it alone (never in parallel with another live test on the same VPS):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     NX_LIVE_DOMAIN=lab.example.com npx vitest run tests/live-new-services-domain.test.ts
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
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
  type LiveContext
} from './helpers/liveHarness'
import {
  NEW_SERVICES,
  domainParams,
  deployNewService,
  assertServiceRunning,
  assertNoSecretsInLogs,
  prepareDockgeStacksMarker,
  assertDockgeStacksPreserved,
  uninstallNewService,
  safeCleanupNewService,
  type AccessOptions,
  type NewServiceId,
  type NewServiceSpec,
  type HttpCheck
} from './helpers/liveNewServices'

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/
const BASE_DOMAIN =
  (process.env.NX_LIVE_DOMAIN ?? '').trim().replace(/\.$/, '') ||
  (IPV4_RE.test(HOST) ? `${HOST.replace(/\./g, '-')}.sslip.io` : '')
const perService = (id: NewServiceId): string =>
  (process.env[`NX_LIVE_DOMAIN_${id.toUpperCase()}`] ?? '').trim().replace(/\.$/, '')
const DOMAINS: Record<NewServiceId, string> = {
  dockge: perService('dockge') || (BASE_DOMAIN ? `dockge.${BASE_DOMAIN}` : ''),
  jellyfin: perService('jellyfin') || (BASE_DOMAIN ? `jellyfin.${BASE_DOMAIN}` : ''),
  n8n: perService('n8n') || (BASE_DOMAIN ? `n8n.${BASE_DOMAIN}` : '')
}
const domainsValid = NEW_SERVICES.every((s) => DOMAINS[s.id] !== '' && validateDomain(DOMAINS[s.id]) === null)
const liveDomain = liveWhen(domainsValid)
const SSL_ENABLED = (process.env.NX_LIVE_SSL ?? 'true').trim().toLowerCase() !== 'false'
const SSL_EMAIL = (process.env.NX_LIVE_SSL_EMAIL ?? '').trim() || 'admin@nx-live-test.com'

let ctx: LiveContext | undefined
let vpsId = ''
const pending: { id: string; spec: NewServiceSpec; access: AccessOptions }[] = []
const installationIds: string[] = []

function accessFor(spec: NewServiceSpec): Extract<AccessOptions, { mode: 'domain' }> {
  return { mode: 'domain', domain: DOMAINS[spec.id], ssl: SSL_ENABLED }
}

interface ExternalResponse {
  status: number
  body: string
  location: string
  subjectCN?: string
  issuer?: string
  validTo?: string
  authorized?: boolean
}

// `agent: false` forces a new TLS connection with a full handshake: a resumed session returns an empty certificate.
function fetchExternal(url: string, follow = false, depth = 0): Promise<ExternalResponse> {
  const isHttps = url.startsWith('https://')
  return new Promise((resolve, reject) => {
    const onResponse = (res: http.IncomingMessage): void => {
      const status = res.statusCode ?? 0
      const location = String(res.headers.location ?? '')
      let meta: Pick<ExternalResponse, 'subjectCN' | 'issuer' | 'validTo' | 'authorized'> = {}
      if (isHttps) {
        const socket = res.socket as import('node:tls').TLSSocket
        const cert = socket.getPeerCertificate()
        const rawCN = cert?.subject?.CN
        meta = {
          subjectCN: Array.isArray(rawCN) ? rawCN[0] : rawCN,
          issuer: cert?.issuer?.O ? `${cert.issuer.O}${cert.issuer.CN ? ` (${cert.issuer.CN})` : ''}` : undefined,
          validTo: cert?.valid_to,
          authorized: socket.authorized === true
        }
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (body.length < 200000) body += chunk
      })
      res.on('end', () => {
        if (follow && [301, 302, 303, 307, 308].includes(status) && location && depth < 4) {
          const next = new URL(location, url).toString()
          fetchExternal(next, true, depth + 1)
            .then((nextRes) => resolve({ ...nextRes, ...(isHttps ? meta : {}), location: nextRes.location || location }))
            .catch(reject)
          return
        }
        resolve({ status, body, location, ...meta })
      })
    }
    const req = isHttps
      ? https.get(url, { timeout: 30000, agent: false }, onResponse)
      : http.get(url, { timeout: 15000, agent: false }, onResponse)
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout HTTP externe : ${url}`))
    })
    req.on('error', reject)
  })
}

async function assertNginxSite(spec: NewServiceSpec, domain: string, ssl: boolean): Promise<void> {
  // Debian/Ubuntu use sites-available; RHEL-family distributions use conf.d.
  const cfg = await execVps(
    vpsId,
    `if [ -f /etc/nginx/sites-available/${spec.slug}.conf ]; then cat /etc/nginx/sites-available/${spec.slug}.conf; else cat /etc/nginx/conf.d/${spec.slug}.conf; fi`
  )
  expect(cfg.stdout).toContain(`server_name ${domain};`)
  expect(cfg.stdout).toContain(`proxy_pass http://127.0.0.1:${spec.port};`)
  if (ssl) {
    expect(cfg.stdout).toMatch(/listen 443 ssl/)
    expect(cfg.stdout).toContain(`/etc/letsencrypt/live/${domain}/fullchain.pem`)
    expect(cfg.stdout).toContain(`/etc/letsencrypt/live/${domain}/privkey.pem`)
    expect(cfg.stdout).toMatch(/return 301 https:\/\/\$host\$request_uri/)
  } else {
    expect(cfg.stdout).toMatch(/listen 80;/)
    expect(cfg.stdout).not.toMatch(/listen 443 ssl/)
  }
  const nginxTest = await execVps(vpsId, 'nginx -t 2>&1')
  expect(nginxTest.stdout).toContain('syntax is ok')
}

async function assertCertificate(domain: string): Promise<void> {
  const cert = await execVps(
    vpsId,
    `openssl x509 -in /etc/letsencrypt/live/${domain}/fullchain.pem -noout -issuer -subject -dates && openssl x509 -in /etc/letsencrypt/live/${domain}/fullchain.pem -noout -checkend 2592000 >/dev/null && echo VALID_30D`
  )
  expect(cert.code).toBe(0)
  expect(cert.stdout).toMatch(/issuer=.*Let's Encrypt|issuer=.*(ISRG|R\d+|E\d+)/i)
  expect(cert.stdout).toContain(`subject=CN = ${domain}`)
  expect(cert.stdout).toContain('VALID_30D')
  const list = await execVps(vpsId, `certbot certificates --cert-name ${domain}`)
  expect(list.stdout).toContain(`Certificate Name: ${domain}`)
  const renewal = await execVps(vpsId, `cat /etc/letsencrypt/renewal/${domain}.conf`)
  expect(renewal.stdout).toMatch(/^authenticator = nginx$/m)
  expect(renewal.stdout).toMatch(/^installer = nginx$/m)
  expect(renewal.stdout).toContain(`/etc/letsencrypt/live/${domain}/fullchain.pem`)
  const timer = await execVps(vpsId, 'systemctl is-enabled certbot.timer; systemctl is-active certbot.timer')
  expect(timer.stdout.trim().split(/\r?\n/).map((l) => l.trim())).toEqual(['enabled', 'active'])
}

async function assertExternalAccess(spec: NewServiceSpec, domain: string, ssl: boolean): Promise<void> {
  const checkResponse = (check: HttpCheck, res: ExternalResponse): void => {
    expect(String(res.status), `${spec.name} externe ${check.path} : code HTTP`).toMatch(check.status)
    expect(res.body, `${spec.name} externe ${check.path} : contenu « ${check.pattern} » absent`).toMatch(check.pattern)
  }
  if (ssl) {
    for (const check of spec.checks) {
      const res = await fetchExternal(`https://${domain}${check.path}`, true)
      checkResponse(check, res)
      expect(res.authorized, `${spec.name} : certificat refusé par Node`).toBe(true)
      expect(res.subjectCN).toBe(domain)
      expect(res.issuer).toMatch(/Let's Encrypt|ISRG/)
      expect(new Date(res.validTo ?? 0).getTime()).toBeGreaterThan(Date.now() + 30 * 86400 * 1000)
    }
    const redirect = await fetchExternal(`http://${domain}/`, false)
    expect(redirect.status).toBe(301)
    expect(redirect.location).toBe(`https://${domain}/`)
  } else {
    for (const check of spec.checks) {
      checkResponse(check, await fetchExternal(`http://${domain}${check.path}`, true))
    }
  }
}

liveDomain('Cible Linux réelle — Dockge, Jellyfin et n8n en mode domaine', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-new-services-domain-')
    await setupLiveDatabase(ctx, 'VPS Test Dockge Jellyfin n8n domaine')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    for (const item of [...pending].reverse()) {
      await safeCleanupNewService(vpsId, item.id, item.spec, item.access)
    }
    if (ctx) await closeLiveContext(ctx)
  }, 600000)

  it('se connecte à la cible, vérifie la résolution DNS des sous-domaines et les préflights des trois services', async () => {
    for (const spec of NEW_SERVICES) {
      const domain = DOMAINS[spec.id]
      const resolved = await dns.lookup(domain, { all: true })
      expect(resolved.length, `${domain} ne se résout pas`).toBeGreaterThan(0)
      if (IPV4_RE.test(HOST)) {
        expect(resolved.some((a) => a.family === 4 && a.address === HOST), `${domain} ne pointe pas vers ${HOST}`).toBe(true)
      }
    }

    const res = await vpsService.testConnection({ host: HOST, port: PORT, username: USER, authType: 'password', password: PASSWORD })
    expect(res.ok, res.message).toBe(true)
    expect(res.fingerprint).toMatch(/^SHA256:/)
    expect(['debian', 'ubuntu', 'almalinux', 'rocky', 'fedora']).toContain(res.info?.osId)
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')

    for (const spec of NEW_SERVICES) {
      const domain = DOMAINS[spec.id]
      const valid = domainParams(spec, domain, SSL_ENABLED, SSL_EMAIL)
      const badDomain = await engine.runPreflight({
        softwareId: spec.id,
        vpsId,
        version: spec.version,
        params: { ...valid, domain: 'pas un domaine' }
      })
      expect(badDomain.ok, `${spec.name} : domaine invalide accepté`).toBe(false)
      expect(badDomain.checks.some((c) => /Domaine/.test(c.label) && c.status === 'error')).toBe(true)

      if (SSL_ENABLED) {
        const badEmail = await engine.runPreflight({
          softwareId: spec.id,
          vpsId,
          version: spec.version,
          params: { ...valid, ssl_email: '' }
        })
        expect(badEmail.ok, `${spec.name} : e-mail Let’s Encrypt vide accepté`).toBe(false)
        expect(badEmail.checks.some((c) => /Let’s Encrypt/.test(c.label) && c.status === 'error')).toBe(true)
      }

      const ok = await engine.runPreflight({ softwareId: spec.id, vpsId, version: spec.version, params: valid })
      expect(ok.ok, `${spec.name} préflight : ${JSON.stringify(ok.checks)}`).toBe(true)
      expect(ok.checks.every((c) => c.status === 'ok' || c.status === 'warn')).toBe(true)
      expect(ok.checks.find((c) => c.label === `Port ${spec.port}`)?.status).toBe('ok')
      expect(ok.checks.find((c) => c.label === 'Port 80')?.status).toBe('ok')
      if (SSL_ENABLED) expect(ok.checks.find((c) => c.label === 'Port 443')?.status).toBe('ok')
    }
  }, 300000)

  for (const spec of NEW_SERVICES) {
    it(
      `installe ${spec.name} en mode domaine${SSL_ENABLED ? ' + HTTPS' : ' HTTP'}, vérifie l’accès public puis désinstalle`,
      async () => {
        const access = accessFor(spec)
        const domain = access.domain
        const scheme = access.ssl ? 'https' : 'http'
        const { id, done } = await deployNewService(
          vpsId,
          spec,
          domainParams(spec, domain, access.ssl, SSL_EMAIL),
          spec.timeoutMs.domain,
          (createdId) => {
            pending.push({ id: createdId, spec, access })
            installationIds.push(createdId)
          }
        )
        expect(done.result.url).toBe(`${scheme}://${domain}`)
        expect(done.result.adminUrl).toBe(`${scheme}://${domain}`)
        expect(done.result.version).toBe(spec.version)

        await assertServiceRunning(vpsId, id, spec, access)
        await assertNginxSite(spec, domain, access.ssl)
        if (access.ssl) await assertCertificate(domain)
        await assertExternalAccess(spec, domain, access.ssl)

        await prepareDockgeStacksMarker(vpsId, spec)
        await uninstallNewService(vpsId, id, spec, access)
        await assertDockgeStacksPreserved(vpsId, spec)
      },
      spec.timeoutMs.domain + 240000
    )
  }

  it('ne stocke aucun secret en clair dans les journaux des installations', () => {
    expect(installationIds.length).toBe(NEW_SERVICES.length)
    assertNoSecretsInLogs(installationIds)
  })
})

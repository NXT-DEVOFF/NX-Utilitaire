// Shared helpers for the real-VPS tests of the three newest services: Dockge, Jellyfin and n8n.
// The tests using this file are skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set.
import http from 'node:http'
import { expect } from 'vitest'
import { execVps } from '../../src/main/ssh/scriptRunner'
import * as engine from '../../src/main/deployment/engine'
import * as services from '../../src/main/services/serviceManager'
import { shellSingleQuote, validateDomain } from '../../src/shared/validators'
import { LIVE_HOST, LIVE_PASS, logsText, tailLogs, waitInstallation } from './liveHarness'

export type NewServiceId = 'dockge' | 'jellyfin' | 'n8n'

export type AccessOptions = { mode: 'ip' } | { mode: 'domain'; domain: string; ssl: boolean }

export interface HttpCheck {
  path: string
  /** Expected HTTP status code(s), for example /^200$/ or /^[23]\d\d$/. */
  status: RegExp
  /** Pattern checked in the external response body. */
  pattern: RegExp
  /** Same pattern as a POSIX ERE expression for grep -E on the VPS. */
  grep: string
}

export interface NewServiceSpec {
  id: NewServiceId
  name: string
  version: string
  dir: string
  container: string
  /** Nginx site slug used by the installer. */
  slug: string
  port: number
  internalPort: number
  image: string
  dataDirs: string[]
  checks: HttpCheck[]
  timeoutMs: { ip: number; domain: number }
  /** Labels written by the installer in the "Vérification finale" step. */
  finalLabels: string[]
}

export const NEW_SERVICES: NewServiceSpec[] = [
  {
    id: 'dockge',
    name: 'Dockge',
    version: 'stable',
    dir: '/opt/dockge',
    container: 'nx-dockge',
    slug: 'nx-dockge',
    port: 5001,
    internalPort: 5001,
    image: 'louislam/dockge:1',
    dataDirs: ['/opt/dockge/data'],
    checks: [{ path: '/', status: /^[23]\d\d$/, pattern: /dockge/i, grep: 'dockge' }],
    timeoutMs: { ip: 600000, domain: 720000 },
    finalLabels: ['Conteneur en cours d’exécution', 'Interface web']
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    version: 'latest',
    dir: '/opt/jellyfin',
    container: 'nx-jellyfin',
    slug: 'nx-jellyfin',
    port: 8096,
    internalPort: 8096,
    image: 'jellyfin/jellyfin:latest',
    dataDirs: ['/opt/jellyfin/config', '/opt/jellyfin/cache', '/opt/jellyfin/media'],
    checks: [
      { path: '/health', status: /^200$/, pattern: /healthy/i, grep: 'healthy' },
      { path: '/', status: /^[23]\d\d$/, pattern: /jellyfin/i, grep: 'jellyfin' }
    ],
    timeoutMs: { ip: 720000, domain: 900000 },
    finalLabels: ['Conteneur en cours d’exécution', 'API de santé (/health)', 'Interface web']
  },
  {
    id: 'n8n',
    name: 'n8n',
    version: 'latest',
    dir: '/opt/n8n',
    container: 'nx-n8n',
    slug: 'nx-n8n',
    port: 5678,
    internalPort: 5678,
    image: 'docker.n8n.io/n8nio/n8n:latest',
    dataDirs: ['/opt/n8n/n8n_data'],
    checks: [
      { path: '/healthz', status: /^200$/, pattern: /"status"\s*:\s*"ok"/i, grep: '"status"[[:space:]]*:[[:space:]]*"ok"' },
      { path: '/', status: /^[23]\d\d$/, pattern: /n8n/i, grep: 'n8n' }
    ],
    timeoutMs: { ip: 720000, domain: 900000 },
    finalLabels: ['Conteneur en cours d’exécution', 'API de santé (/healthz)', 'Interface web']
  }
]

export function ipParams(spec: NewServiceSpec): Record<string, string> {
  return { access_mode: 'ip', port: String(spec.port) }
}

export function domainParams(spec: NewServiceSpec, domain: string, ssl: boolean, sslEmail: string): Record<string, string> {
  return {
    access_mode: 'domain',
    domain,
    ssl: ssl ? 'true' : 'false',
    ssl_email: ssl ? sslEmail : '',
    port: String(spec.port)
  }
}

export async function deployNewService(
  vpsId: string,
  spec: NewServiceSpec,
  params: Record<string, string>,
  timeoutMs: number,
  onCreated: (id: string) => void
): Promise<{ id: string; done: ReturnType<typeof engine.getInstallation> }> {
  const pre = await engine.runPreflight({ softwareId: spec.id, vpsId, version: spec.version, params })
  expect(pre.ok, `${spec.name} préflight : ${JSON.stringify(pre.checks)}`).toBe(true)
  const started = await engine.startDeployments({
    softwareId: spec.id,
    vpsIds: [vpsId],
    version: spec.version,
    params,
    simulate: false
  })
  expect(started).toHaveLength(1)
  const id = started[0].id
  onCreated(id)
  const done = await waitInstallation(id, timeoutMs)
  expect(done.status, `${spec.name} : ${done.error} — ${tailLogs(id)}`).toBe('success')
  return { id, done }
}

interface HttpResult {
  code: string
  matches: number
}

async function localIpCheck(vpsId: string, port: number, check: HttpCheck): Promise<HttpResult> {
  const url = `http://127.0.0.1:${port}${check.path}`
  const res = await execVps(
    vpsId,
    `TMP=/tmp/nx-live-http-$$; CODE=$(curl -sL --noproxy '*' -o "$TMP" -w '%{http_code}' --max-time 20 ${shellSingleQuote(url)} || true); MATCH=$(grep -Eic ${shellSingleQuote(check.grep)} "$TMP" 2>/dev/null || true); rm -f "$TMP"; printf '%s\\n%s\\n' "$CODE" "$MATCH"`
  )
  const [code = '', match = '0'] = res.stdout.trim().split(/\r?\n/).map((l) => l.trim())
  return { code, matches: Number(match) || 0 }
}

async function localDomainCheck(vpsId: string, domain: string, ssl: boolean, check: HttpCheck): Promise<HttpResult> {
  const target = ssl
    ? `--resolve ${shellSingleQuote(`${domain}:443:127.0.0.1`)} ${shellSingleQuote(`https://${domain}${check.path}`)}`
    : `-H ${shellSingleQuote(`Host: ${domain}`)} ${shellSingleQuote(`http://127.0.0.1${check.path}`)}`
  const res = await execVps(
    vpsId,
    `TMP=/tmp/nx-live-domain-$$; CODE=$(curl -sL --max-time 30 --noproxy '*' ${target} -o "$TMP" -w '%{http_code}' || true); MATCH=$(grep -Eic ${shellSingleQuote(check.grep)} "$TMP" 2>/dev/null || true); rm -f "$TMP"; printf '%s\\n%s\\n' "$CODE" "$MATCH"`
  )
  const [code = '', match = '0'] = res.stdout.trim().split(/\r?\n/).map((l) => l.trim())
  return { code, matches: Number(match) || 0 }
}

function expectHttpCheck(spec: NewServiceSpec, check: HttpCheck, result: HttpResult, where: string): void {
  expect(result.code, `${spec.name} ${where} ${check.path} : code HTTP inattendu`).toMatch(check.status)
  expect(result.matches, `${spec.name} ${where} ${check.path} : contenu « ${check.pattern} » absent`).toBeGreaterThan(0)
}

export async function assertIpAccess(vpsId: string, spec: NewServiceSpec): Promise<void> {
  for (const check of spec.checks) {
    expectHttpCheck(spec, check, await localIpCheck(vpsId, spec.port, check), 'local')
  }
}

interface ExternalHttpResponse {
  status: number
  body: string
  location: string
}

// HTTP request from the test machine, to check that the port is really reachable through the public IP.
function externalHttp(url: string, depth = 0): Promise<ExternalHttpResponse> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 20000, agent: false }, (res) => {
      const status = res.statusCode ?? 0
      const location = String(res.headers.location ?? '')
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (body.length < 200000) body += chunk
      })
      res.on('end', () => {
        if ([301, 302, 303, 307, 308].includes(status) && location && depth < 4) {
          const next = new URL(location, url).toString()
          externalHttp(next, depth + 1).then(resolve).catch(reject)
          return
        }
        resolve({ status, body, location })
      })
    })
    req.on('timeout', () => req.destroy(new Error(`Timeout HTTP externe : ${url}`)))
    req.on('error', reject)
  })
}

export async function assertIpExternalAccess(spec: NewServiceSpec): Promise<void> {
  const host = LIVE_HOST.includes(':') ? `[${LIVE_HOST}]` : LIVE_HOST
  for (const check of spec.checks) {
    const res = await externalHttp(`http://${host}:${spec.port}${check.path}`)
    expect(String(res.status), `${spec.name} externe ${check.path} : code HTTP`).toMatch(check.status)
    expect(res.body, `${spec.name} externe ${check.path} : contenu « ${check.pattern} » absent`).toMatch(check.pattern)
  }
}

export async function assertDomainLocalAccess(vpsId: string, spec: NewServiceSpec, domain: string, ssl: boolean): Promise<void> {
  for (const check of spec.checks) {
    expectHttpCheck(spec, check, await localDomainCheck(vpsId, domain, ssl, check), 'domaine local')
  }
  if (ssl) {
    const redirect = await execVps(
      vpsId,
      `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 20 --noproxy '*' -H ${shellSingleQuote(`Host: ${domain}`)} http://127.0.0.1/ || true`
    )
    expect(redirect.stdout.trim()).toBe(`301 https://${domain}/`)
  }
}

function expectedN8nEnv(access: AccessOptions, spec: NewServiceSpec): Record<string, string> {
  const domain = access.mode === 'domain' ? access.domain : ''
  const ssl = access.mode === 'domain' && access.ssl
  const protocol = ssl ? 'https' : 'http'
  const publicHost = access.mode === 'domain' ? domain : LIVE_HOST
  return {
    N8N_HOST: publicHost,
    N8N_PORT: String(spec.internalPort),
    N8N_PROTOCOL: protocol,
    N8N_SECURE_COOKIE: ssl ? 'true' : 'false',
    WEBHOOK_URL: access.mode === 'domain' ? `${protocol}://${publicHost}/` : `${protocol}://${publicHost}:${spec.port}/`
  }
}

export async function assertServiceRunning(
  vpsId: string,
  installationId: string,
  spec: NewServiceSpec,
  access: AccessOptions
): Promise<void> {
  const list = await services.listServices()
  const row = list.find((s) => s.installationId === installationId)
  expect(row, `${spec.name} absent de Services : ${JSON.stringify(list)}`).toBeDefined()
  expect(row!.status).toBe('running')
  expect(row!.type).toBe('docker')
  expect(row!.uninstallable).toBe(true)
  const status = await services.getServiceStatus(installationId)
  expect(status.status).toBe('running')
  expect(status.installedVersion).toBe(spec.version)
  expect(status.uninstallable).toBe(true)
  if (access.mode === 'domain') {
    expect(row!.domain).toBe(access.domain)
    expect(row!.adminUrl).toBe(`${access.ssl ? 'https' : 'http'}://${access.domain}`)
  }

  const container = await execVps(
    vpsId,
    `docker inspect --format '{{.State.Status}}|{{.Config.Image}}' ${spec.container}`
  )
  expect(container.stdout.trim()).toBe(`running|${spec.image}`)
  const compose = await execVps(
    vpsId,
    `docker compose --project-directory ${shellSingleQuote(spec.dir)} -f ${shellSingleQuote(`${spec.dir}/docker-compose.yml`)} ps --status running -q 2>/dev/null | wc -l`
  )
  expect(compose.stdout.trim()).toBe('1')
  const envMode = await execVps(vpsId, `stat -c '%a' ${shellSingleQuote(`${spec.dir}/.env`)}`)
  expect(envMode.stdout.trim()).toBe('600')
  const dataDirs = await execVps(
    vpsId,
    spec.dataDirs.map((d) => `test -d ${shellSingleQuote(d)}`).join(' && ') + ' && echo OK'
  )
  expect(dataDirs.stdout.trim()).toBe('OK')

  const expectedBind = access.mode === 'domain' ? '127.0.0.1' : '0.0.0.0'
  const port = await execVps(vpsId, `docker port ${spec.container} ${spec.internalPort}/tcp`)
  expect(port.stdout.trim()).toBe(`${expectedBind}:${spec.port}`)
  const bind = await execVps(vpsId, `ss -ltnH | awk '{print $4}' | grep ':${spec.port}$' | sort -u`)
  const bindLines = bind.stdout.trim().split(/\r?\n/).filter(Boolean)
  expect(bindLines.length, `aucune écoute sur le port ${spec.port} : ${bind.stdout}`).toBeGreaterThan(0)
  const allowedBind =
    access.mode === 'domain'
      ? new RegExp(`^(127\\.0\\.0\\.1|\\[::1\\]):${spec.port}$`)
      : new RegExp(`^(0\\.0\\.0\\.0|\\[::\\]):${spec.port}$`)
  for (const line of bindLines) expect(line, `écoute inattendue ${line}`).toMatch(allowedBind)

  if (spec.id === 'n8n') {
    const env = await execVps(
      vpsId,
      `docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' ${spec.container}`
    )
    const lines = new Set(env.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    for (const [key, value] of Object.entries(expectedN8nEnv(access, spec))) {
      expect(lines.has(`${key}=${value}`), `${key}=${value} absent de ${env.stdout}`).toBe(true)
    }
    const owner = await execVps(vpsId, `stat -c '%u:%g' ${shellSingleQuote(spec.dataDirs[0])}`)
    expect(owner.stdout.trim()).toBe('1000:1000')
  }
  if (spec.id === 'dockge') {
    const env = await execVps(
      vpsId,
      `docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' ${spec.container}`
    )
    expect(env.stdout).toContain('DOCKGE_STACKS_DIR=/opt/stacks')
    const mounts = await execVps(
      vpsId,
      `docker inspect --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}' ${spec.container}`
    )
    const mountLines = mounts.stdout.split(/\r?\n/).map((l) => l.trim())
    expect(mountLines).toContain('/var/run/docker.sock -> /var/run/docker.sock')
    expect(mountLines).toContain('/opt/stacks -> /opt/stacks')
  }

  const logs = engine.getInstallationLogs(installationId)
  expect(logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale')).toBe(true)
  for (const label of spec.finalLabels) {
    expect(
      logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale' && l.message.includes(label)),
      `${spec.name} : contrôle final « ${label} » absent`
    ).toBe(true)
  }
  if (access.mode === 'domain') {
    expect(
      logs.some((l) => l.level === 'success' && l.stepTitle === 'Vérification finale' && l.message.includes('Accès par le domaine'))
    ).toBe(true)
  }
  const all = logsText(installationId)
  expect(all).not.toContain(LIVE_PASS)
  expect(all).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)

  if (access.mode === 'domain') await assertDomainLocalAccess(vpsId, spec, access.domain, access.ssl)
  else await assertIpAccess(vpsId, spec)
}

export async function expectPortFree(vpsId: string, port: number): Promise<void> {
  let count = '1'
  for (let i = 0; i < 15; i++) {
    const res = await execVps(vpsId, `ss -ltnH | awk '{print $4}' | grep -c ':${port}$' || true`)
    count = res.stdout.trim()
    if (count === '0') return
    await new Promise((r) => setTimeout(r, 1000))
  }
  expect(count, `port ${port} encore en écoute`).toBe('0')
}

export async function prepareDockgeStacksMarker(vpsId: string, spec: NewServiceSpec): Promise<void> {
  if (spec.id !== 'dockge') return
  await execVps(
    vpsId,
    "mkdir -p /opt/stacks/nx-live-test-keep && printf 'services: {}\\n' > /opt/stacks/nx-live-test-keep/compose.yaml"
  )
}

/** Checks that Dockge kept /opt/stacks after its own files were removed, then removes the test marker. */
export async function assertDockgeStacksPreserved(vpsId: string, spec: NewServiceSpec): Promise<void> {
  if (spec.id !== 'dockge') return
  const kept = await execVps(
    vpsId,
    'test -f /opt/stacks/nx-live-test-keep/compose.yaml && echo kept || echo lost'
  )
  expect(kept.stdout.trim(), 'Dockge doit conserver /opt/stacks à la désinstallation').toBe('kept')
  await execVps(vpsId, 'rm -rf /opt/stacks/nx-live-test-keep; rmdir /opt/stacks 2>/dev/null || true')
}

export function assertNoSecretsInLogs(ids: string[]): void {
  expect(ids.length).toBeGreaterThan(0)
  for (const id of ids) {
    const all = logsText(id)
    expect(all).not.toContain(LIVE_PASS)
    expect(all).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)
  }
}

export async function uninstallNewService(
  vpsId: string,
  installationId: string,
  spec: NewServiceSpec,
  access: AccessOptions
): Promise<void> {
  await services.uninstallService(installationId)
  expect((await services.listServices()).some((s) => s.installationId === installationId)).toBe(false)
  const meta = JSON.parse(engine.getInstallationRow(installationId).meta_json) as { uninstalled?: boolean }
  expect(meta.uninstalled).toBe(true)
  await expect(services.uninstallService(installationId)).rejects.toThrow(/déjà désinstallé/)

  const dir = await execVps(vpsId, `test ! -e ${shellSingleQuote(spec.dir)} && echo clean || echo present`)
  expect(dir.stdout.trim(), `${spec.name} : répertoire ${spec.dir}`).toBe('clean')
  const containers = await execVps(
    vpsId,
    `docker ps -a --format '{{.Names}}' | grep -c '^${spec.container}$' || true`
  )
  expect(containers.stdout.trim(), `${spec.name} : conteneur ${spec.container}`).toBe('0')
  await expectPortFree(vpsId, spec.port)

  if (access.mode === 'domain') {
    const sites = [
      `/etc/nginx/sites-enabled/${spec.slug}.conf`,
      `/etc/nginx/sites-available/${spec.slug}.conf`,
      `/etc/nginx/conf.d/${spec.slug}.conf`
    ]
    const siteCheck = await execVps(
      vpsId,
      sites.map((p) => `test ! -e ${shellSingleQuote(p)}`).join(' && ') + ' && echo clean || echo present'
    )
    expect(siteCheck.stdout.trim(), `${spec.name} : configuration Nginx restante`).toBe('clean')
    const nginx = await execVps(vpsId, 'nginx -t 2>&1 || true')
    expect(nginx.stdout).toContain('syntax is ok')
    const units = await execVps(vpsId, 'systemctl is-active nginx docker 2>/dev/null | paste -sd, -')
    expect(units.stdout.trim()).toBe('active,active')
    if (access.ssl) {
      const domain = safeDomain(access.domain)
      const certCheck = await execVps(
        vpsId,
        `test ! -e ${shellSingleQuote(`/etc/letsencrypt/live/${domain}`)} && test ! -e ${shellSingleQuote(`/etc/letsencrypt/renewal/${domain}.conf`)} && echo clean || echo present`
      )
      expect(certCheck.stdout.trim(), `${spec.name} : certificat Let’s Encrypt restant`).toBe('clean')
      const certbot = await execVps(vpsId, `certbot certificates --cert-name ${shellSingleQuote(domain)} 2>&1 || true`)
      expect(certbot.stdout).not.toContain(`Certificate Name: ${domain}`)
    }
  }
}

function safeDomain(domain: string): string {
  if (validateDomain(domain) !== null) throw new Error(`Domaine invalide pour le nettoyage : ${domain}`)
  return domain
}

/** Removes a partially installed stack, its Nginx site and (if HTTPS was enabled) its certificate. */
export async function directCleanupNewService(
  vpsId: string,
  spec: NewServiceSpec,
  access?: AccessOptions
): Promise<void> {
  try {
    await execVps(
      vpsId,
      `if [ -f ${shellSingleQuote(`${spec.dir}/docker-compose.yml`)} ]; then docker compose --project-directory ${shellSingleQuote(spec.dir)} -f ${shellSingleQuote(`${spec.dir}/docker-compose.yml`)} down -v --remove-orphans >/dev/null 2>&1 || true; fi; rm -rf ${shellSingleQuote(spec.dir)}`
    )
    if (access?.mode === 'domain') {
      const domain = safeDomain(access.domain)
      const sites = [
        `/etc/nginx/sites-enabled/${spec.slug}.conf`,
        `/etc/nginx/sites-available/${spec.slug}.conf`,
        `/etc/nginx/conf.d/${spec.slug}.conf`
      ]
      let command = `rm -f ${sites.map((p) => shellSingleQuote(p)).join(' ')}`
      if (access.ssl) {
        command += `; if [ -f ${shellSingleQuote(`/etc/letsencrypt/renewal/${domain}.conf`)} ]; then certbot delete --cert-name ${shellSingleQuote(domain)} --non-interactive >/dev/null 2>&1 || true; fi`
      }
      command += '; if command -v nginx >/dev/null 2>&1; then nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true; fi'
      await execVps(vpsId, command)
    }
    if (spec.id === 'dockge') {
      await execVps(vpsId, 'rm -rf /opt/stacks/nx-live-test-keep; rmdir /opt/stacks 2>/dev/null || true')
    }
  } catch {
    // Best effort only: the target is disposable.
  }
}

/** Uninstalls through the application when possible, then removes anything the uninstall flow left behind. */
export async function safeCleanupNewService(
  vpsId: string,
  installationId: string,
  spec: NewServiceSpec,
  access?: AccessOptions
): Promise<void> {
  try {
    const row = engine.getInstallationRow(installationId)
    const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean }
    if (row.status === 'success' && !meta.uninstalled) await services.uninstallService(installationId)
  } catch {
    // Row missing or uninstall failed: use the direct cleanup below.
  }
  await directCleanupNewService(vpsId, spec, access)
}

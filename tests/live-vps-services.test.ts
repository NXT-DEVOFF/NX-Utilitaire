// Live integration test #3 against a REAL Debian 12 VPS (root account). Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set.
// It installs, verifies and removes (or cleans up) the 15 services added to the catalogue: PostgreSQL, Apache, Caddy, Adminer,
// Traefik, Watchtower, Netdata, Beszel, Vaultwarden, Silo (S3), Gitea, WireGuard, Cloudflare Tunnel (invalid token refusal),
// Nextcloud and GitLab CE. All Docker stacks use services.uninstallService (real uninstall flow); supported native
// services (Apache, Caddy, Adminer, WireGuard) are uninstalled through services.uninstallService too, while PostgreSQL
// (database) is removed manually in cleanup.
// Run it alone, after the other live tests (it must not run in parallel on the same VPS):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='...' npx vitest run tests/live-vps-services.test.ts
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

const ctx = createLiveContext('nx-live-services-')
let vpsId = ''
// Captured before any test (and any Docker stack) so cleanup restores the VPS forwarding state as found.
let initialIpForward = '0'
const cleanups: { name: string; fn: () => Promise<void> }[] = []
const installationIds: { id: string; secrets: string[] }[] = []

function addCleanup(name: string, fn: () => Promise<void>): void {
  cleanups.push({ name, fn })
}

async function pull(): Promise<void> {
  await execVps(vpsId, 'docker pull hello-world >/dev/null 2>&1 || true', { timeoutMs: 120000 })
}

async function freePorts(ports: number[]): Promise<void> {
  const pattern = ports.join('|')
  const res = await execVps(vpsId, `ss -ltnH | awk '{print $4}' | grep -cE ':(${pattern})$' || true`)
  expect(res.stdout.trim(), `ports encore en écoute : ${ports.join(', ')}`).toBe('0')
}

async function deployAndWait(
  softwareId: string,
  version: string,
  params: Record<string, string>,
  timeoutMs: number,
  secrets: string[] = []
): Promise<{ id: string; done: ReturnType<typeof engine.getInstallation> }> {
  const pre = await engine.runPreflight({ softwareId, vpsId, version, params })
  expect(pre.ok, `${softwareId} préflight : ${JSON.stringify(pre.checks)}`).toBe(true)
  const started = await engine.startDeployments({ softwareId, vpsIds: [vpsId], version, params, simulate: false })
  expect(started).toHaveLength(1)
  const id = started[0].id
  installationIds.push({ id, secrets })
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

async function safeUninstallStack(id: string, dir: string): Promise<void> {
  try {
    const row = engine.getInstallationRow(id)
    const meta = JSON.parse(row.meta_json) as { uninstalled?: boolean }
    if (row.status === 'success' && !meta.uninstalled) {
      await services.uninstallService(id)
      return
    }
  } catch {
    // fall through to direct cleanup
  }
  try {
    await execVps(vpsId, `if [ -f '${dir}/docker-compose.yml' ]; then docker compose --project-directory '${dir}' -f '${dir}/docker-compose.yml' down -v --remove-orphans || true; fi; rm -rf '${dir}'`)
  } catch {
    // best effort
  }
}

live('VPS réel — 15 nouveaux services (installation, vérification, désinstallation)', () => {
  beforeAll(async () => {
    await setupLiveDatabase(ctx, 'VPS Test réel 3')
    vpsId = ctx.vpsId
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(vps.info?.osId).toBe('debian')
    expect(vps.info?.osVersion).toBe('12')
    expect(vps.info?.docker).toBe(true)
    const fwd = await execVps(vpsId, "cat /proc/sys/net/ipv4/ip_forward | tr -d '[:space:]'")
    initialIpForward = fwd.stdout.trim() || '0'
    await pull()
  }, 120000)

  afterAll(async () => {
    for (const c of [...cleanups].reverse()) {
      try {
        await c.fn()
      } catch {
        // best effort only
      }
    }
    await closeLiveContext(ctx)
  }, 480000)

  it('installe PostgreSQL réellement (rôle + base, écoute locale), vérifie SQL puis nettoie', async () => {
    const params = { db_name: 'nx_pg_db', db_user: 'nx_pg_user', db_password: 'PgPass_2026x', port: '5432', expose: 'false' }
    addCleanup('postgresql', async () => {
      await execVps(vpsId, "deb=$(dpkg -l 'postgresql*' 2>/dev/null | awk '/^ii/{print $2}' | tr '\\n' ' '); if [ -n \"$deb\" ]; then DEBIAN_FRONTEND=noninteractive apt-get purge -y $deb >/dev/null 2>&1 || true; fi; apt-get autoremove -y >/dev/null 2>&1 || true; rm -rf /etc/postgresql /var/lib/postgresql /var/log/postgresql")
    })
    const { id, done } = await deployAndWait('postgresql', 'distro', params, 480000, [params.db_password])
    expect(done.result.version).toMatch(/^\d+\.\d+/)
    expect(done.result.username).toBe('nx_pg_user')
    await expectService(id, 'systemd', false)
    await expect(services.uninstallService(id)).rejects.toThrow(/pas prise en charge/)
    const db = await execVps(vpsId, `runuser -u postgres -- psql -p 5432 -tAc "SELECT datname FROM pg_database WHERE datname='nx_pg_db'" | tr -d '[:space:]'`)
    expect(db.stdout.trim()).toBe('nx_pg_db')
    const login = await execVps(vpsId, `PGPASSWORD='PgPass_2026x' psql -h 127.0.0.1 -p 5432 -U nx_pg_user -d nx_pg_db -tAc 'SELECT 42;' | tr -d '[:space:]'`)
    expect(login.stdout.trim()).toBe('42')
    // Local-only listening: no non-loopback listener on 5432.
    const external = await execVps(vpsId, `ss -ltnH | awk '{print $4}' | grep ':5432$' | grep -vcE '^(127\\.0\\.0\\.1|\\[::1\\]):5432$' || true`)
    expect(external.stdout.trim()).toBe('0')
    expect(logsText(id)).not.toContain('PgPass_2026x')
  }, 540000)

  it('installe Apache sur un port personnalisé (8088), vérifie la page Apache puis nettoie', async () => {
    addCleanup('apache', async () => {
      await execVps(vpsId, 'systemctl disable --now apache2 >/dev/null 2>&1 || true; DEBIAN_FRONTEND=noninteractive apt-get purge -y apache2 apache2-bin apache2-data apache2-utils >/dev/null 2>&1 || true; apt-get autoremove -y >/dev/null 2>&1 || true; rm -rf /etc/apache2 /srv/nx-apache')
    })
    const { id, done } = await deployAndWait('apache', 'distro', { port: '8088' }, 300000)
    expect(done.result.url).toBe(`http://${HOST}:8088`)
    expect(done.result.version).toMatch(/^2\.4\./)
    await expectService(id, 'systemd', true)
    const page = await execVps(vpsId, "curl -s -o /tmp/nx-apache.html -w '%{http_code}' --max-time 10 http://127.0.0.1:8088/; echo; grep -ci apache /tmp/nx-apache.html; rm -f /tmp/nx-apache.html")
    const [code, matches] = page.stdout.trim().split('\n').map((l) => l.trim())
    expect(code).toBe('200')
    expect(Number(matches)).toBeGreaterThan(0)
    const listen = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | grep -c ':8088$' || true")
    expect(Number(listen.stdout.trim())).toBeGreaterThan(0)
    await services.uninstallService(id)
    expect((await services.listServices()).some((s) => s.installationId === id)).toBe(false)
    const meta = JSON.parse(engine.getInstallationRow(id).meta_json) as { uninstalled?: boolean }
    expect(meta.uninstalled).toBe(true)
    const gone = await execVps(vpsId, 'command -v apache2 >/dev/null 2>&1 && echo present || echo clean')
    expect(gone.stdout.trim()).toBe('clean')
    await freePorts([8088])
  }, 330000)

  it('installe Caddy depuis le dépôt officiel (site statique sans domaine, port 8088), vérifie puis nettoie', async () => {
    addCleanup('caddy', async () => {
      await execVps(vpsId, 'systemctl disable --now caddy >/dev/null 2>&1 || true; DEBIAN_FRONTEND=noninteractive apt-get purge -y caddy >/dev/null 2>&1 || true; rm -f /etc/apt/sources.list.d/caddy-stable.list /usr/share/keyrings/caddy-stable-archive-keyring.gpg; apt-get update >/dev/null 2>&1 || true; rm -rf /etc/caddy /srv/nxcaddy /var/lib/caddy /var/log/caddy')
    })
    const params = { site_mode: 'static', proxy_target: '', domain: '', ssl_email: '', port: '8088' }
    const { id, done } = await deployAndWait('caddy', 'stable', params, 360000)
    expect(done.result.url).toBe(`http://${HOST}:8088`)
    expect(done.result.version).toMatch(/^2\.\d+\.\d+/)
    await expectService(id, 'systemd', true)
    const caddyfile = await execVps(vpsId, 'cat /etc/caddy/Caddyfile')
    expect(caddyfile.stdout).toContain(':8088 {')
    expect(caddyfile.stdout).toContain('file_server')
    expect(caddyfile.stdout).not.toContain('reverse_proxy')
    const page = await execVps(vpsId, "curl -s --max-time 10 http://127.0.0.1:8088/ | grep -c 'NX-UTILITAIRE'")
    expect(Number(page.stdout.trim())).toBeGreaterThan(0)
    await services.uninstallService(id)
    expect((await services.listServices()).some((s) => s.installationId === id)).toBe(false)
    const gone = await execVps(vpsId, 'command -v caddy >/dev/null 2>&1 && echo present || echo clean')
    expect(gone.stdout.trim()).toBe('clean')
    await freePorts([8088])
  }, 390000)

  it('installe Adminer (port 8089, sans domaine), vérifie HTTP Basic et la page PHP, sans casser phpMyAdmin', async () => {
    addCleanup('adminer', async () => {
      await execVps(vpsId, 'rm -f /etc/nginx/sites-enabled/nx-adminer.conf /etc/nginx/sites-available/nx-adminer.conf /etc/nginx/.htpasswd-adminer; rm -rf /usr/share/adminer; nginx -t >/dev/null 2>&1 && systemctl reload nginx || true')
    })
    const versions = await getInstaller('adminer').getAvailableVersions()
    const version = versions[0]?.value ?? ''
    expect(version).toMatch(/^\d+\.\d+\.\d+$/)
    const params = { port: '8089', domain: '', ssl: 'false', ssl_email: '', web_user: 'dbadmin', web_password: 'AdminerWeb_2026' }
    const { id, done } = await deployAndWait('adminer', version, params, 420000, [params.web_password])
    expect(done.result.url).toBe(`http://${HOST}:8089`)
    expect(done.result.version).toBe(version)
    expect(done.result.username).toBe('dbadmin')
    await expectService(id, 'systemd', true)
    const noAuth = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:8089/ || true")
    expect(noAuth.stdout.trim()).toBe('401')
    const auth = await execVps(
      vpsId,
      "curl -s -u dbadmin:AdminerWeb_2026 -o /tmp/nx-adminer.html -w '%{http_code}' --max-time 20 http://127.0.0.1:8089/; echo; grep -ci adminer /tmp/nx-adminer.html; rm -f /tmp/nx-adminer.html"
    )
    const [code, matches] = auth.stdout.trim().split('\n').map((l) => l.trim())
    expect(code).toBe('200')
    expect(Number(matches)).toBeGreaterThan(0)
    const perms = await execVps(vpsId, "stat -c '%a' /etc/nginx/.htpasswd-adminer && head -c 60 /usr/share/adminer/index.php | grep -c '<?php'")
    const [mode, phpTag] = perms.stdout.trim().split('\n').map((l) => l.trim())
    expect(mode).toBe('640')
    expect(Number(phpTag)).toBe(1)
    // The existing phpMyAdmin virtual host still answers: read its server_name from the Nginx config (no hardcoded domain).
    const pma = await execVps(
      vpsId,
      "SN=$(grep -hoE '^[[:space:]]*server_name[[:space:]]+[^_][^;]*' /etc/nginx/sites-enabled/nx-phpmyadmin.conf 2>/dev/null | head -n1 | awk '{print $2}'); if [ -z \"$SN\" ]; then echo NO_SERVER_NAME; else curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H \"Host: $SN\" http://127.0.0.1/ || true; fi"
    )
    expect(pma.stdout.trim(), 'vhost phpMyAdmin toujours servi (HTTP 401 attendu)').toBe('401')
    expect(logsText(id)).not.toContain('AdminerWeb_2026')
    await services.uninstallService(id)
    expect((await services.listServices()).some((s) => s.installationId === id)).toBe(false)
    const gone = await execVps(vpsId, 'test ! -e /usr/share/adminer/index.php && test ! -e /etc/nginx/sites-enabled/nx-adminer.conf && echo clean || echo present')
    expect(gone.stdout.trim()).toBe('clean')
  }, 450000)

  it('installe Traefik v3.8 (ports personnalisés), vérifie le tableau de bord protégé (401/200) puis désinstalle', async () => {
    const params = { http_port: '8081', https_port: '8444', dashboard_port: '8082', dashboard_user: 'nxadmin', dashboard_password: 'TraefikPass_2026' }
    let id = ''
    addCleanup('traefik', async () => safeUninstallStack(id, '/opt/traefik'))
    const res = await deployAndWait('traefik', 'v3.8', params, 480000, [params.dashboard_password])
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:8082/dashboard/`)
    expect(res.done.result.username).toBe('nxadmin')
    expect(res.done.result.version).toMatch(/^3\.8\./)
    await expectService(id, 'docker', true)
    const noAuth = await execVps(vpsId, "echo \"DASH=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8082/dashboard/ || true)\"; echo \"API=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8082/api/overview || true)\"")
    expect(noAuth.stdout).toContain('DASH=401')
    expect(noAuth.stdout).toContain('API=401')
    const auth = await execVps(
      vpsId,
      "curl -s -u nxadmin:TraefikPass_2026 -o /tmp/nx-traefik-overview.json -w '%{http_code}' --max-time 10 http://127.0.0.1:8082/api/overview; echo; grep -c '\"routers\"' /tmp/nx-traefik-overview.json; rm -f /tmp/nx-traefik-overview.json"
    )
    const [code, routers] = auth.stdout.trim().split('\n').map((l) => l.trim())
    expect(code).toBe('200')
    expect(Number(routers)).toBeGreaterThan(0)
    const dash = await execVps(vpsId, "curl -s -u nxadmin:TraefikPass_2026 -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8082/dashboard/ || true")
    expect(['200', '301', '302']).toContain(dash.stdout.trim())
    const files = await execVps(vpsId, "stat -c '%a' /opt/traefik/.env; grep -c 'basicauth.users=nxadmin:' /opt/traefik/docker-compose.yml; grep -c 'TraefikPass_2026' /opt/traefik/docker-compose.yml || true")
    const [envMode, hasUser, plainPass] = files.stdout.trim().split('\n').map((l) => l.trim())
    expect(envMode).toBe('600')
    expect(Number(hasUser)).toBe(1)
    expect(Number(plainPass)).toBe(0)
    expect(logsText(id)).not.toContain('TraefikPass_2026')
    await expectStackRemoved(id, 'Traefik', '/opt/traefik', 'nx-traefik')
    await freePorts([8081, 8444, 8082])
  }, 540000)

  it('installe Watchtower (fork nickfedor, mode opt-in) puis désinstalle', async () => {
    let id = ''
    addCleanup('watchtower', async () => safeUninstallStack(id, '/opt/watchtower'))
    const res = await deployAndWait('watchtower', 'latest', { schedule: '0 0 4 * * *' }, 360000)
    id = res.id
    expect(res.done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    const env = await execVps(vpsId, "docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-watchtower")
    expect(env.stdout).toContain('WATCHTOWER_LABEL_ENABLE=true')
    expect(env.stdout).toContain('WATCHTOWER_CLEANUP=true')
    expect(env.stdout).toContain('WATCHTOWER_SCHEDULE=0 0 4 * * *')
    const image = await execVps(vpsId, "docker inspect --format '{{.Config.Image}}' nx-watchtower")
    expect(image.stdout.trim()).toBe('nickfedor/watchtower:latest')
    const logs = await execVps(vpsId, 'docker logs nx-watchtower 2>&1 | tail -n 12')
    expect(logs.stdout).toMatch(/Next scheduled run|Session done/)
    await expectStackRemoved(id, 'Watchtower', '/opt/watchtower', 'nx-watchtower')
  }, 390000)

  it('installe Netdata (port personnalisé via NETDATA_LISTENER_PORT), vérifie /api/v1/info puis désinstalle', async () => {
    let id = ''
    addCleanup('netdata', async () => safeUninstallStack(id, '/opt/netdata'))
    const res = await deployAndWait('netdata', 'stable', { port: '19997' }, 480000)
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:19997`)
    expect(res.done.result.version).toMatch(/^2\.\d+/)
    await expectService(id, 'docker', true)
    const info = await execVps(vpsId, "curl -fsS --max-time 10 http://127.0.0.1:19997/api/v1/info | grep -o '\"version\":\"[^\"]*\"' | head -n1")
    expect(info.stdout).toMatch(/"version":"v?2\.\d+/)
    const mode = await execVps(vpsId, "docker inspect --format '{{.HostConfig.NetworkMode}}' nx-netdata")
    expect(mode.stdout.trim()).toBe('host')
    await expectStackRemoved(id, 'Netdata', '/opt/netdata', 'nx-netdata', 'netdata_')
    await freePorts([19997])
  }, 540000)

  it('installe le hub Beszel, vérifie /api/health et l’interface puis désinstalle', async () => {
    let id = ''
    addCleanup('beszel', async () => safeUninstallStack(id, '/opt/beszel'))
    const res = await deployAndWait('beszel', 'latest', { port: '8090' }, 360000)
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:8090`)
    await expectService(id, 'docker', true)
    const health = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8090/api/health || true")
    expect(health.stdout.trim()).toBe('200')
    const page = await execVps(vpsId, "curl -s -o /tmp/nx-beszel.html -w '%{http_code}' --max-time 10 http://127.0.0.1:8090/; echo; grep -ci beszel /tmp/nx-beszel.html; rm -f /tmp/nx-beszel.html")
    const [code, matches] = page.stdout.trim().split('\n').map((l) => l.trim())
    expect(Number(code)).toBeGreaterThanOrEqual(200)
    expect(Math.floor(Number(code) / 100)).toBe(2)
    expect(Number(matches)).toBeGreaterThan(0)
    await expectStackRemoved(id, 'Beszel', '/opt/beszel', 'nx-beszel')
    await freePorts([8090])
  }, 390000)

  it('installe Vaultwarden (écoute 127.0.0.1 uniquement), vérifie /alive puis désinstalle', async () => {
    let id = ''
    addCleanup('vaultwarden', async () => safeUninstallStack(id, '/opt/vaultwarden'))
    const params = { port: '8000', public_url: '', signups_allowed: 'true' }
    const res = await deployAndWait('vaultwarden', 'latest', params, 360000)
    id = res.id
    await expectService(id, 'docker', true)
    const alive = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8000/alive || true")
    expect(alive.stdout.trim()).toBe('200')
    const web = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8000/ || true")
    expect(['200', '301', '302', '303', '307', '308']).toContain(web.stdout.trim())
    const bind = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | grep ':8000$' | sort -u | tr '\\n' ' '")
    expect(bind.stdout).toContain('127.0.0.1:8000')
    expect(bind.stdout).not.toContain('0.0.0.0:8000')
    expect(bind.stdout).not.toContain('[::]:8000')
    const env = await execVps(vpsId, "docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-vaultwarden | grep -E '^(DOMAIN|SIGNUPS_ALLOWED)=' | sort | tr '\\n' ' '")
    expect(env.stdout).toContain('DOMAIN=http://127.0.0.1:8000')
    expect(env.stdout).toContain('SIGNUPS_ALLOWED=true')
    const envMode = await execVps(vpsId, "stat -c '%a' /opt/vaultwarden/.env")
    expect(envMode.stdout.trim()).toBe('600')
    await expectStackRemoved(id, 'Vaultwarden', '/opt/vaultwarden', 'nx-vaultwarden')
    await freePorts([8000])
  }, 390000)

  it('installe Silo (stockage S3, image épinglée), vérifie l’API S3, le refus anonyme et la console puis désinstalle', async () => {
    let id = ''
    addCleanup('silo', async () => safeUninstallStack(id, '/opt/silo'))
    const params = { api_port: '9000', console_port: '9001', root_user: 'silo-admin', root_password: 'SiloPass_2026' }
    const version = 'RELEASE.2026-12-16T00-00-00Z'
    const res = await deployAndWait('silo', version, params, 540000, [params.root_password])
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:9001`)
    expect(res.done.result.version).toBe(version)
    expect(res.done.result.username).toBe('silo-admin')
    await expectService(id, 'docker', true)
    const live = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:9000/minio/health/live || true")
    expect(live.stdout.trim()).toBe('200')
    const anon = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:9000/ || true")
    expect(anon.stdout.trim()).toBe('403')
    // S3 credentials work: signed request to list buckets (AWS SigV4 via curl).
    const signed = await execVps(
      vpsId,
      `curl -s --max-time 15 --aws-sigv4 'aws:amz:us-east-1:s3' --user 'silo-admin:SiloPass_2026' http://127.0.0.1:9000/ | grep -c 'ListAllMyBucketsResult' || true`
    )
    expect(Number(signed.stdout.trim())).toBeGreaterThan(0)
    const image = await execVps(vpsId, "docker inspect --format '{{.Config.Image}}' nx-silo")
    expect(image.stdout.trim()).toBe(`docker.io/pgsty/silo:${version}`)
    expect(logsText(id)).not.toContain('SiloPass_2026')
    await expectStackRemoved(id, 'Silo', '/opt/silo', 'nx-silo')
    await freePorts([9000, 9001])
  }, 600000)

  it('installe Gitea (web 3000, SSH Git 2222), vérifie l’API de santé et le port SSH puis désinstalle', async () => {
    let id = ''
    addCleanup('gitea', async () => safeUninstallStack(id, '/opt/gitea'))
    const res = await deployAndWait('gitea', 'latest', { http_port: '3000', ssh_port: '2222' }, 420000)
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:3000`)
    expect(res.done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    const health = await execVps(vpsId, "curl -s -o /tmp/nx-gitea-health.json -w '%{http_code}' --max-time 10 http://127.0.0.1:3000/api/healthz; echo; grep -c '\"pass\"' /tmp/nx-gitea-health.json; rm -f /tmp/nx-gitea-health.json")
    const [hcode, pass] = health.stdout.trim().split('\n').map((l) => l.trim())
    expect(hcode).toBe('200')
    expect(Number(pass)).toBeGreaterThan(0)
    const page = await execVps(vpsId, "curl -s --max-time 10 http://127.0.0.1:3000/ | grep -ci gitea")
    expect(Number(page.stdout.trim())).toBeGreaterThan(0)
    // Before the first web installation the /api/v1/version route returns 404 (install page mode); the binary version is authoritative.
    const ver = await execVps(vpsId, 'docker exec nx-gitea gitea --version | head -n1')
    expect(ver.stdout).toMatch(/gitea version\s+\d+\.\d+\.\d+/i)
    const ssh = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | grep -c ':2222$' || true")
    expect(Number(ssh.stdout.trim())).toBeGreaterThan(0)
    const owner = await execVps(vpsId, "stat -c '%u:%g' /opt/gitea/data")
    expect(owner.stdout.trim()).toBe('1000:1000')
    await expectStackRemoved(id, 'Gitea', '/opt/gitea', 'nx-gitea')
    await freePorts([3000, 2222])
  }, 450000)

  it('installe WireGuard (wg0, clé client, NAT), vérifie l’interface et le pair puis nettoie', async () => {
    await execVps(vpsId, 'command -v wg >/dev/null 2>&1 || { apt-get update -y >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y wireguard-tools >/dev/null; }; command -v wg', { timeoutMs: 180000 })
    const keygen = await execVps(vpsId, 'wg genkey | tee /tmp/nx-wg-client.key | wg pubkey')
    const clientPub = keygen.stdout.trim().split('\n').pop()?.trim() ?? ''
    expect(clientPub).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    addCleanup('wireguard', async () => {
      await execVps(
        vpsId,
        `wg-quick down wg0 >/dev/null 2>&1 || true; systemctl disable wg-quick@wg0 >/dev/null 2>&1 || true; rm -f /etc/wireguard/wg0.conf /etc/wireguard/server_private.key /etc/sysctl.d/99-nx-wireguard.conf /tmp/nx-wg-client.key; sysctl -w net.ipv4.ip_forward=${initialIpForward} >/dev/null 2>&1 || true; DEBIAN_FRONTEND=noninteractive apt-get purge -y wireguard wireguard-tools >/dev/null 2>&1 || true; apt-get autoremove -y >/dev/null 2>&1 || true`
      )
    })
    const params = {
      listen_port: '51820',
      address: '10.99.0.1/24',
      client_public_key: clientPub,
      client_allowed_ips: '10.99.0.2/32',
      egress_interface: '',
      masquerade: 'true'
    }
    const { id, done } = await deployAndWait('wireguard', 'distro', params, 360000)
    expect(done.result.version).toContain('wireguard-tools')
    await expectService(id, 'systemd', true)
    const show = await execVps(vpsId, 'wg show wg0')
    expect(show.stdout).toContain('interface: wg0')
    expect(show.stdout).toContain('listening port: 51820')
    expect(show.stdout).toContain(clientPub)
    const addr = await execVps(vpsId, "ip -4 -o addr show dev wg0 | awk '{print $4}' | tr '\\n' ' '")
    expect(addr.stdout).toContain('10.99.0.1/24')
    const perms = await execVps(vpsId, "stat -c '%a' /etc/wireguard/wg0.conf /etc/wireguard/server_private.key | tr '\\n' ' '")
    expect(perms.stdout.trim()).toBe('600 600')
    const forward = await execVps(vpsId, "cat /proc/sys/net/ipv4/ip_forward | tr -d '[:space:]'")
    expect(forward.stdout.trim()).toBe('1')
    const nat = await execVps(vpsId, "iptables -t nat -S POSTROUTING | grep -c 'MASQUERADE' || true")
    expect(Number(nat.stdout.trim())).toBeGreaterThan(0)
    const conf = await execVps(vpsId, "grep -c '^PostUp = .*iptables' /etc/wireguard/wg0.conf; grep -c '^PrivateKey = ' /etc/wireguard/wg0.conf")
    const [postUp, privateLine] = conf.stdout.trim().split('\n').map((l) => l.trim())
    expect(Number(postUp)).toBe(1)
    expect(Number(privateLine)).toBe(1)
    // The generated server private key never appears in the installation logs.
    const srvPriv = await execVps(vpsId, 'cat /etc/wireguard/server_private.key')
    expect(logsText(id)).not.toContain(srvPriv.stdout.trim())
    await services.uninstallService(id)
    expect((await services.listServices()).some((s) => s.installationId === id)).toBe(false)
    const gone = await execVps(vpsId, 'systemctl is-active --quiet wg-quick@wg0 2>/dev/null && echo present || echo clean; test ! -e /etc/wireguard/wg0.conf && echo conf-clean || echo conf-present')
    expect(gone.stdout.trim().split('\n').map((l) => l.trim())).toEqual(['clean', 'conf-clean'])
  }, 390000)

  it('Cloudflare Tunnel : refuse un jeton invalide avec un message clair, sans jamais journaliser le jeton', async () => {
    const fakeToken = 'ZXhhbXBsZS10b3VrZW4taW52YWxpZC1mb3ItdGVzdC1vbmx5LTAwMDE='
    addCleanup('cloudflare-tunnel', async () => {
      await execVps(vpsId, "if [ -f /opt/cloudflare-tunnel/docker-compose.yml ]; then docker compose --project-directory /opt/cloudflare-tunnel -f /opt/cloudflare-tunnel/docker-compose.yml down -v --remove-orphans || true; fi; rm -rf /opt/cloudflare-tunnel")
    })
    const params = { tunnel_token: fakeToken }
    const pre = await engine.runPreflight({ softwareId: 'cloudflare-tunnel', vpsId, version: 'latest', params })
    expect(pre.ok, JSON.stringify(pre.checks)).toBe(true)
    // Empty token is rejected before any SSH operation.
    await expect(engine.startDeployments({ softwareId: 'cloudflare-tunnel', vpsIds: [vpsId], version: 'latest', params: { tunnel_token: '' }, simulate: false })).rejects.toThrow(/requis/i)
    const started = await engine.startDeployments({ softwareId: 'cloudflare-tunnel', vpsIds: [vpsId], version: 'latest', params, simulate: false })
    const id = started[0].id
    installationIds.push({ id, secrets: [fakeToken] })
    const done = await waitInstallation(id, 240000)
    expect(done.status).toBe('failed')
    const allLogs = logsText(id)
    expect(`${done.error}\n${allLogs}`).not.toContain(fakeToken)
    expect(`${done.error}\n${allLogs}`).toMatch(/Jeton de tunnel refusé|n’a pas établi de connexion|tunnel/i)
    // The engine removes the failed Compose stack automatically (no container, no /opt directory left).
    const auto = await execVps(vpsId, "test ! -e /opt/cloudflare-tunnel && echo clean || echo present; docker ps -a --format '{{.Names}}' | grep -c '^nx-cloudflared$' || true")
    const [autoDir, autoContainer] = auto.stdout.trim().split('\n').map((l) => l.trim())
    expect(autoDir, 'répertoire supprimé automatiquement').toBe('clean')
    expect(autoContainer, 'conteneur supprimé automatiquement').toBe('0')
    // The connector must not stay registered; the stack is removed by cleanup.
    await execVps(vpsId, "if [ -f /opt/cloudflare-tunnel/docker-compose.yml ]; then docker compose --project-directory /opt/cloudflare-tunnel -f /opt/cloudflare-tunnel/docker-compose.yml down -v --remove-orphans || true; fi; rm -rf /opt/cloudflare-tunnel")
    const left = await execVps(vpsId, "test ! -e /opt/cloudflare-tunnel && echo clean || echo present")
    expect(left.stdout.trim()).toBe('clean')
  }, 300000)

  it('installe Nextcloud (pile officielle apache + MariaDB + Redis + cron), vérifie installed=true puis désinstalle', async () => {
    let id = ''
    addCleanup('nextcloud', async () => safeUninstallStack(id, '/opt/nextcloud'))
    const params = { port: '8085', admin_user: 'ncadmin', admin_password: 'NextcloudAdmin_2026', db_password: 'NextcloudDb_2026', domain: '' }
    const res = await deployAndWait('nextcloud', 'latest', params, 900000, [params.admin_password, params.db_password])
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:8085`)
    expect(res.done.result.username).toBe('ncadmin')
    expect(res.done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    const status = await execVps(vpsId, "curl -fsS --max-time 15 http://127.0.0.1:8085/status.php | tr -d '\\n\\r'")
    expect(status.stdout).toMatch(/"installed"\s*:\s*true/)
    expect(status.stdout).toMatch(/"versionstring"\s*:\s*"\d+\.\d+\.\d+/)
    const login = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:8085/login || true")
    expect(['200', '303']).toContain(login.stdout.trim())
    const running = await execVps(vpsId, "docker compose --project-directory /opt/nextcloud -f /opt/nextcloud/docker-compose.yml ps --status running -q | wc -l")
    expect(Number(running.stdout.trim())).toBe(4)
    const env = await execVps(vpsId, "docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' nx-nextcloud | grep -c '^NEXTCLOUD_TRUSTED_DOMAINS=" + HOST + "' || true")
    expect(Number(env.stdout.trim())).toBe(1)
    const envMode = await execVps(vpsId, "stat -c '%a' /opt/nextcloud/.env")
    expect(envMode.stdout.trim()).toBe('600')
    const all = logsText(id)
    expect(all).not.toContain('NextcloudAdmin_2026')
    expect(all).not.toContain('NextcloudDb_2026')
    await expectStackRemoved(id, 'Nextcloud', '/opt/nextcloud', 'nx-nextcloud', 'nextcloud_')
    await freePorts([8085])
  }, 960000)

  it('installe GitLab CE (ports 8929/2424, compte root initial), vérifie la page de connexion puis désinstalle', async () => {
    let id = ''
    addCleanup('gitlab', async () => safeUninstallStack(id, '/opt/gitlab'))
    const params = { http_port: '8929', ssh_port: '2424', domain: '', root_password: 'GitlabRoot_2026' }
    const res = await deployAndWait('gitlab', 'latest', params, 2100000, [params.root_password])
    id = res.id
    expect(res.done.result.url).toBe(`http://${HOST}:8929`)
    expect(res.done.result.username).toBe('root')
    expect(res.done.result.version).toMatch(/^\d+\.\d+\.\d+/)
    await expectService(id, 'docker', true)
    // GitLab 19 restricts /-/health and /-/readiness with an IP allowlist (localhost only; 404 behind Docker NAT).
    // The public sign-in page is the end-to-end readiness check used by the installer.
    const signIn = await execVps(vpsId, "curl -s -o /tmp/nx-gitlab-signin.html -w '%{http_code}' --max-time 20 http://127.0.0.1:8929/users/sign_in; echo; grep -ci 'gitlab' /tmp/nx-gitlab-signin.html; grep -io '<title>[^<]*' /tmp/nx-gitlab-signin.html | head -n1; rm -f /tmp/nx-gitlab-signin.html")
    const [signInCode, gitlabCount, signInTitle] = signIn.stdout.trim().split('\n').map((l) => l.trim())
    expect(signInCode).toBe('200')
    expect(Number(gitlabCount)).toBeGreaterThan(0)
    expect(signInTitle).toContain('GitLab')
    const root = await execVps(vpsId, "curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1:8929/ || true")
    expect(['200', '301', '302', '303']).toContain(root.stdout.trim())
    const ssh = await execVps(vpsId, "ss -ltnH | awk '{print $4}' | grep -c ':2424$' || true")
    expect(Number(ssh.stdout.trim())).toBeGreaterThan(0)
    // GitLab 19 evaluates GITLAB_OMNIBUS_CONFIG at reconfigure time (the values are not copied into gitlab.rb):
    // check the transmitted configuration and its effective result (NGINX listens on the external_url port 8929).
    const conf = await execVps(
      vpsId,
      "docker exec nx-gitlab printenv GITLAB_OMNIBUS_CONFIG | grep -c \"^external_url 'http://\"; docker exec nx-gitlab printenv GITLAB_OMNIBUS_CONFIG | grep -c 'gitlab_shell_ssh_port.*= 2424'; docker exec nx-gitlab grep -c 'listen \\*:8929' /var/opt/gitlab/nginx/conf/service_conf/gitlab-rails.conf"
    )
    const [extUrl, sshPort, nginxListen] = conf.stdout.trim().split('\n').map((l) => l.trim())
    expect(Number(extUrl)).toBe(1)
    expect(Number(sshPort)).toBe(1)
    expect(Number(nginxListen)).toBe(1)
    // Official GITLAB_ROOT_PASSWORD variable is set and the initial root password file is not generated.
    const rootEnv = await execVps(vpsId, "docker exec nx-gitlab printenv GITLAB_ROOT_PASSWORD | grep -c '^GitlabRoot_2026$' || true; docker exec nx-gitlab sh -c 'test -f /etc/gitlab/initial_root_password && echo present || echo absent'")
    const [envCount, rootFile] = rootEnv.stdout.trim().split('\n').map((l) => l.trim())
    expect(Number(envCount)).toBe(1)
    expect(rootFile).toBe('absent')
    expect(logsText(id)).not.toContain('GitlabRoot_2026')
    await expectStackRemoved(id, 'GitLab', '/opt/gitlab', 'nx-gitlab')
    await freePorts([8929, 2424])
  }, 2300000)

  it('ne stocke aucun secret en clair dans les journaux des installations', () => {
    expect(installationIds.length).toBeGreaterThan(0)
    for (const { id, secrets } of installationIds) {
      const all = logsText(id)
      expect(all).not.toContain(PASSWORD)
      expect(all).not.toMatch(/enc:[A-Za-z0-9+/=]{8,}/)
      for (const s of secrets) expect(all, `secret dans les journaux de ${id}`).not.toContain(s)
    }
  })
})

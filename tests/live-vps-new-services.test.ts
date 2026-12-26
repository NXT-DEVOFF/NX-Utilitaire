// Live integration test against a REAL disposable Debian 12/13, Ubuntu 22.04/24.04/26.04, AlmaLinux, Rocky Linux
// or Fedora VPS (root account).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set.
// It runs the real application code (SSH, deployment engine, installers, services) without mocks for SSH or the
// network. For Dockge, Jellyfin and n8n it checks direct IP access: installation, official image, container,
// port binding (0.0.0.0), persistent folders, health endpoint and web page, final verification, Docker socket
// and /opt/stacks for Dockge, n8n environment variables (including the webhook URL with the exposed port), then
// uninstalls each stack through Services and checks that containers, files and ports are removed while the
// /opt/stacks folder of Dockge is preserved. If a test fails after installation, afterAll removes the stack,
// its files and its port listener.
// Run it alone (never in parallel with another live test on the same VPS):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PORT=22 NX_LIVE_USER=root NX_LIVE_PASS='...' \
//     npx vitest run tests/live-vps-new-services.test.ts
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
import {
  LIVE_HOST as HOST,
  live,
  createLiveContext,
  setupLiveDatabase,
  closeLiveContext,
  type LiveContext
} from './helpers/liveHarness'
import {
  NEW_SERVICES,
  deployNewService,
  assertServiceRunning,
  assertIpExternalAccess,
  assertNoSecretsInLogs,
  prepareDockgeStacksMarker,
  assertDockgeStacksPreserved,
  uninstallNewService,
  safeCleanupNewService,
  ipParams,
  type AccessOptions,
  type NewServiceSpec
} from './helpers/liveNewServices'

let ctx: LiveContext | undefined
let vpsId = ''
const access: AccessOptions = { mode: 'ip' }
const pending: { id: string; spec: NewServiceSpec }[] = []
const installationIds: string[] = []

live('VPS réel — Dockge, Jellyfin et n8n en accès IP (installation, vérification, désinstallation)', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-new-services-')
    await setupLiveDatabase(ctx, 'VPS Test Dockge Jellyfin n8n IP')
    vpsId = ctx.vpsId
  }, 120000)

  afterAll(async () => {
    for (const item of [...pending].reverse()) {
      await safeCleanupNewService(vpsId, item.id, item.spec, access)
    }
    if (ctx) await closeLiveContext(ctx)
  }, 600000)

  it('se connecte au VPS de test et vérifie le système pris en charge', async () => {
    const vps = await vpsService.connectVps(vpsId)
    expect(vps.status).toBe('online')
    expect(['debian', 'ubuntu', 'almalinux', 'rocky', 'fedora']).toContain(vps.info?.osId)
    if (vps.info?.osId === 'debian') expect(['12', '13']).toContain(vps.info?.osVersion)
    if (vps.info?.osId === 'ubuntu') expect(['22.04', '24.04', '26.04']).toContain(vps.info?.osVersion)
    expect(['x86_64', 'aarch64']).toContain(vps.info?.arch)
    const systemd = await execVps(vpsId, 'systemctl is-system-running 2>/dev/null || true; ps -p 1 -o comm=')
    expect(systemd.stdout).toMatch(/systemd/)
  }, 60000)

  for (const spec of NEW_SERVICES) {
    it(
      `installe ${spec.name} en accès IP, vérifie le service et l’accès web puis le désinstalle`,
      async () => {
        const { id, done } = await deployNewService(
          vpsId,
          spec,
          ipParams(spec),
          spec.timeoutMs.ip,
          (createdId) => {
            pending.push({ id: createdId, spec })
            installationIds.push(createdId)
          }
        )
        expect(done.result.url).toBe(`http://${HOST}:${spec.port}`)
        expect(done.result.adminUrl).toBe(`http://${HOST}:${spec.port}`)
        expect(done.result.version).toBe(spec.version)

        await assertServiceRunning(vpsId, id, spec, access)
        await assertIpExternalAccess(spec)

        await prepareDockgeStacksMarker(vpsId, spec)
        await uninstallNewService(vpsId, id, spec, access)
        await assertDockgeStacksPreserved(vpsId, spec)
      },
      spec.timeoutMs.ip + 240000
    )
  }

  it('ne stocke aucun secret en clair dans les journaux des installations', () => {
    expect(installationIds.length).toBe(NEW_SERVICES.length)
    assertNoSecretsInLogs(installationIds)
  })
})

// Live integration test against the REAL Cloudflare API (scoped API token) and a REAL disposable VPS IPv4 target.
// Skipped unless NX_LIVE_HOST, NX_LIVE_PASS, NX_CLOUDFLARE_TOKEN and NX_CLOUDFLARE_DOMAIN are set.
// NX_CLOUDFLARE_TOKEN must be a scoped API token (Zone:Read, DNS:Edit) allowed on the zone that contains
// NX_CLOUDFLARE_DOMAIN. Use a dedicated test subdomain (for example nx-test.example.com) with no production data:
// the test creates, updates and deletes A/CNAME records for this exact name only, and removes them at the end.
// The target VPS is only used for its public IPv4 address (no SSH connection is required for Cloudflare DNS).
// Usage (Git Bash):
//   NX_LIVE_HOST=203.0.113.10 NX_LIVE_PASS='...' NX_CLOUDFLARE_TOKEN='...' NX_CLOUDFLARE_DOMAIN=nx-test.example.com \
//     npx vitest run tests/live-cloudflare-dns.test.ts
import fs from 'fs'
import path from 'path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Only Electron APIs are mocked (no GUI in tests). The real database and Cloudflare service run under Node.
vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { get } from '../src/main/database/db'
import * as domains from '../src/main/domains/domainService'
import * as cloudflare from '../src/main/domains/cloudflareService'
import { validateDomain } from '../src/shared/validators'
import { liveWhen, createLiveContext, setupLiveDatabase, closeLiveContext, type LiveContext } from './helpers/liveHarness'

const CF_API = 'https://api.cloudflare.com/client/v4'
const TOKEN = (process.env.NX_CLOUDFLARE_TOKEN ?? '').trim()
const DOMAIN = (process.env.NX_CLOUDFLARE_DOMAIN ?? '').trim().toLowerCase()
const liveCf = liveWhen(TOKEN !== '' && DOMAIN !== '' && validateDomain(DOMAIN) === null)

interface CfEnvelope<T> {
  success: boolean
  result: T
  errors?: { code?: number; message?: string }[]
}

interface CfRecord {
  id: string
  type: string
  name: string
  content: string
  proxied?: boolean
  ttl?: number
}

interface CfZone {
  id: string
  name: string
}

async function cf<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${CF_API}${endpoint}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000)
  })
  const data = (await res.json()) as CfEnvelope<T>
  if (!data.success) {
    throw new Error(`Cloudflare (HTTP ${res.status}) : ${data.errors?.map((e) => e.message).filter(Boolean).join(' ; ') || 'requête refusée.'}`)
  }
  return data.result
}

async function findZoneId(): Promise<CfZone> {
  const labels = DOMAIN.split('.').filter(Boolean)
  for (let i = 0; i <= labels.length - 2; i++) {
    const candidate = labels.slice(i).join('.')
    const zones = await cf<CfZone[]>('GET', `/zones?name=${encodeURIComponent(candidate)}&status=active`)
    const zone = zones.find((z) => z.name?.toLowerCase() === candidate) ?? zones[0]
    if (zone?.id) return zone
  }
  throw new Error(`Zone Cloudflare introuvable pour ${DOMAIN}. Vérifiez le domaine et les portées du jeton.`)
}

function testRecords(zoneId: string): Promise<CfRecord[]> {
  return cf<CfRecord[]>('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(DOMAIN)}`)
}

async function deleteTestRecords(zoneId: string): Promise<void> {
  const records = await testRecords(zoneId)
  for (const rec of records) {
    if ((rec.type === 'A' || rec.type === 'CNAME') && rec.name.toLowerCase() === DOMAIN) {
      await cf('DELETE', `/zones/${zoneId}/dns_records/${rec.id}`)
    }
  }
}

async function dohResolve4(name: string): Promise<string[]> {
  const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=A`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(10000)
  })
  const data = (await res.json()) as { Answer?: { type: number; data: string }[] }
  return (data.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data)
}

async function waitForPublicDns(expectedIp: string): Promise<void> {
  let last: string[] = []
  for (let i = 0; i < 15; i++) {
    try {
      last = await dohResolve4(DOMAIN)
      if (last.includes(expectedIp)) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error(`Le DNS public n’a pas convergé vers ${expectedIp} pour ${DOMAIN} (obtenu : ${last.join(', ') || 'aucun'}).`)
}

let ctx: LiveContext | undefined
let vpsId = ''
let zone: CfZone
let auditFile = ''
let expectedIp = ''

function auditText(): string {
  return fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8') : ''
}

liveCf('Cloudflare DNS réel — jeton à portées limitées, enregistrement A du VPS', () => {
  beforeAll(async () => {
    ctx = createLiveContext('nx-live-cf-')
    await setupLiveDatabase(ctx, 'VPS Cloudflare réel')
    vpsId = ctx.vpsId
    auditFile = path.join(ctx.tmp, 'logs', 'audit.log')
    zone = await findZoneId()
    expectedIp = await domains.expectedIpForVps(vpsId)
    expect(expectedIp).toMatch(/^(?:\d{1,3}\.){3}\d{1,3}$/)
    await deleteTestRecords(zone.id)
  }, 120000)

  afterAll(async () => {
    if (zone?.id) {
      try {
        await deleteTestRecords(zone.id)
      } catch {
        // best effort only
      }
    }
    try {
      cloudflare.removeCloudflareToken()
    } catch {
      // best effort only
    }
    if (ctx) await closeLiveContext(ctx)
  })

  it('refuse un jeton invalide via l’API Cloudflare réelle sans le divulguer ni l’enregistrer', async () => {
    const bogus = 'nxInvalidToken0123456789abcdefghijklmnop'
    let error = ''
    try {
      await cloudflare.connectCloudflare(bogus)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    expect(error).toMatch(/^API Cloudflare injoignable|^Cloudflare \(HTTP \d+\)/)
    expect(error).not.toContain(bogus)
    expect(cloudflare.getCloudflareStatus().configured).toBe(false)
    expect(get('SELECT * FROM cloudflare_config WHERE id = 1')).toBeUndefined()
    expect(auditText()).not.toContain(bogus)
  }, 60000)

  it('vérifie et enregistre le jeton réel (chiffré, jamais renvoyé ni journalisé)', async () => {
    const status = await cloudflare.connectCloudflare(TOKEN)
    expect(status).toMatchObject({ configured: true, verified: true })
    expect(JSON.stringify(status)).not.toContain(TOKEN)
    const row = get<{ token_enc: string; token_id: string; verified_at: string }>(
      'SELECT token_enc, token_id, verified_at FROM cloudflare_config WHERE id = 1'
    )
    expect(row).toBeDefined()
    expect(row!.token_enc).not.toContain(TOKEN)
    expect(row!.token_enc).not.toBe(TOKEN)
    expect(row!.token_id.length).toBeGreaterThan(10)
    expect(row!.verified_at).toBeTruthy()
    expect(auditText()).toContain('cloudflare.connect')
    expect(auditText()).not.toContain(TOKEN)
  }, 60000)

  it('crée l’enregistrement A du VPS dans la zone réelle, puis confirme l’idempotence et la mise à jour', async () => {
    const domain = domains.createDomain({ name: DOMAIN, vpsId, type: 'sub' })
    expect(domain.name).toBe(DOMAIN)

    const created = await cloudflare.applyCloudflareDns(domain.id)
    expect(created).toMatchObject({
      domainId: domain.id,
      domain: DOMAIN,
      zoneName: zone.name,
      action: 'created',
      content: expectedIp
    })
    expect(JSON.stringify(created)).not.toContain(TOKEN)
    expect(auditText()).toContain('cloudflare.dns')
    expect(auditText()).not.toContain(TOKEN)

    let records = await testRecords(zone.id)
    let aRecords = records.filter((r) => r.type === 'A' && r.name.toLowerCase() === DOMAIN)
    expect(aRecords).toHaveLength(1)
    expect(aRecords[0].content).toBe(expectedIp)
    expect(aRecords[0].proxied).toBe(false)
    await waitForPublicDns(expectedIp)

    const unchanged = await cloudflare.applyCloudflareDns(domain.id)
    expect(unchanged.action).toBe('unchanged')
    expect(unchanged.content).toBe(expectedIp)
    aRecords = (await testRecords(zone.id)).filter((r) => r.type === 'A' && r.name.toLowerCase() === DOMAIN)
    expect(aRecords).toHaveLength(1)

    // Dérive réelle : un autre IP et le proxy Cloudflare activé -> PATCH de remise en état.
    await cf('PATCH', `/zones/${zone.id}/dns_records/${aRecords[0].id}`, { content: '192.0.2.1', proxied: true })
    const updated = await cloudflare.applyCloudflareDns(domain.id)
    expect(updated.action).toBe('updated')
    expect(updated.content).toBe(expectedIp)
    records = await testRecords(zone.id)
    aRecords = records.filter((r) => r.type === 'A' && r.name.toLowerCase() === DOMAIN)
    expect(aRecords).toHaveLength(1)
    expect(aRecords[0].content).toBe(expectedIp)
    expect(aRecords[0].proxied).toBe(false)

    // Plusieurs enregistrements A pour le même nom : tous sont remis sur l’IP du VPS.
    await cf('POST', `/zones/${zone.id}/dns_records`, { type: 'A', name: DOMAIN, content: '192.0.2.2', ttl: 1, proxied: false })
    const multi = await cloudflare.applyCloudflareDns(domain.id)
    expect(multi.action).toBe('updated')
    aRecords = (await testRecords(zone.id)).filter((r) => r.type === 'A' && r.name.toLowerCase() === DOMAIN)
    expect(aRecords).toHaveLength(2)
    expect(aRecords.every((r) => r.content === expectedIp && r.proxied === false)).toBe(true)
  }, 120000)

  it('refuse un CNAME existant via l’API réelle, puis nettoie les enregistrements et le jeton', async () => {
    await deleteTestRecords(zone.id)
    const cname = await cf<CfRecord>('POST', `/zones/${zone.id}/dns_records`, {
      type: 'CNAME',
      name: DOMAIN,
      content: 'example.com',
      ttl: 1,
      proxied: false
    })
    const domainRow = domains.listDomains().find((d) => d.name === DOMAIN)
    expect(domainRow).toBeDefined()
    await expect(cloudflare.applyCloudflareDns(domainRow!.id)).rejects.toThrow(/CNAME existe déjà/)
    const stillThere = (await testRecords(zone.id)).find((r) => r.id === cname.id)
    expect(stillThere?.type).toBe('CNAME')

    await cf('DELETE', `/zones/${zone.id}/dns_records/${cname.id}`)
    const recreated = await cloudflare.applyCloudflareDns(domainRow!.id)
    expect(recreated.action).toBe('created')
    expect(recreated.content).toBe(expectedIp)

    await deleteTestRecords(zone.id)
    const remaining = (await testRecords(zone.id)).filter((r) => r.type === 'A' || r.type === 'CNAME')
    expect(remaining).toHaveLength(0)
    domains.removeDomain(domainRow!.id)
    const removed = cloudflare.removeCloudflareToken()
    expect(removed.configured).toBe(false)
    expect(get('SELECT * FROM cloudflare_config WHERE id = 1')).toBeUndefined()
    expect(auditText()).not.toContain(TOKEN)
  }, 120000)
})

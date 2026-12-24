import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron APIs are replaced so the real database and main-process modules run under Node.
vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { initDatabase, closeDatabase, get, run } from '../src/main/database/db'
import { initSettings } from '../src/main/services/settings'
import { initAudit } from '../src/main/security/audit'
import * as vpsService from '../src/main/ssh/vpsService'
import * as domains from '../src/main/domains/domainService'
import * as cloudflare from '../src/main/domains/cloudflareService'
import type { Domain } from '../src/shared/types'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-cloudflare-test-'))
const logsDir = path.join(tmp, 'logs')
const backupsDir = path.join(tmp, 'backups')
const fetchMock = vi.fn()
const TOKEN = 'cf_scoped_token_abcdefghijklmnopqrstuvwxyz012345'

function cfOk(result: unknown): Response {
  return { status: 200, json: async () => ({ success: true, result, errors: [] }) } as unknown as Response
}

function cfErr(message: string, status = 403): Response {
  return { status, json: async () => ({ success: false, result: null, errors: [{ code: 10000, message }] }) } as unknown as Response
}

beforeAll(async () => {
  await initDatabase(tmp)
  initSettings({
    language: 'fr',
    theme: 'dark',
    notifications: true,
    simulationMode: false,
    monitoringEnabled: true,
    monitoringIntervalMin: 5,
    certExpiryDays: 14,
    maxConcurrentSsh: 2,
    backupsDir,
    logsDir,
    sshTimeoutSec: 30,
    defaultSsl: true
  })
  initAudit(logsDir)
})

afterAll(() => {
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  vi.unstubAllGlobals()
  fs.rmSync(tmp, { recursive: true, force: true })
})

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  run('DELETE FROM cloudflare_config')
  run('DELETE FROM domains')
  run('DELETE FROM vps')
})

function makeDomain(name: string, host = '203.0.113.50'): Domain {
  const vps = vpsService.createVps({ name: 'VPS Cloudflare', host, port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' })
  return domains.createDomain({ name, vpsId: vps.id, type: 'sub' })
}

function auditText(): string {
  const file = path.join(logsDir, 'audit.log')
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}

describe('Cloudflare API — jeton à portées limitées', () => {
  it('refuse les jetons invalides sans appeler l’API', async () => {
    await expect(cloudflare.connectCloudflare('')).rejects.toThrow(/requis/)
    await expect(cloudflare.connectCloudflare('court')).rejects.toThrow(/invalide/)
    await expect(cloudflare.connectCloudflare('utilisateur@example.com mot-de-passe')).rejects.toThrow(/invalide/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(cloudflare.getCloudflareStatus().configured).toBe(false)
  })

  it('vérifie le jeton, l’enregistre chiffré et ne le renvoie jamais', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === 'https://api.cloudflare.com/client/v4/user/tokens/verify') return cfOk({ id: 'tok-123', status: 'active' })
      if (url === 'https://api.cloudflare.com/client/v4/zones?per_page=1') return cfOk([])
      return cfErr('requête inattendue')
    })
    const status = await cloudflare.connectCloudflare(TOKEN)
    expect(status).toMatchObject({ configured: true, verified: true })
    expect(JSON.stringify(status)).not.toContain(TOKEN)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('https://api.cloudflare.com/client/v4/user/tokens/verify')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)

    const row = get<{ token_enc: string; token_id: string; verified_at: string }>(
      'SELECT token_enc, token_id, verified_at FROM cloudflare_config WHERE id = 1'
    )!
    expect(row.token_enc).not.toBe(TOKEN)
    expect(row.token_enc).not.toContain(TOKEN)
    expect(row.token_id).toBe('tok-123')
    expect(row.verified_at).toBeTruthy()
    expect(auditText()).toContain('cloudflare.connect')
    expect(auditText()).not.toContain(TOKEN)

    const removed = cloudflare.removeCloudflareToken()
    expect(removed.configured).toBe(false)
    expect(get('SELECT * FROM cloudflare_config WHERE id = 1')).toBeUndefined()
    expect(auditText()).toContain('cloudflare.remove')
  })

  it('refuse un jeton rejeté ou inactif sans l’enregistrer ni le divulguer', async () => {
    fetchMock.mockResolvedValue(cfErr(`Invalid API Token ${TOKEN}`))
    let error = ''
    try {
      await cloudflare.connectCloudflare(TOKEN)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    expect(error).toMatch(/Cloudflare.*Invalid API Token/)
    expect(error).not.toContain(TOKEN)
    expect(get('SELECT * FROM cloudflare_config WHERE id = 1')).toBeUndefined()

    fetchMock.mockResolvedValue(cfOk({ id: 'tok-456', status: 'disabled' }))
    await expect(cloudflare.connectCloudflare(TOKEN)).rejects.toThrow(/inactif/)
    expect(cloudflare.getCloudflareStatus().configured).toBe(false)

    fetchMock.mockImplementation(async (url: string) => {
      if (url === 'https://api.cloudflare.com/client/v4/user/tokens/verify') return cfOk({ id: 'tok-789', status: 'active' })
      return cfErr('Invalid permission', 403)
    })
    await expect(cloudflare.connectCloudflare(TOKEN)).rejects.toThrow(/Zone:Read/)
    expect(get('SELECT * FROM cloudflare_config WHERE id = 1')).toBeUndefined()
  })

  it('remplace un jeton existant sans le renvoyer', async () => {
    let tokenId = 'tok-1'
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/user/tokens/verify')) return cfOk({ id: tokenId, status: 'active' })
      if (url.includes('/zones?per_page=1')) return cfOk([])
      return cfErr('requête inattendue')
    })
    const NEW_TOKEN = 'cf_scoped_token_zzzzzzzzzzzzzzzzzzzzzzzzzzzz'
    await cloudflare.connectCloudflare(TOKEN)
    tokenId = 'tok-2'
    const status = await cloudflare.connectCloudflare(NEW_TOKEN)
    expect(status).toMatchObject({ configured: true, verified: true })
    expect(JSON.stringify(status)).not.toContain(NEW_TOKEN)
    const row = get<{ token_id: string; token_enc: string }>('SELECT token_id, token_enc FROM cloudflare_config WHERE id = 1')!
    expect(row.token_id).toBe('tok-2')
    expect(row.token_enc).not.toContain(NEW_TOKEN)
    expect(auditText()).not.toContain(NEW_TOKEN)
  })
})

describe('Cloudflare API — enregistrement DNS', () => {
  interface CfCall {
    url: string
    method: string
    body?: Record<string, unknown>
    auth?: string
  }

  let calls: CfCall[] = []
  let records: { id: string; type: string; name: string; content: string; proxied?: boolean }[] = []
  let zones: Record<string, { id: string; name: string }[]> = {}

  function mockCloudflare(): void {
    fetchMock.mockImplementation(async (url: string, init?: Record<string, unknown>) => {
      const method = String(init?.method ?? 'GET')
      const headers = (init?.headers ?? {}) as Record<string, string>
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      calls.push({ url, method, body, auth: headers.Authorization })
      if (url.endsWith('/user/tokens/verify')) return cfOk({ id: 'tok-123', status: 'active' })
      if (url.includes('/zones?')) {
        const zoneName = new URL(url).searchParams.get('name') ?? ''
        return cfOk(zones[zoneName] ?? [])
      }
      if (url.includes('/dns_records?') && method === 'GET') return cfOk(records)
      if (method === 'POST' && url.endsWith('/zones/zone-1/dns_records')) {
        const created = { id: 'rec-new', type: String(body?.type), name: String(body?.name), content: String(body?.content), proxied: Boolean(body?.proxied) }
        records = [created]
        return cfOk(created)
      }
      if (method === 'PATCH' && url.includes('/zones/zone-1/dns_records/')) {
        const id = url.split('/dns_records/')[1]
        records = records.map((r) => (r.id === id ? { ...r, content: String(body?.content), proxied: Boolean(body?.proxied) } : r))
        return cfOk(records.find((r) => r.id === id) ?? records[0])
      }
      return cfErr(`requête inattendue ${method} ${url}`)
    })
  }

  it('exige un jeton configuré', async () => {
    const d = makeDomain('panel.example.com')
    await expect(cloudflare.applyCloudflareDns(d.id)).rejects.toThrow(/Configurez d’abord un jeton/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('crée, met à jour ou conserve l’enregistrement A du VPS (API simulée)', async () => {
    const d = makeDomain('panel.example.com')
    zones = { 'example.com': [{ id: 'zone-1', name: 'example.com' }] }
    records = []
    calls = []
    mockCloudflare()

    await expect(cloudflare.applyCloudflareDns('domaine-inconnu')).rejects.toThrow(/introuvable/)
    await cloudflare.connectCloudflare(TOKEN)
    calls = []

    const created = await cloudflare.applyCloudflareDns(d.id)
    expect(created).toMatchObject({
      domainId: d.id,
      domain: 'panel.example.com',
      zoneName: 'example.com',
      action: 'created',
      content: '203.0.113.50'
    })
    expect(JSON.stringify(created)).not.toContain(TOKEN)
    expect(calls.length).toBeGreaterThanOrEqual(4)
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true)
    expect(calls.some((c) => c.url.includes('/zones?name=panel.example.com'))).toBe(true)
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.url).toBe('https://api.cloudflare.com/client/v4/zones/zone-1/dns_records')
    expect(post?.body).toEqual({ type: 'A', name: 'panel.example.com', content: '203.0.113.50', ttl: 1, proxied: false })
    expect(auditText()).toContain('cloudflare.dns')
    expect(auditText()).not.toContain(TOKEN)

    // Existing record with another IP and Cloudflare proxy enabled -> PATCH (proxy disabled).
    records = [{ id: 'rec-1', type: 'A', name: 'panel.example.com', content: '198.51.100.9', proxied: true }]
    calls = []
    const updated = await cloudflare.applyCloudflareDns(d.id)
    expect(updated.action).toBe('updated')
    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch?.url).toBe('https://api.cloudflare.com/client/v4/zones/zone-1/dns_records/rec-1')
    expect(patch?.body).toEqual({ content: '203.0.113.50', proxied: false })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    // Several A records: every stale record is updated so no old IP stays served.
    records = [
      { id: 'rec-1', type: 'A', name: 'panel.example.com', content: '198.51.100.9', proxied: true },
      { id: 'rec-2', type: 'A', name: 'panel.example.com', content: '198.51.100.10', proxied: false }
    ]
    calls = []
    const multi = await cloudflare.applyCloudflareDns(d.id)
    expect(multi.action).toBe('updated')
    const multiPatches = calls.filter((c) => c.method === 'PATCH')
    expect(multiPatches.map((c) => c.url).sort()).toEqual([
      'https://api.cloudflare.com/client/v4/zones/zone-1/dns_records/rec-1',
      'https://api.cloudflare.com/client/v4/zones/zone-1/dns_records/rec-2'
    ])
    expect(multiPatches.every((c) => c.body?.content === '203.0.113.50' && c.body?.proxied === false)).toBe(true)

    // Already pointing to the VPS IPv4 without proxy -> unchanged.
    records = [{ id: 'rec-1', type: 'A', name: 'panel.example.com', content: '203.0.113.50', proxied: false }]
    calls = []
    const unchanged = await cloudflare.applyCloudflareDns(d.id)
    expect(unchanged.action).toBe('unchanged')
    expect(calls.some((c) => c.method === 'PATCH' || c.method === 'POST')).toBe(false)
  })

  it('refuse un CNAME existant, une zone introuvable et une IPv4 absente', async () => {
    const d = makeDomain('panel.example.com')
    zones = { 'example.com': [{ id: 'zone-1', name: 'example.com' }] }
    records = [{ id: 'rec-c', type: 'CNAME', name: 'panel.example.com', content: 'autre.example.com' }]
    mockCloudflare()
    await cloudflare.connectCloudflare(TOKEN)
    await expect(cloudflare.applyCloudflareDns(d.id)).rejects.toThrow(/CNAME existe déjà/)

    zones = {}
    records = []
    await expect(cloudflare.applyCloudflareDns(d.id)).rejects.toThrow(/Zone Cloudflare introuvable/)

    const hostname = vpsService.createVps({ name: 'VPS Hostname', host: 'vps.invalid', port: 22, username: 'root', authType: 'password', password: 'DemoPass123!' })
    const d2 = domains.createDomain({ name: 'other.example.org', vpsId: hostname.id, type: 'sub' })
    await expect(cloudflare.applyCloudflareDns(d2.id)).rejects.toThrow(/Adresse IPv4 publique du VPS introuvable/)
  })
})

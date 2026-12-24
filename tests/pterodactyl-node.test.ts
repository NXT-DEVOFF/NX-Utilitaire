import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, initDatabase, all } from '../src/main/database/db'
import { initAudit } from '../src/main/security/audit'
import { buildWingsConfigYaml, createPterodactylNode } from '../src/main/services/pterodactylNodeAssistant'
import type { PterodactylNodeInput } from '../src/shared/types'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-ptero-node-test-'))
const logsDir = path.join(tmp, 'logs')
const API_KEY = 'ptla_test_key_1234567890abcdef'

beforeAll(async () => {
  await initDatabase(tmp)
  initAudit(logsDir)
})

afterAll(() => {
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

beforeEach(() => {
  initAudit(logsDir)
})

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

type HandlerResult = { status: number; body?: unknown; text?: string }

function makeFetch(handler: (call: Call) => HandlerResult): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (url: string, init?: Record<string, unknown>) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const call: Call = {
      url: String(url),
      method: String(init?.method ?? 'GET'),
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    }
    calls.push(call)
    const res = handler(call)
    const text = res.text ?? (res.body === undefined ? '' : JSON.stringify(res.body))
    return { status: res.status, text: async () => text }
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

function baseInput(overrides: Partial<PterodactylNodeInput> = {}): PterodactylNodeInput {
  return {
    panelUrl: 'https://panel.example.com/',
    apiKey: API_KEY,
    name: 'Node Paris',
    fqdn: 'node.example.com',
    scheme: 'http',
    behindProxy: false,
    locationShort: 'paris',
    locationLong: 'Paris DC',
    memoryMb: 4096,
    diskMb: 20480,
    uploadSizeMb: 100,
    daemonListen: 8080,
    daemonSftp: 2022,
    allocationIp: '203.0.113.10',
    allocationPorts: '25565-25567, 25575',
    allocationAlias: 'Paris',
    ...overrides
  }
}

function configPayload(): Record<string, unknown> {
  return {
    debug: false,
    uuid: '3d8dd7f9-07a1-4d65-8db0-8c8921f2f4f7',
    token_id: 'abcdefghijklmnop',
    token: 'node-secret-token-0123456789',
    api: {
      host: '0.0.0.0',
      port: 8080,
      ssl: { enabled: false, cert: '/etc/letsencrypt/live/node.example.com/fullchain.pem', key: '/etc/letsencrypt/live/node.example.com/privkey.pem' },
      upload_limit: 100
    },
    system: { data: '/var/lib/pterodactyl/volumes', sftp: { bind_port: 2022 } },
    allowed_mounts: [],
    remote: 'https://panel.example.com'
  }
}

function allocationsPayload(ports: number[], wrapped = true): unknown {
  return {
    object: 'list',
    data: ports.map((port, i) => {
      const attributes = { id: 100 + i, ip: '203.0.113.10', port, ip_alias: 'Paris', assigned: false }
      return wrapped ? { object: 'allocation', attributes } : attributes
    }),
    meta: { pagination: { total_pages: 1 } }
  }
}

describe('Assistant nœud Pterodactyl / Wings', () => {
  it('crée l’emplacement, le nœud, les allocations puis renvoie la configuration Wings complète', async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.method === 'GET' && call.url.endsWith('/api/application/locations?page=1&per_page=100')) {
        return { status: 200, body: { object: 'list', data: [], meta: { pagination: { total_pages: 1 } } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/api/application/locations')) {
        return { status: 201, body: { object: 'location', attributes: { id: 4, short: 'paris', long: 'Paris DC' } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/api/application/nodes')) {
        return { status: 201, body: { object: 'node', attributes: { id: 7, uuid: '3d8dd7f9-07a1-4d65-8db0-8c8921f2f4f7', daemon_sftp: 2022, daemon_listen: 8080 } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/api/application/nodes/7/allocations')) {
        return { status: 204 }
      }
      if (call.method === 'GET' && call.url.endsWith('/api/application/nodes/7/allocations?page=1&per_page=100')) {
        return { status: 200, body: allocationsPayload([25565, 25566, 25567, 25575, 30000]) }
      }
      if (call.method === 'GET' && call.url.endsWith('/api/application/nodes/7/configuration')) {
        return { status: 200, body: configPayload() }
      }
      throw new Error(`Requête inattendue : ${call.method} ${call.url}`)
    })

    const result = await createPterodactylNode(baseInput(), fetchImpl)

    expect(result.panelUrl).toBe('https://panel.example.com')
    expect(result.nodeId).toBe(7)
    expect(result.uuid).toBe('3d8dd7f9-07a1-4d65-8db0-8c8921f2f4f7')
    expect(result.tokenId).toBe('abcdefghijklmnop')
    expect(result.token).toBe('node-secret-token-0123456789')
    expect(result.fqdn).toBe('node.example.com')
    expect(result.scheme).toBe('http')
    expect(result.daemonListen).toBe(8080)
    expect(result.daemonSftp).toBe(2022)
    expect(result.remote).toBe('https://panel.example.com')
    expect(result.location).toEqual({ id: 4, short: 'paris', long: 'Paris DC', created: true })
    expect(result.allocations.map((a) => a.port)).toEqual([25565, 25566, 25567, 25575])
    expect(result.allocations.every((a) => a.ip === '203.0.113.10' && a.alias === 'Paris')).toBe(true)
    expect(result.warnings).toEqual([])

    expect(result.configYaml).toContain("uuid: '3d8dd7f9-07a1-4d65-8db0-8c8921f2f4f7'")
    expect(result.configYaml).toContain("token: 'node-secret-token-0123456789'")
    expect(result.configYaml).toContain("token_id: 'abcdefghijklmnop'")
    expect(result.configYaml).toContain('debug: false')
    expect(result.configYaml).toContain('api:')
    expect(result.configYaml).toContain("host: '0.0.0.0'")
    expect(result.configYaml).toContain('port: 8080')
    expect(result.configYaml).toContain('ssl:')
    expect(result.configYaml).toContain('enabled: false')
    expect(result.configYaml).toContain('sftp:')
    expect(result.configYaml).toContain('bind_port: 2022')
    expect(result.configYaml).toContain('allowed_mounts: []')
    expect(result.configYaml).toContain("remote: 'https://panel.example.com'")

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://panel.example.com/api/application/locations?page=1&per_page=100',
      'POST https://panel.example.com/api/application/locations',
      'POST https://panel.example.com/api/application/nodes',
      'POST https://panel.example.com/api/application/nodes/7/allocations',
      'GET https://panel.example.com/api/application/nodes/7/allocations?page=1&per_page=100',
      'GET https://panel.example.com/api/application/nodes/7/configuration'
    ])
    for (const call of calls) {
      expect(call.headers.Authorization).toBe(`Bearer ${API_KEY}`)
      expect(call.headers.Accept).toBe('application/json')
    }
    expect(calls[1].body).toEqual({ short: 'paris', long: 'Paris DC' })
    expect(calls[2].headers['Content-Type']).toBe('application/json')
    expect(calls[2].body).toEqual({
      name: 'Node Paris',
      location_id: 4,
      fqdn: 'node.example.com',
      scheme: 'http',
      behind_proxy: false,
      public: true,
      memory: 4096,
      memory_overallocate: 0,
      disk: 20480,
      disk_overallocate: 0,
      daemon_sftp: 2022,
      daemon_listen: 8080,
      upload_size: 100
    })
    expect(calls[3].body).toEqual({ ip: '203.0.113.10', alias: 'Paris', ports: ['25565-25567', '25575'] })

    // La clé API et le jeton du nœud ne sont jamais écrits dans le journal d’audit.
    const auditText = `${JSON.stringify(all<{ detail: string }>('SELECT detail FROM audit_log'))}\n${fs.readFileSync(path.join(logsDir, 'audit.log'), 'utf8')}`
    expect(auditText).toContain('Nœud Pterodactyl #7 créé')
    expect(auditText).not.toContain(API_KEY)
    expect(auditText).not.toContain('node-secret-token-0123456789')
  })

  it('réutilise un emplacement existant, lit les pages d’allocations et accepte les réponses enveloppées dans data', async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.method === 'GET' && call.url.includes('/api/application/nodes/12/allocations')) {
        const page = call.url.includes('page=2') ? 2 : 1
        return {
          status: 200,
          body: {
            data: (page === 1 ? [25565, 25566] : [25567]).map((port) => ({
              id: port,
              ip: '203.0.113.10',
              port,
              alias: '',
              assigned: false
            })),
            meta: { pagination: { total_pages: 2 } }
          }
        }
      }
      if (call.method === 'GET' && call.url.endsWith('/api/application/locations?page=1&per_page=100')) {
        return {
          status: 200,
          body: {
            object: 'list',
            data: [{ object: 'location', attributes: { id: 2, short: 'EU-West', long: 'Europe de l’Ouest' } }],
            meta: { pagination: { total_pages: 1 } }
          }
        }
      }
      if (call.method === 'POST' && call.url.endsWith('/api/application/nodes')) {
        return { status: 201, body: { data: { object: 'node', attributes: { id: 12, uuid: 'u12' } } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/api/application/nodes/12/allocations')) {
        return { status: 204 }
      }
      if (call.method === 'GET' && call.url.endsWith('/api/application/nodes/12/configuration')) {
        return { status: 200, body: { ...configPayload(), uuid: 'u12', remote: 'https://panel.example.com', token: 'token-12' } }
      }
      throw new Error(`Requête inattendue : ${call.method} ${call.url}`)
    })

    const result = await createPterodactylNode(
      baseInput({ panelUrl: 'https://panel.example.com/admin', locationShort: 'eu-west', locationLong: '', allocationPorts: '25565-25567', allocationAlias: '' }),
      fetchImpl
    )

    expect(result.panelUrl).toBe('https://panel.example.com')
    expect(result.location).toEqual({ id: 2, short: 'EU-West', long: 'Europe de l’Ouest', created: false })
    expect(result.nodeId).toBe(12)
    expect(result.allocations.map((a) => a.port)).toEqual([25565, 25566, 25567])
    expect(result.token).toBe('token-12')
    expect(result.configYaml).toContain("uuid: 'u12'")
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/application/locations'))).toBe(false)
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/application/nodes'))?.body).toMatchObject({
      location_id: 2,
      fqdn: 'node.example.com'
    })
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/allocations'))?.body).toEqual({
      ip: '203.0.113.10',
      ports: ['25565-25567']
    })
    const allocPages = calls.filter((c) => c.method === 'GET' && c.url.includes('/nodes/12/allocations')).map((c) => c.url)
    expect(allocPages).toHaveLength(2)
    expect(allocPages[1]).toContain('page=2')
  })

  it('sans nom court d’emplacement, utilise le premier emplacement existant', async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.method === 'GET' && call.url.includes('/locations')) {
        return { status: 200, body: { data: [{ id: 9, short: 'main', long: 'Principal' }] } }
      }
      if (call.method === 'POST' && call.url.endsWith('/nodes')) {
        return { status: 201, body: { attributes: { id: 3, uuid: 'u3' } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/nodes/3/allocations')) return { status: 204 }
      if (call.method === 'GET' && call.url.includes('/nodes/3/allocations')) {
        return { status: 200, body: { data: [{ id: 1, ip: '203.0.113.10', port: 25565, assigned: false }], meta: { total_pages: 1 } } }
      }
      if (call.method === 'GET' && call.url.endsWith('/nodes/3/configuration')) {
        return { status: 200, body: { ...configPayload(), uuid: 'u3', token: 'token-3' } }
      }
      throw new Error(`Requête inattendue : ${call.method} ${call.url}`)
    })

    const result = await createPterodactylNode(baseInput({ locationShort: '', allocationPorts: '25565' }), fetchImpl)

    expect(result.location).toEqual({ id: 9, short: 'main', long: 'Principal', created: false })
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/locations'))).toBe(false)
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/nodes'))?.body).toMatchObject({ location_id: 9 })
  })

  it('valide les entrées avant tout appel réseau', async () => {
    const { fetchImpl, calls } = makeFetch(() => {
      throw new Error('Aucune requête ne doit être envoyée.')
    })
    const run = (overrides: Partial<PterodactylNodeInput>) => createPterodactylNode(baseInput(overrides), fetchImpl)

    await expect(run({ panelUrl: 'panel.example.com' })).rejects.toThrow(/Adresse du Panel Pterodactyl invalide/)
    await expect(run({ panelUrl: 'https://panel.example.com/sub' })).rejects.toThrow(/sans chemin/)
    await expect(run({ panelUrl: 'https://panel.example.com/?x=1' })).rejects.toThrow(/paramètres/)
    await expect(run({ apiKey: '' })).rejects.toThrow(/Clé Application API Pterodactyl requise/)
    await expect(run({ apiKey: 'courte' })).rejects.toThrow(/Clé Application API Pterodactyl invalide/)
    await expect(run({ apiKey: 'ptla clé avec espaces' })).rejects.toThrow(/Clé Application API Pterodactyl invalide/)
    await expect(run({ name: '' })).rejects.toThrow(/Nom du nœud requis/)
    await expect(run({ name: 'Node été' })).rejects.toThrow(/Nom du nœud invalide/)
    await expect(run({ fqdn: 'https://node.example.com' })).rejects.toThrow(/FQDN/)
    await expect(run({ fqdn: 'pas un hôte' })).rejects.toThrow(/FQDN/)
    await expect(run({ scheme: 'ftp' as never })).rejects.toThrow(/Protocole/)
    await expect(run({ locationShort: 'a/b' })).rejects.toThrow(/emplacement/)
    await expect(run({ memoryMb: 0 })).rejects.toThrow(/Mémoire du nœud/)
    await expect(run({ diskMb: -5 })).rejects.toThrow(/Disque du nœud/)
    await expect(run({ uploadSizeMb: 0 })).rejects.toThrow(/Taille de téléversement/)
    await expect(run({ daemonListen: 70000 })).rejects.toThrow(/Port API Wings/)
    await expect(run({ daemonSftp: 8080, daemonListen: 8080 })).rejects.toThrow(/différents/)
    await expect(run({ allocationIp: 'node.example.com' })).rejects.toThrow(/Adresse IPv4 des allocations invalide/)
    await expect(run({ allocationPorts: '' })).rejects.toThrow(/au moins un port/)
    await expect(run({ allocationPorts: '80' })).rejects.toThrow(/Port invalide/)
    await expect(run({ allocationPorts: '25565-25560' })).rejects.toThrow(/Plage de ports invalide/)
    await expect(run({ allocationPorts: '25565-26565' })).rejects.toThrow(/Plage de ports trop grande/)
    await expect(run({ allocationPorts: 'abc' })).rejects.toThrow(/Format de ports invalide/)
    expect(calls).toEqual([])
  })

  it('formate les erreurs de l’API sans exposer la clé et signale un nœud créé si les allocations échouent', async () => {
    let mode: '401' | 'network' | 'alloc' | 'config' | 'validation' = '401'
    const { fetchImpl } = makeFetch((call) => {
      if (mode === 'network') throw new Error(`connect ECONNREFUSED avec ${API_KEY}`)
      if (call.method === 'GET' && call.url.includes('/locations')) return { status: 200, body: { data: [{ id: 1, short: 'main' }] } }
      if (mode === '401') return { status: 401, body: { errors: [{ detail: 'Unauthenticated', status: 401 }] } }
      if (mode === 'validation' && call.method === 'POST' && call.url.endsWith('/nodes')) {
        return { status: 422, body: { errors: { name: ['The name field is required.'], fqdn: ['The fqdn format is invalid.'] } } }
      }
      if (call.method === 'POST' && call.url.endsWith('/nodes')) return { status: 201, body: { attributes: { id: 5, uuid: 'u5' } } }
      if (call.method === 'POST' && call.url.endsWith('/nodes/5/allocations')) {
        if (mode === 'alloc') return { status: 422, body: { errors: [{ detail: `Port refusé pour ${API_KEY}`, status: 422 }] } }
        return { status: 204 }
      }
      if (call.method === 'GET' && call.url.includes('/nodes/5/allocations')) {
        return { status: 200, body: { data: [25565, 25566, 25567].map((port, i) => ({ id: i + 1, ip: '203.0.113.10', port })), meta: { total_pages: 1 } } }
      }
      if (call.method === 'GET' && call.url.endsWith('/nodes/5/configuration')) {
        if (mode === 'config') return { status: 200, body: { uuid: 'u5', api: { port: 8080 } } }
        return { status: 200, body: { ...configPayload(), uuid: 'u5', token: 'ok-token' } }
      }
      throw new Error(`Requête inattendue : ${call.method} ${call.url}`)
    })

    await expect(createPterodactylNode(baseInput({ locationShort: '' }), fetchImpl)).rejects.toThrow(
      /Accès refusé par l’API Pterodactyl \(HTTP 401\).*lecture et écriture/
    )
    try {
      await createPterodactylNode(baseInput({ locationShort: '' }), fetchImpl)
    } catch (e) {
      expect(String(e)).not.toContain(API_KEY)
    }

    mode = 'network'
    await expect(createPterodactylNode(baseInput({ locationShort: '' }), fetchImpl)).rejects.toThrow(/API Pterodactyl injoignable/)
    try {
      await createPterodactylNode(baseInput({ locationShort: '' }), fetchImpl)
    } catch (e) {
      expect(String(e)).not.toContain(API_KEY)
      expect(String(e)).toContain('••••••••')
    }

    mode = 'validation'
    await expect(createPterodactylNode(baseInput({ locationShort: '' }), fetchImpl)).rejects.toThrow(/name : The name field is required\. ; fqdn : The fqdn format is invalid\./)

    mode = 'alloc'
    try {
      await createPterodactylNode(baseInput({ locationShort: '', allocationPorts: '25565-25567' }), fetchImpl)
      throw new Error('aurait dû échouer')
    } catch (e) {
      const message = String(e)
      expect(message).toMatch(/Le nœud #5 a été créé, mais l’ajout des allocations a échoué/)
      expect(message).toContain('••••••••')
      expect(message).not.toContain(API_KEY)
    }

    mode = 'config'
    await expect(createPterodactylNode(baseInput({ locationShort: '', allocationPorts: '25565-25567' }), fetchImpl)).rejects.toThrow(
      /Le nœud #5 a été créé, mais la configuration Wings n’a pas pu être récupérée \(jeton absent/
    )
  })

  it('génère un YAML Wings valide pour les chaînes, tableaux et objets imbriqués', () => {
    const yaml = buildWingsConfigYaml({
      token: "jeton'avec'apostrophes",
      empty: [],
      list: ['/mnt/a', '/mnt/b'],
      objects: [{ name: 'a', nested: { port: 1 } }, { name: 'b' }],
      api: { port: 8080, ssl: { enabled: true }, host: '0.0.0.0' },
      'clé spéciale': 'valeur'
    })
    expect(yaml).toContain("token: 'jeton''avec''apostrophes'")
    expect(yaml).toContain('empty: []')
    expect(yaml).toContain('list:')
    expect(yaml).toContain("  - '/mnt/a'")
    expect(yaml).toContain('objects:')
    expect(yaml).toContain('  - name: \'a\'')
    expect(yaml).toContain('    nested:')
    expect(yaml).toContain('      port: 1')
    expect(yaml).toContain('  - name: \'b\'')
    expect(yaml).toContain('api:')
    expect(yaml).toContain('  port: 8080')
    expect(yaml).toContain('  ssl:')
    expect(yaml).toContain('    enabled: true')
    expect(yaml).toContain("'clé spéciale': 'valeur'")
    expect(yaml.endsWith('\n')).toBe(true)
  })
})

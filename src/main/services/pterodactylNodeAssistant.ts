import { audit } from '../security/audit'
import { hasControlChars, RE_IPV4, validateHost, validateUrl } from '@shared/validators'
import type { PterodactylNodeAllocation, PterodactylNodeInput, PterodactylNodeResult } from '@shared/types'

// Creates a Pterodactyl node through the official Application API and returns the
// Wings configuration (node ID, token, ports) plus the node allocations.
// The Application API key is only used for the requests: it is never stored or logged.

const API_TIMEOUT_MS = 20000
const LOCATION_SHORT_RE = /^[A-Za-z0-9 _.-]{1,60}$/
const NODE_NAME_RE = /^[A-Za-z0-9 _.-]{1,100}$/
const PORT_RANGE_RE = /^(\d{1,5})-(\d{1,5})$/
const MAX_ALLOCATION_PORTS = 1000

type FetchResponse = { status: number; text(): Promise<string> }

interface ApiCall {
  baseUrl: string
  apiKey: string
  secrets: string[]
  fetchImpl: typeof fetch
}

interface NormalizedNodeInput {
  panelUrl: string
  apiKey: string
  name: string
  fqdn: string
  scheme: 'http' | 'https'
  behindProxy: boolean
  locationShort: string
  locationLong: string
  memoryMb: number
  diskMb: number
  uploadSizeMb: number
  daemonListen: number
  daemonSftp: number
  allocationIp: string
  allocationPortTokens: string[]
  allocationPorts: number[]
  allocationAlias: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function maskSecrets(text: string, secrets: string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('••••••••')
  }
  return out
}

function apiErrorDetail(json: unknown, fallback: string): string {
  const root = asRecord(json)
  if (root) {
    const errors = root.errors
    if (Array.isArray(errors)) {
      const parts = errors
        .map((entry) => {
          const item = asRecord(entry)
          if (!item) return ''
          const detail = typeof item.detail === 'string' ? item.detail : typeof item.message === 'string' ? item.message : ''
          const meta = asRecord(item.meta)
          const extra = meta
            ? Object.values(meta)
                .flatMap((v) => (Array.isArray(v) ? v.map(String) : [String(v)]))
                .filter(Boolean)
            : []
          return [detail, ...extra].filter(Boolean).join(' ')
        })
        .filter(Boolean)
      if (parts.length) return parts.join(' ; ').slice(0, 400)
    }
    const fieldErrors = asRecord(errors)
    if (fieldErrors) {
      const parts = Object.entries(fieldErrors).map(([field, value]) => {
        const msgs = Array.isArray(value) ? value.map(String) : [String(value)]
        return `${field} : ${msgs.join(', ')}`
      })
      if (parts.length) return parts.join(' ; ').slice(0, 400)
    }
    if (typeof root.detail === 'string' && root.detail.trim()) return root.detail.slice(0, 400)
    if (typeof root.message === 'string' && root.message.trim()) return root.message.slice(0, 400)
  }
  const clipped = fallback.replace(/\s+/g, ' ').trim()
  if (!clipped) return ''
  if (/^<!doctype html|<html/i.test(clipped)) return 'réponse non JSON reçue (adresse du panel incorrecte ?)'
  return clipped.slice(0, 200)
}

async function ptRequest(
  call: ApiCall,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<{ status: number; json: unknown; text: string }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${call.apiKey}`,
    Accept: 'application/json'
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS)
  let res: FetchResponse
  try {
    res = (await call.fetchImpl(`${call.baseUrl}/api/application${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal
    } as never)) as unknown as FetchResponse
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError'
    const raw = err instanceof Error ? err.message : String(err)
    throw new Error(
      aborted
        ? 'Délai dépassé en contactant l’API Pterodactyl.'
        : `API Pterodactyl injoignable : ${maskSecrets(raw, call.secrets)}`
    )
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text()
  let json: unknown = null
  if (text.trim()) {
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = apiErrorDetail(json, text)
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Accès refusé par l’API Pterodactyl (HTTP ${res.status}). Vérifiez la clé Application API et ses droits (Locations, Nodes, Allocations : lecture et écriture).`
      )
    }
    throw new Error(`API Pterodactyl (HTTP ${res.status}) : ${maskSecrets(detail || 'requête refusée.', call.secrets)}`)
  }
  return { status: res.status, json, text }
}

function unwrapEntity(raw: unknown): Record<string, unknown> {
  const root = asRecord(raw)
  if (!root) return {}
  const data = asRecord(root.data)
  const source = data ?? root
  const attributes = asRecord(source.attributes)
  const out: Record<string, unknown> = attributes ? { ...attributes } : { ...source }
  if (out.id === undefined && source.id !== undefined) out.id = source.id
  if (out.id === undefined && root.id !== undefined) out.id = root.id
  return out
}

function unwrapList(raw: unknown): { items: Record<string, unknown>[]; lastPage: number } {
  const root = asRecord(raw)
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(root?.data)
      ? (root!.data as unknown[])
      : Array.isArray(root?.items)
        ? (root!.items as unknown[])
        : []
  const meta = asRecord(root?.meta)
  const pagination = asRecord(meta?.pagination) ?? meta
  const lastPageRaw = pagination?.total_pages ?? pagination?.last_page ?? pagination?.totalPages
  const lastPage = Number.isInteger(Number(lastPageRaw)) && Number(lastPageRaw) > 0 ? Number(lastPageRaw) : 1
  return { items: list.map(unwrapEntity), lastPage }
}

async function listAllPages(call: ApiCall, path: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = []
  for (let page = 1; page <= 20; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const res = await ptRequest(call, 'GET', `${path}${sep}page=${page}&per_page=100`)
    const parsed = unwrapList(res.json)
    items.push(...parsed.items)
    if (page >= parsed.lastPage || parsed.items.length === 0) break
  }
  return items
}

function parseIntegerInRange(raw: unknown, label: string, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim())
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} : valeur entière attendue entre ${min} et ${max}.`)
  }
  return n
}

function parseAllocationPorts(raw: string): { tokens: string[]; ports: number[] } {
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length === 0) throw new Error('Indiquez au moins un port d’allocation (exemple : 25565-25575).')
  const seen = new Set<number>()
  const tokens = new Set<string>()
  for (const part of parts) {
    const range = PORT_RANGE_RE.exec(part)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start < 1025 || end > 65535 || start > end) {
        throw new Error(`Plage de ports invalide : ${part} (ports entre 1025 et 65535, début avant la fin).`)
      }
      if (end - start + 1 > MAX_ALLOCATION_PORTS) {
        throw new Error(`Plage de ports trop grande : ${part} (${MAX_ALLOCATION_PORTS} ports maximum).`)
      }
      tokens.add(`${start}-${end}`)
      for (let p = start; p <= end; p++) seen.add(p)
    } else if (/^\d{1,5}$/.test(part)) {
      const port = Number(part)
      if (port < 1025 || port > 65535) {
        throw new Error(`Port invalide : ${part} (ports entre 1025 et 65535).`)
      }
      tokens.add(String(port))
      seen.add(port)
    } else {
      throw new Error(`Format de ports invalide : « ${part} ». Exemples : 25565-25575 ou 25565,25566.`)
    }
    if (seen.size > MAX_ALLOCATION_PORTS) {
      throw new Error(`Trop de ports demandés (${MAX_ALLOCATION_PORTS} maximum).`)
    }
  }
  return { tokens: Array.from(tokens), ports: Array.from(seen).sort((a, b) => a - b) }
}

function normalizeInput(input: PterodactylNodeInput): NormalizedNodeInput {
  const raw = (input ?? {}) as Partial<PterodactylNodeInput>
  let panelUrl = String(raw.panelUrl ?? '').trim().replace(/\/+$/, '')
  panelUrl = panelUrl.replace(/\/admin$/i, '')
  const urlError = validateUrl(panelUrl)
  if (urlError) throw new Error('Adresse du Panel Pterodactyl invalide (exemple : https://panel.mondomaine.fr).')
  let parsedUrl: URL
  try {
    parsedUrl = new URL(panelUrl)
  } catch {
    throw new Error('Adresse du Panel Pterodactyl invalide.')
  }
  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('Adresse du Panel invalide : indiquez l’adresse de base du panel, sans chemin (ni /admin).')
  }
  if (parsedUrl.search || parsedUrl.hash) {
    throw new Error('Adresse du Panel invalide : retirez les paramètres et le fragment de l’URL.')
  }
  panelUrl = `${parsedUrl.protocol}//${parsedUrl.host}`

  const apiKey = String(raw.apiKey ?? '').trim()
  if (!apiKey) throw new Error('Clé Application API Pterodactyl requise.')
  if (apiKey.length < 10 || apiKey.length > 300 || hasControlChars(apiKey) || /\s/.test(apiKey)) {
    throw new Error('Clé Application API Pterodactyl invalide.')
  }

  const name = String(raw.name ?? '').trim()
  if (!name) throw new Error('Nom du nœud requis.')
  if (!NODE_NAME_RE.test(name)) {
    throw new Error('Nom du nœud invalide (1 à 100 caractères sans accents : lettres, chiffres, espaces, . _ -).')
  }

  const fqdn = String(raw.fqdn ?? '').trim().toLowerCase()
  const fqdnError = validateHost(fqdn)
  if (fqdnError || /:\/\//.test(fqdn) || fqdn.includes('/')) {
    throw new Error('Nom d’hôte (FQDN) du nœud invalide (exemple : node.mondomaine.fr ou adresse IP).')
  }

  if (raw.scheme !== 'http' && raw.scheme !== 'https') {
    throw new Error('Protocole du nœud invalide (http ou https).')
  }
  const scheme = raw.scheme

  const locationShort = String(raw.locationShort ?? '').trim()
  if (locationShort && !LOCATION_SHORT_RE.test(locationShort)) {
    throw new Error('Nom court de l’emplacement invalide (60 caractères max : lettres, chiffres, espaces, . _ -).')
  }
  const locationLong = String(raw.locationLong ?? '').trim()
  if (locationLong.length > 191 || hasControlChars(locationLong)) {
    throw new Error('Description de l’emplacement invalide (191 caractères maximum).')
  }

  const memoryMb = parseIntegerInRange(raw.memoryMb, 'Mémoire du nœud (Mo)', 1, 10_000_000)
  const diskMb = parseIntegerInRange(raw.diskMb, 'Disque du nœud (Mo)', 1, 10_000_000)
  const uploadSizeMb =
    raw.uploadSizeMb === undefined || String(raw.uploadSizeMb ?? '').trim() === ''
      ? 100
      : parseIntegerInRange(raw.uploadSizeMb, 'Taille de téléversement (Mo)', 1, 10_000)
  const daemonListen = parseIntegerInRange(raw.daemonListen, 'Port API Wings', 1, 65535)
  const daemonSftp = parseIntegerInRange(raw.daemonSftp, 'Port SFTP Wings', 1, 65535)
  if (daemonListen === daemonSftp) throw new Error('Les ports API Wings et SFTP doivent être différents.')

  const allocationIp = String(raw.allocationIp ?? '').trim()
  if (!RE_IPV4.test(allocationIp)) {
    throw new Error('Adresse IPv4 des allocations invalide (exemple : 203.0.113.10).')
  }
  const allocation = parseAllocationPorts(String(raw.allocationPorts ?? ''))
  const allocationAlias = String(raw.allocationAlias ?? '').trim()
  if (allocationAlias.length > 191 || hasControlChars(allocationAlias)) {
    throw new Error('Alias des allocations invalide (191 caractères maximum).')
  }

  return {
    panelUrl,
    apiKey,
    name,
    fqdn,
    scheme,
    behindProxy: raw.behindProxy === true,
    locationShort,
    locationLong,
    memoryMb,
    diskMb,
    uploadSizeMb,
    daemonListen,
    daemonSftp,
    allocationIp,
    allocationPortTokens: allocation.tokens,
    allocationPorts: allocation.ports,
    allocationAlias
  }
}

function yamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  const text = String(value)
  return `'${text.replace(/'/g, "''")}'`
}

function yamlKey(key: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(key) ? key : yamlScalar(key)
}

/** Renders the Wings configuration payload (from the Panel API) as YAML for config.yml. */
export function buildWingsConfigYaml(config: Record<string, unknown>): string {
  const lines: string[] = []
  const emit = (obj: Record<string, unknown>, level: number): void => {
    const pad = '  '.repeat(level)
    for (const [key, value] of Object.entries(obj)) {
      if (value === undefined) continue
      if (Array.isArray(value)) {
        if (value.length === 0) {
          lines.push(`${pad}${yamlKey(key)}: []`)
          continue
        }
        lines.push(`${pad}${yamlKey(key)}:`)
        for (const item of value) {
          const itemObj = asRecord(item)
          if (itemObj) {
            const entries = Object.entries(itemObj)
            if (entries.length === 0) {
              lines.push(`${pad}  - {}`)
              continue
            }
            const [firstKey, firstValue] = entries[0]
            if (asRecord(firstValue)) {
              lines.push(`${pad}  - ${yamlKey(firstKey)}:`)
              emit(asRecord(firstValue)!, level + 2)
            } else {
              lines.push(`${pad}  - ${yamlKey(firstKey)}: ${yamlScalar(firstValue)}`)
            }
            for (const [k, v] of entries.slice(1)) {
              const nested = asRecord(v)
              if (nested) {
                lines.push(`${pad}    ${yamlKey(k)}:`)
                emit(nested, level + 3)
              } else {
                lines.push(`${pad}    ${yamlKey(k)}: ${yamlScalar(v)}`)
              }
            }
          } else {
            lines.push(`${pad}  - ${yamlScalar(item)}`)
          }
        }
      } else {
        const nested = asRecord(value)
        if (nested) {
          lines.push(`${pad}${yamlKey(key)}:`)
          emit(nested, level + 1)
        } else {
          lines.push(`${pad}${yamlKey(key)}: ${yamlScalar(value)}`)
        }
      }
    }
  }
  emit(config, 0)
  return `${lines.join('\n')}\n`
}

function toAllocation(raw: Record<string, unknown>): PterodactylNodeAllocation {
  const idNum = Number(raw.id)
  const aliasValue = raw.alias ?? raw.ip_alias ?? ''
  return {
    ...(Number.isInteger(idNum) && idNum > 0 ? { id: idNum } : {}),
    ip: String(raw.ip ?? ''),
    port: Number(raw.port),
    alias: String(aliasValue ?? ''),
    assigned: raw.assigned !== undefined ? Boolean(raw.assigned) : Boolean(raw.server_id)
  }
}

/** Creates the location (if needed), the node, its allocations, then fetches the Wings configuration. */
export async function createPterodactylNode(
  input: PterodactylNodeInput,
  fetchImpl: typeof fetch = fetch
): Promise<PterodactylNodeResult> {
  const data = normalizeInput(input)
  const call: ApiCall = {
    baseUrl: data.panelUrl,
    apiKey: data.apiKey,
    secrets: [data.apiKey],
    fetchImpl
  }
  const warnings: string[] = []

  // 1. Location: reuse a matching short name, reuse the first existing location when no short name is
  // given, or create a new location.
  const locations = await listAllPages(call, '/locations')
  let location: { id: number; short: string; long: string; created: boolean } | null = null
  if (data.locationShort) {
    const match = locations.find((l) => String(l.short ?? '').toLowerCase() === data.locationShort.toLowerCase())
    if (match) {
      const id = Number(match.id)
      if (Number.isInteger(id) && id > 0) {
        location = { id, short: String(match.short ?? data.locationShort), long: String(match.long ?? ''), created: false }
      }
    }
  } else if (locations.length > 0) {
    const first = locations[0]
    const id = Number(first.id)
    if (Number.isInteger(id) && id > 0) {
      location = { id, short: String(first.short ?? ''), long: String(first.long ?? ''), created: false }
    }
  }
  if (!location) {
    const short = data.locationShort || 'default'
    const long = data.locationLong || (data.locationShort ? data.locationShort : 'Emplacement par défaut')
    const created = await ptRequest(call, 'POST', '/locations', { short, long })
    const entity = unwrapEntity(created.json)
    const id = Number(entity.id)
    if (!Number.isInteger(id) || id < 1) {
      throw new Error('Création de l’emplacement Pterodactyl impossible : identifiant absent de la réponse du panel.')
    }
    location = { id, short: String(entity.short ?? short), long: String(entity.long ?? long), created: true }
  }

  // 2. Node.
  const nodeRes = await ptRequest(call, 'POST', '/nodes', {
    name: data.name,
    location_id: location.id,
    fqdn: data.fqdn,
    scheme: data.scheme,
    behind_proxy: data.behindProxy,
    public: true,
    memory: data.memoryMb,
    memory_overallocate: 0,
    disk: data.diskMb,
    disk_overallocate: 0,
    daemon_sftp: data.daemonSftp,
    daemon_listen: data.daemonListen,
    upload_size: data.uploadSizeMb
  })
  const node = unwrapEntity(nodeRes.json)
  const nodeId = Number(node.id)
  if (!Number.isInteger(nodeId) || nodeId < 1) {
    throw new Error('Création du nœud Pterodactyl impossible : identifiant absent de la réponse du panel.')
  }
  const nodeUuid = typeof node.uuid === 'string' ? node.uuid : ''

  // 3. Allocations.
  try {
    await ptRequest(call, 'POST', `/nodes/${nodeId}/allocations`, {
      ip: data.allocationIp,
      ...(data.allocationAlias ? { alias: data.allocationAlias } : {}),
      ports: data.allocationPortTokens
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Le nœud #${nodeId} a été créé, mais l’ajout des allocations a échoué : ${maskSecrets(message, call.secrets)} Terminez les allocations dans le panel ou supprimez le nœud #${nodeId}.`
    )
  }

  let allocations: PterodactylNodeAllocation[] = []
  try {
    const all = await listAllPages(call, `/nodes/${nodeId}/allocations`)
    const wanted = new Set(data.allocationPorts)
    allocations = all
      .map(toAllocation)
      .filter((a) => wanted.has(a.port) && (a.ip === '' || a.ip === data.allocationIp))
      .sort((a, b) => a.port - b.port)
    if (allocations.length < data.allocationPorts.length) {
      warnings.push(
        `Allocations retrouvées : ${allocations.length} sur ${data.allocationPorts.length}. Certaines allocations existaient peut-être déjà ou sont filtrées par le panel.`
      )
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    warnings.push(
      `Liste des allocations indisponible (${maskSecrets(message, call.secrets)}). Allocations demandées : ${data.allocationPorts.join(', ')}.`
    )
  }

  // 4. Wings configuration (contains the node token).
  const configRes = await ptRequest(call, 'GET', `/nodes/${nodeId}/configuration`)
  const config = unwrapEntity(configRes.json)
  const token = typeof config.token === 'string' ? config.token.trim() : ''
  if (!token) {
    throw new Error(
      `Le nœud #${nodeId} a été créé, mais la configuration Wings n’a pas pu être récupérée (jeton absent de la réponse du panel).`
    )
  }
  const api = asRecord(config.api)
  const system = asRecord(config.system)
  const sftp = asRecord(system?.sftp)
  const listenPort = Number(api?.port ?? node.daemon_listen ?? data.daemonListen)
  const sftpPort = Number(sftp?.bind_port ?? node.daemon_sftp ?? data.daemonSftp)
  const uuid = typeof config.uuid === 'string' && config.uuid ? config.uuid : nodeUuid || String(node.uuid ?? '')
  const tokenId = typeof config.token_id === 'string' ? config.token_id : String(node.daemon_token_id ?? '')
  const remote = typeof config.remote === 'string' && config.remote ? config.remote : data.panelUrl

  audit(
    'pterodactyl.node.create',
    `Nœud Pterodactyl #${nodeId} créé (${data.fqdn}, ${data.allocationPorts.length} port(s), emplacement ${location.short}${location.created ? ' créé' : ''})`
  )

  return {
    panelUrl: data.panelUrl,
    nodeId,
    uuid,
    tokenId,
    token,
    fqdn: data.fqdn,
    scheme: data.scheme,
    daemonListen: Number.isInteger(listenPort) && listenPort > 0 ? listenPort : data.daemonListen,
    daemonSftp: Number.isInteger(sftpPort) && sftpPort > 0 ? sftpPort : data.daemonSftp,
    remote,
    location,
    allocations,
    configYaml: buildWingsConfigYaml(config),
    warnings
  }
}

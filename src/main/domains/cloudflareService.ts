import { get, run } from '../database/db'
import { audit } from '../security/audit'
import { decryptSecret, encryptSecret } from '../security/secretStore'
import { expectedIpForVps } from './domainService'
import { RE_IPV4 } from '@shared/validators'
import type { CloudflareDnsResult, CloudflareStatus } from '@shared/types'

// Cloudflare integration uses ONLY a scoped API token (Zone:Read + DNS:Edit).
// Account e-mail, password and global API key are never requested, stored or logged.

const CF_API = 'https://api.cloudflare.com/client/v4'

interface CloudflareConfigRow {
  token_enc: string
  token_id: string
  verified_at: string
}

interface CfEnvelope<T> {
  success: boolean
  result: T
  errors?: { code?: number; message?: string }[]
}

interface CfZone {
  id: string
  name: string
}

interface CfRecord {
  id: string
  type: string
  name: string
  content: string
  proxied?: boolean
}

type FetchResponse = { status: number; json(): Promise<unknown> }

function sanitize(text: string, token = ''): string {
  let out = text
  if (token) out = out.split(token).join('••••••••')
  return out
}

async function cfRequest<T>(token: string, method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: FetchResponse
  try {
    const init: Record<string, unknown> = { method, headers }
    if (body !== undefined) init.body = JSON.stringify(body)
    // Abort long requests after 15 s.
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(15000)
    res = (await fetch(`${CF_API}${path}`, init as never)) as unknown as FetchResponse
  } catch (e) {
    throw new Error(`API Cloudflare injoignable : ${sanitize(e instanceof Error ? e.message : String(e), token)}`)
  }
  let data: CfEnvelope<T> | null = null
  try {
    data = (await res.json()) as CfEnvelope<T>
  } catch {
    // handled below
  }
  if (!data || !data.success) {
    const detail = data?.errors?.map((err) => err?.message).filter((m): m is string => Boolean(m)).join(' ; ') ?? ''
    throw new Error(`Cloudflare (HTTP ${res.status}) : ${sanitize(detail || 'requête refusée.', token)}`)
  }
  return data.result
}

function validateToken(value: string): string {
  const token = String(value ?? '').trim()
  if (!token) throw new Error('Jeton API Cloudflare requis.')
  if (token.length < 20 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error(
      'Jeton API Cloudflare invalide. Utilisez un jeton à portées limitées (Zone:Read, DNS:Edit) ; n’utilisez jamais l’e-mail, le mot de passe ou la clé globale du compte Cloudflare.'
    )
  }
  return token
}

/** Status of the stored Cloudflare token. The token itself is never returned. */
export function getCloudflareStatus(): CloudflareStatus {
  const row = get<CloudflareConfigRow>('SELECT token_enc, token_id, verified_at FROM cloudflare_config WHERE id = 1')
  if (!row) return { configured: false, verified: false, verifiedAt: '', message: 'Aucun jeton API Cloudflare configuré.' }
  let readable = true
  try {
    decryptSecret(row.token_enc)
  } catch {
    readable = false
  }
  return {
    configured: true,
    verified: readable && Boolean(row.verified_at),
    verifiedAt: row.verified_at || '',
    message: readable ? 'Jeton API Cloudflare enregistré (chiffré).' : 'Jeton enregistré, mais illisible sur cette session Windows.'
  }
}

/** Verifies a scoped API token with Cloudflare, then stores it encrypted (DPAPI via safeStorage). */
export async function connectCloudflare(tokenIn: string): Promise<CloudflareStatus> {
  const token = validateToken(tokenIn)
  const result = await cfRequest<{ id?: string; status?: string }>(token, 'GET', '/user/tokens/verify')
  if (result?.status !== 'active') {
    throw new Error(`Jeton Cloudflare inactif (statut : ${result?.status || 'inconnu'}).`)
  }
  // A scoped token that can read zones is required for the DNS lookup below.
  try {
    await cfRequest<CfZone[]>(token, 'GET', '/zones?per_page=1')
  } catch {
    throw new Error('Jeton Cloudflare actif, mais sans accès en lecture aux zones. Ajoutez les portées Zone:Read et DNS:Edit au jeton.')
  }
  const enc = encryptSecret(token)
  if (!enc) throw new Error('Chiffrement du jeton Cloudflare impossible.')
  const now = new Date().toISOString()
  run(
    `INSERT INTO cloudflare_config (id, token_enc, token_id, verified_at) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET token_enc = excluded.token_enc, token_id = excluded.token_id, verified_at = excluded.verified_at`,
    [enc, result.id ?? '', now]
  )
  audit('cloudflare.connect', 'Jeton API Cloudflare à portées limitées vérifié et enregistré (chiffré)')
  return getCloudflareStatus()
}

export function removeCloudflareToken(): CloudflareStatus {
  run('DELETE FROM cloudflare_config WHERE id = 1')
  audit('cloudflare.remove', 'Jeton API Cloudflare supprimé')
  return getCloudflareStatus()
}

function zoneCandidates(domain: string): string[] {
  const labels = domain.split('.').filter(Boolean)
  const out: string[] = []
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'))
  return out
}

async function findZone(token: string, domain: string): Promise<CfZone> {
  for (const candidate of zoneCandidates(domain)) {
    const zones = await cfRequest<CfZone[]>(token, 'GET', `/zones?name=${encodeURIComponent(candidate)}&status=active`)
    const zone = zones.find((z) => z.name?.toLowerCase() === candidate) ?? zones[0]
    if (zone?.id) return { id: zone.id, name: zone.name }
  }
  throw new Error(`Zone Cloudflare introuvable pour ${domain}. Vérifiez que le jeton autorise Zone:Read et DNS:Edit sur cette zone.`)
}

/** Creates or updates the A record of a registered domain to the VPS public IPv4 (proxy disabled). */
export async function applyCloudflareDns(domainId: string): Promise<CloudflareDnsResult> {
  const row = get<{ id: string; name: string; vps_id: string }>('SELECT id, name, vps_id FROM domains WHERE id = ?', [domainId])
  if (!row) throw new Error('Domaine introuvable.')
  const cfg = get<CloudflareConfigRow>('SELECT token_enc, token_id, verified_at FROM cloudflare_config WHERE id = 1')
  if (!cfg) throw new Error('Configurez d’abord un jeton API Cloudflare dans Paramètres.')
  const token = decryptSecret(cfg.token_enc)
  if (!token) throw new Error('Jeton API Cloudflare illisible. Enregistrez-le de nouveau dans Paramètres.')
  const ip = await expectedIpForVps(row.vps_id)
  if (!RE_IPV4.test(ip)) {
    throw new Error('Adresse IPv4 publique du VPS introuvable : impossible de créer l’enregistrement A Cloudflare. Ajoutez l’IP publique au VPS ou actualisez ses informations.')
  }
  const domain = row.name
  const zone = await findZone(token, domain)
  const records = await cfRequest<CfRecord[]>(token, 'GET', `/zones/${zone.id}/dns_records?name=${encodeURIComponent(domain)}`)
  const cname = records.find((rec) => rec.type === 'CNAME')
  if (cname) {
    throw new Error(`Un enregistrement CNAME existe déjà pour ${domain}. Supprimez-le dans Cloudflare avant de créer l’enregistrement A.`)
  }
  const existing = records.filter((rec) => rec.type === 'A')
  let action: CloudflareDnsResult['action']
  if (existing.length) {
    // Update every A record for this name so no stale IP stays served.
    const stale = existing.filter((rec) => rec.content !== ip || rec.proxied !== false)
    for (const rec of stale) {
      await cfRequest(token, 'PATCH', `/zones/${zone.id}/dns_records/${rec.id}`, { content: ip, proxied: false })
    }
    action = stale.length ? 'updated' : 'unchanged'
  } else {
    await cfRequest(token, 'POST', `/zones/${zone.id}/dns_records`, { type: 'A', name: domain, content: ip, ttl: 1, proxied: false })
    action = 'created'
  }
  const message =
    action === 'created'
      ? `Enregistrement A créé : ${domain} → ${ip} (zone ${zone.name}, proxy Cloudflare désactivé).`
      : action === 'updated'
        ? `Enregistrement A mis à jour : ${domain} → ${ip} (zone ${zone.name}, proxy Cloudflare désactivé).`
        : `Enregistrement A déjà correct : ${domain} → ${ip} (zone ${zone.name}).`
  audit('cloudflare.dns', `DNS Cloudflare (${action}) : ${domain} → ${ip} (zone ${zone.name})`)
  return { domainId: row.id, domain, zoneName: zone.name, action, content: ip, message }
}

import crypto from 'crypto'
import dns from 'dns/promises'
import net from 'net'
import tls from 'tls'
import { all, get, run } from '../database/db'
import { getVps, listVps } from '../ssh/vpsService'
import { audit } from '../security/audit'
import { RE_IPV4, validateDomain, validateHost } from '@shared/validators'
import type { CertInfo, DnsCheck, Domain, PortCheck } from '@shared/types'

interface DomainRow {
  id: string
  name: string
  vps_id: string
  type: 'main' | 'sub'
  created_at: string
}

function mapRows(): Domain[] {
  return all<DomainRow & { vps_name: string; vps_host: string }>(
    `SELECT d.id, d.name, d.vps_id, d.type, d.created_at, COALESCE(v.name, 'VPS supprimé') AS vps_name, COALESCE(v.host, '') AS vps_host
     FROM domains d LEFT JOIN vps v ON v.id = d.vps_id ORDER BY d.created_at DESC`
  ).map((r) => ({
    id: r.id,
    name: r.name,
    vpsId: r.vps_id,
    vpsName: r.vps_name,
    vpsHost: r.vps_host,
    type: r.type,
    createdAt: r.created_at
  }))
}

export function listDomains(): Domain[] {
  return mapRows()
}

export function createDomain(input: { name: string; vpsId: string; type: 'main' | 'sub' }): Domain {
  const name = String(input.name ?? '').trim().toLowerCase()
  const err = validateDomain(name)
  if (err) throw new Error(err)
  if (input.type !== 'main' && input.type !== 'sub') throw new Error('Type de domaine invalide.')
  const vps = getVps(input.vpsId)
  const existing = get<{ id: string }>('SELECT id FROM domains WHERE name = ?', [name])
  if (existing) throw new Error('Ce domaine est déjà enregistré.')
  const id = crypto.randomUUID()
  run('INSERT INTO domains (id, name, vps_id, type, created_at) VALUES (?, ?, ?, ?, ?)', [id, name, vps.id, input.type, new Date().toISOString()])
  audit('domain.create', `Domaine ${name} associé à ${vps.name}`)
  return mapRows().find((d) => d.id === id) as Domain
}

export function removeDomain(id: string): void {
  const row = get<DomainRow>('SELECT * FROM domains WHERE id = ?', [id])
  if (!row) throw new Error('Domaine introuvable.')
  run('DELETE FROM domains WHERE id = ?', [id])
  audit('domain.delete', `Domaine ${row.name} supprimé`)
}

export async function expectedIpForVps(vpsId: string): Promise<string> {
  const vps = getVps(vpsId)
  if (vps.info?.publicIp) return vps.info.publicIp
  if (RE_IPV4.test(vps.host)) return vps.host
  const resolved = await dns.resolve4(vps.host).catch(() => [] as string[])
  return resolved[0] ?? ''
}

export async function checkDns(name: string, vpsId?: string): Promise<DnsCheck> {
  const domain = String(name ?? '').trim().toLowerCase()
  const err = validateDomain(domain)
  if (err) throw new Error(err)
  const resolvedIps = await dns.resolve4(domain).catch(() => [] as string[])
  const cname = await dns.resolveCname(domain).catch(() => [] as string[])
  let expectedIp = ''
  if (vpsId) expectedIp = await expectedIpForVps(vpsId)
  let ok = false
  let message: string
  if (!resolvedIps.length) {
    message = `Aucun enregistrement A trouvé pour ${domain}${cname.length ? ` (CNAME vers ${cname.join(', ')})` : ''}. Créez un enregistrement A vers l’adresse IP du VPS.`
  } else if (!expectedIp) {
    message = `${domain} résout vers ${resolvedIps.join(', ')}. Adresse publique du VPS inconnue : actualisez les informations du VPS.`
  } else if (resolvedIps.includes(expectedIp)) {
    ok = true
    message = `${domain} pointe bien vers ${expectedIp}.`
  } else {
    message = `${domain} pointe vers ${resolvedIps.join(', ')} au lieu de ${expectedIp} (adresse du VPS cible).`
  }
  return { name: domain, expectedIp, resolvedIps, cname, ok, message }
}

function probePort(host: string, port: number, timeoutMs = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    let done = false
    const finish = (open: boolean): void => {
      if (done) return
      done = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

export async function checkPorts(host: string): Promise<PortCheck[]> {
  const target = String(host ?? '').trim()
  const err = validateHost(target)
  if (err) throw new Error(err)
  const ports = [80, 443]
  const results = await Promise.all(
    ports.map(async (port) => {
      const open = await probePort(target, port)
      return {
        port,
        open,
        message: open ? `Port ${port} ouvert (test depuis ce poste)` : `Port ${port} fermé ou filtré (test depuis ce poste)`
      }
    })
  )
  return results
}

export async function checkCert(name: string): Promise<CertInfo> {
  const domain = String(name ?? '').trim().toLowerCase()
  const err = validateDomain(domain)
  if (err) throw new Error(err)
  return new Promise((resolve) => {
    let settled = false
    const done = (info: CertInfo): void => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        // ignore
      }
      resolve(info)
    }
    const socket = tls.connect({ host: domain, port: 443, servername: domain, rejectUnauthorized: false, timeout: 7000 }, () => {
      try {
        const cert = socket.getPeerCertificate()
        if (!cert || !cert.valid_to) {
          done({ name: domain, reachable: true, valid: false, issuer: '', subject: '', validFrom: '', validTo: '', daysLeft: 0, message: 'Aucun certificat présenté par le serveur.' })
          return
        }
        const validFrom = new Date(cert.valid_from)
        const validTo = new Date(cert.valid_to)
        const daysLeft = Math.floor((validTo.getTime() - Date.now()) / 86400000)
        const authorized = socket.authorized
        const valid = daysLeft > 0 && authorized
        const issuer = cert.issuer ? `${cert.issuer.O ?? ''} ${cert.issuer.CN ?? ''}`.trim() : ''
        const subject = cert.subject ? `${cert.subject.O ?? ''} ${cert.subject.CN ?? ''}`.trim() : ''
        done({
          name: domain,
          reachable: true,
          valid,
          issuer,
          subject,
          validFrom: validFrom.toISOString(),
          validTo: validTo.toISOString(),
          daysLeft,
          message: valid
            ? `Certificat valide pour ${domain}, expire dans ${daysLeft} jour(s).`
            : !authorized
              ? 'Le certificat n’est pas reconnu par une autorité de confiance (auto-signé ou chaîne incomplète).'
              : `Certificat expiré depuis ${Math.abs(daysLeft)} jour(s).`
        })
      } catch (e) {
        done({ name: domain, reachable: true, valid: false, issuer: '', subject: '', validFrom: '', validTo: '', daysLeft: 0, message: `Certificat illisible : ${e instanceof Error ? e.message : String(e)}` })
      }
    })
    socket.once('timeout', () => {
      done({ name: domain, reachable: false, valid: false, issuer: '', subject: '', validFrom: '', validTo: '', daysLeft: 0, message: 'Le serveur n’a pas répondu sur le port 443.' })
    })
    socket.once('error', (e: Error) => {
      done({ name: domain, reachable: false, valid: false, issuer: '', subject: '', validFrom: '', validTo: '', daysLeft: 0, message: `Connexion TLS impossible : ${e.message}` })
    })
  })
}

export function listVpsForDomains(): { id: string; name: string; host: string }[] {
  return listVps().map((v) => ({ id: v.id, name: v.name, host: v.host }))
}

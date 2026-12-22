import crypto from 'crypto'
import { all, get, run, flush } from '../database/db'
import { decryptSecret, encryptSecret } from '../security/secretStore'
import { addActivity, audit } from '../security/audit'
import {
  HostKeyMismatchError,
  SshConnectionError,
  SshCredentials,
  Session,
  disconnectSession,
  execRaw,
  getSession,
  hasSession,
  makeSession,
  openConnection
} from './sshManager'
import { emitEvent } from '../ipc/events'
import { getSettings } from '../services/settings'
import type {
  PortInfo,
  TestConnectionResult,
  Vps,
  VpsInfo,
  VpsInput,
  VpsMetrics,
  VpsStatus,
  VpsTestInput
} from '@shared/types'
import { hasControlChars, RE_UNIX_USER, validateDomain, validateHost, validateLabel, validatePort } from '@shared/validators'

interface VpsRow {
  id: string
  name: string
  host: string
  port: number
  username: string
  auth_type: 'password' | 'key'
  password_enc: string | null
  private_key_enc: string | null
  passphrase_enc: string | null
  sudo_password_enc: string | null
  domain: string
  description: string
  host_fingerprint: string
  status: VpsStatus
  last_error: string
  info_json: string | null
  created_at: string
  updated_at: string
}

function rowToVps(row: VpsRow): Vps {
  let info: VpsInfo | null = null
  if (row.info_json) {
    try {
      info = JSON.parse(row.info_json) as VpsInfo
    } catch {
      info = null
    }
  }
  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    username: row.username,
    authType: row.auth_type,
    domain: row.domain,
    description: row.description,
    hostFingerprint: row.host_fingerprint,
    status: row.status,
    lastError: row.last_error,
    info,
    hasPassword: Boolean(row.password_enc),
    hasPrivateKey: Boolean(row.private_key_enc),
    hasPassphrase: Boolean(row.passphrase_enc),
    hasSudoPassword: Boolean(row.sudo_password_enc),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getRow(id: string): VpsRow {
  const row = get<VpsRow>('SELECT * FROM vps WHERE id = ?', [id])
  if (!row) throw new Error('VPS introuvable.')
  return row
}

export function listVps(): Vps[] {
  return all<VpsRow>('SELECT * FROM vps ORDER BY created_at DESC').map(rowToVps)
}

export function getVps(id: string): Vps {
  return rowToVps(getRow(id))
}

function validateCommon(input: Partial<VpsInput>): void {
  if (input.name !== undefined) {
    const err = validateLabel(input.name.trim())
    if (err) throw new Error(`Nom du VPS : ${err}`)
  }
  if (input.host !== undefined) {
    const err = validateHost(input.host)
    if (err) throw new Error(err)
  }
  if (input.port !== undefined) {
    const err = validatePort(input.port)
    if (err) throw new Error(err)
  }
  if (input.username !== undefined) {
    if (!RE_UNIX_USER.test(input.username) && input.username !== 'root') throw new Error('Nom d’utilisateur SSH invalide.')
    if (input.username === 'root' && input.port === undefined) {
      // allowed
    }
  }
  if (input.authType !== undefined && input.authType !== 'password' && input.authType !== 'key') {
    throw new Error('Type d’authentification invalide.')
  }
  if (input.domain !== undefined && input.domain.trim() !== '') {
    const err = validateDomain(input.domain)
    if (err) throw new Error(err)
  }
  if (input.description !== undefined) {
    if (input.description.length > 300 || hasControlChars(input.description)) throw new Error('Description invalide (300 caractères max).')
  }
  if (input.password !== undefined && input.password !== '' && hasControlChars(input.password)) throw new Error('Mot de passe SSH invalide.')
  if (input.privateKey !== undefined && input.privateKey !== '') {
    if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(input.privateKey)) throw new Error('Clé privée SSH invalide (format PEM/OpenSSH attendu).')
    if (input.privateKey.length > 20000) throw new Error('Clé privée SSH trop longue.')
  }
}

export function createVps(input: VpsInput): Vps {
  validateCommon(input)
  const name = input.name.trim()
  const host = input.host.trim()
  if (!name || !host || !input.username) throw new Error('Nom, adresse et utilisateur sont requis.')
  if (input.authType === 'password' && !input.password) throw new Error('Mot de passe SSH requis pour l’authentification par mot de passe.')
  if (input.authType === 'key' && !input.privateKey) throw new Error('Clé privée SSH requise pour l’authentification par clé.')
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  run(
    `INSERT INTO vps (id, name, host, port, username, auth_type, password_enc, private_key_enc, passphrase_enc, sudo_password_enc,
      domain, description, host_fingerprint, status, last_error, info_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'unknown', '', NULL, ?, ?)`,
    [
      id,
      name,
      host,
      Number(input.port) || 22,
      input.username,
      input.authType,
      encryptSecret(input.password),
      encryptSecret(input.privateKey),
      encryptSecret(input.passphrase),
      encryptSecret(input.sudoPassword),
      (input.domain ?? '').trim(),
      (input.description ?? '').trim(),
      now,
      now
    ]
  )
  audit('vps.create', `VPS ${name} (${host}) créé`)
  addActivity('vps', 'info', `VPS « ${name} » ajouté`, id, name)
  emitEvent({ type: 'activity' })
  flush()
  return getVps(id)
}

export function updateVps(id: string, patch: Partial<VpsInput>): Vps {
  const row = getRow(id)
  validateCommon(patch)
  const authType = patch.authType ?? row.auth_type
  const passwordEnc = patch.password ? encryptSecret(patch.password) : row.password_enc
  const keyEnc = patch.privateKey ? encryptSecret(patch.privateKey) : row.private_key_enc
  const passEnc = patch.passphrase ? encryptSecret(patch.passphrase) : row.passphrase_enc
  const sudoEnc = patch.sudoPassword ? encryptSecret(patch.sudoPassword) : row.sudo_password_enc
  if (authType === 'password' && !passwordEnc) throw new Error('Un mot de passe SSH est requis pour ce mode d’authentification.')
  if (authType === 'key' && !keyEnc) throw new Error('Une clé privée SSH est requise pour ce mode d’authentification.')
  const now = new Date().toISOString()
  run(
    `UPDATE vps SET name = ?, host = ?, port = ?, username = ?, auth_type = ?, password_enc = ?, private_key_enc = ?, passphrase_enc = ?,
      sudo_password_enc = ?, domain = ?, description = ?, updated_at = ? WHERE id = ?`,
    [
      patch.name !== undefined ? patch.name.trim() : row.name,
      patch.host !== undefined ? patch.host.trim() : row.host,
      patch.port !== undefined ? Number(patch.port) : row.port,
      patch.username !== undefined ? patch.username : row.username,
      authType,
      passwordEnc,
      keyEnc,
      passEnc,
      sudoEnc,
      patch.domain !== undefined ? patch.domain.trim() : row.domain,
      patch.description !== undefined ? patch.description.trim() : row.description,
      now,
      id
    ]
  )
  // If connection parameters changed, close pooled session so the next action reconnects.
  const connectionChanged =
    patch.host !== undefined ||
    patch.port !== undefined ||
    patch.username !== undefined ||
    patch.authType !== undefined ||
    patch.password !== undefined ||
    patch.privateKey !== undefined ||
    patch.sudoPassword !== undefined
  if (connectionChanged) {
    disconnectSession(id)
    run("UPDATE vps SET status = 'unknown', last_error = '' WHERE id = ?", [id])
  }
  // A different endpoint is a different server: forget its SSH host key fingerprint.
  const endpointChanged =
    (patch.host !== undefined && patch.host.trim() !== row.host) ||
    (patch.port !== undefined && Number(patch.port) !== row.port) ||
    (patch.username !== undefined && patch.username !== row.username)
  if (endpointChanged) {
    run("UPDATE vps SET host_fingerprint = '' WHERE id = ?", [id])
  }
  audit('vps.update', `VPS ${row.name} modifié`)
  emitEvent({ type: 'vps', vps: getVps(id) })
  return getVps(id)
}

export function removeVps(id: string): void {
  const row = getRow(id)
  disconnectSession(id)
  run('DELETE FROM vps WHERE id = ?', [id])
  run('DELETE FROM domains WHERE vps_id = ?', [id])
  run('DELETE FROM backup_schedules WHERE vps_id = ?', [id])
  audit('vps.delete', `VPS ${row.name} (${row.host}) supprimé`)
  addActivity('vps', 'warn', `VPS « ${row.name} » supprimé`, null, row.name)
  emitEvent({ type: 'activity' })
  flush()
}

function credentialsFromRow(row: VpsRow, overrides: Partial<VpsInput> = {}): SshCredentials {
  const authType = overrides.authType ?? row.auth_type
  const password = overrides.password || decryptSecret(row.password_enc)
  const privateKey = overrides.privateKey || decryptSecret(row.private_key_enc)
  const passphrase = overrides.passphrase || decryptSecret(row.passphrase_enc)
  const sudoPassword = overrides.sudoPassword || decryptSecret(row.sudo_password_enc)
  return {
    host: overrides.host ?? row.host,
    port: overrides.port ?? row.port,
    username: overrides.username ?? row.username,
    password: authType === 'password' ? password : undefined,
    privateKey: authType === 'key' ? privateKey : undefined,
    passphrase: authType === 'key' ? passphrase : undefined,
    sudoPassword,
    hostFingerprint: row.host_fingerprint || undefined
  }
}

export function getVpsCredentials(id: string): SshCredentials {
  return credentialsFromRow(getRow(id))
}

function saveFingerprint(id: string, fp: string): void {
  run('UPDATE vps SET host_fingerprint = ? WHERE id = ?', [fp, id])
}

function setStatus(id: string, status: VpsStatus, lastError = ''): Vps {
  run('UPDATE vps SET status = ?, last_error = ?, updated_at = ? WHERE id = ?', [status, lastError, new Date().toISOString(), id])
  return getVps(id)
}

export function setVpsStatus(id: string, status: VpsStatus, lastError = ''): Vps {
  const vps = setStatus(id, status, lastError)
  emitEvent({ type: 'vps', vps })
  return vps
}

export async function ensureSession(vpsId: string): Promise<{ session: Session; vps: Vps }> {
  const row = getRow(vpsId)
  if (row.status === 'installing') {
    // still allow status collection
  }
  const settings = getSettings()
  const creds = credentialsFromRow(row)
  const session = await getSession(vpsId, creds, settings.sshTimeoutSec, (fp) => {
    saveFingerprint(vpsId, fp)
    audit('ssh.fingerprint', `Nouvelle empreinte enregistrée pour ${row.name} : ${fp}`)
  })
  return { session, vps: getVps(vpsId) }
}

// ---------- Info collection ----------

const INFO_SCRIPT = `
echo '@@OS@@'; cat /etc/os-release 2>/dev/null || true
echo '@@UNAME@@'; uname -srm 2>/dev/null || true
echo '@@CPU@@'; (grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed 's/^ *//') || true; nproc 2>/dev/null || true
echo '@@MEM@@'; grep -E '^(MemTotal|MemAvailable):' /proc/meminfo 2>/dev/null || true
echo '@@DISK@@'; df -P -B1 / 2>/dev/null | tail -n 1 || true
echo '@@IP@@'; (curl -4 -fsS --max-time 6 https://api.ipify.org 2>/dev/null || true); echo; (hostname -I 2>/dev/null | awk '{print $1}') || true
echo '@@SUDO@@'; id -u; (sudo -n true >/dev/null 2>&1 && echo passwordless || echo needs-password)
echo '@@DOCKER@@'; (command -v docker >/dev/null 2>&1 && docker --version 2>/dev/null) || echo none
echo '@@INIT@@'; ps -p 1 -o comm= 2>/dev/null || echo unknown
echo '@@PORTS@@'; ss -tulpnH 2>/dev/null | head -n 250 || true
echo '@@END@@'
`

function section(text: string, name: string): string {
  const start = text.indexOf(`@@${name}@@`)
  if (start < 0) return ''
  const from = start + name.length + 4
  const next = text.indexOf('@@', from)
  return (next < 0 ? text.slice(from) : text.slice(from, next)).trim()
}

export function parseOsRelease(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, '').replace(/\\"/g, '"')
  }
  return out
}

export function parsePorts(raw: string): PortInfo[] {
  const seen = new Set<string>()
  const ports: PortInfo[] = []
  for (const line of raw.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 5) continue
    const proto = parts[0]
    if (!/^(tcp|udp)/i.test(proto)) continue
    const state = parts[1]
    if (state !== 'LISTEN' && state !== 'UNCONN') continue
    const local = parts[4]
    const idx = local.lastIndexOf(':')
    if (idx < 0) continue
    const port = Number(local.slice(idx + 1))
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue
    const address = local.slice(0, idx)
    const procMatch = line.match(/users:\(\("([^"]+)",pid=(\d+)/)
    const processName = procMatch ? procMatch[1] : ''
    const pid = procMatch ? Number(procMatch[2]) : null
    const key = `${proto}|${port}|${address}|${processName}`
    if (seen.has(key)) continue
    seen.add(key)
    ports.push({ port, protocol: proto.toLowerCase(), address, process: processName, pid })
  }
  return ports.sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol))
}

export async function collectInfo(session: Session, hasSudoPassword: boolean): Promise<VpsInfo> {
  const res = await execRaw(session, INFO_SCRIPT, { timeoutMs: 30000 })
  const text = res.stdout
  const os = parseOsRelease(section(text, 'OS'))
  const uname = section(text, 'UNAME').split(/\s+/)
  const cpuLines = section(text, 'CPU').split('\n').map((s) => s.trim()).filter(Boolean)
  const cpuModel = cpuLines[0] || 'Inconnu'
  const cpuCores = Number(cpuLines[1]) || 0
  const mem = section(text, 'MEM')
  const memTotalKb = Number(mem.match(/MemTotal:\s+(\d+)/)?.[1] ?? 0)
  const diskParts = section(text, 'DISK').split(/\s+/)
  const diskTotal = Number(diskParts[1] ?? 0)
  const diskFree = Number(diskParts[3] ?? 0)
  const ipLines = section(text, 'IP').split('\n').map((s) => s.trim()).filter(Boolean)
  const publicIp = ipLines[0] || ipLines[1] || ''
  const sudoLines = section(text, 'SUDO').split('\n').map((s) => s.trim())
  const uid = Number(sudoLines[0] ?? -1)
  const passwordless = sudoLines[1] === 'passwordless'
  const sudo: VpsInfo['sudo'] = uid === 0 ? 'root' : passwordless ? 'passwordless' : hasSudoPassword ? 'password' : 'none'
  const dockerLine = section(text, 'DOCKER')
  const docker = dockerLine !== 'none' && dockerLine.length > 0
  const kernel = uname.slice(0, 2).join(' ')
  return {
    osId: (os.ID ?? '').toLowerCase(),
    osName: os.NAME ?? 'Linux',
    osVersion: os.VERSION_ID ?? '',
    prettyName: os.PRETTY_NAME ?? os.NAME ?? 'Linux',
    kernel,
    arch: uname[2] ?? '',
    cpuModel,
    cpuCores,
    ramTotalMb: Math.round(memTotalKb / 1024),
    diskTotalGb: Math.round((diskTotal / 1024 ** 3) * 10) / 10,
    diskFreeGb: Math.round((diskFree / 1024 ** 3) * 10) / 10,
    publicIp,
    sudo,
    docker,
    dockerVersion: docker ? dockerLine.replace(/^Docker version\s*/i, '').split(',')[0] : '',
    ports: parsePorts(section(text, 'PORTS')),
    collectedAt: new Date().toISOString()
  }
}

export async function refreshVps(id: string): Promise<Vps> {
  const row = getRow(id)
  try {
    const { session } = await ensureSession(id)
    const info = await collectInfo(session, Boolean(row.sudo_password_enc))
    run('UPDATE vps SET status = ?, last_error = ?, info_json = ?, updated_at = ? WHERE id = ?', [
      'online',
      '',
      JSON.stringify(info),
      new Date().toISOString(),
      id
    ])
    const vps = getVps(id)
    emitEvent({ type: 'vps', vps })
    return vps
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    setStatus(id, 'unreachable', message)
    emitEvent({ type: 'vps', vps: getVps(id) })
    throw new Error(message)
  }
}

export async function connectVps(id: string): Promise<Vps> {
  const row = getRow(id)
  const vps = await refreshVps(id)
  addActivity('connexion', 'info', `Connexion réussie à « ${row.name} »`, id, row.name)
  audit('ssh.connect', `Connexion à ${row.name} (${row.host})`)
  emitEvent({ type: 'activity' })
  return vps
}

export function disconnectVps(id: string): Vps {
  const row = getRow(id)
  disconnectSession(id)
  const vps = setVpsStatus(id, 'offline', '')
  audit('ssh.disconnect', `Déconnexion de ${row.name}`)
  return vps
}

export function resetHostKey(id: string): Vps {
  const row = getRow(id)
  disconnectSession(id)
  run("UPDATE vps SET host_fingerprint = '', status = 'unknown', last_error = '' WHERE id = ?", [id])
  audit('ssh.resetHostKey', `Empreinte SSH réinitialisée pour ${row.name}`)
  const vps = getVps(id)
  emitEvent({ type: 'vps', vps })
  return vps
}

export async function testConnection(input: VpsTestInput): Promise<TestConnectionResult> {
  try {
    let creds: SshCredentials
    let stored: VpsRow | null = null
    if (input.id) {
      stored = getRow(input.id)
      const overrides: Partial<VpsInput> = {}
      if (input.host !== undefined) overrides.host = input.host
      if (input.port !== undefined) overrides.port = Number(input.port)
      if (input.username !== undefined) overrides.username = input.username
      if (input.authType !== undefined) overrides.authType = input.authType
      if (input.password) overrides.password = input.password
      if (input.privateKey) overrides.privateKey = input.privateKey
      if (input.passphrase) overrides.passphrase = input.passphrase
      if (input.sudoPassword) overrides.sudoPassword = input.sudoPassword
      creds = credentialsFromRow(stored, overrides)
      validateCommon({
        host: creds.host,
        port: creds.port,
        username: creds.username,
        authType: input.authType ?? stored.auth_type
      })
    } else {
      validateCommon(input)
      if (!input.host || !input.username) throw new Error('Adresse et utilisateur requis.')
      const authType = input.authType ?? 'password'
      if (authType === 'password' && !input.password) throw new Error('Mot de passe requis.')
      if (authType === 'key' && !input.privateKey) throw new Error('Clé privée requise.')
      creds = {
        host: input.host,
        port: Number(input.port) || 22,
        username: input.username,
        password: authType === 'password' ? input.password : undefined,
        privateKey: authType === 'key' ? input.privateKey : undefined,
        passphrase: authType === 'key' ? input.passphrase : undefined,
        sudoPassword: input.sudoPassword,
        hostFingerprint: undefined
      }
    }
    const settings = getSettings()
    const started = Date.now()
    const { client, fingerprint } = await openConnection(creds, settings.sshTimeoutSec)
    const session = makeSession(input.id ?? 'test', client, creds.sudoPassword ?? '')
    let info: VpsInfo | undefined
    try {
      info = await collectInfo(session, Boolean(creds.sudoPassword))
    } catch {
      info = undefined
    }
    try {
      client.end()
    } catch {
      // ignore
    }
    const latency = Date.now() - started
    if (stored && input.id) {
      if (!stored.host_fingerprint) {
        saveFingerprint(input.id, fingerprint)
        audit('ssh.fingerprint', `Nouvelle empreinte enregistrée pour ${stored.name} : ${fingerprint}`)
      }
      if (!info) {
        try {
          const { session: pooled } = await ensureSession(input.id)
          info = await collectInfo(pooled, Boolean(stored.sudo_password_enc))
        } catch {
          // keep undefined
        }
      }
      if (info) {
        run('UPDATE vps SET info_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(info), new Date().toISOString(), input.id])
      }
    }
    addActivity('connexion', 'info', `Connexion SSH testée avec succès${stored ? ` : « ${stored.name} »` : ''}`, stored?.id ?? null, stored?.name ?? '')
    emitEvent({ type: 'activity' })
    return {
      ok: true,
      message: `Connexion SSH réussie en ${latency} ms. Empreinte ${fingerprint}`,
      fingerprint,
      info
    }
  } catch (err) {
    if (err instanceof HostKeyMismatchError) {
      return { ok: false, message: err.message, fingerprint: err.actual, fingerprintChanged: true }
    }
    const message = err instanceof SshConnectionError ? err.message : err instanceof Error ? err.message : String(err)
    return { ok: false, message }
  }
}

// ---------- Metrics ----------

const METRICS_SCRIPT = `
read _ a b c d e f g h < /proc/stat 2>/dev/null || true; t1=$((a+b+c+d+e+f+g+h)); i1=$((d+e)); sleep 0.3
read _ a b c d e f g h < /proc/stat 2>/dev/null || true; t2=$((a+b+c+d+e+f+g+h)); i2=$((d+e)); dt=$((t2-t1)); di=$((i2-i1)); cpu=0; if [ "$dt" -gt 0 ]; then cpu=$(( (100*(dt-di))/dt )); fi
mem_total=$(awk '/^MemTotal:/{print $2}' /proc/meminfo 2>/dev/null); mem_avail=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo 2>/dev/null); mem_total=\${mem_total:-0}; mem_avail=\${mem_avail:-0}
set -- $(df -P -B1 / 2>/dev/null | awk 'NR==2{print $2, $3}'); disk_total=\${1:-0}; disk_used=\${2:-0}
uptime_s=$(cut -d. -f1 /proc/uptime 2>/dev/null || echo 0); load1=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
echo "NXMETRIC cpu=$cpu mem_total=$mem_total mem_avail=$mem_avail disk_total=$disk_total disk_used=$disk_used uptime=$uptime_s load=$load1"
`

export function parseMetrics(vpsId: string, text: string): VpsMetrics {
  const line = text.split('\n').find((l) => l.startsWith('NXMETRIC ')) ?? ''
  const values: Record<string, number> = {}
  for (const pair of line.replace('NXMETRIC ', '').trim().split(/\s+/)) {
    const [k, v] = pair.split('=')
    if (k) values[k] = Number(v) || 0
  }
  const memTotalKb = values.mem_total ?? 0
  const memAvailKb = values.mem_avail ?? 0
  const ramUsedKb = Math.max(0, memTotalKb - memAvailKb)
  const diskTotal = values.disk_total ?? 0
  const diskUsed = values.disk_used ?? 0
  return {
    vpsId,
    ts: Date.now(),
    online: true,
    cpuPercent: Math.max(0, Math.min(100, values.cpu ?? 0)),
    ramPercent: memTotalKb > 0 ? Math.round((ramUsedKb / memTotalKb) * 100) : 0,
    ramUsedMb: Math.round(ramUsedKb / 1024),
    ramTotalMb: Math.round(memTotalKb / 1024),
    diskPercent: diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0,
    diskUsedGb: Math.round((diskUsed / 1024 ** 3) * 10) / 10,
    diskTotalGb: Math.round((diskTotal / 1024 ** 3) * 10) / 10,
    uptimeSec: values.uptime ?? 0,
    load1: values.load ?? 0
  }
}

export async function getMetricsForVps(vpsId: string): Promise<VpsMetrics> {
  const row = getRow(vpsId)
  const offline = (error: string): VpsMetrics => ({
    vpsId,
    ts: Date.now(),
    online: false,
    cpuPercent: 0,
    ramPercent: 0,
    ramUsedMb: 0,
    ramTotalMb: 0,
    diskPercent: 0,
    diskUsedGb: 0,
    diskTotalGb: 0,
    uptimeSec: 0,
    load1: 0,
    error
  })
  if (row.status !== 'online') return offline(row.status === 'installing' ? 'Installation en cours' : 'VPS non connecté')
  try {
    const { session } = await ensureSession(vpsId)
    const res = await execRaw(session, METRICS_SCRIPT, { timeoutMs: 10000 })
    return parseMetrics(vpsId, res.stdout)
  } catch (err) {
    return offline(err instanceof Error ? err.message : String(err))
  }
}

export async function getAllMetrics(): Promise<VpsMetrics[]> {
  const vpsList = listVps()
  const online = vpsList.filter((v) => v.status === 'online')
  const results: VpsMetrics[] = []
  for (const v of vpsList) {
    if (v.status !== 'online') {
      results.push({
        vpsId: v.id,
        ts: Date.now(),
        online: false,
        cpuPercent: 0,
        ramPercent: 0,
        ramUsedMb: 0,
        ramTotalMb: 0,
        diskPercent: 0,
        diskUsedGb: 0,
        diskTotalGb: 0,
        uptimeSec: 0,
        load1: 0,
        error: v.status === 'installing' ? 'Installation en cours' : 'VPS non connecté'
      })
    }
  }
  // Limit parallelism to 4 connections
  const queue = online.slice()
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (;;) {
      const v = queue.shift()
      if (!v) return
      results.push(await getMetricsForVps(v.id))
    }
  })
  await Promise.all(workers)
  return results
}

export function vpsHasSession(id: string): boolean {
  return hasSession(id)
}

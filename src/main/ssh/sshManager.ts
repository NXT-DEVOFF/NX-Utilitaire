import { Client, ConnectConfig, SFTPWrapper } from 'ssh2'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

export interface SshCredentials {
  host: string
  port: number
  username: string
  password?: string
  privateKey?: string
  passphrase?: string
  sudoPassword?: string
  hostFingerprint?: string
}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

export interface ExecOptions {
  stdin?: string
  onData?: (chunk: string, stream: 'stdout' | 'stderr') => void
  timeoutMs?: number
}

export class HostKeyMismatchError extends Error {
  constructor(
    public expected: string,
    public actual: string
  ) {
    super(
      `Empreinte de clé d’hôte SSH modifiée ! Attendu : ${expected} — Reçu : ${actual}. Connexion refusée. Vérifiez le serveur avant de réinitialiser l’empreinte.`
    )
    this.name = 'HostKeyMismatchError'
  }
}

export class SshConnectionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SshConnectionError'
  }
}

export class SshDisconnectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SshDisconnectedError'
  }
}

export interface Session {
  vpsId: string
  client: Client
  isRoot: boolean | null
  sudoPassword: string
  sudoNoPass: boolean | null
  closed: boolean
}

const pool = new Map<string, Session>()

export function formatFingerprint(hex: string): string {
  const b64 = Buffer.from(hex, 'hex').toString('base64').replace(/=+$/, '')
  return `SHA256:${b64}`
}

export function mapConnectionError(err: unknown): string {
  const e = err as { message?: string; code?: string; level?: string }
  const msg = e?.message ?? String(err)
  const code = e?.code ?? ''
  if (code === 'ENOTFOUND' || /ENOTFOUND|getaddrinfo/i.test(msg)) return 'Hôte introuvable (DNS). Vérifiez l’adresse IP ou le nom de domaine.'
  if (code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(msg)) return 'Connexion refusée sur le port SSH. Vérifiez l’adresse et le port.'
  if (code === 'ETIMEDOUT' || /Timed out|ETIMEDOUT|Timeout/i.test(msg)) return 'Délai de connexion dépassé. Le serveur est peut-être hors ligne ou un pare-feu bloque le port.'
  if (/All configured authentication methods failed/i.test(msg)) return 'Authentification refusée. Vérifiez l’utilisateur, le mot de passe ou la clé SSH.'
  if (/Cannot parse privateKey|Encrypted private key detected|bad passphrase|Passphrase/i.test(msg)) return 'Clé privée invalide ou phrase secrète incorrecte.'
  if (/Unsupported key format|Malformed/i.test(msg)) return 'Format de clé privée non pris en charge. Utilisez une clé OpenSSH ou PEM.'
  if (/no matching/i.test(msg)) return 'Le serveur et le client n’ont pas d’algorithme d’authentification en commun.'
  return msg
}

export interface OpenedConnection {
  client: Client
  fingerprint: string
}

export async function openConnection(creds: SshCredentials, timeoutSec: number): Promise<OpenedConnection> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    let acceptedFp = ''
    let mismatch: { expected: string; actual: string } | null = null
    let settled = false

    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      try {
        client.end()
      } catch {
        // ignore
      }
      reject(error)
    }

    client.on('ready', () => {
      if (settled) return
      settled = true
      resolve({ client, fingerprint: acceptedFp })
    })
    client.on('error', (err: Error & { level?: string }) => {
      if (mismatch) {
        fail(new HostKeyMismatchError(mismatch.expected, mismatch.actual))
        return
      }
      fail(new SshConnectionError(mapConnectionError(err)))
    })
    client.on('close', () => {
      if (!settled) fail(new SshConnectionError('Connexion fermée par le serveur.'))
    })

    const cfg: ConnectConfig = {
      host: creds.host,
      port: creds.port,
      username: creds.username,
      readyTimeout: Math.max(5, timeoutSec) * 1000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 4,
      hostHash: 'sha256',
      hostVerifier: (key: string | Buffer) => {
        const hex = typeof key === 'string' ? key : key.toString('hex')
        const fp = formatFingerprint(hex)
        if (creds.hostFingerprint && creds.hostFingerprint !== fp) {
          mismatch = { expected: creds.hostFingerprint, actual: fp }
          return false
        }
        acceptedFp = fp
        return true
      }
    }
    if (creds.privateKey) {
      cfg.privateKey = creds.privateKey
      if (creds.passphrase) cfg.passphrase = creds.passphrase
    } else {
      cfg.password = creds.password ?? ''
    }
    try {
      client.connect(cfg)
    } catch (err) {
      fail(new SshConnectionError(mapConnectionError(err)))
    }
  })
}

export function makeSession(vpsId: string, client: Client, sudoPassword = ''): Session {
  const session: Session = { vpsId, client, isRoot: null, sudoPassword, sudoNoPass: null, closed: false }
  client.on('close', () => {
    session.closed = true
    if (pool.get(vpsId) === session) pool.delete(vpsId)
  })
  client.on('error', () => {
    // handled by exec callbacks
  })
  return session
}

export async function getSession(
  vpsId: string,
  creds: SshCredentials,
  timeoutSec: number,
  onNewFingerprint?: (fingerprint: string) => void
): Promise<Session> {
  const existing = pool.get(vpsId)
  if (existing && !existing.closed) return existing
  const { client, fingerprint } = await openConnection(creds, timeoutSec)
  if (!creds.hostFingerprint) onNewFingerprint?.(fingerprint)
  const session = makeSession(vpsId, client, creds.sudoPassword ?? '')
  pool.set(vpsId, session)
  return session
}

export function hasSession(vpsId: string): boolean {
  const s = pool.get(vpsId)
  return Boolean(s && !s.closed)
}

export function disconnectSession(vpsId: string): void {
  const session = pool.get(vpsId)
  if (session) {
    session.closed = true
    pool.delete(vpsId)
    try {
      session.client.end()
    } catch {
      // ignore
    }
    try {
      session.client.destroy()
    } catch {
      // ignore
    }
  }
}

export function closeAllSessions(): void {
  for (const id of Array.from(pool.keys())) disconnectSession(id)
}

export function execRaw(session: Session, command: string, opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    if (session.closed) {
      reject(new SshDisconnectedError('Connexion SSH interrompue.'))
      return
    }
    let finished = false
    let timer: NodeJS.Timeout | null = null
    const finish = (fn: () => void): void => {
      if (finished) return
      finished = true
      if (timer) clearTimeout(timer)
      fn()
    }
    try {
      session.client.exec(command, (err, stream) => {
        if (err) {
          finish(() => reject(new SshDisconnectedError(`Impossible de lancer la commande distante : ${err.message}`)))
          return
        }
        let stdout = ''
        let stderr = ''
        if (opts.timeoutMs) {
          timer = setTimeout(() => {
            finish(() => {
              try {
                stream.close()
              } catch {
                // ignore
              }
              reject(new SshDisconnectedError('Délai d’exécution dépassé sur le VPS.'))
            })
          }, opts.timeoutMs)
        }
        stream.on('data', (data: Buffer) => {
          const text = data.toString('utf8')
          stdout = (stdout + text).slice(-4_000_000)
          opts.onData?.(text, 'stdout')
        })
        stream.stderr.on('data', (data: Buffer) => {
          const text = data.toString('utf8')
          stderr = (stderr + text).slice(-2_000_000)
          opts.onData?.(text, 'stderr')
        })
        stream.on('error', (e: Error) => {
          finish(() => reject(new SshDisconnectedError(`Erreur du canal SSH : ${e.message}`)))
        })
        stream.on('close', (code: number | null) => {
          finish(() => resolve({ code: code ?? 0, stdout, stderr }))
        })
        if (opts.stdin !== undefined) stream.write(opts.stdin)
        stream.end()
      })
    } catch (e) {
      finish(() => reject(new SshDisconnectedError(`Connexion SSH perdue : ${(e as Error).message}`)))
    }
  })
}

function getSftp(session: Session): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    if (session.closed) {
      reject(new SshDisconnectedError('Connexion SSH interrompue.'))
      return
    }
    session.client.sftp((err, sftp) => {
      if (err) reject(new SshDisconnectedError(`Canal SFTP indisponible : ${err.message}`))
      else resolve(sftp)
    })
  })
}

export async function uploadBuffer(session: Session, remotePath: string, data: Buffer | string, mode = 0o600): Promise<void> {
  const sftp = await getSftp(session)
  await new Promise<void>((resolve, reject) => {
    sftp.writeFile(remotePath, data, { mode }, (err) => {
      sftp.end()
      if (err) reject(new SshDisconnectedError(`Transfert SFTP impossible : ${err.message}`))
      else resolve()
    })
  })
}

export async function downloadToFile(session: Session, remotePath: string, localPath: string): Promise<void> {
  const sftp = await getSftp(session)
  fs.mkdirSync(path.dirname(localPath), { recursive: true })
  await new Promise<void>((resolve, reject) => {
    sftp.fastGet(remotePath, localPath, (err) => {
      sftp.end()
      if (err) reject(new SshDisconnectedError(`Téléchargement SFTP impossible : ${err.message}`))
      else resolve()
    })
  })
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (d) => hash.update(d))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

import crypto from 'crypto'
import { ensureSession } from './vpsService'
import { Session, execRaw, uploadBuffer } from './sshManager'
import { shellSingleQuote } from '../../shared/validators'

export interface ElevationInfo {
  mode: 'root' | 'sudo-nopass' | 'sudo-pass'
  stdin?: string
}

export async function resolveElevation(session: Session): Promise<ElevationInfo> {
  if (session.isRoot === null) {
    const r = await execRaw(session, 'id -u', { timeoutMs: 15000 })
    session.isRoot = r.stdout.trim() === '0'
  }
  if (session.isRoot) return { mode: 'root' }
  if (session.sudoNoPass === null) {
    const r = await execRaw(session, 'sudo -n true', { timeoutMs: 15000 })
    session.sudoNoPass = r.code === 0
  }
  if (session.sudoNoPass) return { mode: 'sudo-nopass' }
  if (!session.sudoPassword) {
    throw new Error('Droits administrateur requis : renseignez le mot de passe sudo dans la fiche du VPS, ou utilisez un compte root.')
  }
  return { mode: 'sudo-pass', stdin: `${session.sudoPassword}\n` }
}

export interface ScriptRunResult {
  code: number
  stdout: string
  stderr: string
}

/** Uploads a script to /tmp, runs it with root privileges (sudo if needed) and removes it. */
export async function runVpsScript(
  vpsId: string,
  script: string,
  opts: { env?: Record<string, string>; timeoutMs?: number; onData?: (chunk: string, stream: 'stdout' | 'stderr') => void } = {}
): Promise<ScriptRunResult> {
  const { session } = await ensureSession(vpsId)
  const elev = await resolveElevation(session)
  const tag = crypto.randomBytes(6).toString('hex')
  const scriptPath = `/tmp/nx-${tag}.sh`
  const envPath = `/tmp/nx-${tag}.env`
  let header = `#!/usr/bin/env bash\nset -euo pipefail\nset +x\nexport DEBIAN_FRONTEND=noninteractive\ntrap 'rm -f -- ${scriptPath} ${envPath}' EXIT\n`
  if (opts.env) {
    const envContent = `${Object.entries(opts.env)
      .map(([k, v]) => `export ${k}=${shellSingleQuote(v)}`)
      .join('\n')}\n`
    await uploadBuffer(session, envPath, Buffer.from(envContent, 'utf8'), 0o600)
    header += `source ${shellSingleQuote(envPath)}\n`
  }
  await uploadBuffer(session, scriptPath, Buffer.from(`${header}${script.replace(/\r\n/g, '\n')}\n`, 'utf8'), 0o600)
  const q = shellSingleQuote(scriptPath)
  const command = elev.mode === 'root' ? `bash ${q}` : elev.mode === 'sudo-nopass' ? `sudo -n bash ${q}` : `sudo -S -p '' bash ${q}`
  const res = await execRaw(session, command, { stdin: elev.stdin, timeoutMs: opts.timeoutMs, onData: opts.onData })
  return res
}

/** Runs a single command on the VPS, with sudo when requested. */
export async function execVps(
  vpsId: string,
  command: string,
  opts: { sudo?: boolean; timeoutMs?: number } = {}
): Promise<ScriptRunResult> {
  const { session } = await ensureSession(vpsId)
  const timeoutMs = opts.timeoutMs ?? 60000
  if (!opts.sudo) {
    const r = await execRaw(session, command, { timeoutMs })
    return { code: r.code, stdout: r.stdout, stderr: r.stderr }
  }
  const elev = await resolveElevation(session)
  if (elev.mode === 'root') {
    const r = await execRaw(session, command, { timeoutMs })
    return { code: r.code, stdout: r.stdout, stderr: r.stderr }
  }
  const prefix = elev.mode === 'sudo-nopass' ? 'sudo -n' : "sudo -S -p ''"
  const r = await execRaw(session, `${prefix} bash -c ${shellSingleQuote(command)}`, { timeoutMs, stdin: elev.stdin })
  return { code: r.code, stdout: r.stdout, stderr: r.stderr }
}

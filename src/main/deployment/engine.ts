import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { dialog } from 'electron'
import { all, get, run, flush, lastInsertId } from '../database/db'
import { decryptSecret, encryptSecret } from '../security/secretStore'
import { Redactor, collectSecrets } from '../security/redact'
import { addActivity, audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { getSettings } from '../services/settings'
import { getInstaller, hasInstaller } from './registry'
import { ensureSession, getVps, getVpsCredentials, refreshVps, setVpsStatus } from '../ssh/vpsService'
import {
  SshDisconnectedError,
  Session,
  disconnectSession,
  execRaw,
  uploadBuffer
} from '../ssh/sshManager'
import { SOFTWARE_BY_ID } from '@shared/catalog'
import type {
  Installation,
  InstallationStatus,
  InstallerMeta,
  InstallerResultSummary,
  LogEntry,
  LogLevel,
  PreflightResult,
  Vps
} from '@shared/types'
import type { InstallerContext, InstallerModule, PlanStep } from '@shared/interfaces/installer'
import { envKey, secretFieldKeys, shellSingleQuote, validateParams } from '@shared/validators'

export interface InstallationRow {
  id: string
  vps_id: string
  vps_name: string
  software_id: string
  software_name: string
  installer_id: string
  version: string
  status: InstallationStatus
  current_step: number
  total_steps: number
  step_title: string
  public_params_json: string
  params_enc: string
  meta_json: string
  result_json: string
  error: string
  simulation: number
  created_at: string
  started_at: string | null
  finished_at: string | null
}

class CancelledError extends Error {
  constructor() {
    super('Installation annulée par l’utilisateur.')
    this.name = 'CancelledError'
  }
}

class StepFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StepFailedError'
  }
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function getInstallationRow(id: string): InstallationRow {
  const row = get<InstallationRow>('SELECT * FROM installations WHERE id = ?', [id])
  if (!row) throw new Error('Installation introuvable.')
  return row
}

function rowToInstallation(row: InstallationRow): Installation {
  return {
    id: row.id,
    vpsId: row.vps_id,
    vpsName: row.vps_name,
    softwareId: row.software_id,
    softwareName: row.software_name,
    installerId: row.installer_id,
    version: row.version,
    status: row.status,
    currentStep: row.current_step,
    totalSteps: row.total_steps,
    stepTitle: row.step_title,
    params: parseJson<Record<string, string>>(row.public_params_json, {}),
    meta: parseJson<InstallerMeta>(row.meta_json, {}),
    result: parseJson<InstallerResultSummary>(row.result_json, {}),
    error: row.error,
    simulation: Boolean(row.simulation),
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at
  }
}

export function listInstallations(): Installation[] {
  return all<InstallationRow>('SELECT * FROM installations ORDER BY created_at DESC').map(rowToInstallation)
}

export function getInstallation(id: string): Installation {
  return rowToInstallation(getInstallationRow(id))
}

function emitInstallation(id: string): void {
  try {
    emitEvent({ type: 'deployment', installation: getInstallation(id) })
  } catch {
    // row may have been deleted
  }
}

export function addLog(installationId: string, level: LogLevel, message: string, stepId = '', stepTitle = ''): LogEntry {
  const ts = new Date().toISOString()
  const text = message.length > 4000 ? `${message.slice(0, 4000)}…` : message
  run('INSERT INTO installation_logs (installation_id, ts, level, step_id, step_title, message) VALUES (?, ?, ?, ?, ?, ?)', [
    installationId,
    ts,
    level,
    stepId,
    stepTitle,
    text
  ])
  const entry: LogEntry = { id: lastInsertId(), installationId, ts, level, stepId, stepTitle, message: text }
  emitEvent({ type: 'log', installationId, log: entry })
  return entry
}

export function getInstallationLogs(id: string): LogEntry[] {
  return all<{ id: number; installation_id: string; ts: string; level: LogLevel; step_id: string; step_title: string; message: string }>(
    'SELECT id, installation_id, ts, level, step_id, step_title, message FROM installation_logs WHERE installation_id = ? ORDER BY id ASC',
    [id]
  ).map((r) => ({ id: r.id, installationId: r.installation_id, ts: r.ts, level: r.level, stepId: r.step_id, stepTitle: r.step_title, message: r.message }))
}

export function normalizeParams(installer: InstallerModule, raw: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const field of installer.fields) {
    let value = raw?.[field.key]
    if (field.key === 'access_mode' && (value === undefined || value === null || String(value).trim() === '')) {
      // Saved/legacy parameters without access_mode keep the legacy behaviour: domain when a domain is given.
      const legacyDomain = raw?.domain === undefined || raw?.domain === null ? '' : String(raw.domain).trim()
      value = legacyDomain ? 'domain' : 'ip'
    }
    if (value === undefined || value === null) value = field.default ?? (field.type === 'checkbox' ? 'false' : '')
    let str = String(value)
    if (field.type === 'checkbox') str = str === 'true' || str === '1' || str === 'on' ? 'true' : 'false'
    else str = str.trim()
    out[field.key] = str
  }
  return out
}

function publicParams(installer: InstallerModule, params: Record<string, string>): Record<string, string> {
  const secrets = new Set(secretFieldKeys(installer.fields))
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    if (!secrets.has(k)) out[k] = v
  }
  return out
}

function noopExec(): Promise<never> {
  return Promise.reject(new Error('Exécution distante indisponible à cette étape.'))
}

function buildInstallerCtx(vps: Vps, params: Record<string, string>, version: string, exec: InstallerContext['exec']): InstallerContext {
  return {
    vps: { id: vps.id, name: vps.name, host: vps.host, port: vps.port, username: vps.username, domain: params.domain || vps.domain || '' },
    params,
    version,
    isSimulation: false,
    exec
  }
}

// ---------- Elevation helpers ----------

interface Elevation {
  mode: 'root' | 'sudo-nopass' | 'sudo-pass'
  stdin?: string
}

async function resolveElevation(session: Session, sudoPassword: string): Promise<Elevation> {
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
    throw new StepFailedError('Droits administrateur requis : renseignez le mot de passe sudo dans la fiche du VPS, ou utilisez un compte root.')
  }
  return { mode: 'sudo-pass', stdin: `${sudoPassword}\n` }
}

function makeCtxExec(session: Session): InstallerContext['exec'] {
  return async (command, opts) => {
    const timeoutMs = opts?.timeoutMs ?? 90000
    if (!opts?.sudo) {
      const r = await execRaw(session, command, { timeoutMs })
      return { stdout: r.stdout, stderr: r.stderr, code: r.code }
    }
    const elev = await resolveElevation(session, session.sudoPassword)
    if (elev.mode === 'root') {
      const r = await execRaw(session, command, { timeoutMs })
      return { stdout: r.stdout, stderr: r.stderr, code: r.code }
    }
    const prefix = elev.mode === 'sudo-nopass' ? 'sudo -n' : "sudo -S -p ''"
    const r = await execRaw(session, `${prefix} bash -c ${shellSingleQuote(command)}`, { timeoutMs, stdin: elev.stdin })
    return { stdout: r.stdout, stderr: r.stderr, code: r.code }
  }
}

async function runRemoteScript(
  session: Session,
  remotePath: string,
  logLine: (text: string, stream: 'stdout' | 'stderr') => void,
  shouldAbort: () => boolean
): Promise<{ code: number; stdout: string; stderr: string }> {
  const elev = await resolveElevation(session, session.sudoPassword)
  const quoted = shellSingleQuote(remotePath)
  let command: string
  if (elev.mode === 'root') command = `bash ${quoted}`
  else if (elev.mode === 'sudo-nopass') command = `sudo -n bash ${quoted}`
  else command = `sudo -S -p '' bash ${quoted}`
  const result = await execRaw(session, command, {
    stdin: elev.stdin,
    onData: (chunk, stream) => {
      if (shouldAbort()) {
        disconnectSession(session.vpsId)
        return
      }
      logLine(chunk, stream)
    }
  })
  return { code: result.code, stdout: result.stdout, stderr: result.stderr }
}

function makeLineSplitter(onLine: (line: string) => void): { push: (chunk: string) => void; flush: () => void } {
  let buffer = ''
  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, '\n')
      let idx = buffer.search(/[\n\r]/)
      while (idx >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '')
        buffer = buffer.slice(idx + 1)
        if (line.trim()) onLine(line)
        idx = buffer.search(/[\n\r]/)
      }
      if (buffer.length > 8000) {
        onLine(buffer)
        buffer = ''
      }
    },
    flush() {
      if (buffer.trim()) onLine(buffer)
      buffer = ''
    }
  }
}

function sanitizeStepId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'step'
}

function buildStepFiles(args: {
  runShort: string
  stepId: string
  suffix: string
  script: string
  params: Record<string, string>
  version: string
  extraEnv?: Record<string, string>
}): { scriptPath: string; envPath: string; scriptContent: string; envContent: string } {
  const safe = `${sanitizeStepId(args.stepId)}${args.suffix}`
  const envPath = `/tmp/nx-${args.runShort}-${safe}.env`
  const scriptPath = `/tmp/nx-${args.runShort}-${safe}.sh`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(args.params)) env[envKey(k)] = v
  env.NX_VERSION = args.version
  for (const [k, v] of Object.entries(args.extraEnv ?? {})) env[k] = v
  const envContent = `${Object.entries(env)
    .map(([k, v]) => `export ${k}=${shellSingleQuote(v)}`)
    .join('\n')}\n`
  const header = `#!/usr/bin/env bash
set -euo pipefail
set +x
export DEBIAN_FRONTEND=noninteractive
NX_ENV_FILE=${shellSingleQuote(envPath)}
trap 'rm -f -- "$NX_ENV_FILE" "$0"' EXIT
source "$NX_ENV_FILE"
`
  const scriptContent = `${header}${args.script.replace(/\r\n/g, '\n')}\n`
  return { scriptPath, envPath, scriptContent, envContent }
}

// ---------- Installation lifecycle ----------

export async function startDeployments(args: {
  softwareId: string
  vpsIds: string[]
  version: string
  params: Record<string, string>
  simulate?: boolean
}): Promise<Installation[]> {
  const software = SOFTWARE_BY_ID[args.softwareId]
  if (!software) throw new Error('Logiciel inconnu.')
  if (software.status !== 'available' || !software.installerId || !hasInstaller(software.installerId)) {
    throw new Error(`« ${software.name} » n’est pas encore disponible à l’installation (À venir).`)
  }
  const installer = getInstaller(software.installerId)
  const settings = getSettings()
  const simulate = args.simulate ?? settings.simulationMode
  const params = normalizeParams(installer, args.params)
  const errors = validateParams(installer.fields, params)
  if (errors.length) throw new Error(errors.join(' '))
  if (!args.vpsIds || args.vpsIds.length === 0) throw new Error('Sélectionnez au moins un VPS cible.')
  const uniqueVpsIds = Array.from(new Set(args.vpsIds))

  let versions
  try {
    versions = await installer.getAvailableVersions()
  } catch (err) {
    throw new Error(`Impossible de vérifier la version officielle : ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!versions.some((v) => v.value === args.version)) throw new Error('La version sélectionnée n’est pas une version officielle disponible.')

  const now = new Date().toISOString()
  const created: string[] = []
  for (const vpsId of uniqueVpsIds) {
    const vps = getVps(vpsId)
    // Build the plan now to validate custom rules before queueing anything.
    const ctx = buildInstallerCtx(vps, params, args.version, noopExec)
    let plan
    try {
      plan = await installer.generatePlan(ctx)
    } catch (err) {
      throw new Error(`Configuration invalide pour « ${vps.name} » : ${err instanceof Error ? err.message : String(err)}`)
    }
    if (!plan.steps.length) throw new Error('Le module n’a généré aucune étape d’installation.')
    const result = { ...(plan.meta.result ?? {}), version: args.version }
    const meta: InstallerMeta = { ...plan.meta, result }
    const id = crypto.randomUUID()
    run(
      `INSERT INTO installations (id, vps_id, vps_name, software_id, software_name, installer_id, version, status, current_step, total_steps, step_title,
        public_params_json, params_enc, meta_json, result_json, error, simulation, created_at, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, '', ?, ?, ?, ?, '', ?, ?, NULL, NULL)`,
      [
        id,
        vps.id,
        vps.name,
        software.id,
        software.name,
        installer.id,
        args.version,
        plan.steps.length,
        JSON.stringify(publicParams(installer, params)),
        encryptSecret(JSON.stringify(params)) ?? '',
        JSON.stringify(meta),
        JSON.stringify(result),
        simulate ? 1 : 0,
        now
      ]
    )
    created.push(id)
  }
  audit(
    'deployment.create',
    `Installation ${software.name} ${args.version} ${simulate ? '(simulation) ' : ''}sur ${uniqueVpsIds.length} VPS`
  )
  flush()
  for (const id of created) {
    emitInstallation(id)
    queue.push(id)
  }
  void pump()
  return created.filter((id) => Boolean(get<{ id: string }>('SELECT id FROM installations WHERE id = ?', [id]))).map(getInstallation)
}

const queue: string[] = []
const active = new Set<string>()
const cancelFlags = new Set<string>()
let pumping = false

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (;;) {
      const limit = Math.max(1, getSettings().maxConcurrentSsh)
      if (active.size < limit) {
        let nextId: string | null = null
        while (queue.length) {
          const candidate = queue.shift() as string
          const row = get<InstallationRow>('SELECT * FROM installations WHERE id = ?', [candidate])
          if (row && row.status === 'queued') {
            nextId = candidate
            break
          }
        }
        if (nextId) {
          const runId = nextId
          active.add(runId)
          void runInstallation(runId)
            .catch(() => undefined)
            .finally(() => {
              active.delete(runId)
            })
          continue
        }
      }
      if (active.size === 0) break
      await new Promise((r) => setTimeout(r, 350))
    }
  } finally {
    pumping = false
  }
  // Safety: if something was queued while shutting down the loop.
  if (queue.length && !pumping) void pump()
}

/** Marks installations left queued/running by a previous app session as interrupted so they can be resumed or deleted. */
export function recoverInterruptedInstallations(): number {
  const rows = all<{ id: string; vps_id: string; simulation: number }>("SELECT id, vps_id, simulation FROM installations WHERE status IN ('queued','running')")
  if (rows.length === 0) return 0
  const now = new Date().toISOString()
  for (const r of rows) {
    run("UPDATE installations SET status = 'interrupted', error = ?, finished_at = ? WHERE id = ?", [
      'Application fermée pendant l’installation.',
      now,
      r.id
    ])
    addLog(r.id, 'warn', 'Installation interrompue par la fermeture de l’application. Vous pouvez la reprendre ou la supprimer.', '', '')
    if (!r.simulation) {
      run("UPDATE vps SET status = 'unknown', last_error = '' WHERE id = ? AND status = 'installing'", [r.vps_id])
    }
  }
  flush()
  return rows.length
}

export async function resumeInstallation(id: string): Promise<void> {
  const row = getInstallationRow(id)
  if (row.status !== 'failed' && row.status !== 'interrupted') {
    throw new Error('Seule une installation échouée ou interrompue peut être reprise.')
  }
  cancelFlags.delete(id)
  run("UPDATE installations SET status = 'queued', error = '', finished_at = NULL WHERE id = ?", [id])
  addLog(id, 'info', 'Reprise de l’installation demandée. Les étapes déjà terminées sont conservées.')
  emitInstallation(id)
  queue.push(id)
  audit('deployment.resume', `Reprise de l’installation ${id}`)
  void pump()
}

export async function cancelInstallation(id: string): Promise<void> {
  const row = getInstallationRow(id)
  if (row.status === 'queued') {
    run("UPDATE installations SET status = 'cancelled', finished_at = ?, error = 'Annulée avant le démarrage.' WHERE id = ?", [new Date().toISOString(), id])
    addLog(id, 'warn', 'Installation annulée avant son démarrage.')
    emitInstallation(id)
    return
  }
  if (row.status !== 'running') return
  cancelFlags.add(id)
  addLog(id, 'warn', 'Annulation demandée : arrêt de l’étape en cours…')
  // Closing the SSH session interrupts the running remote command promptly.
  const otherRunning = all<{ vps_id: string }>("SELECT vps_id FROM installations WHERE status = 'running' AND id != ?", [id])
  const vpsStillNeeded = otherRunning.some((r) => r.vps_id === row.vps_id)
  if (!vpsStillNeeded) disconnectSession(row.vps_id)
}

export async function deleteInstallation(id: string): Promise<void> {
  const row = getInstallationRow(id)
  if (row.status === 'running' || row.status === 'queued') throw new Error('Impossible de supprimer une installation en cours.')
  run('DELETE FROM installation_logs WHERE installation_id = ?', [id])
  run('DELETE FROM installations WHERE id = ?', [id])
  emitEvent({ type: 'activity' })
}

export async function saveInstallationLogs(id: string): Promise<string | null> {
  const installation = getInstallation(id)
  const logs = getInstallationLogs(id)
  const text = logs
    .map((l) => `[${l.ts}] [${l.level.toUpperCase()}]${l.stepTitle ? ` [${l.stepTitle}]` : ''} ${l.message}`)
    .join('\n')
  const settings = getSettings()
  const res = await dialog.showSaveDialog({
    title: 'Enregistrer les journaux d’installation',
    defaultPath: path.join(settings.logsDir, `installation-${installation.softwareId}-${installation.vpsName.replace(/[^A-Za-z0-9_-]/g, '_')}-${id.slice(0, 8)}.log`),
    filters: [{ name: 'Journal', extensions: ['log', 'txt'] }]
  })
  if (res.canceled || !res.filePath) return null
  fs.mkdirSync(path.dirname(res.filePath), { recursive: true })
  fs.writeFileSync(res.filePath, `${text}\n`, 'utf8')
  audit('deployment.saveLogs', `Journaux de l’installation ${id} enregistrés dans ${res.filePath}`)
  return res.filePath
}

interface RunState {
  row: InstallationRow
  installation: Installation
  installer: InstallerModule
  params: Record<string, string>
  vps: Vps
  redactor: Redactor
  simulation: boolean
  runShort: string
}

function makeRunState(row: InstallationRow): RunState {
  const installer = getInstaller(row.installer_id)
  let params: Record<string, string> = {}
  try {
    params = JSON.parse(decryptSecret(row.params_enc) || '{}') as Record<string, string>
  } catch (err) {
    throw new Error(`Impossible de déchiffrer les paramètres de l’installation : ${err instanceof Error ? err.message : String(err)}`)
  }
  params = normalizeParams(installer, params)
  const redactor = new Redactor(collectSecrets(params, secretFieldKeys(installer.fields)))
  try {
    const creds = getVpsCredentials(row.vps_id)
    redactor.addAll([creds.password, creds.privateKey, creds.passphrase, creds.sudoPassword])
  } catch {
    // VPS credentials may be unavailable if the VPS was removed
  }
  return {
    row,
    installation: rowToInstallation(row),
    installer,
    params,
    vps: getVps(row.vps_id),
    redactor,
    simulation: Boolean(row.simulation),
    runShort: row.id.replace(/-/g, '').slice(0, 10)
  }
}

async function executeStepScript(args: {
  state: RunState
  session: Session | null
  step: PlanStep
  script: string
  suffix: string
  label: string
  stepId: string
}): Promise<void> {
  const { state, session, step } = args
  const { row, redactor } = state
  if (!session) return
  const files = buildStepFiles({
    runShort: state.runShort,
    stepId: step.id,
    suffix: args.suffix,
    script: args.script,
    params: state.params,
    version: row.version,
    extraEnv: step.env
  })
  await uploadBuffer(session, files.envPath, Buffer.from(files.envContent, 'utf8'), 0o600)
  await uploadBuffer(session, files.scriptPath, Buffer.from(files.scriptContent, 'utf8'), 0o600)
  addLog(row.id, 'cmd', `bash ${files.scriptPath}`, args.stepId, args.label)
  let lastLines: string[] = []
  const splitter = makeLineSplitter((line) => {
    const clean = redactor.redact(line)
    lastLines.push(clean)
    if (lastLines.length > 12) lastLines = lastLines.slice(-12)
    addLog(row.id, 'out', clean, args.stepId, args.label)
  })
  const result = await runRemoteScript(
    session,
    files.scriptPath,
    (chunk) => splitter.push(chunk),
    () => cancelFlags.has(row.id)
  )
  splitter.flush()
  if (cancelFlags.has(row.id)) throw new CancelledError()
  if (result.code !== 0) {
    const tail = lastLines.slice(-6).join(' | ')
    throw new StepFailedError(`${args.label} a échoué (code ${result.code}).${tail ? ` Dernière sortie : ${tail}` : ''}`)
  }
}

async function runInstallation(id: string): Promise<void> {
  const row = getInstallationRow(id)
  if (row.status !== 'queued') return
  let state: RunState
  try {
    state = makeRunState(row)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    run("UPDATE installations SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", [message, new Date().toISOString(), id])
    addLog(id, 'error', message)
    emitInstallation(id)
    flush()
    return
  }
  const { redactor, simulation, vps, installer, params } = state
  const startAt = row.started_at ?? new Date().toISOString()
  run("UPDATE installations SET status = 'running', started_at = ?, finished_at = NULL, error = '' WHERE id = ?", [startAt, id])
  emitInstallation(id)
  addLog(id, 'info', `Démarrage de l’installation de ${row.software_name} ${row.version} sur « ${vps.name} »${simulation ? ' — MODE SIMULATION (aucune commande exécutée)' : ''}.`)

  let session: Session | null = null
  let currentStepIndex = row.current_step
  let currentStepTitle = ''
  let plan: { steps: PlanStep[]; meta: InstallerMeta }
  let planMeta: InstallerMeta | null = null

  const finish = (status: InstallationStatus, error: string, resultExtra?: InstallerResultSummary): void => {
    const now = new Date().toISOString()
    const currentRow = getInstallationRow(id)
    const result = resultExtra ? { ...currentRow.result_json ? parseJson<InstallerResultSummary>(currentRow.result_json, {}) : {}, ...resultExtra } : parseJson<InstallerResultSummary>(currentRow.result_json, {})
    run('UPDATE installations SET status = ?, error = ?, finished_at = ?, result_json = ?, step_title = ? WHERE id = ?', [
      status,
      redactor.redact(error).slice(0, 1200),
      now,
      JSON.stringify(result),
      currentStepTitle,
      id
    ])
    cancelFlags.delete(id)
    flush()
  }

  const restoreVpsAfterRun = async (): Promise<void> => {
    if (simulation) return
    try {
      await refreshVps(vps.id)
    } catch {
      // refreshVps already stored the unreachable status and message
    }
  }

  // Échec réel d’une installation : retire le service partiel (pile Docker Compose ou service natif
  // pris en charge) avec les étapes de désinstallation du module, pour ne rien laisser derrière un échec.
  const rollbackFailedInstall = async (): Promise<void> => {
    const activeSession = session
    if (simulation || !activeSession || !planMeta?.uninstallable || !installer.uninstall) return
    const kindLabel = planMeta.composeDir ? 'pile Docker' : 'service'
    addLog(id, 'info', `Nettoyage automatique du ${kindLabel} après échec…`, 'rollback', 'Nettoyage automatique')
    try {
      const ctx = buildInstallerCtx(vps, params, row.version, noopExec)
      const steps = await installer.uninstall(ctx)
      for (const step of steps) {
        addLog(id, 'info', `━━ ${step.title}`, step.id, step.title)
        await executeStepScript({ state, session: activeSession, step, script: step.script, suffix: '-rollback', label: step.title, stepId: step.id })
        if (step.verify) {
          await executeStepScript({ state, session: activeSession, step, script: step.verify, suffix: '-rollback-v', label: `Vérification — ${step.title}`, stepId: step.id })
        }
        addLog(id, 'success', `${step.title} : terminé`, step.id, step.title)
      }
      addLog(id, 'warn', `${planMeta.composeDir ? 'Pile Docker' : 'Service'} échoué supprimé automatiquement. Corrigez la cause puis relancez l’installation.`, '', '')
    } catch (e) {
      const m = redactor.redact(e instanceof Error ? e.message : String(e))
      addLog(id, 'warn', `Nettoyage automatique incomplet : ${m}`, '', '')
    }
  }

  try {
    const ctxPlan = buildInstallerCtx(vps, params, row.version, noopExec)
    plan = await installer.generatePlan(ctxPlan)
    planMeta = plan.meta

    if (!simulation) {
      const ensured = await ensureSession(vps.id)
      session = ensured.session
      session.sudoPassword = session.sudoPassword || ''
      setVpsStatus(vps.id, 'installing', '')
    } else {
      // Simulation: mark as simulated without touching the VPS (no SSH).
      for (let i = 0; i < plan.steps.length; i++) {
        const step = plan.steps[i]
        currentStepIndex = i
        currentStepTitle = step.title
        addLog(id, 'info', `[SIMULATION] Étape ${i + 1}/${plan.steps.length} — ${step.title}`, step.id, step.title)
        if (step.description) addLog(id, 'info', `[SIMULATION] ${step.description}`, step.id, step.title)
        addLog(id, 'cmd', `[SIMULATION] bash /tmp/nx-${state.runShort}-${sanitizeStepId(step.id)}.sh (aucune exécution réelle)`, step.id, step.title)
        run('UPDATE installations SET current_step = ?, step_title = ? WHERE id = ?', [i + 1, step.title, id])
        emitInstallation(id)
        await new Promise((r) => setTimeout(r, 140))
      }
      const summary = { ...(plan.meta.result ?? {}), ...installer.getResultSummary(buildInstallerCtx(vps, params, row.version, noopExec), undefined) }
      run('UPDATE installations SET meta_json = ?, total_steps = ? WHERE id = ?', [JSON.stringify(plan.meta), plan.steps.length, id])
      addLog(id, 'success', 'Simulation terminée : aucune modification n’a été appliquée sur le VPS.', '', '')
      finish('simulated', '', { ...summary, notes: ['Simulation uniquement : aucune commande n’a été exécutée sur le VPS.', ...(summary.notes ?? [])] })
      emitInstallation(id)
      return
    }

    // Real execution: use stored step index so a resumed run continues where it stopped.
    currentStepIndex = row.current_step
    addLog(id, 'info', `Connexion SSH établie avec ${vps.host}.`)
    for (let i = currentStepIndex; i < plan.steps.length; i++) {
      if (cancelFlags.has(id)) throw new CancelledError()
      const step = plan.steps[i]
      currentStepIndex = i
      currentStepTitle = step.title
      run('UPDATE installations SET current_step = ?, step_title = ?, total_steps = ? WHERE id = ?', [i, step.title, plan.steps.length, id])
      emitInstallation(id)
      addLog(id, 'info', `━━ Étape ${i + 1}/${plan.steps.length} — ${step.title}`, step.id, step.title)
      await executeStepScript({ state, session, step, script: step.script, suffix: '', label: step.title, stepId: step.id })
      if (step.verify) {
        addLog(id, 'info', `Vérification de l’étape : ${step.title}`, step.id, step.title)
        await executeStepScript({ state, session, step, script: step.verify, suffix: '-verify', label: `Vérification — ${step.title}`, stepId: step.id })
      }
      run('UPDATE installations SET current_step = ? WHERE id = ?', [i + 1, id])
      currentStepIndex = i + 1
      addLog(id, 'success', `Étape ${i + 1}/${plan.steps.length} terminée : ${step.title}`, step.id, step.title)
      emitInstallation(id)
    }

    if (cancelFlags.has(id)) throw new CancelledError()

    // Final verification (independent of the step scripts).
    currentStepTitle = 'Vérification finale'
    addLog(id, 'info', 'Vérification finale de l’installation…', 'final', 'Vérification finale')
    // Final checks run with administrator rights (sudo/root): some read root-only
    // files or use local socket authentication (MySQL/MariaDB).
    const rawExec = makeCtxExec(session)
    const verifyExec: InstallerContext['exec'] = (command, opts) => rawExec(command, { ...opts, sudo: true })
    const ctxVerify = buildInstallerCtx(vps, params, row.version, verifyExec)
    const verify = await installer.verifyInstallation(ctxVerify)
    for (const c of verify.checks) {
      addLog(id, c.status === 'ok' ? 'success' : c.status === 'warn' ? 'warn' : 'error', `${c.status === 'ok' ? '✓' : c.status === 'warn' ? '!' : '✗'} ${c.label}${c.detail ? ` — ${c.detail}` : ''}`, 'final', 'Vérification finale')
    }
    if (!verify.ok) {
      throw new StepFailedError('Vérification finale échouée : le service ne répond pas comme attendu.')
    }
    const summary = { ...(plan.meta.result ?? {}), ...installer.getResultSummary(ctxVerify, verify) }
    if (!summary.version && verify.version) summary.version = verify.version
    run('UPDATE installations SET meta_json = ?, total_steps = ? WHERE id = ?', [JSON.stringify(plan.meta), plan.steps.length, id])
    addLog(id, 'success', `Installation terminée avec succès : ${row.software_name} ${summary.version ?? row.version}.`, '', '')
    finish('success', '', summary)
    addActivity('installation', 'success', `Installation de ${row.software_name} sur « ${vps.name} » réussie`, vps.id, vps.name)
    audit('deployment.success', `${row.software_name} ${row.version} installé sur ${vps.name}`)
    emitEvent({ type: 'activity' })
    emitInstallation(id)
    await restoreVpsAfterRun()
  } catch (err) {
    const cancelled = err instanceof CancelledError || cancelFlags.has(id)
    const interrupted = err instanceof SshDisconnectedError && !cancelled
    const rawMessage = err instanceof Error ? err.message : String(err)
    const message = redactor.redact(rawMessage)
    if (cancelled) {
      addLog(id, 'warn', 'Installation annulée. Les étapes déjà terminées restent enregistrées.', '', '')
      finish('cancelled', 'Annulée par l’utilisateur.')
      emitInstallation(id)
    } else if (interrupted) {
      addLog(id, 'error', `Connexion SSH interrompue : ${message}`, '', '')
      addLog(id, 'warn', 'Installation interrompue. Vous pouvez la reprendre : elle redémarrera à l’étape en échec.', '', '')
      finish('interrupted', `Connexion interrompue : ${message}`)
      addActivity('installation', 'warn', `Installation de ${row.software_name} interrompue sur « ${vps.name} »`, vps.id, vps.name)
      emitEvent({ type: 'activity' })
      emitInstallation(id)
    } else {
      addLog(id, 'error', `Échec de l’installation : ${message}`, '', '')
      await rollbackFailedInstall()
      finish('failed', message)
      addActivity('installation', 'error', `Échec de l’installation de ${row.software_name} sur « ${vps.name} »`, vps.id, vps.name)
      audit('deployment.failed', `${row.software_name} sur ${vps.name} : ${message.slice(0, 200)}`)
      emitEvent({ type: 'activity' })
      emitInstallation(id)
    }
    await restoreVpsAfterRun()
  } finally {
    flush()
  }
}

// ---------- Preflight ----------

export async function runPreflight(args: { softwareId: string; vpsId: string; version?: string; params: Record<string, string> }): Promise<PreflightResult> {
  const software = SOFTWARE_BY_ID[args.softwareId]
  if (!software || software.status !== 'available' || !software.installerId) throw new Error('Ce logiciel n’est pas encore disponible.')
  const installer = getInstaller(software.installerId)
  const params = normalizeParams(installer, args.params)
  const vps = getVps(args.vpsId)
  const { session } = await ensureSession(vps.id)
  const ctx = buildInstallerCtx(vps, params, args.version || 'latest', makeCtxExec(session))
  return installer.validateRequirements(ctx)
}

// ---------- Ad-hoc steps for service actions (uninstall, update, etc.) ----------

export async function runAdhocSteps(installationId: string, steps: PlanStep[], actionLabel: string): Promise<void> {
  const row = getInstallationRow(installationId)
  if (row.simulation) throw new Error('Installation simulée : aucune action réelle n’est possible.')
  if (row.status === 'running' || row.status === 'queued') throw new Error('Une installation est en cours sur cet enregistrement.')
  const state = makeRunState(row)
  const { redactor, vps, params } = state
  const { session } = await ensureSession(vps.id)
  addLog(installationId, 'info', `Action « ${actionLabel} » sur « ${vps.name} »…`, 'action', actionLabel)
  try {
    for (const step of steps) {
      addLog(installationId, 'info', `━━ ${step.title}`, step.id, step.title)
      await executeStepScript({ state, session, step, script: step.script, suffix: `-${sanitizeStepId(actionLabel)}`, label: step.title, stepId: step.id })
      if (step.verify) {
        await executeStepScript({ state, session, step, script: step.verify, suffix: `-${sanitizeStepId(actionLabel)}-v`, label: `Vérification — ${step.title}`, stepId: step.id })
      }
      addLog(installationId, 'success', `${step.title} : terminé`, step.id, step.title)
    }
    addLog(installationId, 'success', `Action « ${actionLabel} » terminée.`, 'action', actionLabel)
    flush()
  } catch (err) {
    const message = redactor.redact(err instanceof Error ? err.message : String(err))
    addLog(installationId, 'error', `Action « ${actionLabel} » échouée : ${message}`, 'action', actionLabel)
    flush()
    throw new Error(message)
  }
}

export { cancelFlags }

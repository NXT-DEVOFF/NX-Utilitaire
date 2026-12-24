// Shared harness for the real-VPS live tests (tests/live-*.test.ts).
// Skipped unless NX_LIVE_HOST and NX_LIVE_PASS are set. Each test file must mock 'electron' before importing it.
// SSH, database files and settings are real; only Electron APIs are mocked by the test file.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe } from 'vitest'
import { initDatabase, closeDatabase } from '../../src/main/database/db'
import { initSettings } from '../../src/main/services/settings'
import { initAudit } from '../../src/main/security/audit'
import * as vpsService from '../../src/main/ssh/vpsService'
import * as engine from '../../src/main/deployment/engine'

export const LIVE_HOST = process.env.NX_LIVE_HOST ?? ''
export const LIVE_PORT = Number(process.env.NX_LIVE_PORT ?? '22')
export const LIVE_USER = process.env.NX_LIVE_USER ?? 'root'
export const LIVE_PASS = process.env.NX_LIVE_PASS ?? ''
// Simple callable signature: no vitest internal type leaks into the exported (composite) declaration.
type LiveSuite = (name: string, fn: () => void) => void
function suiteFor(condition: boolean): LiveSuite {
  return (LIVE_HOST && LIVE_PASS && condition ? describe : describe.skip) as LiveSuite
}
export const live = suiteFor(true)

/** Same as `live`, with an extra condition (for example a required domain name). */
export function liveWhen(condition: boolean): LiveSuite {
  return suiteFor(condition)
}

export interface LiveContext {
  tmp: string
  backupsDir: string
  vpsId: string
}

/** Creates the temporary data directory used by one live test file. */
export function createLiveContext(prefix: string): LiveContext {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return { tmp, backupsDir: path.join(tmp, 'backups'), vpsId: '' }
}

/** Initialises the real database, settings and the VPS record in the temporary directory. */
export async function setupLiveDatabase(ctx: LiveContext, vpsName: string): Promise<void> {
  await initDatabase(ctx.tmp)
  initSettings({
    language: 'fr',
    theme: 'dark',
    notifications: true,
    simulationMode: false,
    monitoringEnabled: true,
    monitoringIntervalMin: 5,
    certExpiryDays: 14,
    maxConcurrentSsh: 2,
    backupsDir: ctx.backupsDir,
    logsDir: path.join(ctx.tmp, 'logs'),
    sshTimeoutSec: 30,
    defaultSsl: true
  })
  initAudit(path.join(ctx.tmp, 'logs'))
  ctx.vpsId = vpsService.createVps({
    name: vpsName,
    host: LIVE_HOST,
    port: LIVE_PORT,
    username: LIVE_USER,
    authType: 'password',
    password: LIVE_PASS
  }).id
}

/** Disconnects the SSH session, closes the database and removes the temporary directory. */
export async function closeLiveContext(ctx: LiveContext): Promise<void> {
  try {
    if (ctx.vpsId) vpsService.disconnectVps(ctx.vpsId)
  } catch {
    // ignore
  }
  try {
    closeDatabase()
  } catch {
    // ignore
  }
  fs.rmSync(ctx.tmp, { recursive: true, force: true })
}

export function tailLogs(id: string, n = 8): string {
  return engine
    .getInstallationLogs(id)
    .slice(-n)
    .map((l) => `[${l.level}] ${l.message}`)
    .join(' | ')
}

export function logsText(id: string): string {
  return engine.getInstallationLogs(id).map((l) => l.message).join('\n')
}

export async function waitInstallation(id: string, timeoutMs: number): Promise<ReturnType<typeof engine.getInstallation>> {
  const start = Date.now()
  for (;;) {
    const inst = engine.getInstallation(id)
    if (['success', 'failed', 'cancelled', 'interrupted', 'simulated'].includes(inst.status)) return inst
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Délai dépassé pour ${inst.softwareName} (${inst.status}, étape ${inst.currentStep}/${inst.totalSteps} : ${inst.stepTitle}). ${tailLogs(id)}`)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
}

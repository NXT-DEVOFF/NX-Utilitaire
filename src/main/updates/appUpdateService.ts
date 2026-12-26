import { app, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import fs from 'fs'
import path from 'path'
import { getSettings } from '../services/settings'
import { audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { AppUpdateManager, type AppUpdateInitOptions, type AppUpdaterLike } from './appUpdateManager'

function appendUpdaterLog(file: string, level: string, message: unknown): void {
  try {
    const text = message instanceof Error ? message.message : typeof message === 'string' ? message : JSON.stringify(message)
    const line = `${new Date().toISOString()} ${level} ${String(text ?? '').replace(/\s+/g, ' ').slice(0, 2000)}\n`
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, line, 'utf8')
  } catch {
    // The updater log is best effort only.
  }
}

const manager = new AppUpdateManager({
  app: {
    isPackaged: app.isPackaged,
    getVersion: () => app.getVersion(),
    getPath: (name) => app.getPath(name),
    quit: () => app.quit(),
    on: (event, listener) => app.on(event, listener)
  },
  autoUpdater: autoUpdater as unknown as AppUpdaterLike,
  audit,
  emit: (update) => emitEvent({ type: 'app-update', update }),
  openExternal: (url) => shell.openExternal(url)
})

let initialized = false

export function initAppUpdateService(options: AppUpdateInitOptions = {}): void {
  if (initialized) return
  initialized = true
  try {
    const logFile = path.join(getSettings().logsDir, 'updater.log')
    ;(autoUpdater as unknown as { logger: unknown }).logger = {
      info: (message?: unknown) => appendUpdaterLog(logFile, 'INFO', message),
      warn: (message?: unknown) => appendUpdaterLog(logFile, 'WARN', message),
      error: (message?: unknown) => appendUpdaterLog(logFile, 'ERROR', message)
    }
  } catch {
    // electron-updater still works without its file logger.
  }
  manager.init(options)
}

export function getAppUpdateStatus(): ReturnType<AppUpdateManager['getStatus']> {
  return manager.getStatus()
}

export function checkForAppUpdates(): ReturnType<AppUpdateManager['check']> {
  return manager.check()
}

export function installAppUpdate(): ReturnType<AppUpdateManager['install']> {
  return manager.install()
}

export function openAppReleasePage(): ReturnType<AppUpdateManager['openReleasePage']> {
  return manager.openReleasePage()
}

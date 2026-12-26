import { spawn as nodeSpawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { AppUpdateMode, AppUpdateStatus } from '@shared/types'
import {
  APP_RELEASE_PAGE,
  APP_UPDATE_ERROR_MESSAGES,
  AppUpdateError,
  createInitialAppUpdateStatus,
  describeAppUpdateError,
  safeNumber
} from './appUpdateCore'
import {
  PORTABLE_UPDATE_SCRIPT,
  downloadPortableUpdate,
  fetchLatestPortableRelease,
  resolvePortableDownload
} from './portableUpdate'
import { compareVersions } from './versionService'

export interface AppUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  disableWebInstaller: boolean
  on(event: string, listener: (...args: any[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface AppUpdateRuntime {
  app: {
    isPackaged: boolean
    getVersion(): string
    getPath(name: 'userData'): string
    quit(): void
    on(event: 'before-quit', listener: (...args: any[]) => void): unknown
  }
  autoUpdater: AppUpdaterLike
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  fetchImpl?: typeof fetch
  now?: () => Date
  audit?: (action: string, detail: string) => void
  emit?: (update: AppUpdateStatus) => void
  openExternal?: (url: string) => Promise<void>
  spawnImpl?: typeof nodeSpawn
}

export interface AppUpdateInitOptions {
  autoCheck?: boolean
  startupDelayMs?: number
  intervalMs?: number
}

export class AppUpdateManager {
  private readonly runtime: AppUpdateRuntime
  private readonly mode: AppUpdateMode
  private readonly currentVersion: string
  private readonly portableTargetPath: string = ''
  private status: AppUpdateStatus
  private initialized = false
  private startupTimer: NodeJS.Timeout | null = null
  private intervalTimer: NodeJS.Timeout | null = null
  private portableDownloadedPath = ''
  private portableInstallLaunched = false

  constructor(runtime: AppUpdateRuntime) {
    this.runtime = runtime
    this.currentVersion = runtime.app.getVersion()
    const env = runtime.env ?? process.env
    const platform = runtime.platform ?? process.platform
    if (!runtime.app.isPackaged) {
      this.mode = 'development'
    } else if (platform !== 'win32') {
      this.mode = 'unsupported'
    } else if (env.PORTABLE_EXECUTABLE_FILE || env.PORTABLE_EXECUTABLE_DIR) {
      this.mode = 'portable'
      this.portableTargetPath = this.resolvePortableTarget(env)
    } else {
      this.mode = 'installed'
    }
    this.status = createInitialAppUpdateStatus(this.mode, this.currentVersion)
  }

  init(options: AppUpdateInitOptions = {}): void {
    if (this.initialized) return
    this.initialized = true
    if (this.mode === 'installed') this.configureInstalledUpdater()
    if (this.mode === 'portable') {
      this.runtime.app.on('before-quit', () => this.installPortableOnQuit())
    }
    if (options.autoCheck !== false && this.status.canCheck) {
      const delay = Math.max(0, options.startupDelayMs ?? 10000)
      const interval = Math.max(1000, options.intervalMs ?? 6 * 60 * 60 * 1000)
      this.startupTimer = setTimeout(() => {
        void this.check()
      }, delay)
      this.startupTimer.unref?.()
      this.intervalTimer = setInterval(() => {
        void this.check()
      }, interval)
      this.intervalTimer.unref?.()
    }
  }

  stop(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer)
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    this.startupTimer = null
    this.intervalTimer = null
  }

  getStatus(): AppUpdateStatus {
    return { ...this.status }
  }

  async check(): Promise<AppUpdateStatus> {
    if (!this.status.canCheck) return this.getStatus()
    if (this.status.state === 'checking' || this.status.state === 'downloading' || this.status.state === 'downloaded') {
      return this.getStatus()
    }
    if (this.mode === 'portable') return this.checkPortable()
    this.setStatus({
      state: 'checking',
      error: '',
      percent: 0,
      transferred: 0,
      total: 0,
      bytesPerSecond: 0,
      lastCheckedAt: this.nowIso(),
      canInstall: false,
      installOnQuit: false
    })
    try {
      const result = await this.runtime.autoUpdater.checkForUpdates()
      // With autoDownload enabled, a network failure during the download rejects this
      // secondary promise after the updater emitted its error event. Always attach a
      // handler so the main process never sees an unhandled rejection.
      const downloadPromise = (result as { downloadPromise?: Promise<unknown> | null } | null)?.downloadPromise
      if (downloadPromise && typeof downloadPromise.then === 'function') {
        void Promise.resolve(downloadPromise).catch((err) => this.failUpdate(err))
      }
    } catch (err) {
      this.failUpdate(err)
    }
    return this.getStatus()
  }

  async install(): Promise<void> {
    if (this.status.state !== 'downloaded' || !this.status.canInstall) {
      throw new AppUpdateError('not-ready', APP_UPDATE_ERROR_MESSAGES['not-ready'])
    }
    if (this.mode === 'installed') {
      this.audit('app.update.install', `Installation de la version ${this.status.latestVersion || 'inconnue'} (redémarrage).`)
      this.runtime.autoUpdater.quitAndInstall(true, true)
      return
    }
    if (this.mode === 'portable') {
      this.ensurePortableTargetWritable()
      if (!this.portableDownloadedPath || !fs.existsSync(this.portableDownloadedPath)) {
        throw new AppUpdateError('not-ready', APP_UPDATE_ERROR_MESSAGES['not-ready'])
      }
      this.audit('app.update.install', `Installation de la version ${this.status.latestVersion || 'inconnue'} (portable, redémarrage).`)
      this.launchPortableInstaller(true)
      this.runtime.app.quit()
      return
    }
    throw new AppUpdateError('not-ready', APP_UPDATE_ERROR_MESSAGES['not-ready'])
  }

  async openReleasePage(): Promise<void> {
    await this.runtime.openExternal?.(APP_RELEASE_PAGE)
  }

  private configureInstalledUpdater(): void {
    const updater = this.runtime.autoUpdater
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
    updater.allowPrerelease = false
    updater.allowDowngrade = false
    updater.disableWebInstaller = true
    updater.on('checking-for-update', () => {
      this.setStatus({
        state: 'checking',
        error: '',
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        lastCheckedAt: this.nowIso(),
        canInstall: false,
        installOnQuit: false
      })
    })
    updater.on('update-available', (info: unknown) => {
      const version = String((info as { version?: unknown } | null)?.version ?? '')
      this.setStatus({
        state: 'downloading',
        latestVersion: version,
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        error: '',
        lastCheckedAt: this.nowIso(),
        canInstall: false,
        installOnQuit: false
      })
    })
    updater.on('download-progress', (progress: unknown) => {
      const p = (progress ?? {}) as Record<string, unknown>
      const rawPercent = safeNumber(p.percent)
      const percent = Math.max(0, Math.min(100, Math.round(rawPercent * 10) / 10))
      const transferred = Math.max(0, Math.floor(safeNumber(p.transferred)))
      const total = Math.max(0, Math.floor(safeNumber(p.total)))
      const bytesPerSecond = Math.max(0, Math.round(safeNumber(p.bytesPerSecond)))
      this.setStatus({
        state: 'downloading',
        percent,
        transferred,
        total,
        bytesPerSecond,
        error: '',
        canInstall: false,
        installOnQuit: false
      })
    })
    updater.on('update-downloaded', (info: unknown) => {
      const version = String((info as { version?: unknown } | null)?.version ?? '') || this.status.latestVersion
      const size = this.status.total > 0 ? this.status.total : this.status.transferred
      this.setStatus({
        state: 'downloaded',
        latestVersion: version,
        percent: 100,
        transferred: size,
        total: size,
        bytesPerSecond: 0,
        error: '',
        lastCheckedAt: this.nowIso(),
        canInstall: true,
        installOnQuit: true
      })
      this.audit('app.update.downloaded', `Version ${version || 'inconnue'} téléchargée depuis GitHub (installée).`)
    })
    updater.on('update-not-available', (info: unknown) => {
      const latestVersion = String((info as { version?: unknown } | null)?.version ?? '') || this.currentVersion
      this.setStatus({
        state: 'up-to-date',
        latestVersion,
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        error: '',
        lastCheckedAt: this.nowIso(),
        canInstall: false,
        installOnQuit: false
      })
    })
    updater.on('error', (err: unknown) => this.failUpdate(err))
  }

  private async checkPortable(): Promise<AppUpdateStatus> {
    const checkedAt = this.nowIso()
    this.setStatus({
      state: 'checking',
      error: '',
      percent: 0,
      transferred: 0,
      total: 0,
      bytesPerSecond: 0,
      lastCheckedAt: checkedAt,
      canInstall: false,
      installOnQuit: false
    })
    try {
      const fetchImpl = this.runtime.fetchImpl ?? fetch
      const release = await fetchLatestPortableRelease(fetchImpl)
      if (compareVersions(release.version, this.currentVersion) <= 0) {
        this.setStatus({
          state: 'up-to-date',
          latestVersion: release.version,
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
          error: '',
          lastCheckedAt: checkedAt,
          canInstall: false,
          installOnQuit: false
        })
        return this.getStatus()
      }
      this.ensurePortableTargetWritable()
      const target = resolvePortableDownload(release)
      this.setStatus({
        state: 'downloading',
        latestVersion: release.version,
        percent: 0,
        transferred: 0,
        total: target.size,
        bytesPerSecond: 0,
        error: '',
        lastCheckedAt: checkedAt,
        canInstall: false,
        installOnQuit: false
      })
      const destDir = path.join(this.runtime.app.getPath('userData'), 'updates')
      const filePath = await downloadPortableUpdate(target, destDir, fetchImpl, (progress) => {
        if (this.status.state !== 'downloading') return
        this.setStatus({
          percent: Math.max(0, Math.min(99.9, Math.round(progress.percent * 10) / 10)),
          transferred: progress.transferred,
          total: progress.total || target.size,
          bytesPerSecond: progress.bytesPerSecond
        })
      })
      this.portableDownloadedPath = filePath
      const size = target.size > 0 ? target.size : fs.statSync(filePath).size
      this.setStatus({
        state: 'downloaded',
        latestVersion: release.version,
        percent: 100,
        transferred: size,
        total: size,
        bytesPerSecond: 0,
        error: '',
        lastCheckedAt: checkedAt,
        canInstall: true,
        installOnQuit: true
      })
      this.audit('app.update.downloaded', `Version ${release.version} téléchargée depuis GitHub (portable).`)
    } catch (err) {
      this.failUpdate(err)
    }
    return this.getStatus()
  }

  private installPortableOnQuit(): void {
    if (this.mode !== 'portable' || this.portableInstallLaunched) return
    if (this.status.state !== 'downloaded' || !this.portableDownloadedPath || !fs.existsSync(this.portableDownloadedPath)) return
    try {
      this.ensurePortableTargetWritable()
      this.audit('app.update.install', `Installation de la version ${this.status.latestVersion || 'inconnue'} à la fermeture (portable).`)
      this.launchPortableInstaller(false)
    } catch (err) {
      this.audit('app.update.failed', `Installation portable à la fermeture impossible : ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private launchPortableInstaller(restart: boolean): void {
    if (this.portableInstallLaunched) return
    const source = this.portableDownloadedPath
    const target = this.portableTargetPath
    if (!source || !target) throw new AppUpdateError('not-ready', APP_UPDATE_ERROR_MESSAGES['not-ready'])
    const scriptPath = path.join(path.dirname(source), 'apply-portable-update.ps1')
    fs.mkdirSync(path.dirname(scriptPath), { recursive: true })
    fs.writeFileSync(scriptPath, PORTABLE_UPDATE_SCRIPT, 'utf8')
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      scriptPath,
      '-MainPid',
      String(process.pid),
      '-LauncherPid',
      String(typeof process.ppid === 'number' ? process.ppid : 0),
      '-Source',
      source,
      '-Target',
      target
    ]
    if (restart) args.push('-Restart')
    const spawnImpl = this.runtime.spawnImpl ?? nodeSpawn
    const child = spawnImpl('powershell.exe', args, { detached: true, stdio: 'ignore', windowsHide: true })
    this.portableInstallLaunched = true
    child.on?.('error', (err: Error) => this.audit('app.update.failed', `Lancement du script portable impossible : ${err.message}`))
    child.unref()
  }

  private resolvePortableTarget(env: NodeJS.ProcessEnv): string {
    const file = String(env.PORTABLE_EXECUTABLE_FILE ?? '').trim()
    if (file) return path.resolve(file)
    const dir = String(env.PORTABLE_EXECUTABLE_DIR ?? '').trim()
    return dir ? path.resolve(dir, 'NX-UTILITAIRE-Portable.exe') : ''
  }

  private ensurePortableTargetWritable(): string {
    if (!this.portableTargetPath) {
      throw new AppUpdateError('portable-permission', APP_UPDATE_ERROR_MESSAGES['portable-permission'])
    }
    try {
      if (!fs.statSync(this.portableTargetPath).isFile()) throw new Error('Not a file')
      const probe = path.join(path.dirname(this.portableTargetPath), `.nx-update-${process.pid}-${Date.now()}.tmp`)
      fs.writeFileSync(probe, '')
      fs.rmSync(probe, { force: true })
    } catch (err) {
      if (err instanceof AppUpdateError) throw err
      throw new AppUpdateError('portable-permission', APP_UPDATE_ERROR_MESSAGES['portable-permission'])
    }
    return this.portableTargetPath
  }

  private failUpdate(err: unknown): void {
    const message = describeAppUpdateError(err)
    const raw = err instanceof Error ? err.message : String(err ?? '')
    const firstError = this.status.state !== 'error' || this.status.error !== message
    this.setStatus({
      state: 'error',
      error: message,
      percent: 0,
      transferred: 0,
      total: 0,
      bytesPerSecond: 0,
      canInstall: false,
      installOnQuit: false,
      lastCheckedAt: this.status.lastCheckedAt || this.nowIso()
    })
    if (firstError) {
      this.audit('app.update.failed', raw.replace(/\s+/g, ' ').slice(0, 500) || APP_UPDATE_ERROR_MESSAGES.unknown)
    }
  }

  private setStatus(patch: Partial<AppUpdateStatus>): void {
    const next: AppUpdateStatus = { ...this.status, ...patch }
    if (JSON.stringify(next) === JSON.stringify(this.status)) return
    this.status = next
    this.runtime.emit?.({ ...next })
  }

  private nowIso(): string {
    return (this.runtime.now?.() ?? new Date()).toISOString()
  }

  private audit(action: string, detail: string): void {
    try {
      this.runtime.audit?.(action, detail)
    } catch {
      // Audit logging must never break an update.
    }
  }
}

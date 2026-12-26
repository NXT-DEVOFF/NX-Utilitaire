import { BrowserWindow, Menu, app, dialog, nativeImage } from 'electron'
import fs from 'fs'
import path from 'path'
import { initDatabase, closeDatabase } from './database/db'
import { getSettings, initSettings } from './services/settings'
import { initAudit } from './security/audit'
import { registerIpcHandlers } from './ipc'
import { recoverInterruptedInstallations } from './deployment/engine'
import { isBackupSchedulerBusy, startBackupScheduler, stopBackupScheduler, waitForBackupSchedulerIdle } from './backups/backupScheduleService'
import { isMonitoringBusy, startMonitoringScheduler, stopMonitoringScheduler, waitForMonitoringIdle } from './monitoring/monitorService'
import { closeAllSessions } from './ssh/sshManager'
import { initAppUpdateService } from './updates/appUpdateService'

let mainWindow: BrowserWindow | null = null

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  app.whenReady().then(bootstrap).catch((err) => {
    dialog.showErrorBox('NX-UTILITAIRE — Erreur au démarrage', err instanceof Error ? err.message : String(err))
    app.quit()
  })
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId('com.nx.utilitaire')
  const userData = app.getPath('userData')
  fs.mkdirSync(userData, { recursive: true })
  const logsDir = path.join(userData, 'logs')
  const backupsDir = path.join(app.getPath('documents'), 'NX-Utilitaire', 'Backups')
  await initDatabase(userData)
  initSettings({
    language: 'fr',
    theme: 'dark',
    notifications: true,
    simulationMode: false,
    maxConcurrentSsh: 3,
    backupsDir,
    logsDir,
    sshTimeoutSec: 30,
    defaultSsl: true,
    monitoringEnabled: true,
    monitoringIntervalMin: 5,
    certExpiryDays: 14
  })
  initAudit(getSettings().logsDir)
  // Installations left 'running' or 'queued' by a previous session become 'interrupted'.
  recoverInterruptedInstallations()
  registerIpcHandlers()
  initAppUpdateService()
  startBackupScheduler()
  startMonitoringScheduler()
  Menu.setApplicationMenu(null)
  createWindow()
}

function createWindow(): void {
  const iconPath = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '../../resources/icon.png')
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#000000',
    title: 'NX-UTILITAIRE',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void import('electron').then(({ shell }) => shell.openExternal(url))
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://')
    if (!allowed) event.preventDefault()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.on('window-all-closed', () => {
  app.quit()
})

let quitPrepared = false

app.on('before-quit', (event) => {
  if (quitPrepared) return
  if (isBackupSchedulerBusy() || isMonitoringBusy()) {
    // Let a running backup or monitoring check store its result before closing SSH sessions and the database.
    event.preventDefault()
    quitPrepared = true
    stopBackupScheduler()
    stopMonitoringScheduler()
    void Promise.all([waitForBackupSchedulerIdle(15000), waitForMonitoringIdle(15000)]).finally(() => {
      closeAllSessions()
      closeDatabase()
      app.quit()
    })
    return
  }
  stopBackupScheduler()
  stopMonitoringScheduler()
  closeAllSessions()
  closeDatabase()
})

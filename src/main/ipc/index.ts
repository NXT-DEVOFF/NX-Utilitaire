import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import fs from 'fs'
import { CATALOG, SOFTWARE_BY_ID } from '@shared/catalog'
import { getSettings, updateSettings } from '../services/settings'
import * as vpsService from '../ssh/vpsService'
import { getInstaller, hasInstaller } from '../deployment/registry'
import * as engine from '../deployment/engine'
import { getDashboardData, refreshMetrics } from '../monitoring/dashboard'
import * as domains from '../domains/domainService'
import * as domainActions from '../domains/domainActions'
import * as cloudflare from '../domains/cloudflareService'
import { createPterodactylNode } from '../services/pterodactylNodeAssistant'
import * as backups from '../backups/backupService'
import * as backupSchedules from '../backups/backupScheduleService'
import * as services from '../services/serviceManager'
import * as monitoring from '../monitoring/monitorService'
import { countUnreadNotifications, listNotifications } from '../monitoring/notificationService'
import { encryptionAvailable } from '../security/secretStore'
import { listActivities } from '../security/audit'
import * as appUpdates from '../updates/appUpdateService'
import { all, get } from '../database/db'
import type { AppOverview, BackupScheduleInput, CatalogEntry, InstallArgs, PterodactylNodeInput, Settings, VpsInput, VpsTestInput } from '@shared/types'

function handle<A extends unknown[], R>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (event, ...args) => {
    // Only accept calls coming from one of our own windows.
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Appel IPC non autorisé.')
    return await fn(event, ...(args as A))
  })
}

function str(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`Paramètre invalide : ${name}`)
  return value
}

function catalogWithFields(): CatalogEntry[] {
  return CATALOG.map((software) => {
    if (software.status === 'available' && software.installerId && hasInstaller(software.installerId)) {
      return { ...software, fields: getInstaller(software.installerId).fields }
    }
    return { ...software, status: 'coming_soon' as const, fields: [] }
  })
}

export function registerIpcHandlers(): void {
  // ---------- App & settings ----------
  handle('app:info', () => ({
    name: 'NX-UTILITAIRE',
    publisher: 'NX',
    slogan: 'All your VPS deployments, one tool.',
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    dataDir: app.getPath('userData'),
    encryptionAvailable: encryptionAvailable()
  }))

  handle('app:overview', (): AppOverview => {
    const vps = vpsService.listVps()
    const failedInstallations = get<{ c: number }>("SELECT COUNT(*) AS c FROM installations WHERE status = 'failed'")?.c ?? 0
    const runningInstallations = get<{ c: number }>("SELECT COUNT(*) AS c FROM installations WHERE status IN ('queued','running')")?.c ?? 0
    const offlineInstallations = all<{ id: string }>("SELECT id FROM installations WHERE status IN ('failed','interrupted')").length
    return {
      vps,
      activities: listActivities(12),
      failedInstallations,
      runningInstallations,
      offlineInstallations,
      notifications: listNotifications(8),
      unreadNotifications: countUnreadNotifications()
    }
  })

  // ---------- Application updates (GitHub releases) ----------
  handle('updates:status', () => appUpdates.getAppUpdateStatus())
  handle('updates:check', () => appUpdates.checkForAppUpdates())
  handle('updates:install', () => appUpdates.installAppUpdate())
  handle('updates:openReleasePage', () => appUpdates.openAppReleasePage())

  handle('settings:get', () => getSettings())
  handle('settings:update', (_e, patch: Partial<Settings>) => updateSettings(patch ?? {}))
  handle('settings:pickDirectory', async (_e, kind: 'backups' | 'logs') => {
    const current = getSettings()
    const res = await dialog.showOpenDialog({
      title: kind === 'backups' ? 'Choisir le répertoire des sauvegardes' : 'Choisir le répertoire des logs',
      defaultPath: kind === 'backups' ? current.backupsDir : current.logsDir,
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })
  handle('settings:openDirectory', async (_e, kind: 'backups' | 'logs') => {
    const current = getSettings()
    const dir = kind === 'backups' ? current.backupsDir : current.logsDir
    fs.mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    if (err) throw new Error(`Impossible d’ouvrir le répertoire : ${err}`)
    return dir
  })

  // ---------- VPS ----------
  handle('vps:list', () => vpsService.listVps())
  handle('vps:create', (_e, input: VpsInput) => vpsService.createVps(input))
  handle('vps:update', (_e, id: string, patch: Partial<VpsInput>) => vpsService.updateVps(str(id, 'id'), patch ?? {}))
  handle('vps:remove', (_e, id: string) => vpsService.removeVps(str(id, 'id')))
  handle('vps:test', (_e, input: VpsTestInput) => vpsService.testConnection(input ?? {}))
  handle('vps:refresh', (_e, id: string) => vpsService.refreshVps(str(id, 'id')))
  handle('vps:disconnect', (_e, id: string) => vpsService.disconnectVps(str(id, 'id')))
  handle('vps:connect', (_e, id: string) => vpsService.connectVps(str(id, 'id')))
  handle('vps:resetHostKey', (_e, id: string) => vpsService.resetHostKey(str(id, 'id')))

  // ---------- Catalog ----------
  handle('catalog:list', () => catalogWithFields())
  handle('catalog:versions', async (_e, softwareId: string) => {
    const software = SOFTWARE_BY_ID[str(softwareId, 'softwareId')]
    if (!software || software.status !== 'available' || !software.installerId || !hasInstaller(software.installerId)) {
      throw new Error('Ce logiciel n’est pas encore disponible (À venir).')
    }
    return getInstaller(software.installerId).getAvailableVersions()
  })
  handle('catalog:preflight', (_e, args: { softwareId: string; vpsId: string; version: string; params: Record<string, string> }) =>
    engine.runPreflight({
      softwareId: str(args?.softwareId, 'softwareId'),
      vpsId: str(args?.vpsId, 'vpsId'),
      version: typeof args?.version === 'string' ? args.version : '',
      params: args?.params && typeof args.params === 'object' ? args.params : {}
    })
  )

  // ---------- Deployments ----------
  handle('deployments:start', (_e, args: InstallArgs) => {
    const vpsIds = Array.isArray(args?.vpsIds) ? args.vpsIds.filter((x): x is string => typeof x === 'string') : []
    return engine.startDeployments({
      softwareId: str(args?.softwareId, 'softwareId'),
      vpsIds,
      version: str(args?.version, 'version'),
      params: args?.params && typeof args.params === 'object' ? args.params : {},
      simulate: args?.simulate
    })
  })
  handle('deployments:list', () => engine.listInstallations())
  handle('deployments:get', (_e, id: string) => {
    const installationId = str(id, 'id')
    return { installation: engine.getInstallation(installationId), logs: engine.getInstallationLogs(installationId) }
  })
  handle('deployments:cancel', (_e, id: string) => engine.cancelInstallation(str(id, 'id')))
  handle('deployments:resume', (_e, id: string) => engine.resumeInstallation(str(id, 'id')))
  handle('deployments:saveLogs', (_e, id: string) => engine.saveInstallationLogs(str(id, 'id')))
  handle('deployments:remove', (_e, id: string) => engine.deleteInstallation(str(id, 'id')))

  // ---------- Dashboard / metrics ----------
  handle('dashboard:get', () => getDashboardData())
  handle('dashboard:metrics', () => refreshMetrics())

  // ---------- Domains ----------
  handle('domains:list', () => domains.listDomains())
  handle('domains:create', (_e, input: { name: string; vpsId: string; type: 'main' | 'sub' }) =>
    domains.createDomain({ name: str(input?.name, 'name'), vpsId: str(input?.vpsId, 'vpsId'), type: input?.type })
  )
  handle('domains:remove', (_e, id: string) => domains.removeDomain(str(id, 'id')))
  handle('domains:checkDns', (_e, name: string, vpsId?: string) => domains.checkDns(str(name, 'name'), typeof vpsId === 'string' ? vpsId : undefined))
  handle('domains:checkPorts', (_e, host: string) => domains.checkPorts(str(host, 'host')))
  handle('domains:checkCert', (_e, name: string) => domains.checkCert(str(name, 'name')))
  handle('domains:configureProxy', (_e, input: { domainId: string; port: number; ssl: boolean; email?: string }) =>
    domainActions.configureDomainProxy({
      domainId: str(input?.domainId, 'domainId'),
      port: Number(input?.port),
      ssl: input?.ssl === true,
      email: typeof input?.email === 'string' ? input.email : ''
    })
  )
  handle('domains:renewCert', (_e, id: string) => domainActions.renewDomainCertificate(str(id, 'id')))

  // ---------- Cloudflare API (scoped token only) ----------
  handle('cloudflare:status', () => cloudflare.getCloudflareStatus())
  handle('cloudflare:saveToken', (_e, token: string) => cloudflare.connectCloudflare(str(token, 'token')))
  handle('cloudflare:removeToken', () => cloudflare.removeCloudflareToken())
  handle('cloudflare:applyDns', (_e, domainId: string) => cloudflare.applyCloudflareDns(str(domainId, 'domainId')))

  // ---------- Pterodactyl node assistant (Application API) ----------
  handle('pterodactyl:createNode', (_e, input: PterodactylNodeInput) => createPterodactylNode(input ?? ({} as PterodactylNodeInput)))

  // ---------- Backups ----------
  handle('backups:list', () => backups.listBackups())
  handle('backups:create', (_e, args: { vpsId: string; label: string; includes: string[] }) =>
    backups.createBackup({
      vpsId: str(args?.vpsId, 'vpsId'),
      label: str(args?.label, 'label'),
      includes: Array.isArray(args?.includes) ? args.includes.filter((x): x is string => typeof x === 'string') : []
    })
  )
  handle('backups:download', (_e, id: string) => backups.downloadBackup(str(id, 'id')))
  handle('backups:verify', (_e, id: string) => backups.verifyBackup(str(id, 'id')))
  handle('backups:remove', (_e, id: string) => backups.removeBackup(str(id, 'id')))
  handle('backups:schedules', () => backupSchedules.listBackupSchedules())
  handle('backups:saveSchedule', (_e, input: Partial<BackupScheduleInput>) =>
    backupSchedules.saveBackupSchedule({
      id: typeof input?.id === 'string' && input.id.trim() ? input.id : undefined,
      vpsId: str(input?.vpsId, 'vpsId'),
      label: str(input?.label, 'label'),
      includes: Array.isArray(input?.includes) ? input.includes.filter((x): x is string => typeof x === 'string') : [],
      frequency: (input?.frequency === 'hours' ? 'hours' : input?.frequency === 'daily' ? 'daily' : input?.frequency) as BackupScheduleInput['frequency'],
      timeOfDay: typeof input?.timeOfDay === 'string' ? input.timeOfDay : '',
      intervalHours: Number(input?.intervalHours ?? 0),
      enabled: input?.enabled === undefined ? undefined : input.enabled === true
    })
  )
  handle('backups:removeSchedule', (_e, id: string) => backupSchedules.removeBackupSchedule(str(id, 'id')))
  handle('backups:runScheduleNow', (_e, id: string) => backupSchedules.runBackupScheduleNow(str(id, 'id')))

  // ---------- Monitoring ----------
  handle('monitoring:status', () => monitoring.getMonitoringStatus())
  handle('monitoring:runNow', () => monitoring.runMonitoringNow())
  handle('monitoring:markRead', (_e, id?: string | null) =>
    monitoring.markNotificationsRead(typeof id === 'string' && id.trim() ? id.trim() : null)
  )

  // ---------- Services ----------
  handle('services:list', () => services.listServices())
  handle('services:status', (_e, id: string) => services.getServiceStatus(str(id, 'id')))
  handle('services:action', (_e, id: string, action: 'start' | 'stop' | 'restart') => services.serviceAction(str(id, 'id'), action))
  handle('services:logs', (_e, id: string) => services.getServiceLogs(str(id, 'id')))
  handle('services:uninstall', (_e, id: string) => services.uninstallService(str(id, 'id')))
  handle('services:update', (_e, id: string) => services.updateService(str(id, 'id')))
  handle('services:checkUpdates', () => services.checkServiceUpdates())
}

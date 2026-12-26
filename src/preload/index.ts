import { contextBridge, ipcRenderer } from 'electron'
import type { AuthType, BackupScheduleInput, InstallArgs, NxApi, NxEvent, PterodactylNodeInput, Settings, VpsInput, VpsTestInput } from '../shared/types'

// Only these explicitly listed channels are reachable from the renderer.
// No Node.js, fs, ssh2 or Electron API is exposed.

const api: NxApi = {
  app: {
    getInfo: () => ipcRenderer.invoke('app:info'),
    overview: () => ipcRenderer.invoke('app:overview')
  },
  updates: {
    status: () => ipcRenderer.invoke('updates:status'),
    check: () => ipcRenderer.invoke('updates:check'),
    install: () => ipcRenderer.invoke('updates:install'),
    openReleasePage: () => ipcRenderer.invoke('updates:openReleasePage')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:update', patch),
    pickDirectory: (kind: 'backups' | 'logs') => ipcRenderer.invoke('settings:pickDirectory', kind),
    openDirectory: (kind: 'backups' | 'logs') => ipcRenderer.invoke('settings:openDirectory', kind)
  },
  vps: {
    list: () => ipcRenderer.invoke('vps:list'),
    create: (input: VpsInput) => ipcRenderer.invoke('vps:create', input),
    update: (id: string, input: Partial<VpsInput>) => ipcRenderer.invoke('vps:update', id, input),
    remove: (id: string) => ipcRenderer.invoke('vps:remove', id),
    test: (input: VpsTestInput) => ipcRenderer.invoke('vps:test', input),
    refresh: (id: string) => ipcRenderer.invoke('vps:refresh', id),
    disconnect: (id: string) => ipcRenderer.invoke('vps:disconnect', id),
    connect: (id: string) => ipcRenderer.invoke('vps:connect', id),
    resetHostKey: (id: string) => ipcRenderer.invoke('vps:resetHostKey', id)
  },
  catalog: {
    list: () => ipcRenderer.invoke('catalog:list'),
    versions: (softwareId: string, vpsId?: string) => ipcRenderer.invoke('catalog:versions', softwareId, vpsId),
    preflight: (args: { softwareId: string; vpsId: string; version: string; params: Record<string, string> }) =>
      ipcRenderer.invoke('catalog:preflight', args)
  },
  deployments: {
    start: (args: InstallArgs) => ipcRenderer.invoke('deployments:start', args),
    list: () => ipcRenderer.invoke('deployments:list'),
    get: (id: string) => ipcRenderer.invoke('deployments:get', id),
    cancel: (id: string) => ipcRenderer.invoke('deployments:cancel', id),
    resume: (id: string) => ipcRenderer.invoke('deployments:resume', id),
    saveLogs: (id: string) => ipcRenderer.invoke('deployments:saveLogs', id),
    remove: (id: string) => ipcRenderer.invoke('deployments:remove', id)
  },
  dashboard: {
    get: () => ipcRenderer.invoke('dashboard:get'),
    metrics: () => ipcRenderer.invoke('dashboard:metrics')
  },
  domains: {
    list: () => ipcRenderer.invoke('domains:list'),
    create: (input: { name: string; vpsId: string; type: 'main' | 'sub' }) => ipcRenderer.invoke('domains:create', input),
    remove: (id: string) => ipcRenderer.invoke('domains:remove', id),
    checkDns: (name: string, vpsId?: string) => ipcRenderer.invoke('domains:checkDns', name, vpsId),
    checkPorts: (host: string) => ipcRenderer.invoke('domains:checkPorts', host),
    checkCert: (name: string) => ipcRenderer.invoke('domains:checkCert', name),
    configureProxy: (input: { domainId: string; port: number; ssl: boolean; email?: string }) => ipcRenderer.invoke('domains:configureProxy', input),
    renewCert: (domainId: string) => ipcRenderer.invoke('domains:renewCert', domainId)
  },
  cloudflare: {
    status: () => ipcRenderer.invoke('cloudflare:status'),
    saveToken: (token: string) => ipcRenderer.invoke('cloudflare:saveToken', token),
    removeToken: () => ipcRenderer.invoke('cloudflare:removeToken'),
    applyDns: (domainId: string) => ipcRenderer.invoke('cloudflare:applyDns', domainId)
  },
  pterodactyl: {
    createNode: (input: PterodactylNodeInput) => ipcRenderer.invoke('pterodactyl:createNode', input)
  },
  backups: {
    list: () => ipcRenderer.invoke('backups:list'),
    create: (args: { vpsId: string; label: string; includes: string[] }) => ipcRenderer.invoke('backups:create', args),
    download: (id: string) => ipcRenderer.invoke('backups:download', id),
    verify: (id: string) => ipcRenderer.invoke('backups:verify', id),
    remove: (id: string) => ipcRenderer.invoke('backups:remove', id),
    schedules: () => ipcRenderer.invoke('backups:schedules'),
    saveSchedule: (input: BackupScheduleInput) => ipcRenderer.invoke('backups:saveSchedule', input),
    removeSchedule: (id: string) => ipcRenderer.invoke('backups:removeSchedule', id),
    runScheduleNow: (id: string) => ipcRenderer.invoke('backups:runScheduleNow', id)
  },
  services: {
    list: () => ipcRenderer.invoke('services:list'),
    status: (id: string) => ipcRenderer.invoke('services:status', id),
    action: (id: string, action: 'start' | 'stop' | 'restart') => ipcRenderer.invoke('services:action', id, action),
    logs: (id: string) => ipcRenderer.invoke('services:logs', id),
    uninstall: (id: string) => ipcRenderer.invoke('services:uninstall', id),
    update: (id: string) => ipcRenderer.invoke('services:update', id),
    checkUpdates: () => ipcRenderer.invoke('services:checkUpdates')
  },
  monitoring: {
    status: () => ipcRenderer.invoke('monitoring:status'),
    runNow: () => ipcRenderer.invoke('monitoring:runNow'),
    markRead: (id?: string | null) => ipcRenderer.invoke('monitoring:markRead', id ?? null)
  },
  events: {
    on: (callback: (event: NxEvent) => void) => {
      const listener = (_e: unknown, payload: NxEvent): void => callback(payload)
      ipcRenderer.on('nx:event', listener)
      return () => {
        ipcRenderer.removeListener('nx:event', listener)
      }
    }
  }
}

export type { AuthType }

contextBridge.exposeInMainWorld('nx', api)

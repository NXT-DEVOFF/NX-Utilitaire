// Shared types between Electron main, preload and renderer.
// Never put decrypted secrets in any of these structures.

export type VpsStatus = 'online' | 'offline' | 'unreachable' | 'installing' | 'unknown'
export type AuthType = 'password' | 'key'

export interface PortInfo {
  port: number
  protocol: string
  address: string
  process: string
  pid: number | null
}

export interface VpsInfo {
  osId: string
  osName: string
  osVersion: string
  prettyName: string
  kernel: string
  arch: string
  cpuModel: string
  cpuCores: number
  ramTotalMb: number
  diskTotalGb: number
  diskFreeGb: number
  publicIp: string
  sudo: 'root' | 'passwordless' | 'password' | 'none'
  docker: boolean
  dockerVersion: string
  ports: PortInfo[]
  collectedAt: string
}

export interface Vps {
  id: string
  name: string
  host: string
  port: number
  username: string
  authType: AuthType
  domain: string
  description: string
  hostFingerprint: string
  status: VpsStatus
  lastError: string
  info: VpsInfo | null
  hasPassword: boolean
  hasPrivateKey: boolean
  hasPassphrase: boolean
  hasSudoPassword: boolean
  createdAt: string
  updatedAt: string
}

export interface VpsInput {
  name: string
  host: string
  port: number
  username: string
  authType: AuthType
  password?: string
  privateKey?: string
  passphrase?: string
  sudoPassword?: string
  domain?: string
  description?: string
}

export interface VpsTestInput extends Partial<VpsInput> {
  id?: string
}

export interface TestConnectionResult {
  ok: boolean
  message: string
  fingerprint?: string
  fingerprintChanged?: boolean
  info?: VpsInfo
}

export interface VpsMetrics {
  vpsId: string
  ts: number
  online: boolean
  cpuPercent: number
  ramPercent: number
  ramUsedMb: number
  ramTotalMb: number
  diskPercent: number
  diskUsedGb: number
  diskTotalGb: number
  uptimeSec: number
  load1: number
  error?: string
}

// ---------- Catalog / installers ----------

export type SoftwareCategory = 'panels' | 'databases' | 'web' | 'docker' | 'monitoring' | 'services'

export const CATEGORY_LABELS: Record<SoftwareCategory, string> = {
  panels: 'Panels de jeux',
  databases: 'Bases de données',
  web: 'Serveurs web et proxy',
  docker: 'Docker et conteneurs',
  monitoring: 'Supervision',
  services: 'Autres services'
}

export type SoftwareStatus = 'available' | 'coming_soon'

export interface Software {
  id: string
  name: string
  category: SoftwareCategory
  description: string
  compatibility: string
  prerequisites: string[]
  docsUrl: string
  status: SoftwareStatus
  installerId?: string
  icon: string
  tag?: string
}

export type ParamFieldType = 'text' | 'password' | 'email' | 'number' | 'url' | 'domain' | 'select' | 'checkbox' | 'textarea'

export interface ParamField {
  key: string
  label: string
  type: ParamFieldType
  required?: boolean
  secret?: boolean
  default?: string
  placeholder?: string
  help?: string
  options?: { label: string; value: string; description?: string }[]
  group?: 'general' | 'domain' | 'access' | 'database' | 'advanced'
  /** Field only shown when this access mode is selected (installers with an access_mode field). */
  accessOnly?: 'ip' | 'domain'
  /** Optional wizard notice shown when the IP/local access mode is selected. */
  ipAccessNotice?: string
  validate?: string
  min?: number
  max?: number
}

export interface CatalogEntry extends Software {
  fields: ParamField[]
}

export interface VersionOption {
  value: string
  label: string
  detail?: string
}

export interface PreflightCheck {
  label: string
  status: 'ok' | 'warn' | 'error'
  detail?: string
}

export interface PreflightResult {
  ok: boolean
  checks: PreflightCheck[]
}

export interface VerifyResult {
  ok: boolean
  checks: PreflightCheck[]
  version?: string
}

export interface InstallerMeta {
  units?: string[]
  composeDir?: string
  uninstallable?: boolean
  updatedAt?: string
  uninstalled?: boolean
  uninstalledAt?: string
  result?: InstallerResultSummary
}

export interface InstallerResultSummary {
  url?: string
  adminUrl?: string
  username?: string
  email?: string
  version?: string
  notes?: string[]
}

// ---------- Deployments ----------

export type InstallationStatus = 'queued' | 'running' | 'success' | 'failed' | 'interrupted' | 'cancelled' | 'simulated'

export interface Installation {
  id: string
  vpsId: string
  vpsName: string
  softwareId: string
  softwareName: string
  installerId: string
  version: string
  status: InstallationStatus
  currentStep: number
  totalSteps: number
  stepTitle: string
  params: Record<string, string>
  meta: InstallerMeta
  result: InstallerResultSummary
  error: string
  simulation: boolean
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}

export type LogLevel = 'info' | 'cmd' | 'out' | 'warn' | 'error' | 'success'

export interface LogEntry {
  id: number
  installationId: string
  ts: string
  level: LogLevel
  stepId: string
  stepTitle: string
  message: string
}

export interface Activity {
  id: number
  ts: string
  type: string
  level: 'info' | 'success' | 'warn' | 'error'
  message: string
  vpsId: string | null
  vpsName: string
}

// ---------- Domains / backups / services ----------

export interface Domain {
  id: string
  name: string
  vpsId: string
  vpsName: string
  vpsHost: string
  type: 'main' | 'sub'
  createdAt: string
}

export interface DnsCheck {
  name: string
  expectedIp: string
  resolvedIps: string[]
  cname: string[]
  ok: boolean
  message: string
}

export interface PortCheck {
  port: number
  open: boolean
  message: string
}

export interface CertInfo {
  name: string
  reachable: boolean
  valid: boolean
  issuer: string
  subject: string
  validFrom: string
  validTo: string
  daysLeft: number
  message: string
}

export interface CloudflareStatus {
  configured: boolean
  verified: boolean
  verifiedAt: string
  message: string
}

export interface CloudflareDnsResult {
  domainId: string
  domain: string
  zoneName: string
  action: 'created' | 'updated' | 'unchanged'
  content: string
  message: string
}

export interface DomainProxyInput {
  domainId: string
  port: number
  ssl: boolean
  email?: string
}

export interface DomainProxyResult {
  domainId: string
  domain: string
  upstreamPort: number
  ssl: boolean
  configFile: string
  url: string
  certificateExpiresAt?: string
  message: string
}

export interface CertificateRenewalResult {
  domainId: string
  domain: string
  expiresAt: string
  message: string
}

// ---------- Pterodactyl node assistant ----------

export interface PterodactylNodeInput {
  panelUrl: string
  apiKey: string
  name: string
  fqdn: string
  scheme: 'http' | 'https'
  behindProxy?: boolean
  locationShort?: string
  locationLong?: string
  memoryMb: number
  diskMb: number
  uploadSizeMb?: number
  daemonListen: number
  daemonSftp: number
  allocationIp: string
  allocationPorts: string
  allocationAlias?: string
}

export interface PterodactylNodeAllocation {
  id?: number
  ip: string
  port: number
  alias: string
  assigned: boolean
}

export interface PterodactylNodeResult {
  panelUrl: string
  nodeId: number
  uuid: string
  tokenId: string
  token: string
  fqdn: string
  scheme: string
  daemonListen: number
  daemonSftp: number
  remote: string
  location: { id: number; short: string; long: string; created: boolean }
  allocations: PterodactylNodeAllocation[]
  configYaml: string
  warnings: string[]
}

export interface Backup {
  id: string
  vpsId: string
  vpsName: string
  label: string
  remotePath: string
  localPath: string
  sizeBytes: number
  sha256: string
  includes: string[]
  status: 'created' | 'downloaded' | 'verified' | 'failed'
  note: string
  createdAt: string
}

export type BackupScheduleFrequency = 'daily' | 'hours'

export interface BackupSchedule {
  id: string
  vpsId: string
  vpsName: string
  label: string
  includes: string[]
  frequency: BackupScheduleFrequency
  timeOfDay: string
  intervalHours: number
  enabled: boolean
  nextRunAt: string
  lastRunAt: string
  lastStatus: '' | 'success' | 'failed'
  lastError: string
  lastBackupId: string
  createdAt: string
  updatedAt: string
}

export interface BackupScheduleInput {
  id?: string
  vpsId: string
  label: string
  includes: string[]
  frequency: BackupScheduleFrequency
  timeOfDay?: string
  intervalHours?: number
  enabled?: boolean
}

export type ServiceStatus = 'running' | 'stopped' | 'unknown' | 'partial'
export type ServiceUpdateKind = 'none' | 'version' | 'image'

export interface ServiceInfo {
  installationId: string
  softwareId: string
  softwareName: string
  vpsId: string
  vpsName: string
  version: string
  domain: string
  adminUrl: string
  status: ServiceStatus
  detail: string
  installedAt: string
  type: 'systemd' | 'docker'
  uninstallable: boolean
  updatable: boolean
  updateKind: ServiceUpdateKind
  updatedAt?: string
  installedVersion?: string
  latestVersion?: string
  updateAvailable?: boolean
  updateError?: string
}

// ---------- Settings / app / dashboard / events ----------

export type Language = 'fr' | 'en'
export type Theme = 'dark' | 'light'

export interface Settings {
  language: Language
  theme: Theme
  notifications: boolean
  simulationMode: boolean
  maxConcurrentSsh: number
  backupsDir: string
  logsDir: string
  sshTimeoutSec: number
  defaultSsl: boolean
  monitoringEnabled: boolean
  monitoringIntervalMin: number
  certExpiryDays: number
}

// ---------- Regular monitoring ----------

export type MonitoringKind = 'service' | 'site' | 'certificate' | 'backup'
export type MonitoringHealth = 'ok' | 'alert' | 'unknown'

export interface MonitoringTarget {
  key: string
  kind: MonitoringKind
  name: string
  vpsId: string
  vpsName: string
  status: MonitoringHealth
  code: string
  level: '' | 'warn' | 'error'
  message: string
  detail: string
  daysLeft?: number
  since: string
  updatedAt: string
}

export interface MonitorNotification {
  id: string
  ts: string
  kind: MonitoringKind
  level: 'warn' | 'error'
  title: string
  message: string
  targetKey: string
  vpsId: string
  vpsName: string
  readAt: string
}

export interface MonitoringStatus {
  enabled: boolean
  intervalMinutes: number
  certExpiryDays: number
  running: boolean
  lastRunAt: string
  nextRunAt: string
  targets: MonitoringTarget[]
  notifications: MonitorNotification[]
  unreadCount: number
}

export interface AppInfo {
  name: string
  publisher: string
  slogan: string
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
  dataDir: string
  encryptionAvailable: boolean
}

export type AppUpdateState = 'idle' | 'checking' | 'downloading' | 'downloaded' | 'up-to-date' | 'error' | 'unsupported'
export type AppUpdateMode = 'installed' | 'portable' | 'development' | 'unsupported'

export interface AppUpdateStatus {
  state: AppUpdateState
  mode: AppUpdateMode
  currentVersion: string
  latestVersion: string
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
  error: string
  lastCheckedAt: string
  autoCheck: boolean
  canCheck: boolean
  canInstall: boolean
  installOnQuit: boolean
}

export interface DashboardStats {
  totalVps: number
  onlineVps: number
  offlineVps: number
  panelsInstalled: number
  servicesInstalled: number
  runningInstallations: number
  failedInstallations: number
  cpuPercent: number
  ramPercent: number
  diskPercent: number
  ramUsedGb: number
  ramTotalGb: number
  diskUsedGb: number
  diskTotalGb: number
  metricsVpsCount: number
}

export interface DashboardData {
  stats: DashboardStats
  vps: Vps[]
  activities: Activity[]
  metrics: VpsMetrics[]
  installedBySoftware: { softwareId: string; name: string; count: number }[]
}

export type NxEvent =
  | { type: 'deployment'; installation: Installation }
  | { type: 'log'; installationId: string; log: LogEntry }
  | { type: 'activity' }
  | { type: 'vps'; vps: Vps }
  | { type: 'notification'; notification: MonitorNotification }
  | { type: 'app-update'; update: AppUpdateStatus }

// ---------- Preload API ----------

export interface InstallArgs {
  softwareId: string
  vpsIds: string[]
  version: string
  params: Record<string, string>
  simulate?: boolean
}

export interface AppOverview {
  vps: Vps[]
  activities: Activity[]
  failedInstallations: number
  runningInstallations: number
  offlineInstallations: number
  notifications: MonitorNotification[]
  unreadNotifications: number
}

export interface NxApi {
  app: {
    getInfo(): Promise<AppInfo>
    overview(): Promise<AppOverview>
  }
  updates: {
    status(): Promise<AppUpdateStatus>
    check(): Promise<AppUpdateStatus>
    install(): Promise<void>
    openReleasePage(): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
    pickDirectory(kind: 'backups' | 'logs'): Promise<string | null>
    openDirectory(kind: 'backups' | 'logs'): Promise<string>
  }
  vps: {
    list(): Promise<Vps[]>
    create(input: VpsInput): Promise<Vps>
    update(id: string, input: Partial<VpsInput>): Promise<Vps>
    remove(id: string): Promise<void>
    test(input: VpsTestInput): Promise<TestConnectionResult>
    refresh(id: string): Promise<Vps>
    disconnect(id: string): Promise<Vps>
    connect(id: string): Promise<Vps>
    resetHostKey(id: string): Promise<Vps>
  }
  catalog: {
    list(): Promise<CatalogEntry[]>
    versions(softwareId: string, vpsId?: string): Promise<VersionOption[]>
    preflight(args: { softwareId: string; vpsId: string; version: string; params: Record<string, string> }): Promise<PreflightResult>
  }
  deployments: {
    start(args: InstallArgs): Promise<Installation[]>
    list(): Promise<Installation[]>
    get(id: string): Promise<{ installation: Installation; logs: LogEntry[] }>
    cancel(id: string): Promise<void>
    resume(id: string): Promise<void>
    saveLogs(id: string): Promise<string | null>
    remove(id: string): Promise<void>
  }
  dashboard: {
    get(): Promise<DashboardData>
    metrics(): Promise<VpsMetrics[]>
  }
  domains: {
    list(): Promise<Domain[]>
    create(input: { name: string; vpsId: string; type: 'main' | 'sub' }): Promise<Domain>
    remove(id: string): Promise<void>
    checkDns(name: string, vpsId?: string): Promise<DnsCheck>
    checkPorts(host: string): Promise<PortCheck[]>
    checkCert(name: string): Promise<CertInfo>
    configureProxy(input: DomainProxyInput): Promise<DomainProxyResult>
    renewCert(domainId: string): Promise<CertificateRenewalResult>
  }
  cloudflare: {
    status(): Promise<CloudflareStatus>
    saveToken(token: string): Promise<CloudflareStatus>
    removeToken(): Promise<CloudflareStatus>
    applyDns(domainId: string): Promise<CloudflareDnsResult>
  }
  pterodactyl: {
    createNode(input: PterodactylNodeInput): Promise<PterodactylNodeResult>
  }
  backups: {
    list(): Promise<Backup[]>
    create(args: { vpsId: string; label: string; includes: string[] }): Promise<Backup>
    download(id: string): Promise<Backup>
    verify(id: string): Promise<Backup>
    remove(id: string): Promise<void>
    schedules(): Promise<BackupSchedule[]>
    saveSchedule(input: BackupScheduleInput): Promise<BackupSchedule>
    removeSchedule(id: string): Promise<void>
    runScheduleNow(id: string): Promise<BackupSchedule>
  }
  services: {
    list(): Promise<ServiceInfo[]>
    status(installationId: string): Promise<ServiceInfo>
    action(installationId: string, action: 'start' | 'stop' | 'restart'): Promise<ServiceInfo>
    logs(installationId: string): Promise<string>
    uninstall(installationId: string): Promise<void>
    update(installationId: string): Promise<ServiceInfo>
    checkUpdates(): Promise<ServiceInfo[]>
  }
  monitoring: {
    status(): Promise<MonitoringStatus>
    runNow(): Promise<MonitoringStatus>
    markRead(id?: string | null): Promise<MonitoringStatus>
  }
  events: {
    on(callback: (event: NxEvent) => void): () => void
  }
}

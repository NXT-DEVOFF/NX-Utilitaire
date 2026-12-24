import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { all, get, run, flush } from '../database/db'
import { addActivity } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { getSettings } from '../services/settings'
import { listServices } from '../services/serviceManager'
import { checkCert, listDomains } from '../domains/domainService'
import { validateDomain } from '@shared/validators'
import {
  createNotification,
  backupScheduleNotificationKey,
  backupRecordNotificationKey,
  listNotifications,
  countUnreadNotifications,
  isMonitoringKind,
  markNotificationsRead as markNotificationRows
} from './notificationService'
import type {
  CertInfo,
  MonitoringHealth,
  MonitoringKind,
  MonitoringStatus,
  MonitoringTarget,
  ServiceStatus
} from '@shared/types'

// Local monitor: runs while the Electron app is open (like the backup scheduler).
// It checks installed services, known sites and their TLS certificates, scheduled backups
// and failed backup records. Alerts are stored, shown in the notification center and sent
// to the renderer/desktop according to the "notifications" setting.

export interface ServiceMonitorSnapshot {
  installationId: string
  softwareName: string
  vpsId: string
  vpsName: string
  status: ServiceStatus
  detail: string
}

export interface SiteProbeSnapshot {
  ok: boolean
  url: string
  statusCode: number
  detail: string
}

export interface MonitoringDeps {
  listServiceStatuses: () => Promise<ServiceMonitorSnapshot[]>
  probeSite: (domain: string) => Promise<SiteProbeSnapshot>
  checkCertificate: (domain: string) => Promise<CertInfo>
}

interface StateRow {
  target_key: string
  kind: string
  name: string
  vps_id: string | null
  vps_name: string
  status: string
  code: string
  level: string
  message: string
  detail: string
  days_left: number | null
  since: string
  updated_at: string
}

interface Draft {
  key: string
  kind: MonitoringKind
  name: string
  vpsId: string
  vpsName: string
  status: MonitoringHealth
  code: string
  level: '' | 'warn' | 'error'
  title: string
  message: string
  detail: string
  daysLeft: number | null
  dedupKey?: string
}

const KIND_ORDER: Record<MonitoringKind, number> = { service: 0, site: 1, certificate: 2, backup: 3 }
const STATUS_ORDER: Record<MonitoringHealth, number> = { alert: 0, unknown: 1, ok: 2 }
const RESOLVED_LABEL: Record<MonitoringKind, string> = {
  service: 'Service',
  site: 'Site',
  certificate: 'Certificat',
  backup: 'Sauvegarde'
}

function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? 'Erreur inconnue')
  return message.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Erreur inconnue'
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Probes a single HTTP(S) URL without following redirects. Any status below 500 counts as reachable. */
export function probeHttpUrl(url: string, timeoutMs = 8000): Promise<{ statusCode: number; error: string }> {
  return new Promise((resolve) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      resolve({ statusCode: 0, error: 'URL invalide' })
      return
    }
    let settled = false
    const done = (result: { statusCode: number; error: string }): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const onResponse = (res: http.IncomingMessage): void => {
      res.resume()
      res.on('error', () => undefined)
      done({ statusCode: res.statusCode ?? 0, error: '' })
    }
    const options: http.RequestOptions = {
      method: 'GET',
      timeout: Math.max(500, timeoutMs),
      headers: { 'User-Agent': 'NX-Utilitaire-Monitor/1.0', Accept: '*/*' }
    }
    const req =
      parsed.protocol === 'https:'
        ? https.request(
            parsed,
            {
              ...options,
              rejectUnauthorized: false,
              ...(isIP(parsed.hostname) === 0 ? { servername: parsed.hostname } : {})
            },
            onResponse
          )
        : http.request(parsed, options, onResponse)
    req.on('timeout', () => {
      req.destroy(new Error('Délai dépassé'))
    })
    req.on('error', (err: Error) => done({ statusCode: 0, error: err.message || 'Erreur réseau' }))
    req.end()
  })
}

/** Checks a site externally: HTTPS first, then HTTP when HTTPS fails or returns a 5xx error. */
export async function probeSite(
  domain: string,
  timeoutMs = 8000
): Promise<SiteProbeSnapshot> {
  const attempts: string[] = []
  for (const scheme of ['https', 'http'] as const) {
    const url = `${scheme}://${domain}/`
    const res = await probeHttpUrl(url, timeoutMs)
    if (res.error) {
      attempts.push(`${scheme.toUpperCase()} : ${res.error}`)
      continue
    }
    attempts.push(`${scheme.toUpperCase()} ${res.statusCode}`)
    if (res.statusCode > 0 && res.statusCode < 500) {
      return { ok: true, url, statusCode: res.statusCode, detail: `HTTP ${res.statusCode} via ${scheme.toUpperCase()}` }
    }
  }
  return {
    ok: false,
    url: `https://${domain}/`,
    statusCode: 0,
    detail: attempts.join(' ; ').slice(0, 300) || 'Aucune réponse'
  }
}

const defaultDeps: MonitoringDeps = {
  listServiceStatuses: async () => {
    const services = await listServices()
    return services.map((s) => ({
      installationId: s.installationId,
      softwareName: s.softwareName,
      vpsId: s.vpsId,
      vpsName: s.vpsName,
      status: s.status,
      detail: s.detail
    }))
  },
  probeSite: (domain) => probeSite(domain),
  checkCertificate: (domain) => checkCert(domain)
}

interface SiteEntry {
  name: string
  vpsId: string
  vpsName: string
}

function domainFromUrl(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Known sites: registered domains plus domains used by installed services (deduplicated by name). */
function collectSites(): SiteEntry[] {
  const map = new Map<string, SiteEntry>()
  for (const d of listDomains()) {
    const name = d.name.toLowerCase()
    if (!map.has(name)) map.set(name, { name, vpsId: d.vpsId, vpsName: d.vpsName })
  }
  const installed = all<{
    vps_id: string
    vps_name: string
    meta_json: string
    public_params_json: string
    result_json: string
  }>("SELECT vps_id, vps_name, meta_json, public_params_json, result_json FROM installations WHERE status = 'success' AND simulation = 0")
  for (const row of installed) {
    const meta = parseJson<{ uninstalled?: boolean }>(row.meta_json, {})
    if (meta.uninstalled) continue
    const publicParams = parseJson<{ domain?: string }>(row.public_params_json, {})
    const result = parseJson<{ url?: string; adminUrl?: string }>(row.result_json, {})
    const candidates = [
      String(publicParams.domain ?? '').trim().toLowerCase(),
      domainFromUrl(String(result.adminUrl ?? '')),
      domainFromUrl(String(result.url ?? ''))
    ]
    for (const name of candidates) {
      if (!name || validateDomain(name) !== null) continue
      if (!map.has(name)) map.set(name, { name, vpsId: row.vps_id, vpsName: row.vps_name })
      break
    }
  }
  return Array.from(map.values())
}

function rowToTarget(r: StateRow): MonitoringTarget {
  const kind: MonitoringKind = isMonitoringKind(r.kind) ? r.kind : 'service'
  const status: MonitoringHealth = r.status === 'ok' || r.status === 'alert' ? r.status : 'unknown'
  const level: '' | 'warn' | 'error' = r.level === 'warn' ? 'warn' : r.level === 'error' ? 'error' : ''
  return {
    key: r.target_key,
    kind,
    name: r.name,
    vpsId: r.vps_id ?? '',
    vpsName: r.vps_name,
    status,
    code: r.code,
    level,
    message: r.message,
    detail: r.detail,
    ...(typeof r.days_left === 'number' ? { daysLeft: r.days_left } : {}),
    since: r.since,
    updatedAt: r.updated_at
  }
}

let runningPromise: Promise<MonitoringStatus> | null = null
let timer: NodeJS.Timeout | null = null

function readLastRunAt(): string {
  return get<{ value: string }>("SELECT value FROM monitoring_meta WHERE key = 'last_run_at'")?.value ?? ''
}

function writeLastRunAt(iso: string): void {
  run("INSERT INTO monitoring_meta (key, value) VALUES ('last_run_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [iso])
}

function nextRunAtFor(settings: ReturnType<typeof getSettings>, lastRunAt: string): string {
  if (!settings.monitoringEnabled || !lastRunAt) return ''
  const base = new Date(lastRunAt).getTime()
  if (!Number.isFinite(base)) return ''
  return new Date(base + settings.monitoringIntervalMin * 60_000).toISOString()
}

export function getMonitoringStatus(): MonitoringStatus {
  const settings = getSettings()
  const lastRunAt = readLastRunAt()
  const targets = all<StateRow>('SELECT * FROM monitoring_state')
    .map(rowToTarget)
    .sort((a, b) => {
      const kindDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
      if (kindDiff !== 0) return kindDiff
      const statusDiff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
      if (statusDiff !== 0) return statusDiff
      return a.name.localeCompare(b.name, 'fr')
    })
  const notifications = listNotifications(50)
  const unreadCount = countUnreadNotifications()
  return {
    enabled: settings.monitoringEnabled,
    intervalMinutes: settings.monitoringIntervalMin,
    certExpiryDays: settings.certExpiryDays,
    running: Boolean(runningPromise),
    lastRunAt,
    nextRunAt: nextRunAtFor(settings, lastRunAt),
    targets,
    notifications,
    unreadCount
  }
}

function collectBackupDrafts(drafts: Draft[]): void {
  const schedules = all<{
    id: string
    label: string
    vps_id: string
    vps_name: string
    last_run_at: string
    last_status: string
    last_error: string
  }>(
    `SELECT s.id, s.label, s.vps_id, COALESCE(v.name, s.vps_name) AS vps_name, s.last_run_at, s.last_status, s.last_error
     FROM backup_schedules s LEFT JOIN vps v ON v.id = s.vps_id WHERE s.enabled = 1`
  )
  for (const s of schedules) {
    const base = {
      key: `backup:${s.id}`,
      kind: 'backup' as const,
      name: s.label,
      vpsId: s.vps_id,
      vpsName: s.vps_name,
      daysLeft: null
    }
    if (s.last_status === 'failed') {
      const detail = s.last_error ? errorMessage(s.last_error) : ''
      drafts.push({
        ...base,
        status: 'alert',
        code: `failed:${s.last_run_at || 'unknown'}`,
        level: 'error',
        title: 'Sauvegarde en échec',
        message: `La sauvegarde planifiée « ${s.label} » a échoué sur « ${s.vps_name} »${detail ? ` : ${detail}` : ''}.`,
        detail: s.last_run_at ? `Dernière tentative : ${s.last_run_at}` : '',
        dedupKey: backupScheduleNotificationKey(s.id, s.last_run_at)
      })
    } else if (s.last_status === 'success') {
      drafts.push({
        ...base,
        status: 'ok',
        code: 'success',
        level: '',
        title: '',
        message: `La dernière sauvegarde planifiée « ${s.label} » a réussi sur « ${s.vps_name} ».`,
        detail: s.last_run_at ? `Dernière exécution : ${s.last_run_at}` : ''
      })
    } else {
      drafts.push({
        ...base,
        status: 'unknown',
        code: 'pending',
        level: '',
        title: '',
        message: `Aucune exécution enregistrée pour la sauvegarde planifiée « ${s.label} » sur « ${s.vps_name} ».`,
        detail: ''
      })
    }
  }

  const failedBackups = all<{ id: string; vps_id: string; vps_name: string; label: string; note: string; created_at: string; failed_at: string }>(
    "SELECT id, vps_id, vps_name, label, note, created_at, failed_at FROM backups WHERE status = 'failed'"
  )
  for (const b of failedBackups) {
    const detail = errorMessage(b.note || 'Échec de la sauvegarde')
    const failureStamp = b.failed_at || b.created_at
    drafts.push({
      key: `backup-record:${b.id}`,
      kind: 'backup',
      name: b.label,
      vpsId: b.vps_id,
      vpsName: b.vps_name,
      status: 'alert',
      code: `failed:${failureStamp}`,
      level: 'error',
      title: 'Sauvegarde en échec',
      message: `La sauvegarde « ${b.label} » est en échec sur « ${b.vps_name} » : ${detail}.`,
      detail: `Créée le ${b.created_at}`,
      daysLeft: null,
      dedupKey: backupRecordNotificationKey(b.id, failureStamp)
    })
  }
}

/** Evaluates one known site and its TLS certificate (site probe and certificate check run together). */
async function checkSiteDrafts(
  site: SiteEntry,
  now: Date,
  settings: ReturnType<typeof getSettings>,
  deps: MonitoringDeps
): Promise<Draft[]> {
  const drafts: Draft[] = []
  const probePromise = deps.probeSite(site.name).then(
    (probe): { value: SiteProbeSnapshot | null; error: string } => ({ value: probe, error: '' }),
    (err: unknown): { value: SiteProbeSnapshot | null; error: string } => ({ value: null, error: errorMessage(err) })
  )
  const certPromise = deps.checkCertificate(site.name).then(
    (cert): { value: CertInfo | null; error: string } => ({ value: cert, error: '' }),
    (err: unknown): { value: CertInfo | null; error: string } => ({ value: null, error: errorMessage(err) })
  )
  const [probeResult, certResult] = await Promise.all([probePromise, certPromise])
  const probe: SiteProbeSnapshot = probeResult.value ?? {
    ok: false,
    url: `https://${site.name}/`,
    statusCode: 0,
    detail: probeResult.error
  }
  const siteBase = {
    key: `site:${site.name}`,
    kind: 'site' as const,
    name: site.name,
    vpsId: site.vpsId,
    vpsName: site.vpsName,
    daysLeft: null
  }
  if (probe.ok) {
    drafts.push({
      ...siteBase,
      status: 'ok',
      code: 'up',
      level: '',
      title: '',
      message: `Le site ${site.name} est disponible (${probe.detail}).`,
      detail: probe.url
    })
  } else {
    drafts.push({
      ...siteBase,
      status: 'alert',
      code: 'down',
      level: 'error',
      title: 'Site indisponible',
      message: `Le site ${site.name} ne répond pas${probe.detail ? ` (${probe.detail})` : ''}.`,
      detail: probe.url
    })
  }

  const certBase = {
    key: `certificate:${site.name}`,
    kind: 'certificate' as const,
    name: site.name,
    vpsId: site.vpsId,
    vpsName: site.vpsName
  }
  const unknownCert = (message: string): void => {
    drafts.push({ ...certBase, status: 'unknown', code: 'unknown', level: '', title: '', message, detail: '', daysLeft: null })
  }
  const cert = certResult.value
  if (!cert || !cert.reachable || !cert.validTo) {
    const reason = cert?.message ? ` : ${cert.message}` : certResult.error ? ` : ${certResult.error}` : ''
    unknownCert(`Certificat TLS non vérifié pour ${site.name}${reason}.`)
    return drafts
  }
  const validToMs = new Date(cert.validTo).getTime()
  if (!Number.isFinite(validToMs)) {
    unknownCert(`Certificat TLS non vérifié pour ${site.name} : date d’expiration illisible.`)
    return drafts
  }
  const detail = `Expire le ${cert.validTo.slice(0, 10)}${cert.issuer ? ` · ${cert.issuer}` : ''}`
  const diffMs = validToMs - now.getTime()
  if (diffMs <= 0) {
    const expiredDays = Math.floor(Math.abs(diffMs) / 86400000)
    drafts.push({
      ...certBase,
      status: 'alert',
      code: 'expired',
      level: 'error',
      title: 'Certificat expiré',
      message: `Le certificat de ${site.name} est expiré depuis ${expiredDays} jour(s).`,
      detail,
      daysLeft: -expiredDays
    })
  } else {
    const days = Math.ceil(diffMs / 86400000)
    if (days <= settings.certExpiryDays) {
      drafts.push({
        ...certBase,
        status: 'alert',
        code: 'expiring',
        level: 'warn',
        title: 'Certificat proche de l’expiration',
        message: `Le certificat de ${site.name} expire dans ${days} jour(s) (seuil d’alerte : ${settings.certExpiryDays} jours).`,
        detail,
        daysLeft: days
      })
    } else {
      drafts.push({
        ...certBase,
        status: 'ok',
        code: 'valid',
        level: '',
        title: '',
        message: `Certificat valide pour ${site.name} (${days} jour(s) restants).`,
        detail,
        daysLeft: days
      })
    }
  }
  return drafts
}

async function executeMonitoringCheck(options: {
  now?: Date
  deps?: Partial<MonitoringDeps>
  force?: boolean
}): Promise<MonitoringStatus> {
  const now = options.now ?? new Date()
  const nowIso = now.toISOString()
  const settings = getSettings()
  const deps: MonitoringDeps = { ...defaultDeps, ...options.deps }
  const previous = new Map(all<StateRow>('SELECT * FROM monitoring_state').map((r) => [r.target_key, r]))
  const drafts: Draft[] = []

  // 1. Installed services (systemd units or Docker Compose stacks).
  let servicesCollected = true
  try {
    const services = await deps.listServiceStatuses()
    for (const s of services) {
      const base = {
        key: `service:${s.installationId}`,
        kind: 'service' as const,
        name: s.softwareName,
        vpsId: s.vpsId,
        vpsName: s.vpsName,
        detail: s.detail || '',
        daysLeft: null
      }
      if (s.status === 'stopped') {
        drafts.push({
          ...base,
          status: 'alert',
          code: 'stopped',
          level: 'error',
          title: 'Service arrêté',
          message: `Le service ${s.softwareName} est arrêté sur « ${s.vpsName} ».`
        })
      } else if (s.status === 'partial') {
        drafts.push({
          ...base,
          status: 'alert',
          code: 'partial',
          level: 'warn',
          title: 'Service partiellement arrêté',
          message: `Le service ${s.softwareName} est partiellement arrêté sur « ${s.vpsName} ».`
        })
      } else if (s.status === 'running') {
        drafts.push({
          ...base,
          status: 'ok',
          code: 'running',
          level: '',
          title: '',
          message: `Le service ${s.softwareName} est actif sur « ${s.vpsName} ».`
        })
      } else {
        drafts.push({
          ...base,
          status: 'unknown',
          code: 'unknown',
          level: '',
          title: '',
          message: `État du service ${s.softwareName} indisponible sur « ${s.vpsName} ».`
        })
      }
    }
  } catch {
    // A failing service check must not wipe the previous service states or block other checks.
    servicesCollected = false
  }

  // 2. Sites and TLS certificates (checked in parallel).
  const siteDrafts = await Promise.all(collectSites().map((site) => checkSiteDrafts(site, now, settings, deps)))
  drafts.push(...siteDrafts.flat())

  // 3. Backups: enabled schedules and failed backup records.
  collectBackupDrafts(drafts)

  // 4. Compare with previous states: notify on new alerts and log recoveries.
  const states: StateRow[] = []
  for (const d of drafts) {
    const prev = previous.get(d.key)
    const sameState = Boolean(prev && prev.status === d.status && prev.code === d.code)
    const since = sameState && prev?.since ? prev.since : nowIso
    const wasAlert = prev?.status === 'alert'
    const isAlert = d.status === 'alert'
    if (isAlert && !(wasAlert && prev?.code === d.code)) {
      const dedupKey = d.dedupKey ?? `${d.key}:${nowIso}`
      const created = createNotification({
        kind: d.kind,
        level: d.level === 'warn' ? 'warn' : 'error',
        title: d.title,
        message: d.message,
        targetKey: d.key,
        vpsId: d.vpsId || null,
        vpsName: d.vpsName,
        dedupKey
      })
      if (created) {
        addActivity('monitoring', d.level === 'warn' ? 'warn' : 'error', `${d.title} : ${d.message}`, d.vpsId || null, d.vpsName)
      }
    } else if (!isAlert && wasAlert) {
      // Release the old dedup keys so a later failure of the same target can notify again.
      run("UPDATE notifications SET dedup_key = dedup_key || ? WHERE target_key = ? AND dedup_key <> ''", [`:resolved:${nowIso}`, d.key])
      addActivity(
        'monitoring',
        'success',
        `${RESOLVED_LABEL[d.kind]} rétabli : ${d.name}${d.vpsName ? ` sur « ${d.vpsName} »` : ''}.`,
        d.vpsId || null,
        d.vpsName
      )
      emitEvent({ type: 'activity' })
    }
    states.push({
      target_key: d.key,
      kind: d.kind,
      name: d.name,
      vps_id: d.vpsId || null,
      vps_name: d.vpsName,
      status: d.status,
      code: d.code,
      level: d.level,
      message: d.message,
      detail: d.detail,
      days_left: d.daysLeft,
      since,
      updated_at: nowIso
    })
  }
  if (!servicesCollected) {
    // Keep the last known service states when the service collection failed.
    const present = new Set(states.map((s) => s.target_key))
    for (const prev of previous.values()) {
      if (prev.kind === 'service' && !present.has(prev.target_key)) states.push(prev)
    }
  }
  run('DELETE FROM monitoring_state')
  for (const s of states) {
    run(
      `INSERT INTO monitoring_state (target_key, kind, name, vps_id, vps_name, status, code, level, message, detail, days_left, since, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        s.target_key,
        s.kind,
        s.name,
        s.vps_id,
        s.vps_name,
        s.status,
        s.code,
        s.level,
        s.message,
        s.detail,
        s.days_left,
        s.since,
        s.updated_at
      ]
    )
  }
  writeLastRunAt(nowIso)
  flush()
  // The check is finished: the returned snapshot must not report itself as running.
  return { ...getMonitoringStatus(), running: false }
}

/** Runs a monitoring check now. A forced check also works when automatic monitoring is disabled. */
export function runMonitoringCheck(options: { now?: Date; deps?: Partial<MonitoringDeps>; force?: boolean } = {}): Promise<MonitoringStatus> {
  if (runningPromise) return runningPromise
  const settings = getSettings()
  if (!settings.monitoringEnabled && !options.force) return Promise.resolve(getMonitoringStatus())
  const task = executeMonitoringCheck(options).finally(() => {
    runningPromise = null
  })
  runningPromise = task
  return task
}

export function runMonitoringNow(): Promise<MonitoringStatus> {
  return runMonitoringCheck({ force: true })
}

/** Runs a check only when monitoring is enabled and the configured interval has elapsed. */
export async function runDueMonitoringCheck(now: Date = new Date()): Promise<boolean> {
  const settings = getSettings()
  if (!settings.monitoringEnabled || runningPromise) return false
  const lastRunAt = readLastRunAt()
  if (lastRunAt) {
    const elapsed = now.getTime() - new Date(lastRunAt).getTime()
    if (elapsed >= 0 && elapsed < settings.monitoringIntervalMin * 60_000) return false
  }
  await runMonitoringCheck({ now })
  return true
}

export function markNotificationsRead(id?: string | null): MonitoringStatus {
  markNotificationRows(id)
  return getMonitoringStatus()
}

export function startMonitoringScheduler(intervalMs = 60_000): void {
  if (timer) return
  const safeTick = (): void => {
    void runDueMonitoringCheck().catch(() => undefined)
  }
  safeTick()
  timer = setInterval(safeTick, Math.max(1000, intervalMs))
  timer.unref?.()
}

export function stopMonitoringScheduler(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

export function isMonitoringBusy(): boolean {
  return Boolean(runningPromise)
}

export async function waitForMonitoringIdle(timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + Math.max(0, timeoutMs)
  while (runningPromise && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

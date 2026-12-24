import { all, get, run, flush } from '../database/db'
import { decryptSecret } from '../security/secretStore'
import { Redactor, collectSecrets } from '../security/redact'
import { addActivity, audit } from '../security/audit'
import { emitEvent } from '../ipc/events'
import { addLog, getInstallationRow, runAdhocSteps, type InstallationRow } from '../deployment/engine'
import { getInstaller } from '../deployment/registry'
import { composeUpdateSteps } from '../deployment/installerKit'
import { getVps, getVpsCredentials } from '../ssh/vpsService'
import { execVps } from '../ssh/scriptRunner'
import { compareVersions } from '../updates/versionService'
import { secretFieldKeys, shellSingleQuote } from '@shared/validators'
import { SOFTWARE_BY_ID } from '@shared/catalog'
import type { InstallerContext, InstallerModule, PlanStep } from '@shared/interfaces/installer'
import type { InstallerMeta, InstallerResultSummary, ServiceInfo, ServiceStatus, ServiceUpdateKind, Vps } from '@shared/types'

// Native installers expose uninstall() only when supported; Docker stacks also require their stored metadata.
function canUninstall(meta: InstallerMeta, installer: InstallerModule | null): boolean {
  if (!installer?.uninstall) return false
  if (meta.composeDir) return Boolean(meta.uninstallable)
  return true
}

function normalizedVersion(version: string | undefined): string {
  return (version ?? '').trim().replace(/^v/i, '')
}

function hasNewerVersion(installed: string | undefined, latest: string | undefined): boolean {
  const a = normalizedVersion(installed)
  const b = normalizedVersion(latest)
  return /^\d+\.\d+/.test(a) && /^\d+\.\d+/.test(b) && compareVersions(a, b) < 0
}

// Compose stacks excluded from one-click image updates: Silo uses an immutable pinned release,
// FeatherPanel's official Compose file is downloaded (pull would not refresh it), and
// Nextcloud/GitLab can require major-version upgrade steps and a backup.
const IMAGE_UPDATE_EXCLUDED = new Set(['featherpanel', 'gitlab', 'nextcloud', 'silo'])

// Dedicated update() steps exist only for supported native services; other Docker Compose stacks
// can pull their latest images for the existing tags.
function serviceUpdateKind(meta: InstallerMeta, installer: InstallerModule | null): ServiceUpdateKind {
  if (installer?.update) return 'version'
  if (meta.composeDir && meta.uninstallable && installer && !IMAGE_UPDATE_EXCLUDED.has(installer.id)) return 'image'
  return 'none'
}

const activeServiceOps = new Set<string>()

function acquireServiceOp(installationId: string): void {
  if (activeServiceOps.has(installationId)) throw new Error('Une opération est déjà en cours sur ce service.')
  activeServiceOps.add(installationId)
}

function makeServiceCtx(vps: Vps, params: Record<string, string>, version: string, exec: InstallerContext['exec'], fromVersion?: string): InstallerContext {
  return {
    vps: { id: vps.id, name: vps.name, host: vps.host, port: vps.port, username: vps.username, domain: params.domain || vps.domain || '' },
    params,
    version,
    ...(fromVersion ? { fromVersion } : {}),
    isSimulation: false,
    exec
  }
}

function unavailableExec(): Promise<never> {
  return Promise.reject(new Error('Exécution distante indisponible à cette étape.'))
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function serviceRows(): (InstallationRow & { meta: InstallerMeta; result: InstallerResultSummary; publicParams: Record<string, string> })[] {
  return all<InstallationRow>("SELECT * FROM installations WHERE status = 'success' AND simulation = 0 ORDER BY finished_at DESC")
    .map((row) => ({
      ...row,
      meta: parseJson<InstallerMeta>(row.meta_json, {}),
      result: parseJson<InstallerResultSummary>(row.result_json, {}),
      publicParams: parseJson<Record<string, string>>(row.public_params_json, {})
    }))
    .filter((row) => !row.meta.uninstalled)
}

function baseServiceInfo(row: InstallationRow & { meta: InstallerMeta; result: InstallerResultSummary; publicParams: Record<string, string> }): ServiceInfo {
  const isDocker = Boolean(row.meta.composeDir)
  const installer = (() => {
    try {
      return getInstaller(row.installer_id)
    } catch {
      return null
    }
  })()
  const updateKind = serviceUpdateKind(row.meta, installer)
  return {
    installationId: row.id,
    softwareId: row.software_id,
    softwareName: row.software_name,
    vpsId: row.vps_id,
    vpsName: row.vps_name,
    version: row.version,
    domain: row.publicParams.domain ?? '',
    adminUrl: row.result.adminUrl ?? row.result.url ?? '',
    status: 'unknown',
    detail: '',
    installedAt: row.finished_at ?? row.created_at,
    type: isDocker ? 'docker' : 'systemd',
    uninstallable: canUninstall(row.meta, installer),
    updatable: updateKind !== 'none',
    updateKind,
    ...(row.meta.updatedAt ? { updatedAt: row.meta.updatedAt } : {})
  }
}

function parseUnits(text: string): ServiceStatus {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length === 0) return 'unknown'
  const active = lines.filter((l) => l === 'active').length
  if (active === lines.length) return 'running'
  if (active === 0) return 'stopped'
  return 'partial'
}

async function liveStatus(row: InstallationRow & { meta: InstallerMeta }): Promise<{ status: ServiceStatus; detail: string }> {
  try {
    if (row.meta.composeDir) {
      const dir = row.meta.composeDir
      const res = await execVps(
        row.vps_id,
        `docker compose --project-directory ${shellSingleQuote(dir)} -f ${shellSingleQuote(`${dir}/docker-compose.yml`)} ps --format '{{.Name}} {{.State}}' 2>&1 || true`,
        { sudo: true, timeoutMs: 30000 }
      )
      const lines = res.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^no configuration file provided|^compose file .* is invalid|^open |^permission denied/i.test(l))
      const running = lines.filter((l) => /running/i.test(l)).length
      const state: ServiceStatus = running === 0 ? 'stopped' : running === lines.length ? 'running' : 'partial'
      return { status: state, detail: lines.length ? lines.join(' ; ') : 'Aucun conteneur trouvé.' }
    }
    const units = row.meta.units ?? []
    if (units.length === 0) return { status: 'unknown', detail: 'Aucune unité système enregistrée.' }
    const res = await execVps(row.vps_id, `systemctl is-active ${units.map((u) => shellSingleQuote(u)).join(' ')} 2>&1 || true`, { timeoutMs: 20000 })
    const state = parseUnits(res.stdout)
    return { status: state, detail: `${units.join(', ')} : ${res.stdout.trim().replace(/\n/g, ', ')}` }
  } catch (err) {
    return { status: 'unknown', detail: err instanceof Error ? err.message : String(err) }
  }
}

export async function listServices(): Promise<ServiceInfo[]> {
  const rows = serviceRows()
  const out: ServiceInfo[] = []
  for (const row of rows) {
    const info = baseServiceInfo(row)
    const live = await liveStatus(row)
    info.status = live.status
    info.detail = live.detail
    if (info.type === 'systemd' || info.type === 'docker') {
      // Show detected runtime version when available in the installation result.
      info.installedVersion = row.result.version ?? row.version
    }
    out.push(info)
  }
  return out
}

export async function getServiceStatus(installationId: string): Promise<ServiceInfo> {
  const row = getInstallationRow(installationId)
  if (row.status !== 'success' || row.simulation) throw new Error('Ce service n’est pas installé (installation non réussie).')
  const parsed = serviceRows().find((r) => r.id === installationId)
  if (!parsed) throw new Error('Service introuvable (peut-être désinstallé).')
  const info = baseServiceInfo(parsed)
  info.installedVersion = parsed.result.version ?? parsed.version
  const live = await liveStatus(parsed)
  info.status = live.status
  info.detail = live.detail
  return info
}

export async function serviceAction(installationId: string, action: 'start' | 'stop' | 'restart'): Promise<ServiceInfo> {
  if (!['start', 'stop', 'restart'].includes(action)) throw new Error('Action invalide.')
  if (activeServiceOps.has(installationId)) throw new Error('Une opération est déjà en cours sur ce service.')
  const parsed = serviceRows().find((r) => r.id === installationId)
  if (!parsed) throw new Error('Service introuvable ou désinstallé.')
  if (parsed.meta.composeDir) {
    const dir = parsed.meta.composeDir
    const res = await execVps(
      parsed.vps_id,
      `docker compose --project-directory ${shellSingleQuote(dir)} -f ${shellSingleQuote(`${dir}/docker-compose.yml`)} ${action}`,
      { sudo: true, timeoutMs: 120000 }
    )
    if (res.code !== 0) throw new Error(`Action ${action} échouée : ${(res.stderr || res.stdout).trim().slice(0, 400)}`)
  } else {
    const units = parsed.meta.units ?? []
    if (units.length === 0) throw new Error('Aucune unité système associée à ce service.')
    const res = await execVps(parsed.vps_id, `systemctl ${action} ${units.map((u) => shellSingleQuote(u)).join(' ')}`, { sudo: true, timeoutMs: 60000 })
    if (res.code !== 0) throw new Error(`Action ${action} échouée : ${(res.stderr || res.stdout).trim().slice(0, 400)}`)
  }
  const labels: Record<string, string> = { start: 'Démarrage', stop: 'Arrêt', restart: 'Redémarrage' }
  addActivity('service', 'info', `${labels[action]} du service ${parsed.software_name} sur « ${parsed.vps_name} »`, parsed.vps_id, parsed.vps_name)
  audit('service.action', `${labels[action]} de ${parsed.software_name} sur ${parsed.vps_name}`)
  emitEvent({ type: 'activity' })
  flush()
  return getServiceStatus(installationId)
}

export async function getServiceLogs(installationId: string): Promise<string> {
  const row = getInstallationRow(installationId)
  const meta = parseJson<InstallerMeta>(row.meta_json, {})
  const redactor = new Redactor()
  try {
    const installer = getInstaller(row.installer_id)
    const params = JSON.parse(decryptSecret(row.params_enc) || '{}') as Record<string, string>
    redactor.addAll(collectSecrets(params, secretFieldKeys(installer.fields)))
    const creds = getVpsCredentials(row.vps_id)
    redactor.addAll([creds.password, creds.privateKey, creds.passphrase, creds.sudoPassword])
  } catch {
    // ignore redaction setup errors
  }
  let res
  if (meta.composeDir) {
    const dir = meta.composeDir
    res = await execVps(
      row.vps_id,
      `docker compose --project-directory ${shellSingleQuote(dir)} -f ${shellSingleQuote(`${dir}/docker-compose.yml`)} logs --tail=150 --no-color 2>&1`,
      { sudo: true, timeoutMs: 30000 }
    )
  } else {
    const units = meta.units ?? []
    if (!units.length) throw new Error('Aucune unité système associée à ce service.')
    res = await execVps(row.vps_id, `journalctl ${units.map((u) => `-u ${shellSingleQuote(u)}`).join(' ')} -n 150 --no-pager 2>&1`, { sudo: true, timeoutMs: 30000 })
  }
  const text = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim()
  return redactor.redact(text).slice(0, 30000) || 'Aucun journal disponible.'
}

export async function uninstallService(installationId: string): Promise<void> {
  acquireServiceOp(installationId)
  try {
    await uninstallServiceUnlocked(installationId)
  } finally {
    activeServiceOps.delete(installationId)
  }
}

async function uninstallServiceUnlocked(installationId: string): Promise<void> {
  const row = getInstallationRow(installationId)
  if (row.status !== 'success' || row.simulation) throw new Error('Ce service n’est pas installé (installation non réussie).')
  const meta = parseJson<InstallerMeta>(row.meta_json, {})
  if (meta.uninstalled) throw new Error('Ce service est déjà désinstallé.')
  const installer = getInstaller(row.installer_id)
  if (!installer.uninstall || !canUninstall(meta, installer)) {
    throw new Error('La désinstallation n’est pas prise en charge pour ce logiciel (base de données ou service partagé).')
  }
  const params = parseJson<Record<string, string>>(decryptSecret(row.params_enc) || '{}', {})
  const publicParams = parseJson<Record<string, string>>(row.public_params_json, {})
  const mergedParams = { ...params, ...publicParams }
  const ctx = {
    vps: { id: row.vps_id, name: row.vps_name, host: '', port: 22, username: '', domain: mergedParams.domain ?? '' },
    params: mergedParams,
    version: row.version,
    isSimulation: false,
    exec: async () => {
      throw new Error('Non utilisé pour la désinstallation.')
    }
  } satisfies InstallerContext
  const steps = await installer.uninstall(ctx)
  if (!steps.length) throw new Error('Aucune étape de désinstallation définie.')
  await runAdhocSteps(installationId, steps, 'Désinstallation')
  meta.uninstalled = true
  meta.uninstalledAt = new Date().toISOString()
  run('UPDATE installations SET meta_json = ? WHERE id = ?', [JSON.stringify(meta), installationId])
  addActivity('service', 'warn', `Service ${row.software_name} désinstallé de « ${row.vps_name} »`, row.vps_id, row.vps_name)
  audit('service.uninstall', `${row.software_name} désinstallé de ${row.vps_name}`)
  emitEvent({ type: 'activity' })
  flush()
}

export async function updateService(installationId: string): Promise<ServiceInfo> {
  acquireServiceOp(installationId)
  try {
    return await updateServiceUnlocked(installationId)
  } finally {
    activeServiceOps.delete(installationId)
  }
}

async function updateServiceUnlocked(installationId: string): Promise<ServiceInfo> {
  const row = serviceRows().find((r) => r.id === installationId)
  if (!row) throw new Error('Service introuvable ou désinstallé.')
  const installer = getInstaller(row.installer_id)
  const kind = serviceUpdateKind(row.meta, installer)
  if (kind === 'none') {
    throw new Error('La mise à jour n’est pas prise en charge pour ce logiciel (base de données, paquet système ou Docker).')
  }
  const params = parseJson<Record<string, string>>(decryptSecret(row.params_enc) || '{}', {})
  const mergedParams = { ...params, ...row.publicParams }
  let targetVersion = row.version
  let steps: PlanStep[]
  let vps: Vps | null = null
  const installed = row.result.version ?? row.version
  if (kind === 'version') {
    if (!installer.update) throw new Error('La mise à jour n’est pas prise en charge pour ce logiciel.')
    const versions = await installer.getAvailableVersions()
    const latest = versions[0]?.value
    if (!latest) throw new Error('Aucune version officielle disponible pour ce logiciel.')
    if (!hasNewerVersion(installed, latest)) throw new Error(`Ce service est déjà à jour (version ${installed}).`)
    targetVersion = latest
    vps = getVps(row.vps_id)
    const ctx = makeServiceCtx(vps, mergedParams, targetVersion, unavailableExec, installed)
    steps = await installer.update(ctx)
  } else {
    const dir = row.meta.composeDir
    if (!dir) throw new Error('Répertoire de la pile Docker introuvable.')
    steps = composeUpdateSteps(dir)
  }
  if (!steps.length) throw new Error('Aucune étape de mise à jour définie.')
  await runAdhocSteps(installationId, steps, 'Mise à jour')

  const now = new Date().toISOString()
  const nextMeta: InstallerMeta = { ...row.meta, updatedAt: now }
  if (kind === 'version' && installer.update) {
    const activeVps = vps ?? getVps(row.vps_id)
    const verifyCtx = makeServiceCtx(activeVps, mergedParams, targetVersion, (command, opts) =>
      execVps(row.vps_id, command, { sudo: opts?.sudo ?? true, timeoutMs: opts?.timeoutMs })
    )
    const verify = await installer.verifyInstallation(verifyCtx)
    if (!verify.ok) {
      const detail = verify.checks
        .filter((c) => c.status !== 'ok')
        .map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ''}`)
        .join(' ; ')
      const message = `Vérification après mise à jour échouée : ${detail || 'le service ne répond pas comme attendu.'}`
      addLog(installationId, 'error', message, 'update-verify', 'Vérification après mise à jour')
      flush()
      throw new Error(message)
    }
    const actual = verify.version ?? targetVersion
    nextMeta.result = { ...(row.meta.result ?? {}), version: actual }
    run('UPDATE installations SET version = ?, result_json = ?, meta_json = ? WHERE id = ?', [
      targetVersion,
      JSON.stringify({ ...row.result, version: actual }),
      JSON.stringify(nextMeta),
      installationId
    ])
    addActivity('service', 'success', `${row.software_name} mis à jour (${installed} → ${targetVersion}) sur « ${row.vps_name} »`, row.vps_id, row.vps_name)
    audit('service.update', `${row.software_name} mis à jour de ${installed} à ${targetVersion} sur ${row.vps_name}`)
  } else {
    run('UPDATE installations SET meta_json = ? WHERE id = ?', [JSON.stringify(nextMeta), installationId])
    addActivity('service', 'success', `Images de ${row.software_name} mises à jour sur « ${row.vps_name} »`, row.vps_id, row.vps_name)
    audit('service.update', `Images de ${row.software_name} mises à jour sur ${row.vps_name}`)
  }
  emitEvent({ type: 'activity' })
  flush()
  const info = await getServiceStatus(installationId)
  info.updateAvailable = false
  info.updateError = undefined
  if (kind === 'version') info.latestVersion = info.installedVersion
  return info
}

export async function checkServiceUpdates(): Promise<ServiceInfo[]> {
  const rows = serviceRows()
  const out: ServiceInfo[] = []
  for (const row of rows) {
    const info = baseServiceInfo(row)
    const live = await liveStatus(row)
    info.status = live.status
    info.detail = live.detail
    const installed = row.result.version ?? row.version
    info.installedVersion = installed
    try {
      const installer = getInstaller(row.installer_id)
      const versions = await installer.getAvailableVersions()
      const latest = versions[0]?.value
      info.latestVersion = latest
      info.updateAvailable = hasNewerVersion(installed, latest)
    } catch (err) {
      info.updateError = err instanceof Error ? err.message : String(err)
    }
    out.push(info)
  }
  return out
}

export function getSoftwareCategoryLabel(softwareId: string): string {
  return SOFTWARE_BY_ID[softwareId]?.tag ?? ''
}

import { all, get } from '../database/db'
import { listActivities } from '../security/audit'
import { getAllMetrics, listVps } from '../ssh/vpsService'
import { PANEL_IDS, SOFTWARE_BY_ID } from '@shared/catalog'
import type { DashboardData, DashboardStats, VpsMetrics } from '@shared/types'

let cachedMetrics: VpsMetrics[] = []

export async function refreshMetrics(): Promise<VpsMetrics[]> {
  cachedMetrics = await getAllMetrics()
  return cachedMetrics
}

function aggregate(metrics: VpsMetrics[]): Pick<DashboardStats, 'cpuPercent' | 'ramPercent' | 'diskPercent' | 'ramUsedGb' | 'ramTotalGb' | 'diskUsedGb' | 'diskTotalGb' | 'metricsVpsCount'> {
  const online = metrics.filter((m) => m.online)
  const ramUsed = online.reduce((s, m) => s + m.ramUsedMb, 0)
  const ramTotal = online.reduce((s, m) => s + m.ramTotalMb, 0)
  const diskUsed = online.reduce((s, m) => s + m.diskUsedGb, 0)
  const diskTotal = online.reduce((s, m) => s + m.diskTotalGb, 0)
  const cpu = online.length ? online.reduce((s, m) => s + m.cpuPercent, 0) / online.length : 0
  return {
    cpuPercent: Math.round(cpu),
    ramPercent: ramTotal > 0 ? Math.round((ramUsed / ramTotal) * 100) : 0,
    diskPercent: diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0,
    ramUsedGb: Math.round((ramUsed / 1024) * 10) / 10,
    ramTotalGb: Math.round((ramTotal / 1024) * 10) / 10,
    diskUsedGb: Math.round(diskUsed * 10) / 10,
    diskTotalGb: Math.round(diskTotal * 10) / 10,
    metricsVpsCount: online.length
  }
}

export async function getDashboardData(): Promise<DashboardData> {
  const vps = listVps()
  const metrics = await refreshMetrics()
  // Exclude uninstalled services
  const installed = all<{ software_id: string; meta_json: string }>("SELECT software_id, meta_json FROM installations WHERE status = 'success' AND simulation = 0").filter((r) => {
    try {
      return !(JSON.parse(r.meta_json) as { uninstalled?: boolean }).uninstalled
    } catch {
      return true
    }
  })
  const panelsInstalled = installed.filter((r) => PANEL_IDS.includes(r.software_id)).length
  const servicesInstalled = installed.filter((r) => !PANEL_IDS.includes(r.software_id)).length
  const runningInstallations = get<{ c: number }>("SELECT COUNT(*) AS c FROM installations WHERE status IN ('queued','running')")?.c ?? 0
  const failedInstallations = get<{ c: number }>("SELECT COUNT(*) AS c FROM installations WHERE status = 'failed'")?.c ?? 0
  const agg = aggregate(metrics)
  const stats: DashboardStats = {
    totalVps: vps.length,
    onlineVps: vps.filter((v) => v.status === 'online').length,
    offlineVps: vps.filter((v) => v.status !== 'online').length,
    panelsInstalled,
    servicesInstalled,
    runningInstallations,
    failedInstallations,
    ...agg
  }
  const counts = new Map<string, number>()
  for (const r of installed) counts.set(r.software_id, (counts.get(r.software_id) ?? 0) + 1)
  const installedBySoftware = Array.from(counts.entries())
    .map(([softwareId, count]) => ({ softwareId, name: SOFTWARE_BY_ID[softwareId]?.name ?? softwareId, count }))
    .sort((a, b) => b.count - a.count)
  return {
    stats,
    vps,
    activities: listActivities(15),
    metrics: cachedMetrics,
    installedBySoftware
  }
}

export function getCachedMetrics(): VpsMetrics[] {
  return cachedMetrics
}

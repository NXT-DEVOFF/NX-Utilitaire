import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Activity,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Clock,
  Cpu,
  Globe,
  HardDrive,
  Info,
  LogIn,
  MemoryStick,
  Plus,
  RefreshCw,
  Server,
  TerminalSquare,
  TriangleAlert,
  XCircle
} from 'lucide-react'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Spinner } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { cn, formatTime, timeAgo } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { DashboardData, VpsMetrics } from '@shared/types'
import { SOFTWARE_BY_ID } from '@shared/catalog'

interface HistoryPoint {
  t: string
  cpu: number
  ram: number
  disk: number
}

function aggregate(metrics: VpsMetrics[]): { cpu: number; ram: number; disk: number; ramUsed: number; ramTotal: number; diskUsed: number; diskTotal: number; count: number } {
  const online = metrics.filter((m) => m.online)
  const ramUsed = online.reduce((s, m) => s + m.ramUsedMb, 0)
  const ramTotal = online.reduce((s, m) => s + m.ramTotalMb, 0)
  const diskUsed = online.reduce((s, m) => s + m.diskUsedGb, 0)
  const diskTotal = online.reduce((s, m) => s + m.diskTotalGb, 0)
  const cpu = online.length ? online.reduce((s, m) => s + m.cpuPercent, 0) / online.length : 0
  return {
    cpu: Math.round(cpu),
    ram: ramTotal > 0 ? Math.round((ramUsed / ramTotal) * 100) : 0,
    disk: diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0,
    ramUsed: Math.round((ramUsed / 1024) * 10) / 10,
    ramTotal: Math.round((ramTotal / 1024) * 10) / 10,
    diskUsed: Math.round(diskUsed * 10) / 10,
    diskTotal: Math.round(diskTotal * 10) / 10,
    count: online.length
  }
}

function ActivityIcon({ type, level }: { type: string; level: string }): JSX.Element {
  if (level === 'error') return <XCircle size={15} className="text-rose-400" />
  if (level === 'warn') return <TriangleAlert size={15} className="text-amber-400" />
  if (type === 'connexion') return <LogIn size={15} className="text-ink-muted" />
  if (type === 'installation') return <TerminalSquare size={15} className="text-accent-soft" />
  if (type === 'service') return <Activity size={15} className="text-emerald-400" />
  if (type === 'backup') return <CheckCircle2 size={15} className="text-emerald-400" />
  if (type === 'vps') return <Server size={15} className="text-ink-muted" />
  if (level === 'success') return <CheckCircle2 size={15} className="text-emerald-400" />
  return <Info size={15} className="text-ink-muted" />
}

function StatCard({ label, value, sub, icon, tone, onClick }: { label: string; value: number | string; sub?: string; icon: React.ReactNode; tone: string; onClick?: () => void }): JSX.Element {
  return (
    <button
      onClick={onClick}
      className={cn('card card-hover flex flex-col items-start p-4 text-left', !onClick && 'cursor-default hover:border-line hover:bg-card')}
    >
      <div className="flex w-full items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
        <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg border', tone)}>{icon}</span>
      </div>
      <span className="mt-2.5 text-2xl font-bold tracking-tight text-ink">{value}</span>
      {sub ? <span className="mt-0.5 text-[11px] text-ink-muted">{sub}</span> : null}
    </button>
  )
}

function ResourceCard({ label, value, detail, icon, tone }: { label: string; value: number; detail: string; icon: React.ReactNode; tone: 'primary' | 'muted' | 'green' }): JSX.Element {
  const textTone = tone === 'primary' ? 'text-accent-soft' : tone === 'muted' ? 'text-accent2' : 'text-emerald-400'
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className={cn('flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel', textTone)}>{icon}</span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
            <p className="text-xs text-ink-faint">{detail}</p>
          </div>
        </div>
        <span className="text-2xl font-bold tracking-tight text-ink">{value}%</span>
      </div>
      <ProgressBar value={value} tone={tone} className="mt-4" height={8} />
    </Card>
  )
}

export function Dashboard({ navigate }: PageProps): JSX.Element {
  const [data, setData] = useState<DashboardData | null>(null)
  const [metrics, setMetrics] = useState<VpsMetrics[]>([])
  const [history, setHistory] = useState<HistoryPoint[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const polling = useRef(false)
  const mounted = useRef(true)
  const historyRef = useRef<HistoryPoint[]>([])

  const pushHistory = useCallback((ms: VpsMetrics[]) => {
    const agg = aggregate(ms)
    if (agg.count === 0) return
    const point: HistoryPoint = { t: formatTime(Date.now()), cpu: agg.cpu, ram: agg.ram, disk: agg.disk }
    historyRef.current = [...historyRef.current.slice(-39), point]
    setHistory(historyRef.current)
  }, [])

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true)
      try {
        const d = await window.nx.dashboard.get()
        if (!mounted.current) return
        setData(d)
        setMetrics(d.metrics)
        setError('')
        pushHistory(d.metrics)
      } catch (err) {
        if (mounted.current) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (mounted.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [pushHistory]
  )

  useEffect(() => {
    mounted.current = true
    void load()
    const poll = window.setInterval(async () => {
      if (polling.current) return
      polling.current = true
      try {
        const m = await window.nx.dashboard.metrics()
        if (!mounted.current) return
        setMetrics(m)
        pushHistory(m)
      } catch {
        // keep last metrics
      } finally {
        polling.current = false
      }
    }, 5000)
    let debounce = 0
    const off = window.nx.events.on((ev) => {
      if (ev.type === 'activity') {
        window.clearTimeout(debounce)
        debounce = window.setTimeout(() => {
          void load()
        }, 700)
      }
    })
    return () => {
      mounted.current = false
      window.clearInterval(poll)
      window.clearTimeout(debounce)
      off()
    }
  }, [load, pushHistory])

  if (loading && !data) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-ink-muted">
        <Spinner size={26} />
        <p className="text-sm">Collecte des informations auprès des VPS connectés…</p>
      </div>
    )
  }

  const stats = data?.stats
  const agg = aggregate(metrics)
  const onlineMetrics = metrics.filter((m) => m.online)
  const connectedVps = (data?.vps ?? []).filter((v) => v.status === 'online' || v.status === 'installing')
  const activities = data?.activities ?? []

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Tableau de bord"
        description="Vue d’ensemble en temps réel de votre infrastructure. Les métriques proviennent des VPS réellement connectés en SSH."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />} onClick={() => void load(true)} disabled={refreshing}>
              Actualiser
            </Button>
            <Button icon={<Plus size={16} />} onClick={() => navigate('vps', { add: '1' })}>
              Ajouter un VPS
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">Erreur lors du chargement : {error}</div>
      ) : null}

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
        <StatCard label="VPS totaux" value={stats?.totalVps ?? 0} icon={<Server size={15} />} tone="border-accent/30 bg-accent/10 text-accent-soft" onClick={() => navigate('vps')} />
        <StatCard label="En ligne" value={stats?.onlineVps ?? 0} sub={stats?.onlineVps ? 'SSH opérationnel' : undefined} icon={<CheckCircle2 size={15} />} tone="border-emerald-500/25 bg-emerald-500/10 text-emerald-400" onClick={() => navigate('vps')} />
        <StatCard label="Hors ligne" value={stats?.offlineVps ?? 0} sub={stats?.offlineVps ? 'À vérifier' : 'Tous connectés'} icon={<XCircle size={15} />} tone="border-amber-500/25 bg-amber-500/10 text-amber-400" onClick={() => navigate('vps')} />
        <StatCard label="Panels installés" value={stats?.panelsInstalled ?? 0} icon={<Boxes size={15} />} tone="border-accent2/25 bg-accent2/10 text-accent2" onClick={() => navigate('services')} />
        <StatCard label="Services installés" value={stats?.servicesInstalled ?? 0} icon={<Activity size={15} />} tone="border-accent2/25 bg-accent2/10 text-accent2" onClick={() => navigate('services')} />
        <StatCard label="En cours" value={stats?.runningInstallations ?? 0} sub={stats?.runningInstallations ? 'Déploiement actif' : 'Aucune tâche'} icon={<Clock size={15} />} tone="border-accent/30 bg-accent/10 text-accent-soft" onClick={() => navigate('installations')} />
        <StatCard label="Échecs" value={stats?.failedInstallations ?? 0} sub={stats?.failedInstallations ? 'Voir les journaux' : 'Aucun échec'} icon={<TriangleAlert size={15} />} tone="border-rose-500/25 bg-rose-500/10 text-rose-400" onClick={() => navigate('installations', { filter: 'failed' })} />
      </div>

      {/* Resources */}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <ResourceCard label="Utilisation CPU" value={agg.cpu} detail={agg.count ? `Moyenne sur ${agg.count} VPS connecté(s)` : 'Aucun VPS connecté'} icon={<Cpu size={18} />} tone="primary" />
        <ResourceCard label="Utilisation RAM" value={agg.ram} detail={agg.count ? `${agg.ramUsed} Go utilisés sur ${agg.ramTotal} Go` : 'Aucun VPS connecté'} icon={<MemoryStick size={18} />} tone="muted" />
        <ResourceCard label="Utilisation stockage" value={agg.disk} detail={agg.count ? `${agg.diskUsed} Go utilisés sur ${agg.diskTotal} Go` : 'Aucun VPS connecté'} icon={<HardDrive size={18} />} tone="green" />
      </div>

      {/* Chart + live VPS */}
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="p-5 xl:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">Ressources en temps réel</h2>
              <p className="mt-0.5 text-xs text-ink-muted">Moyenne des VPS connectés, rafraîchie toutes les 5 secondes.</p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-medium text-ink-muted">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-ink" /> CPU</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent2" /> RAM</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Disque</span>
            </div>
          </div>
          {onlineMetrics.length === 0 ? (
            <div className="flex h-[240px] items-center justify-center">
              <EmptyState
                icon={<Activity size={20} />}
                title="Aucun VPS connecté"
                description="Les graphiques s’affichent dès qu’un VPS est en ligne. Ajoutez un VPS puis testez sa connexion SSH."
                action={<Button size="sm" onClick={() => navigate('vps', { add: '1' })}>Ajouter un VPS</Button>}
              />
            </div>
          ) : (
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gCpu" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FAFAFA" stopOpacity={0.26} />
                      <stop offset="100%" stopColor="#FAFAFA" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gRam" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#A1A1AA" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#A1A1AA" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gDisk" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#34D399" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#34D399" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="t" tick={{ fill: '#98989F', fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={40} />
                  <YAxis domain={[0, 100]} tick={{ fill: '#98989F', fontSize: 10 }} tickLine={false} axisLine={false} width={44} tickFormatter={(v) => `${v}%`} />
                  <Tooltip
                    contentStyle={{ background: '#161618', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, fontSize: 12, color: '#FAFAFA' }}
                    labelStyle={{ color: '#98989F' }}
                    formatter={(value: number | string, name: string) => [`${value}%`, name === 'cpu' ? 'CPU' : name === 'ram' ? 'RAM' : 'Disque']}
                  />
                  <Area type="monotone" dataKey="disk" stroke="#34D399" strokeWidth={1.5} fill="url(#gDisk)" isAnimationActive={false} />
                  <Area type="monotone" dataKey="ram" stroke="#A1A1AA" strokeWidth={1.5} fill="url(#gRam)" isAnimationActive={false} />
                  <Area type="monotone" dataKey="cpu" stroke="#FAFAFA" strokeWidth={2} fill="url(#gCpu)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="flex flex-col p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">VPS connectés</h2>
              <p className="mt-0.5 text-xs text-ink-muted">Charge actuelle par serveur</p>
            </div>
            <Badge tone={onlineMetrics.length ? 'green' : 'gray'} dot>
              {onlineMetrics.length} en ligne
            </Badge>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1" style={{ maxHeight: 250 }}>
            {connectedVps.length === 0 ? (
              <p className="rounded-xl border border-dashed border-linehi px-3 py-8 text-center text-xs text-ink-muted">Aucun serveur connecté. Ouvrez la page VPS pour tester vos connexions.</p>
            ) : (
              connectedVps.map((v) => {
                const m = metrics.find((x) => x.vpsId === v.id)
                return (
                  <div key={v.id} className="rounded-xl border border-line bg-panel/50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-ink">{v.name}</span>
                      <span className="shrink-0 text-[10px] text-ink-faint">{v.info?.publicIp || v.host}</span>
                    </div>
                    {m && m.online ? (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex items-center gap-2 text-[10px] text-ink-muted"><span className="w-9">CPU</span><ProgressBar value={m.cpuPercent} tone="primary" height={5} /><span className="w-9 text-right">{m.cpuPercent}%</span></div>
                        <div className="flex items-center gap-2 text-[10px] text-ink-muted"><span className="w-9">RAM</span><ProgressBar value={m.ramPercent} tone="muted" height={5} /><span className="w-9 text-right">{m.ramPercent}%</span></div>
                        <div className="flex items-center gap-2 text-[10px] text-ink-muted"><span className="w-9">Disque</span><ProgressBar value={m.diskPercent} tone="green" height={5} /><span className="w-9 text-right">{m.diskPercent}%</span></div>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-[11px] text-ink-muted">{v.status === 'installing' ? 'Installation en cours…' : m?.error || 'En attente de métriques…'}</p>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </Card>
      </div>

      {/* Shortcuts */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: 'Ajouter un VPS', icon: <Plus size={17} />, action: () => navigate('vps', { add: '1' }) },
          { label: 'Installer un panel', icon: <Boxes size={17} />, action: () => navigate('catalog', { category: 'panels' }) },
          { label: 'Installer un service', icon: <TerminalSquare size={17} />, action: () => navigate('catalog') },
          { label: 'Ouvrir le gestionnaire VPS', icon: <Server size={17} />, action: () => navigate('vps') },
          { label: 'Consulter les logs', icon: <Activity size={17} />, action: () => navigate('installations') }
        ].map((s) => (
          <button key={s.label} onClick={s.action} className="card card-hover group flex items-center gap-3 p-4 text-left">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-soft transition group-hover:bg-accent/20">{s.icon}</span>
            <span className="flex-1 text-sm font-medium text-ink-soft group-hover:text-ink">{s.label}</span>
            <ArrowRight size={15} className="text-ink-faint transition group-hover:translate-x-0.5 group-hover:text-accent-soft" />
          </button>
        ))}
      </div>

      {/* Activities + installed */}
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="p-5 xl:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Activités récentes</h2>
              <p className="mt-0.5 text-xs text-ink-muted">Connexions, installations, mises à jour, redémarrages et échecs.</p>
            </div>
            <button onClick={() => navigate('installations')} className="text-xs font-medium text-accent-soft hover:text-accent">
              Voir les installations
            </button>
          </div>
          {activities.length === 0 ? (
            <EmptyState icon={<Clock size={18} />} title="Aucune activité" description="Ajoutez un VPS et lancez votre première installation : chaque action sera consignée ici." />
          ) : (
            <div className="divide-y divide-line/60">
              {activities.slice(0, 10).map((a, idx) => (
                <div key={`${a.id}-${idx}`} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/70">
                    <ActivityIcon type={a.type} level={a.level} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug text-ink-soft">{a.message}</p>
                    <p className="mt-0.5 text-[11px] text-ink-faint">
                      {a.vpsName ? `${a.vpsName} · ` : ''}
                      {timeAgo(a.ts)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-ink">Logiciels déployés</h2>
            <p className="mt-0.5 text-xs text-ink-muted">Installations réussies, par logiciel.</p>
          </div>
          {(data?.installedBySoftware ?? []).length === 0 ? (
            <EmptyState icon={<Boxes size={18} />} title="Aucun logiciel déployé" description="Parcourez le catalogue pour installer un panel ou un service." action={<Button size="sm" variant="secondary" onClick={() => navigate('catalog')}>Ouvrir le catalogue</Button>} />
          ) : (
            <div className="space-y-2.5">
              {(data?.installedBySoftware ?? []).map((item) => {
                const sw = SOFTWARE_BY_ID[item.softwareId]
                return (
                  <div key={item.softwareId} className="flex items-center gap-3 rounded-xl border border-line bg-panel/40 px-3 py-2.5">
                    <SoftwareIcon icon={sw?.icon ?? 'boxes'} color={sw?.color ?? '#A1A1AA'} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink-soft">{item.name}</span>
                    <Badge tone="violet">{item.count}</Badge>
                  </div>
                )
              })}
            </div>
          )}
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-panel/40 px-3 py-2.5 text-[11px] text-ink-muted">
            <Globe size={14} className="shrink-0 text-ink-muted" />
            {stats?.metricsVpsCount ?? 0} VPS contribuent aux métriques agrégées.
          </div>
        </Card>
      </div>
    </div>
  )
}

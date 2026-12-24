import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RotateCcw,
  Server,
  Square,
  TerminalSquare,
  Trash2,
  XCircle
} from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, ProgressBar, Spinner } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { useToast } from '../lib/toast'
import { useI18n, t as tr, getLanguage } from '../lib/i18n'
import { localizeStepTitle } from '../lib/backendText'
import { cn, copyText, errText, formatDate, formatDuration, formatTime, timeAgo } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { Installation, InstallationStatus, LogEntry, LogLevel } from '@shared/types'
import { SOFTWARE_BY_ID } from '@shared/catalog'

const STATUS_META: Record<InstallationStatus, { label: string; tone: 'gray' | 'green' | 'red' | 'amber' | 'violet' | 'sky' }> = {
  queued: { label: 'En attente', tone: 'gray' },
  running: { label: 'En cours', tone: 'violet' },
  success: { label: 'Terminé', tone: 'green' },
  failed: { label: 'Échec', tone: 'red' },
  interrupted: { label: 'Interrompu', tone: 'amber' },
  cancelled: { label: 'Annulé', tone: 'gray' },
  simulated: { label: 'Simulation', tone: 'sky' }
}

// The terminal keeps a dark background in both themes, so its text colors are fixed light colors.
const LEVEL_CLASS: Record<LogLevel, string> = {
  info: 'text-zinc-300',
  cmd: 'text-zinc-100',
  out: 'text-zinc-300',
  warn: 'text-[#fcd34d]',
  error: 'text-[#fca5a5]',
  success: 'text-[#6ee7b7]'
}

type FilterKey = 'all' | 'running' | 'success' | 'failed' | 'interrupted' | 'simulated'

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'Toutes' },
  { key: 'running', label: 'En cours' },
  { key: 'success', label: 'Réussies' },
  { key: 'failed', label: 'Échouées' },
  { key: 'interrupted', label: 'Interrompues' },
  { key: 'simulated', label: 'Simulations' }
]

function matchesFilter(i: Installation, f: FilterKey): boolean {
  if (f === 'all') return true
  if (f === 'running') return i.status === 'running' || i.status === 'queued'
  return i.status === f
}

function progressPercent(i: Installation): number {
  if (i.status === 'success' || i.status === 'simulated') return 100
  if (i.totalSteps <= 0) return 0
  return Math.min(100, Math.round((i.currentStep / i.totalSteps) * 100))
}

function logsToText(i: Installation, logs: LogEntry[], statusLabel: string): string {
  const head = `${tr('# {software} {version} sur {vpsName}', { software: i.softwareName, version: i.version, vpsName: i.vpsName })}\n${tr('# Statut : {status} — {date}', { status: statusLabel, date: formatDate(i.createdAt) })}\n\n`
  return (
    head +
    logs
      .map((l) => `[${l.ts}] [${l.level.toUpperCase()}]${l.stepTitle ? ` [${localizeStepTitle(l.stepTitle, getLanguage(), tr)}]` : ''} ${l.message}`)
      .join('\n')
  )
}

export function InstallationsPage({ navigate, params }: PageProps): JSX.Element {
  const toast = useToast()
  const { language, t } = useI18n()
  const [list, setList] = useState<Installation[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Installation | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [filter, setFilter] = useState<FilterKey>((params.filter as FilterKey) || 'all')
  const [confirmDelete, setConfirmDelete] = useState<Installation | null>(null)
  const [busy, setBusy] = useState('')
  const [mobileDetail, setMobileDetail] = useState(false)
  const selectedRef = useRef<string | null>(null)
  const terminalRef = useRef<HTMLDivElement>(null)
  const autoScrollRef = useRef(true)

  useEffect(() => {
    selectedRef.current = selectedId
  }, [selectedId])

  const loadList = useCallback(async () => {
    try {
      const data = await window.nx.deployments.list()
      setList(data)
      return data
    } catch (err) {
      toast.error(t('Chargement des installations impossible'), errText(err))
      return []
    } finally {
      setLoading(false)
    }
  }, [toast, t])

  const loadDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true)
      try {
        const res = await window.nx.deployments.get(id)
        if (selectedRef.current !== id) return
        setDetail(res.installation)
        setLogs(res.logs)
        autoScrollRef.current = true
      } catch (err) {
        toast.error(t('Détail indisponible'), errText(err))
      } finally {
        setDetailLoading(false)
      }
    },
    [toast, t]
  )

  const select = useCallback(
    (id: string) => {
      setSelectedId(id)
      selectedRef.current = id
      setDetail(null)
      setLogs([])
      setMobileDetail(true)
      void loadDetail(id)
    },
    [loadDetail]
  )

  useEffect(() => {
    let alive = true
    void (async () => {
      const data = await loadList()
      if (!alive) return
      const wanted = params.id && data.some((d) => d.id === params.id) ? params.id : data[0]?.id
      if (wanted) select(wanted)
    })()
    let debounce = 0
    const off = window.nx.events.on((ev) => {
      if (ev.type === 'deployment') {
        const inst = ev.installation
        setList((prev) => {
          const exists = prev.some((p) => p.id === inst.id)
          const next = exists ? prev.map((p) => (p.id === inst.id ? inst : p)) : [inst, ...prev]
          return next.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        })
        if (inst.id === selectedRef.current) setDetail(inst)
        window.clearTimeout(debounce)
        debounce = window.setTimeout(() => void loadList(), 900)
      } else if (ev.type === 'log') {
        if (ev.installationId === selectedRef.current) {
          setLogs((prev) => (prev.some((l) => l.id === ev.log.id) ? prev : [...prev, ev.log]))
        }
      }
    })
    return () => {
      alive = false
      window.clearTimeout(debounce)
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (autoScrollRef.current && terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight
    }
  }, [logs])

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = { all: list.length, running: 0, success: 0, failed: 0, interrupted: 0, simulated: 0 }
    for (const i of list) {
      if (i.status === 'running' || i.status === 'queued') c.running++
      if (i.status === 'success') c.success++
      if (i.status === 'failed') c.failed++
      if (i.status === 'interrupted') c.interrupted++
      if (i.status === 'simulated') c.simulated++
    }
    return c
  }, [list])

  const filtered = useMemo(() => list.filter((i) => matchesFilter(i, filter)), [list, filter])

  const act = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label)
    try {
      await fn()
    } catch (err) {
      toast.error(t('Action impossible'), errText(err))
    } finally {
      setBusy('')
    }
  }

  const statusLabel = (status: InstallationStatus): string => t(STATUS_META[status].label)

  const copyLogs = async (): Promise<void> => {
    if (!detail) return
    try {
      await copyText(logsToText(detail, logs, statusLabel(detail.status)))
      toast.success(t('Journaux copiés'), t('Le contenu du terminal est dans le presse-papiers.'))
    } catch (err) {
      toast.error(t('Copie impossible'), errText(err))
    }
  }

  const downloadLogs = async (): Promise<void> => {
    if (!detail) return
    setBusy('save')
    try {
      const p = await window.nx.deployments.saveLogs(detail.id)
      if (p) toast.success(t('Journaux enregistrés'), p)
    } catch (err) {
      toast.error(t('Enregistrement impossible'), errText(err))
    } finally {
      setBusy('')
    }
  }

  const current = detail ?? list.find((i) => i.id === selectedId) ?? null
  const software = current ? SOFTWARE_BY_ID[current.softwareId] : undefined
  const percent = current ? progressPercent(current) : 0
  const duration = current ? formatDuration((current.finishedAt ? new Date(current.finishedAt).getTime() : Date.now()) - new Date(current.startedAt ?? current.createdAt).getTime()) : ''

  const progressLabel = (i: Installation): string => {
    if (i.status === 'running') return i.stepTitle ? localizeStepTitle(i.stepTitle, language, t) : t('Préparation…')
    if (i.status === 'queued') return t('En attente dans la file d’attente')
    if (i.status === 'failed' || i.status === 'interrupted') return t('Étape en échec : {step}', { step: i.stepTitle ? localizeStepTitle(i.stepTitle, language, t) : '—' })
    if (i.status === 'simulated') return t('Simulation terminée')
    return t('Installation terminée')
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Installations')}
        description={t('Terminal en temps réel, progression par étapes, reprise après interruption et journaux téléchargeables. Les secrets ne sont jamais écrits dans les journaux.')}
        actions={
          <Button variant="secondary" icon={<TerminalSquare size={15} />} onClick={() => navigate('catalog')}>
            {t('Nouvelle installation')}
          </Button>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<TerminalSquare size={22} />}
          title={t('Aucune installation')}
          description={t('Choisissez un logiciel dans le catalogue, configurez-le et lancez l’installation. Le terminal affichera chaque étape en direct.')}
          action={<Button onClick={() => navigate('catalog')}>{t('Ouvrir le catalogue')}</Button>}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
          {/* List */}
          <Card className={cn('flex min-h-0 flex-col p-3', mobileDetail && 'hidden xl:flex')}>
            <div className="mb-2 flex flex-wrap gap-1 px-1">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold transition', filter === f.key ? 'bg-accent/20 text-ink' : 'text-ink-muted hover:bg-overlay/5 hover:text-ink')}
                >
                  {t(f.label)} <span className={filter === f.key ? 'text-ink-soft' : 'text-ink-muted'}>{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1" style={{ maxHeight: 'calc(100vh - 260px)' }}>
              {filtered.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs text-ink-muted">{t('Aucune installation dans ce filtre.')}</p>
              ) : (
                filtered.map((i) => {
                  const sw = SOFTWARE_BY_ID[i.softwareId]
                  const meta = STATUS_META[i.status]
                  const active = i.id === selectedId
                  return (
                    <button
                      key={i.id}
                      onClick={() => select(i.id)}
                      className={cn('w-full rounded-xl border p-3 text-left transition', active ? 'border-accent/45 bg-accent/10' : 'border-transparent hover:border-linehi hover:bg-overlay/[0.03]')}
                    >
                      <div className="flex items-start gap-2.5">
                        <SoftwareIcon icon={sw?.icon ?? 'boxes'} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-ink">{i.softwareName}</span>
                            <Badge tone={meta.tone} dot>{t(meta.label)}</Badge>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-ink-muted">
                            {i.vpsName} · {i.version}
                          </p>
                          <div className="mt-2 flex items-center gap-2">
                            <ProgressBar value={progressPercent(i)} tone={i.status === 'failed' ? 'rose' : i.status === 'success' || i.status === 'simulated' ? 'green' : i.status === 'interrupted' ? 'amber' : 'primary'} height={4} />
                            <span className="w-8 shrink-0 text-right text-[10px] text-ink-faint">{progressPercent(i)}%</span>
                          </div>
                          <p className="mt-1.5 text-[10px] text-ink-faint">{timeAgo(i.createdAt)}{i.simulation ? t(' · simulation') : ''}</p>
                        </div>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </Card>

          {/* Detail */}
          <div className={cn('min-w-0 space-y-4', !mobileDetail && 'hidden xl:block')}>
            {!current ? (
              <Card className="p-6">
                <EmptyState icon={<TerminalSquare size={20} />} title={t('Sélectionnez une installation')} description={t('Choisissez une tâche dans la liste pour afficher le terminal et le résultat.')} />
              </Card>
            ) : (
              <>
                <Card className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <button onClick={() => setMobileDetail(false)} className="mt-1 rounded-lg p-1.5 text-ink-muted hover:bg-overlay/5 hover:text-ink xl:hidden" aria-label={t('Retour à la liste')}>
                        <ChevronLeft size={18} />
                      </button>
                      <SoftwareIcon icon={software?.icon ?? 'boxes'} size="lg" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-bold text-ink">{current.softwareName}</h2>
                          <Badge tone={STATUS_META[current.status].tone} dot>{statusLabel(current.status)}</Badge>
                          {current.simulation ? <Badge tone="sky">{t('Simulation')}</Badge> : null}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                          <span className="inline-flex items-center gap-1"><Server size={12} /> {current.vpsName}</span>
                          <span className="font-mono">v{current.version.replace(/^v/, '')}</span>
                          <span className="inline-flex items-center gap-1"><Clock size={12} /> {formatDate(current.createdAt)}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {current.status === 'queued' || current.status === 'running' ? (
                        <Button size="sm" variant="danger" icon={<Square size={13} />} loading={busy === 'cancel'} onClick={() => void act('cancel', async () => { await window.nx.deployments.cancel(current.id); toast.info(t('Annulation demandée'), t('La tâche va s’arrêter proprement.')) })}>
                          {t('Annuler')}
                        </Button>
                      ) : null}
                      {current.status === 'failed' || current.status === 'interrupted' ? (
                        <Button size="sm" icon={<RotateCcw size={13} />} loading={busy === 'resume'} onClick={() => void act('resume', async () => { await window.nx.deployments.resume(current.id); toast.info(t('Reprise lancée'), t('L’installation reprend à l’étape en échec.')) })}>
                          {t('Reprendre l’installation')}
                        </Button>
                      ) : null}
                      {current.status !== 'running' && current.status !== 'queued' ? (
                        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirmDelete(current)}>
                          {t('Supprimer')}
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-ink-soft">
                        {progressLabel(current)}
                      </span>
                      <span className="text-ink-muted">
                        {t('Étape {step}/{total} · {percent}%', {
                          step: Math.min(current.currentStep + (current.status === 'running' ? 1 : 0), current.totalSteps) || 0,
                          total: current.totalSteps || '—',
                          percent
                        })}
                      </span>
                    </div>
                    <ProgressBar value={percent} tone={current.status === 'failed' ? 'rose' : current.status === 'success' || current.status === 'simulated' ? 'green' : current.status === 'interrupted' ? 'amber' : 'primary'} height={8} />
                  </div>

                  <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-4">
                    <div className="rounded-xl border border-line bg-panel/40 px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Démarrée')}</p>
                      <p className="mt-0.5 font-medium text-ink-soft">{current.startedAt ? formatDate(current.startedAt) : '—'}</p>
                    </div>
                    <div className="rounded-xl border border-line bg-panel/40 px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Terminée')}</p>
                      <p className="mt-0.5 font-medium text-ink-soft">{current.finishedAt ? formatDate(current.finishedAt) : '—'}</p>
                    </div>
                    <div className="rounded-xl border border-line bg-panel/40 px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Durée')}</p>
                      <p className="mt-0.5 font-medium text-ink-soft">{duration}</p>
                    </div>
                    <div className="rounded-xl border border-line bg-panel/40 px-3 py-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Type')}</p>
                      <p className="mt-0.5 font-medium text-ink-soft">{current.simulation ? t('Simulation') : current.meta?.composeDir ? 'Docker Compose' : 'SSH / systemd'}</p>
                    </div>
                  </div>

                  {current.error ? (
                    <div className={cn('mt-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed', current.status === 'failed' ? 'border-rose-500/30 bg-rose-500/10 text-rose-200' : current.status === 'interrupted' ? 'border-amber-500/30 bg-amber-500/10 text-amber-100' : 'border-line bg-panel/50 text-ink-muted')}>
                      {current.status === 'failed' ? <XCircle size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
                      <div>
                        <p className="font-semibold">{current.status === 'interrupted' ? t('Installation interrompue — reprise possible') : current.status === 'failed' ? t('Échec de l’installation') : t('Information')}</p>
                        <p className="mt-0.5 break-words opacity-90">{t(current.error)}</p>
                      </div>
                    </div>
                  ) : null}

                  {current.status === 'success' || current.status === 'simulated' ? (
                    <div className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-4">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                        <CheckCircle2 size={16} /> {current.status === 'simulated' ? t('Simulation terminée — aucune modification appliquée') : t('Installation vérifiée et opérationnelle')}
                      </div>
                      <div className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                        {current.result.url ? (
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-ink-muted">{t('Adresse')}</span>
                            <a href={current.result.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all text-right font-medium text-accent-soft hover:text-ink">
                              {current.result.url} <ExternalLink size={12} className="shrink-0" />
                            </a>
                          </div>
                        ) : null}
                        {current.result.adminUrl && current.result.adminUrl !== current.result.url ? (
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-ink-muted">{t('Administration')}</span>
                            <a href={current.result.adminUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all text-right font-medium text-accent-soft hover:text-ink">
                              {current.result.adminUrl} <ExternalLink size={12} className="shrink-0" />
                            </a>
                          </div>
                        ) : null}
                        {current.result.email ? (
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-ink-muted">{t('E-mail administrateur')}</span>
                            <span className="text-right font-medium text-ink">{current.result.email}</span>
                          </div>
                        ) : null}
                        {current.result.username ? (
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-ink-muted">{t('Nom d’utilisateur')}</span>
                            <span className="text-right font-medium text-ink">{current.result.username}</span>
                          </div>
                        ) : null}
                        {current.result.version ? (
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-ink-muted">{t('Version installée')}</span>
                            <span className="text-right font-mono font-medium text-ink">{current.result.version}</span>
                          </div>
                        ) : null}
                      </div>
                      {(current.result.notes ?? []).length > 0 ? (
                        <ul className="mt-3 space-y-1.5 border-t border-emerald-500/15 pt-3 text-xs leading-relaxed text-ink-soft">
                          {(current.result.notes ?? []).map((n, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                              {t(n)}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </Card>

                {/* Terminal */}
                <Card className="overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-panel/60 px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
                      </span>
                      <span className="ml-1 text-sm font-semibold text-ink">{t('Terminal')}</span>
                      {current.status === 'running' || current.status === 'queued' ? (
                        <span className="flex items-center gap-1.5 text-[11px] font-medium text-accent-soft">
                          <span className="h-1.5 w-1.5 animate-pulseSoft rounded-full bg-accent-soft" /> {t('en direct')}
                        </span>
                      ) : null}
                      <span className="text-[11px] text-ink-faint">
                        {logs.length > 1 ? t('{count} lignes', { count: logs.length }) : t('{count} ligne', { count: logs.length })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="xs" variant="secondary" icon={<Copy size={13} />} onClick={() => void copyLogs()} disabled={logs.length === 0}>
                        {t('Copier')}
                      </Button>
                      <Button size="xs" variant="secondary" icon={<Download size={13} />} loading={busy === 'save'} onClick={() => void downloadLogs()} disabled={logs.length === 0}>
                        {t('Télécharger')}
                      </Button>
                    </div>
                  </div>
                  <div
                    ref={terminalRef}
                    onScroll={(e) => {
                      const el = e.currentTarget
                      autoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70
                    }}
                    className="min-h-[260px] overflow-y-auto bg-log px-4 py-3.5 font-mono text-[12px] leading-relaxed"
                    style={{ maxHeight: 460 }}
                  >
                    {detailLoading && logs.length === 0 ? (
                      <div className="flex h-48 items-center justify-center"><Loader2 size={20} className="animate-spin text-zinc-300" /></div>
                    ) : logs.length === 0 ? (
                      <div className="flex h-48 flex-col items-center justify-center gap-2 text-zinc-400">
                        <TerminalSquare size={22} />
                        <span className="font-sans text-xs">{t('Aucune sortie pour le moment.')}</span>
                      </div>
                    ) : (
                      logs.slice(-2000).map((l) => (
                        <div key={l.id} className="flex gap-2.5">
                          <span className="shrink-0 select-none text-zinc-400">{formatTime(l.ts)}</span>
                          <span className={cn('min-w-0 whitespace-pre-wrap break-words', LEVEL_CLASS[l.level])}>
                            {l.level === 'cmd' ? '$ ' : l.level === 'success' ? '✓ ' : l.level === 'error' ? '✗ ' : l.level === 'warn' ? '! ' : ''}
                            {t(l.message)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </Card>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={t('Supprimer cette installation ?')}
        message={
          <>
            {t('L’entrée')} <strong className="text-ink">{confirmDelete?.softwareName}</strong>
            {t(' et ses journaux seront supprimés de NX-UTILITAIRE. Le logiciel installé sur le VPS n’est pas touché. Utilisez la page Services pour désinstaller un service.')}
          </>
        }
        confirmLabel={t('Supprimer')}
        danger
        onConfirm={() => {
          if (!confirmDelete) return
          const id = confirmDelete.id
          setConfirmDelete(null)
          void act('delete', async () => {
            await window.nx.deployments.remove(id)
            const data = await loadList()
            if (selectedId === id) {
              const next = data[0]?.id ?? null
              if (next) select(next)
              else {
                setSelectedId(null)
                setDetail(null)
                setLogs([])
              }
            }
            toast.success(t('Installation supprimée'))
          })
        }}
      />
    </div>
  )
}

import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  Bell,
  CheckCircle2,
  Clock,
  Globe,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import { Badge, Button, Card, Field, Input, PageHeader, Spinner, Toggle } from '../components/ui'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { cn, errText, formatDate, timeAgo } from '../lib/utils'
import { localizeMonitoringText as localizeBackend } from '../lib/backendText'
import type { PageProps } from '../lib/nav'
import type { Language, MonitoringKind, MonitoringStatus, MonitoringTarget } from '@shared/types'

type Translate = (source: string, vars?: Record<string, string | number>) => string

const KIND_LABEL: Record<MonitoringKind, string> = {
  service: 'Services',
  site: 'Sites',
  certificate: 'Certificats',
  backup: 'Sauvegardes'
}

const KIND_DESCRIPTION: Record<MonitoringKind, string> = {
  service: 'Services installés vérifiés via SSH (unités systemd ou piles Docker Compose).',
  site: 'Sites enregistrés dans Domaines et domaines des services installés, testés depuis ce poste.',
  certificate: 'Certificats TLS des sites sur le port 443. Le seuil d’alerte est configurable.',
  backup: 'Sauvegardes planifiées activées et sauvegardes en échec.'
}

const KIND_EMPTY: Record<MonitoringKind, string> = {
  service: 'Aucun service installé à surveiller.',
  site: 'Aucun site connu. Ajoutez un domaine dans Domaines ou installez un service avec un domaine.',
  certificate: 'Aucun certificat à vérifier.',
  backup: 'Aucune sauvegarde planifiée active ni sauvegarde en échec.'
}

function KindIcon({ kind, size = 16 }: { kind: MonitoringKind; size?: number }): JSX.Element {
  if (kind === 'service') return <Server size={size} />
  if (kind === 'site') return <Globe size={size} />
  if (kind === 'certificate') return <ShieldCheck size={size} />
  return <Archive size={size} />
}

function targetTone(target: MonitoringTarget): 'red' | 'amber' | 'green' | 'gray' {
  if (target.status === 'alert') return target.level === 'warn' ? 'amber' : 'red'
  if (target.status === 'ok') return 'green'
  return 'gray'
}

function targetLabel(target: MonitoringTarget, tr: Translate): string {
  if (target.status === 'alert') return target.level === 'warn' ? tr('Avertissement') : tr('Alerte')
  if (target.status === 'ok') {
    if (target.kind === 'certificate' && typeof target.daysLeft === 'number') {
      return target.daysLeft === 1 ? tr('{days} jour restant', { days: target.daysLeft }) : tr('{days} jours restants', { days: target.daysLeft })
    }
    return 'OK'
  }
  return tr('Inconnu')
}

function TargetRow({ target }: { target: MonitoringTarget }): JSX.Element {
  const { language, t } = useI18n()
  const tone = targetTone(target)
  return (
    <div className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
      <span
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/70',
          tone === 'red' ? 'text-rose-400' : tone === 'amber' ? 'text-amber-400' : tone === 'green' ? 'text-emerald-400' : 'text-ink-muted'
        )}
      >
        <KindIcon kind={target.kind} size={14} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-ink-soft">{target.name}</p>
          {target.vpsName ? <span className="text-[11px] text-ink-faint">{target.vpsName}</span> : null}
          <Badge tone={tone}>{targetLabel(target, t)}</Badge>
        </div>
        <p className="mt-0.5 break-words text-xs leading-relaxed text-ink-muted">{localizeBackend(target.message, language, t)}</p>
        {target.detail ? <p className="mt-0.5 break-words text-[11px] text-ink-faint">{localizeBackend(target.detail, language, t)}</p> : null}
        <p className="mt-0.5 text-[10px] text-ink-faint">{t('Vérifié {when}', { when: timeAgo(target.updatedAt) })}</p>
      </div>
    </div>
  )
}

function untilText(iso: string, tr: Translate): string {
  const diff = new Date(iso).getTime() - Date.now()
  if (!Number.isFinite(diff)) return ''
  if (diff <= 0) return tr('dans un instant')
  const min = Math.ceil(diff / 60_000)
  if (min < 60) return tr('dans {min} min', { min })
  const hours = Math.floor(min / 60)
  if (hours < 24) return tr('dans {hours} h', { hours })
  return tr('dans {days} j', { days: Math.floor(hours / 24) })
}

function SummaryCard({
  label,
  value,
  sub,
  icon,
  tone
}: {
  label: string
  value: string | number
  sub?: string
  icon: React.ReactNode
  tone: string
}): JSX.Element {
  return (
    <Card className="flex flex-col p-4">
      <div className="flex w-full items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
        <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg border', tone)}>{icon}</span>
      </div>
      <span className="mt-2.5 text-2xl font-bold tracking-tight text-ink">{value}</span>
      {sub ? <span className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">{sub}</span> : null}
    </Card>
  )
}

export function MonitoringPage({ navigate, settings, onSettingsChange }: PageProps): JSX.Element {
  const { language, t } = useI18n()
  const toast = useToast()
  const [status, setStatus] = useState<MonitoringStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [intervalMin, setIntervalMin] = useState('5')
  const [certDays, setCertDays] = useState('14')
  const [saving, setSaving] = useState(false)
  const [busyNotif, setBusyNotif] = useState('')

  const localize = (text: string): string => localizeBackend(text, language, t)

  const load = useCallback(async () => {
    try {
      setStatus(await window.nx.monitoring.status())
    } catch (err) {
      toast.error(t('Chargement de la surveillance impossible'), t(errText(err)))
    } finally {
      setLoading(false)
    }
  }, [toast, t])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 20000)
    let debounce = 0
    const off = window.nx.events.on((event) => {
      if (event.type === 'notification' || event.type === 'activity') {
        window.clearTimeout(debounce)
        debounce = window.setTimeout(() => void load(), 600)
      }
    })
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(debounce)
      off()
    }
  }, [load])

  useEffect(() => {
    if (settings) {
      setIntervalMin(String(settings.monitoringIntervalMin))
      setCertDays(String(settings.certExpiryDays))
    }
  }, [settings?.monitoringIntervalMin, settings?.certExpiryDays])

  const runNow = async (): Promise<void> => {
    setChecking(true)
    try {
      const next = await window.nx.monitoring.runNow()
      setStatus(next)
      const alerts = next.targets.filter((target) => target.status === 'alert').length
      toast.success(
        t('Vérification terminée'),
        t('{count} cible(s) contrôlée(s), {alerts} alerte(s) active(s).', { count: next.targets.length, alerts })
      )
    } catch (err) {
      toast.error(t('Vérification impossible'), t(errText(err)))
    } finally {
      setChecking(false)
    }
  }

  const saveSettings = async (): Promise<void> => {
    const interval = Number(intervalMin)
    const days = Number(certDays)
    if (!Number.isInteger(interval) || interval < 1 || interval > 1440) {
      toast.error(t('Valeur invalide'), t('L’intervalle de surveillance doit être entre 1 et 1440 minutes.'))
      return
    }
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      toast.error(t('Valeur invalide'), t('Le seuil d’alerte des certificats doit être entre 1 et 90 jours.'))
      return
    }
    setSaving(true)
    try {
      const next = await window.nx.settings.update({ monitoringIntervalMin: interval, certExpiryDays: days })
      onSettingsChange?.(next)
      setStatus(await window.nx.monitoring.status())
      toast.success(
        t('Surveillance enregistrée'),
        t('Contrôle toutes les {interval} minute(s), alerte certificat à {days} jour(s).', { interval, days })
      )
    } catch (err) {
      toast.error(t('Enregistrement impossible'), t(errText(err)))
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async (value: boolean): Promise<void> => {
    try {
      const next = await window.nx.settings.update({ monitoringEnabled: value })
      onSettingsChange?.(next)
      setStatus(await window.nx.monitoring.status())
      toast.success(value ? t('Surveillance automatique activée') : t('Surveillance automatique désactivée'))
    } catch (err) {
      toast.error(t('Mise à jour impossible'), t(errText(err)))
    }
  }

  const markRead = async (id?: string): Promise<void> => {
    setBusyNotif(id ?? 'all')
    try {
      setStatus(await window.nx.monitoring.markRead(id))
    } catch (err) {
      toast.error(t('Marquage impossible'), t(errText(err)))
    } finally {
      setBusyNotif('')
    }
  }

  if (loading && !status) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Spinner size={24} />
      </div>
    )
  }

  const targets = status?.targets ?? []
  const alerts = targets.filter((target) => target.status === 'alert')
  const okCount = targets.filter((target) => target.status === 'ok').length
  const unknownCount = targets.filter((target) => target.status === 'unknown').length
  const notifications = status?.notifications ?? []
  const unread = status?.unreadCount ?? 0
  const enabled = status?.enabled ?? settings?.monitoringEnabled ?? true
  const running = checking || Boolean(status?.running)

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Surveillance')}
        description={t(
          'Surveillance régulière des services installés, des sites, des certificats TLS et des sauvegardes. Les contrôles s’exécutent tant que NX-UTILITAIRE est ouvert.'
        )}
        actions={
          <>
            <Button variant="secondary" icon={<Bell size={15} />} onClick={() => void markRead()} disabled={unread === 0 || Boolean(busyNotif)}>
              {t('Tout marquer comme lu')}
            </Button>
            <Button icon={<RefreshCw size={15} className={running ? 'animate-spin' : ''} />} loading={checking} disabled={Boolean(status?.running)} onClick={() => void runNow()}>
              {t('Vérifier maintenant')}
            </Button>
          </>
        }
      />

      {!enabled ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>{t('La surveillance automatique est désactivée. La vérification manuelle reste disponible.')}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <SummaryCard
          label={t('Alertes actives')}
          value={alerts.length}
          sub={alerts.length ? t('Service arrêté, site ou certificat, sauvegarde') : t('Aucune alerte')}
          icon={<ShieldAlert size={15} />}
          tone={alerts.length ? 'border-rose-500/25 bg-rose-500/10 text-rose-400' : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'}
        />
        <SummaryCard
          label={t('Cibles OK')}
          value={okCount}
          sub={t('{count} inconnue(s)', { count: unknownCount })}
          icon={<CheckCircle2 size={15} />}
          tone="border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
        />
        <SummaryCard
          label={t('Dernier contrôle')}
          value={status?.lastRunAt ? timeAgo(status.lastRunAt) : t('Jamais')}
          sub={status?.lastRunAt ? formatDate(status.lastRunAt) : t('Lancez une vérification')}
          icon={<Clock size={15} />}
          tone="border-accent/30 bg-accent/10 text-accent-soft"
        />
        <SummaryCard
          label={t('Prochain contrôle')}
          value={enabled ? (status?.nextRunAt ? untilText(status.nextRunAt, t) : t('Bientôt')) : t('Désactivée')}
          sub={enabled ? t('Toutes les {minutes} min', { minutes: status?.intervalMinutes ?? settings?.monitoringIntervalMin ?? 5 }) : t('Surveillance automatique arrêtée')}
          icon={<RefreshCw size={15} />}
          tone="border-accent2/25 bg-accent2/10 text-accent2"
        />
      </div>

      <Card className="mt-4 p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-amber-400">
              <Bell size={17} />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-ink">{t('Notifications')}</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                {t('Alertes enregistrées : service arrêté, site indisponible, certificat proche de l’expiration ou expiré, sauvegarde en échec.')}
              </p>
            </div>
          </div>
          <Badge tone={unread > 0 ? 'red' : 'gray'} dot>
            {unread > 1 ? t('{count} non lues', { count: unread }) : t('{count} non lue', { count: unread })}
          </Badge>
        </div>
        {notifications.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-xs text-ink-muted">
            {t('Aucune notification pour le moment. Les alertes apparaissent après un contrôle.')}
          </p>
        ) : (
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={cn(
                  'flex items-start gap-3 rounded-xl border px-3.5 py-3',
                  n.readAt ? 'border-line bg-panel/30' : 'border-linehi bg-panel/60'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-base/50',
                    n.level === 'error' ? 'text-rose-400' : 'text-amber-400'
                  )}
                >
                  <KindIcon kind={n.kind} size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-ink-soft">{localize(n.title)}</p>
                    {!n.readAt ? <Badge tone="red">{t('Non lue')}</Badge> : null}
                  </div>
                  <p className="mt-1 break-words text-xs leading-relaxed text-ink-muted">{localize(n.message)}</p>
                  <p className="mt-1 text-[10px] text-ink-faint">
                    {n.vpsName ? `${n.vpsName} · ` : ''}
                    {timeAgo(n.ts)} · {formatDate(n.ts)}
                  </p>
                </div>
                {!n.readAt ? (
                  <button
                    onClick={() => void markRead(n.id)}
                    disabled={Boolean(busyNotif)}
                    className="shrink-0 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-linehi hover:text-ink disabled:opacity-50"
                  >
                    {t('Marquer lu')}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-4 p-5">
        <div className="mb-4 flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-accent-soft">
            <ShieldCheck size={17} />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-ink">{t('Réglages de la surveillance')}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
              {t('Les contrôles s’exécutent uniquement quand l’application est ouverte. Les notifications Windows et les toasts suivent le réglage « Notifications » dans Paramètres.')}
            </p>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-panel/40 p-3.5">
          <Toggle
            checked={enabled}
            onChange={(v) => void toggleEnabled(v)}
            label={t('Surveillance automatique')}
            description={t('Vérifie régulièrement les services, les sites, les certificats et les sauvegardes en arrière-plan.')}
          />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label={t('Intervalle entre deux contrôles (minutes)')} help={t('Entre 1 et 1440 minutes. Par défaut : 5 minutes.')}>
            <Input type="number" min={1} max={1440} value={intervalMin} onChange={(e) => setIntervalMin(e.target.value)} />
          </Field>
          <Field label={t('Alerte certificat : seuil avant expiration (jours)')} help={t('Entre 1 et 90 jours. Par défaut : 14 jours.')}>
            <Input type="number" min={1} max={90} value={certDays} onChange={(e) => setCertDays(e.target.value)} />
          </Field>
        </div>
        <Button className="mt-4" variant="secondary" icon={<Save size={15} />} loading={saving} onClick={() => void saveSettings()}>
          {t('Enregistrer les réglages')}
        </Button>
      </Card>

      {(['service', 'site', 'certificate', 'backup'] as MonitoringKind[]).map((kind) => {
        const list = targets.filter((target) => target.kind === kind)
        const sectionAlerts = list.filter((target) => target.status === 'alert').length
        const destination = kind === 'service' ? 'services' : kind === 'site' || kind === 'certificate' ? 'domains' : 'backups'
        return (
          <Card key={kind} className="mt-4 p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-accent2">
                  <KindIcon kind={kind} />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-ink">{t(KIND_LABEL[kind])}</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{t(KIND_DESCRIPTION[kind])}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {sectionAlerts > 0 ? (
                  <Badge tone="red">
                    {sectionAlerts > 1 ? t('{count} alertes', { count: sectionAlerts }) : t('{count} alerte', { count: sectionAlerts })}
                  </Badge>
                ) : null}
                <Badge tone="gray">
                  {list.length > 1 ? t('{count} cibles', { count: list.length }) : t('{count} cible', { count: list.length })}
                </Badge>
                <Button size="sm" variant="ghost" onClick={() => navigate(destination)}>
                  {t('Ouvrir')}
                </Button>
              </div>
            </div>
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-xs text-ink-muted">{t(KIND_EMPTY[kind])}</p>
            ) : (
              <div className="divide-y divide-line/60">
                {list.map((target) => (
                  <TargetRow key={target.key} target={target} />
                ))}
              </div>
            )}
          </Card>
        )
      })}
    </div>
  )
}

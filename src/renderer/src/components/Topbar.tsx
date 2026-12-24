import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  Archive,
  Bell,
  CheckCircle2,
  ChevronDown,
  Globe,
  Info,
  LogIn,
  Menu,
  Server,
  Settings,
  ShieldAlert,
  TerminalSquare,
  TriangleAlert,
  XCircle
} from 'lucide-react'
import { Logo } from './Logo'
import { cn, timeAgo } from '../lib/utils'
import { useI18n } from '../lib/i18n'
import { localizeBackendText } from '../lib/backendText'
import type { AppOverview, NxEvent } from '@shared/types'
import type { PageProps } from '../lib/nav'

function ActivityIcon({ type, level, size = 14 }: { type: string; level: string; size?: number }): JSX.Element {
  if (level === 'error') return <XCircle size={size} className="text-rose-400" />
  if (level === 'warn') return <TriangleAlert size={size} className="text-amber-400" />
  if (type === 'connexion') return <LogIn size={size} className="text-ink-muted" />
  if (type === 'installation') return <TerminalSquare size={size} className="text-accent-soft" />
  if (type === 'service') return <Activity size={size} className="text-emerald-400" />
  if (type === 'vps') return <Server size={size} className="text-ink-muted" />
  if (type === 'domain') return <Globe size={size} className="text-ink-muted" />
  if (type === 'backup') return <Archive size={size} className="text-emerald-400" />
  if (level === 'success') return <CheckCircle2 size={size} className="text-emerald-400" />
  return <Info size={size} className="text-ink-muted" />
}

function NotificationIcon({ kind, level, size = 14 }: { kind: string; level: string; size?: number }): JSX.Element {
  const cls = level === 'warn' ? 'text-amber-400' : 'text-rose-400'
  if (kind === 'service') return <Activity size={size} className={cls} />
  if (kind === 'site') return <Globe size={size} className={cls} />
  if (kind === 'certificate') return <ShieldAlert size={size} className={cls} />
  return <Archive size={size} className={cls} />
}

export function Topbar({ navigate, onMenu }: { navigate: PageProps['navigate']; onMenu: () => void }): JSX.Element {
  const { language, t } = useI18n()
  const [overview, setOverview] = useState<AppOverview | null>(null)
  const [panel, setPanel] = useState<'notif' | 'profile' | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const reload = useCallback(() => {
    window.nx.app
      .overview()
      .then(setOverview)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    reload()
    const timer = window.setInterval(reload, 15000)
    let debounce = 0
    const off = window.nx.events.on((ev: NxEvent) => {
      if (ev.type === 'activity' || ev.type === 'vps' || ev.type === 'deployment' || ev.type === 'notification') {
        window.clearTimeout(debounce)
        debounce = window.setTimeout(reload, 500)
      }
    })
    const onDocClick = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPanel(null)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(debounce)
      off()
      document.removeEventListener('mousedown', onDocClick)
    }
  }, [reload])

  const vpsList = overview?.vps ?? []
  const total = vpsList.length
  const online = vpsList.filter((v) => v.status === 'online').length
  const installing = vpsList.filter((v) => v.status === 'installing').length
  const failed = overview?.failedInstallations ?? 0
  const notifications = overview?.notifications ?? []
  const unread = overview?.unreadNotifications ?? 0
  const notifCount = failed + unread

  const markAllRead = (): void => {
    window.nx.monitoring
      .markRead()
      .then(reload)
      .catch(() => undefined)
  }

  const openNotification = (id: string, readAt: string): void => {
    if (!readAt) {
      window.nx.monitoring
        .markRead(id)
        .then(reload)
        .catch(() => undefined)
    }
    setPanel(null)
    navigate('monitoring')
  }

  let statusLabel = t('Aucun VPS')
  let statusClass = 'border-linehi bg-overlay/5 text-ink-muted'
  let dotClass = 'bg-ink-muted'
  if (total > 0 && online > 0) {
    statusLabel = installing > 0 ? t('{online}/{total} VPS en ligne · installation', { online, total }) : t('{online}/{total} VPS en ligne', { online, total })
    statusClass = 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
    dotClass = 'bg-emerald-400 animate-pulseSoft'
  } else if (total > 0 && installing > 0) {
    statusLabel = t('Installation en cours ({count})', { count: installing })
    statusClass = 'border-linehi bg-overlay/5 text-ink-soft'
    dotClass = 'bg-ink-soft animate-pulseSoft'
  } else if (total > 0) {
    statusLabel = t('{total} VPS hors ligne', { total })
    statusClass = 'border-amber-500/25 bg-amber-500/10 text-amber-300'
    dotClass = 'bg-amber-400'
  }

  return (
    <header ref={rootRef} className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-line bg-base px-4 lg:px-8">
      <button onClick={onMenu} data-action="menu" className="rounded-lg p-2 text-ink-muted transition hover:bg-overlay/5 hover:text-ink lg:hidden" aria-label={t('Ouvrir le menu')}>
        <Menu size={20} />
      </button>

      <div className="flex min-w-0 items-center gap-2.5">
        <Logo size={28} className="shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-wide text-ink">NX-UTILITAIRE</p>
          <p className="hidden truncate text-[10px] text-ink-muted xl:block">All your VPS deployments, one tool.</p>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button
          onClick={() => navigate('vps')}
          data-action="status"
          className={cn('hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition sm:flex', statusClass)}
          title={t('État des connexions VPS')}
        >
          <span className={cn('h-2 w-2 rounded-full', dotClass)} />
          {statusLabel}
        </button>

        <div className="relative">
          <button
            onClick={() => setPanel(panel === 'notif' ? null : 'notif')}
            data-panel="notifications"
            className="relative rounded-lg border border-line bg-transparent p-2.5 text-ink-muted transition hover:border-linehi hover:bg-overlay/[0.03] hover:text-ink"
            aria-label={t('Notifications')}
          >
            <Bell size={17} />
            {notifCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-on-accent" style={{ height: 18 }}>
                {notifCount > 9 ? '9+' : notifCount}
              </span>
            ) : null}
          </button>
          {panel === 'notif' ? (
            <div className="absolute right-0 top-12 z-30 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-linehi bg-card shadow-2xl animate-fadeIn">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                <p className="text-sm font-semibold">{t('Notifications')}</p>
                <div className="flex items-center gap-3">
                  {unread > 0 ? (
                    <button onClick={markAllRead} className="text-xs font-medium text-ink-muted hover:text-ink">
                      {t('Tout marquer comme lu')}
                    </button>
                  ) : null}
                  <button onClick={() => { setPanel(null); navigate('monitoring') }} className="text-xs font-medium text-accent-soft hover:text-accent">
                    {t('Surveillance')}
                  </button>
                </div>
              </div>
              {notifications.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between px-4 pb-1 pt-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Alertes de surveillance')}</p>
                    <span className="text-[10px] text-ink-faint">{unread > 1 ? t('{count} non lues', { count: unread }) : t('{count} non lue', { count: unread })}</span>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {notifications.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => openNotification(n.id, n.readAt)}
                        className={cn('flex w-full items-start gap-2.5 border-b border-line/60 px-4 py-2.5 text-left transition hover:bg-overlay/[0.03]', n.readAt ? 'opacity-70' : '')}
                      >
                        <span className="mt-0.5 shrink-0">
                          <NotificationIcon kind={n.kind} level={n.level} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-semibold text-ink-soft">{localizeBackendText(n.title, language, t)}</p>
                            {!n.readAt ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400" /> : null}
                          </div>
                          <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{localizeBackendText(n.message, language, t)}</p>
                          <p className="mt-0.5 text-[10px] text-ink-faint">{n.vpsName ? `${n.vpsName} · ` : ''}{timeAgo(n.ts)}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className={cn('flex items-center justify-between px-4 pb-1 pt-2.5', notifications.length > 0 ? 'border-t border-line' : '')}>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{t('Activités récentes')}</p>
                <button onClick={() => { setPanel(null); navigate('installations') }} className="text-xs font-medium text-accent-soft hover:text-accent">
                  {t('Tout afficher')}
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {(overview?.activities ?? []).length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-ink-muted">{t('Aucune activité pour le moment.')}</p>
                ) : (
                  (overview?.activities ?? []).map((a, idx) => (
                    <div key={`${a.id}-${idx}`} className="flex items-start gap-2.5 border-b border-line/60 px-4 py-2.5 last:border-0">
                      <span className="mt-0.5 shrink-0">
                        <ActivityIcon type={a.type} level={a.level} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs leading-relaxed text-ink-soft">{localizeBackendText(a.message, language, t)}</p>
                        <p className="mt-0.5 text-[10px] text-ink-faint">{timeAgo(a.ts)}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>

        <button
          onClick={() => navigate('settings')}
          data-action="settings"
          className="rounded-lg border border-line bg-transparent p-2.5 text-ink-muted transition hover:border-linehi hover:bg-overlay/[0.03] hover:text-ink"
          aria-label={t('Paramètres')}
        >
          <Settings size={17} />
        </button>

        <div className="relative">
          <button
            onClick={() => setPanel(panel === 'profile' ? null : 'profile')}
            data-panel="profile"
            className="flex items-center gap-2 rounded-lg border border-line bg-transparent p-1.5 pr-2 transition hover:border-linehi hover:bg-overlay/[0.03]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-cardhi text-[11px] font-bold text-ink">AD</span>
            <ChevronDown size={14} className="text-ink-muted" />
          </button>
          {panel === 'profile' ? (
            <div className="absolute right-0 top-12 z-30 w-60 overflow-hidden rounded-xl border border-linehi bg-card shadow-2xl animate-fadeIn">
              <div className="border-b border-line px-4 py-3">
                <p className="text-sm font-semibold">{t('Administrateur local')}</p>
                <p className="mt-0.5 text-xs text-ink-muted">{t('Session Windows · NX-UTILITAIRE')}</p>
              </div>
              <div className="p-1.5">
                <button onClick={() => { setPanel(null); navigate('settings') }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink-soft transition hover:bg-overlay/5 hover:text-ink">
                  <Settings size={15} /> {t('Paramètres')}
                </button>
                <button onClick={() => { setPanel(null); navigate('settings') }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink-soft transition hover:bg-overlay/5 hover:text-ink">
                  <Info size={15} /> {t('À propos')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  )
}

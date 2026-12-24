import React from 'react'
import { Activity, Archive, Boxes, Globe, LayoutDashboard, Server, Settings, ShieldAlert, ShieldCheck, TerminalSquare, type LucideIcon } from 'lucide-react'
import { Logo } from './Logo'
import { cn } from '../lib/utils'
import { useI18n } from '../lib/i18n'
import type { PageKey } from '../lib/nav'

const NAV_ITEMS: { key: PageKey; label: string; icon: LucideIcon }[] = [
  { key: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { key: 'vps', label: 'VPS', icon: Server },
  { key: 'catalog', label: 'Catalogue', icon: Boxes },
  { key: 'installations', label: 'Installations', icon: TerminalSquare },
  { key: 'services', label: 'Services', icon: Activity },
  { key: 'domains', label: 'Domaines', icon: Globe },
  { key: 'backups', label: 'Sauvegardes', icon: Archive },
  { key: 'monitoring', label: 'Surveillance', icon: ShieldAlert }
]

export function Sidebar({
  page,
  navigate,
  open,
  onClose,
  version
}: {
  page: PageKey
  navigate: (page: PageKey) => void
  open: boolean
  onClose: () => void
  version: string
}): JSX.Element {
  const { t } = useI18n()

  const NavButton = ({ item }: { item: (typeof NAV_ITEMS)[number] }): JSX.Element => {
    const Icon = item.icon
    const active = page === item.key
    return (
      <button
        onClick={() => navigate(item.key)}
        data-page={item.key}
        className={cn(
          'group relative flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium transition duration-150',
          active
            ? 'border-transparent bg-overlay/[0.07] text-ink'
            : 'border-transparent text-ink-muted hover:bg-overlay/[0.04] hover:text-ink'
        )}
      >
        {active ? <span className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-r-full bg-ink" /> : null}
        <Icon size={18} />
        <span>{item.label === 'VPS' ? 'VPS' : t(item.label)}</span>
      </button>
    )
  }

  return (
    <>
      {open ? <div className="fixed inset-0 z-30 bg-black/70 lg:hidden" onClick={onClose} /> : null}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-line bg-panel transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex items-center gap-3 px-5 pb-5 pt-6">
          <Logo size={40} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-wide text-ink">NX-UTILITAIRE</p>
            <p className="truncate text-[10px] font-medium uppercase tracking-widest text-ink-muted">{t('par NX')}</p>
          </div>
        </div>

        <div className="px-3">
          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">{t('Espace de travail')}</p>
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => (
              <NavButton key={item.key} item={item} />
            ))}
          </nav>
        </div>

        <div className="mt-auto space-y-3 p-3">
          <div className="rounded-lg border border-line bg-base p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
              <ShieldCheck size={15} className="text-emerald-400" />
              {t('Sécurité active')}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{t('Secrets chiffrés par Windows DPAPI. Journal d’audit local.')}</p>
          </div>
          <button
            onClick={() => navigate('settings')}
            data-page="settings"
            className={cn(
              'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium transition',
              page === 'settings'
                ? 'border-transparent bg-overlay/[0.07] text-ink'
                : 'border-transparent text-ink-muted hover:bg-overlay/[0.04] hover:text-ink'
            )}
          >
            <Settings size={18} />
            {t('Paramètres')}
          </button>
          <p className="px-2 pb-1 text-[10px] text-ink-faint">{t('Version {version} · Éditeur NX', { version })}</p>
        </div>
      </aside>
    </>
  )
}

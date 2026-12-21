import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { Topbar } from './components/Topbar'
import { ToastProvider } from './lib/toast'
import type { PageKey, PageProps } from './lib/nav'
import type { AppInfo, Settings } from '@shared/types'

// Pages are loaded on demand: the initial bundle only contains the shell (sidebar, topbar, toasts).
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })))
const VpsPage = lazy(() => import('./pages/Vps').then((m) => ({ default: m.VpsPage })))
const CatalogPage = lazy(() => import('./pages/Catalog').then((m) => ({ default: m.CatalogPage })))
const InstallationsPage = lazy(() => import('./pages/Installations').then((m) => ({ default: m.InstallationsPage })))
const ServicesPage = lazy(() => import('./pages/Services').then((m) => ({ default: m.ServicesPage })))
const DomainsPage = lazy(() => import('./pages/Domains').then((m) => ({ default: m.DomainsPage })))
const BackupsPage = lazy(() => import('./pages/Backups').then((m) => ({ default: m.BackupsPage })))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))

function PageLoader(): JSX.Element {
  return (
    <div className="flex items-center justify-center py-24 text-sm text-ink-muted" role="status">
      Chargement de la page…
    </div>
  )
}

/** Shown instead of a blank window if a page chunk cannot be loaded (missing or corrupted file). */
class PageErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="mx-auto mt-16 max-w-md rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
          <p className="text-sm font-semibold text-rose-200">Impossible de charger cette page.</p>
          <p className="mt-1 text-xs text-rose-200/80">Un fichier de l’application est manquant ou illisible. Rechargez la fenêtre pour réessayer.</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/30"
          >
            Recharger
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App(): JSX.Element {
  const [page, setPage] = useState<PageKey>('dashboard')
  const [params, setParams] = useState<Record<string, string>>({})
  const [settings, setSettings] = useState<Settings | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    Promise.all([window.nx.settings.get(), window.nx.app.getInfo()])
      .then(([s, info]) => {
        setSettings(s)
        setAppInfo(info)
      })
      .catch(() => undefined)
  }, [])

  const navigate = useCallback((next: PageKey, nextParams: Record<string, string> = {}) => {
    setPage(next)
    setParams(nextParams)
    setSidebarOpen(false)
    const main = document.querySelector('main')
    if (main) main.scrollTop = 0
  }, [])

  const pageProps: PageProps = {
    navigate,
    params,
    settings,
    appInfo,
    onSettingsChange: setSettings
  }

  return (
    <ToastProvider enabled={settings?.notifications ?? true}>
      <div className="flex h-screen overflow-hidden">
        <Sidebar page={page} navigate={navigate} open={sidebarOpen} onClose={() => setSidebarOpen(false)} version={appInfo?.version ?? '1.0.0'} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar navigate={navigate} onMenu={() => setSidebarOpen(true)} />
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
            <div className="mx-auto w-full max-w-[1500px]">
              <PageErrorBoundary key={page}>
                <Suspense fallback={<PageLoader />}>
                  {page === 'dashboard' ? <Dashboard {...pageProps} /> : null}
                  {page === 'vps' ? <VpsPage {...pageProps} /> : null}
                  {page === 'catalog' ? <CatalogPage {...pageProps} /> : null}
                  {page === 'installations' ? <InstallationsPage {...pageProps} /> : null}
                  {page === 'services' ? <ServicesPage {...pageProps} /> : null}
                  {page === 'domains' ? <DomainsPage /> : null}
                  {page === 'backups' ? <BackupsPage /> : null}
                  {page === 'settings' ? <SettingsPage {...pageProps} /> : null}
                </Suspense>
              </PageErrorBoundary>
            </div>
          </main>
        </div>
      </div>
    </ToastProvider>
  )
}

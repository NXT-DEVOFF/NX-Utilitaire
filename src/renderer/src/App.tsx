import React, { useCallback, useEffect, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { Topbar } from './components/Topbar'
import { ToastProvider } from './lib/toast'
import type { PageKey, PageProps } from './lib/nav'
import type { AppInfo, Settings } from '@shared/types'
import { Dashboard } from './pages/Dashboard'
import { VpsPage } from './pages/Vps'
import { CatalogPage } from './pages/Catalog'
import { InstallationsPage } from './pages/Installations'
import { ServicesPage } from './pages/Services'
import { DomainsPage } from './pages/Domains'
import { BackupsPage } from './pages/Backups'
import { SettingsPage } from './pages/Settings'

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
              {page === 'dashboard' ? <Dashboard {...pageProps} /> : null}
              {page === 'vps' ? <VpsPage {...pageProps} /> : null}
              {page === 'catalog' ? <CatalogPage {...pageProps} /> : null}
              {page === 'installations' ? <InstallationsPage {...pageProps} /> : null}
              {page === 'services' ? <ServicesPage {...pageProps} /> : null}
              {page === 'domains' ? <DomainsPage /> : null}
              {page === 'backups' ? <BackupsPage /> : null}
              {page === 'settings' ? <SettingsPage {...pageProps} /> : null}
            </div>
          </main>
        </div>
      </div>
    </ToastProvider>
  )
}

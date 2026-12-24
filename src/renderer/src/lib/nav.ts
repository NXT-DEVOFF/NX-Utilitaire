import type { AppInfo, Settings } from '@shared/types'

export type PageKey = 'dashboard' | 'vps' | 'catalog' | 'installations' | 'services' | 'domains' | 'backups' | 'monitoring' | 'settings'

export interface PageProps {
  navigate: (page: PageKey, params?: Record<string, string>) => void
  params: Record<string, string>
  settings: Settings | null
  appInfo: AppInfo | null
  onSettingsChange?: (settings: Settings) => void
}

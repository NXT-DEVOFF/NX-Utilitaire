import common from './en/common'
import dashboard from './en/dashboard'
import vps from './en/vps'
import catalog from './en/catalog'
import installations from './en/installations'
import services from './en/services'
import domains from './en/domains'
import backups from './en/backups'
import monitoring from './en/monitoring'
import settings from './en/settings'
import pterodactyl from './en/pterodactyl'
import steps from './en/steps'
import catalogData from './en/catalogData'
import sharedData from './en/sharedData'

/**
 * English dictionary. Keys are the exact French source strings passed to t()/useI18n().t().
 * Placeholders use {name} syntax and are replaced at runtime.
 */
export const EN_DICTIONARY: Record<string, string> = {
  ...common,
  ...dashboard,
  ...vps,
  ...catalog,
  ...pterodactyl,
  ...steps,
  ...installations,
  ...services,
  ...domains,
  ...backups,
  ...monitoring,
  ...settings,
  ...catalogData,
  ...sharedData
}

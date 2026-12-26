import type { AppUpdateMode, AppUpdateStatus } from '@shared/types'

export const APP_GITHUB_REPO = 'NXT-DEVOFF/NX-Utilitaire'
export const APP_REPO_URL = `https://github.com/${APP_GITHUB_REPO}`
export const APP_RELEASE_PAGE = `${APP_REPO_URL}/releases/latest`
export const APP_RELEASES_API_URL = `https://api.github.com/repos/${APP_GITHUB_REPO}/releases/latest`

export type AppUpdateErrorCode =
  | 'network'
  | 'rate-limit'
  | 'not-found'
  | 'invalid-release'
  | 'no-asset'
  | 'checksum-unavailable'
  | 'checksum'
  | 'signature'
  | 'permission'
  | 'portable-permission'
  | 'download'
  | 'config'
  | 'not-ready'
  | 'unknown'

export class AppUpdateError extends Error {
  readonly code: AppUpdateErrorCode

  constructor(code: AppUpdateErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'AppUpdateError'
    this.code = code
  }
}

/** French source messages shown by the interface (translated through the renderer dictionary). */
export const APP_UPDATE_ERROR_MESSAGES: Record<AppUpdateErrorCode, string> = {
  network: 'Impossible de joindre GitHub. Vérifiez votre connexion Internet.',
  'rate-limit': 'Limite de l’API GitHub atteinte. Réessayez dans quelques minutes.',
  'not-found': 'Aucune version publiée n’a été trouvée sur GitHub.',
  'invalid-release': 'La dernière version publiée sur GitHub est invalide.',
  'no-asset': 'La dernière version publiée ne contient pas de fichier de mise à jour.',
  'checksum-unavailable': 'L’empreinte de sécurité de la mise à jour est introuvable. Téléchargez la nouvelle version depuis GitHub.',
  checksum: 'Le fichier de mise à jour est corrompu ou son empreinte est invalide.',
  signature: 'La signature de la mise à jour n’a pas pu être vérifiée.',
  permission: 'Écriture impossible dans le dossier de mise à jour.',
  'portable-permission': 'Le dossier de l’application portable n’est pas accessible en écriture. Téléchargez la nouvelle version depuis GitHub.',
  download: 'Le téléchargement de la mise à jour a échoué. Réessayez plus tard.',
  config: 'Configuration de mise à jour introuvable.',
  'not-ready': 'Aucune mise à jour prête à être installée.',
  unknown: 'La mise à jour a échoué. Réessayez plus tard.'
}

export function describeAppUpdateError(err: unknown): string {
  if (err instanceof AppUpdateError) return APP_UPDATE_ERROR_MESSAGES[err.code]
  const raw = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase()
  if (/signature|not signed|publisher/.test(raw)) return APP_UPDATE_ERROR_MESSAGES.signature
  if (/checksum|sha512|sha256|corrupt|integrity/.test(raw)) return APP_UPDATE_ERROR_MESSAGES.checksum
  if (/portable/.test(raw) && /permission|eacces|eperm|writable/.test(raw)) return APP_UPDATE_ERROR_MESSAGES['portable-permission']
  if (/eacces|eperm|enospc|permission denied|access is denied/.test(raw)) return APP_UPDATE_ERROR_MESSAGES.permission
  if (/app-update\.yml|dev-app-update\.yml/.test(raw)) return APP_UPDATE_ERROR_MESSAGES.config
  if (/no published versions|latest version not found|\b404\b/.test(raw)) return APP_UPDATE_ERROR_MESSAGES['not-found']
  if (/\b403\b|\b429\b|rate limit/.test(raw)) return APP_UPDATE_ERROR_MESSAGES['rate-limit']
  if (/net::|enotfound|econnrefused|etimedout|econnreset|fetch failed|getaddrinfo|socket hang up|network|internet|offline/.test(raw)) {
    return APP_UPDATE_ERROR_MESSAGES.network
  }
  if (/cannot download|download/i.test(raw)) return APP_UPDATE_ERROR_MESSAGES.download
  return APP_UPDATE_ERROR_MESSAGES.unknown
}

export function createInitialAppUpdateStatus(mode: AppUpdateMode, currentVersion: string): AppUpdateStatus {
  const canCheck = mode === 'installed' || mode === 'portable'
  return {
    state: canCheck ? 'idle' : 'unsupported',
    mode,
    currentVersion,
    latestVersion: '',
    percent: 0,
    transferred: 0,
    total: 0,
    bytesPerSecond: 0,
    error: '',
    lastCheckedAt: '',
    autoCheck: canCheck,
    canCheck,
    canInstall: false,
    installOnQuit: false
  }
}

export function safeNumber(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

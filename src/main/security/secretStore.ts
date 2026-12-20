import { safeStorage } from 'electron'

// Secrets are encrypted with Electron safeStorage (Windows DPAPI on Windows)
// and stored as base64 strings. Nothing is ever written in clear text.

export function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

export function encryptSecret(plain: string | null | undefined): string | null {
  if (plain === undefined || plain === null || plain === '') return null
  if (!encryptionAvailable()) {
    throw new Error('Chiffrement Windows (DPAPI) indisponible : impossible d’enregistrer un secret.')
  }
  return safeStorage.encryptString(plain).toString('base64')
}

export function decryptSecret(enc: string | null | undefined): string {
  if (!enc) return ''
  if (!encryptionAvailable()) {
    throw new Error('Chiffrement Windows (DPAPI) indisponible : impossible de lire un secret.')
  }
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    throw new Error('Un secret enregistré ne peut pas être déchiffré (données ou session Windows différentes).')
  }
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.length > 0
}

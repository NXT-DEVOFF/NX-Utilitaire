import React, { createContext, useCallback, useContext, useMemo } from 'react'
import type { Language } from '@shared/types'
import { EN_DICTIONARY } from '../i18n'

// The current language is also kept at module level so pure helpers (dates, bytes, error
// formatting) and class components can translate without a React hook.
let currentLanguage: Language = 'fr'

export function getLanguage(): Language {
  return currentLanguage
}

export function setLanguage(language: Language): void {
  currentLanguage = language
}

export type Vars = Record<string, string | number>

export function translate(language: Language, source: string, vars?: Vars): string {
  let out = source
  if (language === 'en') {
    const found = EN_DICTIONARY[source]
    if (found !== undefined) out = found
  }
  if (vars) {
    for (const [key, value] of Object.entries(vars)) {
      out = out.split(`{${key}}`).join(String(value))
    }
  }
  return out
}

/** Translate a French source string with the active language (module-level fallback). */
export function t(source: string, vars?: Vars): string {
  return translate(currentLanguage, source, vars)
}

const LanguageContext = createContext<Language>('fr')

export function LanguageProvider({ language, children }: { language: Language; children: React.ReactNode }): JSX.Element {
  currentLanguage = language
  const value = useMemo(() => language, [language])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useI18n(): { language: Language; t: (source: string, vars?: Vars) => string } {
  const language = useContext(LanguageContext)
  const tr = useCallback((source: string, vars?: Vars) => translate(language, source, vars), [language])
  return { language, t: tr }
}

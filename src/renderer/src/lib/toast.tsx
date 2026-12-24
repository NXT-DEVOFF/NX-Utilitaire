import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { cn } from './utils'
import { t } from './i18n'

type ToastTone = 'success' | 'error' | 'info' | 'warn'

interface ToastItem {
  id: number
  tone: ToastTone
  title: string
  message?: string
}

interface ToastApi {
  push: (tone: ToastTone, title: string, message?: string) => void
  success: (title: string, message?: string) => void
  error: (title: string, message?: string) => void
  info: (title: string, message?: string) => void
  warn: (title: string, message?: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

let counter = 0

export function ToastProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }): JSX.Element {
  const [items, setItems] = useState<ToastItem[]>([])

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const push = useCallback(
    (tone: ToastTone, title: string, message?: string) => {
      if (!enabled) return
      const id = ++counter
      setItems((prev) => [...prev.slice(-4), { id, tone, title, message }])
      window.setTimeout(() => remove(id), tone === 'error' ? 7000 : 4500)
    },
    [enabled, remove]
  )

  const api = useMemo<ToastApi>(
    () => ({
      push,
      success: (title, message) => push('success', title, message),
      error: (title, message) => push('error', title, message),
      info: (title, message) => push('info', title, message),
      warn: (title, message) => push('warn', title, message)
    }),
    [push]
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2.5">
        {items.map((item) => {
          const tones: Record<ToastTone, string> = {
            success: 'border-emerald-500/25 bg-toast-success text-emerald-50',
            error: 'border-rose-500/30 bg-toast-error text-rose-50',
            warn: 'border-amber-500/25 bg-toast-warn text-amber-50',
            info: 'border-linehi bg-toast-info text-ink'
          }
          const icons: Record<ToastTone, JSX.Element> = {
            success: <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-emerald-400" />,
            error: <XCircle size={17} className="mt-0.5 shrink-0 text-rose-400" />,
            warn: <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-400" />,
            info: <Info size={17} className="mt-0.5 shrink-0 text-ink-muted" />
          }
          return (
            <div key={item.id} className={cn('pointer-events-auto flex items-start gap-3 rounded-lg border px-3.5 py-3 shadow-xl animate-slideIn', tones[item.tone])}>
              {icons[item.tone]}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{item.title}</p>
                {item.message ? <p className="mt-0.5 break-words text-xs leading-relaxed opacity-80">{item.message}</p> : null}
              </div>
              <button onClick={() => remove(item.id)} className="rounded-md p-1 opacity-60 transition hover:bg-overlay/15 hover:opacity-100" aria-label={t('Fermer')}>
                <X size={14} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast doit être utilisé dans ToastProvider.')
  return ctx
}

import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Loader2, X } from 'lucide-react'
import { cn } from '../lib/utils'

// ---------- Button ----------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'success'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: 'xs' | 'sm' | 'md'
  loading?: boolean
  icon?: React.ReactNode
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-[#F4F4F5] text-on-accent shadow-[0_1px_2px_rgba(0,0,0,0.5)] hover:bg-white active:scale-[0.98]',
  secondary: 'border border-linehi bg-cardhi text-ink-soft hover:border-white/20 hover:text-ink',
  ghost: 'text-ink-muted hover:bg-white/5 hover:text-ink',
  outline: 'border border-linehi bg-transparent text-ink-soft hover:bg-white/5 hover:text-ink',
  danger: 'border border-rose-500/30 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
  success: 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
}

const BUTTON_SIZES = {
  xs: 'h-7 gap-1.5 rounded-lg px-2.5 text-xs',
  sm: 'h-8.5 gap-1.5 rounded-lg px-3 text-xs',
  md: 'h-10 gap-2 rounded-xl px-4 text-sm'
}

export function Button({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest }: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-semibold transition duration-150 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        size === 'md' ? 'h-10 gap-2 rounded-xl px-4 text-sm' : BUTTON_SIZES[size],
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 size={size === 'md' ? 16 : 14} className="animate-spin" /> : icon}
      {children}
    </button>
  )
}

// ---------- Badge ----------

type BadgeTone = 'gray' | 'green' | 'red' | 'amber' | 'violet' | 'blue' | 'sky' | 'rose'

const BADGE_TONES: Record<BadgeTone, string> = {
  gray: 'border-linehi bg-white/5 text-ink-soft',
  green: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  red: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  amber: 'border-amber-500/25 bg-amber-500/10 text-amber-300',
  violet: 'border-accent/35 bg-accent/15 text-accent-soft',
  blue: 'border-accent2/30 bg-accent2/10 text-ink-soft',
  sky: 'border-accent2/30 bg-accent2/10 text-ink-soft',
  rose: 'border-pink-500/30 bg-pink-500/10 text-pink-300'
}

export function Badge({ tone = 'gray', children, className, dot }: { tone?: BadgeTone; children: React.ReactNode; className?: string; dot?: boolean }): JSX.Element {
  const dotColors: Record<BadgeTone, string> = {
    gray: 'bg-zinc-400',
    green: 'bg-emerald-400',
    red: 'bg-rose-400',
    amber: 'bg-amber-400',
    violet: 'bg-accent-soft',
    blue: 'bg-accent2',
    sky: 'bg-accent2',
    rose: 'bg-pink-400'
  }
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-5', BADGE_TONES[tone], className)}>
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', dotColors[tone])} /> : null}
      {children}
    </span>
  )
}

// ---------- Card ----------

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div className={cn('card', className)} {...rest}>
      {children}
    </div>
  )
}

// ---------- Form controls ----------

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  const { className, ...rest } = props
  return <input {...rest} className={cn('input-base', className)} />
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>): JSX.Element {
  const { className, ...rest } = props
  return <textarea {...rest} className={cn('input-base min-h-[96px] resize-y', className)} />
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>): JSX.Element {
  const { className, children, ...rest } = props
  return (
    <select {...rest} className={cn('input-base appearance-none bg-[length:16px] pr-9', className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23A1A1AA' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")", backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
      {children}
    </select>
  )
}

export function Field({
  label,
  required,
  error,
  help,
  children,
  className
}: {
  label?: string
  required?: boolean
  error?: string | null
  help?: string
  children: React.ReactNode
  className?: string
}): JSX.Element {
  return (
    <div className={className}>
      {label ? (
        <label className="label-base">
          {label}
          {required ? <span className="ml-1 text-accent-soft">*</span> : null}
        </label>
      ) : null}
      {children}
      {error ? <p className="mt-1.5 text-xs font-medium text-rose-400">{error}</p> : help && !error ? <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{help}</p> : null}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  description
}: {
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
  label: React.ReactNode
  description?: React.ReactNode
}): JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex w-full items-start justify-between gap-4 text-left disabled:opacity-50">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description ? <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">{description}</span> : null}
      </span>
      <span className={cn('relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition', checked ? 'border-accent/60 bg-accent' : 'border-linehi bg-panel')}>
        <span className={cn('absolute top-[2px] h-[18px] w-[18px] rounded-full shadow transition-all', checked ? 'left-[22px] bg-on-accent' : 'left-[3px] bg-white')} />
      </span>
    </button>
  )
}

// ---------- Progress ----------

export function ProgressBar({ value, tone = 'primary', className, height = 8 }: { value: number; tone?: 'primary' | 'green' | 'amber' | 'rose' | 'muted'; className?: string; height?: number }): JSX.Element {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const tones: Record<string, string> = {
    primary: 'from-accent to-accent2',
    green: 'from-emerald-500 to-emerald-400',
    amber: 'from-amber-500 to-amber-400',
    rose: 'from-rose-500 to-rose-400',
    muted: 'from-[#A1A1AA] to-[#71717A]'
  }
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-white/[0.06]', className)} style={{ height }}>
      <div className={cn('h-full rounded-full bg-gradient-to-r transition-all duration-500', tones[tone])} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Spinner({ size = 18, className }: { size?: number; className?: string }): JSX.Element {
  return <Loader2 size={size} className={cn('animate-spin text-accent-soft', className)} />
}

export function EmptyState({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-linehi bg-panel/30 px-6 py-12 text-center">
      {icon ? <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-linehi bg-card text-ink-muted">{icon}</div> : null}
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {description ? <p className="mt-1.5 max-w-md text-xs leading-relaxed text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

// ---------- Modal ----------

const MODAL_SIZES = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', '2xl': 'max-w-5xl' }

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  size = 'lg'
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  icon?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
  size?: keyof typeof MODAL_SIZES
}): JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fadeIn" onClick={onClose} />
      <div className={cn('relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-linehi bg-panel shadow-2xl animate-fadeIn', MODAL_SIZES[size])}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          {icon}
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{subtitle}</p> : null}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-ink-muted transition hover:bg-white/5 hover:text-ink" aria-label="Fermer">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-base/40 px-5 py-3.5">{footer}</div> : null}
      </div>
    </div>,
    document.body
  )
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirmer',
  danger,
  loading,
  onConfirm,
  onClose
}: {
  open: boolean
  title: string
  message: React.ReactNode
  confirmLabel?: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onClose: () => void
}): JSX.Element {
  return (
    <Modal
      open={open}
      onClose={loading ? () => undefined : onClose}
      title={title}
      size="sm"
      icon={
        danger ? (
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300">
            <AlertTriangle size={18} />
          </div>
        ) : undefined
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            Annuler
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-ink-soft">{message}</div>
    </Modal>
  )
}

// ---------- Page header ----------

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }): JSX.Element {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

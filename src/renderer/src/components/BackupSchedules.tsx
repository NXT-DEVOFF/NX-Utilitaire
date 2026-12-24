import React, { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock, Pencil, Play, Plus, Power, Trash2 } from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, Field, Input, Modal, Select, Spinner, Toggle } from './ui'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { cn, errText, formatDate, truncate } from '../lib/utils'
import { validateLabel } from '@shared/validators'
import type { BackupSchedule, BackupScheduleFrequency, Vps } from '@shared/types'

export interface BackupPresetOption {
  key: string
  label: string
  hint: string
}

interface Props {
  vpsList: Vps[]
  presets: BackupPresetOption[]
  refreshKey?: number
  onBackupCreated?: () => void
}

export function BackupSchedules({ vpsList, presets, refreshKey = 0, onBackupCreated }: Props): JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const [schedules, setSchedules] = useState<BackupSchedule[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [vpsId, setVpsId] = useState('')
  const [label, setLabel] = useState(() => t('Sauvegarde planifiée'))
  const [includes, setIncludes] = useState<string[]>(['etc', 'opt', 'databases'])
  const [frequency, setFrequency] = useState<BackupScheduleFrequency>('daily')
  const [timeOfDay, setTimeOfDay] = useState('02:00')
  const [intervalHours, setIntervalHours] = useState('24')
  const [enabled, setEnabled] = useState(true)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const formErrorRef = useRef<HTMLDivElement | null>(null)
  const [busy, setBusy] = useState<{ id: string; action: 'run' | 'toggle' } | null>(null)
  const [deleting, setDeleting] = useState<BackupSchedule | null>(null)

  const frequencyLabel = (s: BackupSchedule): string =>
    s.frequency === 'daily'
      ? t('Chaque jour à {time}', { time: s.timeOfDay })
      : t('Toutes les {hours} h', { hours: s.intervalHours })

  const load = useCallback(async () => {
    try {
      setSchedules(await window.nx.backups.schedules())
    } catch (err) {
      toast.error(t('Chargement des planifications impossible'), t(errText(err)))
    } finally {
      setLoading(false)
    }
  }, [toast, t])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  // The error banner sits at the top of the scrollable form: bring it into view when a validation fails.
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])

  const toggleInclude = (key: string): void => {
    setIncludes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const openCreate = (): void => {
    setEditingId('')
    setVpsId(vpsList.find((v) => v.status === 'online')?.id || vpsList[0]?.id || '')
    setLabel(t('Sauvegarde planifiée'))
    setIncludes(['etc', 'opt', 'databases'])
    setFrequency('daily')
    setTimeOfDay('02:00')
    setIntervalHours('24')
    setEnabled(true)
    setFormError('')
    setOpen(true)
  }

  const openEdit = (s: BackupSchedule): void => {
    setEditingId(s.id)
    setVpsId(s.vpsId)
    setLabel(s.label)
    setIncludes(s.includes)
    setFrequency(s.frequency)
    setTimeOfDay(s.timeOfDay || '02:00')
    setIntervalHours(String(s.intervalHours || 24))
    setEnabled(s.enabled)
    setFormError('')
    setOpen(true)
  }

  const submit = async (): Promise<void> => {
    const labelErr = validateLabel(label.trim())
    if (labelErr) {
      setFormError(labelErr)
      return
    }
    if (!vpsId) {
      setFormError('Choisissez un VPS.')
      return
    }
    if (includes.length === 0) {
      setFormError('Sélectionnez au moins un élément à sauvegarder.')
      return
    }
    if (frequency === 'daily' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) {
      setFormError('Heure invalide (format attendu : HH:MM).')
      return
    }
    const hours = Number(intervalHours)
    if (frequency === 'hours' && (!Number.isInteger(hours) || hours < 1 || hours > 168)) {
      setFormError('Intervalle invalide (nombre entier de 1 à 168 heures).')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const saved = await window.nx.backups.saveSchedule({
        id: editingId || undefined,
        vpsId,
        label: label.trim(),
        includes,
        frequency,
        timeOfDay: frequency === 'daily' ? timeOfDay : '',
        intervalHours: frequency === 'hours' ? hours : 0,
        enabled
      })
      setSchedules((prev) => {
        const exists = prev.some((s) => s.id === saved.id)
        return exists ? prev.map((s) => (s.id === saved.id ? saved : s)) : [...prev, saved]
      })
      setOpen(false)
      toast.success(
        editingId ? t('Planification modifiée') : t('Planification créée'),
        saved.enabled ? t('Prochaine exécution : {date}.', { date: formatDate(saved.nextRunAt) }) : t('La planification est désactivée.')
      )
    } catch (err) {
      setFormError(errText(err))
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async (s: BackupSchedule): Promise<void> => {
    setBusy({ id: s.id, action: 'toggle' })
    try {
      const saved = await window.nx.backups.saveSchedule({
        id: s.id,
        vpsId: s.vpsId,
        label: s.label,
        includes: s.includes,
        frequency: s.frequency,
        timeOfDay: s.timeOfDay,
        intervalHours: s.intervalHours,
        enabled: !s.enabled
      })
      setSchedules((prev) => prev.map((x) => (x.id === saved.id ? saved : x)))
      if (saved.enabled) {
        toast.success(t('Planification activée'), t('Prochaine exécution : {date}.', { date: formatDate(saved.nextRunAt) }))
      } else {
        toast.success(t('Planification désactivée'), t('Aucune sauvegarde automatique ne sera lancée pour cette planification.'))
      }
    } catch (err) {
      toast.error(t('Mise à jour impossible'), t(errText(err)))
    } finally {
      setBusy(null)
    }
  }

  const runNow = async (s: BackupSchedule): Promise<void> => {
    setBusy({ id: s.id, action: 'run' })
    try {
      const updated = await window.nx.backups.runScheduleNow(s.id)
      setSchedules((prev) => prev.map((x) => (x.id === s.id ? updated : x)))
      toast.success(
        t('Sauvegarde planifiée exécutée'),
        t('Archive créée sur « {vps} » le {date}.', { vps: s.vpsName, date: formatDate(updated.lastRunAt) })
      )
      onBackupCreated?.()
    } catch (err) {
      toast.error(t('Sauvegarde planifiée impossible'), t(errText(err)))
      void load()
      onBackupCreated?.()
    } finally {
      setBusy(null)
    }
  }

  const remove = async (): Promise<void> => {
    if (!deleting) return
    const id = deleting.id
    setDeleting(null)
    try {
      await window.nx.backups.removeSchedule(id)
      setSchedules((prev) => prev.filter((s) => s.id !== id))
      toast.success(t('Planification supprimée'), t('Les sauvegardes déjà créées sont conservées.'))
    } catch (err) {
      toast.error(t('Suppression impossible'), t(errText(err)))
    }
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-soft">
            <CalendarClock size={18} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">{t('Sauvegardes planifiées')}</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
              {t(
                'L’application lance ces sauvegardes tant qu’elle est ouverte (vérification chaque minute). Le poste doit rester allumé et l’application ouverte. Les archives restent sur le VPS : téléchargez-les depuis la liste ci-dessus.'
              )}
            </p>
          </div>
        </div>
        <Button size="sm" icon={<Plus size={14} />} onClick={openCreate} disabled={vpsList.length === 0}>
          {t('Nouvelle planification')}
        </Button>
      </div>

      {loading ? (
        <div className="flex h-24 items-center justify-center"><Spinner size={20} /></div>
      ) : schedules.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-5 text-center text-xs text-ink-muted">
          {t('Aucune planification. Créez-en une pour sauvegarder automatiquement un VPS chaque jour ou à intervalle régulier.')}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-line text-[11px] uppercase tracking-wider text-ink-muted">
              <tr>
                <th className="px-3 py-2.5 font-semibold">{t('Planification')}</th>
                <th className="px-3 py-2.5 font-semibold">VPS</th>
                <th className="px-3 py-2.5 font-semibold">{t('Fréquence')}</th>
                <th className="px-3 py-2.5 font-semibold">{t('Prochaine exécution')}</th>
                <th className="px-3 py-2.5 font-semibold">{t('Dernière exécution')}</th>
                <th className="px-3 py-2.5 text-right font-semibold">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {schedules.map((s) => {
                const rowBusy = busy?.id === s.id
                const anyBusy = Boolean(busy)
                return (
                  <tr key={s.id} className="align-top hover:bg-overlay/[0.02]">
                    <td className="px-3 py-3.5">
                      <p className="font-semibold text-ink">{s.label}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {s.includes.map((inc) => (
                          <span key={inc} className="rounded-md border border-line bg-panel/60 px-1.5 py-0.5 text-[10px] text-ink-muted">
                            {t(presets.find((p) => p.key === inc)?.label.split(' (')[0] ?? inc)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-xs font-medium text-ink-soft">{s.vpsName}</td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-xs text-ink-soft">{frequencyLabel(s)}</td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-xs text-ink-soft">
                      {s.enabled ? formatDate(s.nextRunAt) : <Badge tone="gray">{t('Désactivée')}</Badge>}
                    </td>
                    <td className="px-3 py-3.5">
                      {s.lastRunAt ? (
                        <>
                          <Badge tone={s.lastStatus === 'success' ? 'green' : 'red'} dot>
                            {s.lastStatus === 'success' ? t('Réussie') : t('Échouée')}
                          </Badge>
                          <p className="mt-1 text-[11px] text-ink-muted">{formatDate(s.lastRunAt)}</p>
                          {s.lastStatus === 'failed' && s.lastError ? (
                            <p className="mt-1 max-w-[240px] text-[11px] leading-relaxed text-rose-300" title={t(s.lastError)}>
                              {t(truncate(s.lastError, 180))}
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-xs text-ink-faint">{t('Jamais')}</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<Play size={12} />}
                            loading={rowBusy && busy?.action === 'run'}
                            disabled={anyBusy}
                            onClick={() => void runNow(s)}
                          >
                            {t('Exécuter')}
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<Power size={12} />}
                            loading={rowBusy && busy?.action === 'toggle'}
                            disabled={anyBusy}
                            onClick={() => void toggleEnabled(s)}
                          >
                            {s.enabled ? t('Désactiver') : t('Activer')}
                          </Button>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => openEdit(s)}
                            disabled={anyBusy}
                            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-overlay/[0.05] hover:text-ink disabled:opacity-50"
                            title={t('Modifier')}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            onClick={() => setDeleting(s)}
                            disabled={anyBusy}
                            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                            title={t('Supprimer')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => {
          if (!saving) setOpen(false)
        }}
        title={editingId ? t('Modifier la planification') : t('Nouvelle planification')}
        subtitle={t('Une sauvegarde sera créée sur le VPS choisi aux horaires prévus, tant que l’application est ouverte.')}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              {t('Annuler')}
            </Button>
            <Button loading={saving} icon={<CalendarClock size={15} />} onClick={() => void submit()}>
              {editingId ? t('Enregistrer') : t('Créer la planification')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError ? (
            <div ref={formErrorRef} role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {t(formError)}
            </div>
          ) : null}
          <Field label={t('VPS cible')} required>
            <Select value={vpsId} onChange={(e) => setVpsId(e.target.value)} disabled={saving}>
              {vpsList.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.host}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Nom de la sauvegarde')} required>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('Sauvegarde planifiée')} disabled={saving} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Fréquence')} required>
              <Select value={frequency} onChange={(e) => setFrequency(e.target.value as BackupScheduleFrequency)} disabled={saving}>
                <option value="daily">{t('Quotidienne')}</option>
                <option value="hours">{t('Toutes les N heures')}</option>
              </Select>
            </Field>
            {frequency === 'daily' ? (
              <Field label={t('Heure (fuseau du poste)')} required>
                <Input type="time" value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value)} disabled={saving} />
              </Field>
            ) : (
              <Field label={t('Intervalle (heures)')} required help={t('Nombre entier de 1 à 168 heures.')}>
                <Input type="number" min={1} max={168} value={intervalHours} onChange={(e) => setIntervalHours(e.target.value)} disabled={saving} />
              </Field>
            )}
          </div>
          <div>
            <p className="label-base">{t('Éléments à sauvegarder')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {presets.map((p) => {
                const checked = includes.includes(p.key)
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => toggleInclude(p.key)}
                    disabled={saving}
                    className={cn(
                      'flex items-start gap-2.5 rounded-xl border p-3 text-left transition',
                      checked ? 'border-accent/45 bg-accent/10' : 'border-line bg-panel/40 hover:border-linehi'
                    )}
                  >
                    <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border', checked ? 'border-accent bg-accent text-on-accent' : 'border-linehi')}>
                      {checked ? <span className="h-1.5 w-1.5 rounded-full bg-on-accent" /> : null}
                    </span>
                    <span>
                      <span className="block text-xs font-semibold text-ink">{t(p.label)}</span>
                      <span className="mt-0.5 block text-[11px] text-ink-muted">{t(p.hint)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            disabled={saving}
            label={t('Planification active')}
            description={t('Désactivez-la pour la conserver sans l’exécuter.')}
          />
          <p className="text-[11px] leading-relaxed text-ink-faint">
            {frequency === 'daily'
              ? t('L’heure quotidienne suit le fuseau horaire de ce poste.')
              : t('L’intervalle est calculé à partir de l’heure locale de ce poste.')}{' '}
            {t('Les sauvegardes automatiques ne sont pas téléchargées : l’archive reste sur le VPS.')}
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t('Supprimer cette planification ?')}
        message={
          <>
            {t('La planification')} <strong className="text-ink">{deleting?.label}</strong>{' '}
            {t('sera supprimée. Les sauvegardes déjà créées sont conservées et aucune nouvelle sauvegarde automatique ne sera lancée.')}
          </>
        }
        confirmLabel={t('Supprimer la planification')}
        danger
        onConfirm={() => void remove()}
      />
    </Card>
  )
}

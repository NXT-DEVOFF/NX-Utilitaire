import React, { useCallback, useEffect, useState } from 'react'
import { Archive, CheckCircle2, Download, FolderOpen, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Spinner } from '../components/ui'
import { BackupSchedules } from '../components/BackupSchedules'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { cn, copyText, errText, formatBytes, formatDate } from '../lib/utils'
import { validateLabel } from '@shared/validators'
import type { Backup, Vps } from '@shared/types'

const PRESETS: { key: string; label: string; hint: string }[] = [
  { key: 'etc', label: 'Configurations système (/etc)', hint: 'Nginx, PHP, services, cron…' },
  { key: 'www', label: 'Sites web (/var/www)', hint: 'Panels et sites hébergés' },
  { key: 'opt', label: 'Services Docker Compose (/opt)', hint: 'Compose, configurations, données locales' },
  { key: 'docker_volumes', label: 'Volumes Docker (/var/lib/docker/volumes)', hint: 'Peut être volumineux' },
  { key: 'databases', label: 'Bases de données (dump MariaDB/MySQL)', hint: 'Toutes les bases, compressées' }
]

const STATUS_BADGE: Record<Backup['status'], { label: string; tone: 'sky' | 'green' | 'red' | 'amber' }> = {
  created: { label: 'Sur le VPS', tone: 'sky' },
  downloaded: { label: 'Téléchargée', tone: 'green' },
  verified: { label: 'Vérifiée', tone: 'green' },
  failed: { label: 'Échec', tone: 'red' }
}

export function BackupsPage(): JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const [backups, setBackups] = useState<Backup[]>([])
  const [vpsList, setVpsList] = useState<Vps[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [vpsId, setVpsId] = useState('')
  const [label, setLabel] = useState('')
  const [includes, setIncludes] = useState<string[]>(['etc', 'opt', 'databases'])
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState<Record<string, string>>({})
  const [deleting, setDeleting] = useState<Backup | null>(null)
  const [schedulesRefreshKey, setSchedulesRefreshKey] = useState(0)

  const load = useCallback(async () => {
    try {
      const [b, v] = await Promise.all([window.nx.backups.list(), window.nx.vps.list()])
      setBackups(b)
      setVpsList(v)
      setVpsId((prev) => prev || v.find((x) => x.status === 'online')?.id || v[0]?.id || '')
    } catch (err) {
      toast.error(t('Chargement des sauvegardes impossible'), t(errText(err)))
    } finally {
      setLoading(false)
    }
  }, [toast, t])

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A scheduled backup running in the background emits an activity event: refresh both lists.
  useEffect(() => {
    return window.nx.events.on((event) => {
      if (event.type === 'activity') {
        void load()
        setSchedulesRefreshKey((k) => k + 1)
      }
    })
  }, [load])

  const toggleInclude = (key: string): void => {
    setIncludes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const create = async (): Promise<void> => {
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
    setCreating(true)
    setFormError('')
    try {
      const created = await window.nx.backups.create({ vpsId, label: label.trim(), includes })
      setBackups((prev) => [created, ...prev])
      setOpen(false)
      setLabel('')
      toast.success(
        t('Sauvegarde créée'),
        t('{size} archivés sur « {vps} ». Téléchargez-la pour en garder une copie locale.', {
          size: formatBytes(created.sizeBytes),
          vps: created.vpsName
        })
      )
    } catch (err) {
      setFormError(errText(err))
    } finally {
      setCreating(false)
    }
  }

  const download = async (b: Backup): Promise<void> => {
    setBusy((x) => ({ ...x, [b.id]: 'download' }))
    try {
      const updated = await window.nx.backups.download(b.id)
      setBackups((prev) => prev.map((x) => (x.id === b.id ? updated : x)))
      toast.success(t('Sauvegarde téléchargée'), t('Empreinte SHA-256 vérifiée. Copie locale enregistrée dans le répertoire des sauvegardes.'))
    } catch (err) {
      toast.error(t('Téléchargement impossible'), t(errText(err)))
      void load()
    } finally {
      setBusy((x) => {
        const n = { ...x }
        delete n[b.id]
        return n
      })
    }
  }

  const verify = async (b: Backup): Promise<void> => {
    setBusy((x) => ({ ...x, [b.id]: 'verify' }))
    try {
      const updated = await window.nx.backups.verify(b.id)
      setBackups((prev) => prev.map((x) => (x.id === b.id ? updated : x)))
      if (updated.status === 'verified') toast.success(t('Intégrité vérifiée'), t(updated.note))
      else toast.error(t('Intégrité compromise'), t(updated.note))
    } catch (err) {
      toast.error(t('Vérification impossible'), t(errText(err)))
    } finally {
      setBusy((x) => {
        const n = { ...x }
        delete n[b.id]
        return n
      })
    }
  }

  const remove = async (): Promise<void> => {
    if (!deleting) return
    const id = deleting.id
    setDeleting(null)
    try {
      await window.nx.backups.remove(id)
      setBackups((prev) => prev.filter((x) => x.id !== id))
      toast.success(t('Sauvegarde supprimée'), t('L’archive distante et la copie locale éventuelle ont été supprimées.'))
    } catch (err) {
      toast.error(t('Suppression impossible'), t(errText(err)))
    }
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Sauvegardes')}
        description={t(
          'Sauvegardez les configurations, fichiers des panels, volumes Docker et bases de données de vos VPS. Les archives sont créées sur le serveur puis téléchargeables avec vérification d’intégrité SHA-256.'
        )}
        actions={
          <>
            <Button
              variant="secondary"
              icon={<FolderOpen size={15} />}
              onClick={() =>
                void window.nx.settings.openDirectory('backups').catch((e) => toast.error(t('Ouverture impossible'), t(errText(e))))
              }
            >
              {t('Dossier local')}
            </Button>
            <Button
              variant="secondary"
              icon={<RefreshCw size={15} />}
              onClick={() => {
                void load()
                setSchedulesRefreshKey((k) => k + 1)
              }}
            >
              {t('Rafraîchir')}
            </Button>
            <Button icon={<Plus size={16} />} onClick={() => { setFormError(''); setOpen(true) }} disabled={vpsList.length === 0}>
              {t('Nouvelle sauvegarde')}
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : backups.length === 0 ? (
        <EmptyState
          icon={<Archive size={22} />}
          title={t('Aucune sauvegarde')}
          description={t(
            'Créez une première sauvegarde manuelle d’un VPS ou une planification automatique : configurations système, sites, services Docker, volumes et bases de données.'
          )}
          action={
            <Button icon={<Plus size={16} />} onClick={() => setOpen(true)} disabled={vpsList.length === 0}>
              {t('Nouvelle sauvegarde')}
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="border-b border-line bg-panel/60 text-[11px] uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">{t('Sauvegarde')}</th>
                  <th className="px-4 py-3 font-semibold">VPS</th>
                  <th className="px-4 py-3 font-semibold">{t('Date')}</th>
                  <th className="px-4 py-3 font-semibold">{t('Taille')}</th>
                  <th className="px-4 py-3 font-semibold">{t('Statut')}</th>
                  <th className="px-4 py-3 text-right font-semibold">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {backups.map((b) => {
                  const badge = STATUS_BADGE[b.status]
                  const isBusy = Boolean(busy[b.id])
                  return (
                    <tr key={b.id} className="align-top hover:bg-overlay/[0.02]">
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-ink">{b.label}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {b.includes.map((inc) => (
                            <span key={inc} className="rounded-md border border-line bg-panel/60 px-1.5 py-0.5 text-[10px] text-ink-muted">
                              {t(PRESETS.find((p) => p.key === inc)?.label.split(' (')[0] ?? inc)}
                            </span>
                          ))}
                        </div>
                        <p className="mt-1.5 max-w-[300px] text-[11px] leading-relaxed text-ink-muted">{t(b.note)}</p>
                        {b.sha256 ? (
                          <button
                            onClick={() => { void copyText(b.sha256).then(() => toast.success(t('Empreinte SHA-256 copiée'))) }}
                            className="mt-1 block max-w-[300px] truncate font-mono text-[10px] text-ink-faint hover:text-ink-muted"
                            title={t('Copier l’empreinte : {hash}', { hash: b.sha256 })}
                          >
                            SHA-256 {b.sha256}
                          </button>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-ink-soft">
                        <p className="font-medium">{b.vpsName}</p>
                        <p className="mt-0.5 break-all font-mono text-[10px] text-ink-faint">{b.remotePath}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-ink-muted">{formatDate(b.createdAt)}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-ink-soft">{formatBytes(b.sizeBytes)}</td>
                      <td className="px-4 py-3.5">
                        <Badge tone={badge.tone} dot>{t(badge.label)}</Badge>
                        {b.localPath ? (
                          <p className="mt-1 max-w-[180px] truncate text-[10px] text-ink-faint" title={b.localPath}>
                            {t('Local : {name}', { name: b.localPath.split(/[\\/]/).pop() ?? '' })}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button size="xs" variant="secondary" icon={<Download size={12} />} loading={busy[b.id] === 'download'} disabled={isBusy} onClick={() => void download(b)}>
                            {t('Télécharger')}
                          </Button>
                          <Button size="xs" variant="secondary" icon={<ShieldCheck size={12} />} loading={busy[b.id] === 'verify'} disabled={isBusy} onClick={() => void verify(b)}>
                            {t('Vérifier')}
                          </Button>
                          <button
                            onClick={() => setDeleting(b)}
                            disabled={isBusy}
                            className="rounded-lg p-2 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                            title={t('Supprimer')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="mt-5">
        <BackupSchedules vpsList={vpsList} presets={PRESETS} refreshKey={schedulesRefreshKey} onBackupCreated={() => void load()} />
      </div>

      <Card className="mt-5 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">{t('Comment ça marche')}</h2>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-ink-muted">
              <li>
                • {t('L’archive')} <span className="font-mono">.tar.gz</span>{' '}
                {t('est créée sur le VPS dans')} <span className="font-mono">/var/backups/nx-utilitaire</span>{' '}
                {t('(connexion chiffrée SSH, droits root via sudo).')}
              </li>
              <li>
                • {t('Le dump des bases utilise')} <span className="font-mono">mariadb-dump</span> / <span className="font-mono">mysqldump</span>{' '}
                {t('avec')} <span className="font-mono">--single-transaction</span>.
              </li>
              <li>• {t('Le téléchargement copie l’archive dans votre répertoire local et vérifie son empreinte SHA-256.')}</li>
              <li>• {t('« Vérifier » recalcule l’empreinte sur le VPS et sur la copie locale si elle existe.')}</li>
              <li>
                • {t('Les sauvegardes planifiées sont lancées par l’application (vérification chaque minute) tant qu’elle est ouverte ; le résultat et la prochaine date s’affichent dans la planification.')}
              </li>
            </ul>
          </div>
        </div>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Nouvelle sauvegarde')}
        subtitle={t('Une archive sera créée sur le VPS cible. Le VPS doit être joignable en SSH (avec droits sudo ou root).')}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={creating}>
              {t('Annuler')}
            </Button>
            <Button loading={creating} icon={<Archive size={15} />} onClick={() => void create()}>
              {creating ? t('Sauvegarde en cours…') : t('Créer la sauvegarde')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t('VPS cible')} required>
            <select className="input-base" value={vpsId} onChange={(e) => setVpsId(e.target.value)} disabled={creating}>
              {vpsList.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.host} {v.status === 'online' ? t('(en ligne)') : v.status === 'installing' ? t('(installation en cours)') : t('(non connecté)')}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Nom de la sauvegarde')} required error={formError && !formError.includes('VPS') && !formError.includes('élément') ? t(formError) : undefined}>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('Avant mise à jour panel')} disabled={creating} autoFocus />
          </Field>
          <div>
            <p className="label-base">{t('Éléments à sauvegarder')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {PRESETS.map((p) => {
                const checked = includes.includes(p.key)
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => toggleInclude(p.key)}
                    disabled={creating}
                    className={cn('flex items-start gap-2.5 rounded-xl border p-3 text-left transition', checked ? 'border-accent/45 bg-accent/10' : 'border-line bg-panel/40 hover:border-linehi')}
                  >
                    <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border', checked ? 'border-accent bg-accent text-on-accent' : 'border-linehi')}>
                      {checked ? <CheckCircle2 size={12} /> : null}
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
          {formError && (formError.includes('VPS') || formError.includes('élément')) ? <p className="text-xs text-rose-400">{t(formError)}</p> : null}
          {creating ? (
            <div className="flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-3 text-xs text-accent-soft">
              <Spinner size={14} /> {t('Archivage en cours sur le VPS… Cette opération peut prendre plusieurs minutes selon la taille des données.')}
            </div>
          ) : null}
          <p className="text-[11px] leading-relaxed text-ink-faint">
            {t('Les archives contiennent des fichiers sensibles (clés, configurations) : elles restent sur votre VPS et votre poste, sans aucun envoi vers un service externe.')}
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t('Supprimer cette sauvegarde ?')}
        message={
          <>
            {t('L’archive')} <strong className="text-ink">{deleting?.label}</strong>{' '}
            {t('sera supprimée du VPS et la copie locale éventuelle sera effacée. Cette action est irréversible.')}
          </>
        }
        confirmLabel={t('Supprimer définitivement')}
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}

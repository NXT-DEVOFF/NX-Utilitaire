import React, { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, ArrowUpCircle, ExternalLink, FileText, Play, RefreshCw, RotateCcw, Server, Square, Trash2, XCircle } from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Modal, PageHeader, Spinner } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { cn, errText, formatDate, timeAgo } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { ServiceInfo, ServiceStatus } from '@shared/types'
import { SOFTWARE_BY_ID } from '@shared/catalog'

const STATUS_META: Record<ServiceStatus, { label: string; tone: 'green' | 'amber' | 'gray' | 'violet' }> = {
  running: { label: 'En service', tone: 'green' },
  stopped: { label: 'Arrêté', tone: 'amber' },
  partial: { label: 'Partiel', tone: 'amber' },
  unknown: { label: 'Inconnu', tone: 'gray' }
}

export function ServicesPage({ navigate }: PageProps): JSX.Element {
  const toast = useToast()
  const { t } = useI18n()
  const [services, setServices] = useState<ServiceInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState<Record<string, string>>({})
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [logsFor, setLogsFor] = useState<ServiceInfo | null>(null)
  const [logsText, setLogsText] = useState('')
  const [logsLoading, setLogsLoading] = useState(false)
  const [confirm, setConfirm] = useState<{ service: ServiceInfo; action: 'stop' | 'restart' | 'uninstall' | 'update' } | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true)
      try {
        const data = await window.nx.services.list()
        setServices(data)
      } catch (err) {
        toast.error(t('Chargement des services impossible'), errText(err))
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [toast, t]
  )

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setBusyFor = (id: string, label: string): void => setBusy((b) => ({ ...b, [id]: label }))
  const clearBusyFor = (id: string): void =>
    setBusy((b) => {
      const next = { ...b }
      delete next[id]
      return next
    })

  const replaceService = (info: ServiceInfo): void => {
    setServices((prev) => prev.map((s) => (s.installationId === info.installationId ? { ...s, ...info } : s)))
  }

  const doAction = async (service: ServiceInfo, action: 'start' | 'stop' | 'restart'): Promise<void> => {
    setBusyFor(service.installationId, action)
    try {
      const info = await window.nx.services.action(service.installationId, action)
      replaceService(info)
      const labels = { start: 'démarré', stop: 'arrêté', restart: 'redémarré' }
      toast.success(
        t('Action effectuée'),
        t('{software} {action} sur « {vps} ».', {
          software: service.softwareName,
          action: t(labels[action]),
          vps: service.vpsName
        })
      )
    } catch (err) {
      toast.error(t('Action impossible'), errText(err))
    } finally {
      clearBusyFor(service.installationId)
    }
  }

  const refreshOne = async (service: ServiceInfo): Promise<void> => {
    setBusyFor(service.installationId, 'status')
    try {
      const info = await window.nx.services.status(service.installationId)
      replaceService(info)
    } catch (err) {
      toast.error(t('Statut indisponible'), errText(err))
    } finally {
      clearBusyFor(service.installationId)
    }
  }

  const openLogs = async (service: ServiceInfo): Promise<void> => {
    setLogsFor(service)
    setLogsText('')
    setLogsLoading(true)
    try {
      const text = await window.nx.services.logs(service.installationId)
      setLogsText(text)
    } catch (err) {
      setLogsText(t('Erreur : {message}', { message: errText(err) }))
    } finally {
      setLogsLoading(false)
    }
  }

  const checkUpdates = async (): Promise<void> => {
    setCheckingUpdates(true)
    try {
      const updated = await window.nx.services.checkUpdates()
      setServices(updated)
      const available = updated.filter((s) => s.updateAvailable).length
      const errors = updated.filter((s) => s.updateError).length
      if (available > 0) {
        toast.info(
          t('Mises à jour disponibles'),
          available === 1
            ? t('Un service dispose d’une version plus récente. Utilisez « Mettre à jour » pour l’installer.')
            : t('{count} services disposent d’une version plus récente. Utilisez « Mettre à jour » pour les installer.', { count: available })
        )
      } else if (errors > 0) {
        toast.warn(
          t('Vérification partielle'),
          errors === 1
            ? t('Un service n’a pas pu être vérifié (source officielle injoignable).')
            : t('{count} services n’ont pas pu être vérifiés (source officielle injoignable).', { count: errors })
        )
      } else {
        toast.success(t('Services à jour'), t('Aucune version plus récente détectée. Les piles Docker Compose peuvent être mises à jour avec « Mettre à jour l’image ».'))
      }
    } catch (err) {
      toast.error(t('Vérification impossible'), errText(err))
    } finally {
      setCheckingUpdates(false)
    }
  }

  const runConfirmed = async (): Promise<void> => {
    if (!confirm) return
    const { service, action } = confirm
    setConfirmBusy(true)
    try {
      if (action === 'uninstall') {
        await window.nx.services.uninstall(service.installationId)
        setServices((prev) => prev.filter((s) => s.installationId !== service.installationId))
        toast.success(t('Service désinstallé'), t('{software} a été retiré de « {vps} ».', { software: service.softwareName, vps: service.vpsName }))
      } else if (action === 'update') {
        const info = await window.nx.services.update(service.installationId)
        replaceService(info)
        const image = service.updateKind === 'image'
        const pterodactyl = service.softwareId === 'pterodactyl'
        toast.success(
          image ? t('Images mises à jour') : t('Mise à jour effectuée'),
          image
            ? t('{software} a été recréé avec les dernières images sur « {vps} ».', { software: service.softwareName, vps: service.vpsName })
            : pterodactyl
              ? t('{software} a été mis à jour ({from} → {to}) sur « {vps} ». Sauvegarde créée dans /var/backups/nx-utilitaire.', {
                  software: service.softwareName,
                  from: service.installedVersion ?? service.version,
                  to: service.latestVersion ?? info.installedVersion ?? '—',
                  vps: service.vpsName
                })
              : t('{software} a été mis à jour sur « {vps} ».', { software: service.softwareName, vps: service.vpsName })
        )
      } else {
        await doAction(service, action)
      }
      setConfirm(null)
    } catch (err) {
      toast.error(
        action === 'uninstall' ? t('Désinstallation impossible') : action === 'update' ? t('Mise à jour impossible') : t('Action impossible'),
        errText(err)
      )
    } finally {
      setConfirmBusy(false)
    }
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Services"
        description={t('Services réellement installés sur vos VPS. Le statut, les versions et les journaux sont interrogés en direct par SSH.')}
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />} loading={refreshing} onClick={() => void load(true)}>
              {t('Actualiser les statuts')}
            </Button>
            <Button variant="secondary" icon={<ArrowUpCircle size={15} />} loading={checkingUpdates} onClick={() => void checkUpdates()} disabled={services.length === 0}>
              {t('Vérifier les mises à jour')}
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : services.length === 0 ? (
        <EmptyState
          icon={<Activity size={22} />}
          title={t('Aucun service installé')}
          description={t('Les logiciels installés avec succès apparaissent ici. Vous pourrez démarrer, arrêter, redémarrer, consulter les journaux et désinstaller les services compatibles.')}
          action={<Button onClick={() => navigate('catalog')}>{t('Ouvrir le catalogue')}</Button>}
        />
      ) : (
        <div className="space-y-3">
          {services.map((s) => {
            const sw = SOFTWARE_BY_ID[s.softwareId]
            const meta = STATUS_META[s.status]
            const b = busy[s.installationId]
            const isBusy = Boolean(b)
            return (
              <Card key={s.installationId} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <SoftwareIcon icon={sw?.icon ?? 'boxes'} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-ink">{t(s.softwareName)}</h3>
                        <Badge tone={meta.tone} dot>{t(meta.label)}</Badge>
                        <Badge tone={s.type === 'docker' ? 'blue' : 'violet'}>{s.type === 'docker' ? 'Docker Compose' : 'systemd'}</Badge>
                        {s.updateAvailable ? (
                          <Badge tone="amber" dot>
                            {t('Mise à jour {from} → {to}', { from: s.installedVersion ?? s.version, to: s.latestVersion ?? '—' })}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        <span className="inline-flex items-center gap-1"><Server size={12} /> {s.vpsName}</span>
                        <span>{t('Installé le {date}', { date: formatDate(s.installedAt) })}</span>
                        {s.updatedAt ? <span>{t('Mis à jour le {date}', { date: formatDate(s.updatedAt) })}</span> : null}
                        {s.latestVersion && !s.updateAvailable ? <span>{t('Dernière version officielle : {version}', { version: s.latestVersion })}</span> : null}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        {s.adminUrl ? (
                          <a href={s.adminUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent-soft hover:text-ink">
                            {s.adminUrl} <ExternalLink size={12} />
                          </a>
                        ) : null}
                        {s.domain ? <Badge tone="sky">{s.domain}</Badge> : null}
                        <span className="font-mono text-[11px] text-ink-faint">{t('version installée : {version}', { version: s.installedVersion ?? s.version })}</span>
                      </div>
                      {s.detail ? <p className="mt-2 break-words font-mono text-[11px] leading-relaxed text-ink-muted">{t(s.detail)}</p> : null}
                      {s.updateError ? (
                        <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-300">
                          <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {t('Vérification des versions impossible : {error}', { error: t(s.updateError) })}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  {s.status !== 'running' ? (
                    <Button size="sm" variant="success" icon={<Play size={13} />} loading={b === 'start'} disabled={isBusy} onClick={() => void doAction(s, 'start')}>
                      {t('Démarrer')}
                    </Button>
                  ) : null}
                  {s.status === 'running' || s.status === 'partial' ? (
                    <>
                      <Button size="sm" variant="secondary" icon={<Square size={12} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'stop' })}>
                        {t('Arrêter')}
                      </Button>
                      <Button size="sm" variant="secondary" icon={<RotateCcw size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'restart' })}>
                        {t('Redémarrer')}
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={b === 'status' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshOne(s)}>
                    {t('Statut')}
                  </Button>
                  <Button size="sm" variant="secondary" icon={<FileText size={13} />} disabled={isBusy} onClick={() => void openLogs(s)}>
                    {t('Journaux')}
                  </Button>
                  {s.updateAvailable ? (
                    s.updatable ? (
                      <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'update' })}>
                        {t('Mettre à jour')}
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" icon={<ArrowUpCircle size={13} />} disabled title={t('Mise à jour automatique non prise en charge pour ce logiciel. Utilisez la procédure manuelle sur le VPS.')}>
                        {t('Mise à jour manuelle')}
                      </Button>
                    )
                  ) : s.updateKind === 'image' ? (
                    <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={13} />} disabled={isBusy} title={t('Récupère la dernière image officielle et recrée les conteneurs. Les volumes, données et fichiers de configuration sont conservés.')} onClick={() => setConfirm({ service: s, action: 'update' })}>
                      {t('Mettre à jour l’image')}
                    </Button>
                  ) : s.updateKind === 'version' && s.latestVersion && !s.updateError ? (
                    <Button size="sm" variant="ghost" icon={<ArrowUpCircle size={13} />} disabled title={t('Aucune version plus récente détectée. Utilisez « Vérifier les mises à jour » pour actualiser.')}>
                      {t('À jour')}
                    </Button>
                  ) : null}
                  <div className="ml-auto">
                    {s.uninstallable ? (
                      <Button size="sm" variant="danger" icon={<Trash2 size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'uninstall' })}>
                        {t('Désinstaller')}
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled title={t('Désinstallation non proposée pour ce logiciel (base de données ou service partagé comme Docker). Utilisez la procédure manuelle sur le VPS.')}>
                        {t('Désinstallation manuelle')}
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Modal
        open={Boolean(logsFor)}
        onClose={() => setLogsFor(null)}
        title={t('Journaux — {name}', { name: logsFor?.softwareName ?? '' })}
        subtitle={logsFor ? t('{vps} · 150 dernières lignes · secrets masqués', { vps: logsFor.vpsName }) : undefined}
        size="xl"
        icon={<FileText size={18} className="mt-1 text-accent-soft" />}
        footer={
          <Button variant="ghost" onClick={() => setLogsFor(null)}>
            {t('Fermer')}
          </Button>
        }
      >
        {logsLoading ? (
          <div className="flex h-48 items-center justify-center"><Spinner size={22} /></div>
        ) : (
          <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-log p-4 font-mono text-xs leading-relaxed text-zinc-300">{logsText}</pre>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={
          confirm?.action === 'uninstall'
            ? t('Désinstaller ce service ?')
            : confirm?.action === 'update'
              ? t('Mettre à jour ce service ?')
              : confirm?.action === 'stop'
                ? t('Arrêter ce service ?')
                : t('Redémarrer ce service ?')
        }
        message={
          confirm?.action === 'uninstall' ? (
            confirm?.service.type === 'docker' ? (
              <>
                <strong className="text-ink">{confirm?.service.softwareName}</strong> {t('sera supprimé de')} <strong className="text-ink">{confirm?.service.vpsName}</strong>{' '}
                {t(': conteneurs, volumes Docker et répertoire de la pile seront retirés. Cette action est irréversible.')}
              </>
            ) : (
              <>
                <strong className="text-ink">{confirm?.service.softwareName}</strong> {t('sera supprimé de')} <strong className="text-ink">{confirm?.service.vpsName}</strong>{' '}
                {t(': le service sera arrêté et retiré avec ses fichiers et configurations dédiés. Les autres services et les bases de données ne sont pas supprimés. Cette action est irréversible.')}
              </>
            )
          ) : confirm?.action === 'update' ? (
            confirm.service.updateKind === 'image' ? (
              <>
                <strong className="text-ink">{confirm.service.softwareName}</strong> {t('va télécharger les dernières images officielles et recréer ses conteneurs sur')}{' '}
                <strong className="text-ink">{confirm.service.vpsName}</strong>
                {t('. Les volumes, données et fichiers de configuration ne sont pas supprimés. Les conteneurs seront démarrés si nécessaire ; une courte interruption est possible.')}
              </>
            ) : confirm.service.softwareId === 'pterodactyl' ? (
              <>
                <strong className="text-ink">{confirm.service.softwareName}</strong> {t('sera mis à jour de la version')}{' '}
                <strong className="text-ink">{confirm.service.installedVersion ?? confirm.service.version}</strong> {t('vers')}{' '}
                <strong className="text-ink">{confirm.service.latestVersion}</strong> {t('sur')} <strong className="text-ink">{confirm.service.vpsName}</strong>
                {t('. Une sauvegarde complète (base « panel », .env et fichiers) sera d’abord créée dans')}{' '}
                <span className="font-mono">/var/backups/nx-utilitaire</span>.
                {/^v?1\./.test(confirm.service.installedVersion ?? confirm.service.version) && /^v?2\./.test(confirm.service.latestVersion ?? '') ? (
                  <> {t('Les fichiers 1.x seront conservés dans')} <span className="font-mono">/var/www/pterodactyl-1.x</span> {t('pour permettre un retour arrière.')}</>
                ) : null}{' '}
                {t('Le panel sera mis en maintenance, redémarré puis vérifié (services, version et accès web). La configuration et les données sont conservées ; une courte interruption est possible.')}
              </>
            ) : (
              <>
                <strong className="text-ink">{confirm.service.softwareName}</strong> {t('sera mis à jour de la version')}{' '}
                <strong className="text-ink">{confirm.service.installedVersion ?? confirm.service.version}</strong> {t('vers')}{' '}
                <strong className="text-ink">{confirm.service.latestVersion}</strong> {t('sur')} <strong className="text-ink">{confirm.service.vpsName}</strong>
                {t('. La configuration et les données sont conservées. Une courte interruption est possible.')}
              </>
            )
          ) : confirm?.action === 'stop' ? (
            <>
              {t('Le service')} <strong className="text-ink">{confirm?.service.softwareName}</strong> {t('sera arrêté sur')}{' '}
              <strong className="text-ink">{confirm?.service.vpsName}</strong>
              {t('. Les sites ou panels qui en dépendent deviendront indisponibles jusqu’au redémarrage.')}
            </>
          ) : (
            <>
              {t('Le service')} <strong className="text-ink">{confirm?.service.softwareName}</strong> {t('sera redémarré sur')}{' '}
              <strong className="text-ink">{confirm?.service.vpsName}</strong>
              {t('. Une courte interruption est possible.')}
            </>
          )
        }
        confirmLabel={
          confirm?.action === 'uninstall'
            ? t('Désinstaller')
            : confirm?.action === 'update'
              ? t('Mettre à jour')
              : confirm?.action === 'stop'
                ? t('Arrêter')
                : t('Redémarrer')
        }
        danger={confirm?.action !== 'restart' && confirm?.action !== 'update'}
        loading={confirmBusy}
        onConfirm={() => void runConfirmed()}
      />
    </div>
  )
}

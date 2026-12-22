import React, { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, ArrowUpCircle, ExternalLink, FileText, Play, RefreshCw, RotateCcw, Server, Square, Trash2, XCircle } from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Modal, PageHeader, Spinner } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { useToast } from '../lib/toast'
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
        toast.error('Chargement des services impossible', errText(err))
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [toast]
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
      toast.success('Action effectuée', `${service.softwareName} ${labels[action]} sur « ${service.vpsName} ».`)
    } catch (err) {
      toast.error('Action impossible', errText(err))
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
      toast.error('Statut indisponible', errText(err))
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
      setLogsText(`Erreur : ${errText(err)}`)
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
      if (available > 0) toast.info('Mises à jour disponibles', `${available} service(s) disposent d’une version plus récente. Utilisez « Mettre à jour » pour les installer.`)
      else if (errors > 0) toast.warn('Vérification partielle', `${errors} service(s) n’ont pas pu être vérifiés (source officielle injoignable).`)
      else toast.success('Services à jour', 'Aucune version plus récente détectée. Les piles Docker Compose peuvent être mises à jour avec « Mettre à jour l’image ».')
    } catch (err) {
      toast.error('Vérification impossible', errText(err))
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
        toast.success('Service désinstallé', `${service.softwareName} a été retiré de « ${service.vpsName} ».`)
      } else if (action === 'update') {
        const info = await window.nx.services.update(service.installationId)
        replaceService(info)
        const image = service.updateKind === 'image'
        toast.success(
          image ? 'Images mises à jour' : 'Mise à jour effectuée',
          image
            ? `${service.softwareName} a été recréé avec les dernières images sur « ${service.vpsName} ».`
            : `${service.softwareName} a été mis à jour sur « ${service.vpsName} ».`
        )
      } else {
        await doAction(service, action)
      }
      setConfirm(null)
    } catch (err) {
      toast.error(action === 'uninstall' ? 'Désinstallation impossible' : action === 'update' ? 'Mise à jour impossible' : 'Action impossible', errText(err))
    } finally {
      setConfirmBusy(false)
    }
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Services"
        description="Services réellement installés sur vos VPS. Le statut, les versions et les journaux sont interrogés en direct par SSH."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />} loading={refreshing} onClick={() => void load(true)}>
              Actualiser les statuts
            </Button>
            <Button variant="secondary" icon={<ArrowUpCircle size={15} />} loading={checkingUpdates} onClick={() => void checkUpdates()} disabled={services.length === 0}>
              Vérifier les mises à jour
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : services.length === 0 ? (
        <EmptyState
          icon={<Activity size={22} />}
          title="Aucun service installé"
          description="Les logiciels installés avec succès apparaissent ici. Vous pourrez démarrer, arrêter, redémarrer, consulter les journaux et désinstaller les services compatibles."
          action={<Button onClick={() => navigate('catalog')}>Ouvrir le catalogue</Button>}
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
                        <h3 className="text-[15px] font-semibold text-ink">{s.softwareName}</h3>
                        <Badge tone={meta.tone} dot>{meta.label}</Badge>
                        <Badge tone={s.type === 'docker' ? 'blue' : 'violet'}>{s.type === 'docker' ? 'Docker Compose' : 'systemd'}</Badge>
                        {s.updateAvailable ? (
                          <Badge tone="amber" dot>
                            Mise à jour {s.installedVersion ?? s.version} → {s.latestVersion}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        <span className="inline-flex items-center gap-1"><Server size={12} /> {s.vpsName}</span>
                        <span>Installé le {formatDate(s.installedAt)}</span>
                        {s.updatedAt ? <span>Mis à jour le {formatDate(s.updatedAt)}</span> : null}
                        {s.latestVersion && !s.updateAvailable ? <span>Dernière version officielle : {s.latestVersion}</span> : null}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        {s.adminUrl ? (
                          <a href={s.adminUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent-soft hover:text-ink">
                            {s.adminUrl} <ExternalLink size={12} />
                          </a>
                        ) : null}
                        {s.domain ? <Badge tone="sky">{s.domain}</Badge> : null}
                        <span className="font-mono text-[11px] text-ink-faint">version installée : {s.installedVersion ?? s.version}</span>
                      </div>
                      {s.detail ? <p className="mt-2 break-words font-mono text-[11px] leading-relaxed text-ink-muted">{s.detail}</p> : null}
                      {s.updateError ? (
                        <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-300">
                          <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Vérification des versions impossible : {s.updateError}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  {s.status !== 'running' ? (
                    <Button size="sm" variant="success" icon={<Play size={13} />} loading={b === 'start'} disabled={isBusy} onClick={() => void doAction(s, 'start')}>
                      Démarrer
                    </Button>
                  ) : null}
                  {s.status === 'running' || s.status === 'partial' ? (
                    <>
                      <Button size="sm" variant="secondary" icon={<Square size={12} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'stop' })}>
                        Arrêter
                      </Button>
                      <Button size="sm" variant="secondary" icon={<RotateCcw size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'restart' })}>
                        Redémarrer
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={b === 'status' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshOne(s)}>
                    Statut
                  </Button>
                  <Button size="sm" variant="secondary" icon={<FileText size={13} />} disabled={isBusy} onClick={() => void openLogs(s)}>
                    Journaux
                  </Button>
                  {s.updateAvailable ? (
                    s.updatable ? (
                      <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'update' })}>
                        Mettre à jour
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" icon={<ArrowUpCircle size={13} />} disabled title="Mise à jour automatique non prise en charge pour ce logiciel. Utilisez la procédure manuelle sur le VPS.">
                        Mise à jour manuelle
                      </Button>
                    )
                  ) : s.updateKind === 'image' ? (
                    <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={13} />} disabled={isBusy} title="Récupère la dernière image officielle et recrée les conteneurs. Les volumes, données et fichiers de configuration sont conservés." onClick={() => setConfirm({ service: s, action: 'update' })}>
                      Mettre à jour l’image
                    </Button>
                  ) : s.updateKind === 'version' && s.latestVersion && !s.updateError ? (
                    <Button size="sm" variant="ghost" icon={<ArrowUpCircle size={13} />} disabled title="Aucune version plus récente détectée. Utilisez « Vérifier les mises à jour » pour actualiser.">
                      À jour
                    </Button>
                  ) : null}
                  <div className="ml-auto">
                    {s.uninstallable ? (
                      <Button size="sm" variant="danger" icon={<Trash2 size={13} />} disabled={isBusy} onClick={() => setConfirm({ service: s, action: 'uninstall' })}>
                        Désinstaller
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled title="Désinstallation non proposée pour ce logiciel (base de données ou service partagé comme Docker). Utilisez la procédure manuelle sur le VPS.">
                        Désinstallation manuelle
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
        title={`Journaux — ${logsFor?.softwareName ?? ''}`}
        subtitle={logsFor ? `${logsFor.vpsName} · 150 dernières lignes · secrets masqués` : undefined}
        size="xl"
        icon={<FileText size={18} className="mt-1 text-accent-soft" />}
        footer={
          <Button variant="ghost" onClick={() => setLogsFor(null)}>
            Fermer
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
        title={confirm?.action === 'uninstall' ? 'Désinstaller ce service ?' : confirm?.action === 'update' ? 'Mettre à jour ce service ?' : confirm?.action === 'stop' ? 'Arrêter ce service ?' : 'Redémarrer ce service ?'}
        message={
          confirm?.action === 'uninstall' ? (
            confirm?.service.type === 'docker' ? (
              <>
                <strong className="text-ink">{confirm?.service.softwareName}</strong> sera supprimé de <strong className="text-ink">{confirm?.service.vpsName}</strong> : conteneurs, volumes Docker et répertoire de la pile seront retirés. Cette action est irréversible.
              </>
            ) : (
              <>
                <strong className="text-ink">{confirm?.service.softwareName}</strong> sera supprimé de <strong className="text-ink">{confirm?.service.vpsName}</strong> : le service sera arrêté et retiré avec ses fichiers et configurations dédiés. Les autres services et les bases de données ne sont pas supprimés. Cette action est irréversible.
              </>
            )
          ) : confirm?.action === 'update' ? (
            confirm.service.updateKind === 'image' ? (
              <>
                <strong className="text-ink">{confirm.service.softwareName}</strong> va télécharger les dernières images officielles et recréer ses conteneurs sur <strong className="text-ink">{confirm.service.vpsName}</strong>. Les volumes, données et fichiers de configuration ne sont pas supprimés. Les conteneurs seront démarrés si nécessaire ; une courte interruption est possible.
              </>
            ) : (
              <>
                <strong className="text-ink">{confirm.service.softwareName}</strong> sera mis à jour de la version <strong className="text-ink">{confirm.service.installedVersion ?? confirm.service.version}</strong> vers <strong className="text-ink">{confirm.service.latestVersion}</strong> sur <strong className="text-ink">{confirm.service.vpsName}</strong>. La configuration et les données sont conservées. Une courte interruption est possible.
              </>
            )
          ) : confirm?.action === 'stop' ? (
            <>
              Le service <strong className="text-ink">{confirm?.service.softwareName}</strong> sera arrêté sur <strong className="text-ink">{confirm?.service.vpsName}</strong>. Les sites ou panels qui en dépendent deviendront indisponibles jusqu’au redémarrage.
            </>
          ) : (
            <>
              Le service <strong className="text-ink">{confirm?.service.softwareName}</strong> sera redémarré sur <strong className="text-ink">{confirm?.service.vpsName}</strong>. Une courte interruption est possible.
            </>
          )
        }
        confirmLabel={confirm?.action === 'uninstall' ? 'Désinstaller' : confirm?.action === 'update' ? 'Mettre à jour' : confirm?.action === 'stop' ? 'Arrêter' : 'Redémarrer'}
        danger={confirm?.action !== 'restart' && confirm?.action !== 'update'}
        loading={confirmBusy}
        onConfirm={() => void runConfirmed()}
      />
    </div>
  )
}

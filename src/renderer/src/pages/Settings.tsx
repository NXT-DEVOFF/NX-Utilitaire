import React, { useEffect, useState } from 'react'
import { Bell, CheckCircle2, Cpu, Download, ExternalLink, FolderOpen, Globe, HardDrive, Info, KeyRound, Languages, Palette, RefreshCw, RotateCcw, Save, ShieldCheck, Sparkles, TerminalSquare, Trash2, TriangleAlert } from 'lucide-react'
import { Badge, Button, Card, Field, Input, PageHeader, ProgressBar, Select, Spinner, Toggle } from '../components/ui'
import { Logo } from '../components/Logo'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { errText, formatBytes, formatDate } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { AppUpdateStatus, CloudflareStatus, Settings } from '@shared/types'

export function SettingsPage({ settings, appInfo, onSettingsChange, navigate }: PageProps): JSX.Element {
  const toast = useToast()
  const { t } = useI18n()
  const [maxConcurrent, setMaxConcurrent] = useState('3')
  const [sshTimeout, setSshTimeout] = useState('30')
  const [savingConn, setSavingConn] = useState(false)
  const [busy, setBusy] = useState('')
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null)
  const [cfToken, setCfToken] = useState('')
  const [cfBusy, setCfBusy] = useState('')
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null)
  const [updateCheckBusy, setUpdateCheckBusy] = useState(false)
  const [updateInstallBusy, setUpdateInstallBusy] = useState(false)

  useEffect(() => {
    if (settings) {
      setMaxConcurrent(String(settings.maxConcurrentSsh))
      setSshTimeout(String(settings.sshTimeoutSec))
    }
  }, [settings])

  useEffect(() => {
    window.nx.cloudflare.status().then(setCfStatus).catch(() => undefined)
  }, [])

  useEffect(() => {
    let active = true
    window.nx.updates
      .status()
      .then((next) => {
        if (active) setUpdateStatus(next)
      })
      .catch(() => undefined)
    const off = window.nx.events.on((event) => {
      if (active && event.type === 'app-update') setUpdateStatus(event.update)
    })
    return () => {
      active = false
      off()
    }
  }, [])

  if (!settings) {
    return (
      <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
    )
  }

  const update = async (patch: Partial<Settings>, successMessage?: string): Promise<void> => {
    try {
      const next = await window.nx.settings.update(patch)
      onSettingsChange?.(next)
      if (successMessage) toast.success(successMessage)
    } catch (err) {
      toast.error(t('Enregistrement impossible'), t(errText(err)))
    }
  }

  const saveConnection = async (): Promise<void> => {
    const max = Number(maxConcurrent)
    const timeout = Number(sshTimeout)
    if (!Number.isInteger(max) || max < 1 || max > 10) {
      toast.error(t('Valeur invalide'), t('Le nombre de connexions SSH simultanées doit être entre 1 et 10.'))
      return
    }
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 120) {
      toast.error(t('Valeur invalide'), t('Le délai de connexion SSH doit être entre 5 et 120 secondes.'))
      return
    }
    setSavingConn(true)
    await update({ maxConcurrentSsh: max, sshTimeoutSec: timeout }, t('Paramètres de connexion enregistrés'))
    setSavingConn(false)
  }

  const pickDir = async (kind: 'backups' | 'logs'): Promise<void> => {
    setBusy(kind)
    try {
      const dir = await window.nx.settings.pickDirectory(kind)
      if (dir) {
        await window.nx.settings.update(kind === 'backups' ? { backupsDir: dir } : { logsDir: dir })
        const next = await window.nx.settings.get()
        onSettingsChange?.(next)
        toast.success(t('Répertoire mis à jour'), dir)
      }
    } catch (err) {
      toast.error(t('Choix du répertoire impossible'), t(errText(err)))
    } finally {
      setBusy('')
    }
  }

  const saveCloudflare = async (): Promise<void> => {
    const token = cfToken.trim()
    if (!token) {
      toast.error(t('Jeton requis'), t('Collez un jeton API Cloudflare à portées limitées.'))
      return
    }
    setCfBusy('save')
    try {
      const status = await window.nx.cloudflare.saveToken(token)
      setCfStatus(status)
      setCfToken('')
      toast.success(t('Cloudflare connecté'), t('Jeton vérifié et chiffré. Portées recommandées : Zone:Read et DNS:Edit.'))
    } catch (err) {
      toast.error(t('Connexion Cloudflare impossible'), t(errText(err)))
    } finally {
      setCfBusy('')
    }
  }

  const removeCloudflare = async (): Promise<void> => {
    setCfBusy('remove')
    try {
      const status = await window.nx.cloudflare.removeToken()
      setCfStatus(status)
      toast.success(t('Jeton Cloudflare supprimé'))
    } catch (err) {
      toast.error(t('Suppression impossible'), t(errText(err)))
    } finally {
      setCfBusy('')
    }
  }

  const checkUpdates = async (): Promise<void> => {
    setUpdateCheckBusy(true)
    try {
      const next = await window.nx.updates.check()
      setUpdateStatus(next)
      if (next.state === 'up-to-date') {
        toast.success(t('Application à jour'), t('Vous utilisez la dernière version publiée ({version}).', { version: next.currentVersion }))
      } else if (next.state === 'downloading') {
        toast.info(t('Mise à jour disponible'), t('Téléchargement de la version {version}…', { version: next.latestVersion || '—' }))
      } else if (next.state === 'downloaded') {
        toast.success(t('Mise à jour prête'), t('La version {version} est prête à être installée.', { version: next.latestVersion || '—' }))
      } else if (next.state === 'error') {
        toast.error(t('Vérification impossible'), t(next.error || 'La mise à jour a échoué. Réessayez plus tard.'))
      }
    } catch (err) {
      toast.error(t('Vérification impossible'), t(errText(err)))
    } finally {
      setUpdateCheckBusy(false)
    }
  }

  const installUpdate = async (): Promise<void> => {
    setUpdateInstallBusy(true)
    try {
      await window.nx.updates.install()
    } catch (err) {
      toast.error(t('Installation impossible'), t(errText(err)))
    } finally {
      setUpdateInstallBusy(false)
    }
  }

  const openReleases = (): void => {
    void window.nx.updates.openReleasePage().catch((err) => toast.error(t('Ouverture impossible'), t(errText(err))))
  }

  const renderUpdatePanel = (): JSX.Element | null => {
    const u = updateStatus
    if (!u) return null
    const percent = Math.max(0, Math.min(100, Math.round(u.percent)))
    let title = ''
    let description = ''
    let icon: JSX.Element = <Info size={15} className="mt-0.5 shrink-0 text-ink-muted" />
    let badge: JSX.Element | null = null
    if (u.state === 'checking') {
      title = t('Recherche d’une mise à jour…')
      description = t('Connexion aux releases GitHub officielles.')
      icon = <RefreshCw size={15} className="mt-0.5 shrink-0 animate-spin text-accent-soft" />
      badge = <Badge tone="violet" dot>{t('Vérification')}</Badge>
    } else if (u.state === 'downloading') {
      title = t('Téléchargement de la version {version}…', { version: u.latestVersion || '—' })
      description = t('Téléchargement automatique depuis GitHub. La mise à jour s’installera à la fermeture de l’application.')
      icon = <Download size={15} className="mt-0.5 shrink-0 text-accent-soft" />
      badge = <Badge tone="violet">{t('{percent} %', { percent })}</Badge>
    } else if (u.state === 'downloaded') {
      title = t('Version {version} prête à être installée', { version: u.latestVersion || '—' })
      description = u.installOnQuit
        ? t('Elle s’installera automatiquement à la fermeture de l’application. Vous pouvez aussi redémarrer maintenant.')
        : t('Redémarrez l’application pour terminer l’installation.')
      icon = <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-400" />
      badge = <Badge tone="green" dot>{t('Prête')}</Badge>
    } else if (u.state === 'up-to-date') {
      title = t('Application à jour')
      description = t('Vous utilisez la dernière version publiée ({version}).', { version: u.currentVersion })
      icon = <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-400" />
      badge = <Badge tone="green" dot>{t('À jour')}</Badge>
    } else if (u.state === 'error') {
      title = t('Mise à jour impossible')
      description = t(u.error || 'La mise à jour a échoué. Réessayez plus tard.')
      icon = <TriangleAlert size={15} className="mt-0.5 shrink-0 text-rose-400" />
      badge = <Badge tone="red" dot>{t('Erreur')}</Badge>
    } else if (u.state === 'unsupported') {
      title = t('Mises à jour automatiques')
      description = u.mode === 'development'
        ? t('Disponible uniquement dans l’application Windows installée ou portable, pas en mode développement.')
        : t('Les mises à jour automatiques sont disponibles uniquement sur Windows.')
    } else {
      title = t('Mises à jour automatiques')
      description = t('La vérification démarre automatiquement au lancement, puis toutes les 6 heures. Les mises à jour sont téléchargées et installées depuis les releases GitHub officielles.')
    }
    const progressDetail =
      u.state === 'downloading' && u.total > 0
        ? u.bytesPerSecond > 0
          ? t('{done} sur {total} · {speed}/s', { done: formatBytes(u.transferred), total: formatBytes(u.total), speed: formatBytes(u.bytesPerSecond) })
          : t('{done} sur {total}', { done: formatBytes(u.transferred), total: formatBytes(u.total) })
        : ''
    return (
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-panel/40 p-3.5" data-update-status={u.state}>
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {icon}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink-soft">{title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{description}</p>
            {u.state === 'downloading' ? (
              <div className="mt-2.5 space-y-1.5">
                <ProgressBar value={percent} tone="primary" />
                {progressDetail ? <p className="text-[11px] text-ink-muted">{progressDetail}</p> : null}
              </div>
            ) : null}
            {u.lastCheckedAt && u.state !== 'checking' && u.state !== 'downloading' ? (
              <p className="mt-1 text-[11px] text-ink-faint">
                {t('Dernière vérification : {date}', { date: formatDate(u.lastCheckedAt) })}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {badge}
          {u.state === 'error' ? (
            <Button size="xs" variant="secondary" icon={<ExternalLink size={12} />} onClick={openReleases}>
              {t('Ouvrir les releases GitHub')}
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Paramètres')}
        description={t('Configuration de NX-UTILITAIRE : apparence, connexions SSH, répertoires, sécurité et informations sur l’application.')}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* General */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-accent-soft"><Sparkles size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">{t('Général')}</h2>
              <p className="text-xs text-ink-muted">{t('Langue, thème et notifications.')}</p>
            </div>
          </div>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('Langue')} help={t('La langue s’applique immédiatement à toute l’interface.')}>
                <Select
                  value={settings.language}
                  onChange={(e) => void update({ language: e.target.value === 'en' ? 'en' : 'fr' })}
                  aria-label={t('Langue')}
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                </Select>
              </Field>
              <Field label={t('Thème')} help={t('Le thème s’applique immédiatement à toute l’interface.')}>
                <Select
                  value={settings.theme}
                  onChange={(e) => void update({ theme: e.target.value === 'light' ? 'light' : 'dark' })}
                  aria-label={t('Thème')}
                >
                  <option value="dark">{t('Sombre')}</option>
                  <option value="light">{t('Clair')}</option>
                </Select>
              </Field>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <Toggle
                checked={settings.notifications}
                onChange={(v) => void update({ notifications: v }, v ? t('Notifications activées') : t('Notifications désactivées'))}
                label={<span className="inline-flex items-center gap-1.5"><Bell size={14} /> {t('Notifications')}</span>}
                description={t('Affiche les notifications de fin d’action, d’erreur et de progression, ainsi que les alertes de surveillance (toasts, notifications Windows et cloche). Désactivé, les alertes restent consultables dans la cloche et la page Surveillance.')}
              />
            </div>
            <button
              onClick={() => navigate('monitoring')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-soft hover:text-accent"
            >
              <ShieldCheck size={13} /> {t('Ouvrir la surveillance (services, sites, certificats, sauvegardes)')}
            </button>
          </div>
        </Card>

        {/* Connections */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-accent2"><Cpu size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">{t('Connexions & déploiement')}</h2>
              <p className="text-xs text-ink-muted">{t('Limite de connexions simultanées, délais et mode simulation.')}</p>
            </div>
          </div>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('Connexions SSH simultanées')} help={t('Entre 1 et 10. Limite les déploiements exécutés en parallèle.')}>
                <Input type="number" min={1} max={10} value={maxConcurrent} onChange={(e) => setMaxConcurrent(e.target.value)} />
              </Field>
              <Field label={t('Délai de connexion SSH (s)')} help={t('Entre 5 et 120 secondes.')}>
                <Input type="number" min={5} max={120} value={sshTimeout} onChange={(e) => setSshTimeout(e.target.value)} />
              </Field>
            </div>
            <Button variant="secondary" icon={<Save size={15} />} loading={savingConn} onClick={() => void saveConnection()}>
              {t('Enregistrer les paramètres de connexion')}
            </Button>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <Toggle
                checked={settings.simulationMode}
                onChange={(v) => void update({ simulationMode: v }, v ? t('Mode simulation activé par défaut') : t('Mode simulation désactivé par défaut'))}
                label={t('Mode simulation par défaut')}
                description={t('L’assistant d’installation propose la simulation par défaut : les étapes sont affichées sans exécuter de commande sur les VPS.')}
              />
            </div>
          </div>
        </Card>

        {/* Directories */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-emerald-400"><HardDrive size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">{t('Répertoires')}</h2>
              <p className="text-xs text-ink-muted">{t('Sauvegardes téléchargées et journaux locaux.')}</p>
            </div>
          </div>
          <div className="space-y-4">
            <Field label={t('Répertoire des sauvegardes')}>
              <div className="flex gap-2">
                <Input value={settings.backupsDir} readOnly className="font-mono text-xs" />
                <Button variant="secondary" icon={<FolderOpen size={14} />} loading={busy === 'backups'} onClick={() => void pickDir('backups')}>
                  {t('Choisir…')}
                </Button>
              </div>
              <button onClick={() => void window.nx.settings.openDirectory('backups').catch((e) => toast.error(t('Ouverture impossible'), t(errText(e))))} className="mt-1.5 text-[11px] font-medium text-accent-soft hover:text-accent">
                {t('Ouvrir le dossier')}
              </button>
            </Field>
            <Field label={t('Répertoire des logs')}>
              <div className="flex gap-2">
                <Input value={settings.logsDir} readOnly className="font-mono text-xs" />
                <Button variant="secondary" icon={<FolderOpen size={14} />} loading={busy === 'logs'} onClick={() => void pickDir('logs')}>
                  {t('Choisir…')}
                </Button>
              </div>
              <button onClick={() => void window.nx.settings.openDirectory('logs').catch((e) => toast.error(t('Ouverture impossible'), t(errText(e))))} className="mt-1.5 text-[11px] font-medium text-accent-soft hover:text-accent">
                {t('Ouvrir le dossier')}
              </button>
            </Field>
          </div>
        </Card>

        {/* Security */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-emerald-400"><ShieldCheck size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">{t('Sécurité & confidentialité')}</h2>
              <p className="text-xs text-ink-muted">{t('Chiffrement, audit local et gestion des identifiants.')}</p>
            </div>
          </div>
          <div className="space-y-2.5 text-xs leading-relaxed">
            <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel/40 p-3.5">
              <div>
                <p className="font-semibold text-ink-soft">{t('Chiffrement des secrets (Windows DPAPI)')}</p>
                <p className="mt-0.5 text-ink-muted">{t('Mots de passe SSH, clés privées, phrases secrètes et mots de passe sudo sont chiffrés via Electron safeStorage (DPAPI Windows). Les secrets d’installation sont chiffrés de la même façon dans la base SQLite locale.')}</p>
              </div>
              <Badge tone={appInfo?.encryptionAvailable ? 'green' : 'red'} dot>{appInfo?.encryptionAvailable ? t('Actif') : t('Indisponible')}</Badge>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="font-semibold text-ink-soft">{t('Journal d’audit local')}</p>
              <p className="mt-0.5 break-all font-mono text-[11px] text-ink-muted">{settings.logsDir}\audit.log</p>
              <p className="mt-1 text-ink-muted">{t('Les actions sensibles (connexions, installations, suppressions) sont consignées localement. Aucun mot de passe, jeton ou clé privée n’est écrit dans les journaux.')}</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="flex items-center gap-1.5 font-semibold text-ink-soft"><KeyRound size={13} /> {t('Gestion des identifiants')}</p>
              <p className="mt-0.5 text-ink-muted">{t('Chaque VPS possède sa propre fiche d’accès (page VPS → Modifier) pour remplacer un mot de passe, une clé privée ou le mot de passe sudo. Les secrets ne sont jamais renvoyés vers l’interface.')}</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-semibold text-ink-soft"><Globe size={13} /> {t('Cloudflare API')}</p>
                <Badge tone={cfStatus?.verified ? 'green' : cfStatus?.configured ? 'amber' : 'gray'} dot>
                  {cfStatus?.verified ? t('Jeton vérifié') : cfStatus?.configured ? t('À vérifier') : t('Non configuré')}
                </Badge>
              </div>
              <p className="mt-0.5 text-ink-muted">
                {t('Jeton API à portées limitées uniquement ({zone}, {dns}). NX-UTILITAIRE ne demande jamais l’e-mail, le mot de passe ni la clé globale du compte Cloudflare.', {
                  zone: 'Zone:Read',
                  dns: 'DNS:Edit'
                })}
              </p>
              {cfStatus?.configured ? (
                <p className="mt-1 text-[11px] text-ink-muted">
                  {cfStatus.verifiedAt
                    ? t('Jeton chiffré enregistré · vérifié le {date}. Le jeton n’est jamais réaffiché.', { date: formatDate(cfStatus.verifiedAt) })
                    : t('Jeton chiffré enregistré. Le jeton n’est jamais réaffiché.')}
                </p>
              ) : null}
              {cfStatus?.message && !cfStatus?.verified ? <p className="mt-1 text-[11px] text-amber-200">{t(cfStatus.message)}</p> : null}
              <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                <Input
                  type="password"
                  autoComplete="off"
                  value={cfToken}
                  onChange={(e) => setCfToken(e.target.value)}
                  placeholder={cfStatus?.configured ? t('Nouveau jeton pour remplacer l’actuel') : t('Coller le jeton API Cloudflare')}
                  className="font-mono text-xs"
                />
                <div className="flex gap-2">
                  <Button size="sm" loading={cfBusy === 'save'} disabled={!cfToken.trim()} onClick={() => void saveCloudflare()}>
                    {t('Enregistrer et vérifier')}
                  </Button>
                  {cfStatus?.configured ? (
                    <Button size="sm" variant="danger" icon={<Trash2 size={13} />} loading={cfBusy === 'remove'} onClick={() => void removeCloudflare()}>
                      {t('Retirer')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* About */}
        <Card className="p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Logo size={48} />
              <div>
                <h2 className="text-base font-bold text-ink">NX-UTILITAIRE</h2>
                <p className="text-xs text-ink-muted">All your VPS deployments, one tool.</p>
                <p className="mt-1 text-[11px] text-ink-faint">{t('Éditeur : NX · Version {version}', { version: appInfo?.version ?? '1.2.0' })}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {updateStatus?.state === 'downloaded' && updateStatus.canInstall ? (
                <Button icon={<RotateCcw size={14} />} loading={updateInstallBusy} onClick={() => void installUpdate()}>
                  {t('Redémarrer et installer')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                icon={<RefreshCw size={14} />}
                loading={(updateCheckBusy || updateStatus?.state === 'checking' || updateStatus?.state === 'downloading') && Boolean(updateStatus?.canCheck)}
                disabled={!updateStatus?.canCheck || updateCheckBusy || updateStatus?.state === 'checking' || updateStatus?.state === 'downloading' || updateStatus?.state === 'downloaded' || updateInstallBusy}
                onClick={() => void checkUpdates()}
                title={updateStatus && !updateStatus.canCheck ? t('La vérification automatique est disponible dans l’application Windows installée ou portable.') : undefined}
              >
                {t('Vérifier les mises à jour')}
              </Button>
            </div>
          </div>
          {renderUpdatePanel()}
          <div className="mt-5 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t('Version'), value: appInfo?.version ?? '—' },
              { label: 'Electron', value: appInfo?.electron ?? '—' },
              { label: 'Chromium', value: appInfo?.chrome ?? '—' },
              { label: 'Node.js', value: appInfo?.node ?? '—' },
              { label: t('Plateforme'), value: `${appInfo?.platform ?? '—'} ${appInfo?.arch ?? ''}` },
              { label: t('Répertoire de données'), value: appInfo?.dataDir ?? '—', wide: true }
            ].map((item) => (
              <div key={item.label} className={`rounded-xl border border-line bg-panel/40 p-3 ${item.wide ? 'sm:col-span-2 lg:col-span-3' : ''}`}>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{item.label}</p>
                <p className="mt-1 break-all font-mono text-[11px] text-ink-soft">{item.value}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-2 text-[11px] leading-relaxed text-ink-muted sm:grid-cols-2">
            <p className="flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" /> {t('L’application ne collecte aucune télémétrie et n’envoie vos identifiants à aucun serveur externe.')}</p>
            <p className="flex items-start gap-1.5"><TerminalSquare size={13} className="mt-0.5 shrink-0" /> {t('Les installations s’exécutent uniquement sur les VPS que vous configurez, via des scripts versionnés et des valeurs validées.')}</p>
            <p className="flex items-start gap-1.5">
              <Languages size={13} className="mt-0.5 shrink-0" />{' '}
              {t('Langue de l’interface : {language}.', { language: settings.language === 'en' ? t('anglais') : t('français') })}
            </p>
            <p className="flex items-start gap-1.5">
              <Palette size={13} className="mt-0.5 shrink-0" />{' '}
              {t('Thème de l’interface : {theme}.', { theme: settings.theme === 'light' ? t('clair') : t('sombre') })}
            </p>
          </div>
        </Card>
      </div>
    </div>
  )
}

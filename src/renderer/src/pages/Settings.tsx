import React, { useEffect, useState } from 'react'
import { Bell, Cpu, FolderOpen, Globe, HardDrive, Info, KeyRound, Languages, Palette, RefreshCw, Save, ShieldCheck, Sparkles, TerminalSquare, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Field, Input, PageHeader, Select, Spinner, Toggle } from '../components/ui'
import { Logo } from '../components/Logo'
import { useToast } from '../lib/toast'
import { errText, formatDate } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { CloudflareStatus, Settings } from '@shared/types'

export function SettingsPage({ settings, appInfo, onSettingsChange }: PageProps): JSX.Element {
  const toast = useToast()
  const [maxConcurrent, setMaxConcurrent] = useState('3')
  const [sshTimeout, setSshTimeout] = useState('30')
  const [savingConn, setSavingConn] = useState(false)
  const [busy, setBusy] = useState('')
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null)
  const [cfToken, setCfToken] = useState('')
  const [cfBusy, setCfBusy] = useState('')

  useEffect(() => {
    if (settings) {
      setMaxConcurrent(String(settings.maxConcurrentSsh))
      setSshTimeout(String(settings.sshTimeoutSec))
    }
  }, [settings])

  useEffect(() => {
    window.nx.cloudflare.status().then(setCfStatus).catch(() => undefined)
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
      toast.error('Enregistrement impossible', errText(err))
    }
  }

  const saveConnection = async (): Promise<void> => {
    const max = Number(maxConcurrent)
    const timeout = Number(sshTimeout)
    if (!Number.isInteger(max) || max < 1 || max > 10) {
      toast.error('Valeur invalide', 'Le nombre de connexions SSH simultanées doit être entre 1 et 10.')
      return
    }
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 120) {
      toast.error('Valeur invalide', 'Le délai de connexion SSH doit être entre 5 et 120 secondes.')
      return
    }
    setSavingConn(true)
    await update({ maxConcurrentSsh: max, sshTimeoutSec: timeout }, 'Paramètres de connexion enregistrés')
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
        toast.success('Répertoire mis à jour', dir)
      }
    } catch (err) {
      toast.error('Choix du répertoire impossible', errText(err))
    } finally {
      setBusy('')
    }
  }

  const saveCloudflare = async (): Promise<void> => {
    const token = cfToken.trim()
    if (!token) {
      toast.error('Jeton requis', 'Collez un jeton API Cloudflare à portées limitées.')
      return
    }
    setCfBusy('save')
    try {
      const status = await window.nx.cloudflare.saveToken(token)
      setCfStatus(status)
      setCfToken('')
      toast.success('Cloudflare connecté', 'Jeton vérifié et chiffré. Portées recommandées : Zone:Read et DNS:Edit.')
    } catch (err) {
      toast.error('Connexion Cloudflare impossible', errText(err))
    } finally {
      setCfBusy('')
    }
  }

  const removeCloudflare = async (): Promise<void> => {
    setCfBusy('remove')
    try {
      const status = await window.nx.cloudflare.removeToken()
      setCfStatus(status)
      toast.success('Jeton Cloudflare supprimé')
    } catch (err) {
      toast.error('Suppression impossible', errText(err))
    } finally {
      setCfBusy('')
    }
  }

  return (
    <div className="animate-fadeIn">
      <PageHeader title="Paramètres" description="Configuration de NX-UTILITAIRE : apparence, connexions SSH, répertoires, sécurité et informations sur l’application." />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* General */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-accent-soft"><Sparkles size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">Général</h2>
              <p className="text-xs text-ink-muted">Langue, thème et notifications.</p>
            </div>
          </div>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Langue" help="D’autres langues sont à venir.">
                <Select value={settings.language} onChange={() => undefined}>
                  <option value="fr">Français</option>
                  <option value="en" disabled>English — À venir</option>
                </Select>
              </Field>
              <Field label="Thème" help="Le thème clair est à venir.">
                <Select value={settings.theme} onChange={() => undefined}>
                  <option value="dark">Noir sobre (par défaut)</option>
                  <option value="light" disabled>Clair — À venir</option>
                </Select>
              </Field>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <Toggle
                checked={settings.notifications}
                onChange={(v) => void update({ notifications: v }, v ? 'Notifications activées' : 'Notifications désactivées')}
                label={<span className="inline-flex items-center gap-1.5"><Bell size={14} /> Notifications</span>}
                description="Affiche les notifications de fin d’action, d’erreur et de progression dans l’application."
              />
            </div>
          </div>
        </Card>

        {/* Connections */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-accent2"><Cpu size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">Connexions & déploiement</h2>
              <p className="text-xs text-ink-muted">Limite de connexions simultanées, délais et mode simulation.</p>
            </div>
          </div>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Connexions SSH simultanées" help="Entre 1 et 10. Limite les déploiements exécutés en parallèle.">
                <Input type="number" min={1} max={10} value={maxConcurrent} onChange={(e) => setMaxConcurrent(e.target.value)} />
              </Field>
              <Field label="Délai de connexion SSH (s)" help="Entre 5 et 120 secondes.">
                <Input type="number" min={5} max={120} value={sshTimeout} onChange={(e) => setSshTimeout(e.target.value)} />
              </Field>
            </div>
            <Button variant="secondary" icon={<Save size={15} />} loading={savingConn} onClick={() => void saveConnection()}>
              Enregistrer les paramètres de connexion
            </Button>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <Toggle
                checked={settings.simulationMode}
                onChange={(v) => void update({ simulationMode: v }, v ? 'Mode simulation activé par défaut' : 'Mode simulation désactivé par défaut')}
                label="Mode simulation par défaut"
                description="L’assistant d’installation propose la simulation par défaut : les étapes sont affichées sans exécuter de commande sur les VPS."
              />
            </div>
          </div>
        </Card>

        {/* Directories */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-emerald-400"><HardDrive size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">Répertoires</h2>
              <p className="text-xs text-ink-muted">Sauvegardes téléchargées et journaux locaux.</p>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Répertoire des sauvegardes">
              <div className="flex gap-2">
                <Input value={settings.backupsDir} readOnly className="font-mono text-xs" />
                <Button variant="secondary" icon={<FolderOpen size={14} />} loading={busy === 'backups'} onClick={() => void pickDir('backups')}>
                  Choisir…
                </Button>
              </div>
              <button onClick={() => void window.nx.settings.openDirectory('backups').catch((e) => toast.error('Ouverture impossible', errText(e)))} className="mt-1.5 text-[11px] font-medium text-accent-soft hover:text-accent">
                Ouvrir le dossier
              </button>
            </Field>
            <Field label="Répertoire des logs">
              <div className="flex gap-2">
                <Input value={settings.logsDir} readOnly className="font-mono text-xs" />
                <Button variant="secondary" icon={<FolderOpen size={14} />} loading={busy === 'logs'} onClick={() => void pickDir('logs')}>
                  Choisir…
                </Button>
              </div>
              <button onClick={() => void window.nx.settings.openDirectory('logs').catch((e) => toast.error('Ouverture impossible', errText(e)))} className="mt-1.5 text-[11px] font-medium text-accent-soft hover:text-accent">
                Ouvrir le dossier
              </button>
            </Field>
          </div>
        </Card>

        {/* Security */}
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-emerald-400"><ShieldCheck size={17} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">Sécurité & confidentialité</h2>
              <p className="text-xs text-ink-muted">Chiffrement, audit local et gestion des identifiants.</p>
            </div>
          </div>
          <div className="space-y-2.5 text-xs leading-relaxed">
            <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel/40 p-3.5">
              <div>
                <p className="font-semibold text-ink-soft">Chiffrement des secrets (Windows DPAPI)</p>
                <p className="mt-0.5 text-ink-muted">Mots de passe SSH, clés privées, phrases secrètes et mots de passe sudo sont chiffrés via Electron safeStorage (DPAPI Windows). Les secrets d’installation sont chiffrés de la même façon dans la base SQLite locale.</p>
              </div>
              <Badge tone={appInfo?.encryptionAvailable ? 'green' : 'red'} dot>{appInfo?.encryptionAvailable ? 'Actif' : 'Indisponible'}</Badge>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="font-semibold text-ink-soft">Journal d’audit local</p>
              <p className="mt-0.5 break-all font-mono text-[11px] text-ink-muted">{settings.logsDir}\audit.log</p>
              <p className="mt-1 text-ink-muted">Les actions sensibles (connexions, installations, suppressions) sont consignées localement. Aucun mot de passe, jeton ou clé privée n’est écrit dans les journaux.</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="flex items-center gap-1.5 font-semibold text-ink-soft"><KeyRound size={13} /> Gestion des identifiants</p>
              <p className="mt-0.5 text-ink-muted">Chaque VPS possède sa propre fiche d’accès (page VPS → Modifier) pour remplacer un mot de passe, une clé privée ou le mot de passe sudo. Les secrets ne sont jamais renvoyés vers l’interface.</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-semibold text-ink-soft"><Globe size={13} /> Cloudflare API</p>
                <Badge tone={cfStatus?.verified ? 'green' : cfStatus?.configured ? 'amber' : 'gray'} dot>
                  {cfStatus?.verified ? 'Jeton vérifié' : cfStatus?.configured ? 'À vérifier' : 'Non configuré'}
                </Badge>
              </div>
              <p className="mt-0.5 text-ink-muted">Jeton API à portées limitées uniquement (<span className="font-mono">Zone:Read</span>, <span className="font-mono">DNS:Edit</span>). NX-UTILITAIRE ne demande jamais l’e-mail, le mot de passe ni la clé globale du compte Cloudflare.</p>
              {cfStatus?.configured ? (
                <p className="mt-1 text-[11px] text-ink-muted">
                  Jeton chiffré enregistré{cfStatus.verifiedAt ? ` · vérifié le ${formatDate(cfStatus.verifiedAt)}` : ''}. Le jeton n’est jamais réaffiché.
                </p>
              ) : null}
              {cfStatus?.message && !cfStatus?.verified ? <p className="mt-1 text-[11px] text-amber-200">{cfStatus.message}</p> : null}
              <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                <Input
                  type="password"
                  autoComplete="off"
                  value={cfToken}
                  onChange={(e) => setCfToken(e.target.value)}
                  placeholder={cfStatus?.configured ? 'Nouveau jeton pour remplacer l’actuel' : 'Coller le jeton API Cloudflare'}
                  className="font-mono text-xs"
                />
                <div className="flex gap-2">
                  <Button size="sm" loading={cfBusy === 'save'} disabled={!cfToken.trim()} onClick={() => void saveCloudflare()}>
                    Enregistrer et vérifier
                  </Button>
                  {cfStatus?.configured ? (
                    <Button size="sm" variant="danger" icon={<Trash2 size={13} />} loading={cfBusy === 'remove'} onClick={() => void removeCloudflare()}>
                      Retirer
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
                <p className="mt-1 text-[11px] text-ink-faint">Éditeur : NX · Version {appInfo?.version ?? '1.0.0'}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                icon={<RefreshCw size={14} />}
                disabled
                title="Aucun serveur de mise à jour n’est publié pour NX-UTILITAIRE."
              >
                Vérifier les mises à jour — À venir
              </Button>
            </div>
          </div>
          <div className="mt-5 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Version', value: appInfo?.version ?? '—' },
              { label: 'Electron', value: appInfo?.electron ?? '—' },
              { label: 'Chromium', value: appInfo?.chrome ?? '—' },
              { label: 'Node.js', value: appInfo?.node ?? '—' },
              { label: 'Plateforme', value: `${appInfo?.platform ?? '—'} ${appInfo?.arch ?? ''}` },
              { label: 'Répertoire de données', value: appInfo?.dataDir ?? '—', wide: true }
            ].map((item) => (
              <div key={item.label} className={`rounded-xl border border-line bg-panel/40 p-3 ${item.wide ? 'sm:col-span-2 lg:col-span-3' : ''}`}>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{item.label}</p>
                <p className="mt-1 break-all font-mono text-[11px] text-ink-soft">{item.value}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-2 text-[11px] leading-relaxed text-ink-muted sm:grid-cols-2">
            <p className="flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" /> L’application ne collecte aucune télémétrie et n’envoie vos identifiants à aucun serveur externe.</p>
            <p className="flex items-start gap-1.5"><TerminalSquare size={13} className="mt-0.5 shrink-0" /> Les installations s’exécutent uniquement sur les VPS que vous configurez, via des scripts versionnés et des valeurs validées.</p>
            <p className="flex items-start gap-1.5"><Languages size={13} className="mt-0.5 shrink-0" /> Langue de l’interface : français. Anglais — À venir.</p>
            <p className="flex items-start gap-1.5"><Palette size={13} className="mt-0.5 shrink-0" /> Thème sombre par défaut. Thème clair — À venir.</p>
          </div>
        </Card>
      </div>
    </div>
  )
}

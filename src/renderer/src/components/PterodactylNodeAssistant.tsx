import React, { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Copy, Eye, EyeOff, ServerCog, ShieldAlert } from 'lucide-react'
import { Button, Field, Input, Modal, Select, Toggle } from './ui'
import { useToast } from '../lib/toast'
import { useI18n, t as translate } from '../lib/i18n'
import { copyText, errText } from '../lib/utils'
import type { PterodactylNodeResult } from '@shared/types'
import { RE_IPV4, validateHost, validateUrl } from '@shared/validators'

export interface PterodactylNodeAssistantProps {
  open: boolean
  onClose: () => void
  defaultPanelUrl?: string
  defaultName?: string
  defaultFqdn?: string
  defaultAllocationIp?: string
  defaultMemoryMb?: number
  defaultDiskMb?: number
  onApply?: (result: PterodactylNodeResult, deployToken: string) => void
}

const NODE_NAME_RE = /^[A-Za-z0-9 _.-]{1,100}$/

function sanitizeNodeName(name: string | undefined): string {
  const cleaned = (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
  return cleaned || translate('Noeud 1')
}

function integerText(value: number | undefined, fallback: string): string {
  return Number.isFinite(value) && (value ?? 0) > 0 ? String(Math.round(value as number)) : fallback
}

export function PterodactylNodeAssistant({
  open,
  onClose,
  defaultPanelUrl = '',
  defaultName = '',
  defaultFqdn = '',
  defaultAllocationIp = '',
  defaultMemoryMb,
  defaultDiskMb,
  onApply
}: PterodactylNodeAssistantProps): JSX.Element {
  const toast = useToast()
  const { t } = useI18n()
  const [panelUrl, setPanelUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [nodeName, setNodeName] = useState('')
  const [fqdn, setFqdn] = useState('')
  const [scheme, setScheme] = useState<'http' | 'https'>('http')
  const [behindProxy, setBehindProxy] = useState(false)
  const [locationShort, setLocationShort] = useState('')
  const [locationLong, setLocationLong] = useState('')
  const [memoryMb, setMemoryMb] = useState('4096')
  const [diskMb, setDiskMb] = useState('20480')
  const [uploadSizeMb, setUploadSizeMb] = useState('100')
  const [daemonListen, setDaemonListen] = useState('8080')
  const [daemonSftp, setDaemonSftp] = useState('2022')
  const [allocationIp, setAllocationIp] = useState('')
  const [allocationPorts, setAllocationPorts] = useState('25565-25575')
  const [allocationAlias, setAllocationAlias] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PterodactylNodeResult | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    if (!open) return
    setPanelUrl(defaultPanelUrl.trim().replace(/\/+$/, '').replace(/\/admin$/i, ''))
    setApiKey('')
    setShowKey(false)
    setNodeName(sanitizeNodeName(defaultName))
    setFqdn((defaultFqdn || defaultAllocationIp || '').trim())
    setScheme('http')
    setBehindProxy(false)
    setLocationShort('')
    setLocationLong('')
    setMemoryMb(integerText(defaultMemoryMb, '4096'))
    setDiskMb(integerText(defaultDiskMb ? Math.max(1024, defaultDiskMb) : undefined, '20480'))
    setUploadSizeMb('100')
    setDaemonListen('8080')
    setDaemonSftp('2022')
    setAllocationIp(defaultAllocationIp.trim())
    setAllocationPorts('25565-25575')
    setAllocationAlias('')
    setBusy(false)
    setError('')
    setResult(null)
    setShowToken(false)
    setCopied('')
  }, [open, defaultPanelUrl, defaultName, defaultFqdn, defaultAllocationIp, defaultMemoryMb, defaultDiskMb])

  const close = (): void => {
    if (busy) return
    setApiKey('')
    setShowKey(false)
    onClose()
  }

  const validate = (): string => {
    const urlError = validateUrl(panelUrl.trim())
    if (urlError) return t('Adresse du Panel Pterodactyl invalide (exemple : https://panel.mondomaine.fr).')
    if (!apiKey.trim()) return t('Clé Application API Pterodactyl requise.')
    if (!nodeName.trim()) return t('Nom du nœud requis.')
    if (!NODE_NAME_RE.test(nodeName.trim())) {
      return t('Nom du nœud invalide (1 à 100 caractères sans accents : lettres, chiffres, espaces, . _ -).')
    }
    const hostError = validateHost(fqdn.trim())
    if (hostError || /:\/\//.test(fqdn) || fqdn.includes('/')) return t('Nom d’hôte (FQDN) du nœud invalide (exemple : node.mondomaine.fr ou adresse IP).')
    const checks: [string, string, number, number][] = [
      [t('Mémoire du nœud (Mo)'), memoryMb, 1, 10000000],
      [t('Disque du nœud (Mo)'), diskMb, 1, 10000000],
      [t('Taille de téléversement (Mo)'), uploadSizeMb, 1, 10000],
      [t('Port API Wings'), daemonListen, 1, 65535],
      [t('Port SFTP Wings'), daemonSftp, 1, 65535]
    ]
    for (const [label, value, min, max] of checks) {
      const n = Number(value.trim())
      if (!/^\d+$/.test(value.trim()) || !Number.isInteger(n) || n < min || n > max) {
        return t('{label} invalide (entier entre {min} et {max}).', { label, min, max })
      }
    }
    if (Number(daemonListen) === Number(daemonSftp)) return t('Les ports API Wings et SFTP doivent être différents.')
    if (!RE_IPV4.test(allocationIp.trim())) return t('Adresse IPv4 des allocations invalide (exemple : 203.0.113.10).')
    if (!allocationPorts.trim()) return t('Indiquez au moins un port d’allocation (exemple : 25565-25575).')
    return ''
  }

  const submit = async (): Promise<void> => {
    const localError = validate()
    if (localError) {
      setError(localError)
      return
    }
    setBusy(true)
    setError('')
    try {
      const created = await window.nx.pterodactyl.createNode({
        panelUrl: panelUrl.trim(),
        apiKey: apiKey.trim(),
        name: nodeName.trim(),
        fqdn: fqdn.trim(),
        scheme,
        behindProxy,
        locationShort: locationShort.trim(),
        locationLong: locationLong.trim(),
        memoryMb: Number(memoryMb),
        diskMb: Number(diskMb),
        uploadSizeMb: Number(uploadSizeMb),
        daemonListen: Number(daemonListen),
        daemonSftp: Number(daemonSftp),
        allocationIp: allocationIp.trim(),
        allocationPorts: allocationPorts.trim(),
        allocationAlias: allocationAlias.trim()
      })
      setResult(created)
      setShowToken(false)
      toast.success(
        t('Nœud Pterodactyl créé'),
        t('Nœud #{id} créé : configuration Wings générée (ID, jeton, ports et allocations).', { id: created.nodeId })
      )
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (text: string, label: string): Promise<void> => {
    try {
      await copyText(text)
      setCopied(label)
      window.setTimeout(() => setCopied(''), 1800)
    } catch {
      toast.error(t('Copie impossible'), t('Sélectionnez le texte puis copiez-le manuellement.'))
    }
  }

  const resetResult = (): void => {
    setResult(null)
    setShowToken(false)
    setError('')
    setCopied('')
  }

  const footer = result ? (
    <>
      <Button variant="ghost" onClick={resetResult}>
        {t('Créer un autre nœud')}
      </Button>
      <Button variant="ghost" onClick={close}>
        {t('Fermer')}
      </Button>
      {onApply ? (
        <Button
          onClick={() => {
            onApply(result, apiKey.trim())
            close()
          }}
        >
          {t('Utiliser dans l’assistant Wings')}
        </Button>
      ) : null}
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={close} disabled={busy}>
        {t('Annuler')}
      </Button>
      <Button loading={busy} icon={<ServerCog size={15} />} onClick={() => void submit()}>
        {t('Créer le nœud et générer Wings')}
      </Button>
    </>
  )

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('Assistant nœud Pterodactyl & Wings')}
      subtitle={t('Crée l’emplacement si besoin, le nœud et ses allocations via l’API Application du panel, puis génère la configuration Wings (ID, jeton, ports, allocations).')}
      icon={
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent2/25 bg-accent2/10 text-accent2">
          <ServerCog size={18} />
        </div>
      }
      size="xl"
      footer={footer}
    >
      {result ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-100">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">{t('Nœud #{id} créé et configuration Wings générée.', { id: result.nodeId })}</p>
              <p className="mt-0.5 opacity-90">
                {t('Emplacement : {short} ({id}){created}. FQDN : {fqdn} ({scheme}).', {
                  short: result.location.short,
                  id: result.location.id,
                  created: result.location.created ? t(' — créé') : '',
                  fqdn: result.fqdn,
                  scheme: result.scheme
                })}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{t('Identifiants du nœud')}</p>
              <dl className="mt-2 space-y-1.5 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">{t('ID du nœud')}</dt>
                  <dd className="font-mono font-semibold text-ink">{result.nodeId}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">UUID</dt>
                  <dd className="break-all text-right font-mono text-[11px] text-ink-soft">{result.uuid || '—'}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">{t('ID du jeton')}</dt>
                  <dd className="break-all text-right font-mono text-[11px] text-ink-soft">{result.tokenId || '—'}</dd>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">{t('Jeton Wings')}</dt>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        className="rounded-md p-1 text-ink-muted transition hover:bg-overlay/5 hover:text-ink"
                        aria-label={t('Afficher ou masquer le jeton')}
                      >
                        {showToken ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                      <button
                        type="button"
                        disabled={!showToken}
                        title={showToken ? undefined : t('Affichez le jeton pour le copier')}
                        onClick={() => void copy(result.token, 'token')}
                        className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-soft transition hover:border-linehi hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Copy size={11} /> {copied === 'token' ? t('Copié') : t('Copier')}
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 break-all rounded-lg border border-line bg-base/50 px-2.5 py-1.5 font-mono text-[11px] text-ink-soft">
                    {showToken ? result.token : '••••••••••••••••••••••••'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                    {t('Secret du nœud : transmettez-le uniquement à Wings sur le VPS. Il n’est jamais journalisé.')}
                  </p>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-line bg-panel/40 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{t('Ports et allocations')}</p>
              <dl className="mt-2 space-y-1.5 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">{t('Port API Wings')}</dt>
                  <dd className="font-mono font-semibold text-ink">{result.daemonListen}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">{t('Port SFTP Wings')}</dt>
                  <dd className="font-mono font-semibold text-ink">{result.daemonSftp}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">{t('Accès au panel')}</dt>
                  <dd className="break-all text-right font-mono text-[11px] text-ink-soft">{result.panelUrl}</dd>
                </div>
              </dl>
              <p className="mt-2 text-[11px] font-medium text-ink-muted">{t('Allocations ({count})', { count: result.allocations.length })}</p>
              {result.allocations.length > 0 ? (
                <div className="mt-1.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {result.allocations.map((a) => (
                    <span
                      key={`${a.ip}:${a.port}`}
                      title={`${a.ip}:${a.port}${a.alias ? ` (${a.alias})` : ''}`}
                      className="rounded-md border border-line bg-base/50 px-2 py-0.5 font-mono text-[11px] text-ink-soft"
                    >
                      {a.ip}:{a.port}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                  {t('Aucune allocation listée ; vérifiez les ports dans le panel ou consultez les avertissements ci-dessous.')}
                </p>
              )}
            </div>
          </div>

          {result.warnings.length > 0 ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
              {result.warnings.map((w) => (
                <p key={w} className="flex items-start gap-2">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {t(w)}
                </p>
              ))}
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t('Configuration Wings (config.yml)')}</h3>
              <Button
                size="sm"
                variant="secondary"
                icon={<Copy size={13} />}
                disabled={!showToken}
                title={showToken ? undefined : t('Affichez le jeton pour copier la configuration complète')}
                onClick={() => void copy(result.configYaml, 'yaml')}
              >
                {copied === 'yaml' ? t('Configuration copiée') : t('Copier la configuration')}
              </Button>
            </div>
            <pre className="max-h-64 overflow-auto whitespace-pre rounded-xl border border-line bg-log p-4 font-mono text-[11px] leading-relaxed text-zinc-300">
              {showToken ? result.configYaml : result.configYaml.replace(/^(token:[ \t]*)'.*'$/m, "$1'••••••••••••••••••••••••'")}
            </pre>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
              {t('Le jeton et la configuration sont masqués par défaut : affichez le jeton avec l’œil pour copier la configuration complète. L’assistant Wings installe le démon et exécute « wings configure » avec l’ID du nœud et la clé Application API saisie ci-dessus : la configuration est écrite dans /etc/pterodactyl/config.yml. Ce fichier généré sert de référence ou de secours.')}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-start gap-2.5 rounded-xl border border-line bg-panel/40 px-3.5 py-3 text-xs leading-relaxed text-ink-muted">
            <ShieldAlert size={15} className="mt-0.5 shrink-0 text-emerald-400" />
            <span>
              {t('Créez une clé dans le panel :')} <strong className="text-ink-soft">Admin → Application API</strong>,{' '}
              {t('avec les droits lecture et écriture sur Nodes, Locations et Allocations (ou une clé administrateur). La clé n’est jamais journalisée. Le bouton « Utiliser dans l’assistant Wings » la recopie dans le formulaire Wings (chiffrée avec les secrets de l’installation) pour que « wings configure » récupère la configuration du nœud.')}
            </span>
          </div>

          <section>
            <h3 className="mb-2.5 text-sm font-semibold text-ink">{t('Connexion au panel')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Adresse du Panel Pterodactyl')} required help={t('Adresse de base du panel, avec http:// ou https:// (sans /admin).')}>
                <Input
                  type="url"
                  value={panelUrl}
                  onChange={(e) => { setPanelUrl(e.target.value); setError('') }}
                  placeholder={t('https://panel.mondomaine.fr')}
                  spellCheck={false}
                />
              </Field>
              <Field label={t('Clé Application API')} required help={t('Jeton Bearer de l’API Application du panel. Jamais journalisé.')}>
                <div className="relative">
                  <Input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => { setApiKey(e.target.value); setError('') }}
                    placeholder="ptla…"
                    autoComplete="new-password"
                    spellCheck={false}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted transition hover:text-ink"
                    aria-label={t('Afficher ou masquer la clé')}
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </Field>
            </div>
          </section>

          <section>
            <h3 className="mb-2.5 text-sm font-semibold text-ink">{t('Nœud')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Nom du nœud')} required help={t('Lettres, chiffres, espaces, . _ - (100 caractères max, sans accents).')}>
                <Input value={nodeName} onChange={(e) => { setNodeName(e.target.value); setError('') }} placeholder={t('Noeud 1')} spellCheck={false} />
              </Field>
              <Field label={t('Nom d’hôte (FQDN)')} required help={t('Adresse du VPS joignable par Wings et par les clients (domaine ou IP).')}>
                <Input value={fqdn} onChange={(e) => { setFqdn(e.target.value); setError('') }} placeholder={t('node.mondomaine.fr')} spellCheck={false} />
              </Field>
              <Field label={t('Protocole Wings')} help={t('HTTP convient sans certificat sur le nœud. HTTPS exige un certificat Let’s Encrypt pour ce nom (chemin /etc/letsencrypt/live/<fqdn>).')}>
                <Select value={scheme} onChange={(e) => setScheme(e.target.value === 'https' ? 'https' : 'http')}>
                  <option value="http">{t('HTTP (sans certificat sur le nœud)')}</option>
                  <option value="https">{t('HTTPS (certificat requis sur le nœud)')}</option>
                </Select>
              </Field>
              <div className="rounded-xl border border-line bg-panel/40 p-3.5 sm:self-end">
                <Toggle
                  checked={behindProxy}
                  onChange={(v) => setBehindProxy(v)}
                  label={t('Nœud derrière un proxy inverse')}
                  description={t('Laissez désactivé pour Wings en accès direct. Cochez si un proxy (Nginx, Cloudflare…) termine le SSL devant Wings.')}
                />
              </div>
              <Field label={t('Emplacement — nom court')}>
                <Input value={locationShort} onChange={(e) => { setLocationShort(e.target.value); setError('') }} placeholder="default" spellCheck={false} />
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  {t('Laisser vide pour utiliser le premier emplacement existant. Un nom inconnu crée un nouvel emplacement.')}
                </p>
              </Field>
              <Field label={t('Emplacement — description')}>
                <Input value={locationLong} onChange={(e) => { setLocationLong(e.target.value); setError('') }} placeholder={t('Emplacement par défaut')} spellCheck={false} />
              </Field>
              <Field label={t('Mémoire du nœud (Mo)')} required>
                <Input type="number" min={1} value={memoryMb} onChange={(e) => { setMemoryMb(e.target.value); setError('') }} />
              </Field>
              <Field label={t('Disque du nœud (Mo)')} required>
                <Input type="number" min={1} value={diskMb} onChange={(e) => { setDiskMb(e.target.value); setError('') }} />
              </Field>
              <Field label={t('Taille de téléversement (Mo)')}>
                <Input type="number" min={1} value={uploadSizeMb} onChange={(e) => { setUploadSizeMb(e.target.value); setError('') }} />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label={t('Port API Wings')} required>
                  <Input type="number" min={1} max={65535} value={daemonListen} onChange={(e) => { setDaemonListen(e.target.value); setError('') }} />
                </Field>
                <Field label={t('Port SFTP Wings')} required>
                  <Input type="number" min={1} max={65535} value={daemonSftp} onChange={(e) => { setDaemonSftp(e.target.value); setError('') }} />
                </Field>
              </div>
            </div>
          </section>

          <section>
            <h3 className="mb-2.5 text-sm font-semibold text-ink">{t('Allocations')}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Adresse IPv4 des allocations')} required help={t('Adresse IP publique du VPS qui héberge Wings.')}>
                <Input value={allocationIp} onChange={(e) => { setAllocationIp(e.target.value); setError('') }} placeholder="203.0.113.10" spellCheck={false} />
              </Field>
              <Field label={t('Ports d’allocation')} required help={t('Exemples : 25565-25575 ou 25565,25566,25570. Ports entre 1025 et 65535 (1000 ports maximum).')}>
                <Input value={allocationPorts} onChange={(e) => { setAllocationPorts(e.target.value); setError('') }} placeholder="25565-25575" spellCheck={false} />
              </Field>
              <Field label={t('Alias des allocations (facultatif)')} help={t('Affiché aux utilisateurs du panel (par exemple « Paris »).')}>
                <Input value={allocationAlias} onChange={(e) => { setAllocationAlias(e.target.value); setError('') }} spellCheck={false} />
              </Field>
            </div>
          </section>

          {error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200">
              {t(error)}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  )
}

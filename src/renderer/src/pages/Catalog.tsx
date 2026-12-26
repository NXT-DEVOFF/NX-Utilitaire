import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Boxes,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Globe,
  Info,
  Monitor,
  Rocket,
  Search,
  Server,
  ServerCog,
  ShieldAlert,
  XCircle
} from 'lucide-react'
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Spinner, Textarea, Toggle } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { PterodactylNodeAssistant } from '../components/PterodactylNodeAssistant'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { localizeCatalogText, localizeDomainText } from '../lib/backendText'
import { cn, errText } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { CatalogEntry, DnsCheck, Domain, ParamField, PreflightResult, PterodactylNodeResult, Vps, VersionOption } from '@shared/types'
import { CATEGORY_LABELS, type SoftwareCategory } from '@shared/types'
import { ACCESS_MODE_CHOICES, ACCESS_MODE_KEY, isFieldVisible, type AccessMode } from '@shared/access'
import { validateDomain, validateField } from '@shared/validators'

const CATEGORY_ORDER: SoftwareCategory[] = ['panels', 'databases', 'web', 'docker', 'monitoring', 'services']

const WIZARD_STEPS = ['VPS cibles', 'Logiciel & version', 'Domaine & paramètres', 'Accès & identifiants', 'Options avancées', 'Vérification', 'Récapitulatif & lancement']

function WizardField({
  field,
  value,
  onChange,
  error,
  secretVisible,
  toggleSecret,
  suggestions,
  onSuggestion
}: {
  field: ParamField
  value: string
  onChange: (v: string) => void
  error?: string
  secretVisible: boolean
  toggleSecret: () => void
  suggestions?: string[]
  onSuggestion?: (v: string) => void
}): JSX.Element {
  const { t } = useI18n()
  if (field.key === ACCESS_MODE_KEY) {
    const choices = field.options?.length ? field.options.map((o) => ({ ...o, description: o.description ?? '' })) : ACCESS_MODE_CHOICES
    return (
      <div className="sm:col-span-2">
        <p className="label-base">{t(field.label)}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {choices.map((choice) => {
            const selected = value === choice.value
            return (
              <button
                key={choice.value}
                type="button"
                onClick={() => onChange(choice.value)}
                aria-pressed={selected}
                className={cn(
                  'flex items-start gap-3 rounded-xl border p-3.5 text-left transition',
                  selected ? 'border-accent/50 bg-accent/10' : 'border-line bg-panel/40 hover:border-linehi'
                )}
              >
                <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', selected ? 'border-accent bg-accent text-on-accent' : 'border-linehi')}>
                  {selected ? <Check size={12} /> : null}
                </span>
                {choice.value === 'domain' ? <Globe size={16} className="mt-0.5 shrink-0 text-ink-muted" /> : <Server size={16} className="mt-0.5 shrink-0 text-ink-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{t(choice.label)}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-muted">{t(choice.description)}</span>
                </span>
              </button>
            )
          })}
        </div>
        {field.help && !error ? <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{t(field.help)}</p> : null}
        {error ? <p className="mt-1.5 text-xs font-medium text-rose-400">{error}</p> : null}
      </div>
    )
  }
  if (field.type === 'checkbox') {
    return (
      <div className="rounded-xl border border-line bg-panel/40 p-3.5 sm:col-span-2">
        <Toggle checked={value === 'true'} onChange={(v) => onChange(v ? 'true' : 'false')} label={t(field.label)} description={field.help ? t(field.help) : undefined} />
      </div>
    )
  }
  const wide = field.type === 'textarea' || field.key === 'allowed_ips'
  const isSecret = Boolean(field.secret || field.type === 'password')
  return (
    <div className={cn(wide && 'sm:col-span-2')}>
      <Field label={t(field.label)} required={field.required} error={error} help={field.help ? t(field.help) : undefined}>
        {field.type === 'select' ? (
          <Select value={value} onChange={(e) => onChange(e.target.value)}>
            {(field.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </Select>
        ) : field.type === 'textarea' ? (
          <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder ? t(field.placeholder) : undefined} rows={3} />
        ) : isSecret ? (
          <div className="relative">
            <Input type={secretVisible ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder ? t(field.placeholder) : undefined} autoComplete="new-password" className="pr-10" />
            <button type="button" onClick={toggleSecret} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted transition hover:text-ink" aria-label={t('Afficher ou masquer')}>
              {secretVisible ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        ) : (
          <Input
            type={field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : 'text'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.placeholder ? t(field.placeholder) : undefined}
            min={field.min}
            max={field.max}
            spellCheck={false}
          />
        )}
      </Field>
      {field.key === 'domain' && suggestions && suggestions.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-ink-faint">{t('Suggestions :')}</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSuggestion?.(s)}
              className="rounded-full border border-line bg-panel/60 px-2.5 py-1 font-mono text-[11px] text-ink-soft transition hover:border-accent/50 hover:text-ink"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

interface PreflightState {
  loading?: boolean
  result?: PreflightResult
  error?: string
}

function InstallWizard({
  software,
  defaultSimulate,
  onClose,
  onLaunched,
  onGoToVps
}: {
  software: CatalogEntry
  defaultSimulate: boolean
  onClose: () => void
  onLaunched: (ids: string[]) => void
  onGoToVps: () => void
}): JSX.Element {
  const toast = useToast()
  const { language, t } = useI18n()
  const [step, setStep] = useState(0)
  const [vpsList, setVpsList] = useState<Vps[]>([])
  const [vpsLoading, setVpsLoading] = useState(true)
  const [domains, setDomains] = useState<Domain[]>([])
  const [selectedVps, setSelectedVps] = useState<string[]>([])
  const [versions, setVersions] = useState<VersionOption[] | null>(null)
  const [versionsLoading, setVersionsLoading] = useState(true)
  const [versionsError, setVersionsError] = useState('')
  const [version, setVersion] = useState('')
  const [params, setParams] = useState<Record<string, string>>(() =>
    Object.fromEntries(software.fields.map((f) => [f.key, f.default ?? (f.type === 'checkbox' ? 'false' : '')]))
  )
  const [showErrors, setShowErrors] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [secretVisible, setSecretVisible] = useState<Record<string, boolean>>({})
  const [dnsCheck, setDnsCheck] = useState<DnsCheck | null>(null)
  const [dnsLoading, setDnsLoading] = useState(false)
  const [dnsError, setDnsError] = useState('')
  const [preflight, setPreflight] = useState<Record<string, PreflightState>>({})
  const [simulate, setSimulate] = useState(defaultSimulate)
  const [confirmed, setConfirmed] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState('')
  const [nodeAssistantOpen, setNodeAssistantOpen] = useState(false)

  const fields = software.fields
  const hasAccessChoice = useMemo(() => fields.some((f) => f.key === ACCESS_MODE_KEY), [fields])
  const accessModeValue: AccessMode | null = hasAccessChoice ? (params.access_mode === 'domain' ? 'domain' : 'ip') : null
  const visibleFields = useMemo(() => fields.filter((f) => isFieldVisible(f, accessModeValue)), [fields, accessModeValue])
  const generalFields = useMemo(() => visibleFields.filter((f) => f.group === 'general'), [visibleFields])
  const domainFields = useMemo(() => visibleFields.filter((f) => f.group === 'domain'), [visibleFields])
  const accessFields = useMemo(() => visibleFields.filter((f) => f.group === 'access' || f.group === 'database' || !f.group), [visibleFields])
  const accessHasSecrets = useMemo(
    () => accessFields.some((f) => f.secret || f.type === 'password' || f.group === 'database'),
    [accessFields]
  )
  const advancedFields = useMemo(() => visibleFields.filter((f) => f.group === 'advanced'), [visibleFields])
  const hasDomainField = fields.some((f) => f.key === 'domain')
  const selectedVpsObj = useMemo(() => vpsList.find((v) => v.id === selectedVps[0]), [vpsList, selectedVps])
  const domainSuggestions = useMemo(() => {
    const bases: string[] = []
    if (selectedVpsObj?.domain) bases.push(selectedVpsObj.domain.trim().toLowerCase())
    for (const d of domains) {
      if (selectedVpsObj?.id && d.vpsId && d.vpsId !== selectedVpsObj.id) continue
      bases.push(d.name.trim().toLowerCase())
    }
    const slug = software.id.replace(/[^a-z0-9-]/g, '') || 'app'
    const out: string[] = []
    for (const base of bases) {
      if (!base) continue
      const labels = base.split('.').length
      if (labels >= 3) out.push(base)
      else out.push(`${slug}.${base}`)
    }
    return Array.from(new Set(out)).filter((d) => !validateDomain(d)).slice(0, 6)
  }, [selectedVpsObj, domains, software.id])

  const loadVersions = useCallback(async () => {
    setVersionsLoading(true)
    setVersionsError('')
    try {
      const list = await window.nx.catalog.versions(software.id)
      setVersions(list)
      setVersion(list[0]?.value ?? '')
    } catch (err) {
      setVersionsError(errText(err))
      setVersions([])
    } finally {
      setVersionsLoading(false)
    }
  }, [software.id])

  useEffect(() => {
    let alive = true
    window.nx.vps
      .list()
      .then((list) => {
        if (alive) setVpsList(list)
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setVpsLoading(false)
      })
    window.nx.domains
      .list()
      .then((list) => {
        if (alive) setDomains(list)
      })
      .catch(() => undefined)
    void loadVersions()
    return () => {
      alive = false
    }
  }, [loadVersions])

  const stepFields = useMemo((): ParamField[] => {
    if (step === 2) return [...generalFields, ...domainFields]
    if (step === 3) return accessFields
    if (step === 4) return advancedFields
    return []
  }, [step, generalFields, domainFields, accessFields, advancedFields])

  const stepErrors = useMemo(() => {
    const out: Record<string, string> = {}
    for (const f of stepFields) {
      let err = validateField(f, params[f.key])
      if (!err && hasAccessChoice && accessModeValue === 'domain') {
        if (f.key === 'domain' && !(params.domain ?? '').trim()) err = 'Sous-domaine ou domaine requis pour ce mode d’accès.'
        if (f.key === 'ssl_email' && params.ssl === 'true' && !(params.ssl_email ?? '').trim()) err = 'E-mail requis pour activer HTTPS.'
      }
      if (err) out[f.key] = t(err)
    }
    return out
  }, [stepFields, params, hasAccessChoice, accessModeValue])

  // Only the fields relevant to the selected access mode are sent to preflight and deployment:
  // a value entered in domain mode and then hidden by switching to IP mode cannot block validation.
  const payloadParams = useMemo(() => {
    const out: Record<string, string> = {}
    for (const f of visibleFields) out[f.key] = params[f.key] ?? ''
    return out
  }, [visibleFields, params])

  const updateParam = (key: string, value: string): void => {
    setParams((p) => {
      const next = { ...p, [key]: value }
      if (key === ACCESS_MODE_KEY) {
        if (value === 'ip') {
          if ('domain' in next) next.domain = ''
          if ('ssl_email' in next) next.ssl_email = ''
        }
        if (value === 'domain' && !(next.domain ?? '').trim() && domainSuggestions[0]) next.domain = domainSuggestions[0]
      }
      return next
    })
    setTouched((t) => ({ ...t, [key]: true }))
    if (key === 'domain' || key === ACCESS_MODE_KEY) {
      setDnsCheck(null)
      setDnsError('')
    }
  }

  const runDnsCheck = async (): Promise<void> => {
    const domain = (params.domain ?? '').trim()
    const err = validateField(domainFields.find((f) => f.key === 'domain') ?? { key: 'domain', label: t('Domaine'), type: 'domain' }, domain)
    if (err) {
      setDnsError(t(err))
      setDnsCheck(null)
      return
    }
    setDnsLoading(true)
    setDnsError('')
    try {
      const res = await window.nx.domains.checkDns(domain, selectedVps[0])
      setDnsCheck(res)
    } catch (e) {
      setDnsError(errText(e))
      setDnsCheck(null)
    } finally {
      setDnsLoading(false)
    }
  }

  const runPreflight = async (): Promise<void> => {
    const state: Record<string, PreflightState> = {}
    for (const id of selectedVps) state[id] = { loading: true }
    setPreflight({ ...state })
    for (const id of selectedVps) {
      try {
        const result = await window.nx.catalog.preflight({ softwareId: software.id, vpsId: id, version, params: payloadParams })
        state[id] = { result }
      } catch (err) {
        state[id] = { error: errText(err) }
      }
      setPreflight({ ...state })
    }
  }

  const allPreflightOk = selectedVps.length > 0 && selectedVps.every((id) => preflight[id]?.result?.ok)
  const anyPreflightLoading = selectedVps.some((id) => preflight[id]?.loading)

  const goNext = (): void => {
    setLaunchError('')
    if (step === 0) {
      if (selectedVps.length === 0) {
        toast.warn(t('Sélection requise'), t('Choisissez au moins un VPS cible.'))
        return
      }
      setStep(1)
      return
    }
    if (step === 1) {
      if (!version) {
        toast.warn(t('Version requise'), t('Sélectionnez une version officielle.'))
        return
      }
      setStep(2)
      setShowErrors(false)
      return
    }
    if (step === 2 || step === 3 || step === 4) {
      if (Object.keys(stepErrors).length > 0) {
        setShowErrors(true)
        toast.warn(t('Champs à corriger'), t('Corrigez les champs signalés avant de continuer.'))
        return
      }
      setShowErrors(false)
      if (step === 4) {
        setPreflight({})
        setStep(5)
        return
      }
      setStep(step + 1)
      return
    }
    if (step === 5) {
      if (!allPreflightOk && !simulate) {
        toast.warn(t('Vérification incomplète'), t('Toutes les vérifications doivent être réussies, ou activez la simulation.'))
        return
      }
      setStep(6)
    }
  }

  useEffect(() => {
    if (step === 5 && Object.keys(preflight).length === 0 && selectedVps.length > 0) {
      void runPreflight()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  const launch = async (): Promise<void> => {
    if (!confirmed) return
    setLaunching(true)
    setLaunchError('')
    try {
      const created = await window.nx.deployments.start({ softwareId: software.id, vpsIds: selectedVps, version, params: payloadParams, simulate })
      toast.success(
        simulate ? t('Simulation lancée') : t('Installation lancée'),
        t('{count} tâche(s) créée(s). Suivez la progression dans la page Installations.', { count: created.length })
      )
      onLaunched(created.map((c) => c.id))
    } catch (err) {
      setLaunchError(errText(err))
      toast.error(t('Lancement impossible'), t(errText(err)))
    } finally {
      setLaunching(false)
    }
  }

  const toggleVps = (id: string): void => {
    setSelectedVps((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
    // A DNS result is tied to the first selected VPS: never keep showing it after the selection changes.
    setDnsCheck(null)
    setDnsError('')
  }

  const applyNodeResult = (created: PterodactylNodeResult, deployToken: string): void => {
    if (selectedVps.length !== 1) {
      toast.warn(
        t('Un seul VPS à la fois'),
        t('L’assistant crée un nœud pour un seul VPS : sélectionnez un seul serveur avant d’utiliser les valeurs Wings.')
      )
      return
    }
    setParams((p) => ({ ...p, panel_url: created.panelUrl, node_id: String(created.nodeId), deploy_token: deployToken }))
    setTouched((t) => ({ ...t, panel_url: true, node_id: true, deploy_token: true }))
    setShowErrors(false)
    toast.success(
      t('Nœud Pterodactyl prêt'),
      t('ID {id} et adresse du panel remplis ; la clé Application API est reportée dans le champ Wings. {count} allocation(s) configurée(s) sur le nœud.', {
        id: created.nodeId,
        count: created.allocations.length
      })
    )
  }

  const secretMask = (value: string): string => (value ? '••••••••' : '—')

  const renderFields = (list: ParamField[]): JSX.Element => (
    <div className="grid gap-4 sm:grid-cols-2">
      {list.map((f) => (
        <WizardField
          key={f.key}
          field={f}
          value={params[f.key] ?? ''}
          onChange={(v) => updateParam(f.key, v)}
          error={showErrors || touched[f.key] ? stepErrors[f.key] : undefined}
          secretVisible={Boolean(secretVisible[f.key])}
          toggleSecret={() => setSecretVisible((s) => ({ ...s, [f.key]: !s[f.key] }))}
          suggestions={f.key === 'domain' && accessModeValue === 'domain' ? domainSuggestions : undefined}
          onSuggestion={(v) => updateParam('domain', v)}
        />
      ))}
    </div>
  )

  const summaryValue = (f: ParamField, value: string): string => {
    if (f.key === ACCESS_MODE_KEY) return t(f.options?.find((o) => o.value === value)?.label ?? ACCESS_MODE_CHOICES.find((c) => c.value === value)?.label ?? value)
    if (f.secret || f.type === 'password') return secretMask(value)
    if (f.type === 'checkbox') return value === 'true' ? t('Oui') : t('Non')
    return value || '—'
  }

  const footer = (
    <>
      {step > 0 ? (
        <Button variant="ghost" icon={<ChevronLeft size={15} />} onClick={() => setStep(step - 1)} disabled={launching}>
          {t('Précédent')}
        </Button>
      ) : null}
      <div className="flex-1" />
      <Button variant="ghost" onClick={onClose} disabled={launching}>
        {t('Annuler')}
      </Button>
      {step < 5 ? (
        <Button onClick={goNext}>
          {t('Suivant')} <ChevronRight size={15} />
        </Button>
      ) : step === 5 ? (
        <Button onClick={goNext} disabled={anyPreflightLoading || (!allPreflightOk && !simulate)}>
          {t('Voir le récapitulatif')} <ChevronRight size={15} />
        </Button>
      ) : (
        <Button
          variant={simulate ? 'secondary' : 'primary'}
          icon={simulate ? <Eye size={15} /> : <Rocket size={15} />}
          disabled={!confirmed || launching}
          loading={launching}
          onClick={() => void launch()}
          className="uppercase tracking-wide"
        >
          {simulate ? t('Lancer la simulation') : t('Lancer l’installation')}
        </Button>
      )}
    </>
  )

  return (
    <>
    <Modal
      open
      onClose={launching ? () => undefined : onClose}
      title={t('Installer {name}', { name: software.name })}
      subtitle={t('Étape {step} sur {total} — {label}', { step: step + 1, total: WIZARD_STEPS.length, label: t(WIZARD_STEPS[step]) })}
      icon={<SoftwareIcon icon={software.icon} />}
      size="xl"
      footer={footer}
    >
      <div className="mb-5">
        <ProgressBar value={((step + 1) / WIZARD_STEPS.length) * 100} tone="primary" height={5} />
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-medium uppercase tracking-wider text-ink-faint">
          {WIZARD_STEPS.map((label, i) => (
            <span key={label} className={cn(i === step && 'text-accent-soft', i < step && 'text-emerald-400/80')}>
              {i + 1}. {t(label)}
            </span>
          ))}
        </div>
      </div>

      {/* Step 0: VPS */}
      {step === 0 ? (
        <div>
          {vpsLoading ? (
            <div className="flex h-32 items-center justify-center"><Spinner /></div>
          ) : vpsList.length === 0 ? (
            <EmptyState
              icon={<Server size={20} />}
              title={t('Aucun VPS enregistré')}
              description={t('Ajoutez d’abord un VPS avec ses accès SSH pour pouvoir y déployer un logiciel.')}
              action={<Button size="sm" onClick={onGoToVps}>{t('Ajouter un VPS')}</Button>}
            />
          ) : (
            <>
              <p className="mb-3 text-xs text-ink-muted">{t('Sélectionnez un ou plusieurs serveurs cibles. Un déploiement indépendant sera créé pour chaque VPS, avec une limite de connexions simultanées configurable dans les paramètres.')}</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {vpsList.map((v) => {
                  const selected = selectedVps.includes(v.id)
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => toggleVps(v.id)}
                      className={cn(
                        'flex items-start gap-3 rounded-xl border p-3.5 text-left transition',
                        selected ? 'border-accent/50 bg-accent/10' : 'border-line bg-panel/40 hover:border-linehi'
                      )}
                    >
                      <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border', selected ? 'border-accent bg-accent text-on-accent' : 'border-linehi bg-transparent')}>
                        {selected ? <Check size={13} /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{v.name}</span>
                          <Badge tone={v.status === 'online' ? 'green' : v.status === 'unreachable' ? 'red' : 'amber'} dot>
                            {v.status === 'online'
                              ? t('En ligne')
                              : v.status === 'installing'
                                ? t('Installation')
                                : v.status === 'offline'
                                  ? t('Hors ligne')
                                  : v.status === 'unreachable'
                                    ? t('Injoignable')
                                    : t('Non testé')}
                          </Badge>
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-muted">{v.host}{v.info?.prettyName ? ` · ${v.info.prettyName}` : ''}{v.info?.publicIp ? ` · ${v.info.publicIp}` : ''}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {selectedVps.length > 0 ? <p className="mt-3 text-xs font-medium text-accent-soft">{t('{count} VPS sélectionné(s).', { count: selectedVps.length })}</p> : null}
            </>
          )}
        </div>
      ) : null}

      {/* Step 1: Version */}
      {step === 1 ? (
        <div>
          <div className="mb-4 rounded-xl border border-line bg-panel/40 p-4">
            <div className="flex items-start gap-3">
              <SoftwareIcon icon={software.icon} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{software.name}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{t(software.description)}</p>
                <p className="mt-2 text-[11px] text-ink-faint">{t('Compatibilité : {value}', { value: t(software.compatibility) })}</p>
              </div>
            </div>
          </div>
          <h3 className="mb-2 text-sm font-semibold text-ink">{t('Version à installer')}</h3>
          {versionsLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-line bg-panel/40 px-4 py-5 text-xs text-ink-muted">
              <Spinner size={15} /> {t('Récupération des versions officielles disponibles…')}
            </div>
          ) : versionsError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
              <p className="font-medium">{t('Impossible de récupérer les versions officielles.')}</p>
              <p className="mt-1 break-words text-xs opacity-90">{t(versionsError)}</p>
              <p className="mt-1.5 text-xs opacity-80">{t('Aucune version n’est inventée : réessayez lorsque la source officielle est joignable.')}</p>
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => void loadVersions()}>
                {t('Réessayer')}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {(versions ?? []).map((v) => (
                <button
                  key={v.value}
                  type="button"
                  onClick={() => {
                    setVersion(v.value)
                    setConfirmed(false)
                  }}
                  className={cn('flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition', version === v.value ? 'border-accent/50 bg-accent/10' : 'border-line bg-panel/40 hover:border-linehi')}
                >
                  <span className={cn('flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border', version === v.value ? 'border-accent bg-accent' : 'border-linehi')} style={{ width: 18, height: 18 }}>
                    {version === v.value ? <span className="h-1.5 w-1.5 rounded-full bg-on-accent" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">{localizeCatalogText(v.label, language, t)}</span>
                    {v.detail ? <span className="mt-0.5 block text-[11px] text-ink-muted">{localizeCatalogText(v.detail, language, t)}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          )}
          {!versionsLoading && !versionsError ? <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">{t('Les versions proviennent uniquement des sources officielles (releases GitHub ou dépôts de la distribution).')}</p> : null}
        </div>
      ) : null}

      {/* Step 2: General + domain */}
      {step === 2 ? (
        <div className="space-y-5">
          {generalFields.length > 0 ? (
            <div>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">{t('Paramètres du logiciel')}</h3>
              {renderFields(generalFields)}
            </div>
          ) : null}
          {software.id === 'wings' ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent2/25 bg-accent2/[0.06] px-4 py-3.5">
              <div className="flex min-w-0 items-start gap-3">
                <ServerCog size={17} className="mt-0.5 shrink-0 text-accent2" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{t('Créer le nœud Pterodactyl et la configuration Wings')}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                    {t('L’assistant crée l’emplacement, le nœud et les allocations via l’API Application du panel, puis remplit l’ID du nœud, l’adresse du panel et la clé Application API pour Wings.')}
                  </p>
                  {selectedVps.length > 1 ? (
                    <p className="mt-1 text-[11px] leading-relaxed text-amber-300">
                      {t('Plusieurs VPS sont sélectionnés : chaque VPS Wings doit avoir son propre nœud. Sélectionnez un seul VPS pour utiliser l’assistant.')}
                    </p>
                  ) : null}
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={<ServerCog size={14} />}
                disabled={selectedVps.length !== 1}
                onClick={() => setNodeAssistantOpen(true)}
              >
                {t('Créer le nœud dans le panel')}
              </Button>
            </div>
          ) : null}
          {domainFields.length > 0 ? (
            <div>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">{t('Domaine & accès web')}</h3>
              {renderFields(domainFields)}
              {hasDomainField && accessModeValue === 'domain' ? (
                <div className="mt-3 rounded-xl border border-line bg-panel/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-ink-soft">
                      <Globe size={15} className="text-ink-muted" /> {t('Vérification de la résolution DNS')}
                    </div>
                    <Button size="sm" variant="secondary" loading={dnsLoading} onClick={() => void runDnsCheck()} disabled={!params.domain}>
                      {t('Vérifier le DNS')}
                    </Button>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{t('Vérifie que le domaine pointe vers l’adresse publique du premier VPS sélectionné. L’enregistrement A doit être créé chez votre registrar avant l’installation (surtout pour Let’s Encrypt).')}</p>
                  {dnsError ? <p className="mt-2 text-xs font-medium text-rose-400">{t(dnsError)}</p> : null}
                  {dnsCheck ? (
                    <div className={cn('mt-2.5 rounded-lg border px-3 py-2.5 text-xs', dnsCheck.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200')}>
                      <p className="font-medium">{localizeDomainText(dnsCheck.message, language, t)}</p>
                      <p className="mt-1 opacity-80">
                        {t('Résolu : {ips}', { ips: dnsCheck.resolvedIps.length ? dnsCheck.resolvedIps.join(', ') : t('aucun A') })}
                        {dnsCheck.cname.length ? ` · CNAME : ${dnsCheck.cname.join(', ')}` : ''} · {t('Attendu : {ip}', { ip: dnsCheck.expectedIp || t('inconnu') })}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {hasAccessChoice && accessModeValue === 'ip' ? (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-panel/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                  <Server size={14} className="mt-0.5 shrink-0 text-accent-soft" />
                  {t(fields.find((f) => f.key === ACCESS_MODE_KEY)?.ipAccessNotice ?? 'Accès par adresse IP : le service sera joignable directement sur l’adresse IP du VPS et le port configuré. Aucun domaine ni certificat n’est nécessaire.')}
                </p>
              ) : null}
            </div>
          ) : null}
          {generalFields.length === 0 && domainFields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">{t('Ce logiciel ne demande aucun domaine ni paramètre général. Cliquez sur Suivant.')}</div>
          ) : null}
        </div>
      ) : null}

      {/* Step 3: Access */}
      {step === 3 ? (
        <div>
          {accessFields.length > 0 ? (
            <>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">{accessHasSecrets ? t('Identifiants & base de données') : t('Options d’accès')}</h3>
              {renderFields(accessFields)}
              {accessHasSecrets ? (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-panel/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                  <ShieldAlert size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                  {t('Les mots de passe et jetons sont chiffrés par Windows DPAPI et masqués dans les journaux. Ils sont transmis uniquement au VPS cible via SSH.')}
                </p>
              ) : null}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">{t('Aucun identifiant n’est requis pour ce logiciel.')}</div>
          )}
        </div>
      ) : null}

      {/* Step 4: Advanced */}
      {step === 4 ? (
        <div>
          {advancedFields.length > 0 ? (
            <>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">
                {advancedFields.every((f) => f.key === 'allowed_ips') ? t('Restrictions d’accès') : t('Options avancées')}
              </h3>
              {renderFields(advancedFields)}
            </>
          ) : null}
          {advancedFields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">{t('Aucune option avancée pour ce logiciel.')}</div>
          ) : null}
        </div>
      ) : null}

      {/* Step 5: Verification */}
      {step === 5 ? (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">{t('Contrôle de compatibilité')}</h3>
              <p className="mt-0.5 text-xs text-ink-muted">{t('Distribution, architecture, ressources, systemd, ports disponibles et paramètres.')}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void runPreflight()} loading={anyPreflightLoading}>
              {t('Relancer la vérification')}
            </Button>
          </div>
          <div className="space-y-3">
            {selectedVps.map((id) => {
              const vps = vpsList.find((v) => v.id === id)
              const state = preflight[id]
              const name = vps?.name ?? t('VPS')
              return (
                <div key={id} className="rounded-xl border border-line bg-panel/40 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-semibold text-ink"><Server size={14} className="text-accent-soft" /> {name}</span>
                    {state?.loading ? <Spinner size={15} /> : state?.result ? <Badge tone={state.result.ok ? 'green' : 'red'}>{state.result.ok ? t('Compatible') : t('Non compatible')}</Badge> : state?.error ? <Badge tone="red">{t('Erreur')}</Badge> : <Badge tone="gray">{t('En attente')}</Badge>}
                  </div>
                  {state?.loading ? <p className="mt-2 text-xs text-ink-muted">{t('Analyse du VPS en cours…')}</p> : null}
                  {state?.error ? <p className="mt-2 break-words text-xs text-rose-300">{t(state.error)}</p> : null}
                  {state?.result ? (
                    <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                      {state.result.checks.map((c, idx) => (
                        <div key={`${c.label}-${idx}`} className="flex items-start gap-2 text-xs">
                          {c.status === 'ok' ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-400" /> : c.status === 'warn' ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-rose-400" />}
                          <span className="min-w-0">
                            <span className="font-medium text-ink-soft">{t(c.label)}</span>
                            {c.detail ? <span className="text-ink-muted"> — {t(c.detail)}</span> : null}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div className="mt-4 rounded-xl border border-line bg-panel/40 p-4">
            <Toggle
              checked={simulate}
              onChange={(v) => {
                setSimulate(v)
                setConfirmed(false)
              }}
              label={t('Mode simulation')}
              description={t('Affiche les étapes prévues dans le terminal sans exécuter aucune commande sur le VPS. Aucun contrôle SSH n’est nécessaire.')}
            />
          </div>
          {!allPreflightOk && !anyPreflightLoading && !simulate ? (
            <p className="mt-3 text-xs leading-relaxed text-amber-300">{t('Corrigez les points en erreur, choisissez un autre VPS, ou activez le mode simulation pour visualiser le plan sans rien exécuter.')}</p>
          ) : null}
          {simulate && !allPreflightOk ? <p className="mt-3 text-xs text-ink-muted">{t('La simulation est autorisée même si la vérification n’est pas réussie.')}</p> : null}
        </div>
      ) : null}

      {/* Step 6: Summary & confirmation */}
      {step === 6 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-panel/40 p-4">
            <h3 className="mb-3 text-sm font-semibold text-ink">{t('Récapitulatif')}</h3>
            <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">{t('Logiciel')}</dt><dd className="text-right font-medium text-ink">{software.name}</dd></div>
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">{t('Version')}</dt><dd className="text-right font-medium text-ink">{localizeCatalogText(versions?.find((v) => v.value === version)?.label ?? version, language, t)}</dd></div>
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">{t('VPS cibles')}</dt><dd className="text-right font-medium text-ink">{selectedVps.map((id) => vpsList.find((v) => v.id === id)?.name ?? id).join(', ')}</dd></div>
              {visibleFields.map((f) => {
                const value = params[f.key] ?? ''
                return (
                  <div key={f.key} className="flex justify-between gap-3 sm:col-span-2">
                    <dt className="text-ink-muted">{t(f.label)}</dt>
                    <dd className="max-w-[60%] break-words text-right font-medium text-ink">{summaryValue(f, value)}</dd>
                  </div>
                )
              })}
            </dl>
          </div>

          <div className={cn('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed', simulate ? 'border-linehi bg-overlay/5 text-ink-soft' : 'border-amber-500/30 bg-amber-500/10 text-amber-100')}>
            {simulate ? <Info size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
            {simulate
              ? t('Mode simulation : aucune commande ne sera exécutée sur les VPS. Le plan détaillé sera enregistré dans le terminal.')
              : t('Les commandes seront réellement exécutées sur {count} VPS (installation de paquets, configuration de services, ouverture des ports applicatifs). Le pare-feu ne sera pas désactivé automatiquement.', { count: selectedVps.length })}
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-panel/40 p-3.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
            <span className="text-sm text-ink-soft">
              {t('Je confirme')} {simulate ? t('lancer la simulation') : t('l’exécution réelle de l’installation')} {t('de')} <strong className="text-ink">{software.name}</strong> {t('sur')} <strong className="text-ink">{selectedVps.length} VPS</strong>.
            </span>
          </label>

          {launchError ? <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{t(launchError)}</div> : null}
        </div>
      ) : null}
    </Modal>
    <PterodactylNodeAssistant
      open={nodeAssistantOpen}
      onClose={() => setNodeAssistantOpen(false)}
      defaultPanelUrl={params.panel_url}
      defaultName={selectedVpsObj?.name}
      defaultFqdn={selectedVpsObj?.domain || selectedVpsObj?.info?.publicIp || selectedVpsObj?.host || ''}
      defaultAllocationIp={
        selectedVpsObj?.info?.publicIp ||
        (selectedVpsObj && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(selectedVpsObj.host) ? selectedVpsObj.host : '')
      }
      defaultMemoryMb={selectedVpsObj?.info?.ramTotalMb}
      defaultDiskMb={selectedVpsObj?.info?.diskTotalGb ? Math.max(1024, Math.floor(selectedVpsObj.info.diskTotalGb * 1024)) : undefined}
      onApply={applyNodeResult}
    />
    </>
  )
}

export function CatalogPage({ params, navigate, settings }: PageProps): JSX.Element {
  const { t } = useI18n()
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | SoftwareCategory>('all')
  const [wizard, setWizard] = useState<CatalogEntry | null>(null)

  useEffect(() => {
    window.nx.catalog
      .list()
      .then(setCatalog)
      .catch((err) => setError(errText(err)))
  }, [])

  useEffect(() => {
    const c = params.category as SoftwareCategory | undefined
    if (c && CATEGORY_ORDER.includes(c)) setCategory(c)
  }, [params.category])

  const filtered = useMemo(() => {
    const list = catalog ?? []
    const q = query.trim().toLowerCase()
    return list.filter((s) => {
      if (category !== 'all' && s.category !== category) return false
      if (!q) return true
      return `${s.name} ${t(s.description)} ${s.tag ? t(s.tag) : ''} ${t(s.compatibility)}`.toLowerCase().includes(q)
    })
  }, [catalog, category, query])

  const availableCount = (catalog ?? []).filter((s) => s.status === 'available').length

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Catalogue')}
        description={t('Sélectionnez un panel ou un service, puis lancez une installation automatisée sur un ou plusieurs VPS. Seuls les logiciels disposant d’un module réel sont installables.')}
        actions={
          <Badge tone="violet">
            {t('{available} installables · {upcoming} à venir', { available: availableCount, upcoming: (catalog?.length ?? 0) - availableCount })}
          </Badge>
        }
      />

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher un logiciel…')} className="pl-10" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setCategory('all')}
            className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', category === 'all' ? 'border-accent/50 bg-accent/15 text-ink' : 'border-line bg-card/60 text-ink-muted hover:text-ink')}
          >
            {t('Tous')}
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', category === c ? 'border-accent/50 bg-accent/15 text-ink' : 'border-line bg-card/60 text-ink-muted hover:text-ink')}
            >
              {t(CATEGORY_LABELS[c])}
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{t(error)}</div> : null}

      {!catalog ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Boxes size={20} />} title={t('Aucun logiciel trouvé')} description={t('Modifiez votre recherche ou choisissez une autre catégorie.')} />
      ) : (
        <div className="space-y-8">
          {CATEGORY_ORDER.filter((c) => filtered.some((s) => s.category === c)).map((cat) => (
            <section key={cat}>
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-soft">{t(CATEGORY_LABELS[cat])}</h2>
                <span className="h-px flex-1 bg-line" />
                <span className="text-[11px] text-ink-faint">{t('{count} logiciel(s)', { count: filtered.filter((s) => s.category === cat).length })}</span>
              </div>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {filtered
                  .filter((s) => s.category === cat)
                  .map((s) => (
                    <Card key={s.id} className={cn('flex flex-col p-5', s.status === 'available' ? 'card-hover' : 'opacity-90')}>
                      <div className="flex items-start gap-3">
                        <SoftwareIcon icon={s.icon} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-[15px] font-semibold leading-snug text-ink">{s.name}</h3>
                            <Badge tone={s.status === 'available' ? 'green' : 'gray'} dot>
                              {s.status === 'available' ? t('Disponible') : t('À venir')}
                            </Badge>
                          </div>
                          {s.tag ? <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wider text-ink-muted">{t(s.tag)}</p> : null}
                        </div>
                      </div>

                      <p className="mt-3 flex-1 text-xs leading-relaxed text-ink-muted">{t(s.description)}</p>

                      <div className="mt-3 space-y-1.5 rounded-xl border border-line bg-panel/40 p-3 text-[11px] leading-relaxed">
                        <p className="flex items-start gap-1.5 text-ink-soft">
                          <Monitor size={12} className="mt-0.5 shrink-0 text-ink-muted" />
                          {t(s.compatibility)}
                        </p>
                        {s.prerequisites.slice(0, 3).map((p) => (
                          <p key={p} className="flex items-start gap-1.5 text-ink-muted">
                            <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-accent-soft" />
                            {t(p)}
                          </p>
                        ))}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2">
                        <a href={s.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted transition hover:text-ink">
                          <BookOpen size={14} /> {t('Documentation')}
                        </a>
                        {s.status === 'available' ? (
                          <Button size="sm" icon={<Rocket size={14} />} onClick={() => setWizard(s)}>
                            {t('Installer')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" disabled>
                            {t('À venir')}
                          </Button>
                        )}
                      </div>
                    </Card>
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {wizard ? (
        <InstallWizard
          key={wizard.id}
          software={wizard}
          defaultSimulate={settings?.simulationMode ?? false}
          onClose={() => setWizard(null)}
          onGoToVps={() => {
            setWizard(null)
            navigate('vps', { add: '1' })
          }}
          onLaunched={(ids) => {
            setWizard(null)
            navigate('installations', ids[0] ? { id: ids[0] } : {})
          }}
        />
      ) : null}
    </div>
  )
}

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
  Plus,
  Rocket,
  Search,
  Server,
  ShieldAlert,
  XCircle
} from 'lucide-react'
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Spinner, Textarea, Toggle } from '../components/ui'
import { SoftwareIcon } from '../components/SoftwareIcon'
import { useToast } from '../lib/toast'
import { cn, errText } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { CatalogEntry, DnsCheck, ParamField, PreflightResult, Vps, VersionOption } from '@shared/types'
import { CATEGORY_LABELS, type SoftwareCategory } from '@shared/types'
import { validateEmail, validateField, validateParams } from '@shared/validators'

const CATEGORY_ORDER: SoftwareCategory[] = ['panels', 'databases', 'web', 'docker', 'monitoring', 'services']

const WIZARD_STEPS = ['VPS cibles', 'Logiciel & version', 'Domaine & paramètres', 'Accès & identifiants', 'Options avancées', 'Vérification', 'Récapitulatif & lancement']

function WizardField({
  field,
  value,
  onChange,
  error,
  secretVisible,
  toggleSecret
}: {
  field: ParamField
  value: string
  onChange: (v: string) => void
  error?: string
  secretVisible: boolean
  toggleSecret: () => void
}): JSX.Element {
  if (field.type === 'checkbox') {
    return (
      <div className="rounded-xl border border-line bg-panel/40 p-3.5 sm:col-span-2">
        <Toggle checked={value === 'true'} onChange={(v) => onChange(v ? 'true' : 'false')} label={field.label} description={field.help} />
      </div>
    )
  }
  const wide = field.type === 'textarea' || field.key === 'allowed_ips'
  const isSecret = Boolean(field.secret || field.type === 'password')
  return (
    <Field label={field.label} required={field.required} error={error} help={field.help} className={cn(wide && 'sm:col-span-2')}>
      {field.type === 'select' ? (
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ) : field.type === 'textarea' ? (
        <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} rows={3} />
      ) : isSecret ? (
        <div className="relative">
          <Input type={secretVisible ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} autoComplete="new-password" className="pr-10" />
          <button type="button" onClick={toggleSecret} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted transition hover:text-ink" aria-label="Afficher ou masquer">
            {secretVisible ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      ) : (
        <Input
          type={field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          min={field.min}
          max={field.max}
          spellCheck={false}
        />
      )}
    </Field>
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
  const [step, setStep] = useState(0)
  const [vpsList, setVpsList] = useState<Vps[]>([])
  const [vpsLoading, setVpsLoading] = useState(true)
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

  const fields = software.fields
  const generalFields = useMemo(() => fields.filter((f) => f.group === 'general'), [fields])
  const domainFields = useMemo(() => fields.filter((f) => f.group === 'domain'), [fields])
  const accessFields = useMemo(() => fields.filter((f) => f.group === 'access' || f.group === 'database' || !f.group), [fields])
  const advancedFields = useMemo(() => fields.filter((f) => f.group === 'advanced'), [fields])
  const hasDomainField = domainFields.some((f) => f.key === 'domain')
  const isDomain = Boolean(params.domain)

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
      const err = validateField(f, params[f.key])
      if (err) out[f.key] = err
    }
    return out
  }, [stepFields, params])

  const updateParam = (key: string, value: string): void => {
    setParams((p) => ({ ...p, [key]: value }))
    setTouched((t) => ({ ...t, [key]: true }))
    if (key === 'domain') {
      setDnsCheck(null)
      setDnsError('')
    }
  }

  const runDnsCheck = async (): Promise<void> => {
    const domain = (params.domain ?? '').trim()
    const err = validateField(domainFields.find((f) => f.key === 'domain') ?? { key: 'domain', label: 'Domaine', type: 'domain' }, domain)
    if (err) {
      setDnsError(err)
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
        const result = await window.nx.catalog.preflight({ softwareId: software.id, vpsId: id, version, params })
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
        toast.warn('Sélection requise', 'Choisissez au moins un VPS cible.')
        return
      }
      setStep(1)
      return
    }
    if (step === 1) {
      if (!version) {
        toast.warn('Version requise', 'Sélectionnez une version officielle.')
        return
      }
      setStep(2)
      setShowErrors(false)
      return
    }
    if (step === 2 || step === 3 || step === 4) {
      if (Object.keys(stepErrors).length > 0) {
        setShowErrors(true)
        toast.warn('Champs à corriger', 'Corrigez les champs signalés avant de continuer.')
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
        toast.warn('Vérification incomplète', 'Toutes les vérifications doivent être réussies, ou activez la simulation.')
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
      const created = await window.nx.deployments.start({ softwareId: software.id, vpsIds: selectedVps, version, params, simulate })
      toast.success(simulate ? 'Simulation lancée' : 'Installation lancée', `${created.length} tâche(s) créée(s). Suivez la progression dans la page Installations.`)
      onLaunched(created.map((c) => c.id))
    } catch (err) {
      setLaunchError(errText(err))
      toast.error('Lancement impossible', errText(err))
    } finally {
      setLaunching(false)
    }
  }

  const toggleVps = (id: string): void => {
    setSelectedVps((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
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
        />
      ))}
    </div>
  )

  const footer = (
    <>
      {step > 0 ? (
        <Button variant="ghost" icon={<ChevronLeft size={15} />} onClick={() => setStep(step - 1)} disabled={launching}>
          Précédent
        </Button>
      ) : null}
      <div className="flex-1" />
      <Button variant="ghost" onClick={onClose} disabled={launching}>
        Annuler
      </Button>
      {step < 5 ? (
        <Button onClick={goNext}>
          Suivant <ChevronRight size={15} />
        </Button>
      ) : step === 5 ? (
        <Button onClick={goNext} disabled={anyPreflightLoading || (!allPreflightOk && !simulate)}>
          Voir le récapitulatif <ChevronRight size={15} />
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
          {simulate ? 'Lancer la simulation' : 'Lancer l’installation'}
        </Button>
      )}
    </>
  )

  return (
    <Modal
      open
      onClose={launching ? () => undefined : onClose}
      title={`Installer ${software.name}`}
      subtitle={`Étape ${step + 1} sur ${WIZARD_STEPS.length} — ${WIZARD_STEPS[step]}`}
      icon={<SoftwareIcon icon={software.icon} color={software.color} />}
      size="xl"
      footer={footer}
    >
      <div className="mb-5">
        <ProgressBar value={((step + 1) / WIZARD_STEPS.length) * 100} tone="primary" height={5} />
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-medium uppercase tracking-wider text-ink-faint">
          {WIZARD_STEPS.map((label, i) => (
            <span key={label} className={cn(i === step && 'text-accent-soft', i < step && 'text-emerald-400/80')}>
              {i + 1}. {label}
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
              title="Aucun VPS enregistré"
              description="Ajoutez d’abord un VPS avec ses accès SSH pour pouvoir y déployer un logiciel."
              action={<Button size="sm" onClick={onGoToVps}>Ajouter un VPS</Button>}
            />
          ) : (
            <>
              <p className="mb-3 text-xs text-ink-muted">Sélectionnez un ou plusieurs serveurs cibles. Un déploiement indépendant sera créé pour chaque VPS, avec une limite de connexions simultanées configurable dans les paramètres.</p>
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
                            {v.status === 'online' ? 'En ligne' : v.status === 'installing' ? 'Installation' : v.status === 'offline' ? 'Hors ligne' : v.status === 'unreachable' ? 'Injoignable' : 'Non testé'}
                          </Badge>
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-muted">{v.host}{v.info?.prettyName ? ` · ${v.info.prettyName}` : ''}{v.info?.publicIp ? ` · ${v.info.publicIp}` : ''}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {selectedVps.length > 0 ? <p className="mt-3 text-xs font-medium text-accent-soft">{selectedVps.length} VPS sélectionné(s).</p> : null}
            </>
          )}
        </div>
      ) : null}

      {/* Step 1: Version */}
      {step === 1 ? (
        <div>
          <div className="mb-4 rounded-xl border border-line bg-panel/40 p-4">
            <div className="flex items-start gap-3">
              <SoftwareIcon icon={software.icon} color={software.color} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{software.name}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{software.description}</p>
                <p className="mt-2 text-[11px] text-ink-faint">Compatibilité : {software.compatibility}</p>
              </div>
            </div>
          </div>
          <h3 className="mb-2 text-sm font-semibold text-ink">Version à installer</h3>
          {versionsLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-line bg-panel/40 px-4 py-5 text-xs text-ink-muted">
              <Spinner size={15} /> Récupération des versions officielles disponibles…
            </div>
          ) : versionsError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
              <p className="font-medium">Impossible de récupérer les versions officielles.</p>
              <p className="mt-1 break-words text-xs opacity-90">{versionsError}</p>
              <p className="mt-1.5 text-xs opacity-80">Aucune version n’est inventée : réessayez lorsque la source officielle est joignable.</p>
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => void loadVersions()}>
                Réessayer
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
                    <span className="block text-sm font-semibold text-ink">{v.label}</span>
                    {v.detail ? <span className="mt-0.5 block text-[11px] text-ink-muted">{v.detail}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          )}
          {!versionsLoading && !versionsError ? <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">Les versions proviennent uniquement des sources officielles (releases GitHub ou dépôts de la distribution).</p> : null}
        </div>
      ) : null}

      {/* Step 2: General + domain */}
      {step === 2 ? (
        <div className="space-y-5">
          {generalFields.length > 0 ? (
            <div>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">Paramètres du logiciel</h3>
              {renderFields(generalFields)}
            </div>
          ) : null}
          {domainFields.length > 0 ? (
            <div>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">Domaine & accès web</h3>
              {renderFields(domainFields)}
              {hasDomainField ? (
                <div className="mt-3 rounded-xl border border-line bg-panel/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-ink-soft">
                      <Globe size={15} className="text-ink-muted" /> Vérification de la résolution DNS
                    </div>
                    <Button size="sm" variant="secondary" loading={dnsLoading} onClick={() => void runDnsCheck()} disabled={!params.domain}>
                      Vérifier le DNS
                    </Button>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">Vérifie que le domaine pointe vers l’adresse publique du premier VPS sélectionné. L’enregistrement A doit être créé chez votre registrar avant l’installation (surtout pour Let’s Encrypt).</p>
                  {dnsError ? <p className="mt-2 text-xs font-medium text-rose-400">{dnsError}</p> : null}
                  {dnsCheck ? (
                    <div className={cn('mt-2.5 rounded-lg border px-3 py-2.5 text-xs', dnsCheck.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200')}>
                      <p className="font-medium">{dnsCheck.message}</p>
                      <p className="mt-1 opacity-80">
                        Résolu : {dnsCheck.resolvedIps.length ? dnsCheck.resolvedIps.join(', ') : 'aucun A'}
                        {dnsCheck.cname.length ? ` · CNAME : ${dnsCheck.cname.join(', ')}` : ''} · Attendu : {dnsCheck.expectedIp || 'inconnu'}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {generalFields.length === 0 && domainFields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">Ce logiciel ne demande aucun domaine ni paramètre général. Cliquez sur Suivant.</div>
          ) : null}
        </div>
      ) : null}

      {/* Step 3: Access */}
      {step === 3 ? (
        <div>
          {accessFields.length > 0 ? (
            <>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">Identifiants & base de données</h3>
              {renderFields(accessFields)}
              <p className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-panel/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                <ShieldAlert size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                Les mots de passe et jetons sont chiffrés par Windows DPAPI et masqués dans les journaux. Ils sont transmis uniquement au VPS cible via SSH.
              </p>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">Aucun identifiant n’est requis pour ce logiciel.</div>
          )}
        </div>
      ) : null}

      {/* Step 4: Advanced */}
      {step === 4 ? (
        <div>
          {advancedFields.length > 0 ? (
            <>
              <h3 className="mb-2.5 text-sm font-semibold text-ink">
                {advancedFields.every((f) => f.key === 'allowed_ips') ? 'Restrictions d’accès' : 'Options avancées'}
              </h3>
              {renderFields(advancedFields)}
            </>
          ) : null}
          {advancedFields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-linehi px-4 py-8 text-center text-sm text-ink-muted">Aucune option avancée pour ce logiciel.</div>
          ) : null}
        </div>
      ) : null}

      {/* Step 5: Verification */}
      {step === 5 ? (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Contrôle de compatibilité</h3>
              <p className="mt-0.5 text-xs text-ink-muted">Distribution, architecture, ressources, systemd, ports disponibles et paramètres.</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void runPreflight()} loading={anyPreflightLoading}>
              Relancer la vérification
            </Button>
          </div>
          <div className="space-y-3">
            {selectedVps.map((id) => {
              const vps = vpsList.find((v) => v.id === id)
              const state = preflight[id]
              const name = vps?.name ?? 'VPS'
              return (
                <div key={id} className="rounded-xl border border-line bg-panel/40 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-semibold text-ink"><Server size={14} className="text-accent-soft" /> {name}</span>
                    {state?.loading ? <Spinner size={15} /> : state?.result ? <Badge tone={state.result.ok ? 'green' : 'red'}>{state.result.ok ? 'Compatible' : 'Non compatible'}</Badge> : state?.error ? <Badge tone="red">Erreur</Badge> : <Badge tone="gray">En attente</Badge>}
                  </div>
                  {state?.loading ? <p className="mt-2 text-xs text-ink-muted">Analyse du VPS en cours…</p> : null}
                  {state?.error ? <p className="mt-2 break-words text-xs text-rose-300">{state.error}</p> : null}
                  {state?.result ? (
                    <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                      {state.result.checks.map((c, idx) => (
                        <div key={`${c.label}-${idx}`} className="flex items-start gap-2 text-xs">
                          {c.status === 'ok' ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-400" /> : c.status === 'warn' ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-rose-400" />}
                          <span className="min-w-0">
                            <span className="font-medium text-ink-soft">{c.label}</span>
                            {c.detail ? <span className="text-ink-muted"> — {c.detail}</span> : null}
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
              label="Mode simulation"
              description="Affiche les étapes prévues dans le terminal sans exécuter aucune commande sur le VPS. Aucun contrôle SSH n’est nécessaire."
            />
          </div>
          {!allPreflightOk && !anyPreflightLoading && !simulate ? (
            <p className="mt-3 text-xs leading-relaxed text-amber-300">Corrigez les points en erreur, choisissez un autre VPS, ou activez le mode simulation pour visualiser le plan sans rien exécuter.</p>
          ) : null}
          {simulate && !allPreflightOk ? <p className="mt-3 text-xs text-ink-muted">La simulation est autorisée même si la vérification n’est pas réussie.</p> : null}
        </div>
      ) : null}

      {/* Step 6: Summary & confirmation */}
      {step === 6 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-panel/40 p-4">
            <h3 className="mb-3 text-sm font-semibold text-ink">Récapitulatif</h3>
            <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">Logiciel</dt><dd className="text-right font-medium text-ink">{software.name}</dd></div>
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">Version</dt><dd className="text-right font-mono text-ink">{version}</dd></div>
              <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-muted">VPS cibles</dt><dd className="text-right font-medium text-ink">{selectedVps.map((id) => vpsList.find((v) => v.id === id)?.name ?? id).join(', ')}</dd></div>
              {fields.map((f) => {
                const secret = Boolean(f.secret || f.type === 'password')
                const value = params[f.key] ?? ''
                return (
                  <div key={f.key} className="flex justify-between gap-3 sm:col-span-2">
                    <dt className="text-ink-muted">{f.label}</dt>
                    <dd className="max-w-[60%] break-words text-right font-medium text-ink">{secret ? secretMask(value) : f.type === 'checkbox' ? (value === 'true' ? 'Oui' : 'Non') : value || '—'}</dd>
                  </div>
                )
              })}
            </dl>
          </div>

          <div className={cn('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed', simulate ? 'border-linehi bg-white/5 text-ink-soft' : 'border-amber-500/30 bg-amber-500/10 text-amber-100')}>
            {simulate ? <Info size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
            {simulate
              ? 'Mode simulation : aucune commande ne sera exécutée sur les VPS. Le plan détaillé sera enregistré dans le terminal.'
              : `Les commandes seront réellement exécutées sur ${selectedVps.length} VPS (installation de paquets, configuration de services, ouverture des ports applicatifs). Le pare-feu ne sera pas désactivé automatiquement.`}
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-panel/40 p-3.5">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
            <span className="text-sm text-ink-soft">
              Je confirme {simulate ? 'lancer la simulation' : "l’exécution réelle de l’installation"} de <strong className="text-ink">{software.name}</strong> sur <strong className="text-ink">{selectedVps.length} VPS</strong>.
            </span>
          </label>

          {launchError ? <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{launchError}</div> : null}
        </div>
      ) : null}
    </Modal>
  )
}

export function CatalogPage({ params, navigate, settings }: PageProps): JSX.Element {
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
      return `${s.name} ${s.description} ${s.tag ?? ''} ${s.compatibility}`.toLowerCase().includes(q)
    })
  }, [catalog, category, query])

  const availableCount = (catalog ?? []).filter((s) => s.status === 'available').length

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Catalogue"
        description="Sélectionnez un panel ou un service, puis lancez une installation automatisée sur un ou plusieurs VPS. Seuls les logiciels disposant d’un module réel sont installables."
        actions={<Badge tone="violet">{availableCount} installables · {(catalog?.length ?? 0) - availableCount} à venir</Badge>}
      />

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un logiciel…" className="pl-10" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setCategory('all')}
            className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', category === 'all' ? 'border-accent/50 bg-accent/15 text-white' : 'border-line bg-card/60 text-ink-muted hover:text-ink')}
          >
            Tous
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', category === c ? 'border-accent/50 bg-accent/15 text-white' : 'border-line bg-card/60 text-ink-muted hover:text-ink')}
            >
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div> : null}

      {!catalog ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Boxes size={20} />} title="Aucun logiciel trouvé" description="Modifiez votre recherche ou choisissez une autre catégorie." />
      ) : (
        <div className="space-y-8">
          {CATEGORY_ORDER.filter((c) => filtered.some((s) => s.category === c)).map((cat) => (
            <section key={cat}>
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-soft">{CATEGORY_LABELS[cat]}</h2>
                <span className="h-px flex-1 bg-line" />
                <span className="text-[11px] text-ink-faint">{filtered.filter((s) => s.category === cat).length} logiciel(s)</span>
              </div>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {filtered
                  .filter((s) => s.category === cat)
                  .map((s) => (
                    <Card key={s.id} className={cn('flex flex-col p-5', s.status === 'available' ? 'card-hover' : 'opacity-90')}>
                      <div className="flex items-start gap-3">
                        <SoftwareIcon icon={s.icon} color={s.color} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-[15px] font-semibold leading-snug text-ink">{s.name}</h3>
                            <Badge tone={s.status === 'available' ? 'green' : 'gray'} dot>
                              {s.status === 'available' ? 'Disponible' : 'À venir'}
                            </Badge>
                          </div>
                          {s.tag ? <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wider" style={{ color: s.color }}>{s.tag}</p> : null}
                        </div>
                      </div>

                      <p className="mt-3 flex-1 text-xs leading-relaxed text-ink-muted">{s.description}</p>

                      <div className="mt-3 space-y-1.5 rounded-xl border border-line bg-panel/40 p-3 text-[11px] leading-relaxed">
                        <p className="flex items-start gap-1.5 text-ink-soft">
                          <Monitor size={12} className="mt-0.5 shrink-0 text-ink-muted" />
                          {s.compatibility}
                        </p>
                        {s.prerequisites.slice(0, 3).map((p) => (
                          <p key={p} className="flex items-start gap-1.5 text-ink-muted">
                            <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-accent-soft" />
                            {p}
                          </p>
                        ))}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2">
                        <a href={s.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted transition hover:text-ink">
                          <BookOpen size={14} /> Documentation
                        </a>
                        {s.status === 'available' ? (
                          <Button size="sm" icon={<Rocket size={14} />} onClick={() => setWizard(s)}>
                            Installer
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" disabled>
                            À venir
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

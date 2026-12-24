import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Cpu,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  MemoryStick,
  Network,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui'
import { useToast } from '../lib/toast'
import { useI18n } from '../lib/i18n'
import { cn, errText, formatDate } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { TestConnectionResult, Vps, VpsInput, VpsStatus } from '@shared/types'
import { RE_UNIX_USER, validateDomain, validateHost, validateLabel, validatePort } from '@shared/validators'

const STATUS_META: Record<VpsStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'violet' | 'gray' }> = {
  online: { label: 'En ligne', tone: 'green' },
  offline: { label: 'Hors ligne', tone: 'amber' },
  unreachable: { label: 'Connexion impossible', tone: 'red' },
  installing: { label: 'Installation en cours', tone: 'violet' },
  unknown: { label: 'Non testé', tone: 'gray' }
}

const PORT_SERVICES: Record<number, string> = {
  22: 'SSH',
  25: 'SMTP',
  53: 'DNS',
  80: 'HTTP',
  443: 'HTTPS',
  2375: 'Docker sans TLS (dangereux)',
  2376: 'Docker TLS',
  3000: 'Grafana',
  3001: 'Uptime Kuma',
  3306: 'MariaDB / MySQL',
  6379: 'Redis',
  8080: 'Wings / HTTP alternatif',
  81: 'Nginx Proxy Manager',
  9090: 'Prometheus',
  9443: 'Portainer'
}

interface FormState {
  name: string
  host: string
  port: string
  username: string
  authType: 'password' | 'key'
  password: string
  privateKey: string
  passphrase: string
  sudoPassword: string
  domain: string
  description: string
}

const EMPTY_FORM: FormState = {
  name: '',
  host: '',
  port: '22',
  username: 'root',
  authType: 'password',
  password: '',
  privateKey: '',
  passphrase: '',
  sudoPassword: '',
  domain: '',
  description: ''
}

function VpsFormModal({ open, initial, onClose, onSaved }: { open: boolean; initial: Vps | null; onClose: () => void; onSaved: (vps: Vps) => void }): JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null)
  const [showSecrets, setShowSecrets] = useState(false)

  useEffect(() => {
    if (!open) return
    setErrors({})
    setTestResult(null)
    setShowSecrets(false)
    if (initial) {
      setForm({
        name: initial.name,
        host: initial.host,
        port: String(initial.port),
        username: initial.username,
        authType: initial.authType,
        password: '',
        privateKey: '',
        passphrase: '',
        sudoPassword: '',
        domain: initial.domain,
        description: initial.description
      })
    } else {
      setForm(EMPTY_FORM)
    }
  }, [open, initial])

  const set = (key: keyof FormState, value: string): void => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: '' }))
    setTestResult(null)
  }

  const validate = (): boolean => {
    const e: Record<string, string> = {}
    const nameErr = validateLabel(form.name.trim())
    if (nameErr) e.name = t(nameErr)
    const hostErr = validateHost(form.host)
    if (hostErr) e.host = t(hostErr)
    const portErr = validatePort(form.port)
    if (portErr) e.port = t(portErr)
    if (!RE_UNIX_USER.test(form.username.trim())) e.username = t('Utilisateur Linux invalide (ex. root, ubuntu, admin).')
    if (form.authType === 'password') {
      if (!initial && !form.password) e.password = t('Mot de passe SSH requis.')
      if (form.password && /[\u0000-\u001f]/.test(form.password)) e.password = t('Mot de passe invalide.')
    }
    if (form.authType === 'key') {
      if (!initial && !form.privateKey.trim()) e.privateKey = t('Clé privée SSH requise.')
      if (form.privateKey.trim() && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(form.privateKey)) e.privateKey = t('Format de clé invalide (OpenSSH ou PEM).')
    }
    if (form.domain.trim()) {
      const d = validateDomain(form.domain)
      if (d) e.domain = t(d)
    }
    if (form.description.length > 300) e.description = t('300 caractères maximum.')
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const buildTestInput = (): VpsInput & { id?: string } => ({
    id: initial?.id,
    name: form.name.trim() || 'Test',
    host: form.host.trim(),
    port: Number(form.port) || 22,
    username: form.username.trim(),
    authType: form.authType,
    password: form.password || undefined,
    privateKey: form.privateKey || undefined,
    passphrase: form.passphrase || undefined,
    sudoPassword: form.sudoPassword || undefined,
    domain: form.domain.trim(),
    description: form.description.trim()
  })

  const handleTest = async (): Promise<void> => {
    if (!validate()) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.nx.vps.test(buildTestInput())
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, message: errText(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (!validate()) return
    setSaving(true)
    try {
      const input = buildTestInput()
      let saved: Vps
      if (initial) {
        const patch: Partial<VpsInput> = {
          name: input.name,
          host: input.host,
          port: input.port,
          username: input.username,
          authType: input.authType,
          domain: input.domain,
          description: input.description
        }
        if (form.password) patch.password = form.password
        if (form.privateKey) patch.privateKey = form.privateKey
        if (form.passphrase) patch.passphrase = form.passphrase
        if (form.sudoPassword) patch.sudoPassword = form.sudoPassword
        saved = await window.nx.vps.update(initial.id, patch)
        toast.success(t('VPS modifié'), t('Les informations de « {name} » sont à jour.', { name: saved.name }))
      } else {
        saved = await window.nx.vps.create({
          name: input.name,
          host: input.host,
          port: input.port,
          username: input.username,
          authType: input.authType,
          password: form.password || undefined,
          privateKey: form.privateKey || undefined,
          passphrase: form.passphrase || undefined,
          sudoPassword: form.sudoPassword || undefined,
          domain: input.domain,
          description: input.description
        })
        toast.success(t('VPS ajouté'), t('« {name} » est enregistré. Vous pouvez tester la connexion SSH.', { name: saved.name }))
      }
      onSaved(saved)
      onClose()
    } catch (err) {
      toast.error(t('Enregistrement impossible'), errText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? t('Modifier « {name} »', { name: initial.name }) : t('Ajouter un VPS')}
      subtitle={t('Les secrets sont chiffrés par Windows DPAPI et ne quittent jamais votre poste, sauf vers le VPS cible via SSH.')}
      size="lg"
      icon={
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent-soft">
          <Server size={18} />
        </div>
      }
      footer={
        <>
          <Button variant="secondary" icon={<Network size={15} />} loading={testing} onClick={() => void handleTest()} disabled={saving}>
            {t('Tester la connexion')}
          </Button>
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('Annuler')}
          </Button>
          <Button loading={saving} onClick={() => void handleSave()}>
            {initial ? t('Enregistrer les modifications') : t('Ajouter le VPS')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('Nom personnalisé')} required error={errors.name}>
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={t('VPS Paris 1')} autoFocus />
        </Field>
        <Field label={t('Domaine principal (facultatif)')} error={errors.domain}>
          <Input value={form.domain} onChange={(e) => set('domain', e.target.value)} placeholder={t('mondomaine.fr')} />
        </Field>
        <Field label={t('Adresse IP ou hôte')} required error={errors.host}>
          <Input value={form.host} onChange={(e) => set('host', e.target.value)} placeholder="203.0.113.10" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('Port SSH')} required error={errors.port}>
            <Input value={form.port} onChange={(e) => set('port', e.target.value)} inputMode="numeric" placeholder="22" />
          </Field>
          <Field label={t('Utilisateur SSH')} required error={errors.username}>
            <Input value={form.username} onChange={(e) => set('username', e.target.value)} placeholder="root" autoComplete="off" />
          </Field>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-line bg-panel/50 p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">{t('Authentification SSH')}</p>
            <p className="mt-0.5 text-xs text-ink-muted">{t('Mot de passe ou clé privée (OpenSSH / PEM).')}</p>
          </div>
          <button type="button" onClick={() => setShowSecrets((s) => !s)} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-medium text-ink-muted transition hover:text-ink">
            {showSecrets ? <EyeOff size={13} /> : <Eye size={13} />}
            {showSecrets ? t('Masquer') : t('Afficher')}
          </button>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          {(
            [
              { value: 'password', label: t('Mot de passe'), icon: <KeyRound size={14} /> },
              { value: 'key', label: t('Clé privée SSH'), icon: <Fingerprint size={14} /> }
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => set('authType', opt.value)}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition',
                form.authType === opt.value ? 'border-accent/50 bg-accent/15 text-ink' : 'border-line bg-card/50 text-ink-muted hover:text-ink'
              )}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>

        {form.authType === 'password' ? (
          <Field
            label={t('Mot de passe SSH')}
            required={!initial}
            error={errors.password}
            help={initial && initial.hasPassword ? t('Un mot de passe est déjà enregistré. Laissez vide pour le conserver.') : undefined}
          >
            <Input
              type={showSecrets ? 'text' : 'password'}
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              placeholder={initial?.hasPassword ? t('•••••••• (inchangé)') : t('Mot de passe SSH')}
              autoComplete="new-password"
            />
          </Field>
        ) : (
          <div className="space-y-3">
            <Field
              label={t('Clé privée SSH')}
              required={!initial}
              error={errors.privateKey}
              help={initial && initial.hasPrivateKey ? t('Une clé est déjà enregistrée. Laissez vide pour la conserver.') : t('Collez la clé privée complète (-----BEGIN ... PRIVATE KEY-----).')}
            >
              <Textarea
                value={form.privateKey}
                onChange={(e) => set('privateKey', e.target.value)}
                placeholder={initial?.hasPrivateKey ? t('•••••••• (clé enregistrée, inchangée)') : '-----BEGIN OPENSSH PRIVATE KEY-----\n…\n-----END OPENSSH PRIVATE KEY-----'}
                className="font-mono text-xs"
                rows={4}
                spellCheck={false}
              />
            </Field>
            <Field
              label={t('Phrase secrète de la clé (facultatif)')}
              error={errors.passphrase}
              help={initial?.hasPassphrase ? t('Une phrase secrète est déjà enregistrée. Laissez vide pour la conserver.') : undefined}
            >
              <Input
                type={showSecrets ? 'text' : 'password'}
                value={form.passphrase}
                onChange={(e) => set('passphrase', e.target.value)}
                placeholder={initial?.hasPassphrase ? t('•••••••• (inchangée)') : t('Si la clé est chiffrée')}
                autoComplete="new-password"
              />
            </Field>
          </div>
        )}

        <div className="mt-3">
          <Field
            label={t('Mot de passe sudo (facultatif)')}
            help={initial?.hasSudoPassword ? t('Un mot de passe sudo est déjà enregistré. Laissez vide pour le conserver.') : t('Requis si l’utilisateur SSH n’est pas root et que sudo demande un mot de passe.')}
          >
            <Input
              type={showSecrets ? 'text' : 'password'}
              value={form.sudoPassword}
              onChange={(e) => set('sudoPassword', e.target.value)}
              placeholder={initial?.hasSudoPassword ? t('•••••••• (inchangé)') : t('Mot de passe sudo')}
              autoComplete="new-password"
            />
          </Field>
        </div>
      </div>

      <div className="mt-4">
        <Field label={t('Description (facultatif)')} error={errors.description}>
          <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('Rôle du serveur, localisation, remarques…')} rows={2} />
        </Field>
      </div>

      {testResult ? (
        <div
          className={cn(
            'mt-4 rounded-xl border px-4 py-3 text-sm',
            testResult.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : testResult.fingerprintChanged ? 'border-amber-500/40 bg-amber-500/10 text-amber-100' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          )}
        >
          <div className="flex items-start gap-2.5">
            {testResult.ok ? <ShieldCheck size={17} className="mt-0.5 shrink-0" /> : <AlertTriangle size={17} className="mt-0.5 shrink-0" />}
            <div className="min-w-0">
              <p className="font-medium leading-snug">{t(testResult.message)}</p>
              {testResult.info ? (
                <p className="mt-1 text-xs opacity-80">
                  {t('{name} · {arch} · {cpu} vCPU · {ram} Mo RAM · IP publique {ip}', {
                    name: testResult.info.prettyName,
                    arch: testResult.info.arch,
                    cpu: testResult.info.cpuCores,
                    ram: testResult.info.ramTotalMb,
                    ip: testResult.info.publicIp || t('inconnue')
                  })}
                </p>
              ) : null}
              {!testResult.ok && !testResult.fingerprintChanged ? (
                <p className="mt-1 text-xs opacity-80">{t('Vérifiez l’adresse, le port, l’utilisateur et le secret. Le serveur doit accepter les connexions SSH.')}</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

function VpsDetailModal({
  vps,
  open,
  onClose,
  onRefresh,
  onResetHostKey,
  refreshing
}: {
  vps: Vps | null
  open: boolean
  onClose: () => void
  onRefresh: () => void
  onResetHostKey: () => void
  refreshing: boolean
}): JSX.Element | null {
  const { t } = useI18n()
  const [confirmReset, setConfirmReset] = useState(false)
  if (!vps) return null
  const info = vps.info
  const ports = info?.ports ?? []
  const groups = new Map<string, Set<string>>()
  for (const p of ports) {
    const key = `${p.protocol}:${p.port}`
    const set = groups.get(key) ?? new Set<string>()
    set.add(p.process || p.address)
    groups.set(key, set)
  }
  const conflicts = ports.filter((p) => {
    const same = ports.filter((x) => x.port === p.port && x.protocol === p.protocol)
    const names = new Set(same.map((x) => x.process).filter(Boolean))
    return (p.protocol === 'tcp' && same.filter((x) => x.address === p.address).length > 1) || names.size > 1
  })
  const insecureDocker = ports.some((p) => p.port === 2375)

  const sudoLabel =
    info?.sudo === 'root'
      ? 'root'
      : info?.sudo === 'passwordless'
        ? t('sans mot de passe')
        : info?.sudo === 'password'
          ? t('mot de passe fourni')
          : t('indisponible')
  const dockerLabel = info?.docker
    ? t('installé ({version})', { version: info.dockerVersion || t('version inconnue') })
    : t('non installé')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={vps.name}
      subtitle={`${vps.host}:${vps.port} · ${vps.username} · ${vps.authType === 'key' ? t('Clé privée') : t('Mot de passe')}`}
      size="xl"
      icon={
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent-soft">
          <Server size={18} />
        </div>
      }
      footer={
        <>
          <Button variant="danger" icon={<ShieldAlert size={15} />} onClick={() => setConfirmReset(true)}>
            {t('Réinitialiser l’empreinte SSH')}
          </Button>
          <div className="flex-1" />
          <Button variant="secondary" icon={<RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />} loading={refreshing} onClick={onRefresh}>
            {t('Actualiser les informations')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('Fermer')}
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_META[vps.status].tone} dot>
          {t(STATUS_META[vps.status].label)}
        </Badge>
        {vps.domain ? <Badge tone="sky">{vps.domain}</Badge> : null}
        <span className="text-xs text-ink-faint">{t('Ajouté le {date}', { date: formatDate(vps.createdAt) })}</span>
      </div>

      {vps.lastError ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-medium">{t('Dernière erreur de connexion')}</p>
            <p className="mt-0.5 break-words text-xs leading-relaxed opacity-90">{t(vps.lastError)}</p>
          </div>
        </div>
      ) : null}
      {vps.description ? <p className="mb-4 text-sm leading-relaxed text-ink-soft">{vps.description}</p> : null}

      {!info ? (
        <EmptyState
          icon={<Server size={20} />}
          title={t('Informations non collectées')}
          description={t('Cliquez sur « Actualiser les informations » pour interroger le VPS : distribution, matériel, Docker, ports et IP publique.')}
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t('Système'), value: info.prettyName || info.osName, sub: t('Noyau {kernel}', { kernel: info.kernel }) },
              { label: t('Architecture'), value: info.arch || '—', sub: t('Version {version}', { version: info.osVersion || '—' }) },
              { label: t('Processeur'), value: `${info.cpuCores} vCPU`, sub: info.cpuModel || '—' },
              { label: t('Adresse IP publique'), value: info.publicIp || t('Inconnue'), sub: vps.host }
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-line bg-panel/50 p-3.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{item.label}</p>
                <p className="mt-1 truncate text-sm font-semibold text-ink" title={item.value}>
                  {item.value}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-ink-faint" title={item.sub}>
                  {item.sub}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-panel/50 p-3.5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><MemoryStick size={12} /> {t('Mémoire')}</p>
              <p className="mt-1 text-sm font-semibold text-ink">{info.ramTotalMb ? t('{value} Go', { value: (info.ramTotalMb / 1024).toFixed(1) }) : '—'}</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/50 p-3.5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><Cpu size={12} /> {t('Disque /')}</p>
              <p className="mt-1 text-sm font-semibold text-ink">
                {t('{total} Go · {free} Go libres', { total: info.diskTotalGb, free: info.diskFreeGb })}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-panel/50 p-3.5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><ShieldCheck size={12} /> {t('Sécurité')}</p>
              <p className="mt-1 text-sm font-semibold text-ink">{t('sudo : {state}', { state: sudoLabel })}</p>
              <p className="mt-0.5 text-[11px] text-ink-muted">{t('Docker : {state}', { state: dockerLabel })}</p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-line bg-panel/50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Fingerprint size={15} className="text-accent-soft" /> {t('Empreinte de clé d’hôte SSH')}
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-ink-soft">{vps.hostFingerprint || t('Aucune empreinte enregistrée (elle sera mémorisée à la première connexion réussie).')}</p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
              {t('Toute modification inattendue de cette empreinte bloque la connexion et déclenche une alerte. Ne la réinitialisez que si vous avez vérifié l’identité du serveur.')}
            </p>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">{t('Ports en écoute')}</h3>
              <span className="text-[11px] text-ink-muted">{t('{count} port(s) détecté(s)', { count: ports.length })}</span>
            </div>
            {conflicts.length > 0 ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                {t('Conflit potentiel détecté sur : {ports}. Vérifiez les processus concernés.', {
                  ports: Array.from(new Set(conflicts.map((c) => `${c.port}/${c.protocol}`))).join(', ')
                })}
              </div>
            ) : null}
            {insecureDocker ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                <ShieldAlert size={15} className="mt-0.5 shrink-0" />
                {t('Le port 2375 (Docker sans TLS) est exposé. Désactivez cette écoute ou configurez TLS : Docker ne doit jamais être exposé sans protection.')}
              </div>
            ) : null}
            {ports.length === 0 ? (
              <p className="rounded-xl border border-dashed border-linehi px-4 py-6 text-center text-xs text-ink-muted">
                {t('Aucun port détecté (la commande ss doit être disponible sur le VPS).')}
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="bg-panel/70 text-[10px] uppercase tracking-wider text-ink-muted">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">{t('Port')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('Proto')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('Adresse')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('Processus')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('Service associé')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('État')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {ports.map((p, idx) => (
                      <tr key={`${p.protocol}-${p.port}-${p.address}-${idx}`} className={cn('bg-card/40', PORT_SERVICES[p.port] && 'bg-accent/[0.04]')}>
                        <td className="px-3 py-2 font-mono font-semibold text-ink">{p.port}</td>
                        <td className="px-3 py-2 uppercase text-ink-muted">{p.protocol}</td>
                        <td className="px-3 py-2 font-mono text-ink-muted">{p.address}</td>
                        <td className="px-3 py-2 text-ink-soft">
                          {p.process || '—'}
                          {p.pid ? <span className="text-ink-faint"> (pid {p.pid})</span> : null}
                        </td>
                        <td className="px-3 py-2 text-ink-soft">{t(PORT_SERVICES[p.port] ?? '—')}</td>
                        <td className="px-3 py-2">
                          <Badge tone={p.port === 2375 ? 'red' : 'green'}>{t('En écoute')}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
              {t('Pour des raisons de sécurité, NX-UTILITAIRE ne modifie ni ne ferme jamais le port SSH automatiquement. Les modifications de pare-feu restent manuelles.')}
            </p>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={t('Réinitialiser l’empreinte SSH ?')}
        message={
          <>
            {t('La connexion refusera de nouveau la clé actuelle de')} <strong className="text-ink">{vps.name}</strong>{' '}
            {t('et mémorisera la prochaine clé présentée. Ne faites cela que si vous avez vérifié que le serveur a été réinstallé ou que sa clé a changé légitimement.')}
          </>
        }
        confirmLabel={t('Réinitialiser l’empreinte')}
        danger
        onConfirm={() => {
          setConfirmReset(false)
          onResetHostKey()
        }}
      />
    </Modal>
  )
}

export function VpsPage({ params, navigate }: PageProps): JSX.Element {
  const { t } = useI18n()
  const toast = useToast()
  const [list, setList] = useState<Vps[]>([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Vps | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Vps | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [busy, setBusy] = useState<Record<string, string>>({})
  const openedAddRef = useRef(false)

  const reload = useCallback(async () => {
    try {
      const data = await window.nx.vps.list()
      setList(data)
    } catch (err) {
      toast.error(t('Chargement des VPS impossible'), errText(err))
    } finally {
      setLoading(false)
    }
  }, [toast, t])

  useEffect(() => {
    void reload()
    let debounce = 0
    const off = window.nx.events.on((ev) => {
      if (ev.type === 'vps') {
        const updated = ev.vps
        setList((prev) => (prev.some((v) => v.id === updated.id) ? prev.map((v) => (v.id === updated.id ? updated : v)) : prev))
      } else if (ev.type === 'activity') {
        window.clearTimeout(debounce)
        debounce = window.setTimeout(() => void reload(), 800)
      }
    })
    return () => {
      window.clearTimeout(debounce)
      off()
    }
  }, [reload])

  useEffect(() => {
    if (params.add === '1' && !openedAddRef.current) {
      openedAddRef.current = true
      setEditing(null)
      setFormOpen(true)
      navigate('vps', {})
    }
  }, [params.add, navigate])

  const setBusyFor = (id: string, action: string): void => setBusy((b) => ({ ...b, [id]: action }))
  const clearBusyFor = (id: string): void =>
    setBusy((b) => {
      const next = { ...b }
      delete next[id]
      return next
    })

  const refreshVps = async (vps: Vps, silent = false): Promise<void> => {
    setBusyFor(vps.id, 'refresh')
    try {
      const updated = await window.nx.vps.refresh(vps.id)
      setList((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      if (!silent)
        toast.success(
          t('Informations actualisées'),
          t('{name} : {system}.', { name: updated.name, system: updated.info?.prettyName ?? t('connexion établie') })
        )
    } catch (err) {
      toast.error(t('Connexion impossible — {name}', { name: vps.name }), errText(err))
      void reload()
    } finally {
      clearBusyFor(vps.id)
    }
  }

  const connect = async (vps: Vps): Promise<void> => {
    setBusyFor(vps.id, 'connect')
    try {
      const updated = await window.nx.vps.connect(vps.id)
      setList((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.success(t('VPS reconnecté'), t('{name} est en ligne.', { name: updated.name }))
    } catch (err) {
      toast.error(t('Connexion impossible — {name}', { name: vps.name }), errText(err))
      void reload()
    } finally {
      clearBusyFor(vps.id)
    }
  }

  const disconnect = async (vps: Vps): Promise<void> => {
    setBusyFor(vps.id, 'disconnect')
    try {
      const updated = await window.nx.vps.disconnect(vps.id)
      setList((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.info(t('VPS déconnecté'), t('Session SSH fermée pour « {name} ».', { name: updated.name }))
    } catch (err) {
      toast.error(t('Déconnexion impossible'), errText(err))
    } finally {
      clearBusyFor(vps.id)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await window.nx.vps.remove(deleting.id)
      toast.success(t('VPS supprimé'), t('« {name} » et ses secrets ont été supprimés.', { name: deleting.name }))
      setDeleting(null)
      if (detailId === deleting.id) setDetailId(null)
      void reload()
    } catch (err) {
      toast.error(t('Suppression impossible'), errText(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const resetHostKey = async (vps: Vps): Promise<void> => {
    try {
      const updated = await window.nx.vps.resetHostKey(vps.id)
      setList((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.success(t('Empreinte réinitialisée'), t('La prochaine connexion à « {name} » mémorisera la nouvelle empreinte SSH.', { name: vps.name }))
    } catch (err) {
      toast.error(t('Réinitialisation impossible'), errText(err))
    }
  }

  const selected = useMemo(() => list.find((v) => v.id === detailId) ?? null, [list, detailId])
  const onlineCount = list.filter((v) => v.status === 'online').length

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title={t('Gestion des VPS')}
        description={t('Enregistrez vos serveurs, testez la connexion SSH et consultez leurs informations réelles : distribution, matériel, Docker, IP publique et ports.')}
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => void reload()}>
              {t('Rafraîchir')}
            </Button>
            <Button
              icon={<Plus size={16} />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              {t('Ajouter un VPS')}
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Server size={22} />}
          title={t('Aucun VPS enregistré')}
          description={t('Ajoutez votre premier serveur avec ses accès SSH. La clé d’hôte sera vérifiée et mémorisée à la première connexion. Les secrets sont chiffrés par Windows DPAPI.')}
          action={
            <Button
              icon={<Plus size={16} />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              {t('Ajouter un VPS')}
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Badge tone="violet">{t('{count} VPS', { count: list.length })}</Badge>
            <Badge tone="green" dot>{t('{count} en ligne', { count: onlineCount })}</Badge>
            <span>{t('Nombre illimité de serveurs · sessions SSH persistantes')}</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {list.map((v) => {
              const meta = STATUS_META[v.status]
              const info = v.info
              const action = busy[v.id]
              const isBusy = Boolean(action)
              const ramLabel = info?.ramTotalMb ? t('{value} Go', { value: (info.ramTotalMb / 1024).toFixed(1) }) : '—'
              return (
                <Card key={v.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', v.status === 'online' ? 'bg-emerald-400' : v.status === 'installing' ? 'bg-accent-soft animate-pulseSoft' : v.status === 'unreachable' ? 'bg-rose-400' : v.status === 'offline' ? 'bg-amber-400' : 'bg-ink-muted')} />
                        <h3 className="truncate text-base font-semibold text-ink">{v.name}</h3>
                      </div>
                      <p className="mt-1 font-mono text-xs text-ink-muted">
                        {v.username}@{v.host}:{v.port}
                      </p>
                    </div>
                    <Badge tone={meta.tone} dot>{t(meta.label)}</Badge>
                  </div>

                  {v.description ? <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-ink-muted">{v.description}</p> : null}

                  {info ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Badge tone="gray">{info.prettyName}{info.osVersion ? ` ${info.osVersion}` : ''}</Badge>
                      <Badge tone="gray">{info.arch}</Badge>
                      <Badge tone="gray">{info.cpuCores} vCPU · {ramLabel} RAM</Badge>
                      <Badge tone={info.docker ? 'green' : 'gray'}>{t('Docker {state}', { state: info.docker ? t('prêt') : t('absent') })}</Badge>
                      {info.publicIp ? <Badge tone="sky">IP {info.publicIp}</Badge> : null}
                      {v.domain ? <Badge tone="violet">{v.domain}</Badge> : null}
                    </div>
                  ) : v.domain ? (
                    <div className="mt-3 flex flex-wrap gap-1.5"><Badge tone="violet">{v.domain}</Badge></div>
                  ) : null}

                  {v.status === 'unreachable' && v.lastError ? (
                    <div className="mt-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-rose-200">
                      {t(v.lastError)}
                    </div>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                    {v.status === 'online' || v.status === 'installing' ? (
                      <>
                        <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={action === 'refresh' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                          {t('Actualiser')}
                        </Button>
                        <Button size="sm" variant="ghost" icon={<PowerOff size={13} />} disabled={isBusy || v.status === 'installing'} onClick={() => void disconnect(v)}>
                          {t('Déconnecter')}
                        </Button>
                      </>
                    ) : v.status === 'offline' || v.status === 'unknown' ? (
                      <>
                        <Button size="sm" variant="secondary" icon={<Power size={13} />} loading={action === 'connect'} disabled={isBusy} onClick={() => void connect(v)}>
                          {t('Reconnecter')}
                        </Button>
                        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                          {t('Tester')}
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={action === 'refresh' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                        {t('Réessayer')}
                      </Button>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <button onClick={() => setDetailId(v.id)} className="rounded-lg p-2 text-ink-muted transition hover:bg-overlay/5 hover:text-ink" title={t('Détails, sécurité et ports')}>
                        <Eye size={16} />
                      </button>
                      <button
                        onClick={() => {
                          setEditing(v)
                          setFormOpen(true)
                        }}
                        className="rounded-lg p-2 text-ink-muted transition hover:bg-overlay/5 hover:text-ink"
                        title={t('Modifier')}
                      >
                        <Pencil size={15} />
                      </button>
                      <button onClick={() => setDeleting(v)} className="rounded-lg p-2 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-300" title={t('Supprimer')}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        </>
      )}

      <VpsFormModal
        open={formOpen}
        initial={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(vps) => {
          setList((prev) => (prev.some((x) => x.id === vps.id) ? prev.map((x) => (x.id === vps.id ? vps : x)) : [vps, ...prev]))
        }}
      />

      <VpsDetailModal
        vps={selected}
        open={Boolean(selected)}
        onClose={() => setDetailId(null)}
        refreshing={Boolean(selected && busy[selected.id] === 'refresh')}
        onRefresh={() => {
          if (selected) void refreshVps(selected, true)
        }}
        onResetHostKey={() => {
          if (selected) void resetHostKey(selected)
        }}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t('Supprimer ce VPS ?')}
        message={
          <>
            {t('Le VPS')} <strong className="text-ink">{deleting?.name}</strong> ({deleting?.host})
            {t(', ses accès chiffrés et ses domaines associés seront supprimés de NX-UTILITAIRE. L’historique des installations est conservé. Aucune donnée n’est supprimée sur le serveur distant.')}
          </>
        }
        confirmLabel={t('Supprimer le VPS')}
        danger
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}

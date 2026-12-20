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
    if (nameErr) e.name = nameErr
    const hostErr = validateHost(form.host)
    if (hostErr) e.host = hostErr
    const portErr = validatePort(form.port)
    if (portErr) e.port = portErr
    if (!RE_UNIX_USER.test(form.username.trim())) e.username = 'Utilisateur Linux invalide (ex. root, ubuntu, admin).'
    if (form.authType === 'password') {
      if (!initial && !form.password) e.password = 'Mot de passe SSH requis.'
      if (form.password && /[\u0000-\u001f]/.test(form.password)) e.password = 'Mot de passe invalide.'
    }
    if (form.authType === 'key') {
      if (!initial && !form.privateKey.trim()) e.privateKey = 'Clé privée SSH requise.'
      if (form.privateKey.trim() && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(form.privateKey)) e.privateKey = 'Format de clé invalide (OpenSSH ou PEM).'
    }
    if (form.domain.trim()) {
      const d = validateDomain(form.domain)
      if (d) e.domain = d
    }
    if (form.description.length > 300) e.description = '300 caractères maximum.'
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
        toast.success('VPS modifié', `Les informations de « ${saved.name} » sont à jour.`)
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
        toast.success('VPS ajouté', `« ${saved.name} » est enregistré. Vous pouvez tester la connexion SSH.`)
      }
      onSaved(saved)
      onClose()
    } catch (err) {
      toast.error('Enregistrement impossible', errText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? `Modifier « ${initial.name} »` : 'Ajouter un VPS'}
      subtitle="Les secrets sont chiffrés par Windows DPAPI et ne quittent jamais votre poste, sauf vers le VPS cible via SSH."
      size="lg"
      icon={
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent-soft">
          <Server size={18} />
        </div>
      }
      footer={
        <>
          <Button variant="secondary" icon={<Network size={15} />} loading={testing} onClick={() => void handleTest()} disabled={saving}>
            Tester la connexion
          </Button>
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button loading={saving} onClick={() => void handleSave()}>
            {initial ? 'Enregistrer les modifications' : 'Ajouter le VPS'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nom personnalisé" required error={errors.name}>
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="VPS Paris 1" autoFocus />
        </Field>
        <Field label="Domaine principal (facultatif)" error={errors.domain}>
          <Input value={form.domain} onChange={(e) => set('domain', e.target.value)} placeholder="mondomaine.fr" />
        </Field>
        <Field label="Adresse IP ou hôte" required error={errors.host}>
          <Input value={form.host} onChange={(e) => set('host', e.target.value)} placeholder="203.0.113.10" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Port SSH" required error={errors.port}>
            <Input value={form.port} onChange={(e) => set('port', e.target.value)} inputMode="numeric" placeholder="22" />
          </Field>
          <Field label="Utilisateur SSH" required error={errors.username}>
            <Input value={form.username} onChange={(e) => set('username', e.target.value)} placeholder="root" autoComplete="off" />
          </Field>
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-panel/50 p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">Authentification SSH</p>
            <p className="mt-0.5 text-xs text-ink-muted">Mot de passe ou clé privée (OpenSSH / PEM).</p>
          </div>
          <button type="button" onClick={() => setShowSecrets((s) => !s)} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-medium text-ink-muted transition hover:text-ink">
            {showSecrets ? <EyeOff size={13} /> : <Eye size={13} />}
            {showSecrets ? 'Masquer' : 'Afficher'}
          </button>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          {(
            [
              { value: 'password', label: 'Mot de passe', icon: <KeyRound size={14} /> },
              { value: 'key', label: 'Clé privée SSH', icon: <Fingerprint size={14} /> }
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => set('authType', opt.value)}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition',
                form.authType === opt.value ? 'border-accent/50 bg-accent/15 text-white' : 'border-line bg-card/50 text-ink-muted hover:text-ink'
              )}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>

        {form.authType === 'password' ? (
          <Field
            label="Mot de passe SSH"
            required={!initial}
            error={errors.password}
            help={initial && initial.hasPassword ? 'Un mot de passe est déjà enregistré. Laissez vide pour le conserver.' : undefined}
          >
            <Input type={showSecrets ? 'text' : 'password'} value={form.password} onChange={(e) => set('password', e.target.value)} placeholder={initial?.hasPassword ? '•••••••• (inchangé)' : 'Mot de passe SSH'} autoComplete="new-password" />
          </Field>
        ) : (
          <div className="space-y-3">
            <Field
              label="Clé privée SSH"
              required={!initial}
              error={errors.privateKey}
              help={initial && initial.hasPrivateKey ? 'Une clé est déjà enregistrée. Laissez vide pour la conserver.' : 'Collez la clé privée complète (-----BEGIN ... PRIVATE KEY-----).'}
            >
              <Textarea
                value={form.privateKey}
                onChange={(e) => set('privateKey', e.target.value)}
                placeholder={initial?.hasPrivateKey ? '•••••••• (clé enregistrée, inchangée)' : '-----BEGIN OPENSSH PRIVATE KEY-----\n…\n-----END OPENSSH PRIVATE KEY-----'}
                className="font-mono text-xs"
                rows={4}
                spellCheck={false}
              />
            </Field>
            <Field label="Phrase secrète de la clé (facultatif)" error={errors.passphrase} help={initial?.hasPassphrase ? 'Une phrase secrète est déjà enregistrée. Laissez vide pour la conserver.' : undefined}>
              <Input type={showSecrets ? 'text' : 'password'} value={form.passphrase} onChange={(e) => set('passphrase', e.target.value)} placeholder={initial?.hasPassphrase ? '•••••••• (inchangée)' : 'Si la clé est chiffrée'} autoComplete="new-password" />
            </Field>
          </div>
        )}

        <div className="mt-3">
          <Field label="Mot de passe sudo (facultatif)" help={initial?.hasSudoPassword ? 'Un mot de passe sudo est déjà enregistré. Laissez vide pour le conserver.' : 'Requis si l’utilisateur SSH n’est pas root et que sudo demande un mot de passe.'}>
            <Input type={showSecrets ? 'text' : 'password'} value={form.sudoPassword} onChange={(e) => set('sudoPassword', e.target.value)} placeholder={initial?.hasSudoPassword ? '•••••••• (inchangé)' : 'Mot de passe sudo'} autoComplete="new-password" />
          </Field>
        </div>
      </div>

      <div className="mt-4">
        <Field label="Description (facultatif)" error={errors.description}>
          <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Rôle du serveur, localisation, remarques…" rows={2} />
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
              <p className="font-medium leading-snug">{testResult.message}</p>
              {testResult.info ? (
                <p className="mt-1 text-xs opacity-80">
                  {testResult.info.prettyName} · {testResult.info.arch} · {testResult.info.cpuCores} vCPU · {testResult.info.ramTotalMb} Mo RAM · IP publique {testResult.info.publicIp || 'inconnue'}
                </p>
              ) : null}
              {!testResult.ok && !testResult.fingerprintChanged ? (
                <p className="mt-1 text-xs opacity-80">Vérifiez l’adresse, le port, l’utilisateur et le secret. Le serveur doit accepter les connexions SSH.</p>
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={vps.name}
      subtitle={`${vps.host}:${vps.port} · ${vps.username} · ${vps.authType === 'key' ? 'Clé privée' : 'Mot de passe'}`}
      size="xl"
      icon={
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent-soft">
          <Server size={18} />
        </div>
      }
      footer={
        <>
          <Button variant="danger" icon={<ShieldAlert size={15} />} onClick={() => setConfirmReset(true)}>
            Réinitialiser l’empreinte SSH
          </Button>
          <div className="flex-1" />
          <Button variant="secondary" icon={<RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />} loading={refreshing} onClick={onRefresh}>
            Actualiser les informations
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Fermer
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_META[vps.status].tone} dot>
          {STATUS_META[vps.status].label}
        </Badge>
        {vps.domain ? <Badge tone="sky">{vps.domain}</Badge> : null}
        <span className="text-xs text-ink-faint">Ajouté le {formatDate(vps.createdAt)}</span>
      </div>

      {vps.lastError ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-medium">Dernière erreur de connexion</p>
            <p className="mt-0.5 break-words text-xs leading-relaxed opacity-90">{vps.lastError}</p>
          </div>
        </div>
      ) : null}
      {vps.description ? <p className="mb-4 text-sm leading-relaxed text-ink-soft">{vps.description}</p> : null}

      {!info ? (
        <EmptyState icon={<Server size={20} />} title="Informations non collectées" description="Cliquez sur « Actualiser les informations » pour interroger le VPS : distribution, matériel, Docker, ports et IP publique." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Système', value: info.prettyName || info.osName, sub: `Noyau ${info.kernel}` },
              { label: 'Architecture', value: info.arch || '—', sub: `Version ${info.osVersion || '—'}` },
              { label: 'Processeur', value: `${info.cpuCores} vCPU`, sub: info.cpuModel || '—' },
              { label: 'Adresse IP publique', value: info.publicIp || 'Inconnue', sub: vps.host }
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
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><MemoryStick size={12} /> Mémoire</p>
              <p className="mt-1 text-sm font-semibold text-ink">{info.ramTotalMb ? `${(info.ramTotalMb / 1024).toFixed(1)} Go` : '—'}</p>
            </div>
            <div className="rounded-xl border border-line bg-panel/50 p-3.5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><Cpu size={12} /> Disque /</p>
              <p className="mt-1 text-sm font-semibold text-ink">{info.diskTotalGb} Go <span className="font-normal text-ink-muted">· {info.diskFreeGb} Go libres</span></p>
            </div>
            <div className="rounded-xl border border-line bg-panel/50 p-3.5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted"><ShieldCheck size={12} /> Sécurité</p>
              <p className="mt-1 text-sm font-semibold text-ink">
                sudo : {info.sudo === 'root' ? 'root' : info.sudo === 'passwordless' ? 'sans mot de passe' : info.sudo === 'password' ? 'mot de passe fourni' : 'indisponible'}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">Docker : {info.docker ? `installé (${info.dockerVersion || 'version inconnue'})` : 'non installé'}</p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-line bg-panel/50 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Fingerprint size={15} className="text-accent-soft" /> Empreinte de clé d’hôte SSH
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-ink-soft">{vps.hostFingerprint || 'Aucune empreinte enregistrée (elle sera mémorisée à la première connexion réussie).'}</p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">Toute modification inattendue de cette empreinte bloque la connexion et déclenche une alerte. Ne la réinitialisez que si vous avez vérifié l’identité du serveur.</p>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">Ports en écoute</h3>
              <span className="text-[11px] text-ink-muted">{ports.length} port(s) détecté(s)</span>
            </div>
            {conflicts.length > 0 ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                Conflit potentiel détecté sur : {Array.from(new Set(conflicts.map((c) => `${c.port}/${c.protocol}`))).join(', ')}. Vérifiez les processus concernés.
              </div>
            ) : null}
            {insecureDocker ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                <ShieldAlert size={15} className="mt-0.5 shrink-0" />
                Le port 2375 (Docker sans TLS) est exposé. Désactivez cette écoute ou configurez TLS : Docker ne doit jamais être exposé sans protection.
              </div>
            ) : null}
            {ports.length === 0 ? (
              <p className="rounded-xl border border-dashed border-linehi px-4 py-6 text-center text-xs text-ink-muted">Aucun port détecté (la commande ss doit être disponible sur le VPS).</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="bg-panel/70 text-[10px] uppercase tracking-wider text-ink-muted">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Port</th>
                      <th className="px-3 py-2.5 font-semibold">Proto</th>
                      <th className="px-3 py-2.5 font-semibold">Adresse</th>
                      <th className="px-3 py-2.5 font-semibold">Processus</th>
                      <th className="px-3 py-2.5 font-semibold">Service associé</th>
                      <th className="px-3 py-2.5 font-semibold">État</th>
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
                        <td className="px-3 py-2 text-ink-soft">{PORT_SERVICES[p.port] ?? '—'}</td>
                        <td className="px-3 py-2">
                          <Badge tone={p.port === 2375 ? 'red' : 'green'}>En écoute</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2.5 text-[11px] leading-relaxed text-ink-muted">Pour des raisons de sécurité, NX-UTILITAIRE ne modifie ni ne ferme jamais le port SSH automatiquement. Les modifications de pare-feu restent manuelles.</p>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Réinitialiser l’empreinte SSH ?"
        message={
          <>
            La connexion refusera de nouveau la clé actuelle de <strong className="text-ink">{vps.name}</strong> et mémorisera la prochaine clé présentée. Ne faites cela que si vous avez vérifié que le serveur a été réinstallé ou que sa clé a changé légitimement.
          </>
        }
        confirmLabel="Réinitialiser l’empreinte"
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
      toast.error('Chargement des VPS impossible', errText(err))
    } finally {
      setLoading(false)
    }
  }, [toast])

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
      if (!silent) toast.success('Informations actualisées', `${updated.name} : ${updated.info?.prettyName ?? 'connexion établie'}.`)
    } catch (err) {
      toast.error(`Connexion impossible — ${vps.name}`, errText(err))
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
      toast.success('VPS reconnecté', `${updated.name} est en ligne.`)
    } catch (err) {
      toast.error(`Connexion impossible — ${vps.name}`, errText(err))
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
      toast.info('VPS déconnecté', `Session SSH fermée pour « ${updated.name} ».`)
    } catch (err) {
      toast.error('Déconnexion impossible', errText(err))
    } finally {
      clearBusyFor(vps.id)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await window.nx.vps.remove(deleting.id)
      toast.success('VPS supprimé', `« ${deleting.name} » et ses secrets ont été supprimés.`)
      setDeleting(null)
      if (detailId === deleting.id) setDetailId(null)
      void reload()
    } catch (err) {
      toast.error('Suppression impossible', errText(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const resetHostKey = async (vps: Vps): Promise<void> => {
    try {
      const updated = await window.nx.vps.resetHostKey(vps.id)
      setList((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.success('Empreinte réinitialisée', `La prochaine connexion à « ${vps.name} » mémorisera la nouvelle empreinte SSH.`)
    } catch (err) {
      toast.error('Réinitialisation impossible', errText(err))
    }
  }

  const selected = useMemo(() => list.find((v) => v.id === detailId) ?? null, [list, detailId])
  const onlineCount = list.filter((v) => v.status === 'online').length

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Gestion des VPS"
        description="Enregistrez vos serveurs, testez la connexion SSH et consultez leurs informations réelles : distribution, matériel, Docker, IP publique et ports."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => void reload()}>
              Rafraîchir
            </Button>
            <Button
              icon={<Plus size={16} />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              Ajouter un VPS
            </Button>
          </>
        }
      />

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Server size={22} />}
          title="Aucun VPS enregistré"
          description="Ajoutez votre premier serveur avec ses accès SSH. La clé d’hôte sera vérifiée et mémorisée à la première connexion. Les secrets sont chiffrés par Windows DPAPI."
          action={
            <Button
              icon={<Plus size={16} />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              Ajouter un VPS
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Badge tone="violet">{list.length} VPS</Badge>
            <Badge tone="green" dot>{onlineCount} en ligne</Badge>
            <span>Nombre illimité de serveurs · sessions SSH persistantes</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {list.map((v) => {
              const meta = STATUS_META[v.status]
              const info = v.info
              const action = busy[v.id]
              const isBusy = Boolean(action)
              return (
                <Card key={v.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', v.status === 'online' ? 'bg-emerald-400' : v.status === 'installing' ? 'bg-accent-soft animate-pulseSoft' : v.status === 'unreachable' ? 'bg-rose-400' : v.status === 'offline' ? 'bg-amber-400' : 'bg-slate-500')} />
                        <h3 className="truncate text-base font-semibold text-ink">{v.name}</h3>
                      </div>
                      <p className="mt-1 font-mono text-xs text-ink-muted">
                        {v.username}@{v.host}:{v.port}
                      </p>
                    </div>
                    <Badge tone={meta.tone} dot>{meta.label}</Badge>
                  </div>

                  {v.description ? <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-ink-muted">{v.description}</p> : null}

                  {info ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Badge tone="gray">{info.prettyName}{info.osVersion ? ` ${info.osVersion}` : ''}</Badge>
                      <Badge tone="gray">{info.arch}</Badge>
                      <Badge tone="gray">{info.cpuCores} vCPU · {info.ramTotalMb ? `${(info.ramTotalMb / 1024).toFixed(1)} Go` : '—'} RAM</Badge>
                      <Badge tone={info.docker ? 'green' : 'gray'}>Docker {info.docker ? 'prêt' : 'absent'}</Badge>
                      {info.publicIp ? <Badge tone="sky">IP {info.publicIp}</Badge> : null}
                      {v.domain ? <Badge tone="violet">{v.domain}</Badge> : null}
                    </div>
                  ) : v.domain ? (
                    <div className="mt-3 flex flex-wrap gap-1.5"><Badge tone="violet">{v.domain}</Badge></div>
                  ) : null}

                  {v.status === 'unreachable' && v.lastError ? (
                    <div className="mt-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-rose-200">
                      {v.lastError}
                    </div>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                    {v.status === 'online' || v.status === 'installing' ? (
                      <>
                        <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={action === 'refresh' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                          Actualiser
                        </Button>
                        <Button size="sm" variant="ghost" icon={<PowerOff size={13} />} disabled={isBusy || v.status === 'installing'} onClick={() => void disconnect(v)}>
                          Déconnecter
                        </Button>
                      </>
                    ) : v.status === 'offline' || v.status === 'unknown' ? (
                      <>
                        <Button size="sm" variant="secondary" icon={<Power size={13} />} loading={action === 'connect'} disabled={isBusy} onClick={() => void connect(v)}>
                          Reconnecter
                        </Button>
                        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                          Tester
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="secondary" icon={<RefreshCw size={13} className={action === 'refresh' ? 'animate-spin' : ''} />} disabled={isBusy} onClick={() => void refreshVps(v)}>
                        Réessayer
                      </Button>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <button onClick={() => setDetailId(v.id)} className="rounded-lg p-2 text-ink-muted transition hover:bg-white/5 hover:text-ink" title="Détails, sécurité et ports">
                        <Eye size={16} />
                      </button>
                      <button
                        onClick={() => {
                          setEditing(v)
                          setFormOpen(true)
                        }}
                        className="rounded-lg p-2 text-ink-muted transition hover:bg-white/5 hover:text-ink"
                        title="Modifier"
                      >
                        <Pencil size={15} />
                      </button>
                      <button onClick={() => setDeleting(v)} className="rounded-lg p-2 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-300" title="Supprimer">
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
        title="Supprimer ce VPS ?"
        message={
          <>
            Le VPS <strong className="text-ink">{deleting?.name}</strong> ({deleting?.host}), ses accès chiffrés et ses domaines associés seront supprimés de NX-UTILITAIRE. L’historique des installations est conservé. Aucune donnée n’est supprimée sur le serveur distant.
          </>
        }
        confirmLabel="Supprimer le VPS"
        danger
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}

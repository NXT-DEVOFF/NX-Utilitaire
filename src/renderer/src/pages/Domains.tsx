import React, { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Cloud, Globe, Lock, Plus, RefreshCw, Server, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Toggle } from '../components/ui'
import { useToast } from '../lib/toast'
import { cn, errText, formatDate } from '../lib/utils'
import type { PageProps } from '../lib/nav'
import type { CertInfo, CloudflareStatus, DnsCheck, Domain, PortCheck, Vps } from '@shared/types'
import { validateDomain } from '@shared/validators'

interface Checks {
  loading?: 'dns' | 'ports' | 'cert'
  dns?: DnsCheck
  ports?: PortCheck[]
  cert?: CertInfo
  error?: string
}

export function DomainsPage(): JSX.Element {
  const toast = useToast()
  const [domains, setDomains] = useState<Domain[]>([])
  const [vpsList, setVpsList] = useState<Vps[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<'main' | 'sub'>('sub')
  const [vpsId, setVpsId] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [checks, setChecks] = useState<Record<string, Checks>>({})
  const [deleting, setDeleting] = useState<Domain | null>(null)
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null)
  const [actionBusy, setActionBusy] = useState<Record<string, string>>({})
  const [actionResults, setActionResults] = useState<Record<string, string>>({})
  const [proxyDomain, setProxyDomain] = useState<Domain | null>(null)
  const [proxyPort, setProxyPort] = useState('3000')
  const [proxySsl, setProxySsl] = useState(true)
  const [proxyEmail, setProxyEmail] = useState('')
  const [proxyError, setProxyError] = useState('')
  const [renewing, setRenewing] = useState<Domain | null>(null)

  const load = useCallback(async () => {
    try {
      const [d, v, cf] = await Promise.all([window.nx.domains.list(), window.nx.vps.list(), window.nx.cloudflare.status().catch(() => null)])
      setDomains(d)
      setVpsList(v)
      setCfStatus(cf)
      setVpsId((prev) => prev || v[0]?.id || '')
    } catch (err) {
      toast.error('Chargement des domaines impossible', errText(err))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setCheck = (id: string, patch: Partial<Checks>): void => {
    setChecks((c) => ({ ...c, [id]: { ...c[id], ...patch } }))
  }

  const addDomain = async (): Promise<void> => {
    const clean = name.trim().toLowerCase()
    const err = validateDomain(clean)
    if (err) {
      setFormError(err)
      return
    }
    if (!vpsId) {
      setFormError('Choisissez le VPS associé.')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const created = await window.nx.domains.create({ name: clean, vpsId, type })
      setDomains((prev) => [created, ...prev])
      setName('')
      setAddOpen(false)
      toast.success('Domaine ajouté', `${created.name} est associé à « ${created.vpsName} ».`)
    } catch (e) {
      setFormError(errText(e))
    } finally {
      setSaving(false)
    }
  }

  const runCheck = async (domain: Domain, kind: 'dns' | 'ports' | 'cert'): Promise<void> => {
    setCheck(domain.id, { loading: kind, error: undefined })
    try {
      if (kind === 'dns') {
        const res = await window.nx.domains.checkDns(domain.name, domain.vpsId)
        setCheck(domain.id, { dns: res, loading: undefined })
      } else if (kind === 'ports') {
        const res = await window.nx.domains.checkPorts(domain.name)
        setCheck(domain.id, { ports: res, loading: undefined })
      } else {
        const res = await window.nx.domains.checkCert(domain.name)
        setCheck(domain.id, { cert: res, loading: undefined })
      }
    } catch (e) {
      setCheck(domain.id, { loading: undefined, error: errText(e) })
      toast.error('Vérification impossible', errText(e))
    }
  }

  const removeDomain = async (): Promise<void> => {
    if (!deleting) return
    const id = deleting.id
    setDeleting(null)
    try {
      await window.nx.domains.remove(id)
      setDomains((prev) => prev.filter((d) => d.id !== id))
      toast.success('Domaine supprimé', 'Seule l’entrée locale est supprimée ; les enregistrements DNS chez votre registrar ne changent pas.')
    } catch (e) {
      toast.error('Suppression impossible', errText(e))
    }
  }

  const markBusy = (id: string, kind: string): void => setActionBusy((b) => ({ ...b, [id]: kind }))
  const clearBusy = (id: string): void =>
    setActionBusy((b) => {
      const next = { ...b }
      delete next[id]
      return next
    })
  const setActionMessage = (id: string, message: string): void => setActionResults((r) => ({ ...r, [id]: message }))

  const applyCloudflareDns = async (domain: Domain): Promise<void> => {
    if (!cfStatus?.configured) {
      toast.error('Cloudflare non configuré', 'Ajoutez un jeton API Cloudflare à portées limitées dans Paramètres.')
      return
    }
    markBusy(domain.id, 'dns')
    try {
      const res = await window.nx.cloudflare.applyDns(domain.id)
      setActionMessage(domain.id, res.message)
      toast.success('DNS Cloudflare configuré', res.message)
    } catch (e) {
      toast.error('DNS Cloudflare impossible', errText(e))
    } finally {
      clearBusy(domain.id)
    }
  }

  const openProxy = (domain: Domain): void => {
    setProxyDomain(domain)
    setProxyPort('3000')
    setProxySsl(true)
    setProxyEmail('')
    setProxyError('')
  }

  const closeProxy = (): void => {
    if (proxyDomain && actionBusy[proxyDomain.id] === 'proxy') return
    setProxyDomain(null)
    setProxyError('')
  }

  const configureProxy = async (): Promise<void> => {
    if (!proxyDomain) return
    const port = Number(proxyPort)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setProxyError('Port invalide (1 à 65535).')
      return
    }
    if (port === 80 || port === 443) {
      setProxyError('Choisissez le port local du service (par exemple 3000) : les ports 80 et 443 sont réservés à Nginx.')
      return
    }
    if (proxySsl && !proxyEmail.trim()) {
      setProxyError('Adresse e-mail requise pour Let’s Encrypt.')
      return
    }
    setProxyError('')
    const domain = proxyDomain
    markBusy(domain.id, 'proxy')
    try {
      const res = await window.nx.domains.configureProxy({ domainId: domain.id, port, ssl: proxySsl, email: proxyEmail.trim() })
      const suffix = res.certificateExpiresAt ? ` Certificat valide jusqu’au ${formatDate(res.certificateExpiresAt)}.` : ''
      setActionMessage(domain.id, res.message + suffix)
      toast.success(proxySsl ? 'Nginx et SSL configurés' : 'Nginx configuré', res.message)
      setProxyDomain(null)
    } catch (e) {
      setProxyError(errText(e))
    } finally {
      clearBusy(domain.id)
    }
  }

  const renewCertificate = async (): Promise<void> => {
    if (!renewing) return
    const domain = renewing
    markBusy(domain.id, 'renew')
    try {
      const res = await window.nx.domains.renewCert(domain.id)
      setActionMessage(domain.id, res.message)
      toast.success('Certificat renouvelé', res.message)
      setRenewing(null)
    } catch (e) {
      toast.error('Renouvellement impossible', errText(e))
      setRenewing(null)
    } finally {
      clearBusy(domain.id)
    }
  }

  const proxyBusy = proxyDomain ? actionBusy[proxyDomain.id] === 'proxy' : false
  const renewBusy = renewing ? actionBusy[renewing.id] === 'renew' : false

  return (
    <div className="animate-fadeIn">
      <PageHeader
        title="Domaines & DNS"
        description="Associez vos domaines et sous-domaines à vos VPS, puis vérifiez la résolution DNS, l’ouverture des ports 80/443 et les certificats TLS."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => void load()}>
              Rafraîchir
            </Button>
            <Button icon={<Plus size={16} />} onClick={() => setAddOpen(true)} disabled={vpsList.length === 0} title={vpsList.length === 0 ? 'Ajoutez d’abord un VPS' : undefined}>
              Ajouter un domaine
            </Button>
          </>
        }
      />

      {vpsList.length === 0 && !loading ? (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          Ajoutez d’abord un VPS pour associer un domaine. Les enregistrements A (et AAAA) doivent être créés chez votre registrar ou votre hébergeur DNS.
        </div>
      ) : null}

      {loading ? (
        <div className="flex h-48 items-center justify-center"><Spinner size={24} /></div>
      ) : domains.length === 0 ? (
        <EmptyState
          icon={<Globe size={22} />}
          title="Aucun domaine enregistré"
          description="Ajoutez un domaine, associez-le à un VPS, puis lancez les vérifications DNS, ports et certificat. NX-UTILITAIRE n’interroge que les résolveurs publics et le serveur cible."
          action={
            <Button icon={<Plus size={16} />} onClick={() => setAddOpen(true)} disabled={vpsList.length === 0}>
              Ajouter un domaine
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {domains.map((d) => {
            const c = checks[d.id] ?? {}
            const loadingKind = c.loading
            const busyKind = actionBusy[d.id] ?? ''
            return (
              <Card key={d.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent2/25 bg-accent2/10 text-accent2">
                      <Globe size={19} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-all font-mono text-[15px] font-semibold text-ink">{d.name}</h3>
                        <Badge tone={d.type === 'main' ? 'violet' : 'sky'}>{d.type === 'main' ? 'Domaine principal' : 'Sous-domaine'}</Badge>
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        <span className="inline-flex items-center gap-1"><Server size={12} /> {d.vpsName} {d.vpsHost ? `(${d.vpsHost})` : ''}</span>
                        <span>Ajouté le {formatDate(d.createdAt)}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="secondary" icon={<Globe size={13} />} loading={loadingKind === 'dns'} disabled={Boolean(loadingKind)} onClick={() => void runCheck(d, 'dns')}>
                      Vérifier DNS
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Server size={13} />} loading={loadingKind === 'ports'} disabled={Boolean(loadingKind)} onClick={() => void runCheck(d, 'ports')}>
                      Ports 80/443
                    </Button>
                    <Button size="sm" variant="secondary" icon={<Lock size={13} />} loading={loadingKind === 'cert'} disabled={Boolean(loadingKind)} onClick={() => void runCheck(d, 'cert')}>
                      Certificat
                    </Button>
                    <button onClick={() => setDeleting(d)} className="rounded-lg p-2 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-300" title="Supprimer">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">Avancé</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Cloud size={13} />}
                    loading={busyKind === 'dns'}
                    disabled={Boolean(loadingKind) || Boolean(busyKind) || !cfStatus?.configured}
                    title={!cfStatus?.configured ? 'Configurez un jeton API Cloudflare dans Paramètres.' : 'Créer ou mettre à jour l’enregistrement A dans Cloudflare.'}
                    onClick={() => void applyCloudflareDns(d)}
                  >
                    DNS Cloudflare
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Server size={13} />} loading={busyKind === 'proxy'} disabled={Boolean(loadingKind) || Boolean(busyKind)} onClick={() => openProxy(d)}>
                    Nginx + SSL
                  </Button>
                  <Button size="sm" variant="secondary" icon={<RefreshCw size={13} />} loading={busyKind === 'renew'} disabled={Boolean(loadingKind) || Boolean(busyKind)} onClick={() => setRenewing(d)}>
                    Renouveler le certificat
                  </Button>
                  {!cfStatus?.configured ? <span className="text-[11px] text-ink-muted">Cloudflare : ajoutez un jeton dans Paramètres.</span> : null}
                </div>
                {actionResults[d.id] ? (
                  <div className="mt-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3.5 py-2.5 text-xs text-emerald-100">{actionResults[d.id]}</div>
                ) : null}

                {c.error ? <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">{c.error}</div> : null}

                {(c.dns || c.ports || c.cert) && (
                  <div className="mt-4 grid gap-3 lg:grid-cols-3">
                    {c.dns ? (
                      <div className={cn('rounded-xl border px-3.5 py-3 text-xs leading-relaxed', c.dns.ok ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-100' : 'border-amber-500/30 bg-amber-500/[0.08] text-amber-100')}>
                        <p className="mb-1 flex items-center gap-1.5 font-semibold">{c.dns.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />} Résolution DNS</p>
                        <p className="opacity-90">{c.dns.message}</p>
                        <p className="mt-1.5 text-[11px] opacity-75">
                          A : {c.dns.resolvedIps.length ? c.dns.resolvedIps.join(', ') : 'aucun'} · Attendu : {c.dns.expectedIp || 'inconnu'}
                          {c.dns.cname.length ? ` · CNAME : ${c.dns.cname.join(', ')}` : ''}
                        </p>
                      </div>
                    ) : null}
                    {c.ports ? (
                      <div className="rounded-xl border border-line bg-panel/40 px-3.5 py-3 text-xs">
                        <p className="mb-2 flex items-center gap-1.5 font-semibold text-ink-soft"><Server size={14} className="text-ink-muted" /> Ports (test depuis ce poste)</p>
                        <div className="flex flex-wrap gap-2">
                          {c.ports.map((p) => (
                            <span key={p.port} className={cn('inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold', p.open ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-300')}>
                              {p.open ? <CheckCircle2 size={12} /> : <XCircle size={12} />} {p.port} {p.open ? 'ouvert' : 'fermé'}
                            </span>
                          ))}
                        </div>
                        <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                          {c.ports.every((p) => p.open) ? 'Les ports nécessaires sont joignables depuis votre poste.' : 'Un port fermé peut venir d’un service non installé, d’un pare-feu ou d’un filtrage réseau.'}
                        </p>
                      </div>
                    ) : null}
                    {c.cert ? (
                      <div className={cn('rounded-xl border px-3.5 py-3 text-xs leading-relaxed', c.cert.valid ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-100' : 'border-amber-500/30 bg-amber-500/[0.08] text-amber-100')}>
                        <p className="mb-1 flex items-center gap-1.5 font-semibold">{c.cert.valid ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />} Certificat TLS</p>
                        <p className="opacity-90">{c.cert.message}</p>
                        {c.cert.reachable && c.cert.validTo ? (
                          <p className="mt-1.5 break-words text-[11px] opacity-75">
                            {c.cert.subject || '—'} · Émis par {c.cert.issuer || '—'} · Valide jusqu’au {formatDate(c.cert.validTo)} ({c.cert.daysLeft} j)
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <Card className="mt-5 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-emerald-300">
            <Cloud size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-ink">Fonctions avancées</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">Disponibles depuis chaque domaine et depuis le jeton Cloudflare configuré dans Paramètres :</p>
            <ul className="mt-2.5 grid gap-1.5 text-xs text-ink-muted sm:grid-cols-2">
              <li>• Intégration Cloudflare API (jeton à portées limitées uniquement, jamais d’identifiants de compte) — <span className="font-semibold text-emerald-300">Disponible</span></li>
              <li>• Génération automatique des configurations Nginx et SSL — <span className="font-semibold text-emerald-300">Disponible</span></li>
              <li>• Renouvellement des certificats depuis l’application — <span className="font-semibold text-emerald-300">Disponible</span></li>
            </ul>
          </div>
        </div>
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Ajouter un domaine"
        subtitle="Associez un domaine ou sous-domaine à un VPS. Les enregistrements DNS restent à créer chez votre registrar."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)} disabled={saving}>
              Annuler
            </Button>
            <Button loading={saving} onClick={() => void addDomain()}>
              Ajouter le domaine
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nom de domaine ou sous-domaine" required error={formError && formError.toLowerCase().includes('domaine') && !formError.includes('VPS') ? formError : undefined}>
            <Input value={name} onChange={(e) => { setName(e.target.value); setFormError('') }} placeholder="panel.mondomaine.fr" autoFocus />
          </Field>
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value as 'main' | 'sub')}>
              <option value="sub">Sous-domaine</option>
              <option value="main">Domaine principal</option>
            </Select>
          </Field>
          <Field label="VPS associé" required error={formError && formError.includes('VPS') ? formError : undefined}>
            <Select value={vpsId} onChange={(e) => { setVpsId(e.target.value); setFormError('') }}>
              {vpsList.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.host}{v.info?.publicIp ? ` (IP publique ${v.info.publicIp})` : ''}
                </option>
              ))}
            </Select>
          </Field>
          {formError && !formError.toLowerCase().includes('domaine') && !formError.includes('VPS') ? <p className="text-xs text-rose-400">{formError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={Boolean(proxyDomain)}
        onClose={closeProxy}
        title="Configurer Nginx et SSL"
        subtitle={`Domaine ${proxyDomain?.name ?? ''} — proxy inverse vers un service local du VPS ${proxyDomain?.vpsName ?? ''}.`}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={closeProxy} disabled={proxyBusy}>
              Annuler
            </Button>
            <Button loading={proxyBusy} onClick={() => void configureProxy()}>
              Générer la configuration
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Port local du service" required help="Le service doit écouter sur 127.0.0.1 (par exemple 3000 pour Grafana, 8080 pour une application).">
            <Input type="number" min={1} max={65535} value={proxyPort} onChange={(e) => { setProxyPort(e.target.value); setProxyError('') }} />
          </Field>
          <div className="rounded-xl border border-line bg-panel/40 p-3.5">
            <Toggle
              checked={proxySsl}
              onChange={(v) => { setProxySsl(v); setProxyError('') }}
              label="Certificat SSL Let’s Encrypt"
              description="Installe Nginx si nécessaire, génère la configuration du proxy, obtient le certificat et active la redirection HTTPS. Le domaine doit déjà pointer vers le VPS et les ports 80/443 doivent être ouverts."
            />
          </div>
          {proxySsl ? (
            <Field label="E-mail Let’s Encrypt" required help="Utilisé pour les avis d’expiration du certificat.">
              <Input type="email" value={proxyEmail} onChange={(e) => { setProxyEmail(e.target.value); setProxyError('') }} placeholder="admin@exemple.fr" />
            </Field>
          ) : null}
          {proxyError ? <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">{proxyError}</div> : null}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(renewing)}
        onClose={() => { if (!renewBusy) setRenewing(null) }}
        title="Renouveler le certificat ?"
        message={
          <>
            Le certificat Let’s Encrypt de <strong className="text-ink">{renewing?.name}</strong> sera renouvelé immédiatement avec Certbot (renouvellement forcé), puis Nginx sera rechargé. Let’s Encrypt limite les certificats par semaine : n’utilisez cette action que si nécessaire.
          </>
        }
        confirmLabel="Renouveler"
        loading={renewBusy}
        onConfirm={() => void renewCertificate()}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Supprimer ce domaine ?"
        message={<>Le domaine <strong className="text-ink">{deleting?.name}</strong> sera retiré de NX-UTILITAIRE. Aucun enregistrement DNS n’est modifié chez votre registrar.</>}
        confirmLabel="Supprimer"
        danger
        onConfirm={() => void removeDomain()}
      />
    </div>
  )
}

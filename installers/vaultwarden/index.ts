import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import {
  accessHostPorts,
  certbotDeleteStep,
  check,
  collectHost,
  composeDeployScript,
  composeUninstallStep,
  dockerInstallStep,
  domainProxySteps,
  domainProxyUninstallSteps,
  evaluateHost,
  makePreflight
} from '../../src/main/deployment/installerKit'
import { accessUnits, accessUrl, domainAccessCheck, domainField, domainProbeCapture, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validatePort, validateUrl } from '../../src/shared/validators'

const DIR = '/opt/vaultwarden'

function summaryFor(ctx: InstallerContext): { url?: string; notes: string[] } {
  const port = Number(ctx.params.port || '8000')
  const access = resolveAccess(ctx.params, 'ip')
  const siteUrl = accessUrl(access, { host: ctx.vps.host, port })
  const publicUrl = access.mode === 'domain' ? siteUrl : (ctx.params.public_url ?? '').trim()
  const signups = ctx.params.signups_allowed !== 'false'
  return {
    ...(publicUrl ? { url: publicUrl } : {}),
    notes: [
      `Vaultwarden écoute uniquement sur 127.0.0.1:${port} (jamais exposé directement sur Internet).`,
      access.mode === 'domain'
        ? access.ssl
          ? `Accès par le domaine ${siteUrl} avec HTTPS Let’s Encrypt : Nginx relaie le domaine vers 127.0.0.1:${port}.`
          : `Accès par le domaine ${siteUrl} en HTTP : Nginx relaie le domaine vers 127.0.0.1:${port}. Le coffre web Bitwarden nécessite HTTPS sur un domaine : activez Let’s Encrypt ou utilisez votre propre certificat.`
        : publicUrl
          ? `URL publique configurée : ${publicUrl}. Faites pointer votre reverse proxy HTTPS (Caddy, Traefik, Nginx Proxy Manager) vers http://127.0.0.1:${port}.`
          : `Aucune URL publique renseignée : configurez un reverse proxy HTTPS vers http://127.0.0.1:${port} puis relancez l’installation avec l’URL publique, ou choisissez l’accès par sous-domaine avec Nginx.`,
      signups ? 'Inscriptions ouvertes (SIGNUPS_ALLOWED=true) : créez votre compte, puis désactivez cette option.' : 'Inscriptions désactivées (SIGNUPS_ALLOWED=false).',
      `Données persistantes : ${DIR}/vw-data.`
    ]
  }
}

const fields: ParamField[] = [
  {
    key: 'access_mode',
    label: 'Mode d’accès',
    type: 'select',
    default: 'ip',
    group: 'domain',
    options: [
      {
        label: 'Accès local (127.0.0.1)',
        value: 'ip',
        description: 'Vaultwarden n’écoute que sur 127.0.0.1. Utilisez votre propre reverse proxy HTTPS (Caddy, Traefik, Nginx Proxy Manager) et renseignez éventuellement l’URL publique.'
      },
      {
        label: 'Sous-domaine avec Nginx',
        value: 'domain',
        description: 'Accès par un nom de domaine pointé vers le VPS. NX-UTILITAIRE installe Nginx et, si activé, le certificat Let’s Encrypt.'
      }
    ],
    help: 'Accès local : Vaultwarden écoute uniquement sur 127.0.0.1 et vous utilisez votre propre reverse proxy HTTPS. Sous-domaine : NX-UTILITAIRE installe Nginx et, si activé, le certificat Let’s Encrypt.',
    ipAccessNotice: 'Accès local : Vaultwarden n’est publié que sur 127.0.0.1 (port local configuré). Utilisez un reverse proxy HTTPS existant et renseignez éventuellement l’URL publique. Pour un accès par sous-domaine, choisissez « Sous-domaine avec Nginx ».'
  },
  domainField('vault.mondomaine.fr', 'Requis en mode sous-domaine : Nginx relaie le domaine vers Vaultwarden (127.0.0.1:port).'),
  sslField('true', 'Certificat gratuit Let’s Encrypt pour le domaine Vaultwarden. Requiert que le domaine pointe vers le VPS et que les ports 80 et 443 soient libres.'),
  sslEmailField(),
  {
    key: 'port',
    label: 'Port local de Vaultwarden',
    type: 'number',
    default: '8000',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Vaultwarden n’écoute que sur 127.0.0.1. En mode sous-domaine, Nginx relaie le domaine vers 127.0.0.1:port ; le port n’est jamais exposé publiquement.'
  },
  {
    key: 'public_url',
    label: 'URL publique HTTPS (reverse proxy externe, facultatif)',
    type: 'url',
    group: 'domain',
    accessOnly: 'ip',
    placeholder: 'https://vault.mondomaine.fr',
    help: 'Utilisé uniquement en accès local (mode 127.0.0.1). URL transmise à Vaultwarden pour ses liens (variable officielle DOMAIN). Exemple : https://vault.mondomaine.fr derrière Caddy, Traefik ou Nginx Proxy Manager.'
  },
  {
    key: 'signups_allowed',
    label: 'Autoriser les inscriptions',
    type: 'checkbox',
    default: 'true',
    group: 'access',
    help: 'Laissez coché le temps de créer votre compte, puis désactivez cette option en relançant l’installation (ou définissez SIGNUPS_ALLOWED=false).'
  }
]

const COMPOSE = `services:
  vaultwarden:
    image: vaultwarden/server:latest
    container_name: nx-vaultwarden
    restart: unless-stopped
    environment:
      DOMAIN: "\${NX_DOMAIN_URL}"
      SIGNUPS_ALLOWED: "\${NX_SIGNUPS_ALLOWED}"
    volumes:
      - ./vw-data:/data
    ports:
      - "127.0.0.1:\${NX_PORT}:80"`

export const vaultwardenInstaller: InstallerModule = {
  id: 'vaultwarden',
  softwareId: 'vaultwarden',
  name: 'Vaultwarden',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'latest',
        label: 'Image officielle vaultwarden/server:latest',
        detail: 'Dernière version publiée par le projet Vaultwarden'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '8000')
    const portErr = validatePort(port)
    const access = resolveAccess(p, 'ip')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, portErr ? [] : [port])
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (portErr) checks.push(check('Port', false, portErr))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine', false, e))
    if (access.mode === 'ip' && p.public_url) {
      const e = validateUrl(p.public_url)
      checks.push(check('URL publique', !e, e ?? p.public_url))
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.port || '8000')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const access = resolveAccess(p, 'ip')
    if (access.errors.length) throw new Error(access.errors[0])
    const publicUrl = access.mode === 'ip' ? (p.public_url ?? '').trim() : ''
    if (publicUrl) {
      const e = validateUrl(publicUrl)
      if (e) throw new Error(e)
    }
    const signups = p.signups_allowed !== 'false'
    const siteUrl = accessUrl(access, { host: ctx.vps.host, port })
    const domainUrl = access.mode === 'domain' ? siteUrl : publicUrl || `http://127.0.0.1:${port}`
    const summary = summaryFor(ctx)

    const steps: PlanStep[] = [
      dockerInstallStep(),
      {
        id: 'deploy',
        title: 'Déploiement de Vaultwarden (Docker Compose)',
        description: 'Image officielle vaultwarden/server, écoute locale uniquement (127.0.0.1), données dans ./vw-data',
        script: composeDeployScript({
          dir: DIR,
          composeYaml: COMPOSE,
          envLines: ['NX_PORT=$NX_PORT', 'NX_SIGNUPS_ALLOWED=$NX_SIGNUPS_ALLOWED', 'NX_DOMAIN_URL=$NX_DOMAIN_URL']
        }),
        env: { NX_DOMAIN_URL: domainUrl },
        verify: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.State}}'`
      },
      {
        id: 'verify',
        title: 'Vérification du conteneur et de l’endpoint /alive',
        script: `docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}}' | tee /dev/stderr | grep -c running
CODE=000
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_PORT/alive" || true)
  if [ "$CODE" = "200" ]; then break; fi
  sleep 2
done
if [ "$CODE" != "200" ]; then echo "Vaultwarden ne répond pas après 60 secondes (code $CODE)." >&2; exit 1; fi
echo "Vaultwarden opérationnel (écoute sur 127.0.0.1:$NX_PORT)."
`,
        verify: 'echo "Vaultwarden opérationnel"'
      }
    ]
    steps.push(...domainProxySteps(access, { slug: 'nx-vaultwarden', upstream: 'http://127.0.0.1:$NX_PORT', clientMaxBodySize: '1024m', allowed: '200|301|302|303|307|308' }))

    return {
      steps,
      meta: {
        units: accessUnits(access, ['docker']),
        composeDir: DIR,
        uninstallable: true,
        result: {
          ...(summary.url ? { url: summary.url, adminUrl: `${summary.url.replace(/\/+$/, '')}/admin` } : {}),
          version: 'latest',
          notes: summary.notes
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '8000')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 8000
    const access = resolveAccess(ctx.params, 'ip')
    const webOut = domainProbeCapture(access, '/')
    const res = await ctx.exec(
      `echo "RUNNING=$(docker compose --project-directory '${DIR}' -f '${DIR}/docker-compose.yml' ps --status running -q 2>/dev/null | wc -l)"; echo "ALIVE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${port}/alive || true)"; echo "LOCAL_WEB=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${port}/ || true)"; echo "BIND=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c "127.0.0.1:${port}$" || true)"; echo "VERSION=$(docker image inspect vaultwarden/server:latest --format '{{index .Config.Labels "org.opencontainers.image.version"}}' 2>/dev/null || true)"${webOut}`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const webOk = /^(200|301|302|303|307|308)$/.test(vals.LOCAL_WEB ?? '')
    const version = vals.VERSION && vals.VERSION !== '<no value>' && !/no value/i.test(vals.VERSION) ? vals.VERSION : undefined
    const checks = [
      { label: 'Conteneur en cours d’exécution', status: Number(vals.RUNNING) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.RUNNING ?? 0} conteneur(s)` },
      { label: 'Endpoint /alive', status: vals.ALIVE === '200' ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.ALIVE}` },
      { label: 'Interface web (réponse HTTP)', status: webOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.LOCAL_WEB}` },
      {
        label: 'Écoute locale uniquement (127.0.0.1)',
        status: Number(vals.BIND) > 0 ? ('ok' as const) : ('error' as const),
        detail: Number(vals.BIND) > 0 ? `127.0.0.1:${port}` : 'Le port n’est pas limité à 127.0.0.1'
      }
    ]
    const domainCheck = domainAccessCheck(access, vals.WEB, '200|301|302|303|307|308')
    if (domainCheck) checks.push(domainCheck)
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const summary = summaryFor(ctx)
    return {
      ...(summary.url ? { url: summary.url, adminUrl: `${summary.url.replace(/\/+$/, '')}/admin` } : {}),
      version: verify?.version ?? 'latest',
      notes: summary.notes
    }
  },

  async uninstall(ctx: InstallerContext) {
    const access = resolveAccess(ctx.params, 'ip')
    const steps: PlanStep[] = [composeUninstallStep(DIR), ...domainProxyUninstallSteps(access, 'nx-vaultwarden')]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

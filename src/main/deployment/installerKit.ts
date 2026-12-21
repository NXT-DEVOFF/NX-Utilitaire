import type { PreflightCheck, PreflightResult } from '../../shared/types'
import type { InstallerContext, PlanStep } from '../../shared/interfaces/installer'
import type { AccessResolution } from '../../shared/access'

// Helpers shared by installer modules. All scripts are bash, idempotent where possible,
// and read user values from NX_* environment variables only.

export interface HostListener {
  port: number
  /** Process name reported by ss -p (empty when not available). */
  process: string
}

export interface HostFacts {
  osId: string
  versionId: string
  prettyName: string
  arch: string
  memTotalMb: number
  diskFreeMb: number
  init: string
  listeningPorts: number[]
  listeners?: HostListener[]
}

const HOST_FACTS_SCRIPT = `
. /etc/os-release 2>/dev/null || true
echo "@@OSID@@"; echo "\${ID:-unknown}|\${VERSION_ID:-}|\${PRETTY_NAME:-Linux}"
echo "@@ARCH@@"; uname -m 2>/dev/null || echo unknown
echo "@@MEM@@"; awk '/^MemTotal:/{print $2}' /proc/meminfo 2>/dev/null || echo 0
echo "@@DISK@@"; df -P -k / 2>/dev/null | awk 'NR==2{print $4}' || echo 0
echo "@@INIT@@"; ps -p 1 -o comm= 2>/dev/null || echo unknown
echo "@@PORTS@@"; (ss -ltnH 2>/dev/null | awk '{print $4}' | sed 's/.*://' || true) | sort -un | tr '\\n' ' '
echo "@@LISTENERS@@"; (ss -ltnpH 2>/dev/null | awk '{print $4"|"$6}' || true)
echo "@@END@@"
`

function seg(text: string, name: string): string {
  const start = text.indexOf(`@@${name}@@`)
  if (start < 0) return ''
  const from = start + name.length + 4
  const next = text.indexOf('@@', from)
  return (next < 0 ? text.slice(from) : text.slice(from, next)).trim()
}

export async function collectHost(ctx: InstallerContext): Promise<HostFacts> {
  // Administrator rights are required so that `ss -p` reports process names (needed to detect an existing Nginx).
  const res = await ctx.exec(HOST_FACTS_SCRIPT, { sudo: true, timeoutMs: 25000 })
  const text = res.stdout
  const os = seg(text, 'OSID').split('|')
  const listeners: HostListener[] = []
  for (const line of seg(text, 'LISTENERS').split('\n')) {
    const raw = line.trim()
    if (!raw) continue
    const sep = raw.indexOf('|')
    const addr = sep >= 0 ? raw.slice(0, sep) : raw
    const users = sep >= 0 ? raw.slice(sep + 1) : ''
    const port = Number(addr.slice(addr.lastIndexOf(':') + 1))
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue
    const process = /users:\(+"([^"]+)"/.exec(users)?.[1] ?? ''
    if (!listeners.some((l) => l.port === port && l.process === process)) listeners.push({ port, process })
  }
  return {
    osId: (os[0] ?? '').toLowerCase(),
    versionId: os[1] ?? '',
    prettyName: os[2] ?? 'Linux',
    arch: seg(text, 'ARCH') || 'unknown',
    memTotalMb: Math.round(Number(seg(text, 'MEM')) / 1024) || 0,
    diskFreeMb: Math.round(Number(seg(text, 'DISK')) / 1024) || 0,
    init: seg(text, 'INIT'),
    listeningPorts: seg(text, 'PORTS')
      .split(/\s+/)
      .map((p) => Number(p))
      .filter((n) => Number.isInteger(n) && n > 0),
    listeners
  }
}

export interface HostRequirements {
  distros: string[]
  versions?: Record<string, string[]>
  archs?: string[]
  minRamMb?: number
  recRamMb?: number
  minDiskGb?: number
  systemd?: boolean
  freePorts?: number[]
  /** Web ports (80/443) that can be reused when Nginx itself is already listening on them. */
  reusableNginxPorts?: number[]
}

const DISTRO_NAMES: Record<string, string> = {
  ubuntu: 'Ubuntu',
  debian: 'Debian',
  almalinux: 'AlmaLinux',
  rocky: 'Rocky Linux',
  fedora: 'Fedora'
}

export function distroLabel(id: string): string {
  return DISTRO_NAMES[id] ?? id
}

export function evaluateHost(facts: HostFacts, req: HostRequirements): PreflightCheck[] {
  const checks: PreflightCheck[] = []
  const supportedNames = req.distros.map(distroLabel).join(', ')

  if (!req.distros.includes(facts.osId)) {
    checks.push({
      label: 'Distribution Linux',
      status: 'error',
      detail: `${facts.prettyName || facts.osId || 'inconnue'} n’est pas prise en charge par ce module. Distributions acceptées : ${supportedNames}.`
    })
  } else {
    const allowedVersions = req.versions?.[facts.osId]
    if (allowedVersions && !allowedVersions.includes(facts.versionId)) {
      checks.push({
        label: 'Distribution Linux',
        status: 'error',
        detail: `${distroLabel(facts.osId)} ${facts.versionId} n’est pas prise en charge (versions acceptées : ${allowedVersions.join(', ')}).`
      })
    } else {
      checks.push({
        label: 'Distribution Linux',
        status: 'ok',
        detail: `${facts.prettyName || distroLabel(facts.osId)}${facts.versionId ? ` (${facts.versionId})` : ''}`
      })
    }
  }

  const archs = req.archs ?? ['x86_64', 'aarch64']
  if (archs.includes(facts.arch)) {
    checks.push({ label: 'Architecture', status: 'ok', detail: facts.arch })
  } else {
    checks.push({ label: 'Architecture', status: 'error', detail: `${facts.arch} non pris en charge (accepté : ${archs.join(', ')}).` })
  }

  const minRam = req.minRamMb ?? 512
  if (facts.memTotalMb < minRam) {
    checks.push({ label: 'Mémoire RAM', status: 'error', detail: `${facts.memTotalMb} Mo détectés, ${minRam} Mo minimum requis.` })
  } else if (req.recRamMb && facts.memTotalMb < req.recRamMb) {
    checks.push({ label: 'Mémoire RAM', status: 'warn', detail: `${facts.memTotalMb} Mo détectés, ${req.recRamMb} Mo recommandés.` })
  } else {
    checks.push({ label: 'Mémoire RAM', status: 'ok', detail: `${(facts.memTotalMb / 1024).toFixed(1)} Go` })
  }

  const minDiskMb = (req.minDiskGb ?? 2) * 1024
  if (facts.diskFreeMb < minDiskMb) {
    checks.push({ label: 'Espace disque', status: 'error', detail: `${(facts.diskFreeMb / 1024).toFixed(1)} Go libres, ${req.minDiskGb} Go minimum requis.` })
  } else {
    checks.push({ label: 'Espace disque', status: 'ok', detail: `${(facts.diskFreeMb / 1024).toFixed(1)} Go libres sur /` })
  }

  if (req.systemd) {
    if (facts.init === 'systemd') checks.push({ label: 'Init systemd', status: 'ok', detail: 'systemd actif' })
    else checks.push({ label: 'Init systemd', status: 'error', detail: `systemd est requis (détecté : ${facts.init || 'inconnu'}).` })
  }

  for (const port of req.freePorts ?? []) {
    if (!facts.listeningPorts.includes(port)) {
      checks.push({ label: `Port ${port}`, status: 'ok', detail: 'Disponible' })
      continue
    }
    const portListeners = (facts.listeners ?? []).filter((l) => l.port === port)
    const nginxOnly = req.reusableNginxPorts?.includes(port) && portListeners.length > 0 && portListeners.every((l) => /nginx/i.test(l.process))
    if (nginxOnly) {
      checks.push({ label: `Port ${port}`, status: 'ok', detail: 'Nginx déjà en écoute : le site est ajouté comme virtual host.' })
    } else {
      checks.push({ label: `Port ${port}`, status: 'error', detail: `Le port ${port} est déjà utilisé sur ce VPS. Libérez-le ou choisissez un autre port.` })
    }
  }
  return checks
}

export function makePreflight(checks: PreflightCheck[]): PreflightResult {
  return { ok: !checks.some((c) => c.status === 'error'), checks }
}

export function check(label: string, ok: boolean, detail?: string, warnOnly = false): PreflightCheck {
  return { label, status: ok ? 'ok' : warnOnly ? 'warn' : 'error', detail }
}

// ---------- Reusable script snippets ----------

/** Installs Docker Engine + Compose plugin from the official Docker repository, then enables the service. */
export const DOCKER_INSTALL_SNIPPET = `
if ! command -v docker >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y
    apt-get install -y ca-certificates curl gnupg
    install -m 0755 -d /etc/apt/keyrings
    . /etc/os-release
    curl -fsSL "https://download.docker.com/linux/\${ID}/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    ARCH_DPKG=$(dpkg --print-architecture)
    echo "deb [arch=\${ARCH_DPKG} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/\${ID} \${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    apt-get update -y
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y dnf-plugins-core
    . /etc/os-release
    case "$ID" in
      fedora) REPO_URL="https://download.docker.com/linux/fedora/docker-ce.repo" ;;
      *) REPO_URL="https://download.docker.com/linux/centos/docker-ce.repo" ;;
    esac
    if ! dnf config-manager --add-repo "$REPO_URL" >/dev/null 2>&1; then
      dnf config-manager addrepo --from-repofile="$REPO_URL" >/dev/null 2>&1 || true
    fi
    dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  else
    echo "Distribution non prise en charge pour Docker." >&2
    exit 1
  fi
fi
systemctl enable --now docker
docker --version
docker compose version
`

export function dockerInstallStep(): PlanStep {
  return {
    id: 'docker',
    title: 'Installation de Docker Engine et Docker Compose',
    description: 'Dépôt officiel download.docker.com',
    script: DOCKER_INSTALL_SNIPPET,
    verify: 'systemctl is-active --quiet docker && docker compose version'
  }
}

export function composeDeployScript(opts: { dir: string; composeYaml: string; envLines?: string[] }): string {
  const env = (opts.envLines ?? []).join('\n')
  return `mkdir -p '${opts.dir}'
cat > '${opts.dir}/docker-compose.yml' <<'NXCOMPOSE'
${opts.composeYaml}
NXCOMPOSE
cat > '${opts.dir}/.env' <<NXENV
${env}
NXENV
chmod 600 '${opts.dir}/.env'
docker compose --project-directory '${opts.dir}' -f '${opts.dir}/docker-compose.yml' pull
docker compose --project-directory '${opts.dir}' -f '${opts.dir}/docker-compose.yml' up -d --remove-orphans
`
}

export function composePsScript(dir: string): string {
  return `docker compose --project-directory '${dir}' -f '${dir}/docker-compose.yml' ps --format '{{.Name}} {{.Service}} {{.State}} {{.Status}}'`
}

// Many services answer only after a startup phase (database init, first boot): retry before failing.
export function httpCodeSnippet(urlExpr: string, allowed = '200|301|302|303|307|308', attempts = 30, delaySec = 3): string {
  return `CODE=000
_try=1
while [ "$_try" -le ${attempts} ]; do
  CODE=$(curl -k -s -o /dev/null -w '%{http_code}' --max-time 20 ${urlExpr} || true)
  case "$CODE" in ${allowed}) break ;; esac
  if [ "$_try" -lt ${attempts} ]; then sleep ${delaySec}; fi
  _try=$((_try + 1))
done
echo "Code HTTP : $CODE"
case "$CODE" in ${allowed}) ;; *) echo "Vérification HTTP échouée (code $CODE) après ${attempts * delaySec} s" >&2; exit 1 ;; esac
`
}

export function certbotStep(id: string, title: string): PlanStep {
  return {
    id,
    title,
    description: 'Certificat Let’s Encrypt via Certbot (plugin Nginx)',
    script: `if ! command -v certbot >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y
    apt-get install -y certbot python3-certbot-nginx
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y epel-release || true
    dnf install -y certbot python3-certbot-nginx
  else
    echo "Distribution non prise en charge : Certbot (apt ou dnf) est requis." >&2; exit 1
  fi
fi
certbot --nginx -d "$NX_DOMAIN" --non-interactive --agree-tos -m "$NX_SSL_EMAIL" --redirect
certbot certificates --cert-name "$NX_DOMAIN" | sed -n '1,12p'
`,
    verify: `test -d "/etc/letsencrypt/live/$NX_DOMAIN" && openssl x509 -in "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" -noout -subject -dates`
  }
}

// ---------- Web access: Nginx reverse proxy + domain steps ----------

export interface NginxProxyOptions {
  /** Short site identifier: /etc/nginx/sites-available/<slug>.conf (for example nx-grafana). */
  slug: string
  /** Upstream URL, constant shell variables allowed (for example http://127.0.0.1:$NX_PORT). */
  upstream: string
  /** Upstream speaks HTTPS with a self-signed certificate (for example Portainer on 9443). */
  selfSignedUpstream?: boolean
  /** Maximum request body size (default 64m). */
  clientMaxBodySize?: string
}

/** Installs Nginx if needed and adds a virtual host proxying the domain to the local service. */
export function nginxProxyStep(opts: NginxProxyOptions): PlanStep {
  const file = `${opts.slug}.conf`
  const connVar = `nx_${opts.slug.replace(/[^a-zA-Z0-9]/g, '_')}_connection_upgrade`
  const sslLines = opts.selfSignedUpstream ? '        proxy_ssl_verify off;\n        proxy_ssl_server_name on;\n' : ''
  return {
    id: 'proxy',
    title: 'Installation de Nginx et configuration du sous-domaine (proxy inverse)',
    description: 'Virtual host Nginx (ports 80/443) vers le service local ; HTTPS Let’s Encrypt ajouté à l’étape suivante si activé',
    script: `if ! command -v nginx >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y nginx curl ca-certificates openssl
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y nginx curl ca-certificates openssl
  else
    echo "Distribution non prise en charge : Nginx (apt ou dnf) est requis." >&2; exit 1
  fi
fi
systemctl enable --now nginx
CONF=/etc/nginx/conf.d/${file}
if [ -d /etc/nginx/sites-available ]; then CONF=/etc/nginx/sites-available/${file}; fi
cat > "$CONF" <<NXNGINX
map \\$http_upgrade \\$${connVar} {
    default upgrade;
    ''      close;
}
server {
    listen 80;
    listen [::]:80;
    server_name \${NX_DOMAIN};
    client_max_body_size ${opts.clientMaxBodySize ?? '64m'};

    location / {
        proxy_pass ${opts.upstream};
        proxy_http_version 1.1;
        proxy_set_header Host \\$host;
        proxy_set_header X-Real-IP \\$remote_addr;
        proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \\$scheme;
        proxy_set_header Upgrade \\$http_upgrade;
        proxy_set_header Connection \\$${connVar};
${sslLines}        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
NXNGINX
if [ -d /etc/nginx/sites-enabled ]; then ln -sf "$CONF" /etc/nginx/sites-enabled/${file}; fi
nginx -t
systemctl reload nginx
echo "Nginx configuré pour $NX_DOMAIN."
`,
    verify: `nginx -t 2>&1 | grep successful >/dev/null && systemctl is-active --quiet nginx && test -s /etc/nginx/sites-enabled/${file} && echo "Nginx opérationnel"`
  }
}

/** Removes the Nginx virtual host created by nginxProxyStep. */
export function nginxProxyUninstallStep(slug: string): PlanStep {
  const file = `${slug}.conf`
  return {
    id: 'uninstall-nginx',
    title: 'Suppression de la configuration Nginx',
    script: `rm -f /etc/nginx/sites-enabled/${file} /etc/nginx/sites-available/${file} /etc/nginx/conf.d/${file}
if command -v nginx >/dev/null 2>&1; then
  nginx -t && systemctl reload nginx || true
fi
echo "Configuration Nginx supprimée."
`
  }
}

/** Final check of the access through the domain (local probe with --resolve / Host header). */
export function domainAccessStep(opts: { domain: string; ssl: boolean; allowed?: string; path?: string; title?: string }): PlanStep {
  const allowed = opts.allowed ?? '200|301|302|303|307|308'
  const path = opts.path && /^\/[A-Za-z0-9/_.-]*$/.test(opts.path) ? opts.path : '/'
  const urlExpr = opts.ssl
    ? `--resolve "${opts.domain}:443:127.0.0.1" "https://${opts.domain}${path}"`
    : `-H "Host: ${opts.domain}" "http://127.0.0.1${path}"`
  return {
    id: 'web',
    title: opts.title ?? `Vérification de l’accès par le domaine (${opts.ssl ? 'HTTPS' : 'HTTP'})`,
    description: 'La requête vise Nginx local (127.0.0.1) avec le nom de domaine : elle ne dépend pas de la boucle DNS publique.',
    script: `systemctl is-active --quiet nginx
${httpCodeSnippet(urlExpr, allowed, 20, 2)}echo "Accès par le domaine opérationnel (${opts.ssl ? 'https' : 'http'}://${opts.domain}${path})."
`,
    verify: 'echo "Accès par le domaine vérifié"'
  }
}

/** True when the service is exposed through Nginx for a domain. */
export function isDomainAccess(access: AccessResolution): boolean {
  return access.mode === 'domain' && access.domain !== ''
}

/** Nginx reverse proxy + optional Let's Encrypt certificate + domain access probe (empty in IP mode). */
export function domainProxySteps(
  access: AccessResolution,
  opts: NginxProxyOptions & { allowed?: string; path?: string }
): PlanStep[] {
  if (!isDomainAccess(access)) return []
  const { allowed, path, ...nginxOpts } = opts
  const steps: PlanStep[] = [nginxProxyStep(nginxOpts)]
  if (access.ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
  steps.push(
    domainAccessStep({
      domain: access.domain,
      ssl: access.ssl,
      ...(allowed ? { allowed } : {}),
      ...(path ? { path } : {})
    })
  )
  return steps
}

/** Nginx virtual host removal for uninstall (empty in IP mode). */
export function domainProxyUninstallSteps(access: AccessResolution, slug: string): PlanStep[] {
  return isDomainAccess(access) ? [nginxProxyUninstallStep(slug)] : []
}

/** Ports required by preflight: service ports, plus 80/443 in domain mode (reusable when Nginx already listens). */
export function accessHostPorts(
  access: AccessResolution,
  servicePorts: number[]
): { freePorts: number[]; reusableNginxPorts?: number[] } {
  const freePorts = [...servicePorts]
  if (access.mode === 'domain') {
    freePorts.push(80)
    if (access.ssl) freePorts.push(443)
    return { freePorts: Array.from(new Set(freePorts)), reusableNginxPorts: access.ssl ? [80, 443] : [80] }
  }
  return { freePorts: Array.from(new Set(freePorts)) }
}

export function composeUninstallStep(dir: string): PlanStep {
  return {
    id: 'uninstall',
    title: 'Suppression de la pile Docker',
    script: `if [ -f '${dir}/docker-compose.yml' ]; then
  docker compose --project-directory '${dir}' -f '${dir}/docker-compose.yml' down -v --remove-orphans || true
fi
rm -rf '${dir}'
echo "Pile supprimée."
`
  }
}

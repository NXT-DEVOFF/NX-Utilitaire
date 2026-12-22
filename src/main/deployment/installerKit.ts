import type { PreflightCheck, PreflightResult } from '../../shared/types'
import type { InstallerContext, PlanStep } from '../../shared/interfaces/installer'
import type { AccessResolution } from '../../shared/access'
import { shellSingleQuote } from '../../shared/validators'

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
  /** ID_LIKE entries from /etc/os-release (for example "ubuntu debian" on Linux Mint). */
  idLike?: string[]
  versionCodename?: string
  ubuntuCodename?: string
  debianCodename?: string
  arch: string
  memTotalMb: number
  diskFreeMb: number
  init: string
  listeningPorts: number[]
  listeners?: HostListener[]
}

const HOST_FACTS_SCRIPT = `
. /etc/os-release 2>/dev/null || true
echo "@@OSID@@"; echo "\${ID:-unknown}|\${VERSION_ID:-}|\${PRETTY_NAME:-Linux}|\${ID_LIKE:-}|\${VERSION_CODENAME:-}|\${UBUNTU_CODENAME:-}|\${DEBIAN_CODENAME:-}"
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
    prettyName: os[2] || 'Linux',
    idLike: (os[3] ?? '').toLowerCase().split(/\s+/).filter(Boolean),
    versionCodename: (os[4] ?? '').toLowerCase(),
    ubuntuCodename: (os[5] ?? '').toLowerCase(),
    debianCodename: (os[6] ?? '').toLowerCase(),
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
  /** Exact accepted versions per distribution (for repositories with a fixed support matrix). */
  versions?: Record<string, string[]>
  /** Minimum accepted version per distribution; newer versions are accepted automatically. */
  minVersions?: Record<string, string>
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
  rhel: 'RHEL',
  centos: 'CentOS',
  ol: 'Oracle Linux',
  fedora: 'Fedora',
  linuxmint: 'Linux Mint',
  pop: 'Pop!_OS',
  elementary: 'elementary OS',
  zorin: 'Zorin OS',
  neon: 'KDE neon',
  lmde: 'LMDE'
}

/** RHEL-compatible distributions: a module that accepts one of them accepts the whole family. */
const RHEL_FAMILY = ['almalinux', 'rocky', 'rhel', 'centos', 'ol']
const DISTRO_ORDER = ['ubuntu', 'debian', 'almalinux', 'rocky', 'rhel', 'centos', 'ol', 'fedora']

/** Known Debian/Ubuntu derivatives: host ID -> base distribution (Linux Mint is resolved separately: LMDE uses the same ID). */
const DERIVATIVE_BASE: Record<string, string> = {
  pop: 'ubuntu',
  elementary: 'ubuntu',
  zorin: 'ubuntu',
  neon: 'ubuntu',
  lmde: 'debian'
}

const UBUNTU_VERSION_BY_CODENAME: Record<string, string> = {
  bionic: '18.04',
  focal: '20.04',
  jammy: '22.04',
  noble: '24.04',
  oracular: '24.10',
  plucky: '25.04',
  questing: '25.10',
  resolute: '26.04'
}

const DEBIAN_VERSION_BY_CODENAME: Record<string, string> = {
  buster: '10',
  bullseye: '11',
  bookworm: '12',
  trixie: '13',
  forky: '14'
}

const LMDE_DEBIAN_VERSION: Record<string, string> = { '4': '10', '5': '11', '6': '12', '7': '13', debbie: '10', elsie: '11', faye: '12', gigi: '13' }

export function distroLabel(id: string): string {
  return DISTRO_NAMES[id] ?? id
}

/** Compares dotted numeric versions ("22.04" < "24.04", "12" < "13"). */
export function isVersionAtLeast(version: string, minimum: string): boolean {
  if (!/^\d+(?:\.\d+)*$/.test(version) || !/^\d+(?:\.\d+)*$/.test(minimum)) return false
  const a = version.split('.').map(Number)
  const b = minimum.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return true
}

function expandDistros(distros: string[]): string[] {
  const set = new Set(distros)
  if (RHEL_FAMILY.some((d) => set.has(d))) for (const d of RHEL_FAMILY) set.add(d)
  const ordered = DISTRO_ORDER.filter((d) => set.has(d))
  for (const d of set) if (!ordered.includes(d)) ordered.push(d)
  return ordered
}

function acceptedDistroText(accepted: string[]): string {
  const hasUbuntu = accepted.includes('ubuntu')
  const hasDebian = accepted.includes('debian')
  const parts: string[] = []
  if (hasUbuntu) parts.push('Ubuntu')
  if (hasDebian) parts.push('Debian')
  let text = parts.join(', ')
  if (parts.length) {
    const derivatives = hasUbuntu
      ? hasDebian
        ? 'Linux Mint, Pop!_OS, elementary OS, Zorin OS, LMDE'
        : 'Linux Mint, Pop!_OS, elementary OS, Zorin OS'
      : 'LMDE'
    text += ` (et dérivés : ${derivatives})`
  }
  const others = accepted.filter((d) => d !== 'ubuntu' && d !== 'debian').map(distroLabel)
  if (others.length) text += `${text ? ', ' : ''}${others.join(', ')}`
  return text
}

/** Version of the base distribution, resolved from the host release (derivatives use their base codename). */
function resolveDistroVersion(facts: HostFacts, family: string): string {
  if (family === facts.osId) {
    if (facts.versionId) return facts.versionId
    if (family === 'ubuntu') return UBUNTU_VERSION_BY_CODENAME[facts.ubuntuCodename || facts.versionCodename || ''] ?? ''
    if (family === 'debian') return DEBIAN_VERSION_BY_CODENAME[facts.versionCodename ?? ''] ?? ''
    return ''
  }
  if (family === 'ubuntu') {
    const codename = facts.ubuntuCodename || facts.versionCodename || ''
    if (UBUNTU_VERSION_BY_CODENAME[codename]) return UBUNTU_VERSION_BY_CODENAME[codename]
    if ((facts.osId === 'pop' || facts.osId === 'neon') && /^\d{2}\.\d{2}$/.test(facts.versionId)) return facts.versionId
    return ''
  }
  if (family === 'debian') {
    if (facts.debianCodename && DEBIAN_VERSION_BY_CODENAME[facts.debianCodename]) return DEBIAN_VERSION_BY_CODENAME[facts.debianCodename]
    if (facts.versionCodename && DEBIAN_VERSION_BY_CODENAME[facts.versionCodename]) return DEBIAN_VERSION_BY_CODENAME[facts.versionCodename]
    if (facts.osId === 'lmde' || facts.osId === 'linuxmint') {
      const lmdeVersion = LMDE_DEBIAN_VERSION[facts.versionId] ?? LMDE_DEBIAN_VERSION[facts.versionCodename ?? '']
      if (lmdeVersion) return lmdeVersion
    }
    return ''
  }
  return facts.versionId
}

interface DistroMatch {
  family: string
  version: string
  derivative: boolean
}

/**
 * Base distribution of a derivative. Linux Mint (Ubuntu-based) and LMDE (Debian-based)
 * both use ID=linuxmint in /etc/os-release: ID_LIKE and the codename fields tell them apart.
 */
function derivativeBase(facts: HostFacts): string | null {
  if (facts.osId === 'linuxmint') {
    const idLike = facts.idLike ?? []
    if (idLike.includes('ubuntu')) return 'ubuntu'
    if (idLike.includes('debian') || facts.debianCodename) return 'debian'
    return 'ubuntu'
  }
  return DERIVATIVE_BASE[facts.osId] ?? null
}

function matchDistro(facts: HostFacts, accepted: string[]): DistroMatch | null {
  if (accepted.includes(facts.osId)) {
    return { family: facts.osId, version: resolveDistroVersion(facts, facts.osId), derivative: false }
  }
  const base = derivativeBase(facts)
  if (base && accepted.includes(base)) {
    const idLike = facts.idLike ?? []
    // The probe fills idLike; fixtures without it are accepted on the known derivative ID alone.
    if (idLike.length === 0 || idLike.includes(base)) {
      return { family: base, version: resolveDistroVersion(facts, base), derivative: true }
    }
  }
  return null
}

export function evaluateHost(facts: HostFacts, req: HostRequirements): PreflightCheck[] {
  const checks: PreflightCheck[] = []
  const accepted = expandDistros(req.distros)
  const supportedNames = acceptedDistroText(accepted)
  const match = matchDistro(facts, accepted)

  if (!match) {
    checks.push({
      label: 'Distribution Linux',
      status: 'error',
      detail: `${facts.prettyName || facts.osId || 'inconnue'} n’est pas prise en charge par ce module. Distributions acceptées : ${supportedNames}.`
    })
  } else {
    const allowedVersions = req.versions?.[match.family]
    const minVersion = req.minVersions?.[match.family]
    const version = match.version
    let versionError = ''
    if (allowedVersions && !allowedVersions.includes(version)) {
      versionError = `versions acceptées : ${allowedVersions.join(', ')} pour ${distroLabel(match.family)}`
    } else if (minVersion && !isVersionAtLeast(version, minVersion)) {
      versionError = `${distroLabel(match.family)} ${minVersion} ou plus récent requis`
    }
    if (versionError) {
      const baseNote = match.derivative ? ` (dérivé ${distroLabel(match.family)}${version ? ` ${version}` : ''})` : ''
      checks.push({
        label: 'Distribution Linux',
        status: 'error',
        detail: `${facts.prettyName || distroLabel(facts.osId)}${facts.versionId ? ` (${facts.versionId})` : ''}${baseNote} n’est pas prise en charge par ce module (${versionError}).`
      })
    } else {
      const pretty = facts.prettyName || distroLabel(facts.osId)
      checks.push({
        label: 'Distribution Linux',
        status: 'ok',
        detail: match.derivative
          ? `${pretty}${facts.versionId ? ` (${facts.versionId})` : ''} — dérivé ${distroLabel(match.family)}${version ? ` ${version}` : ''}`
          : pretty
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
    DOCKER_DISTRO="debian"
    DOCKER_CODENAME="\${VERSION_CODENAME:-}"
    case " \${ID:-} \${ID_LIKE:-} " in
      *" ubuntu "*)
        DOCKER_DISTRO="ubuntu"
        DOCKER_CODENAME="\${UBUNTU_CODENAME:-\${VERSION_CODENAME:-}}"
        ;;
      *" debian "*)
        DOCKER_DISTRO="debian"
        DOCKER_CODENAME="\${DEBIAN_CODENAME:-\${VERSION_CODENAME:-}}"
        ;;
    esac
    curl -fsSL "https://download.docker.com/linux/\${DOCKER_DISTRO}/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    ARCH_DPKG=$(dpkg --print-architecture)
    echo "deb [arch=\${ARCH_DPKG} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/\${DOCKER_DISTRO} \${DOCKER_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    apt-get update -y
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y dnf-plugins-core
    . /etc/os-release
    case "$ID" in
      fedora) REPO_URL="https://download.docker.com/linux/fedora/docker-ce.repo" ;;
      rhel) REPO_URL="https://download.docker.com/linux/rhel/docker-ce.repo" ;;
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
    . /etc/os-release
    EL_VER="\${VERSION_ID%%.*}"
    # Fedora fournit Certbot dans ses dépôts. Les autres distributions DNF (EL) ont besoin d’EPEL et de CRB.
    if [ "\${ID:-}" != "fedora" ]; then
      dnf install -y dnf-plugins-core ca-certificates || true
      case " \${ID:-} \${ID_LIKE:-} " in
        *" ol "*)
          case "$EL_VER" in
            8|9|10)
              dnf install -y "oracle-epel-release-el\${EL_VER}" || dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-\${EL_VER}.noarch.rpm"
              dnf config-manager --set-enabled "ol\${EL_VER}_developer_EPEL" >/dev/null 2>&1 || true
              dnf config-manager --set-enabled "ol\${EL_VER}_codeready_builder" >/dev/null 2>&1 || true
              ;;
            *)
              dnf install -y epel-release || dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-\${EL_VER}.noarch.rpm"
              ;;
          esac
          ;;
        *" centos "*)
          if [ "$EL_VER" = "8" ]; then
            dnf config-manager --set-enabled powertools >/dev/null 2>&1 || true
          else
            dnf config-manager --set-enabled crb >/dev/null 2>&1 || true
          fi
          if [ "\${ID:-}" = "centos" ] && [ "$EL_VER" = "9" ]; then
            dnf install -y epel-release epel-next-release || dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-\${EL_VER}.noarch.rpm" "https://dl.fedoraproject.org/pub/epel/epel-next-release-latest-\${EL_VER}.noarch.rpm"
          else
            dnf install -y epel-release || dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-\${EL_VER}.noarch.rpm"
          fi
          ;;
        *" rhel "*)
          dnf config-manager --set-enabled "codeready-builder-for-rhel-\${EL_VER}-$(uname -m)-rpms" >/dev/null 2>&1 || subscription-manager repos --enable "codeready-builder-for-rhel-\${EL_VER}-$(uname -m)-rpms" >/dev/null 2>&1 || true
          dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-\${EL_VER}.noarch.rpm"
          ;;
        *)
          dnf install -y epel-release || true
          ;;
      esac
    fi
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

/** Removes the Certbot certificate lineage for the domain provided in NX_DOMAIN (no-op when absent). */
export function certbotDeleteStep(): PlanStep {
  return {
    id: 'uninstall-ssl',
    title: 'Suppression du certificat Let’s Encrypt',
    description: 'Retire le certificat et son lignage Certbot pour ce domaine uniquement.',
    script: `if ! command -v certbot >/dev/null 2>&1; then
  echo "Certbot absent : aucun certificat à supprimer."
  exit 0
fi
if [ -z "\${NX_DOMAIN:-}" ]; then
  echo "Domaine non fourni : certificat conservé."
  exit 0
fi
if [ -f "/etc/letsencrypt/renewal/$NX_DOMAIN.conf" ]; then
  certbot delete --cert-name "$NX_DOMAIN" --non-interactive
  echo "Certificat supprimé pour $NX_DOMAIN."
else
  echo "Aucun certificat Certbot enregistré pour $NX_DOMAIN."
fi
`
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

/** Pulls the latest official images and recreates the containers of an existing Compose stack without touching its files or volumes. */
export function composeUpdateSteps(dir: string): PlanStep[] {
  const qDir = shellSingleQuote(dir)
  const qFile = shellSingleQuote(`${dir}/docker-compose.yml`)
  const compose = `docker compose --project-directory ${qDir} -f ${qFile}`
  return [
    {
      id: 'update-pull',
      title: 'Téléchargement des dernières images officielles',
      description: 'Les fichiers Compose, la configuration et les volumes ne sont pas modifiés.',
      script: `${compose} pull\necho "Images Docker récupérées."\n`,
      verify: `${compose} config --quiet && echo "Configuration Compose valide"`
    },
    {
      id: 'update-recreate',
      title: 'Recréation des conteneurs avec les nouvelles images',
      description: 'Seuls les conteneurs dont l’image a changé sont recréés ; les volumes, données et fichiers de configuration sont conservés.',
      script: `${compose} up -d --remove-orphans\necho "Conteneurs mis à jour."\n`,
      verify: `EXPECTED=$(${compose} config --services | wc -l | tr -d ' ')
if [ "$EXPECTED" -lt 1 ]; then echo "Aucun service dans la pile Compose." >&2; exit 1; fi
for i in $(seq 1 30); do
  RUNNING=$(${compose} ps --format '{{.State}}' 2>/dev/null | grep -c running || true)
  if [ "$RUNNING" -ge "$EXPECTED" ]; then echo "Tous les services de la pile sont actifs ($RUNNING/$EXPECTED)."; exit 0; fi
  sleep 3
done
echo "Tous les services de la pile ne sont pas actifs après la mise à jour." >&2
${compose} ps --format '{{.Name}} {{.Service}} {{.State}}' >&2 || true
exit 1
`
    }
  ]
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

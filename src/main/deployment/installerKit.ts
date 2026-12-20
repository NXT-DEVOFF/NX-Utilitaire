import type { PreflightCheck, PreflightResult } from '../../shared/types'
import type { InstallerContext, PlanStep } from '../../shared/interfaces/installer'

// Helpers shared by installer modules. All scripts are bash, idempotent where possible,
// and read user values from NX_* environment variables only.

export interface HostFacts {
  osId: string
  versionId: string
  prettyName: string
  arch: string
  memTotalMb: number
  diskFreeMb: number
  init: string
  listeningPorts: number[]
}

const HOST_FACTS_SCRIPT = `
. /etc/os-release 2>/dev/null || true
echo "@@OSID@@"; echo "\${ID:-unknown}|\${VERSION_ID:-}|\${PRETTY_NAME:-Linux}"
echo "@@ARCH@@"; uname -m 2>/dev/null || echo unknown
echo "@@MEM@@"; awk '/^MemTotal:/{print $2}' /proc/meminfo 2>/dev/null || echo 0
echo "@@DISK@@"; df -P -k / 2>/dev/null | awk 'NR==2{print $4}' || echo 0
echo "@@INIT@@"; ps -p 1 -o comm= 2>/dev/null || echo unknown
echo "@@PORTS@@"; (ss -ltnH 2>/dev/null | awk '{print $4}' | sed 's/.*://' || true) | sort -un | tr '\\n' ' '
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
  const res = await ctx.exec(HOST_FACTS_SCRIPT, { timeoutMs: 25000 })
  const text = res.stdout
  const os = seg(text, 'OSID').split('|')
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
      .filter((n) => Number.isInteger(n) && n > 0)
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
    if (facts.listeningPorts.includes(port)) {
      checks.push({ label: `Port ${port}`, status: 'error', detail: `Le port ${port} est déjà utilisé sur ce VPS. Libérez-le ou choisissez un autre port.` })
    } else {
      checks.push({ label: `Port ${port}`, status: 'ok', detail: 'Disponible' })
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
  else
    dnf install -y certbot python3-certbot-nginx
  fi
fi
certbot --nginx -d "$NX_DOMAIN" --non-interactive --agree-tos -m "$NX_SSL_EMAIL" --redirect
certbot certificates --cert-name "$NX_DOMAIN" | sed -n '1,12p'
`,
    verify: `test -d "/etc/letsencrypt/live/$NX_DOMAIN" && openssl x509 -in "/etc/letsencrypt/live/$NX_DOMAIN/fullchain.pem" -noout -subject -dates`
  }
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

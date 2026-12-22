import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { RE_CIDR_V4, validatePort } from '../../src/shared/validators'

const WG_KEY_RE = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/
const IFACE_RE = /^[A-Za-z0-9_.-]{1,15}$/

function cidrError(value: string): string | null {
  const v = value.trim()
  if (!RE_CIDR_V4.test(v) || !v.includes('/')) return 'Adresse IPv4 CIDR attendue (exemple : 10.8.0.1/24).'
  return null
}

const fields: ParamField[] = [
  {
    key: 'listen_port',
    label: 'Port UDP d’écoute',
    type: 'number',
    default: '51820',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Ouvrez ce port UDP dans le pare-feu du VPS (NX-UTILITAIRE ne modifie pas le pare-feu).'
  },
  {
    key: 'address',
    label: 'Adresse du tunnel côté serveur (CIDR)',
    type: 'text',
    default: '10.8.0.1/24',
    required: true,
    group: 'general',
    help: 'Adresse IPv4 du serveur WireGuard dans le tunnel (exemple : 10.8.0.1/24).'
  },
  {
    key: 'client_public_key',
    label: 'Clé publique du client',
    type: 'text',
    required: true,
    group: 'access',
    placeholder: 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=',
    help: 'Générée sur votre poste ou votre téléphone : wg genkey | tee privatekey | wg pubkey. Seule la clé PUBLIQUE est demandée ici.'
  },
  {
    key: 'client_allowed_ips',
    label: 'Adresse(s) autorisée(s) pour le client (CIDR)',
    type: 'text',
    default: '10.8.0.2/32',
    required: true,
    group: 'access',
    help: 'Adresses IPv4 routées vers ce client (exemple : 10.8.0.2/32).'
  },
  {
    key: 'egress_interface',
    label: 'Interface réseau de sortie (facultatif)',
    type: 'text',
    default: '',
    group: 'advanced',
    placeholder: 'eth0',
    help: 'Interface utilisée pour le NAT (masquerade). Laissez vide pour la détecter automatiquement via la route par défaut.'
  },
  {
    key: 'masquerade',
    label: 'Routage NAT (IP forwarding + masquerade)',
    type: 'checkbox',
    default: 'true',
    group: 'advanced',
    help: 'Active net.ipv4.ip_forward et le masquerade iptables pour router le trafic du client vers Internet ou le réseau du VPS.'
  }
]

export const wireguardInstaller: InstallerModule = {
  id: 'wireguard',
  softwareId: 'wireguard',
  name: 'WireGuard',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'distro',
        label: 'Paquets wireguard et wireguard-tools des dépôts officiels Ubuntu / Debian',
        detail: 'Module noyau WireGuard intégré (kernel 5.6+) et outils wg / wg-quick'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.listen_port || '51820')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      minVersions: { ubuntu: '20.04', debian: '11' },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true
    })
    if (portErr) checks.push(check('Port UDP', false, portErr))
    else {
      const udp = await ctx.exec(`ss -lunH 2>/dev/null | awk '{print $4}' | sed 's/.*://' | grep -cx '${port}' || true`)
      const busy = udp.stdout.trim() === '1'
      checks.push(check(`Port UDP ${port}`, !busy, busy ? `Le port UDP ${port} est déjà utilisé sur ce VPS.` : 'Disponible'))
    }
    const eAddr = cidrError(p.address ?? '')
    checks.push(check('Adresse du tunnel', !eAddr, eAddr ?? p.address))
    const key = (p.client_public_key ?? '').trim()
    checks.push(check('Clé publique du client', WG_KEY_RE.test(key), WG_KEY_RE.test(key) ? 'Format valide (44 caractères base64)' : 'Clé WireGuard invalide : 44 caractères base64 (sortie de « wg pubkey »).'))
    const eAllowed = cidrError(p.client_allowed_ips ?? '')
    checks.push(check('Adresses autorisées du client', !eAllowed, eAllowed ?? p.client_allowed_ips))
    if (p.egress_interface) {
      const ok = IFACE_RE.test(p.egress_interface.trim())
      checks.push(check('Interface de sortie', ok, ok ? p.egress_interface : 'Nom d’interface invalide (exemple : eth0).'))
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.listen_port || '51820')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const address = (p.address ?? '').trim()
    const eAddr = cidrError(address)
    if (eAddr) throw new Error(eAddr)
    const clientKey = (p.client_public_key ?? '').trim()
    if (!WG_KEY_RE.test(clientKey)) throw new Error('Clé publique du client WireGuard invalide.')
    const allowedIps = (p.client_allowed_ips ?? '').trim()
    const eAllowed = cidrError(allowedIps)
    if (eAllowed) throw new Error(eAllowed)
    const egress = (p.egress_interface ?? '').trim()
    if (egress && !IFACE_RE.test(egress)) throw new Error('Nom d’interface de sortie invalide (exemple : eth0).')
    const masquerade = p.masquerade !== 'false'

    const steps: PlanStep[] = [
      {
        id: 'install',
        title: 'Installation de WireGuard',
        description: 'Paquets wireguard, wireguard-tools et iptables (dépôts Ubuntu / Debian)',
        script: `apt-get update -y
apt-get install -y wireguard wireguard-tools iptables curl
modprobe wireguard 2>/dev/null || true
command -v wg >/dev/null 2>&1 || { echo "Outil wg introuvable après installation." >&2; exit 1; }
command -v wg-quick >/dev/null 2>&1 || { echo "Outil wg-quick introuvable après installation." >&2; exit 1; }
mkdir -p /etc/wireguard
chmod 700 /etc/wireguard
wg --version
echo "WireGuard installé."
`,
        verify: 'wg --version && command -v wg-quick >/dev/null && echo "Outils WireGuard présents"'
      },
      {
        id: 'configure',
        title: 'Configuration de l’interface wg0 et démarrage du service',
        description: 'Clé privée du serveur générée aléatoirement avec wg genkey (fichier 0600, jamais journalisée)',
        script: `IFACE="$NX_EGRESS_INTERFACE"
if [ -z "$IFACE" ]; then
  IFACE=$(ip -4 route show default 2>/dev/null | awk '{for (i=1; i<=NF; i++) if ($i=="dev") {print $(i+1); exit}}')
fi
if [ "$NX_MASQUERADE" = "true" ] && [ -z "$IFACE" ]; then
  echo "Interface réseau par défaut introuvable : renseignez l’interface de sortie." >&2
  exit 1
fi
umask 077
if [ ! -s /etc/wireguard/server_private.key ]; then
  wg genkey > /etc/wireguard/server_private.key
  chmod 600 /etc/wireguard/server_private.key
fi
SERVER_PRIVATE=$(cat /etc/wireguard/server_private.key)
SERVER_PUBLIC=$(printf '%s' "$SERVER_PRIVATE" | wg pubkey)
{
  printf '[Interface]\\n'
  printf 'Address = %s\\n' "$NX_ADDRESS"
  printf 'ListenPort = %s\\n' "$NX_LISTEN_PORT"
  printf 'PrivateKey = %s\\n' "$SERVER_PRIVATE"
  if [ "$NX_MASQUERADE" = "true" ]; then
    printf 'PostUp = sysctl -w net.ipv4.ip_forward=1 >/dev/null; iptables -A FORWARD -i %%i -j ACCEPT; iptables -A FORWARD -o %%i -j ACCEPT; iptables -t nat -A POSTROUTING -o %s -j MASQUERADE\\n' "$IFACE"
    printf 'PostDown = iptables -D FORWARD -i %%i -j ACCEPT || true; iptables -D FORWARD -o %%i -j ACCEPT || true; iptables -t nat -D POSTROUTING -o %s -j MASQUERADE || true\\n' "$IFACE"
  fi
  printf '\\n[Peer]\\n'
  printf 'PublicKey = %s\\n' "$NX_CLIENT_PUBLIC_KEY"
  printf 'AllowedIPs = %s\\n' "$NX_CLIENT_ALLOWED_IPS"
} > /etc/wireguard/wg0.conf
chmod 600 /etc/wireguard/wg0.conf
if [ "$NX_MASQUERADE" = "true" ]; then
  printf 'net.ipv4.ip_forward=1\\n' > /etc/sysctl.d/99-nx-wireguard.conf
  sysctl -q -p /etc/sysctl.d/99-nx-wireguard.conf || sysctl -w net.ipv4.ip_forward=1 >/dev/null
else
  rm -f /etc/sysctl.d/99-nx-wireguard.conf
fi
systemctl enable wg-quick@wg0
systemctl restart wg-quick@wg0
sleep 1
wg show wg0
echo "Clé publique du serveur WireGuard : $SERVER_PUBLIC"
echo "Interface de sortie NAT : \${IFACE:-aucune}"
`,
        verify: `systemctl is-active --quiet wg-quick@wg0 && wg show wg0 | grep 'interface: wg0' >/dev/null && test "$(wg show wg0 listen-port)" = "$NX_LISTEN_PORT" && stat -c '%a' /etc/wireguard/wg0.conf | grep -qx 600 && echo "Interface wg0 active"`
      }
    ]

    return {
      steps,
      meta: {
        units: ['wg-quick@wg0'],
        uninstallable: true,
        result: {
          version: 'distro',
          notes: [
            `Écoute UDP ${port} sur le VPS. Ouvrez le port UDP ${port} dans le pare-feu ou chez votre hébergeur (aucune règle de pare-feu n’est modifiée automatiquement).`,
            'Clé privée du serveur : /etc/wireguard/server_private.key (0600). Clé publique du serveur : affichée dans les journaux de l’étape de configuration ou via « wg show wg0 public-key ».',
            'Configuration client (à créer sur votre appareil avec wg genkey) : [Interface] PrivateKey = <clé privée client>, Address = ' + allowedIps.split('/')[0] + '/32 ; [Peer] PublicKey = <clé publique du serveur>, Endpoint = ' + ctx.vps.host + ':' + port + ', AllowedIPs = 0.0.0.0/0.',
            masquerade
              ? 'Routage NAT activé (net.ipv4.ip_forward=1 et masquerade iptables) : le client peut atteindre Internet et le réseau du VPS via le tunnel.'
              : 'Routage NAT désactivé : seul le trafic vers l’adresse du tunnel est acheminé.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.listen_port || '51820')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 51820
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active wg-quick@wg0 2>/dev/null || true)"; echo "WG=$(wg show wg0 2>/dev/null | tr '\\n' ' ' || true)"; echo "LISTEN=$(wg show wg0 listen-port 2>/dev/null || true)"; echo "PEERS=$(wg show wg0 peers 2>/dev/null | grep -c . || true)"; echo "CONF=$(stat -c '%a' /etc/wireguard/wg0.conf 2>/dev/null || true)"; echo "KEY=$(stat -c '%a' /etc/wireguard/server_private.key 2>/dev/null || true)"; echo "VERSION=$(wg --version 2>/dev/null | head -n1 || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const ifaceOk = /interface: wg0/.test(vals.WG ?? '')
    const checks = [
      { label: 'Service wg-quick@wg0 actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Interface wg0 présente', status: ifaceOk ? ('ok' as const) : ('error' as const), detail: ifaceOk ? 'wg0' : 'Interface absente' },
      { label: `Port UDP ${port}`, status: vals.LISTEN === String(port) ? ('ok' as const) : ('error' as const), detail: vals.LISTEN || 'Inconnu' },
      { label: 'Pair configuré', status: Number(vals.PEERS) >= 1 ? ('ok' as const) : ('error' as const), detail: `${vals.PEERS ?? 0} pair(s)` },
      {
        label: 'Clés et configuration protégées (0600)',
        status: vals.CONF === '600' && vals.KEY === '600' ? ('ok' as const) : ('error' as const),
        detail: `wg0.conf ${vals.CONF || '?'} / server_private.key ${vals.KEY || '?'}`
      }
    ]
    const rawVer = (vals.VERSION ?? '').replace(/^wireguard-tools\s+/i, '')
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: rawVer || undefined }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.listen_port || '51820'
    const address = (ctx.params.address || '10.8.0.1/24').split('/')[0]
    return {
      version: verify?.version ?? 'distro',
      notes: [
        `Serveur WireGuard actif (UDP ${port}, adresse tunnel ${address}).`,
        'Clé publique du serveur : visible dans les journaux d’installation ou avec « wg show wg0 public-key ».',
        'Ouvrez le port UDP dans le pare-feu du VPS si nécessaire (aucune règle de pare-feu n’est modifiée automatiquement).'
      ]
    }
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation de WireGuard (interface wg0)',
        description: 'Arrête et supprime l’interface wg0, la configuration, les clés et le réglage sysctl dédié. Les paquets et le routage global ne sont pas modifiés.',
        script: `systemctl disable --now wg-quick@wg0 >/dev/null 2>&1 || true
wg-quick down wg0 >/dev/null 2>&1 || true
rm -f /etc/wireguard/wg0.conf /etc/wireguard/server_private.key /etc/sysctl.d/99-nx-wireguard.conf
rmdir /etc/wireguard 2>/dev/null || true
echo "Interface WireGuard wg0 supprimée."
`,
        verify: '! systemctl is-active --quiet wg-quick@wg0 2>/dev/null && test ! -e /etc/wireguard/wg0.conf && echo "WireGuard retiré"'
      }
    ]
  }
}

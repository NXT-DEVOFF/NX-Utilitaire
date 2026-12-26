import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, dockerInstallStep, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { githubReleases } from '../../src/main/updates/versionService'
import { validateUrl } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'panel_url',
    label: 'Adresse du Panel Pterodactyl',
    type: 'url',
    required: true,
    group: 'general',
    placeholder: 'https://panel.mondomaine.fr',
    help: 'URL complète du panel, avec http:// ou https://.'
  },
  {
    key: 'node_id',
    label: 'ID du nœud',
    type: 'text',
    required: true,
    group: 'general',
    validate: 'numeric',
    placeholder: '1',
    help: 'Utilisez l’assistant « Créer le nœud dans le panel » à l’étape précédente, ou créez le nœud dans le panel (Admin → Nodes) : l’ID est affiché en haut de la fiche du nœud.'
  },
  {
    key: 'deploy_token',
    label: 'Clé Application API pour Wings',
    type: 'password',
    secret: true,
    required: true,
    group: 'access',
    help: 'Clé Application API du panel (ptla_…, Admin → Application API, droits lecture et écriture sur Nodes) ou jeton du bouton « Generate Token » de l’onglet Configuration du nœud. Wings s’en sert pour récupérer la configuration du nœud ; NX-UTILITAIRE n’invente jamais cette clé.'
  },
  {
    key: 'docker_network',
    label: 'Réseau Docker supplémentaire (facultatif)',
    type: 'text',
    group: 'advanced',
    placeholder: 'pterodactyl_nw',
    help: 'Nom d’un réseau Docker bridge à créer s’il n’existe pas. Le domaine, les ports et le SSL du nœud sont définis dans le panel et appliqués par Wings via la configuration du nœud.'
  }
]

const NETWORK_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,40}$/

export const wingsInstaller: InstallerModule = {
  id: 'wings',
  softwareId: 'wings',
  name: 'Pterodactyl Wings',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    const releases = await githubReleases('pterodactyl/wings', 5)
    return releases.map((r) => ({ value: r.tag, label: r.tag, detail: r.publishedAt ? `Publiée le ${r.publishedAt.slice(0, 10)}` : undefined }))
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 1024,
      minDiskGb: 4,
      systemd: true
    })
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) checks.push(check('Version Wings', false, `Version invalide : ${ctx.version}`))
    const eu = validateUrl(p.panel_url ?? '')
    checks.push(check('Adresse du Panel', !eu, eu ?? p.panel_url))
    checks.push(check('ID du nœud', /^\d{1,10}$/.test(p.node_id ?? ''), /^\d{1,10}$/.test(p.node_id ?? '') ? `Nœud ${p.node_id}` : 'ID numérique requis.'))
    checks.push(check('Clé Application API', Boolean(p.deploy_token && p.deploy_token.length >= 10), p.deploy_token ? 'Clé fournie' : 'La clé Application API du panel est requise (droits lecture et écriture sur Nodes).'))
    if (p.docker_network) {
      checks.push(check('Réseau Docker', NETWORK_RE.test(p.docker_network), NETWORK_RE.test(p.docker_network) ? p.docker_network : 'Nom de réseau invalide.'))
    }
    if (p.panel_url && /^http:\/\//i.test(p.panel_url)) {
      checks.push({ label: 'Sécurité du Panel', status: 'warn', detail: 'Le panel est en HTTP. Utilisez HTTPS en production.' })
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) throw new Error('Version Wings invalide.')
    if (validateUrl(p.panel_url ?? '')) throw new Error('Adresse du Panel invalide.')
    if (!/^\d{1,10}$/.test(p.node_id ?? '')) throw new Error('ID de nœud invalide.')
    if (!p.deploy_token) throw new Error('Clé Application API pour Wings requise.')
    if (p.docker_network && !NETWORK_RE.test(p.docker_network)) throw new Error('Nom de réseau Docker invalide.')
    const networkStep = p.docker_network
      ? `if ! docker network inspect "$NX_DOCKER_NETWORK" >/dev/null 2>&1; then
  docker network create --driver bridge "$NX_DOCKER_NETWORK"
fi
docker network inspect "$NX_DOCKER_NETWORK" --format '{{.Name}} {{.Driver}}'
`
      : ''
    return {
      steps: [
        dockerInstallStep(),
        {
          id: 'install_wings',
          title: 'Installation du binaire Wings officiel et du service systemd',
          description: 'Release GitHub officielle pterodactyl/wings',
          script: `ARCH=$(uname -m)
if [ "$ARCH" = "x86_64" ]; then WARCH=amd64; elif [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then WARCH=arm64; else echo "Architecture non prise en charge : $ARCH" >&2; exit 1; fi
mkdir -p /etc/pterodactyl
curl -fsSL -o /usr/local/bin/wings "https://github.com/pterodactyl/wings/releases/download/\${NX_VERSION}/wings_linux_\${WARCH}"
chmod 755 /usr/local/bin/wings
cat > /etc/systemd/system/wings.service <<'NXUNIT'
[Unit]
Description=Pterodactyl Wings Daemon
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
User=root
WorkingDirectory=/etc/pterodactyl
LimitNOFILE=4096
PIDFile=/var/run/wings/daemon.pid
ExecStart=/usr/local/bin/wings
Restart=on-failure
StartLimitInterval=180
StartLimitBurst=30
RestartSec=5s

[Install]
WantedBy=multi-user.target
NXUNIT
systemctl daemon-reload
if ! /usr/local/bin/wings version | grep -q "^wings v"; then
  echo "Binaire Wings invalide : la commande « wings version » a échoué." >&2
  exit 1
fi
`,
          verify: 'test -x /usr/local/bin/wings && /usr/local/bin/wings version | grep -q "^wings v" && test -f /etc/systemd/system/wings.service'
        },
        {
          id: 'configure',
          title: 'Configuration du nœud via la clé Application API',
          description: 'Commande officielle « wings configure »',
          script: `if ! /usr/local/bin/wings configure --panel-url "$NX_PANEL_URL" --token "$NX_DEPLOY_TOKEN" --node "$NX_NODE_ID" --config-path /etc/pterodactyl/config.yml --override </dev/null; then
  echo "Échec de « wings configure ». Vérifiez l’adresse du panel, l’ID du nœud et la clé Application API (droits lecture et écriture sur Nodes, ou jeton « Generate Token » du nœud)." >&2
  exit 1
fi
chmod 600 /etc/pterodactyl/config.yml
test -s /etc/pterodactyl/config.yml
${networkStep}echo "Configuration du nœud écrite dans /etc/pterodactyl/config.yml"
`,
          verify: 'test -s /etc/pterodactyl/config.yml && grep -q "^uuid:" /etc/pterodactyl/config.yml && echo "Fichier de configuration présent"'
        },
        {
          id: 'start',
          title: 'Démarrage du service Wings',
          script: `systemctl enable wings.service
systemctl restart wings.service
sleep 4
if ! systemctl is-active --quiet wings.service; then
  echo "Wings n'a pas démarré. Dernières lignes du journal :" >&2
  journalctl -u wings.service -n 30 --no-pager >&2 || true
  exit 1
fi
systemctl is-active wings.service
`,
          verify: 'systemctl is-active --quiet wings.service && echo "Wings actif"'
        },
        {
          id: 'verify',
          title: 'Vérification de Wings',
          script: `systemctl is-active --quiet wings.service
/usr/local/bin/wings version
test -s /etc/pterodactyl/config.yml && echo "Config: OK"
systemctl show wings.service -p ActiveEnterTimestamp --value
echo "Vérifiez dans le panel que le nœud est en ligne (voyant vert)."
`
        }
      ],
      meta: {
        units: ['docker', 'wings'],
        uninstallable: true,
        result: {
          notes: [
            'Le domaine, les ports et le certificat SSL du nœud proviennent de la configuration du panel (récupérée avec la clé Application API).',
            'Wings démarre un serveur API sur le port défini dans le panel (8080 par défaut). Vérifiez que le nœud passe en ligne dans le panel.',
            'Docker a été installé ou vérifié sur ce VPS.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active wings.service 2>/dev/null || true)"; echo "VERSION=$(/usr/local/bin/wings version 2>/dev/null | head -n 1 || true)"; echo "CONFIG=$(test -s /etc/pterodactyl/config.yml && echo ok || echo absent)"; echo "DOCKER=$(systemctl is-active docker 2>/dev/null || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Service wings actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Binaire Wings', status: vals.VERSION ? ('ok' as const) : ('error' as const), detail: vals.VERSION },
      { label: 'Configuration du nœud', status: vals.CONFIG === 'ok' ? ('ok' as const) : ('error' as const) },
      { label: 'Service Docker actif', status: vals.DOCKER === 'active' ? ('ok' as const) : ('error' as const), detail: vals.DOCKER }
    ]
    // Port API : informatif, il dépend de la configuration du nœud dans le panel.
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    return {
      version: verify?.version ?? ctx.version,
      notes: [
        `Panel : ${ctx.params.panel_url} — nœud ${ctx.params.node_id}`,
        'Vérifiez dans le panel que le nœud est en ligne (voyant vert). Si Wings ne se connecte pas, contrôlez le domaine, le port et le SSL définis dans le panel.',
        ctx.params.docker_network ? `Réseau Docker : ${ctx.params.docker_network}` : 'Réseau Docker : configuration par défaut de Wings.'
      ]
    }
  },

  async update(ctx: InstallerContext): Promise<PlanStep[]> {
    const version = ctx.version
    if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error('Version Wings invalide.')
    return [
      {
        id: 'update',
        title: `Mise à jour de Wings vers ${version}`,
        description: 'Télécharge le binaire officiel, le valide, remplace /usr/local/bin/wings puis redémarre le service. La configuration du nœud et les données des serveurs sont conservées.',
        env: { NX_VERSION: version },
        script: `test -s /etc/pterodactyl/config.yml
ARCH=$(uname -m)
if [ "$ARCH" = "x86_64" ]; then WARCH=amd64; elif [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then WARCH=arm64; else echo "Architecture non prise en charge : $ARCH" >&2; exit 1; fi
TMP=$(mktemp /tmp/nx-wings-update.XXXXXX)
if ! curl -fsSL -o "$TMP" "https://github.com/pterodactyl/wings/releases/download/\${NX_VERSION}/wings_linux_\${WARCH}"; then
  rm -f "$TMP"
  echo "Téléchargement de Wings échoué." >&2
  exit 1
fi
chmod 755 "$TMP"
if ! "$TMP" version | grep -q "^wings v"; then
  rm -f "$TMP"
  echo "Binaire Wings invalide." >&2
  exit 1
fi
OLD=/usr/local/bin/wings.nx-old
rm -f "$OLD"
if [ -f /usr/local/bin/wings ]; then mv /usr/local/bin/wings "$OLD"; fi
mv -f "$TMP" /usr/local/bin/wings
restore_wings() {
  journalctl -u wings.service -n 30 --no-pager >&2 || true
  if [ -f "$OLD" ]; then
    mv -f "$OLD" /usr/local/bin/wings
    systemctl restart wings.service >/dev/null 2>&1 || true
    echo "Wings n’a pas redémarré : ancien binaire restauré." >&2
  else
    echo "Wings n’a pas redémarré." >&2
  fi
}
if ! systemctl restart wings.service; then restore_wings; exit 1; fi
sleep 4
if ! systemctl is-active --quiet wings.service; then restore_wings; exit 1; fi
rm -f "$OLD"
echo "Wings \${NX_VERSION} installé."
`,
        verify: '/usr/local/bin/wings version | grep -q "^wings v" && systemctl is-active --quiet wings.service && test -s /etc/pterodactyl/config.yml && echo "Wings opérationnel"'
      }
    ]
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation de Wings',
        description: 'Retire le service, le binaire et la configuration du nœud. Docker et les données des serveurs (/var/lib/pterodactyl) sont conservés.',
        script: `systemctl disable --now wings.service >/dev/null 2>&1 || true
rm -f /etc/systemd/system/wings.service /usr/local/bin/wings
rm -rf /etc/pterodactyl
systemctl daemon-reload
echo "Wings désinstallé (Docker et les volumes des serveurs sont conservés)."
`,
        verify: '! systemctl is-active --quiet wings.service 2>/dev/null && test ! -e /usr/local/bin/wings && test ! -e /etc/systemd/system/wings.service && echo "Wings retiré"'
      }
    ]
  }
}

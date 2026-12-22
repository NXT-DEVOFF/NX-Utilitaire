import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { validatePort } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'port',
    label: 'Port HTTP d’Apache',
    type: 'number',
    default: '80',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Le port 80 doit être libre (Nginx ou un autre serveur ne doit pas déjà l’utiliser).'
  }
]

export const apacheInstaller: InstallerModule = {
  id: 'apache',
  softwareId: 'apache',
  name: 'Apache',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      { value: 'distro', label: 'Paquet apache2 des dépôts officiels Ubuntu / Debian', detail: 'Apache HTTP Server 2.4 maintenu par l’éditeur du système' }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const port = Number(ctx.params.port || '80')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      minVersions: { ubuntu: '20.04', debian: '11' },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const port = Number(ctx.params.port || '80')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const steps: PlanStep[] = [
      {
        id: 'install',
        title: 'Installation d’Apache HTTP Server',
        description: 'Paquet officiel apache2 (dépôts Ubuntu / Debian), hôte virtuel dédié /srv/nx-apache et port d’écoute',
        script: `apt-get update -y
apt-get install -y apache2 curl
if [ "$NX_PORT" != "80" ]; then
  if [ -f /etc/apache2/ports.conf ]; then
    sed -i -E "s|^Listen[[:space:]]+80$|Listen $NX_PORT|" /etc/apache2/ports.conf
  fi
fi
mkdir -p /srv/nx-apache
if [ ! -f /srv/nx-apache/index.html ]; then
  printf '%s\\n' '<!doctype html>' '<html lang="fr"><head><meta charset="utf-8"><title>Apache — NX-UTILITAIRE</title></head>' '<body><h1>Apache fonctionne</h1><p>Serveur Apache HTTP Server installé par NX-UTILITAIRE.</p></body></html>' > /srv/nx-apache/index.html
fi
chmod 755 /srv/nx-apache
chmod 644 /srv/nx-apache/index.html
printf '<VirtualHost *:%s>\\n  ServerName localhost\\n  DocumentRoot /srv/nx-apache\\n  <Directory /srv/nx-apache>\\n    Options -Indexes\\n    AllowOverride None\\n    Require all granted\\n  </Directory>\\n</VirtualHost>\\n' "$NX_PORT" > /etc/apache2/sites-available/nx-apache.conf
a2dissite 000-default >/dev/null 2>&1 || true
a2ensite nx-apache >/dev/null
apache2ctl -t
systemctl enable apache2
systemctl restart apache2
systemctl is-active --quiet apache2
echo "Apache HTTP Server installé (port $NX_PORT)."
`,
        verify: 'apache2ctl -t 2>&1 | grep "Syntax OK" >/dev/null && systemctl is-active --quiet apache2 && apache2 -v | sed -n "1p"'
      },
      {
        id: 'verify',
        title: 'Vérification du service et de la page Apache',
        script: `systemctl is-active --quiet apache2
OK=0
CODE=000
for i in $(seq 1 20); do
  CODE=$(curl -s -o /tmp/nx-apache-check.html -w '%{http_code}' --max-time 10 "http://127.0.0.1:$NX_PORT/" || true)
  if [ "$CODE" = "200" ] && grep -qi 'apache' /tmp/nx-apache-check.html 2>/dev/null; then OK=1; break; fi
  sleep 2
done
rm -f /tmp/nx-apache-check.html
if [ "$OK" != "1" ]; then echo "Apache ne répond pas correctement sur le port $NX_PORT (dernier code : $CODE)." >&2; exit 1; fi
echo "Apache répond sur le port $NX_PORT."
`,
        verify: 'echo "Apache opérationnel"'
      }
    ]
    return {
      steps,
      meta: {
        units: ['apache2'],
        uninstallable: true,
        result: {
          url: `http://${ctx.vps.host}:${port}`,
          adminUrl: `http://${ctx.vps.host}:${port}`,
          version: 'distro',
          notes: [
            `Page Apache servie sur le port ${port} depuis /srv/nx-apache (hôte virtuel nx-apache).`,
            'Fichiers de configuration : /etc/apache2/sites-available/nx-apache.conf ; le site 000-default est désactivé.',
            'Le pare-feu du VPS n’a pas été modifié.',
            'Nginx et Apache ne peuvent pas écouter sur le même port : arrêtez l’un ou choisissez un autre port.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '80')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 80
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active apache2 2>/dev/null || true)"; echo "TEST=$(apache2ctl -t 2>&1 | tr '\\n' ' ' || true)"; echo "VERSION=$(apache2 -v 2>/dev/null | head -n1 || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:${port}/ || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = vals.HTTP === '200'
    const checks = [
      { label: 'Service apache2 actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Configuration valide', status: /Syntax OK/.test(vals.TEST ?? '') ? ('ok' as const) : ('error' as const), detail: vals.TEST },
      { label: `Réponse HTTP locale (port ${port})`, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    const version = (vals.VERSION ?? '').match(/Apache\/([0-9.]+)/)?.[1]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: version ?? ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.port || '80'
    return {
      url: `http://${ctx.vps.host}:${port}`,
      adminUrl: `http://${ctx.vps.host}:${port}`,
      version: verify?.version ?? 'distro',
      notes: [`Apache sert la page /srv/nx-apache sur le port ${port}.`, 'Le pare-feu du VPS n’a pas été modifié.']
    }
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation d’Apache',
        description: 'Retire le site nx-apache, arrête le service et supprime les paquets Apache.',
        script: `a2dissite nx-apache >/dev/null 2>&1 || true
rm -f /etc/apache2/sites-available/nx-apache.conf
systemctl disable --now apache2 >/dev/null 2>&1 || true
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get remove -y apache2 apache2-bin apache2-data >/dev/null 2>&1 || apt-get remove -y apache2
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
rm -rf /srv/nx-apache
echo "Apache désinstallé (la configuration /etc/apache2 est conservée)."
`,
        verify: '! systemctl is-active --quiet apache2 2>/dev/null && ! command -v apache2 >/dev/null 2>&1 && echo "Apache retiré"'
      }
    ]
  }
}

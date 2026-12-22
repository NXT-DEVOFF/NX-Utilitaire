import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'

export const nginxInstaller: InstallerModule = {
  id: 'nginx',
  softwareId: 'nginx',
  name: 'Nginx',
  fields: [],

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [{ value: 'distro', label: 'Dépôts officiels de la distribution', detail: 'Version maintenue par l’éditeur du système' }]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 256,
      minDiskGb: 1,
      systemd: true
    })
    if (!facts.listeningPorts.includes(80)) checks.push({ label: 'Port 80', status: 'ok', detail: 'Disponible' })
    else checks.push({ label: 'Port 80', status: 'warn', detail: 'Déjà utilisé : Nginx peut cohabiter si c’est déjà lui, sinon vérifiez les conflits.' })
    return makePreflight(checks)
  },

  generatePlan(_ctx: InstallerContext): PlanResult {
    return {
      steps: [
        {
          id: 'install',
          title: 'Installation de Nginx',
          script: `if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y nginx
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y nginx
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
nginx -t
systemctl enable --now nginx
`,
          verify: `nginx -t && systemctl is-active --quiet nginx && curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1/ | grep -Eq '^(200|301|302|403|404)$' && echo "Nginx répond"`
        }
      ],
      meta: { units: ['nginx'], uninstallable: true }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active nginx 2>/dev/null || true)"; echo "TEST=$(nginx -t 2>&1 | tr '\\n' ' ' || true)"; echo "VERSION=$(nginx -v 2>&1 || true)"; echo "HTTP=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1/ || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const httpOk = /^(200|301|302|403|404)$/.test(vals.HTTP ?? '')
    const checks = [
      { label: 'Service nginx actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Configuration valide', status: /successful/.test(vals.TEST ?? '') ? ('ok' as const) : ('error' as const), detail: vals.TEST },
      { label: 'Réponse HTTP locale', status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` }
    ]
    const version = (vals.VERSION ?? '').replace(/^nginx version:\s*/i, '').replace(/^nginx\//, '').split(' ')[0] || undefined
    return { ok: checks.every((c) => c.status === 'ok'), checks, version }
  },

  getResultSummary(_ctx: InstallerContext, verify?: VerifyResult) {
    return {
      version: verify?.version,
      notes: ['Nginx est actif. La page par défaut est servie sur le port 80.', 'Le pare-feu du VPS n’a pas été modifié.']
    }
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation de Nginx',
        description: 'Refuse si d’autres services NX-UTILITAIRE utilisent Nginx (phpMyAdmin, Adminer, Pterodactyl ou proxy de domaine).',
        script: `for f in /etc/nginx/sites-enabled/nx-*.conf /etc/nginx/sites-enabled/pterodactyl.conf /etc/nginx/conf.d/nx-*.conf /etc/nginx/conf.d/pterodactyl.conf; do
  if [ -e "$f" ]; then
    echo "D’autres services NX-UTILITAIRE utilisent Nginx ($f). Désinstallez-les d’abord." >&2
    exit 1
  fi
done
systemctl disable --now nginx >/dev/null 2>&1 || true
if command -v apt-get >/dev/null 2>&1; then
  PKGS=$(dpkg -l 'nginx*' 2>/dev/null | awk '/^ii/{print $2}' | tr '\n' ' ')
  if [ -n "$PKGS" ]; then
    DEBIAN_FRONTEND=noninteractive apt-get remove -y $PKGS >/dev/null 2>&1 || apt-get remove -y $PKGS
  fi
elif command -v dnf >/dev/null 2>&1; then
  dnf remove -y nginx
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
echo "Nginx désinstallé (les fichiers de configuration /etc/nginx sont conservés)."
`,
        verify: '! systemctl is-active --quiet nginx 2>/dev/null && ! command -v nginx >/dev/null 2>&1 && echo "Nginx retiré"'
      }
    ]
  }
}

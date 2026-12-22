import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { validateSqlPassword } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'redis_password',
    label: 'Mot de passe Redis (facultatif)',
    type: 'password',
    secret: true,
    group: 'access',
    validate: 'sql_password',
    help: 'Si renseigné, Redis exige ce mot de passe (requirepass). Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).'
  }
]

export const redisInstaller: InstallerModule = {
  id: 'redis',
  softwareId: 'redis',
  name: 'Redis',
  fields,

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
    if (ctx.params.redis_password) {
      const e = validateSqlPassword(ctx.params.redis_password)
      if (e) checks.push({ label: 'Mot de passe Redis', status: 'error', detail: e })
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const password = ctx.params.redis_password ?? ''
    if (password && validateSqlPassword(password)) throw new Error(validateSqlPassword(password) ?? '')
    return {
      steps: [
        {
          id: 'install',
          title: 'Installation de Redis',
          script: `if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y redis-server
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y redis
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
CONF=""
for f in /etc/redis/redis.conf /etc/redis.conf; do
  if [ -f "$f" ]; then CONF="$f"; break; fi
done
if [ -n "$NX_REDIS_PASSWORD" ]; then
  if [ -z "$CONF" ]; then echo "Fichier de configuration Redis introuvable." >&2; exit 1; fi
  if grep -q '^requirepass ' "$CONF"; then
    sed -i "s|^requirepass .*|requirepass $NX_REDIS_PASSWORD|" "$CONF"
  elif grep -q '^# requirepass' "$CONF"; then
    sed -i "s|^# requirepass.*|requirepass $NX_REDIS_PASSWORD|" "$CONF"
  else
    echo "requirepass $NX_REDIS_PASSWORD" >> "$CONF"
  fi
fi
systemctl enable --now redis-server
systemctl restart redis-server
`,
          verify: `if [ -n "$NX_REDIS_PASSWORD" ]; then REDISCLI_AUTH="$NX_REDIS_PASSWORD" redis-cli ping | grep -q PONG; else redis-cli ping | grep -q PONG; fi`
        }
      ],
      meta: { units: ['redis-server'], uninstallable: true }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    // Independent of NX_* variables: the password, if any, is read from the
    // Redis configuration written during installation and never printed.
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active redis-server 2>/dev/null || true)"
CONF=""
for f in /etc/redis/redis.conf /etc/redis.conf; do if [ -f "$f" ]; then CONF="$f"; break; fi; done
PASS=""
if [ -n "$CONF" ]; then PASS=$(awk '/^[[:space:]]*requirepass /{print $2; exit}' "$CONF" 2>/dev/null || true); fi
if [ -n "$PASS" ]; then PING=$(REDISCLI_AUTH="$PASS" redis-cli ping 2>/dev/null || true); else PING=$(redis-cli ping 2>/dev/null || true); fi
echo "PING=$PING"
echo "AUTH=$(if [ -n "$PASS" ]; then echo yes; else echo no; fi)"
echo "VERSION=$(redis-server --version 2>/dev/null | sed 's/.*v=\\([^ ]*\\).*/\\1/')"
`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Service redis-server actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Réponse PING', status: vals.PING === 'PONG' ? ('ok' as const) : ('error' as const), detail: vals.PING },
      { label: 'Mot de passe (requirepass)', status: 'ok' as const, detail: vals.AUTH === 'yes' ? 'Configuré dans redis.conf' : 'Aucun (accès local uniquement)' }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: vals.VERSION || undefined }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    return {
      version: verify?.version,
      notes: [
        ctx.params.redis_password ? 'Mot de passe Redis (requirepass) configuré.' : 'Aucun mot de passe Redis configuré (accès local uniquement).',
        'Redis écoute sur 127.0.0.1:6379.'
      ]
    }
  },

  async uninstall() {
    return [
      {
        id: 'uninstall',
        title: 'Désinstallation de Redis',
        description: 'Refuse si Pterodactyl est installé sur ce VPS (Redis fait partie de ses dépendances).',
        script: `if [ -f /var/www/pterodactyl/artisan ]; then
  echo "Pterodactyl utilise Redis sur ce VPS. Désinstallez Pterodactyl d’abord." >&2
  exit 1
fi
systemctl disable --now redis-server >/dev/null 2>&1 || true
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get remove -y redis-server redis-tools >/dev/null 2>&1 || apt-get remove -y redis-server
elif command -v dnf >/dev/null 2>&1; then
  dnf remove -y redis
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
echo "Redis désinstallé (données et configuration conservées)."
`,
        verify: '! systemctl is-active --quiet redis-server 2>/dev/null && ! command -v redis-server >/dev/null 2>&1 && echo "Redis retiré"'
      }
    ]
  }
}

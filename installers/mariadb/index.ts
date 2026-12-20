import type { InstallerContext, InstallerModule, PlanResult } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { validateSqlIdentifier, validateSqlPassword } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'db_name',
    label: 'Nom de la base à créer',
    type: 'text',
    group: 'database',
    placeholder: 'app_db',
    help: 'Facultatif. Si renseigné, un utilisateur et un mot de passe sont requis. Minuscules, chiffres et _ uniquement (sans commencer par un chiffre).',
    validate: 'sql_identifier'
  },
  {
    key: 'db_user',
    label: 'Utilisateur SQL à créer',
    type: 'text',
    group: 'database',
    placeholder: 'app_user',
    validate: 'sql_identifier'
  },
  {
    key: 'db_password',
    label: 'Mot de passe de l’utilisateur SQL',
    type: 'password',
    secret: true,
    group: 'database',
    validate: 'sql_password',
    help: 'Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).'
  }
]

export const mariadbInstaller: InstallerModule = {
  id: 'mariadb',
  softwareId: 'mariadb',
  name: 'MariaDB',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [{ value: 'distro', label: 'Dépôts officiels de la distribution', detail: 'Version maintenue par l’éditeur du système' }]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      recRamMb: 1024,
      minDiskGb: 2,
      systemd: true
    })
    const p = ctx.params
    const partial = Boolean(p.db_name) !== Boolean(p.db_user) || Boolean(p.db_name) !== Boolean(p.db_password)
    if (partial) {
      checks.push({ label: 'Création de base', status: 'error', detail: 'Renseignez le nom de la base, l’utilisateur ET le mot de passe, ou laissez les trois vides.' })
    } else if (p.db_name) {
      const e1 = validateSqlIdentifier(p.db_name) ?? validateSqlIdentifier(p.db_user) ?? validateSqlPassword(p.db_password ?? '')
      checks.push({ label: 'Création de base', status: e1 ? 'error' : 'ok', detail: e1 ?? `Base « ${p.db_name} » et utilisateur « ${p.db_user} »` })
    }
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const partial = Boolean(p.db_name) !== Boolean(p.db_user) || Boolean(p.db_name) !== Boolean(p.db_password)
    if (partial) throw new Error('Renseignez le nom de la base, l’utilisateur ET le mot de passe, ou laissez les trois vides.')
    const steps = [
      {
        id: 'install',
        title: 'Installation de MariaDB',
        script: `if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y mariadb-server mariadb-client
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y mariadb-server mariadb
else
  echo "Distribution non prise en charge." >&2; exit 1
fi
systemctl enable --now mariadb
systemctl is-active --quiet mariadb
`,
        verify: 'mariadb -N -e "SELECT VERSION();"'
      }
    ]

    if (p.db_name && p.db_user && p.db_password) {
      const e = validateSqlIdentifier(p.db_name) ?? validateSqlIdentifier(p.db_user) ?? validateSqlPassword(p.db_password)
      if (e) throw new Error(e)
      steps.push({
        id: 'database',
        title: 'Création de la base et de l’utilisateur SQL',
        script: `mariadb <<NXSQL
CREATE DATABASE IF NOT EXISTS $NX_DB_NAME CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$NX_DB_USER'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER '$NX_DB_USER'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
CREATE USER IF NOT EXISTS '$NX_DB_USER'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER '$NX_DB_USER'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
GRANT ALL PRIVILEGES ON $NX_DB_NAME.* TO '$NX_DB_USER'@'localhost';
GRANT ALL PRIVILEGES ON $NX_DB_NAME.* TO '$NX_DB_USER'@'127.0.0.1';
FLUSH PRIVILEGES;
NXSQL
echo "Base et utilisateur configurés."
`,
        verify: `mariadb -N -e "SHOW DATABASES LIKE '$NX_DB_NAME';" | grep -qx "$NX_DB_NAME" && echo "Base présente"`
      })
    }

    return {
      steps,
      meta: {
        units: ['mariadb'],
        supportsUpdate: false,
        uninstallable: false,
        result: {
          notes: p.db_name
            ? [`Base « ${p.db_name} » et utilisateur « ${p.db_user} » créés (accès localhost et 127.0.0.1).`, 'MariaDB écoute uniquement en local par défaut.']
            : ['MariaDB est installé et actif. Aucune base n’a été créée.']
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active mariadb 2>/dev/null || true)"; echo "VERSION=$(mariadb -N -e 'SELECT VERSION();' 2>/dev/null || true)"; echo "PORT=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ':3306$' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const checks = [
      { label: 'Service mariadb actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Réponse SQL', status: vals.VERSION ? ('ok' as const) : ('error' as const), detail: vals.VERSION },
      { label: 'Port 3306 en écoute', status: Number(vals.PORT) > 0 ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: vals.VERSION || undefined }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    return {
      version: verify?.version,
      notes: ctx.params.db_name
        ? [`Base : ${ctx.params.db_name} — utilisateur : ${ctx.params.db_user}`, 'MariaDB écoute en local (127.0.0.1:3306).']
        : ['MariaDB est actif sur 127.0.0.1:3306.']
    }
  }
}

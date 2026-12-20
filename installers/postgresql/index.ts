import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { check, collectHost, evaluateHost, makePreflight } from '../../src/main/deployment/installerKit'
import { validatePort, validateSqlIdentifier, validateSqlPassword } from '../../src/shared/validators'

const fields: ParamField[] = [
  {
    key: 'db_name',
    label: 'Nom de la base à créer',
    type: 'text',
    default: 'app_db',
    required: true,
    group: 'database',
    validate: 'sql_identifier',
    help: 'Minuscules, chiffres et _ uniquement (32 caractères max, sans commencer par un chiffre).'
  },
  {
    key: 'db_user',
    label: 'Utilisateur SQL à créer',
    type: 'text',
    default: 'app_user',
    required: true,
    group: 'database',
    validate: 'sql_identifier',
    help: 'Minuscules, chiffres et _ uniquement (32 caractères max, sans commencer par un chiffre).'
  },
  {
    key: 'db_password',
    label: 'Mot de passe de l’utilisateur SQL',
    type: 'password',
    secret: true,
    required: true,
    group: 'database',
    validate: 'sql_password',
    help: 'Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).'
  },
  {
    key: 'port',
    label: 'Port PostgreSQL',
    type: 'number',
    default: '5432',
    min: 1,
    max: 65535,
    group: 'general',
    help: 'Écoute sur 127.0.0.1 par défaut.'
  },
  {
    key: 'expose',
    label: 'Autoriser les connexions distantes',
    type: 'checkbox',
    default: 'false',
    group: 'advanced',
    help: 'Décoché : PostgreSQL n’écoute que sur 127.0.0.1. Coché : listen_addresses = « * » et authentification scram-sha-256 depuis toutes les adresses. Ouvrez ensuite le port dans votre pare-feu.'
  }
]

export const postgresqlInstaller: InstallerModule = {
  id: 'postgresql',
  softwareId: 'postgresql',
  name: 'PostgreSQL',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    return [
      {
        value: 'distro',
        label: 'Dépôts officiels de la distribution',
        detail: 'Version maintenue par l’éditeur du système (PostgreSQL 15 sur Debian 12, 16 sur Ubuntu 24.04)'
      }
    ]
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const port = Number(p.port || '5432')
    const portErr = validatePort(port)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian', 'almalinux', 'rocky', 'fedora'],
      archs: ['x86_64', 'aarch64'],
      minRamMb: 512,
      recRamMb: 1024,
      minDiskGb: 2,
      systemd: true,
      freePorts: portErr ? [] : [port]
    })
    if (portErr) checks.push(check('Port', false, portErr))
    const eName = validateSqlIdentifier(p.db_name ?? '')
    checks.push(check('Nom de la base', !eName, eName ?? p.db_name))
    const eUser = validateSqlIdentifier(p.db_user ?? '')
    checks.push(check('Utilisateur SQL', !eUser, eUser ?? p.db_user))
    const ePass = validateSqlPassword(p.db_password ?? '')
    checks.push(check('Mot de passe SQL', !ePass, ePass ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    const port = Number(p.port || '5432')
    const portErr = validatePort(port)
    if (portErr) throw new Error(portErr)
    const eDb = validateSqlIdentifier(p.db_name ?? '')
    if (eDb) throw new Error(eDb)
    const eUser = validateSqlIdentifier(p.db_user ?? '')
    if (eUser) throw new Error(eUser)
    const ePass = validateSqlPassword(p.db_password ?? '')
    if (ePass) throw new Error(ePass)
    const expose = p.expose === 'true'

    const steps: PlanStep[] = [
      {
        id: 'install',
        title: 'Installation de PostgreSQL',
        description: 'Paquets officiels postgresql et postgresql-contrib de la distribution',
        script: `if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y postgresql postgresql-contrib
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y postgresql postgresql-server postgresql-contrib
  if [ ! -f /var/lib/pgsql/data/PG_VERSION ]; then
    postgresql-setup --initdb
  fi
else
  echo "Distribution non prise en charge." >&2
  exit 1
fi
if [ "$NX_PORT" != "5432" ]; then
  for conf in /etc/postgresql/*/main/postgresql.conf /var/lib/pgsql/data/postgresql.conf; do
    [ -f "$conf" ] || continue
    sed -i -E "s|^#?[[:space:]]*port[[:space:]]*=.*|port = $NX_PORT|" "$conf"
  done
fi
if [ "$NX_EXPOSE" = "true" ]; then
  for conf in /etc/postgresql/*/main/postgresql.conf /var/lib/pgsql/data/postgresql.conf; do
    [ -f "$conf" ] || continue
    sed -i -E "s|^#?[[:space:]]*listen_addresses[[:space:]]*=.*|listen_addresses = '*'|" "$conf"
  done
  for hba in /etc/postgresql/*/main/pg_hba.conf /var/lib/pgsql/data/pg_hba.conf; do
    [ -f "$hba" ] || continue
    if ! grep -q '^host all all 0.0.0.0/0 scram-sha-256' "$hba"; then
      printf 'host all all 0.0.0.0/0 scram-sha-256\\nhost all all ::/0 scram-sha-256\\n' >> "$hba"
    fi
  done
else
  for conf in /etc/postgresql/*/main/postgresql.conf /var/lib/pgsql/data/postgresql.conf; do
    [ -f "$conf" ] || continue
    sed -i -E "s|^#?[[:space:]]*listen_addresses[[:space:]]*=.*|listen_addresses = 'localhost'|" "$conf"
  done
  for hba in /etc/postgresql/*/main/pg_hba.conf /var/lib/pgsql/data/pg_hba.conf; do
    [ -f "$hba" ] || continue
    sed -i -E '/^host all all (0[.]0[.]0[.]0[/]0|::[/]0) scram-sha-256$/d' "$hba"
  done
fi
systemctl enable postgresql
systemctl restart postgresql
systemctl is-active --quiet postgresql
echo "PostgreSQL installé (port $NX_PORT)."
`,
        verify: `systemctl is-active --quiet postgresql && runuser -u postgres -- psql -p "$NX_PORT" -tAc "SELECT version();" | grep 'PostgreSQL' >/dev/null && echo "PostgreSQL répond sur le port $NX_PORT"`
      },
      {
        id: 'database',
        title: 'Création du rôle et de la base de données',
        script: `if runuser -u postgres -- psql -p "$NX_PORT" -tAc "SELECT 1 FROM pg_roles WHERE rolname = '$NX_DB_USER'" | grep -q 1; then
  ROLE_SQL="ALTER ROLE $NX_DB_USER WITH LOGIN PASSWORD '$NX_DB_PASSWORD';"
else
  ROLE_SQL="CREATE ROLE $NX_DB_USER WITH LOGIN PASSWORD '$NX_DB_PASSWORD';"
fi
printf '%s\\n' "$ROLE_SQL" | runuser -u postgres -- psql -p "$NX_PORT" -v ON_ERROR_STOP=1 -q
if ! runuser -u postgres -- psql -p "$NX_PORT" -tAc "SELECT 1 FROM pg_database WHERE datname = '$NX_DB_NAME'" | grep -q 1; then
  runuser -u postgres -- psql -p "$NX_PORT" -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $NX_DB_NAME OWNER $NX_DB_USER;"
fi
echo "Base « $NX_DB_NAME » et rôle « $NX_DB_USER » prêts."
`,
        verify: `runuser -u postgres -- psql -p "$NX_PORT" -tAc "SELECT datname FROM pg_database WHERE datname = '$NX_DB_NAME'" | grep -qx "$NX_DB_NAME" && PGPASSWORD="$NX_DB_PASSWORD" psql -h 127.0.0.1 -p "$NX_PORT" -U "$NX_DB_USER" -d "$NX_DB_NAME" -tAc "SELECT 1;" | grep -qx 1 && echo "Connexion SQL vérifiée"`
      }
    ]

    return {
      steps,
      meta: {
        units: ['postgresql'],
        supportsUpdate: false,
        uninstallable: false,
        result: {
          version: 'distro',
          username: p.db_user,
          notes: [
            `Base « ${p.db_name} » et rôle « ${p.db_user} » créés (mot de passe jamais journalisé).`,
            expose
              ? `PostgreSQL écoute sur toutes les interfaces, port ${port} (authentification scram-sha-256). Ouvrez le port ${port} dans le pare-feu si nécessaire.`
              : `PostgreSQL écoute uniquement en local (127.0.0.1:${port}).`,
            'Le pare-feu du VPS n’a pas été modifié.'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const portNum = Number(ctx.params.port || '5432')
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 5432
    const res = await ctx.exec(
      `echo "ACTIVE=$(systemctl is-active postgresql 2>/dev/null || true)"; echo "VERSION=$(runuser -u postgres -- psql -p ${port} -tAc "SELECT current_setting('server_version');" 2>/dev/null | tr -d '[:space:]' || true)"; echo "LISTEN=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -c ':${port}$' || true)"`
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const versionOk = /^\d+\.\d+/.test(vals.VERSION ?? '')
    const checks = [
      { label: 'Service postgresql actif', status: vals.ACTIVE === 'active' ? ('ok' as const) : ('error' as const), detail: vals.ACTIVE },
      { label: 'Réponse SQL', status: versionOk ? ('ok' as const) : ('error' as const), detail: vals.VERSION || 'Aucune réponse' },
      { label: `Port ${port} en écoute`, status: Number(vals.LISTEN) > 0 ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: versionOk ? vals.VERSION : undefined }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const port = ctx.params.port || '5432'
    const expose = ctx.params.expose === 'true'
    return {
      version: verify?.version ?? 'distro',
      username: ctx.params.db_user,
      notes: [
        `Base : ${ctx.params.db_name} — utilisateur : ${ctx.params.db_user} (mot de passe saisi à l’installation, jamais journalisé).`,
        expose ? `Écoute distante activée sur le port ${port} (scram-sha-256).` : `Écoute locale uniquement (127.0.0.1:${port}).`
      ]
    }
  }
}

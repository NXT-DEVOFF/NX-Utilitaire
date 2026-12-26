import type { InstallerContext, InstallerModule, PlanResult, PlanStep } from '../../src/shared/interfaces/installer'
import type { ParamField, PreflightResult, VerifyResult, VersionOption } from '../../src/shared/types'
import { accessHostPorts, certbotDeleteStep, certbotStep, check, collectHost, evaluateHost, httpCodeSnippet, makePreflight } from '../../src/main/deployment/installerKit'
import { compareVersions, githubReleases } from '../../src/main/updates/versionService'
import { accessModeField, accessUrl, domainField, resolveAccess, sslEmailField, sslField } from '../../src/shared/access'
import { validateAppPassword, validateEmail, validateHost, validateSqlPassword, validateUnixUser } from '../../src/shared/validators'

const fields: ParamField[] = [
  accessModeField('domain', 'Accès par sous-domaine/domaine derrière Nginx, ou accès direct par l’adresse IP du VPS sur le port 80.'),
  domainField('panel.mondomaine.fr', 'Requis en mode sous-domaine : Nginx sert le panel sur le port 80 (et 443 avec HTTPS).'),
  sslField('true'),
  sslEmailField(),
  { key: 'admin_email', label: 'E-mail de l’administrateur', type: 'email', required: true, group: 'access', placeholder: 'admin@mondomaine.fr' },
  { key: 'admin_username', label: 'Nom d’utilisateur administrateur', type: 'text', required: true, group: 'access', validate: 'unix_user', placeholder: 'nxadmin' },
  { key: 'admin_first_name', label: 'Prénom administrateur', type: 'text', required: true, group: 'access', placeholder: 'Alex' },
  { key: 'admin_last_name', label: 'Nom administrateur', type: 'text', required: true, group: 'access', placeholder: 'Martin' },
  { key: 'admin_password', label: 'Mot de passe administrateur', type: 'password', secret: true, required: true, group: 'access', validate: 'app_password', help: '10 caractères minimum, sans espace.' },
  { key: 'db_password', label: 'Mot de passe de l’utilisateur MariaDB « pterodactyl »', type: 'password', secret: true, required: true, group: 'database', validate: 'sql_password', help: 'Lettres, chiffres et . _ @ # % + = : , - (8 caractères minimum).' }
]

const NAME_RE = /^[\p{L} '’-]{1,50}$/u
const PANEL_DIR = '/var/www/pterodactyl'
const PANEL_UNIT = '/etc/systemd/system/pteroq.service'
const PANEL_CRON = '/etc/cron.d/pterodactyl'
const PANEL_NGINX = '/etc/nginx/sites-available/pterodactyl.conf'
const BACKUP_DIR = '/var/backups/nx-utilitaire'
const BACKUP_POINTER = `${BACKUP_DIR}/pterodactyl-panel-last-backup.txt`
const PHP83_PACKAGES =
  'php8.3-cli php8.3-common php8.3-gd php8.3-mysql php8.3-mbstring php8.3-bcmath php8.3-xml php8.3-curl php8.3-zip php8.3-intl php8.3-sqlite3 php8.3-fpm php8.3-opcache php8.3-redis'

interface ParsedPanelVersion {
  raw: string
  version: string
  major: number
}

function parsePanelVersion(value: string | undefined): ParsedPanelVersion | null {
  const raw = (value ?? '').trim()
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(raw)
  if (!m) return null
  return { raw, version: `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`, major: Number(m[1]) }
}

/** Reads Pterodactyl's version from config/app.php (the archive carries the authoritative version). */
function panelConfigVersion(file: string): string {
  return `sed -n "s/.*'version'[[:space:]]*=>[[:space:]]*'\\([^']*\\)'.*/\\1/p" ${file} | head -n 1`
}

function panelWebProbe(access: ReturnType<typeof resolveAccess>): string {
  if (access.mode === 'domain') {
    return access.ssl
      ? `--resolve "${access.domain}:443:127.0.0.1" "https://${access.domain}/"`
      : `-H "Host: ${access.domain}" "http://127.0.0.1/"`
  }
  return '"http://127.0.0.1/"'
}

/** Shell function: adds the signed Sury PHP repository when PHP 8.3 is not in the distribution repositories. */
function suryPhpRepoFunction(): string {
  return `ensure_php83_repo() {
if apt-cache show php8.3-cli >/dev/null 2>&1; then return 0; fi
apt-get update -y
if apt-cache show php8.3-cli >/dev/null 2>&1; then return 0; fi
DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg lsb-release >/dev/null
CODENAME=""
if [ -r /etc/os-release ]; then
  . /etc/os-release
  case "\${ID:-}" in
    ubuntu) CODENAME="\${UBUNTU_CODENAME:-\${VERSION_CODENAME:-}}" ;;
    debian) CODENAME="\${VERSION_CODENAME:-}" ;;
  esac
  if [ -z "$CODENAME" ]; then
    case " \${ID_LIKE:-} " in
      *" ubuntu "*) CODENAME="\${UBUNTU_CODENAME:-\${VERSION_CODENAME:-}}" ;;
      *" debian "*) CODENAME="\${DEBIAN_CODENAME:-\${VERSION_CODENAME:-}}" ;;
      *) CODENAME="\${VERSION_CODENAME:-}" ;;
    esac
  fi
fi
if [ -z "$CODENAME" ] && command -v lsb_release >/dev/null 2>&1; then CODENAME=$(lsb_release -sc); fi
case "$CODENAME" in
  ""|*[!a-z]*) echo "Nom de code Debian/Ubuntu introuvable pour le dépôt PHP 8.3." >&2; return 1 ;;
esac
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://packages.sury.org/php/apt.gpg | gpg --dearmor --yes -o /etc/apt/keyrings/sury-php.gpg
chmod a+r /etc/apt/keyrings/sury-php.gpg
echo "deb [signed-by=/etc/apt/keyrings/sury-php.gpg] https://packages.sury.org/php/ $CODENAME main" > /etc/apt/sources.list.d/sury-php.list
apt-get update -y
if ! apt-cache show php8.3-cli >/dev/null 2>&1; then
  echo "PHP 8.3 indisponible dans le dépôt Sury pour $CODENAME." >&2
  return 1
fi
}
`
}

/** Adds the static /assets/ Nginx location required by Pterodactyl 2.x (idempotent). */
function ensureAssetsBlockSnippet(): string {
  return `if [ -f "${PANEL_NGINX}" ] && ! grep -q 'location ^~ /assets/' "${PANEL_NGINX}"; then
  TMP_NGX=$(mktemp /tmp/nx-ptero-nginx.XXXXXX)
  while IFS= read -r line || [ -n "$line" ]; do
    printf '%s\\n' "$line" >> "$TMP_NGX"
    case "$line" in
      *"root ${PANEL_DIR}/public;"*)
        printf '\\n' >> "$TMP_NGX"
        printf '    location ^~ /assets/ {\\n' >> "$TMP_NGX"
        printf '        location ~ /\\\\. {\\n' >> "$TMP_NGX"
        printf '            deny all;\\n' >> "$TMP_NGX"
        printf '        }\\n\\n' >> "$TMP_NGX"
        printf '        try_files $uri =404;\\n' >> "$TMP_NGX"
        printf '    }\\n' >> "$TMP_NGX"
        ;;
    esac
  done < "${PANEL_NGINX}"
  cat "$TMP_NGX" > "${PANEL_NGINX}"
  rm -f "$TMP_NGX"
  echo "Bloc Nginx /assets/ ajouté."
fi
nginx -t
systemctl reload nginx
`
}

function downloadAndValidateSnippet(): string {
  return `TARGET="\${NX_VERSION#v}"
if [ -z "$TARGET" ]; then
  echo "Version cible manquante." >&2
  exit 1
fi
WORK=$(mktemp -d /tmp/nx-ptero-update.XXXXXX)
mkdir -p "$WORK/new"
cleanup_work() { rm -rf "$WORK"; }
URL="https://github.com/pterodactyl/panel/releases/download/$NX_VERSION/panel.tar.gz"
if ! curl -fsSL --retry 2 --max-time 600 -o "$WORK/panel.tar.gz" "$URL"; then
  cleanup_work
  echo "Téléchargement de Pterodactyl $NX_VERSION échoué." >&2
  exit 1
fi
if ! tar -xzf "$WORK/panel.tar.gz" -C "$WORK/new"; then
  cleanup_work
  echo "Archive Pterodactyl $NX_VERSION illisible." >&2
  exit 1
fi
ARCHIVE_VERSION=$(cd "$WORK/new" && ${panelConfigVersion('config/app.php')})
if [ "$ARCHIVE_VERSION" != "$TARGET" ] || [ ! -f "$WORK/new/artisan" ]; then
  cleanup_work
  echo "Validation de l’archive échouée : version détectée « \${ARCHIVE_VERSION:-inconnue} », version attendue « $TARGET »." >&2
  exit 1
fi
echo "Archive officielle Pterodactyl $ARCHIVE_VERSION validée."
`
}

function buildBackupStep(): PlanStep {
  return {
    id: 'backup',
    title: 'Sauvegarde complète avant mise à jour',
    description: 'Base « panel », fichier .env et fichiers du panel archivés dans /var/backups/nx-utilitaire (accès root uniquement).',
    script: `umask 077
PANEL_DIR="${PANEL_DIR}"
BACKUP_DIR="${BACKUP_DIR}"
BACKUP_POINTER="${BACKUP_POINTER}"
if [ ! -f "$PANEL_DIR/artisan" ] || [ ! -f "$PANEL_DIR/.env" ]; then
  echo "Installation Pterodactyl introuvable dans $PANEL_DIR." >&2
  exit 1
fi
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
STAMP=$(date -u +%Y%m%d-%H%M%S)
ARCHIVE="$BACKUP_DIR/pterodactyl-panel-$STAMP.tar.gz"
STAGE=$(mktemp -d /tmp/nx-ptero-backup.XXXXXX)
cleanup_backup() { rm -rf "$STAGE"; }
if ! mariadb-dump --single-transaction --routines --triggers panel > "$STAGE/panel.sql"; then
  cleanup_backup
  echo "Dump de la base « panel » échoué : mise à jour annulée." >&2
  exit 1
fi
if [ ! -s "$STAGE/panel.sql" ]; then
  cleanup_backup
  echo "Dump de la base « panel » vide : mise à jour annulée." >&2
  exit 1
fi
cp -p "$PANEL_DIR/.env" "$STAGE/panel.env"
chmod 600 "$STAGE/panel.env"
if ! tar -czf "$STAGE/panel-files.tar.gz" -C "$PANEL_DIR" .; then
  cleanup_backup
  echo "Archive des fichiers Pterodactyl échouée : mise à jour annulée." >&2
  exit 1
fi
if ! tar -czf "$ARCHIVE" -C "$STAGE" panel.sql panel.env panel-files.tar.gz; then
  cleanup_backup
  rm -f "$ARCHIVE"
  echo "Création de la sauvegarde échouée : mise à jour annulée." >&2
  exit 1
fi
LIST="$STAGE/list.txt"
if ! tar -tzf "$ARCHIVE" > "$LIST"; then
  cleanup_backup
  rm -f "$ARCHIVE"
  echo "Sauvegarde illisible : mise à jour annulée." >&2
  exit 1
fi
for entry in panel.sql panel.env panel-files.tar.gz; do
  if ! grep -qx "$entry" "$LIST"; then
    cleanup_backup
    rm -f "$ARCHIVE"
    echo "Sauvegarde incomplète (entrée $entry absente) : mise à jour annulée." >&2
    exit 1
  fi
done
cleanup_backup
chmod 600 "$ARCHIVE"
echo "$ARCHIVE" > "$BACKUP_POINTER"
chmod 600 "$BACKUP_POINTER"
echo "Sauvegarde Pterodactyl créée : $ARCHIVE"
`,
    verify: `ARCHIVE=$(cat "${BACKUP_POINTER}" 2>/dev/null || true)
if [ -z "$ARCHIVE" ] || [ ! -s "$ARCHIVE" ]; then
  echo "Sauvegarde Pterodactyl introuvable ou vide." >&2
  exit 1
fi
LIST=$(mktemp /tmp/nx-ptero-backup-list.XXXXXX)
if ! tar -tzf "$ARCHIVE" > "$LIST"; then
  rm -f "$LIST"
  echo "Sauvegarde Pterodactyl illisible." >&2
  exit 1
fi
ok=1
for entry in panel.sql panel.env panel-files.tar.gz; do
  if ! grep -qx "$entry" "$LIST"; then ok=0; fi
done
rm -f "$LIST"
if [ "$ok" != "1" ]; then
  echo "Sauvegarde Pterodactyl incomplète." >&2
  exit 1
fi
echo "Sauvegarde Pterodactyl vérifiée : $ARCHIVE"
`
  }
}

function buildInPlaceUpdateStep(): PlanStep {
  return {
    id: 'update',
    title: 'Mise à jour des fichiers et de la base Pterodactyl',
    description: 'Archive officielle validée, dépendances Composer, migrations et seed, fichiers en place dans /var/www/pterodactyl.',
    script: `PANEL_DIR="${PANEL_DIR}"
TARGET="\${NX_VERSION#v}"
CUR_RAW=$(cd "$PANEL_DIR" && ${panelConfigVersion('config/app.php')})
CUR="\${CUR_RAW#v}"
if [ -z "$CUR" ] || [ "\${CUR%%.*}" != "\${TARGET%%.*}" ]; then
  echo "Version installée introuvable ou branche majeure différente (installée : \${CUR:-inconnue}, cible : $TARGET) : mise à jour sur place refusée." >&2
  exit 1
fi
${downloadAndValidateSnippet()}
if [ ! -f "$WORK/new/composer.lock" ]; then
  cleanup_work
  echo "Fichier composer.lock absent de l’archive : mise à jour annulée." >&2
  exit 1
fi
if ! ( cd "$WORK/new" && COMPOSER_ALLOW_SUPERUSER=1 composer check-platform-reqs --no-dev ); then
  cleanup_work
  echo "Prérequis PHP/Composer non satisfaits pour Pterodactyl $TARGET : panel inchangé." >&2
  exit 1
fi
rm -f "$WORK/new/.env"
cd "$PANEL_DIR"
runuser -u www-data -- php8.3 artisan down --retry=60 >/dev/null 2>&1 || true
systemctl stop pteroq.service >/dev/null 2>&1 || true
fail_rollback() {
  echo "$1" >&2
  BACKUP=$(cat "${BACKUP_POINTER}" 2>/dev/null || true)
  if [ -n "$BACKUP" ] && [ -s "$BACKUP" ]; then
    RST=$(mktemp -d /tmp/nx-ptero-restore.XXXXXX)
    if tar -xzf "$BACKUP" -C "$RST" panel.sql panel-files.tar.gz 2>/dev/null; then
      if tar -xzf "$RST/panel-files.tar.gz" -C "$PANEL_DIR" 2>/dev/null; then
        echo "Fichiers Pterodactyl restaurés depuis la sauvegarde." >&2
      else
        echo "Restauration des fichiers incomplète ; sauvegarde disponible : $BACKUP" >&2
      fi
      if mariadb -e "DROP DATABASE IF EXISTS panel; CREATE DATABASE panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" && mariadb panel < "$RST/panel.sql"; then
        echo "Base « panel » restaurée depuis la sauvegarde." >&2
      else
        echo "Restauration automatique de la base impossible ; sauvegarde disponible : $BACKUP" >&2
      fi
    else
      echo "Sauvegarde illisible ; sauvegarde disponible : $BACKUP" >&2
    fi
    rm -rf "$RST"
  fi
  cd "$PANEL_DIR" || true
  chown -R www-data:www-data "$PANEL_DIR" >/dev/null 2>&1 || true
  chmod -R 775 "$PANEL_DIR/storage" "$PANEL_DIR/bootstrap/cache" >/dev/null 2>&1 || true
  runuser -u www-data -- php8.3 artisan up >/dev/null 2>&1 || true
  systemctl restart php8.3-fpm >/dev/null 2>&1 || true
  systemctl restart pteroq.service >/dev/null 2>&1 || true
  cleanup_work
  exit 1
}
cp -a "$WORK/new/." "$PANEL_DIR/" || fail_rollback "Copie des nouveaux fichiers échouée : version précédente restaurée depuis la sauvegarde."
if ! ( cd "$PANEL_DIR" && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction ); then
  fail_rollback "Installation des dépendances Composer échouée : version précédente restaurée depuis la sauvegarde."
fi
chown -R www-data:www-data "$PANEL_DIR" || fail_rollback "Attribution des fichiers à www-data échouée : version précédente restaurée depuis la sauvegarde."
chmod -R 775 "$PANEL_DIR/storage" "$PANEL_DIR/bootstrap/cache" || fail_rollback "Permissions des dossiers storage et bootstrap/cache échouées : version précédente restaurée depuis la sauvegarde."
runuser -u www-data -- php8.3 artisan view:clear >/dev/null || fail_rollback "Nettoyage des vues échoué : version précédente restaurée depuis la sauvegarde."
runuser -u www-data -- php8.3 artisan config:clear >/dev/null || fail_rollback "Nettoyage de la configuration échoué : version précédente restaurée depuis la sauvegarde."
runuser -u www-data -- php8.3 artisan migrate --seed --force || fail_rollback "Migration de la base échouée : version précédente restaurée depuis la sauvegarde."
runuser -u www-data -- php8.3 artisan queue:restart >/dev/null || fail_rollback "Redémarrage du worker échoué : version précédente restaurée depuis la sauvegarde."
cleanup_work
echo "Fichiers et base Pterodactyl $TARGET prêts ; redémarrage et vérification à l’étape suivante."
`,
    verify: `TARGET="\${NX_VERSION#v}"
ACTUAL=$(cd "${PANEL_DIR}" && ${panelConfigVersion('config/app.php')})
test "\${ACTUAL#v}" = "$TARGET" && echo "Version déployée : $TARGET"
`
  }
}

function buildMajorUpgradeStep(targetMajor: number): PlanStep {
  const newDir = `/var/www/pterodactyl-${targetMajor}.0`
  return {
    id: 'update',
    title: 'Mise à jour majeure Pterodactyl (procédure officielle 1.x → 2.x)',
    description: 'Nouveau répertoire, .env conservé, dépendances Composer, migrations de la base puis bascule des répertoires ; l’ancienne version reste dans /var/www/pterodactyl-1.x.',
    script: `${suryPhpRepoFunction()}PANEL_DIR="${PANEL_DIR}"
NEW_DIR="${newDir}"
OLD_DIR="/var/www/pterodactyl-1.x"
TARGET="\${NX_VERSION#v}"
if ! command -v php8.3 >/dev/null 2>&1; then
  echo "PHP 8.3 requis pour Pterodactyl $TARGET (dépôt Sury sur Debian 12/13). Installez PHP 8.3 puis relancez la mise à jour." >&2
  exit 1
fi
CURRENT_VERSION=$(cd "$PANEL_DIR" && ${panelConfigVersion('config/app.php')})
if ! php8.3 -r 'exit(version_compare($argv[1], "1.12.0", ">=") && version_compare($argv[1], "2.0.0", "<") ? 0 : 1);' "$CURRENT_VERSION"; then
  echo "Version Pterodactyl détectée sur le VPS (\${CURRENT_VERSION:-inconnue}) incompatible : le passage à $TARGET exige Panel 1.12.0 ou plus récent dans la branche 1.x." >&2
  exit 1
fi
${downloadAndValidateSnippet()}
if [ "$NEW_DIR" = "$PANEL_DIR" ]; then
  cleanup_work
  echo "Répertoire cible invalide." >&2
  exit 1
fi
DB_VERSION=$(mariadb -N -B -e "SELECT VERSION();" 2>/dev/null || true)
DB_NUM=$(printf '%s' "$DB_VERSION" | cut -d- -f1)
if ! php8.3 -r 'exit(version_compare($argv[1], "10.11.0", ">=") ? 0 : 1);' "$DB_NUM"; then
  cleanup_work
  echo "MariaDB \${DB_VERSION:-inconnue} trop ancienne : Pterodactyl $TARGET exige MariaDB 10.11 ou plus récent." >&2
  exit 1
fi
PHP83_MODULES=$(php8.3 -m 2>/dev/null || true)
if ! grep -qix intl <<< "$PHP83_MODULES"; then
  ensure_php83_repo || { cleanup_work; echo "Dépôt PHP 8.3 introuvable pour installer php8.3-intl." >&2; exit 1; }
  DEBIAN_FRONTEND=noninteractive apt-get install -y php8.3-intl >/dev/null 2>&1 || true
  PHP83_MODULES=$(php8.3 -m 2>/dev/null || true)
fi
if ! grep -qix intl <<< "$PHP83_MODULES"; then
  cleanup_work
  echo "L’extension PHP intl (php8.3-intl) est requise pour Pterodactyl $TARGET. Installez-la puis relancez la mise à jour." >&2
  exit 1
fi
rm -rf "$NEW_DIR"
mkdir -p "$NEW_DIR"
cp -a "$WORK/new/." "$NEW_DIR/"
cp -p "$PANEL_DIR/.env" "$NEW_DIR/.env"
chmod 640 "$NEW_DIR/.env"
cleanup_work
if ! ( cd "$NEW_DIR" && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction ); then
  rm -rf "$NEW_DIR"
  echo "Installation des dépendances Composer échouée : le panel existant reste intact." >&2
  exit 1
fi
chown -R www-data:www-data "$NEW_DIR"
chmod -R 775 "$NEW_DIR/storage" "$NEW_DIR/bootstrap/cache"
echo "Nouveau répertoire $NEW_DIR prêt (Pterodactyl $TARGET, .env conservé)."
cd "$PANEL_DIR"
runuser -u www-data -- php8.3 artisan down --retry=60 >/dev/null 2>&1 || true
systemctl stop pteroq.service >/dev/null 2>&1 || true
restore_old_online() {
  cd "$PANEL_DIR" || true
  runuser -u www-data -- php8.3 artisan up >/dev/null 2>&1 || true
  systemctl restart php8.3-fpm >/dev/null 2>&1 || true
  systemctl start pteroq.service >/dev/null 2>&1 || true
}
(cd "$NEW_DIR" && runuser -u www-data -- php8.3 artisan down --retry=60 >/dev/null 2>&1) || true
if ! ( cd "$NEW_DIR" && runuser -u www-data -- php8.3 artisan migrate --force && runuser -u www-data -- php8.3 artisan db:seed --force ); then
  BACKUP=$(cat "${BACKUP_POINTER}" 2>/dev/null || true)
  DB_RESTORED=0
  if [ -n "$BACKUP" ] && [ -s "$BACKUP" ]; then
    RST=$(mktemp -d /tmp/nx-ptero-restore.XXXXXX)
    if tar -xzf "$BACKUP" -C "$RST" panel.sql 2>/dev/null && mariadb -e "DROP DATABASE IF EXISTS panel; CREATE DATABASE panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" && mariadb panel < "$RST/panel.sql"; then
      DB_RESTORED=1
      echo "Base « panel » restaurée depuis la sauvegarde." >&2
    else
      echo "Restauration automatique de la base impossible ; sauvegarde disponible : $BACKUP" >&2
    fi
    rm -rf "$RST"
  fi
  rm -rf "$NEW_DIR"
  restore_old_online
  if [ "$DB_RESTORED" = "1" ]; then
    echo "Migration de la base échouée : Pterodactyl 1.x remis en ligne, sauvegarde conservée dans ${BACKUP_DIR}." >&2
  else
    echo "Migration de la base échouée et restauration de la base incomplète ; sauvegarde conservée dans ${BACKUP_DIR} : restaurez Pterodactyl 1.x manuellement." >&2
  fi
  exit 1
fi
if [ -e "$OLD_DIR" ]; then
  OLD_DIR="/var/www/pterodactyl-1.x-$(date -u +%Y%m%d-%H%M%S)"
fi
if ! mv "$PANEL_DIR" "$OLD_DIR"; then
  rm -rf "$NEW_DIR"
  restore_old_online
  echo "Bascule des répertoires échouée : Pterodactyl 1.x remis en ligne." >&2
  exit 1
fi
if ! mv "$NEW_DIR" "$PANEL_DIR"; then
  mv "$OLD_DIR" "$PANEL_DIR" || true
  rm -rf "$NEW_DIR"
  restore_old_online
  echo "Bascule des répertoires échouée : Pterodactyl 1.x remis en ligne." >&2
  exit 1
fi
echo "Pterodactyl $TARGET installé dans $PANEL_DIR ; fichiers 1.x conservés dans $OLD_DIR."
`,
    verify: `TARGET="\${NX_VERSION#v}"
ACTUAL=$(cd "${PANEL_DIR}" && ${panelConfigVersion('config/app.php')})
test "\${ACTUAL#v}" = "$TARGET" && echo "Version déployée : $TARGET"
`
  }
}

function buildRestartStep(webProbe: string, installedVersion: string, majorUpgrade: boolean): PlanStep {
  return {
    id: 'restart',
    title: 'Redémarrage et vérification après mise à jour',
    description: 'Bloc Nginx /assets/, redémarrage de PHP-FPM et du worker, sortie de maintenance, contrôle des services, de la version et de l’accès web ; en cas d’échec, fichiers, base et configuration Nginx sont restaurés depuis la sauvegarde.',
    script: `PANEL_DIR="${PANEL_DIR}"
TARGET="\${NX_VERSION#v}"
FROM_VERSION="${installedVersion}"
MAJOR_UPGRADE="${majorUpgrade ? '1' : '0'}"
BACKUP=""
NGX_BACKUP=""
fail_restart() {
  trap - ERR
  echo "$1" >&2
  echo "Échec du redémarrage : restauration de Pterodactyl $FROM_VERSION depuis la sauvegarde…" >&2
  systemctl stop pteroq.service >/dev/null 2>&1 || true
  BACKUP=$(cat "${BACKUP_POINTER}" 2>/dev/null || true)
  if [ -z "$BACKUP" ] || [ ! -s "$BACKUP" ]; then
    echo "Sauvegarde introuvable : restauration automatique impossible." >&2
    exit 1
  fi
  RST=$(mktemp -d /tmp/nx-ptero-restore.XXXXXX)
  RESTORED_FILES=0
  RESTORED_DB=0
  if tar -xzf "$BACKUP" -C "$RST" panel.sql panel-files.tar.gz 2>/dev/null; then
    STAGE=$(mktemp -d /var/www/nx-ptero-files.XXXXXX)
    chmod 755 "$STAGE"
    if tar -xzf "$RST/panel-files.tar.gz" -C "$STAGE" 2>/dev/null; then
      OLD_ASIDE="/var/www/nx-ptero-failed-$$"
      rm -rf "$OLD_ASIDE"
      if [ -e "$PANEL_DIR" ]; then mv "$PANEL_DIR" "$OLD_ASIDE" || true; fi
      if mv "$STAGE" "$PANEL_DIR"; then
        RESTORED_FILES=1
        rm -rf "$OLD_ASIDE"
        echo "Fichiers Pterodactyl $FROM_VERSION restaurés depuis la sauvegarde." >&2
      else
        if [ -d "$OLD_ASIDE" ] && [ ! -e "$PANEL_DIR" ]; then mv "$OLD_ASIDE" "$PANEL_DIR" || true; fi
        echo "Restauration des fichiers échouée ; sauvegarde disponible : $BACKUP" >&2
      fi
    else
      echo "Archive des fichiers illisible ; sauvegarde disponible : $BACKUP" >&2
    fi
    rm -rf "$STAGE"
    if mariadb -e "DROP DATABASE IF EXISTS panel; CREATE DATABASE panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" && mariadb panel < "$RST/panel.sql"; then
      RESTORED_DB=1
      echo "Base « panel » restaurée depuis la sauvegarde." >&2
    else
      echo "Restauration automatique de la base impossible ; sauvegarde disponible : $BACKUP" >&2
    fi
  else
    echo "Sauvegarde illisible ; sauvegarde disponible : $BACKUP" >&2
  fi
  rm -rf "$RST"
  if [ "$MAJOR_UPGRADE" = "1" ]; then
    rm -rf "/var/www/pterodactyl-2.0" "/var/www/pterodactyl-1.x" "/var/www/pterodactyl-1.x-"*
  fi
  if [ "$RESTORED_FILES" = "1" ]; then
    chmod 755 "$PANEL_DIR" >/dev/null 2>&1 || true
    chown -R www-data:www-data "$PANEL_DIR" >/dev/null 2>&1 || true
    chmod -R 775 "$PANEL_DIR/storage" "$PANEL_DIR/bootstrap/cache" >/dev/null 2>&1 || true
    cd "$PANEL_DIR" || true
    runuser -u www-data -- php8.3 artisan up >/dev/null 2>&1 || true
  fi
  if [ -n "$NGX_BACKUP" ] && [ -s "$NGX_BACKUP" ]; then
    cp -p "$NGX_BACKUP" "${PANEL_NGINX}" >/dev/null 2>&1 || true
    rm -f "$NGX_BACKUP"
  fi
  systemctl restart php8.3-fpm >/dev/null 2>&1 || true
  systemctl restart pteroq.service >/dev/null 2>&1 || true
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
  RESTORED_VERSION=""
  if [ "$RESTORED_FILES" = "1" ]; then
    RESTORED_VERSION=$(cd "$PANEL_DIR" 2>/dev/null && ${panelConfigVersion('config/app.php')} 2>/dev/null || true)
    RESTORED_VERSION="\${RESTORED_VERSION#v}"
  fi
  ONLINE=0
  if [ "$RESTORED_FILES" = "1" ] && [ "$RESTORED_DB" = "1" ] && [ "$RESTORED_VERSION" = "$FROM_VERSION" ]; then
    for _try in 1 2 3; do
      WEB_CODE=$(curl -k -s -o /dev/null -w '%{http_code}' --max-time 10 ${webProbe} 2>/dev/null || true)
      case "$WEB_CODE" in
        200|301|302|303|307|308) ONLINE=1; break ;;
      esac
      sleep 2
    done
  fi
  if [ "$ONLINE" = "1" ]; then
    echo "Pterodactyl $FROM_VERSION remis en ligne après échec du redémarrage (sauvegarde conservée dans ${BACKUP_DIR})." >&2
  else
    echo "Restauration automatique incomplète après l’échec du redémarrage (fichiers : $RESTORED_FILES, base : $RESTORED_DB, version : \${RESTORED_VERSION:-inconnue}, accès web : $ONLINE). Sauvegarde conservée dans ${BACKUP_DIR} : restaurez Pterodactyl $FROM_VERSION manuellement." >&2
  fi
  exit 1
}
trap 'fail_restart "Échec inattendu pendant le redémarrage de Pterodactyl."' ERR
if [ -f "${PANEL_NGINX}" ] && ! grep -q 'location ^~ /assets/' "${PANEL_NGINX}"; then
  NGX_TMP=$(mktemp /tmp/nx-ptero-nginx-bak.XXXXXX)
  if ! cp -p "${PANEL_NGINX}" "$NGX_TMP"; then
    rm -f "$NGX_TMP"
    fail_restart "Sauvegarde de la configuration Nginx impossible après la mise à jour."
  fi
  NGX_BACKUP="$NGX_TMP"
fi
${ensureAssetsBlockSnippet()}cd "$PANEL_DIR" || fail_restart "Répertoire Pterodactyl introuvable après la mise à jour."
runuser -u www-data -- php8.3 artisan optimize:clear || true
runuser -u www-data -- php8.3 artisan up || fail_restart "Sortie du mode maintenance échouée après la mise à jour."
systemctl restart php8.3-fpm || fail_restart "Redémarrage de PHP-FPM échoué après la mise à jour."
systemctl restart pteroq.service || fail_restart "Redémarrage du worker pteroq échoué après la mise à jour."
sleep 2
ACTUAL=$(cd "$PANEL_DIR" && ${panelConfigVersion('config/app.php')})
ACTUAL="\${ACTUAL#v}"
if [ "$ACTUAL" != "$TARGET" ]; then
  fail_restart "Version Pterodactyl inattendue après redémarrage : « \${ACTUAL:-inconnue} » au lieu de « $TARGET »."
fi
if [ -f "$PANEL_DIR/storage/framework/down" ]; then
  fail_restart "Le panel est resté en mode maintenance après la mise à jour."
fi
if ! systemctl is-active --quiet nginx php8.3-fpm mariadb redis-server pteroq; then
  systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq >&2 || true
  fail_restart "Un service Pterodactyl n’est pas actif après le redémarrage."
fi
if [ ! -f "${PANEL_CRON}" ]; then fail_restart "Tâche Cron Pterodactyl absente après la mise à jour."; fi
if ! nginx -t >/dev/null 2>&1; then fail_restart "Configuration Nginx invalide après la mise à jour."; fi
if ! ( cd "$PANEL_DIR" && runuser -u www-data -- php8.3 artisan --version >/dev/null ); then
  fail_restart "Application Pterodactyl non exécutable après la mise à jour."
fi
if ! ( ${httpCodeSnippet(webProbe, '200|301|302|303|307|308')} ); then
  fail_restart "Le panel Pterodactyl ne répond pas après le redémarrage."
fi
PAGE=$(curl -k -s --max-time 20 ${webProbe} || true)
if ! grep -qi 'pterodactyl' <<< "$PAGE"; then
  fail_restart "La page du panel Pterodactyl n’est pas servie après la mise à jour."
fi
if [ -n "$NGX_BACKUP" ]; then rm -f "$NGX_BACKUP"; fi
echo "Services Pterodactyl redémarrés (version $TARGET)."
echo "Pterodactyl $TARGET vérifié après redémarrage : services actifs, version $TARGET et page accessible."
`,
    verify: `PANEL_DIR="${PANEL_DIR}"
TARGET="\${NX_VERSION#v}"
ACTUAL=$(cd "$PANEL_DIR" && ${panelConfigVersion('config/app.php')})
ACTUAL="\${ACTUAL#v}"
if [ "$ACTUAL" != "$TARGET" ]; then
  echo "Version Pterodactyl inattendue après redémarrage : « \${ACTUAL:-inconnue} » au lieu de « $TARGET »." >&2
  exit 1
fi
if [ -f "$PANEL_DIR/storage/framework/down" ]; then
  echo "Le panel est resté en mode maintenance après la mise à jour." >&2
  exit 1
fi
if ! systemctl is-active --quiet nginx php8.3-fpm mariadb redis-server pteroq; then
  echo "Un service Pterodactyl n’est pas actif après le redémarrage." >&2
  systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq >&2 || true
  exit 1
fi
test -f "${PANEL_CRON}"
nginx -t >/dev/null 2>&1
(cd "$PANEL_DIR" && runuser -u www-data -- php8.3 artisan --version >/dev/null)
${httpCodeSnippet(webProbe, '200|301|302|303|307|308')}PAGE=$(curl -k -s --max-time 20 ${webProbe} || true)
if ! grep -qi 'pterodactyl' <<< "$PAGE"; then
  echo "La page du panel Pterodactyl n’est pas servie après la mise à jour." >&2
  exit 1
fi
echo "Pterodactyl $TARGET vérifié après redémarrage : services actifs, version $TARGET et page accessible."
`
  }
}

function validAdminName(value: string | undefined): boolean {
  const v = (value ?? '').trim()
  return v.length > 0 && NAME_RE.test(v) && /\p{L}/u.test(v)
}

export function buildPanelSteps(version: string, ssl: boolean, panelUrl: string, serverName: string, webProbe: string): PlanStep[] {
  const steps: PlanStep[] = [
    {
      id: 'system',
      title: 'Installation des dépendances, de PHP 8.3 et de Composer',
      description: 'PHP 8.3 depuis les dépôts de la distribution ou le dépôt Sury (Debian 12/13, Ubuntu 22.04/26.04), installeur Composer vérifié par signature',
      script: `${suryPhpRepoFunction()}export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl apt-transport-https ca-certificates gnupg git unzip tar lsb-release cron
ensure_php83_repo
apt-get install -y ${PHP83_PACKAGES}
if command -v update-alternatives >/dev/null 2>&1; then
  update-alternatives --set php /usr/bin/php8.3 >/dev/null 2>&1 || true
fi
if ! command -v php >/dev/null 2>&1; then
  ln -sf /usr/bin/php8.3 /usr/local/bin/php
fi
hash -r
PHP83_MODULES=$(php8.3 -m)
for MOD in gd pdo_mysql mbstring bcmath xml curl zip intl redis; do
  if ! grep -qix "$MOD" <<< "$PHP83_MODULES"; then
    echo "Extension PHP 8.3 manquante : $MOD" >&2
    exit 1
  fi
done
if ! command -v composer >/dev/null 2>&1; then
  EXPECTED=$(curl -fsSL https://composer.github.io/installer.sig)
  curl -fsSL https://getcomposer.org/installer -o /tmp/composer-setup.php
  ACTUAL=$(php8.3 -r "echo hash_file('sha384', '/tmp/composer-setup.php');")
  if [ "$EXPECTED" != "$ACTUAL" ]; then
    echo "Signature du programme d'installation Composer invalide." >&2
    rm -f /tmp/composer-setup.php
    exit 1
  fi
  php8.3 /tmp/composer-setup.php --quiet --install-dir=/usr/local/bin --filename=composer
  rm -f /tmp/composer-setup.php
fi
systemctl enable --now php8.3-fpm cron
php -v | sed -n '1p'
composer --version
`,
      verify: 'php -v | sed -n "1p" && composer --version && systemctl is-active --quiet php8.3-fpm && systemctl is-active --quiet cron'
    },
    {
      id: 'database',
      title: 'Installation de MariaDB et Redis, création de la base',
      script: `apt-get install -y mariadb-server mariadb-client redis-server
systemctl enable --now mariadb redis-server
mariadb <<NXSQL
CREATE DATABASE IF NOT EXISTS panel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'pterodactyl'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER 'pterodactyl'@'127.0.0.1' IDENTIFIED BY '$NX_DB_PASSWORD';
CREATE USER IF NOT EXISTS 'pterodactyl'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
ALTER USER 'pterodactyl'@'localhost' IDENTIFIED BY '$NX_DB_PASSWORD';
GRANT ALL PRIVILEGES ON panel.* TO 'pterodactyl'@'127.0.0.1';
GRANT ALL PRIVILEGES ON panel.* TO 'pterodactyl'@'localhost';
FLUSH PRIVILEGES;
NXSQL
echo "Base panel et utilisateur pterodactyl prêts."
`,
      verify: `mariadb -N -e "SHOW DATABASES LIKE 'panel';" | grep -qx panel && REDISCLI_AUTH= redis-cli ping | grep -q PONG && echo "MariaDB et Redis opérationnels"`
    },
    {
      id: 'nginx',
      title: 'Installation de Nginx',
      script: `apt-get install -y nginx
systemctl enable --now nginx
nginx -t
`
    },
    {
      id: 'download',
      title: 'Téléchargement de Pterodactyl depuis la source officielle',
      description: 'Release GitHub officielle pterodactyl/panel',
      script: `mkdir -p ${PANEL_DIR}
find ${PANEL_DIR} -mindepth 1 -maxdepth 1 ! -name '.env' -exec rm -rf {} +
curl -fsSL -o /tmp/panel.tar.gz "https://github.com/pterodactyl/panel/releases/download/${version}/panel.tar.gz"
tar -xzf /tmp/panel.tar.gz -C ${PANEL_DIR}
rm -f /tmp/panel.tar.gz
test -f ${PANEL_DIR}/artisan
echo "Pterodactyl ${version} extrait."
`
    },
    {
      id: 'composer',
      title: 'Installation des dépendances Composer',
      script: `cd ${PANEL_DIR}
COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction
`,
      verify: `test -f ${PANEL_DIR}/vendor/autoload.php && echo "Dépendances Composer installées"`
    },
    {
      id: 'configure',
      title: 'Configuration de Pterodactyl (environnement, base de données, Redis)',
      script: `cd ${PANEL_DIR}
[ -f .env ] || cp .env.example .env
set_env() {
  key="$1"; value="$2"
  if grep -q "^\${key}=" .env; then
    sed -i "s|^\${key}=.*|\${key}=\${value}|" .env
  else
    printf '%s=%s\\n' "$key" "$value" >> .env
  fi
}
set_env APP_ENV production
set_env APP_DEBUG false
set_env APP_URL "$NX_PANEL_URL"
set_env APP_TIMEZONE UTC
set_env APP_ENVIRONMENT_ONLY true
set_env DB_CONNECTION mysql
set_env DB_HOST 127.0.0.1
set_env DB_PORT 3306
set_env DB_DATABASE panel
set_env DB_USERNAME pterodactyl
set_env DB_PASSWORD "$NX_DB_PASSWORD"
set_env REDIS_HOST 127.0.0.1
set_env REDIS_PORT 6379
set_env REDIS_PASSWORD null
set_env CACHE_DRIVER file
set_env CACHE_STORE file
set_env SESSION_DRIVER file
set_env QUEUE_CONNECTION redis
set_env HASHIDS_SALT "$(openssl rand -hex 16)"
chown -R www-data:www-data ${PANEL_DIR}
chmod -R 775 ${PANEL_DIR}/storage ${PANEL_DIR}/bootstrap/cache
chmod 640 ${PANEL_DIR}/.env
runuser -u www-data -- php8.3 artisan key:generate --force
runuser -u www-data -- php8.3 artisan migrate --seed --force
runuser -u www-data -- php8.3 artisan --version
`,
              env: { NX_PANEL_URL: panelUrl },
        verify: `cd ${PANEL_DIR} && grep -q "^APP_KEY=base64:" .env && echo "Clé applicative générée"`
      },
    {
      id: 'admin',
      title: 'Création du compte administrateur',
      script: `cd ${PANEL_DIR}
EXISTS=$(mariadb -N -B -e "SELECT COUNT(*) FROM panel.users WHERE email='$NX_ADMIN_EMAIL';")
if [ "$EXISTS" = "0" ]; then
  runuser -u www-data -- php8.3 artisan p:user:make --email="$NX_ADMIN_EMAIL" --username="$NX_ADMIN_USERNAME" --name-first="$NX_ADMIN_FIRST_NAME" --name-last="$NX_ADMIN_LAST_NAME" --password="$NX_ADMIN_PASSWORD" --admin=1
  echo "Compte administrateur créé."
else
  echo "Le compte administrateur existe déjà : création ignorée."
fi
`,
      verify: `mariadb -N -B -e "SELECT COUNT(*) FROM panel.users WHERE email='$NX_ADMIN_EMAIL' AND root_admin = 1;" | grep -qx 1 && echo "Administrateur vérifié en base"`
    },
    {
      id: 'cron_queue',
      title: 'Configuration des tâches Cron et du worker de files d’attente',
      script: `cat > ${PANEL_CRON} <<'NXCRON'
* * * * * www-data /usr/bin/php8.3 ${PANEL_DIR}/artisan schedule:run >> /dev/null 2>&1
NXCRON
chmod 644 ${PANEL_CRON}
cat > ${PANEL_UNIT} <<'NXUNIT'
[Unit]
Description=Pterodactyl Queue Worker
After=redis-server.service mariadb.service

[Service]
User=www-data
Group=www-data
Restart=always
ExecStart=/usr/bin/php8.3 ${PANEL_DIR}/artisan queue:work --queue=high,standard,low --sleep=3 --tries=3
StartLimitInterval=180
StartLimitBurst=30
RestartSec=5s

[Install]
WantedBy=multi-user.target
NXUNIT
systemctl daemon-reload
systemctl enable --now pteroq.service
`,
      verify: `systemctl is-active --quiet pteroq.service && test -f ${PANEL_CRON} && echo "Worker et cron actifs"`
    },
    {
      id: 'nginx_config',
      title: 'Configuration de Nginx pour le panel (domaine ou adresse IP)',
      env: { NX_SERVER_NAME: serverName },
      script: `cat > ${PANEL_NGINX} <<NXNGINX
server {
    listen 80;
    listen [::]:80;
    server_name \${NX_SERVER_NAME};

    root ${PANEL_DIR}/public;
    index index.php;
    charset utf-8;

    location / {
        try_files \\$uri \\$uri/ /index.php?\\$query_string;
    }

    location ^~ /assets/ {
        location ~ /\\. {
            deny all;
        }

        try_files \\$uri =404;
    }

    location = /favicon.ico { access_log off; log_not_found off; }
    location = /robots.txt  { access_log off; log_not_found off; }

    access_log off;
    error_log  /var/log/nginx/pterodactyl.app-error.log error;

    client_max_body_size 100m;
    client_body_timeout 120s;
    sendfile off;

    location ~ \\.php\\$ {
        fastcgi_split_path_info ^(.+\\.php)(/.+)\\$;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param PHP_VALUE "upload_max_filesize = 100M \\n post_max_size=100M";
        fastcgi_param SCRIPT_FILENAME \\$document_root\\$fastcgi_script_name;
        fastcgi_param HTTP_PROXY "";
        fastcgi_intercept_errors off;
        fastcgi_buffer_size 16k;
        fastcgi_buffers 4 16k;
        fastcgi_connect_timeout 300;
        fastcgi_send_timeout 300;
        fastcgi_read_timeout 300;
    }

    location ~ /\\.ht {
        deny all;
    }
}
NXNGINX
ln -sf ${PANEL_NGINX} /etc/nginx/sites-enabled/pterodactyl.conf
if [ "$NX_SERVER_NAME" = "_" ] && [ -L /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
nginx -t
systemctl reload nginx
`,
      verify: 'nginx -t 2>&1 | grep successful >/dev/null && echo "Configuration Nginx valide"'
    }
  ]
  if (ssl) steps.push(certbotStep('ssl', 'Installation du certificat SSL Let’s Encrypt'))
  steps.push({
    id: 'verify',
    title: 'Vérification des services et de l’accès au panel',
    script: `systemctl is-active --quiet nginx php8.3-fpm mariadb redis-server pteroq
cd ${PANEL_DIR}
runuser -u www-data -- php8.3 artisan --version
${httpCodeSnippet(webProbe, '200|301|302|303|307|308')}PAGE=$(curl -k -s --max-time 20 ${webProbe} || true)
if ! printf '%s' "$PAGE" | grep -qi 'pterodactyl'; then echo "La page du panel Pterodactyl n’est pas servie par Nginx (site par défaut ?)." >&2; exit 1; fi
echo "Panel opérationnel."
`,
    verify: 'systemctl is-active --quiet pteroq.service'
  })
  return steps
}

export const pterodactylInstaller: InstallerModule = {
  id: 'pterodactyl',
  softwareId: 'pterodactyl',
  name: 'Pterodactyl Panel',
  fields,

  async getAvailableVersions(): Promise<VersionOption[]> {
    const releases = await githubReleases('pterodactyl/panel', 5)
    return releases.map((r) => ({
      value: r.tag,
      label: `${r.tag}${/^v1\./.test(r.tag) ? ' (branche 1.x)' : /^v2\./.test(r.tag) ? ' (branche 2.x)' : ''}`,
      detail: r.publishedAt ? `Publiée le ${r.publishedAt.slice(0, 10)}` : undefined
    }))
  },

  async validateRequirements(ctx: InstallerContext): Promise<PreflightResult> {
    const facts = await collectHost(ctx)
    const p = ctx.params
    const access = resolveAccess(p, 'domain')
    const { freePorts, reusableNginxPorts } = accessHostPorts(access, [80])
    // Pterodactyl 2.x requires MariaDB 10.11+ (absent from Debian 11); 1.x still supports Debian 11.
    const isV2 = /^v2\./.test(ctx.version)
    const checks = evaluateHost(facts, {
      distros: ['ubuntu', 'debian'],
      versions: {
        ubuntu: ['22.04', '24.04', '26.04'],
        debian: isV2 ? ['12', '13'] : ['11', '12', '13']
      },
      archs: ['x86_64', 'aarch64'],
      minRamMb: 2048,
      recRamMb: 4096,
      minDiskGb: 8,
      systemd: true,
      freePorts,
      ...(reusableNginxPorts ? { reusableNginxPorts } : {})
    })
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) checks.push(check('Version Pterodactyl', false, `Version invalide : ${ctx.version}`))
    for (const e of access.errors) checks.push(check(/E-mail/.test(e) ? 'E-mail Let’s Encrypt' : 'Domaine du panel', false, e))
    const ea = validateEmail(p.admin_email ?? '')
    checks.push(check('E-mail administrateur', !ea, ea ?? p.admin_email))
    const eu = validateUnixUser(p.admin_username ?? '')
    checks.push(check('Nom d’utilisateur administrateur', !eu, eu ?? p.admin_username))
    const firstOk = validAdminName(p.admin_first_name)
    const lastOk = validAdminName(p.admin_last_name)
    const nameHelp = 'Requis : lettres, espaces, apostrophe et tiret uniquement (50 caractères max).'
    checks.push(check('Prénom administrateur', firstOk, firstOk ? (p.admin_first_name ?? '').trim() : nameHelp))
    checks.push(check('Nom administrateur', lastOk, lastOk ? (p.admin_last_name ?? '').trim() : nameHelp))
    const ep = validateAppPassword(p.admin_password ?? '')
    checks.push(check('Mot de passe administrateur', !ep, ep ?? `Longueur ${p.admin_password?.length ?? 0} caractères`))
    const ed = validateSqlPassword(p.db_password ?? '')
    checks.push(check('Mot de passe MariaDB', !ed, ed ?? 'Format valide'))
    return makePreflight(checks)
  },

  generatePlan(ctx: InstallerContext): PlanResult {
    const p = ctx.params
    if (!/^v\d+\.\d+\.\d+$/.test(ctx.version)) throw new Error('Version Pterodactyl invalide.')
    const access = resolveAccess(p, 'domain')
    if (access.errors.length) throw new Error(access.errors[0])
    const e1 = validateEmail(p.admin_email ?? '') ?? validateUnixUser(p.admin_username ?? '') ?? validateAppPassword(p.admin_password ?? '') ?? validateSqlPassword(p.db_password ?? '')
    if (e1) throw new Error(e1)
    if (!validAdminName(p.admin_first_name) || !validAdminName(p.admin_last_name)) throw new Error('Prénom ou nom administrateur invalide.')
    const ssl = access.ssl
    const safeHost = !validateHost(ctx.vps.host.trim()) ? ctx.vps.host.trim() : 'localhost'
    const baseUrl = accessUrl(access, { host: safeHost })
    const serverName = access.mode === 'domain' ? access.domain : '_'
    const webProbe = panelWebProbe(access)
    return {
      steps: buildPanelSteps(ctx.version, ssl, baseUrl, serverName, webProbe),
      meta: {
        units: ['nginx', 'php8.3-fpm', 'mariadb', 'redis-server', 'pteroq'],
        uninstallable: true,
        result: {
          url: baseUrl,
          adminUrl: `${baseUrl}/admin`,
          email: p.admin_email,
          username: p.admin_username,
          version: ctx.version,
          notes: [
            'Pterodactyl utilise MariaDB (base « panel », utilisateur « pterodactyl »), Redis, PHP 8.3, Nginx, le worker pteroq et le cron.',
            access.mode === 'domain'
              ? `Accès par le domaine ${access.domain}${ssl ? ' avec HTTPS Let’s Encrypt.' : ' en HTTP.'}`
              : 'Accès direct par l’adresse IP du VPS sur le port 80 (aucun domaine requis).',
            'Étape suivante : installez Pterodactyl Wings depuis le catalogue ; son assistant crée le nœud dans le panel et génère la configuration Wings (ID, jeton, ports, allocations).'
          ]
        }
      }
    }
  },

  async verifyInstallation(ctx: InstallerContext): Promise<VerifyResult> {
    const p = ctx.params
    const access = resolveAccess(p, 'domain')
    const scheme = access.ssl ? 'https' : 'http'
    const codeCmd =
      access.mode === 'domain'
        ? access.ssl
          ? `curl -k -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve ${access.domain}:443:127.0.0.1 https://${access.domain}/`
          : `curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H 'Host: ${access.domain}' http://127.0.0.1/`
        : `curl -s -o /dev/null -w '%{http_code}' --max-time 20 http://127.0.0.1/`
    const expected = (ctx.version ?? '').trim().replace(/^v/i, '')
    const res = await ctx.exec(
      `echo "UNITS=$(systemctl is-active nginx php8.3-fpm mariadb redis-server pteroq 2>/dev/null | tr '\\n' ',' || true)"; echo "VERSION=$(cd ${PANEL_DIR} && runuser -u www-data -- php8.3 artisan --version 2>/dev/null | head -n 1 || true)"; echo "PANEL=$(cd ${PANEL_DIR} && ${panelConfigVersion('config/app.php')} 2>/dev/null || true)"; echo "HTTP=$(${codeCmd} || true)"; echo "CRON=$(test -f ${PANEL_CRON} && echo ok || echo absent)"`,
      { sudo: true }
    )
    const vals: Record<string, string> = {}
    for (const line of res.stdout.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) vals[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    const units = (vals.UNITS ?? '').split(',').filter(Boolean)
    const allActive = units.length === 5 && units.every((u) => u === 'active')
    const httpOk = /^(200|301|302|303|307|308)$/.test(vals.HTTP ?? '')
    const detectedMatch = /^v?(\d+\.\d+\.\d+)$/.exec((vals.PANEL ?? '').trim())
    const detected = detectedMatch ? detectedMatch[1] : ''
    const versionOk = Boolean(detected) && (!expected || detected === expected)
    const versionDetail = detected
      ? expected && detected !== expected
        ? `${detected} (attendu : ${expected})`
        : `v${detected}`
      : 'version introuvable dans config/app.php'
    const accessLabel = access.mode === 'domain' ? `Accès ${scheme}://${access.domain}` : 'Accès http://127.0.0.1/'
    const checks = [
      { label: 'Services (Nginx, PHP-FPM, MariaDB, Redis, pteroq)', status: allActive ? ('ok' as const) : ('error' as const), detail: units.join(', ') || 'aucun' },
      { label: 'Application Pterodactyl', status: vals.VERSION ? ('ok' as const) : ('error' as const), detail: vals.VERSION },
      { label: 'Version du panel', status: versionOk ? ('ok' as const) : ('error' as const), detail: versionDetail },
      { label: accessLabel, status: httpOk ? ('ok' as const) : ('error' as const), detail: `HTTP ${vals.HTTP}` },
      { label: 'Tâche Cron', status: vals.CRON === 'ok' ? ('ok' as const) : ('error' as const) }
    ]
    return { ok: checks.every((c) => c.status === 'ok'), checks, version: detected ? `v${detected}` : ctx.version }
  },

  getResultSummary(ctx: InstallerContext, verify?: VerifyResult) {
    const access = resolveAccess(ctx.params, 'domain')
    const safeHost = !validateHost(ctx.vps.host.trim()) ? ctx.vps.host.trim() : 'localhost'
    const baseUrl = accessUrl(access, { host: safeHost })
    return {
      url: baseUrl,
      adminUrl: `${baseUrl}/admin`,
      username: ctx.params.admin_username,
      email: ctx.params.admin_email,
      version: verify?.version ?? ctx.version,
      notes: ['Conservez l’adresse du panel et l’e-mail administrateur. Le mot de passe n’est jamais enregistré dans les journaux.']
    }
  },

  async update(ctx: InstallerContext): Promise<PlanStep[]> {
    const targetRaw = (ctx.version ?? '').trim()
    const target = parsePanelVersion(targetRaw)
    if (!target || !/^v\d+\.\d+\.\d+$/.test(targetRaw)) {
      throw new Error(`Version Pterodactyl cible invalide : « ${targetRaw} ». Format attendu : vX.Y.Z.`)
    }
    const installed = parsePanelVersion(ctx.fromVersion)
    if (!installed) {
      throw new Error('Version installée de Pterodactyl introuvable : mise à jour impossible.')
    }
    if (compareVersions(installed.version, target.version) >= 0) {
      throw new Error(`La version cible ${targetRaw} doit être plus récente que la version installée (${installed.raw}).`)
    }
    const access = resolveAccess(ctx.params, 'domain')
    if (access.errors.length) throw new Error(access.errors[0])
    let updateStep: PlanStep
    if (installed.major === target.major) {
      updateStep = buildInPlaceUpdateStep()
    } else if (installed.major === 1 && target.major === 2) {
      if (compareVersions(installed.version, '1.12.0') < 0) {
        throw new Error(`Mise à jour ${installed.raw} → ${target.raw} impossible : Pterodactyl 2.x exige au moins la version 1.12.0. Mettez d’abord le panel à jour dans la branche 1.x.`)
      }
      updateStep = buildMajorUpgradeStep(target.major)
    } else {
      throw new Error(`Saut de version majeure non pris en charge (${installed.raw} → ${target.raw}).`)
    }
    const versionEnv = { NX_VERSION: targetRaw }
    return [
      buildBackupStep(),
      { ...updateStep, env: { ...versionEnv } },
      { ...buildRestartStep(panelWebProbe(access), installed.version, installed.major !== target.major), env: { ...versionEnv } }
    ]
  },

  async uninstall(ctx: InstallerContext): Promise<PlanStep[]> {
    const access = resolveAccess(ctx.params, 'domain')
    const steps: PlanStep[] = [
      {
        id: 'uninstall',
        title: 'Désinstallation de Pterodactyl Panel',
        description: 'Arrête et retire le worker pteroq, le cron, le site Nginx et les fichiers du panel (y compris la copie 1.x gardée après une mise à jour majeure). MariaDB, Redis, PHP-FPM, Nginx, la base « panel » et les sauvegardes de /var/backups/nx-utilitaire sont conservés.',
        script: `systemctl disable --now pteroq.service >/dev/null 2>&1 || true
rm -f ${PANEL_UNIT}
systemctl daemon-reload >/dev/null 2>&1 || true
rm -f ${PANEL_CRON}
rm -f /etc/nginx/sites-enabled/pterodactyl.conf ${PANEL_NGINX} /etc/nginx/conf.d/pterodactyl.conf
if command -v nginx >/dev/null 2>&1; then
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
fi
rm -rf ${PANEL_DIR} /var/www/pterodactyl-1.x /var/www/pterodactyl-1.x-*
echo "Pterodactyl Panel désinstallé (MariaDB, Redis, PHP-FPM, Nginx et la base « panel » sont conservés)."
`,
        verify: `! systemctl is-active --quiet pteroq.service 2>/dev/null && test ! -e ${PANEL_UNIT} && test ! -e ${PANEL_CRON} && test ! -e ${PANEL_NGINX} && test ! -e /etc/nginx/sites-enabled/pterodactyl.conf && test ! -e /etc/nginx/conf.d/pterodactyl.conf && test ! -d ${PANEL_DIR} && test ! -e /var/www/pterodactyl-1.x && echo "Pterodactyl retiré"`
      }
    ]
    if (access.ssl) steps.push({ ...certbotDeleteStep(), env: { NX_DOMAIN: access.domain } })
    return steps
  }
}

// Pure builder for the remote backup script (no Electron / database imports, unit-testable).
// The archive name and paths are validated here even though callers already restrict them.

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const PATH_RE = /^\/[A-Za-z0-9._/-]+$/
// Remote archive path produced by the script below; shared with the backup service.
export const BACKUP_ARCHIVE_PATH_RE = /^\/var\/backups\/nx-utilitaire\/[a-z0-9][a-z0-9-]{0,95}\.tar\.gz$/

export function buildBackupScript(name: string, paths: string[], includeDb: boolean): string {
  if (!NAME_RE.test(name)) throw new Error('Nom d’archive de sauvegarde invalide.')
  for (const p of paths) {
    if (!PATH_RE.test(p) || p.includes('..') || p === '/') throw new Error(`Chemin de sauvegarde invalide : ${p}`)
  }
  const dbBlock = includeDb
    ? `if command -v mariadb-dump >/dev/null 2>&1; then
  if mariadb-dump --all-databases --single-transaction --routines --events > "$STAGE/databases.sql" 2>/dev/null; then
    gzip -f "$STAGE/databases.sql"
  else
    rm -f "$STAGE/databases.sql" "$STAGE/databases.sql.gz"
    echo "Dump SQL ignoré (mariadb-dump a échoué)." >&2
  fi
elif command -v mysqldump >/dev/null 2>&1; then
  if mysqldump --all-databases --single-transaction --routines --events > "$STAGE/databases.sql" 2>/dev/null; then
    gzip -f "$STAGE/databases.sql"
  else
    rm -f "$STAGE/databases.sql" "$STAGE/databases.sql.gz"
    echo "Dump SQL ignoré (mysqldump a échoué)." >&2
  fi
else
  echo "Aucun outil de dump SQL détecté sur le VPS." >&2
fi
`
    : ''
  return `DIR=/var/backups/nx-utilitaire
NAME='${name}'
ARCHIVE="$DIR/$NAME.tar.gz"
STAGE="/tmp/nx-bk-$NAME"
rm -rf "$STAGE"
mkdir -p "$DIR" "$STAGE"
PATHS=""
for p in ${paths.join(' ')}; do
  if [ -e "$p" ]; then PATHS="$PATHS $p"; fi
done
${dbBlock}if [ -z "$PATHS" ] && [ -z "$(ls -A "$STAGE" 2>/dev/null)" ]; then
  echo "Rien à sauvegarder : chemins absents et aucune base détectée." >&2
  rm -rf "$STAGE"
  exit 1
fi
set +e
tar -czf "$ARCHIVE" $PATHS -C "$STAGE" . 2>/dev/null
RC=$?
set -e
if [ "$RC" -gt 1 ]; then
  echo "Échec de la création de l'archive (code $RC)." >&2
  rm -rf "$STAGE" "$ARCHIVE"
  exit "$RC"
fi
rm -rf "$STAGE"
SIZE=$(stat -c %s "$ARCHIVE")
SHA=$(sha256sum "$ARCHIVE" | awk '{print $1}')
echo "NX_BACKUP_PATH=$ARCHIVE"
echo "NX_BACKUP_SIZE=$SIZE"
echo "NX_BACKUP_SHA=$SHA"
`
}

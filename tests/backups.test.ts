import { describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { buildBackupScript } from '../src/main/backups/backupScript'

function bashSyntax(script: string): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-bk-test-'))
  const file = path.join(dir, 'backup.sh')
  fs.writeFileSync(file, `#!/usr/bin/env bash\nset -euo pipefail\n${script}\n`, 'utf8')
  const res = spawnSync('bash', ['-n', file], { encoding: 'utf8' })
  fs.rmSync(dir, { recursive: true, force: true })
  if (res.error) throw res.error
  expect(res.status, `Syntaxe bash invalide : ${res.stderr}`).toBe(0)
}

describe('Script de sauvegarde', () => {
  it('génère un script bash valide avec archive tar, empreinte SHA-256 et dump MariaDB/MySQL', () => {
    const script = buildBackupScript('sauvegarde-20261219120000', ['/etc', '/var/www', '/opt'], true)
    expect(script).toContain("NAME='sauvegarde-20261219120000'")
    expect(script).toContain('for p in /etc /var/www /opt; do')
    expect(script).toContain('mariadb-dump --all-databases --single-transaction --routines --events')
    expect(script).toContain('mysqldump --all-databases --single-transaction --routines --events')
    expect(script).toContain('tar -czf "$ARCHIVE" $PATHS -C "$STAGE" .')
    expect(script).toContain('sha256sum "$ARCHIVE"')
    expect(script).toContain('echo "NX_BACKUP_SHA=$SHA"')
    bashSyntax(script)
  })

  it('sans base de données : aucun dump SQL, archive des chemins uniquement', () => {
    const script = buildBackupScript('sans-base', ['/etc'], false)
    expect(script).not.toContain('mariadb-dump')
    expect(script).not.toContain('mysqldump')
    expect(script).toContain('for p in /etc; do')
    bashSyntax(script)
  })

  it('refuse les noms d’archive et chemins dangereux', () => {
    expect(() => buildBackupScript('../evil', ['/etc'], false)).toThrow()
    expect(() => buildBackupScript('a; rm -rf /', ['/etc'], false)).toThrow()
    expect(() => buildBackupScript('ok-name', ['/etc; rm -rf /'], false)).toThrow()
    expect(() => buildBackupScript('ok-name', ['/opt/../etc'], false)).toThrow()
    expect(() => buildBackupScript('ok-name', ['relative/path'], false)).toThrow()
    expect(() => buildBackupScript('ok-name', ['/'], false)).toThrow()
  })
})

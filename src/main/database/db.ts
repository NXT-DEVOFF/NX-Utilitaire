import fs from 'fs'
import path from 'path'
import initSqlJs, { Database } from 'sql.js'

let db: Database | null = null
let dbFile = ''
let saveTimer: NodeJS.Timeout | null = null

function getDb(): Database {
  if (!db) throw new Error('Base de données non initialisée.')
  return db
}

export async function initDatabase(userDataDir: string): Promise<void> {
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm')
  })
  fs.mkdirSync(userDataDir, { recursive: true })
  dbFile = path.join(userDataDir, 'nx-utilitaire.sqlite')
  if (fs.existsSync(dbFile)) {
    try {
      db = new SQL.Database(fs.readFileSync(dbFile))
    } catch {
      const backup = `${dbFile}.corrupt-${Date.now()}`
      fs.copyFileSync(dbFile, backup)
      db = new SQL.Database()
    }
  } else {
    db = new SQL.Database()
  }
  migrate()
  flush()
}

function migrate(): void {
  const d = getDb()
  d.run(`
    CREATE TABLE IF NOT EXISTS vps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER NOT NULL,
      username TEXT NOT NULL,
      auth_type TEXT NOT NULL,
      password_enc TEXT,
      private_key_enc TEXT,
      passphrase_enc TEXT,
      sudo_password_enc TEXT,
      domain TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      host_fingerprint TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unknown',
      last_error TEXT NOT NULL DEFAULT '',
      info_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS installations (
      id TEXT PRIMARY KEY,
      vps_id TEXT NOT NULL,
      vps_name TEXT NOT NULL,
      software_id TEXT NOT NULL,
      software_name TEXT NOT NULL,
      installer_id TEXT NOT NULL,
      version TEXT NOT NULL,
      status TEXT NOT NULL,
      current_step INTEGER NOT NULL DEFAULT 0,
      total_steps INTEGER NOT NULL DEFAULT 0,
      step_title TEXT NOT NULL DEFAULT '',
      public_params_json TEXT NOT NULL DEFAULT '{}',
      params_enc TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      error TEXT NOT NULL DEFAULT '',
      simulation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS installation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      installation_id TEXT NOT NULL,
      ts TEXT NOT NULL,
      level TEXT NOT NULL,
      step_id TEXT NOT NULL DEFAULT '',
      step_title TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_logs_install ON installation_logs(installation_id);
    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      type TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      vps_id TEXT,
      vps_name TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS domains (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      vps_id TEXT NOT NULL,
      type TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cloudflare_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      token_enc TEXT NOT NULL,
      token_id TEXT NOT NULL DEFAULT '',
      verified_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      vps_id TEXT NOT NULL,
      vps_name TEXT NOT NULL,
      label TEXT NOT NULL,
      remote_path TEXT NOT NULL,
      local_path TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '',
      includes_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      failed_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS backup_schedules (
      id TEXT PRIMARY KEY,
      vps_id TEXT NOT NULL,
      vps_name TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL,
      includes_json TEXT NOT NULL DEFAULT '[]',
      frequency TEXT NOT NULL,
      time_of_day TEXT NOT NULL DEFAULT '',
      interval_hours INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at TEXT NOT NULL,
      last_run_at TEXT NOT NULL DEFAULT '',
      last_status TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      last_backup_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS monitoring_state (
      target_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      vps_id TEXT,
      vps_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      days_left INTEGER,
      since TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS monitoring_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      kind TEXT NOT NULL,
      level TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      target_key TEXT NOT NULL DEFAULT '',
      vps_id TEXT,
      vps_name TEXT NOT NULL DEFAULT '',
      dedup_key TEXT NOT NULL DEFAULT '',
      read_at TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(dedup_key) WHERE dedup_key <> '';
    CREATE INDEX IF NOT EXISTS idx_notifications_ts ON notifications(ts);
  `)
  // Existing databases created before the failed_at column are upgraded in place.
  try {
    d.run("ALTER TABLE backups ADD COLUMN failed_at TEXT NOT NULL DEFAULT ''")
  } catch {
    // Column already exists.
  }
}

export function run(sql: string, params: (string | number | null)[] = []): void {
  getDb().run(sql, params)
  scheduleSave()
}

export function all<T = Record<string, unknown>>(sql: string, params: (string | number | null)[] = []): T[] {
  const stmt = getDb().prepare(sql)
  try {
    stmt.bind(params)
    const rows: T[] = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T)
    }
    return rows
  } finally {
    stmt.free()
  }
}

export function get<T = Record<string, unknown>>(sql: string, params: (string | number | null)[] = []): T | undefined {
  return all<T>(sql, params)[0]
}

function scheduleSave(): void {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    flush()
  }, 300)
}

export function flush(): void {
  if (!db || !dbFile) return
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  const data = Buffer.from(db.export())
  const tmp = `${dbFile}.tmp`
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, dbFile)
}

export function closeDatabase(): void {
  try {
    flush()
  } finally {
    db?.close()
    db = null
  }
}

export function lastInsertId(): number {
  const row = get<{ id: number }>('SELECT last_insert_rowid() AS id')
  return row?.id ?? 0
}

import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const MIGRATIONS: string[] = [
  `
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    texture TEXT NOT NULL,
    engine TEXT NOT NULL,
    engine_label TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    size TEXT NOT NULL,
    quality TEXT NOT NULL,
    input_fidelity TEXT NOT NULL DEFAULT 'auto',
    output_format TEXT NOT NULL DEFAULT 'webp',
    output_quality INTEGER NOT NULL DEFAULT 85,
    output_max_edge INTEGER,
    output_dir TEXT,
    estimated_cost_usd REAL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE job_photos (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    angle TEXT,
    file TEXT NOT NULL,
    original_name TEXT NOT NULL,
    ord INTEGER NOT NULL
  );
  CREATE TABLE job_fabrics (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    file TEXT NOT NULL,
    library_id TEXT,
    avg_r INTEGER, avg_g INTEGER, avg_b INTEGER,
    ord INTEGER NOT NULL
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    fabric_id TEXT NOT NULL REFERENCES job_fabrics(id) ON DELETE CASCADE,
    angle TEXT NOT NULL,
    version INTEGER NOT NULL,
    kind TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    draft INTEGER NOT NULL,
    base_photo_id TEXT,
    detail_photo_id TEXT,
    output_file TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    cost_usd REAL,
    usage_json TEXT,
    prompt TEXT,
    fidelity_json TEXT,
    UNIQUE (job_id, fabric_id, angle, version)
  );
  CREATE INDEX tasks_job ON tasks(job_id);
  `
]

export type Db = DatabaseSync

// Opens the local database and brings it up to date. Called once at startup.
export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return db
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

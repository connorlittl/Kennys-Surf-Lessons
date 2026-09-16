// Data layer. Every SQL statement in the app lives behind this module so the
// SQLite → Postgres move at multi-city scale is contained here.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_PATH = join(here, '..', 'data', 'tonight.db');

let db = null;

export function openDatabase(path = process.env.TONIGHT_DB || DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  migrate();
  return db;
}

/**
 * Additive migrations for databases created before a column existed.
 * `CREATE TABLE IF NOT EXISTS` in schema.sql covers new installs; this covers
 * the ones already on disk. Each entry is idempotent.
 */
const MIGRATIONS = [
  ['rsvps', 'guests', 'ALTER TABLE rsvps ADD COLUMN guests INTEGER NOT NULL DEFAULT 0'],
  ['rsvps', 'guests_plus', 'ALTER TABLE rsvps ADD COLUMN guests_plus INTEGER NOT NULL DEFAULT 0'],
];

function migrate() {
  for (const [table, column, sql] of MIGRATIONS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((c) => c.name === column)) db.exec(sql);
  }
}

export function getDb() {
  if (!db) openDatabase();
  return db;
}

export function closeDatabase() {
  if (db) { db.close(); db = null; }
}

/** All rows for a query. */
export function all(sql, params = {}) {
  return getDb().prepare(sql).all(normalize(params));
}

/** First row, or undefined. */
export function get(sql, params = {}) {
  return getDb().prepare(sql).get(normalize(params));
}

/** Write; returns { changes, lastInsertRowid }. */
export function run(sql, params = {}) {
  return getDb().prepare(sql).run(normalize(params));
}

/** Wrap fn in a transaction; rolls back on throw. */
export function transaction(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

// node:sqlite binds only null/number/bigint/string/Uint8Array. Booleans and
// undefined are common enough in handler code that coercing here beats
// remembering at 40 call sites.
function normalize(params) {
  if (Array.isArray(params)) return params.map(coerce);
  const out = {};
  for (const [k, v] of Object.entries(params)) out[k] = coerce(v);
  return out;
}

function coerce(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

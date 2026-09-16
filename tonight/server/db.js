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
  backfillFriendships();
}

/**
 * One-time backfill from the old one-way `follows` table.
 *
 * A follow that went both ways was already a mutual relationship, so it becomes
 * an accepted friendship. A one-way follow becomes a PENDING request — it was
 * never approved by the other person, and silently promoting it to a friendship
 * would hand out exactly the access the approval requirement exists to gate.
 * `follows` is left in place; nothing writes to it any more.
 */
function backfillFriendships() {
  const pending = db.prepare(`SELECT COUNT(*) AS n FROM friendships`).get();
  if (pending.n > 0) return;
  const legacy = db.prepare(`SELECT COUNT(*) AS n FROM follows`).get();
  if (legacy.n === 0) return;

  const at = new Date().toISOString();
  db.exec('BEGIN');
  try {
    // Mutual pairs -> accepted, recorded once with the lower id as requester.
    db.prepare(
      `INSERT OR IGNORE INTO friendships (requester_id, addressee_id, status, created_at, responded_at)
       SELECT a.follower_id, a.followee_id, 'accepted', ?, ?
         FROM follows a
         JOIN follows b ON b.follower_id = a.followee_id AND b.followee_id = a.follower_id
        WHERE a.follower_id < a.followee_id`,
    ).run(at, at);

    // Everything left over -> pending, still awaiting the other person.
    db.prepare(
      `INSERT OR IGNORE INTO friendships (requester_id, addressee_id, status, created_at)
       SELECT f.follower_id, f.followee_id, 'pending', ?
         FROM follows f
        WHERE NOT EXISTS (
          SELECT 1 FROM friendships fr
           WHERE (fr.requester_id = f.follower_id AND fr.addressee_id = f.followee_id)
              OR (fr.requester_id = f.followee_id AND fr.addressee_id = f.follower_id))`,
    ).run(at);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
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

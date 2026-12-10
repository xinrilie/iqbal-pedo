import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase, execScript, query, close } from '../src/lib/db.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = resolve(ROOT, 'db/sqlite_schema.sql');
const SCHEMA_VERSION = 'sqlite-0001';
const dbPath = process.env.DB_PATH ?? './db/gcims_offline.db';

const args = process.argv.slice(2);
const unknown = args.filter((a) => !['--yes', '--dry-run'].includes(a));
if (unknown.length) throw new Error(`Argumen tidak dikenal: ${unknown.join(' ')}`);
if (args.includes('--yes') && args.includes('--dry-run')) throw new Error('--yes tidak dapat digabung dengan --dry-run.');

if (args.includes('--dry-run')) {
  console.log(`Target database SQLite: ${dbPath}`);
  console.log(`Skema yang akan diterapkan: db/sqlite_schema.sql (versi ${SCHEMA_VERSION}, idempoten)`);
  process.exit(0);
}

await initDatabase();
try {
  const existingUsers = query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").rows[0]?.sql;
  if (existingUsers && !/\bemail\b/i.test(existingUsers)) {
    throw new Error(
      'File database ini memakai skema lama (0000_sqlite_offline_first.sql) yang tidak kompatibel. ' +
      'Pindahkan/ganti nama file DB_PATH tersebut, lalu jalankan migrasi ulang pada file baru.'
    );
  }
  execScript(fs.readFileSync(SCHEMA, 'utf8'));
  for (const [table, column, type] of [
    ['sales_orders', 'voided_at', 'TEXT'],
    ['sales_orders', 'voided_by', 'TEXT'],
    ['sales_orders', 'void_reason', 'TEXT'],
    ['users', 'pin_hash', 'TEXT'],
  ]) {
    const cols = query(`PRAGMA table_info(${table})`).rows.map((r) => r.name);
    if (!cols.includes(column)) query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  execScript(`CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
  query(
    `INSERT INTO schema_meta (key, value) VALUES ('sqlite_schema_version', $1)
      ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, applied_at = datetime('now')`,
    [SCHEMA_VERSION]
  );
  console.log(`Skema SQLite diterapkan ke ${dbPath} (versi ${SCHEMA_VERSION}).`);
} finally {
  close();
}

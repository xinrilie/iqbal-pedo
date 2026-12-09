import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const require = createRequire(import.meta.url);
const SQL = require('sql.js');
const initSqlJs = SQL.default;

export let db = null;

const dbPath = config.DB_PATH ?? './db/gcims_offline.db';

export async function initDatabase() {
  // Pastikan file database ada (buat kosong jika belum ada)
  if (!fs.existsSync(dbPath)) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const SQLjs = await initSqlJs();
    const emptyDb = new SQLjs.Database();
    const data = emptyDb.export();
    fs.writeFileSync(dbPath, Buffer.from(data));
    emptyDb.close();
  }

  const SQLjs = await initSqlJs();
  const Database = SQLjs.Database;
  db = new Database(fs.readFileSync(dbPath));
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA foreign_keys = ON');
  return db;
}

function convertSql(sql, params) {
  const newParams = [];

  sql = sql.replace(/= ANY\((\$(\d+))::uuid\[\]\)/gi, (_match, _placeholder, nStr) => {
    const idx = parseInt(nStr, 10) - 1;
    const val = params[idx];
    newParams[idx] = Array.isArray(val) ? JSON.stringify(val) : val;
    return `IN (SELECT value FROM json_each(?))`;
  });

  sql = sql.replace(/\$(\d+)/g, (_match, nStr) => {
    const idx = parseInt(nStr, 10) - 1;
    if (newParams[idx] === undefined) {
      newParams[idx] = params[idx];
    }
    return '?';
  });

  for (let i = 0; i < params.length; i += 1) {
    if (newParams[i] === undefined) {
      newParams[i] = params[i];
    }
  }

  sql = sql.replace(/jsonb_build_object\(/gi, 'json_object(');
  sql = sql.replace(/::(uuid|text|bigint|boolean|numeric|integer|timestamp)/gi, '');
  sql = sql.replace(/\s+FOR\s+UPDATE/gi, '');
  sql = sql.replace(/\s+FOR\s+SHARE/gi, '');

  return { sql, params: newParams };
}

export function query(sql, params = []) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  const { sql: convertedSql, params: convertedParams } = convertSql(sql, params);
  const stmt = db.prepare(convertedSql);
  const rows = stmt.all(convertedParams);
  stmt.free();
  return { rows, rowCount: rows.length };
}

export function exec(sql, params = []) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  const { sql: convertedSql, params: convertedParams } = convertSql(sql, params);
  const stmt = db.prepare(convertedSql);
  const result = stmt.run(convertedParams);
  stmt.free();
  return result;
}

export function prepare(sql) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  const { sql: convertedSql } = convertSql(sql, []);
  return db.prepare(convertedSql);
}

export function transaction(fn) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  db.exec('BEGIN');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* keep original error */ }
    throw error;
  }
}

export function close() {
  if (db) db.close();
  db = null;
}

export async function withTransaction(fn) {
  return transaction(fn);
}

export default { query, exec, prepare, transaction, close, withTransaction, initDatabase, get db() { return db; } };

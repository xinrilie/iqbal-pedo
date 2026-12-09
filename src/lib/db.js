import { createRequire } from 'node:module';
import { config } from '../config.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const dbPath = config.DB_PATH ?? './db/gcims_offline.db';
export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function convertSql(sql, params) {
  const newParams = [];

  // Handle ANY($n::uuid[]) -> IN (SELECT value FROM json_each(?))
  // Must run before $n conversion because ANY($n) contains $n.
  sql = sql.replace(/= ANY\((\$(\d+))::uuid\[\]\)/gi, (_match, _placeholder, nStr) => {
    const idx = parseInt(nStr, 10) - 1;
    const val = params[idx];
    newParams[idx] = Array.isArray(val) ? JSON.stringify(val) : val;
    return `IN (SELECT value FROM json_each(?))`;
  });

  // Convert remaining $n -> ?
  sql = sql.replace(/\$(\d+)/g, (_match, nStr) => {
    const idx = parseInt(nStr, 10) - 1;
    if (newParams[idx] === undefined) {
      newParams[idx] = params[idx];
    }
    return '?';
  });

  // Fill any remaining params not yet assigned
  for (let i = 0; i < params.length; i += 1) {
    if (newParams[i] === undefined) {
      newParams[i] = params[i];
    }
  }

  // PostgreSQL-specific function / syntax conversions
  sql = sql.replace(/jsonb_build_object\(/gi, 'json_object(');
  sql = sql.replace(/::(uuid|text|bigint|boolean|numeric|integer|timestamp)/gi, '');
  sql = sql.replace(/\s+FOR\s+UPDATE/gi, '');
  sql = sql.replace(/\s+FOR\s+SHARE/gi, '');

  return { sql, params: newParams };
}

export function query(sql, params = []) {
  const { sql: convertedSql, params: convertedParams } = convertSql(sql, params);
  const stmt = db.prepare(convertedSql);
  const rows = stmt.all(convertedParams);
  return { rows, rowCount: rows.length };
}

export function exec(sql, params = []) {
  const { sql: convertedSql, params: convertedParams } = convertSql(sql, params);
  const stmt = db.prepare(convertedSql);
  return stmt.run(convertedParams);
}

export function prepare(sql) {
  const { sql: convertedSql } = convertSql(sql, []);
  return db.prepare(convertedSql);
}

export function transaction(fn) {
  return db.transaction(fn)();
}

export function close() {
  db.close();
}

export async function withTransaction(fn) {
  return db.transaction(fn)();
}

export default { query, exec, prepare, transaction, close, withTransaction, db };

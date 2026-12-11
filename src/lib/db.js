import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js').default;

export let db = null;

const dbFile = () => config.DB_PATH ?? './db/gcims_offline.db';

let factory = null;
let rawExec = null;
let txDepth = 0;
let txChain = Promise.resolve();
const idPkCache = new Map();

export async function initDatabase() {
  if (!factory) factory = await initSqlJs();
  const file = dbFile();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const empty = new factory.Database();
    fs.writeFileSync(file, Buffer.from(empty.export()));
    empty.close();
  }
  if (db) db.close();
  db = new factory.Database(fs.readFileSync(file));
  rawExec = db.exec.bind(db);
  rawExec('PRAGMA foreign_keys = ON');
  // Services were written against a pg-style client ({ query, exec }); attach
  // query to the raw sql.js handle so existing imports keep working. exec is
  // deliberately NOT overridden: sql.js uses it internally (export() breaks).
  db.query = (sql, params) => query(sql, params);
  idPkCache.clear();
  return db;
}

function persist() {
  if (!db) return;
  const file = dbFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, file);
}

export function close() {
  if (db) {
    persist();
    db.close();
    db = null;
  }
  txDepth = 0;
}

function normalizeParam(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

// shortcut: dialect translation is regex-based for the PG patterns this codebase
// actually uses. Upgrade to per-query rewrites if a pattern stops translating.
function convertSql(sql, params = []) {
  const bound = [];
  let out = String(sql);

  // Advisory locks exist to serialize writers across connections; the single
  // sql.js connection plus the transaction queue below already serialize them.
  out = out.replace(/hashtextextended\(\$\d+,\s*0\)/gi, '0');
  out = out.replace(/pg_advisory_xact_lock\(\s*0\s*\)/gi, '1');

  // Time-zone conversions -> plain dates (single outlet; outlet tz is not applied).
  out = out.replace(/\(\(\$(\d+)::date\s*\+\s*(\d+)\)::timestamp\s+AT\s+TIME\s+ZONE\s+[\w.$]+\)/gi,
    (_m, n, d) => `date($${n}, '+${d} days')`);
  out = out.replace(/\(now\(\)\s+AT\s+TIME\s+ZONE\s+[^)]+\)::date\s*\+\s*(\d+)/gi,
    (_m, d) => `date('now', '+${d} days')`);
  out = out.replace(/\(\$(\d+)::date::timestamp\s+AT\s+TIME\s+ZONE\s+[\w.$]+\)/gi,
    (_m, n) => `date($${n})`);
  out = out.replace(/\(now\(\)\s+AT\s+TIME\s+ZONE\s+[^)]+\)/gi, "date('now')");
  out = out.replace(/\(([\w.]+)\s+AT\s+TIME\s+ZONE\s+[\w.]+\)/gi,
    (_m, col) => `date(${col})`);

  // Placeholders: expand every $n occurrence to its own ? (handles repeats and
  // out-of-order references) and translate = ANY($n::uuid[]) to a json_each IN.
  let sawPgPlaceholder = false;
  out = out.replace(/=\s*ANY\(\$(\d+)::[\w\[\]]+\)|\bANY\(\$(\d+)::[\w\[\]]+\)|\$(\d+)/g,
    (_m, anyEq, anyBare, plain) => {
      sawPgPlaceholder = true;
      const idx = Number(anyEq ?? anyBare ?? plain) - 1;
      const value = params[idx];
      if (anyEq !== undefined) {
        bound.push(JSON.stringify(Array.isArray(value) ? value : [value]));
        return ' IN (SELECT value FROM json_each(?))';
      }
      if (anyBare !== undefined) {
        bound.push(JSON.stringify(Array.isArray(value) ? value : [value]));
        return '(SELECT value FROM json_each(?))';
      }
      bound.push(normalizeParam(value));
      return '?';
    });
  if (!sawPgPlaceholder) {
    // '?' style (or no placeholders left after advisory-lock removal): bind
    // only as many params as there are '?' markers.
    const qCount = (out.match(/\?/g) ?? []).length;
    for (const value of params.slice(0, qCount)) bound.push(normalizeParam(value));
  }

  out = out.replace(/\bgcims\./gi, '');
  out = out.replace(/::[a-zA-Z_][\w]*(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\[\])?/g, '');
  out = out.replace(/\bnow\(\)/gi, "datetime('now')");
  out = out.replace(/\bTRUE\b/g, '1');
  out = out.replace(/\bFALSE\b/g, '0');
  out = out.replace(/\bILIKE\b/gi, 'LIKE');
  out = out.replace(/jsonb_build_object\(/gi, 'json_object(');
  out = out.replace(/json_build_object\(/gi, 'json_object(');
  out = out.replace(/\s+FOR\s+(UPDATE|SHARE)(\s+OF\s+[\w.]+)?(\s+SKIP\s+LOCKED)?/gi, '');
  out = out.replace(/\bUPDATE\s+(\w+)\s+(?!SET\b)([a-zA-Z_]\w*)\s+SET\b/gi, 'UPDATE $1 AS $2 SET');
  out = out.replace(/\bIS\s+NOT\s+DISTINCT\s+FROM\b/gi, 'IS');
  out = out.replace(/\bIS\s+DISTINCT\s+FROM\b/gi, 'IS NOT');
  out = out.replace(/split_part\(([\w.]+),\s*'@',\s*1\)/gi,
    (_m, col) => `substr(${col},1,instr(${col},'@')-1)`);

  // Tables with a TEXT id primary key relied on gen_random_uuid() defaults in
  // PostgreSQL; supply the id here when the INSERT omits it.
  const insert = out.match(/^(\s*INSERT\s+INTO\s+)"?(\w+)"?\s*\(([^)]*)\)/i);
  if (insert && !/\),\s*\(/.test(out.slice(insert[0].length))) {
    const columns = insert[3].split(',').map((c) => c.trim().replace(/"/g, '').toLowerCase());
    const table = insert[2];
    if (!columns.includes('id') && tableHasTextIdPk(table)) {
      const valuesAt = out.indexOf('VALUES', insert[0].length);
      const openParen = valuesAt === -1 ? -1 : out.indexOf('(', valuesAt);
      if (openParen !== -1) {
        // Find the matching close paren of the VALUES list (skipping strings).
        let depth = 0;
        let closeParen = -1;
        let inString = false;
        for (let i = openParen; i < out.length; i += 1) {
          const ch = out[i];
          if (inString) {
            if (ch === "'") {
              if (out[i + 1] === "'") i += 1;
              else inString = false;
            }
          } else if (ch === "'") inString = true;
          else if (ch === '(') depth += 1;
          else if (ch === ')') {
            depth -= 1;
            if (depth === 0) { closeParen = i; break; }
          }
        }
        if (closeParen !== -1) {
          out = out.slice(0, insert[0].length - 1) + ', id)' + out.slice(insert[0].length);
          const shifted = closeParen + 4; // ', id' inserted before the column list closes
          out = out.slice(0, shifted) + ', ?' + out.slice(shifted);
          bound.push(randomUUID());
        }
      }
    }
  }

  return { sql: out, params: bound };
}

function tableHasTextIdPk(table) {
  if (idPkCache.has(table)) return idPkCache.get(table);
  let has = false;
  try {
    const stmt = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?");
    stmt.bind([table]);
    if (stmt.step()) {
      const ddl = stmt.getAsObject().sql ?? '';
      has = /\bid\s+TEXT\s+PRIMARY\s+KEY\b/i.test(ddl);
    }
    stmt.free();
  } catch { /* table may not exist yet */ }
  idPkCache.set(table, has);
  return has;
}

const MUTATION = /\b(INSERT\s+INTO|UPDATE\s+["\w]+|DELETE\s+FROM)\b/i;

function runConverted(sql, params) {
  const converted = convertSql(sql, params);
  let stmt = null;
  try {
    stmt = db.prepare(converted.sql);
    if (converted.params.length) stmt.bind(converted.params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return { rows, rowCount: rows.length, convertedSql: converted.sql };
  } catch (error) {
    console.error('DBSQLERR', error.message, '||', converted.sql.slice(0, 400), '|| nparams', converted.params.length);
    throw error;
  } finally {
    if (stmt) stmt.free();
  }
}

export function query(sql, params = []) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  const result = runConverted(sql, params);
  if (txDepth === 0 && MUTATION.test(result.convertedSql)) persist();
  return { rows: result.rows, rowCount: result.rowCount };
}

export function exec(sql, params = []) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  const result = runConverted(sql, params);
  if (txDepth === 0 && MUTATION.test(result.convertedSql)) persist();
  return { changes: db.getRowsModified(), rowCount: result.rowCount };
}

// Multi-statement scripts (schema/seeds) with the same dialect translation.
export function execScript(sql) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  rawExec(convertSql(String(sql), []).sql);
  if (txDepth === 0) persist();
}

export function prepare(sql) {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db.prepare(convertSql(sql, []).sql);
}

const client = { query, exec };

async function runInTransaction(fn) {
  if (txDepth > 0) return fn(client);
  rawExec('BEGIN');
  txDepth = 1;
  try {
    const result = await fn(client);
    rawExec('COMMIT');
    txDepth = 0;
    persist();
    return result;
  } catch (error) {
    txDepth = 0;
    try { rawExec('ROLLBACK'); } catch { /* keep original error */ }
    throw error;
  }
}

export function withTransaction(fn) {
  if (txDepth > 0) return fn(client);
  const run = txChain.then(() => runInTransaction(fn));
  txChain = run.catch(() => {});
  return run;
}

export function transaction(fn) {
  return withTransaction(fn);
}

export default { query, exec, execScript, prepare, transaction, withTransaction, initDatabase, close, get db() { return db; } };

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-adapter-'));
process.env.DB_PATH = path.join(tmpDir, 'probe.db');
process.env.JWT_SECRET = 'adapter-test-secret-adapter-test-secret-1234';
process.env.GCIMS_ALLOW_TEST_ONLY_PAYMENT = 'false';

const { initDatabase, query, exec, withTransaction, close } = await import('../src/lib/db.js');

test.before(async () => {
  await initDatabase();
  exec('CREATE TABLE probe_items (id TEXT PRIMARY KEY, label TEXT, qty INTEGER, active INTEGER)');
});

test.after(() => {
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('query returns rows and translates PG casts, TRUE and now()', () => {
  const { rows } = query("SELECT $1::text AS label, TRUE AS active, (now() IS NOT NULL) AS has_now", ['kopi']);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, 'kopi');
  assert.equal(rows[0].active, 1);
  assert.equal(rows[0].has_now, 1);
});

test('insert with RETURNING returns the generated uuid when id is omitted', () => {
  const { rows } = query('INSERT INTO probe_items (label, qty) VALUES ($1, $2) RETURNING id, label', ['americano', 3]);
  assert.match(rows[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(rows[0].label, 'americano');
});

test('ANY($1::uuid[]) matches by id list', () => {
  const all = query('SELECT id FROM probe_items').rows.map((r) => r.id);
  const { rows } = query('SELECT id FROM probe_items WHERE id = ANY($1::uuid[])', [all]);
  assert.equal(rows.length, all.length);
});

test('boolean parameters bind as 1/0', () => {
  const { rows } = query('SELECT $1::boolean AS yes, (NOT $2::boolean) AS no', [true, true]);
  assert.equal(rows[0].yes, 1);
  assert.equal(rows[0].no, 0);
});

test('async transaction rolls back inserts when the callback throws', async () => {
  await assert.rejects(
    withTransaction(async (client) => {
      assert.equal(typeof client.query, 'function');
      await client.query('INSERT INTO probe_items (label, qty) VALUES ($1, $2)', ['rollback-me', 1]);
      throw new Error('simulated failure');
    }),
    /simulated failure/
  );
  const { rows } = query('SELECT id FROM probe_items WHERE label = $1', ['rollback-me']);
  assert.equal(rows.length, 0);
});

test('committed transaction persists across close and reopen', async () => {
  await withTransaction(async (client) => {
    await client.query('INSERT INTO probe_items (label, qty) VALUES ($1, $2)', ['persist-me', 7]);
  });
  close();
  await initDatabase();
  const { rows } = query('SELECT qty FROM probe_items WHERE label = $1', ['persist-me']);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].qty), 7);
});

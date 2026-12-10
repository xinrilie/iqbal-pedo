import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-pin-'));
process.env.DB_PATH = path.join(tmpDir, 'pin.db');
process.env.JWT_SECRET = 'pin-test-secret-pin-test-secret-12345';
process.env.NODE_ENV = 'test';

const { initDatabase, execScript, query, close } = await import('../src/lib/db.js');
const { loginWithPin } = await import('../src/auth.js');

const companyId = randomUUID();
const outletId = randomUUID();
const userId = randomUUID();

test.before(async () => {
  await initDatabase();
  execScript(fs.readFileSync(new URL('../db/sqlite_schema.sql', import.meta.url), 'utf8'));
  query('INSERT INTO companies (id, code, name, is_active) VALUES ($1,$2,$3,1)', [companyId, 'GOURMET-COFFEE', 'Pin Co']);
  query('INSERT INTO outlets (id, company_id, code, name, timezone_name, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [outletId, companyId, 'MAIN', 'Pin Outlet', 'Asia/Jakarta']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name, location_type, is_active) VALUES ($1,$2,$3,$4,$5,$6,1)',
    [randomUUID(), companyId, outletId, 'MAIN', 'Gudang Utama', 'warehouse']);
  const roleId = query(
    "INSERT INTO roles (company_id, code, name, scope, is_system_role) VALUES ($1,'CASHIER','Kasir','outlet',1) RETURNING id",
    [companyId]).rows[0].id;
  const pinHash = bcrypt.hashSync('654321', 12);
  query(
    'INSERT INTO users (id, full_name, email, password_hash, pin_hash, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [userId, 'Kasir Pin', 'pin@local.test', bcrypt.hashSync('password123', 12), pinHash]);
  query('INSERT INTO company_memberships (company_id, user_id, membership_status) VALUES ($1,$2,$3)',
    [companyId, userId, 'active']);
  query('INSERT INTO user_role_assignments (company_id, user_id, role_id, outlet_id) VALUES ($1,$2,$3,$4)',
    [companyId, userId, roleId, outletId]);
  // Akun tanpa PIN (password saja) tidak boleh cocok dengan PIN apa pun.
  const noPinId = randomUUID();
  query(
    'INSERT INTO users (id, full_name, email, password_hash, is_active) VALUES ($1,$2,$3,$4,1)',
    [noPinId, 'Tanpa Pin', 'nopin@local.test', bcrypt.hashSync('password123', 12)]);
  query('INSERT INTO company_memberships (company_id, user_id, membership_status) VALUES ($1,$2,$3)',
    [companyId, noPinId, 'active']);
  query('INSERT INTO user_role_assignments (company_id, user_id, role_id, outlet_id) VALUES ($1,$2,$3,$4)',
    [companyId, noPinId, roleId, outletId]);
});

test.after(() => {
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('correct PIN logs in with company/outlet scope', async () => {
  const user = await loginWithPin({ pin: '654321' });
  assert.equal(user.id, userId);
  assert.equal(user.company_id, companyId);
  assert.equal(user.outlet_id, outletId);
});

test('wrong PIN is rejected', async () => {
  await assert.rejects(loginWithPin({ pin: '000000' }), (err) => err.statusCode === 401);
});

test('malformed PIN is rejected without matching', async () => {
  await assert.rejects(loginWithPin({ pin: '123' }), (err) => err.statusCode === 401);
  await assert.rejects(loginWithPin({ pin: 'abcdef' }), (err) => err.statusCode === 401);
});

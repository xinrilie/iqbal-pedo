import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-pin-'));
process.env.DB_PATH = path.join(tmpDir, 'pin.db');
process.env.JWT_SECRET = 'x9k2m7q4w8e1r6t3y5u0i9o8p7a6s5d4f3';
process.env.NODE_ENV = 'test';
process.env.GCIMS_ALLOW_TEST_ONLY_PAYMENT = 'false';

const { initDatabase, execScript, query, close } = await import('../src/lib/db.js');
const { buildApp } = await import('../src/app.js');
const { loginWithPin } = await import('../src/auth.js');

const companyId = randomUUID();
const outletId = randomUUID();
let app;
let adminHeaders;
let cashierId;

test.before(async () => {
  await initDatabase();
  execScript(fs.readFileSync(new URL('../db/sqlite_schema.sql', import.meta.url), 'utf8'));
  query('INSERT INTO companies (id, code, name, is_active) VALUES ($1,$2,$3,1)', [companyId, 'GOURMET-COFFEE', 'Pin Co']);
  query('INSERT INTO outlets (id, company_id, code, name, timezone_name, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [outletId, companyId, 'MAIN', 'Pin Outlet', 'Asia/Jakarta']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name, location_type, is_active) VALUES ($1,$2,$3,$4,$5,$6,1)',
    [randomUUID(), companyId, outletId, 'MAIN', 'Gudang Utama', 'warehouse']);
  const permId = query('INSERT INTO permissions (code, module, description) VALUES ($1,$2,$3) RETURNING id',
    ['admin.users.manage', 'admin', 'Manage users']).rows[0].id;
  const adminRoleId = query('INSERT INTO roles (company_id, code, name, scope, is_system_role) VALUES ($1,$2,$3,$4,1) RETURNING id',
    [companyId, 'ADMIN', 'ADMIN', 'company']).rows[0].id;
  query('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1,$2)', [adminRoleId, permId]);
  const cashierRoleId = query('INSERT INTO roles (company_id, code, name, scope, is_system_role) VALUES ($1,$2,$3,$4,1) RETURNING id',
    [companyId, 'CASHIER', 'CASHIER', 'outlet']).rows[0].id;
  function makeUser(username, roleId, outletScope) {
    const userId = randomUUID();
    query('INSERT INTO users (id, full_name, email, password_hash, is_active) VALUES ($1,$2,$3,$4,1)',
      [userId, username, username + '@local.test', bcrypt.hashSync('password123', 12)]);
    query('INSERT INTO company_memberships (company_id, user_id, membership_status) VALUES ($1,$2,$3)',
      [companyId, userId, 'active']);
    query('INSERT INTO user_role_assignments (company_id, user_id, role_id, outlet_id) VALUES ($1,$2,$3,$4)',
      [companyId, userId, roleId, outletScope]);
    return userId;
  }
  makeUser('admin', adminRoleId, null);
  cashierId = makeUser('cashier', cashierRoleId, outletId);
  app = await buildApp();
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'password123' } });
  assert.equal(login.statusCode, 200, login.body);
  adminHeaders = {
    cookie: login.headers['set-cookie'].split(';')[0],
    'x-csrf-token': login.json().csrf_token,
    'content-type': 'application/json'
  };
});

test.after(async () => {
  await app?.close();
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('admin can set a cashier PIN and the cashier can log in with it', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/cashiers/' + cashierId + '/pin',
    headers: adminHeaders,
    payload: { pin: '654321' }
  });
  assert.equal(res.statusCode, 200, res.body);
  const user = await loginWithPin({ pin: '654321' });
  assert.equal(user.id, cashierId);
});

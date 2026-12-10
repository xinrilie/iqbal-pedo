import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-expenses-'));
process.env.DB_PATH = path.join(tmpDir, 'expenses.db');
process.env.JWT_SECRET = 'x9k2m7q4w8e1r6t3y5u0i9o8p7a6s5d4f3';
process.env.NODE_ENV = 'test';
process.env.GCIMS_ALLOW_TEST_ONLY_PAYMENT = 'false';

const { initDatabase, execScript, query, close } = await import('../src/lib/db.js');
const { buildApp } = await import('../src/app.js');

const companyId = randomUUID();
const outletId = randomUUID();
let app;
let adminAuth;
let kasirAuth;
let expenseId;

async function login(username) {
  const res = await app.inject({
    method: 'POST', url: '/api/v1/auth/login',
    payload: { username, password: 'password123' },
  });
  assert.equal(res.statusCode, 200, res.body);
  return {
    headers: {
      cookie: res.headers['set-cookie'].split(';')[0],
      'x-csrf-token': res.json().csrf_token,
      'content-type': 'application/json',
    },
  };
}

test.before(async () => {
  await initDatabase();
  execScript(fs.readFileSync(new URL('../db/sqlite_schema.sql', import.meta.url), 'utf8'));
  query('INSERT INTO companies (id, code, name, is_active) VALUES ($1,$2,$3,1)', [companyId, 'GOURMET-COFFEE', 'Expense Co']);
  query('INSERT INTO outlets (id, company_id, code, name, timezone_name, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [outletId, companyId, 'MAIN', 'Expense Outlet', 'Asia/Jakarta']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name, location_type, is_active) VALUES ($1,$2,$3,$4,$5,$6,1)',
    [randomUUID(), companyId, outletId, 'MAIN', 'Gudang Utama', 'warehouse']);
  const permIds = {};
  for (const code of ['admin.sales.read', 'admin.dashboard.read', 'admin.expenses.write', 'pos.order.read']) {
    permIds[code] = query('INSERT INTO permissions (code, module, description) VALUES ($1,$2,$3) RETURNING id',
      [code, code.split('.')[0], code]).rows[0].id;
  }
  async function makeUser(roleCode, scope, outletScope, permissions) {
    const roleId = query(
      'INSERT INTO roles (company_id, code, name, scope, is_system_role) VALUES ($1,$2,$3,$4,1) RETURNING id',
      [companyId, roleCode, roleCode, scope]).rows[0].id;
    for (const code of permissions) {
      query('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1,$2)', [roleId, permIds[code]]);
    }
    const userId = randomUUID();
    query('INSERT INTO users (id, full_name, email, password_hash, is_active) VALUES ($1,$2,$3,$4,1)',
      [userId, roleCode, roleCode.toLowerCase() + '@local.test', bcrypt.hashSync('password123', 12)]);
    query('INSERT INTO company_memberships (company_id, user_id, membership_status) VALUES ($1,$2,$3)',
      [companyId, userId, 'active']);
    query('INSERT INTO user_role_assignments (company_id, user_id, role_id, outlet_id) VALUES ($1,$2,$3,$4)',
      [companyId, userId, roleId, outletScope]);
    return userId;
  }
  await makeUser('ADMIN', 'company', null, ['admin.sales.read', 'admin.dashboard.read', 'admin.expenses.write']);
  await makeUser('CASHIER', 'outlet', outletId, ['pos.order.read']);
  app = await buildApp();
  adminAuth = await login('admin');
  kasirAuth = await login('cashier');
});

test.after(async () => {
  await app?.close();
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('admin can record an expense and see it in list and sales summary', async () => {
  const created = await app.inject({
    method: 'POST', url: '/api/v1/admin/expenses', headers: adminAuth.headers,
    payload: { expense_date: '2026-12-10', category: 'Listrik', amount: 150000, note: 'Token listrik' },
  });
  assert.equal(created.statusCode, 201, created.body);
  expenseId = created.json().expense.id;
  assert.equal(created.json().expense.amount, 150000);

  const list = await app.inject({
    method: 'GET', url: '/api/v1/admin/expenses?from=2026-12-01&to=2026-12-31', headers: adminAuth.headers,
  });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().total_amount, 150000);
  assert.equal(list.json().data.length, 1);

  const sales = await app.inject({
    method: 'GET', url: '/api/v1/admin/sales?from=2026-12-01&to=2026-12-31', headers: adminAuth.headers,
  });
  assert.equal(sales.statusCode, 200, sales.body);
  assert.equal(sales.json().summary.expenses_amount, 150000);
  assert.equal(sales.json().summary.net_amount, -150000);
});

test('cashier cannot create expenses', async () => {
  const res = await app.inject({
    method: 'POST', url: '/api/v1/admin/expenses', headers: kasirAuth.headers,
    payload: { expense_date: '2026-12-10', category: 'Air', amount: 50000 },
  });
  assert.equal(res.statusCode, 403, res.body);
});

test('zero amount expense is rejected', async () => {
  const res = await app.inject({
    method: 'POST', url: '/api/v1/admin/expenses', headers: adminAuth.headers,
    payload: { expense_date: '2026-12-10', category: 'Air', amount: 0 },
  });
  assert.equal(res.statusCode, 400, res.body);
});

test('admin can delete an expense', async () => {
  const res = await app.inject({
    method: 'DELETE', url: '/api/v1/admin/expenses/' + expenseId, headers: adminAuth.headers,
  });
  assert.equal(res.statusCode, 200, res.body);
  const list = await app.inject({
    method: 'GET', url: '/api/v1/admin/expenses?from=2026-12-01&to=2026-12-31', headers: adminAuth.headers,
  });
  assert.equal(list.json().total_amount, 0);
  assert.equal(list.json().data.length, 0);
});

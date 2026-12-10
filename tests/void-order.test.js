import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-void-'));
process.env.DB_PATH = path.join(tmpDir, 'void.db');
process.env.JWT_SECRET = 'void-test-secret-void-test-secret-12345';
process.env.NODE_ENV = 'test';

const dbMod = await import('../src/lib/db.js');
const { initDatabase, execScript, query, close } = dbMod;
const { voidConfirmedOrder } = await import('../src/lib/payment-service.js');

const companyId = randomUUID();
const outletId = randomUUID();
const locationId = randomUUID();
const userId = randomUUID();
let variantId;

async function seedPaidOrder(suffix, { ticket = false } = {}) {
  const orderId = randomUUID();
  query(
    `INSERT INTO sales_orders (id, company_id, outlet_id, stock_location_id, order_number, order_type, status,
       gross_subtotal_amount, grand_total_amount, created_by, cashier_user_id, placed_at, confirmed_at, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,'takeaway','confirmed',30000,30000,$6,$6,datetime('now'),datetime('now'),$7)`,
    [orderId, companyId, outletId, locationId, 'ORD-' + suffix, userId, 'ord-' + suffix]);
  const lineId = randomUUID();
  const recipeVersionId = query('SELECT id FROM recipe_versions LIMIT 1').rows[0].id;
  query(
    `INSERT INTO sales_order_items (id, company_id, order_id, line_no, menu_variant_id, recipe_version_id,
       menu_name_snapshot, variant_name_snapshot, quantity, unit_price_amount, gross_amount, discount_amount,
       tax_rate, tax_amount, total_amount)
     VALUES ($1,$2,$3,1,$4,$5,'Susu Uji','Reguler',1,30000,30000,0,0,0,30000)`,
    [lineId, companyId, orderId, variantId, recipeVersionId]);
  const itemId = query('SELECT id FROM inventory_items LIMIT 1').rows[0].id;
  const snapId = randomUUID();
  query(
    `INSERT INTO sales_order_item_recipe_lines (id, company_id, sales_order_item_id, line_no, inventory_item_id,
       item_name_snapshot, sku_snapshot, base_uom_code_snapshot, quantity_base)
     VALUES ($1,$2,$3,1,$4,'Susu Uji','TEST-MILK','UNT',2)`,
    [snapId, companyId, lineId, itemId]);
  const consumptionId = randomUUID();
  query(
    `INSERT INTO stock_ledger (id, company_id, outlet_id, stock_location_id, inventory_item_id, movement_type,
       quantity_delta_base, occurred_at, source_type, source_id, source_line_id, idempotency_key, actor_user_id)
     VALUES ($1,$2,$3,$4,$5,'sale_consumption',-2,datetime('now'),'sale',$6,$7,$8,$9)`,
    [consumptionId, companyId, outletId, locationId, itemId, orderId, snapId, 'sale-' + suffix, userId]);
  const paymentId = randomUUID();
  query(
    `INSERT INTO payments (id, company_id, order_id, payment_number, method, status, amount, currency_code,
       idempotency_key, initiated_at, confirmed_at, cash_received_amount, cash_change_amount, created_by)
     VALUES ($1,$2,$3,$4,'cash','succeeded',30000,'IDR',$5,datetime('now'),datetime('now'),30000,0,$6)`,
    [paymentId, companyId, orderId, 'PAY-' + suffix, 'pay-' + suffix, userId]);
  let ticketId = null;
  if (ticket) {
    ticketId = randomUUID();
    query(
      `INSERT INTO kitchen_tickets (id, company_id, outlet_id, order_id, ticket_number, status)
       VALUES ($1,$2,$3,$4,$5,'queued')`,
      [ticketId, companyId, outletId, orderId, 'KDS-' + suffix]);
    query(
      `INSERT INTO kitchen_ticket_items (id, company_id, kitchen_ticket_id, order_id, sales_order_item_id,
         line_no, menu_name_snapshot, variant_name_snapshot, quantity, status)
       VALUES ($1,$2,$3,$4,$5,1,'Susu Uji','Reguler',1,'queued')`,
      [randomUUID(), companyId, ticketId, orderId, lineId]);
  }
  return { orderId, paymentId, consumptionId, ticketId };
}

test.before(async () => {
  await initDatabase();
  execScript(fs.readFileSync(new URL('../db/sqlite_schema.sql', import.meta.url), 'utf8'));
  query('INSERT INTO companies (id, code, name, is_active) VALUES ($1,$2,$3,1)', [companyId, 'VOID-CO', 'Void Co']);
  query('INSERT INTO outlets (id, company_id, code, name, timezone_name, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [outletId, companyId, 'MAIN', 'Void Outlet', 'Asia/Jakarta']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name, location_type, is_active) VALUES ($1,$2,$3,$4,$5,$6,1)',
    [locationId, companyId, outletId, 'MAIN', 'Gudang Utama', 'warehouse']);
  const uomId = query("INSERT INTO uoms (code, name, dimension, decimal_scale, is_active) VALUES ('UNT','Unit','count',3,1) RETURNING id").rows[0].id;
  const itemId = query(
    'INSERT INTO inventory_items (company_id, sku, name, base_uom_id, track_lot, track_expiry, is_active) VALUES ($1,$2,$3,$4,0,0,1) RETURNING id',
    [companyId, 'TEST-MILK', 'Susu Uji', uomId]).rows[0].id;
  const menuId = query('INSERT INTO menus (company_id, code, name, is_active) VALUES ($1,$2,$3,1) RETURNING id',
    [companyId, 'TEST-MENU', 'Susu Uji']).rows[0].id;
  variantId = query(
    "INSERT INTO menu_variants (company_id, menu_id, code, name, price_amount, product_type, is_active) VALUES ($1,$2,'REG','Reguler',30000,'prepared',1) RETURNING id",
    [companyId, menuId]).rows[0].id;
  const recipeId = query('INSERT INTO recipes (company_id, menu_variant_id, name) VALUES ($1,$2,$3) RETURNING id',
    [companyId, variantId, 'Resep Uji']).rows[0].id;
  const versionId = query(
    "INSERT INTO recipe_versions (company_id, recipe_id, version_no, status, effective_from) VALUES ($1,$2,1,'active','2020-01-01') RETURNING id",
    [companyId, recipeId]).rows[0].id;
  query('INSERT INTO recipe_items (company_id, recipe_version_id, line_no, inventory_item_id, quantity_base) VALUES ($1,$2,1,$3,2)',
    [companyId, versionId, itemId]);
  query(
    `INSERT INTO stock_ledger (id, company_id, outlet_id, stock_location_id, inventory_item_id, movement_type,
       quantity_delta_base, occurred_at, source_type, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,'opening_balance',100,datetime('now'),'opening','open-void-test')`,
    [randomUUID(), companyId, outletId, locationId, itemId]);
});

test.after(() => {
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('void restores stock, voids payment, cancels active ticket, and audits', async () => {
  const { orderId, paymentId, consumptionId, ticketId } = await seedPaidOrder('A1', { ticket: true });
  const result = await voidConfirmedOrder({
    companyId, outletId, userId, orderId, reason: 'Salah input pesanan', restoreStock: true,
  });
  assert.equal(result.status, 'voided');
  assert.equal(result.restoredMovements, 1);

  const order = query('SELECT status, void_reason, voided_by FROM sales_orders WHERE id = $1', [orderId]).rows[0];
  assert.equal(order.status, 'voided');
  assert.equal(order.void_reason, 'Salah input pesanan');
  assert.equal(order.voided_by, userId);

  const payment = query('SELECT status FROM payments WHERE id = $1', [paymentId]).rows[0];
  assert.equal(payment.status, 'voided');

  const net = query(
    "SELECT COALESCE(SUM(quantity_delta_base),0) AS net FROM stock_ledger WHERE source_type IN ('sale','return') AND source_id = $1",
    [orderId]).rows[0].net;
  assert.equal(Number(net), 0);
  const reversal = query(
    "SELECT movement_type, quantity_delta_base, reversal_of_ledger_id FROM stock_ledger WHERE movement_type = 'return_to_stock' AND source_id = $1",
    [orderId]).rows[0];
  assert.equal(Number(reversal.quantity_delta_base), 2);
  assert.equal(reversal.reversal_of_ledger_id, consumptionId);

  const ticket = query('SELECT status FROM kitchen_tickets WHERE id = $1', [ticketId]).rows[0];
  assert.equal(ticket.status, 'cancelled');

  const audit = query(
    "SELECT action FROM audit_logs WHERE action = 'pos.order.voided' AND entity_id = $1", [orderId]).rows;
  assert.equal(audit.length, 1);
});

test('voiding an already voided order conflicts', async () => {
  const { orderId } = await seedPaidOrder('A2');
  await voidConfirmedOrder({ companyId, outletId, userId, orderId, reason: 'Uji void ganda', restoreStock: true });
  await assert.rejects(
    voidConfirmedOrder({ companyId, outletId, userId, orderId, reason: 'Uji void ganda', restoreStock: true }),
    (err) => err.code === 'ORDER_ALREADY_VOIDED');
});

test('void without stock restore leaves consumption in place', async () => {
  const { orderId } = await seedPaidOrder('A3');
  const result = await voidConfirmedOrder({
    companyId, outletId, userId, orderId, reason: 'Pelanggan batal di meja', restoreStock: false,
  });
  assert.equal(result.restoredMovements, 0);
  const net = query(
    "SELECT COALESCE(SUM(quantity_delta_base),0) AS net FROM stock_ledger WHERE source_type IN ('sale','return') AND source_id = $1",
    [orderId]).rows[0].net;
  assert.equal(Number(net), -2);
});

test('draft order cannot be voided as a paid order', async () => {
  const orderId = randomUUID();
  query(
    `INSERT INTO sales_orders (id, company_id, outlet_id, stock_location_id, order_number, order_type, status,
       gross_subtotal_amount, grand_total_amount, created_by, cashier_user_id, idempotency_key)
     VALUES ($1,$2,$3,$4,'ORD-DRAFT','takeaway','draft',30000,30000,$5,$5,'ord-draft')`,
    [orderId, companyId, outletId, locationId, userId]);
  await assert.rejects(
    voidConfirmedOrder({ companyId, outletId, userId, orderId, reason: 'Uji draft', restoreStock: true }),
    (err) => err.code === 'ORDER_NOT_VOIDABLE');
});

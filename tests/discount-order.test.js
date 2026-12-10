import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-discount-'));
process.env.DB_PATH = path.join(tmpDir, 'discount.db');
process.env.JWT_SECRET = 'discount-test-secret-discount-test-1234';
process.env.NODE_ENV = 'test';

const { initDatabase, execScript, query, close } = await import('../src/lib/db.js');
const { createDraftOrder } = await import('../src/lib/order-service.js');

const companyId = randomUUID();
const outletId = randomUUID();
const locationId = randomUUID();
const userId = randomUUID();
let variantA;
let variantB;
let seq = 0;

function orderBody(lines, discount) {
  seq += 1;
  const body = {
    order_type: 'takeaway',
    stock_location_id: locationId,
    lines,
  };
  if (discount) {
    body.discount_type = discount.type;
    body.discount_value = discount.value;
  }
  return { body, key: 'discount-test-key-' + String(seq).padStart(4, '0') + '-abcdef' };
}

async function create(lines, discount) {
  const { body, key } = orderBody(lines, discount);
  const result = await createDraftOrder({ companyId, outletId, userId, idempotencyKey: key, body });
  return result.order;
}

test.before(async () => {
  await initDatabase();
  execScript(fs.readFileSync(new URL('../db/sqlite_schema.sql', import.meta.url), 'utf8'));
  query('INSERT INTO companies (id, code, name, is_active) VALUES ($1,$2,$3,1)', [companyId, 'DISC-CO', 'Discount Co']);
  query('INSERT INTO outlets (id, company_id, code, name, timezone_name, is_active) VALUES ($1,$2,$3,$4,$5,1)',
    [outletId, companyId, 'MAIN', 'Discount Outlet', 'Asia/Jakarta']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name, location_type, is_active) VALUES ($1,$2,$3,$4,$5,$6,1)',
    [locationId, companyId, outletId, 'MAIN', 'Gudang Utama', 'warehouse']);
  query(
    `INSERT INTO cashier_shifts (id, company_id, outlet_id, cashier_user_id, status, opening_cash_amount)
     VALUES ($1,$2,$3,$4,'open',100000)`,
    [randomUUID(), companyId, outletId, userId]);
  const uomId = query("INSERT INTO uoms (code, name, dimension, decimal_scale, is_active) VALUES ('UNT','Unit','count',3,1) RETURNING id").rows[0].id;
  const itemId = query(
    'INSERT INTO inventory_items (company_id, sku, name, base_uom_id, track_lot, track_expiry, is_active) VALUES ($1,$2,$3,$4,0,0,1) RETURNING id',
    [companyId, 'DISC-ITEM', 'Bahan Uji', uomId]).rows[0].id;
  const menuId = query('INSERT INTO menus (company_id, code, name, is_active) VALUES ($1,$2,$3,1) RETURNING id',
    [companyId, 'DISC-MENU', 'Menu Uji']).rows[0].id;
  async function makeVariant(code, price) {
    const variantId = query(
      "INSERT INTO menu_variants (company_id, menu_id, code, name, price_amount, product_type, is_active) VALUES ($1,$2,$3,'Reguler',$4,'prepared',1) RETURNING id",
      [companyId, menuId, code, price]).rows[0].id;
    const recipeId = query('INSERT INTO recipes (company_id, menu_variant_id, name) VALUES ($1,$2,$3) RETURNING id',
      [companyId, variantId, 'Resep ' + code]).rows[0].id;
    const versionId = query(
      "INSERT INTO recipe_versions (company_id, recipe_id, version_no, status, effective_from) VALUES ($1,$2,1,'active','2020-01-01') RETURNING id",
      [companyId, recipeId]).rows[0].id;
    query('INSERT INTO recipe_items (company_id, recipe_version_id, line_no, inventory_item_id, quantity_base) VALUES ($1,$2,1,$3,1)',
      [companyId, versionId, itemId]);
    return variantId;
  }
  variantA = await makeVariant('A', 30000);
  variantB = await makeVariant('B', 10000);
});

test.after(() => {
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('percent discount allocates per line and reduces grand total', async () => {
  const order = await create(
    [
      { menu_variant_id: variantA, quantity: '1' },
      { menu_variant_id: variantB, quantity: '1' },
    ],
    { type: 'percent', value: 1000 }); // 10% dalam basis point
  assert.equal(order.gross_subtotal_amount, 40000);
  assert.equal(order.discount_amount, 4000);
  assert.equal(order.grand_total_amount, 36000);
  assert.deepEqual(order.lines.map((l) => l.discount_amount), [3000, 1000]);
});

test('fixed discount allocates proportionally with integer remainder on first lines', async () => {
  const order = await create(
    [
      { menu_variant_id: variantA, quantity: '1' },
      { menu_variant_id: variantB, quantity: '1' },
    ],
    { type: 'fixed', value: 5000 });
  assert.equal(order.discount_amount, 5000);
  assert.equal(order.grand_total_amount, 35000);
  assert.deepEqual(order.lines.map((l) => l.discount_amount), [3750, 1250]);

  const remainderOrder = await create(
    [
      { menu_variant_id: variantB, quantity: '1' },
      { menu_variant_id: variantB, quantity: '1' },
      { menu_variant_id: variantB, quantity: '1' },
    ],
    { type: 'fixed', value: 1000 });
  assert.deepEqual(remainderOrder.lines.map((l) => l.discount_amount), [334, 333, 333]);
  assert.equal(remainderOrder.grand_total_amount, 29000);
});

test('discount exceeding subtotal is rejected', async () => {
  await assert.rejects(
    create([{ menu_variant_id: variantB, quantity: '1' }], { type: 'fixed', value: 10001 }),
    (err) => err.code === 'DISCOUNT_EXCEEDS_SUBTOTAL');
});

test('percent above 100% is rejected', async () => {
  await assert.rejects(
    create([{ menu_variant_id: variantB, quantity: '1' }], { type: 'percent', value: 10001 }),
    (err) => err.code === 'DISCOUNT_INVALID');
});

test('tax is computed after discount', async () => {
  const settingId = randomUUID();
  try {
    query(
      `INSERT INTO system_settings (id, company_id, outlet_id, setting_key, setting_value)
       VALUES ($1,$2,$3,'pos.tax_rate','0.1')`,
      [settingId, companyId, outletId]);
    const order = await create(
      [
        { menu_variant_id: variantA, quantity: '1' },
        { menu_variant_id: variantB, quantity: '1' },
      ],
      { type: 'percent', value: 1000 });
    assert.equal(order.tax_amount, 3600);
    assert.equal(order.grand_total_amount, 39600);
    assert.deepEqual(order.lines.map((l) => l.tax_amount), [2700, 900]);
  } finally {
    query('DELETE FROM system_settings WHERE id = $1', [settingId]);
  }
});

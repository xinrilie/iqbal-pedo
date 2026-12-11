import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcims-stocktake-'));
process.env.DB_PATH = path.join(tmpDir, 'stocktake.db');
process.env.JWT_SECRET = 'stocktake-test-secret-stocktake-test-1234';
process.env.GCIMS_ALLOW_TEST_ONLY_PAYMENT = 'false';

const { initDatabase, execScript, query, close } = await import('../src/lib/db.js');
const { createStocktake, countStocktakeLine, submitStocktake, approveStocktake, postStocktake } = await import('../src/lib/stocktake-service.js');

const companyId = randomUUID();
const outletId = randomUUID();
const userId = randomUUID();
const approverId = randomUUID();
const locationId = randomUUID();
const uomId = randomUUID();
const itemId = randomUUID();

test.before(async () => {
  await initDatabase();
  const schemaPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'sqlite_schema.sql');
  execScript(fs.readFileSync(schemaPath, 'utf8'));
  query('INSERT INTO companies (id, code, name) VALUES ($1, $2, $3)', [companyId, 'STTEST', 'Stocktake Test']);
  query('INSERT INTO outlets (id, company_id, code, name) VALUES ($1, $2, $3, $4)', [outletId, companyId, 'ST01', 'Stocktake Test Outlet']);
  query('INSERT INTO users (id, full_name) VALUES ($1, $2)', [userId, 'Stocktake Maker']);
  query('INSERT INTO users (id, full_name) VALUES ($1, $2)', [approverId, 'Stocktake Approver']);
  query('INSERT INTO stock_locations (id, company_id, outlet_id, code, name) VALUES ($1, $2, $3, $4, $5)', [locationId, companyId, outletId, 'BAR', 'Bar & Dapur']);
  query('INSERT INTO uoms (id, code, name, dimension) VALUES ($1, $2, $3, $4)', [uomId, 'PCS', 'Pieces', 'count']);
  query('INSERT INTO inventory_items (id, company_id, sku, name, base_uom_id) VALUES ($1, $2, $3, $4, $5)', [itemId, companyId, 'TEST-001', 'Test Item', uomId]);
});

test.after(() => {
  try { close(); } catch { /* already closed */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('createStocktake creates a counting stocktake with a generated number on SQLite', async () => {
  const stocktake = await createStocktake({ companyId, outletId, stockLocationId: locationId, userId, notes: 'test' });
  assert.match(stocktake.stocktake_number, /^ST-\d{6,8}-[A-F0-9]{8}$/);
  assert.equal(stocktake.status, 'counting');
  assert.equal(stocktake.lines.length, 1);
  assert.equal(stocktake.lines[0].inventory_item_id, itemId);
});

test('stocktake can be counted, submitted, approved by another admin, and posted on SQLite', async () => {
  const { rows } = query('SELECT id FROM stocktakes WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1', [companyId]);
  const stocktakeId = rows[0].id;
  const counted = await countStocktakeLine({ companyId, outletId, stocktakeId, lineId: countedLineId(stocktakeId), userId, countedQty: '5', reasonCode: 'Opening stock audit', notes: null });
  assert.equal(Number(counted.lines[0].counted_qty_base), 5);
  const submitted = await submitStocktake({ companyId, outletId, stocktakeId, userId });
  assert.equal(submitted.status, 'pending_review');
  const approved = await approveStocktake({ companyId, outletId, stocktakeId, userId: approverId });
  assert.equal(approved.status, 'approved');
  const posted = await postStocktake({ companyId, outletId, stocktakeId, userId: approverId });
  assert.equal(posted.status, 'posted');
  const ledger = query('SELECT COUNT(*) AS movements FROM stock_ledger WHERE source_type = $1 AND source_id = $2', ['stocktake', stocktakeId]);
  assert.equal(Number(ledger.rows[0].movements), 1);
});

function countedLineId(stocktakeId) {
  const { rows } = query('SELECT id FROM stocktake_items WHERE stocktake_id = $1 ORDER BY inventory_item_id LIMIT 1', [stocktakeId]);
  return rows[0].id;
}

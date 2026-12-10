import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

test('receipt print wiring exists from success view through history reprint', async () => {
  const [css, payment, history] = await Promise.all([
    readFile(resolve('public/pos.css'), 'utf8'),
    readFile(resolve('public/js/pos/05-payment.js'), 'utf8'),
    readFile(resolve('public/js/pos/06-history.js'), 'utf8'),
  ]);
  assert.match(css, /@media print/);
  assert.match(css, /@page\s*\{[^}]*80mm/);
  assert.match(css, /\.receipt-card\s*\{[^}]*75mm/);
  assert.match(payment, /#print-receipt.*window\.print\(\)/);
  assert.match(history, /data-print-receipt/);
  assert.match(history, /printReceiptFromHistory/);
  assert.match(history, /\/receipt`/);
  assert.match(history, /showSuccess\(/);
});
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Import SakuPOS sales into GCIMS (BOM stock consumption, historical mode).

Source: a SakuPOS backup .sqlite file (Pengaturan > Backup, VACUUM INTO),
a standard SQLite database with Drift tables (transactions,
transaction_items, products, bundles, bundle_items).

Mapping rules:
- Only transactions with status 'completed' are imported; 'voided' are
  counted and skipped (SakuPOS already restored its own stock for them).
- Items are matched to GCIMS menu variants by exact (case-insensitive)
  product name. Bundle lines are expanded into their component products.
- Any unmapped item or any ingredient shortage aborts the whole import
  before writing anything.
- Stock is consumed per the GCIMS recipe (BOM) frozen at transaction time.
  Lot-tracked items abort: this importer only deducts non-lot stock.
- Idempotent: transactions whose invoiceNo was already imported are skipped.

Usage:
    D:\\Python312\\python.exe -X utf8 scripts\\import_sakupos_sales.py --source sakupos.sqlite --db ./db/gcims_offline.db
"""
import argparse
import sqlite3
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path


def parse_ts(value) -> str:
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts > 1e12:  # milliseconds
            ts /= 1000.0
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
    text = str(value).strip()
    return text.replace('T', ' ')[:19]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, help='SakuPOS backup .sqlite file')
    parser.add_argument('--db', required=True, help='GCIMS SQLite database file')
    args = parser.parse_args()

    src = sqlite3.connect(f'file:{Path(args.source).resolve()}?mode=ro', uri=True)
    src.row_factory = sqlite3.Row
    dst = sqlite3.connect(args.db)
    dst.row_factory = sqlite3.Row

    companies = dst.execute('SELECT id FROM companies').fetchall()
    outlets = dst.execute('SELECT id FROM outlets').fetchall()
    locations = dst.execute(
        "SELECT id FROM stock_locations WHERE outlet_id = ? AND is_active = 1 ORDER BY (code = 'MAIN') DESC, name LIMIT 1",
        (outlets[0]['id'],)).fetchall() if outlets else []
    if len(companies) != 1 or len(outlets) != 1 or not locations:
        raise SystemExit('DB GCIMS harus punya tepat 1 company, 1 outlet, dan >=1 lokasi stok aktif.')
    company_id, outlet_id, location_id = companies[0]['id'], outlets[0]['id'], locations[0]['id']

    products = {r['id']: dict(r) for r in src.execute('SELECT * FROM products')}
    bundle_items: dict[int, list[sqlite3.Row]] = {}
    for r in src.execute('SELECT * FROM bundle_items ORDER BY id'):
        bundle_items.setdefault(r['bundle_id'], []).append(r)
    txs = [dict(r) for r in src.execute('SELECT * FROM transactions ORDER BY created_at, id')]
    voided = sum(1 for t in txs if t['status'] != 'completed')
    txs = [t for t in txs if t['status'] == 'completed']
    if not txs:
        print(f'Tidak ada transaksi completed untuk diimpor (voided dilewati: {voided}).')
        return 0

    existing = {r[0] for r in dst.execute(
        "SELECT idempotency_key FROM sales_orders WHERE idempotency_key LIKE 'sakupos:%'")}
    pending = [t for t in txs if f"sakupos:{t['invoice_no']}" not in existing]
    skipped_dup = len(txs) - len(pending)
    if not pending:
        print(f'Semua transaksi sudah pernah diimpor (duplikat dilewati: {skipped_dup}).')
        return 0

    # --- Resolve every line to a GCIMS variant (preflight, writes nothing) --
    def resolve_variant(name: str):
        return dst.execute(
            '''SELECT mv.id, mv.product_type, mv.retail_inventory_item_id, mv.retail_quantity_base,
                      m.name AS menu_name
                 FROM menu_variants mv JOIN menus m ON m.id = mv.menu_id
                WHERE m.company_id = ? AND lower(trim(m.name)) = lower(trim(?)) AND mv.is_active = 1
                ORDER BY mv.is_default DESC LIMIT 1''', (company_id, name)).fetchone()

    def active_recipe(variant_id: str, at: str):
        return dst.execute(
            '''SELECT rv.id FROM recipes r JOIN recipe_versions rv ON rv.recipe_id = r.id
                WHERE r.menu_variant_id = ? AND rv.status = 'active'
                  AND (rv.effective_from IS NULL OR rv.effective_from <= ?)
                  AND (rv.effective_to IS NULL OR rv.effective_to > ?)
                ORDER BY rv.effective_from DESC LIMIT 1''', (variant_id, at, at)).fetchone()

    unmapped: list[str] = []
    plan = []  # (tx, [(variant_row, qty, unit_price, gross, recipe_row_or_None)])
    for tx in pending:
        lines = src.execute(
            'SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY id', (tx['id'],)).fetchall()
        resolved = []
        for line in lines:
            at = parse_ts(tx['created_at'])
            if line['item_type'] == 'bundle':
                comps = bundle_items.get(line['ref_id'], [])
                if not comps:
                    unmapped.append(f"bundle #{line['ref_id']} ({line['item_name']}) tanpa komponen")
                    continue
                comp_variants = []
                for comp in comps:
                    prod = products.get(comp['product_id'])
                    v = resolve_variant(prod['name']) if prod else None
                    if v is None:
                        unmapped.append(f"komponen bundle {prod['name'] if prod else comp['product_id']}")
                    else:
                        comp_variants.append((dict(v), comp['qty'] * line['qty']))
                if len(comp_variants) != len(comps):
                    continue
                # Split the bundle line total across components by GCIMS variant price.
                prices = []
                for v, _qty in comp_variants:
                    row = dst.execute('SELECT price_amount FROM menu_variants WHERE id = ?', (v['id'],)).fetchone()
                    prices.append(row['price_amount'])
                weights = [p if p > 0 else 1 for p in prices]
                total_w = sum(weights)
                allocated = [line['line_total'] * w // total_w for w in weights]
                allocated[-1] += line['line_total'] - sum(allocated)
                for (v, qty), gross in zip(comp_variants, allocated):
                    resolved.append((v, qty, gross, active_recipe(v['id'], at)))
            else:
                v = resolve_variant(line['item_name'])
                if v is None:
                    unmapped.append(line['item_name'])
                    continue
                resolved.append((dict(v), line['qty'], line['line_total'], active_recipe(v['id'], at)))
        plan.append((tx, resolved))

    if unmapped:
        print('Import dibatalkan - item tidak terpetakan ke menu GCIMS:')
        for name in sorted(set(unmapped)):
            print(f'  - {name}')
        print('Tambahkan mapping/nama menu tersebut di GCIMS (samakan nama menu), lalu ulangi.')
        return 2

    # --- Aggregate ingredient requirements and check availability ----------
    required: dict[str, float] = {}
    recipe_lines_by_version: dict[str, list[sqlite3.Row]] = {}
    for tx, resolved in plan:
        for variant, qty, _gross, recipe in resolved:
            if recipe is None:
                if variant['product_type'] != 'retail':
                    print(f"Import dibatalkan - varian {variant['menu_name']} tidak punya resep aktif pada waktu transaksi.")
                    return 2
                required[variant['retail_inventory_item_id']] = required.get(variant['retail_inventory_item_id'], 0) + qty * float(variant['retail_quantity_base'])
                continue
            rid = recipe['id']
            if rid not in recipe_lines_by_version:
                recipe_lines_by_version[rid] = dst.execute(
                    'SELECT ri.inventory_item_id, ri.quantity_base, ii.sku, ii.track_lot FROM recipe_items ri '
                    'JOIN inventory_items ii ON ii.id = ri.inventory_item_id WHERE ri.recipe_version_id = ? ORDER BY ri.line_no', (rid,)).fetchall()
            for rl in recipe_lines_by_version[rid]:
                if rl['track_lot']:
                    print(f"Import dibatalkan - item {rl['sku']} memakai pelacakan lot; importer hanya mendukung stok non-lot.")
                    return 2
                required[rl['inventory_item_id']] = required.get(rl['inventory_item_id'], 0) + float(rl['quantity_base']) * qty

    shortages = []
    for item_id, need in sorted(required.items()):
        if need <= 0:
            continue
        on_hand = dst.execute(
            'SELECT COALESCE(SUM(on_hand_qty_base), 0) FROM v_stock_on_hand WHERE company_id = ? AND outlet_id = ? AND stock_location_id = ? AND inventory_item_id = ?',
            (company_id, outlet_id, location_id, item_id)).fetchone()[0]
        reserved = dst.execute(
            '''SELECT COALESCE(SUM(srl.quantity_reserved_base), 0) FROM stock_reservation_lines srl
                 JOIN stock_reservations sr ON sr.id = srl.reservation_id
                WHERE sr.company_id = ? AND sr.outlet_id = ? AND sr.stock_location_id = ? AND srl.inventory_item_id = ? AND srl.lot_id IS NULL
                  AND sr.status = 'reserved' AND sr.expires_at > datetime('now')''',
            (company_id, outlet_id, location_id, item_id)).fetchone()[0]
        available = float(on_hand) - float(reserved)
        if available + 1e-9 < need:
            sku = dst.execute('SELECT sku FROM inventory_items WHERE id = ?', (item_id,)).fetchone()[0]
            shortages.append(f'{sku}: butuh {need:g}, tersedia {available:g}')
    if shortages:
        print('Import dibatalkan - stok GCIMS tidak mencukupi:')
        for s in shortages:
            print(f'  - {s}')
        print('Isi stok awal / goods receipt di GCIMS dulu, lalu ulangi.')
        return 2

    # --- Write orders, lines, payments, and stock consumption --------------
    def new_id() -> str:
        return str(uuid.uuid4())

    with dst:
        for tx, resolved in plan:
            at = parse_ts(tx['created_at'])
            order_id = new_id()
            order_type = 'takeaway' if tx['order_type'] == 'online' else 'dine_in'
            dst.execute(
                '''INSERT INTO sales_orders
                     (id, company_id, outlet_id, stock_location_id, order_number, order_type, status,
                      currency_code, gross_subtotal_amount, discount_amount, tax_amount, grand_total_amount,
                      created_by, placed_at, confirmed_at, idempotency_key, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 'IDR', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)''',
                (order_id, company_id, outlet_id, location_id, tx['invoice_no'][:60], order_type,
                 tx['subtotal'], tx['discount_amount'], tx['total_amount'],
                 str(tx['cashier_name']), at, at, f"sakupos:{tx['invoice_no']}", at, at))

            for line_no, (variant, qty, gross, recipe) in enumerate(resolved, start=1):
                line_id = new_id()
                unit_price = gross // qty if qty else gross
                dst.execute(
                    '''INSERT INTO sales_order_items
                         (id, company_id, order_id, line_no, menu_variant_id, recipe_version_id,
                          menu_name_snapshot, variant_name_snapshot, sku_snapshot, quantity,
                          unit_price_amount, gross_amount, discount_amount, tax_rate, tax_amount, total_amount)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)''',
                    (line_id, company_id, order_id, line_no, variant['id'],
                     recipe['id'] if recipe else None, variant['menu_name'], 'Reguler', None,
                     qty, unit_price, gross, gross))
                if recipe is not None:
                    for seq, rl in enumerate(recipe_lines_by_version[recipe['id']], start=1):
                        item_row = dst.execute(
                            'SELECT name, sku, base_uom_id FROM inventory_items WHERE id = ?', (rl['inventory_item_id'],)).fetchone()
                        uom = dst.execute('SELECT code FROM uoms WHERE id = ?', (item_row['base_uom_id'],)).fetchone()
                        consumed = float(rl['quantity_base']) * qty
                        snap_id = new_id()
                        dst.execute(
                            '''INSERT INTO sales_order_item_recipe_lines
                                 (id, company_id, sales_order_item_id, line_no, inventory_item_id,
                                  item_name_snapshot, sku_snapshot, base_uom_code_snapshot, quantity_base)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                            (snap_id, company_id, line_id, seq, rl['inventory_item_id'],
                             item_row['name'], item_row['sku'], uom['code'] if uom else '', consumed))
                        dst.execute(
                            '''INSERT INTO stock_ledger
                                 (id, company_id, outlet_id, stock_location_id, inventory_item_id, lot_id,
                                  movement_type, quantity_delta_base, occurred_at, source_type, source_id,
                                  source_line_id, source_line_sequence, idempotency_key, reason, actor_user_id)
                               VALUES (?, ?, ?, ?, ?, NULL, 'sale_consumption', ?, ?, 'sale', ?, ?, 1, ?, 'Import penjualan SakuPOS', ?)''',
                            (new_id(), company_id, outlet_id, location_id, rl['inventory_item_id'],
                             -consumed, at, order_id, snap_id, f"sakupos:{tx['invoice_no']}:{snap_id}", str(tx['cashier_name'])))
                else:
                    dst.execute(
                        '''INSERT INTO stock_ledger
                             (id, company_id, outlet_id, stock_location_id, inventory_item_id, lot_id,
                              movement_type, quantity_delta_base, occurred_at, source_type, source_id,
                              source_line_id, source_line_sequence, idempotency_key, reason, actor_user_id)
                           VALUES (?, ?, ?, ?, ?, NULL, 'sale_consumption', ?, ?, 'sale', ?, ?, 1, ?, 'Import penjualan SakuPOS (retail)', ?)''',
                        (new_id(), company_id, outlet_id, location_id, variant['retail_inventory_item_id'],
                         -(qty * float(variant['retail_quantity_base'])), at, order_id, line_id,
                         f"sakupos:{tx['invoice_no']}:{line_id}", str(tx['cashier_name'])))

            payment_id = new_id()
            dst.execute(
                '''INSERT INTO payments
                     (id, company_id, order_id, payment_number, method, provider_code, provider_reference,
                      status, amount, currency_code, idempotency_key, initiated_at, confirmed_at,
                      cash_received_amount, cash_change_amount, created_by, idempotency_request_hash)
                   VALUES (?, ?, ?, ?, ?, NULL, NULL, 'succeeded', ?, 'IDR', ?, ?, ?, ?, ?, ?, ?)''',
                (payment_id, company_id, order_id, 'SAKUPOS-' + tx['invoice_no'][:40], tx['payment_method'],
                 tx['total_amount'], f"sakupos-pay:{tx['invoice_no']}", at, at,
                 tx['cash_received'], tx['change_amount'], str(tx['cashier_name']),
                 f"sakupos:{tx['invoice_no']}"))

    print(f'Import selesai: {len(plan)} transaksi (voided dilewati: {voided}, duplikat dilewati: {skipped_dup}).')
    return 0


if __name__ == '__main__':
    sys.exit(main())

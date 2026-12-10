#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Import the Plan workbook catalog into the active SQLite schema.

Reads the READY_TO_USE exports in csv_export (master item, menu master, BOM
detail) and inserts UOMs, categories, inventory items, menus/variants,
recipes and BOM lines into the database created by db/sqlite_schema.sql.
The source workbook carries no selling prices, so variants get a
deterministic test price (Rp12.000-Rp45.000) flagged is_test_price.
Menus marked NOT APPLICABLE are imported inactive without a recipe.
No opening stock is inserted; stock arrives via goods receipt / stocktake.

Usage:
    D:\\Python312\\python.exe -X utf8 scripts/import_plan_catalog.py [--db PATH] [--csv-dir DIR]
"""
import argparse
import csv
import hashlib
import os
import re
import sqlite3
import sys
import uuid
from decimal import Decimal, InvalidOperation
from pathlib import Path

DIMENSION = {'ml': 'volume', 'l': 'volume', 'g': 'mass', 'kg': 'mass', 'gr': 'mass'}
UOM_NAMES = {'UNT': 'Unit stok'}


def load(csv_dir: Path, pattern: str) -> list[dict]:
    matches = sorted(csv_dir.glob(pattern))
    if len(matches) != 1:
        raise SystemExit(f'File sumber tidak unik untuk pola {pattern}: {matches}')
    with matches[0].open(encoding='utf-8-sig', newline='') as fh:
        return list(csv.DictReader(fh))


def slug(value: str) -> str:
    return re.sub(r'[^A-Z0-9]+', '_', value.strip().upper()).strip('_')


def test_price(sku: str) -> int:
    return 12000 + (int(hashlib.sha256(sku.encode()).hexdigest()[:8], 16) % 34) * 1000


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', default=os.environ.get('DB_PATH', './db/gcims_offline.db'))
    parser.add_argument('--csv-dir', default=r'D:\Project\Aud\Plan\csv_export')
    args = parser.parse_args()

    db_path = Path(args.db)
    csv_dir = Path(args.csv_dir)
    items = load(csv_dir, '*_02_MASTER_ITEM.csv')
    menus = load(csv_dir, '*_03_MENU_MASTER.csv')
    bom = load(csv_dir, '*_04_BOM_DETAIL.csv')

    conn = sqlite3.connect(db_path)
    conn.execute('PRAGMA foreign_keys = ON')
    companies = conn.execute('SELECT id FROM companies').fetchall()
    outlets = conn.execute('SELECT id FROM outlets').fetchall()
    if len(companies) != 1 or len(outlets) != 1:
        raise SystemExit('Database harus memiliki tepat 1 company dan 1 outlet (jalankan bootstrap:admin dulu).')
    company_id = companies[0][0]
    if conn.execute('SELECT COUNT(*) FROM menus WHERE company_id = ?', (company_id,)).fetchone()[0]:
        raise SystemExit('Katalog menu sudah terisi di database ini; import dibatalkan.')

    def new_id() -> str:
        return str(uuid.uuid4())

    counts = {'uoms': 0, 'categories': 0, 'items': 0, 'menus': 0, 'variants': 0,
              'recipes': 0, 'recipe_versions': 0, 'recipe_items': 0}
    skipped_prep = 0

    with conn:
        # --- UOM satuan stok -------------------------------------------------
        uom_ids: dict[str, str] = {}
        stock_uoms = sorted({r['STOCK UOM'].strip() for r in items if r['STOCK UOM'].strip()})
        for code in stock_uoms:
            uom_id = new_id()
            conn.execute(
                'INSERT INTO uoms (id, code, name, dimension, decimal_scale, is_active) VALUES (?, ?, ?, ?, ?, 1)',
                (uom_id, code, UOM_NAMES.get(code, code), DIMENSION.get(code.lower(), 'count'), 6))
            uom_ids[code] = uom_id
            counts['uoms'] += 1

        # --- Kategori inventori ---------------------------------------------
        category_ids: dict[str, str] = {}
        category_by_code: dict[str, str] = {}
        for name in sorted({r['CATEGORY'].strip() for r in items if r['CATEGORY'].strip()}):
            code = slug(name)
            if code in category_by_code:  # dua nama kategori, satu kode slug
                category_ids[name] = category_by_code[code]
                continue
            cat_id = new_id()
            conn.execute(
                'INSERT INTO inventory_categories (id, company_id, code, name, is_active) VALUES (?, ?, ?, ?, 1)',
                (cat_id, company_id, code, name))
            category_ids[name] = cat_id
            category_by_code[code] = cat_id
            counts['categories'] += 1

        # --- Item inventori (hanya yang punya satuan stok) -------------------
        item_ids: dict[str, str] = {}
        for r in items:
            stock_uom = r['STOCK UOM'].strip()
            if not stock_uom:
                continue  # TYPE MENU: finished products, bukan stok
            item_id = new_id()
            conn.execute(
                '''INSERT INTO inventory_items
                     (id, company_id, category_id, sku, name, description, base_uom_id,
                      brand, division, item_type, subcategory, specification, canonical_name, is_active)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)''',
                (item_id, company_id, category_ids.get(r['CATEGORY'].strip()), r['SKU'].strip(),
                 r['ITEM NAME'].strip(), r['SPECIFICATION'].strip() or None, uom_ids[stock_uom],
                 r['BRAND'].strip() or None, r['DIVISION'].strip() or None, r['TYPE'].strip() or None,
                 r['SUBCATEGORY'].strip() or None, r['SPECIFICATION'].strip() or None,
                 (r['CANONICAL NAME | POS'].strip() or None)))
            item_ids[r['SKU'].strip()] = item_id
            counts['items'] += 1

        # --- Menu + varian + resep ------------------------------------------
        bom_by_menu: dict[str, list[dict]] = {}
        for row in bom:
            bom_by_menu.setdefault(row['MENU SKU'].strip(), []).append(row)

        for m in menus:
            sku = m['MENU SKU'].strip()
            menu_id = new_id()
            conn.execute(
                'INSERT INTO menus (id, company_id, code, name, description, canonical_name, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
                (menu_id, company_id, sku, m['MENU NAME'].strip(), m['MENU CANONICAL'].strip() or None,
                 m['MENU CANONICAL'].strip() or None))
            counts['menus'] += 1

            has_bom = m['BOM STATUS'].strip() != 'NOT APPLICABLE'
            variant_id = new_id()
            conn.execute(
                '''INSERT INTO menu_variants
                     (id, company_id, menu_id, code, name, price_amount, product_type, is_default, is_active, is_test_price)
                   VALUES (?, ?, ?, 'REG', 'Reguler', ?, 'prepared', 1, ?, 1)''',
                (variant_id, company_id, menu_id, test_price(sku), 1 if has_bom else 0))
            counts['variants'] += 1
            if not has_bom:
                continue

            recipe_id = new_id()
            conn.execute(
                'INSERT INTO recipes (id, company_id, menu_variant_id, name) VALUES (?, ?, ?, ?)',
                (recipe_id, company_id, variant_id, f"{m['MENU NAME'].strip()} - {m['RECIPE ID'].strip()}"))
            version_id = new_id()
            conn.execute(
                '''INSERT INTO recipe_versions (id, company_id, recipe_id, version_no, status, effective_from, notes)
                   VALUES (?, ?, ?, 1, 'active', '2020-01-01', ?)''',
                (version_id, company_id, recipe_id, m['AUDIT NOTE'].strip() or None))
            counts['recipes'] += 1
            counts['recipe_versions'] += 1

            lines = sorted(bom_by_menu.get(sku, []), key=lambda b: int(b['LINE']) if b['LINE'].strip().isdigit() else 9999)
            for seq, b in enumerate(lines, start=1):
                component_sku = b['COMPONENT SKU'].strip()
                if not component_sku or component_sku not in item_ids:
                    skipped_prep += 1
                    continue
                try:
                    qty = Decimal(b['STOCK QTY / SALE'].strip())
                except InvalidOperation:
                    skipped_prep += 1
                    continue
                if qty <= 0:
                    skipped_prep += 1
                    continue
                conn.execute(
                    '''INSERT INTO recipe_items (id, company_id, recipe_version_id, line_no, inventory_item_id, quantity_base, preparation_note)
                       VALUES (?, ?, ?, ?, ?, ?, ?)''',
                    (new_id(), company_id, version_id, seq, item_ids[component_sku], str(qty),
                     b['NOTE'].strip() or None))
                counts['recipe_items'] += 1

    print('Import katalog Plan selesai:', ', '.join(f'{k}={v}' for k, v in counts.items()))
    print(f'Baris prep/tanpa SKU dilewati: {skipped_prep}')
    print('Catatan: harga varian adalah harga uji (is_test_price); stok awal belum diisi.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

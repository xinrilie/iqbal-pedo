#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Import GCIMS CSV data (from D:\Project\Aud\Plan\csv_export) into SQLite schema.

Usage:
    D:\Python312\python.exe -X utf8 import_csv_to_sqlite.py [db_path] [csv_dir]

Defaults:
    db_path   = D:\Coding\Py\GCIMS_Backend_MVP\db\gcims_offline.db
    csv_dir   = D:\Project\Aud\Plan\csv_export
"""

import sys
import sqlite3
from pathlib import Path
import pandas as pd

DEFAULT_DB = r'D:\Coding\Py\GCIMS_Backend_MVP\db\gcims_offline.db'
DEFAULT_CSV_DIR = r'D:\Project\Aud\Plan\csv_export'

SCHEMA_FILE = r'D:\Coding\Py\GCIMS_Backend_MVP\db\legacy-postgres\migrations\0000_sqlite_offline_first.sql'


def log(msg):
    print(f'[import] {msg}')


def read_csv(path, **kwargs):
    return pd.read_csv(path, encoding='utf-8-sig', keep_default_na=False, **kwargs)


def safe_str(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    s = str(v).strip()
    return s if s else None


def safe_int(v):
    s = safe_str(v)
    if s is None:
        return None
    try:
        return int(float(s))
    except (ValueError, TypeError):
        return None


def safe_num(v):
    s = safe_str(v)
    if s is None:
        return None
    try:
        return float(s)
    except (ValueError, TypeError):
        return None


def safe_date(v):
    s = safe_str(v)
    if s is None:
        return None
    return s


def init_db(conn):
    schema = Path(SCHEMA_FILE).read_text(encoding='utf-8')
    conn.executescript(schema)
    conn.commit()
    log('Schema applied')


def ensure_uom(conn, code, name, dimension, scale):
    code = safe_str(code)
    if not code:
        return None
    row = conn.execute('SELECT id FROM uoms WHERE code = ?', (code,)).fetchone()
    if row:
        return row[0]
    cur = conn.execute(
        'INSERT INTO uoms (code, name, dimension, decimal_scale, is_active) VALUES (?, ?, ?, ?, 1)',
        (code, name, dimension, scale)
    )
    return cur.lastrowid


def ensure_category(conn, code, name):
    code = safe_str(code)
    if not code:
        return None
    row = conn.execute('SELECT id FROM inventory_categories WHERE code = ?', (code,)).fetchone()
    if row:
        return row[0]
    cur = conn.execute(
        'INSERT INTO inventory_categories (code, name, is_active) VALUES (?, ?, 1)',
        (code, name)
    )
    return cur.lastrowid


def import_uoms(conn, csv_dir):
    codes = set()
    # Collect from master item CSV
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_02_MASTER_ITEM.csv'
    if f.exists():
        df = read_csv(f)
        for _, r in df.iterrows():
            u = safe_str(r.get('STOCK UOM'))
            if u:
                codes.add((u, u, 'count', 0))
    # Collect from BOM detail CSV
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_04_BOM_DETAIL.csv'
    if f.exists():
        df = read_csv(f)
        for _, r in df.iterrows():
            for col in ('RECIPE UOM', 'STOCK UOM'):
                u = safe_str(r.get(col))
                if u:
                    codes.add((u, u, 'count', 0))

    # Default UOMs first
    defaults = [
        ('ml', 'Mililiter', 'volume', 3),
        ('l', 'Liter', 'volume', 3),
        ('g', 'Gram', 'mass', 3),
        ('kg', 'Kilogram', 'mass', 3),
        ('pcs', 'Pieces', 'count', 0),
        ('box', 'Box', 'count', 3),
        ('unt', 'Unit', 'count', 0),
        ('leaf', 'Leaf', 'count', 0),
        ('slice', 'Slice', 'count', 0),
        ('shot', 'Shot', 'count', 0),
        ('pump', 'Pump', 'count', 0),
    ]
    for code, name, dim, scale in defaults:
        ensure_uom(conn, code, name, dim, scale)

    for code, name, dim, scale in sorted(codes):
        ensure_uom(conn, code, name, dim, scale)
    conn.commit()
    log(f'UOMs seeded: {len(defaults) + len(codes)}')


def import_categories_and_items(conn, csv_dir):
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_02_MASTER_ITEM.csv'
    if not f.exists():
        log('02_MASTER_ITEM.csv not found, skipping items')
        return
    df = read_csv(f)
    cat_cache = {}
    item_count = 0
    for _, r in df.iterrows():
        sku = safe_str(r.get('SKU'))
        if not sku:
            continue
        name = safe_str(r.get('ITEM NAME')) or sku
        cat_code = safe_str(r.get('CATEGORY')) or 'GENERAL'
        cat_name = safe_str(r.get('SUBCATEGORY')) or cat_code
        div = safe_str(r.get('DIVISION'))
        itype = safe_str(r.get('TYPE'))
        uom_code = safe_str(r.get('STOCK UOM')) or 'pcs'
        status = safe_str(r.get('STATUS')) or 'YES'
        is_active = 1 if status and status.upper() in ('YES', 'ACTIVE', '1') else 0

        if cat_code not in cat_cache:
            cid = ensure_category(conn, cat_code, cat_name)
            cat_cache[cat_code] = cid
        cat_id = cat_cache[cat_code]

        uom_id = ensure_uom(conn, uom_code, uom_code, 'count', 0)

        existing = conn.execute('SELECT id FROM inventory_items WHERE sku = ?', (sku,)).fetchone()
        if existing:
            conn.execute(
                '''UPDATE inventory_items SET name=?, category_id=?, base_uom_id=?, is_active=?, updated_at=datetime('now') WHERE id=?''',
                (name, cat_id, uom_id, is_active, existing[0])
            )
            item_id = existing[0]
        else:
            cur = conn.execute(
                '''INSERT INTO inventory_items
                   (category_id, sku, name, description, base_uom_id, is_active)
                   VALUES (?, ?, ?, ?, ?, ?)''',
                (cat_id, sku, name, f'{div or ""} | {itype or ""}', uom_id, is_active)
            )
            item_id = cur.lastrowid
        item_count += 1
    conn.commit()
    log(f'Inventory items imported: {item_count}')


def import_suppliers(conn, csv_dir):
    f = csv_dir / 'GCIMS___MASTER_ITEM_NEW_MASTER_ITEM.csv'
    if not f.exists():
        log('MASTER_ITEM_NEW not found, skipping suppliers')
        return
    df = read_csv(f)
    count = 0
    for _, r in df.iterrows():
        sup = safe_str(r.get('SUPPLIER'))
        if not sup or sup.upper() in ('X', 'N/A', '-'):
            continue
        existing = conn.execute('SELECT id FROM suppliers WHERE code = ?', (sup,)).fetchone()
        if not existing:
            conn.execute(
                'INSERT INTO suppliers (code, name, is_active) VALUES (?, ?, 1)',
                (sup, sup)
            )
            count += 1
    conn.commit()
    log(f'Suppliers imported: {count}')


def import_stock_locations(conn):
    existing = conn.execute("SELECT id FROM stock_locations WHERE code = 'MAIN'").fetchone()
    if existing:
        return existing[0]
    cur = conn.execute(
        "INSERT INTO stock_locations (code, name, location_type, is_active) VALUES ('MAIN', 'Gudang Utama', 'warehouse', 1)"
    )
    conn.commit()
    log('Stock location MAIN created')
    return cur.lastrowid


def import_menus_and_recipes(conn, csv_dir):
    # Menus from 03_MENU_MASTER
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_03_MENU_MASTER.csv'
    if not f.exists():
        log('03_MENU_MASTER.csv not found, skipping menus/recipes')
        return
    df = read_csv(f)
    menu_cat_id = None
    # Ensure a default menu category
    row = conn.execute("SELECT id FROM menu_categories WHERE code = 'FOOD_BEV'").fetchone()
    if row:
        menu_cat_id = row[0]
    else:
        cur = conn.execute(
            "INSERT INTO menu_categories (code, name, sort_order, is_active) VALUES ('FOOD_BEV', 'Makanan & Minuman', 1, 1)"
        )
        menu_cat_id = cur.lastrowid
        conn.commit()

    menu_count = 0
    variant_count = 0
    recipe_count = 0
    version_count = 0
    bom_count = 0

    # Load BOM detail for recipe lines
    bom_df = None
    f_bom = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_04_BOM_DETAIL.csv'
    if f_bom.exists():
        bom_df = read_csv(f_bom)

    # SKU -> inventory_item_id map
    item_map = {}
    for row in conn.execute('SELECT sku, id FROM inventory_items'):
        item_map[row[0]] = row[1]

    # UOM code -> id map
    uom_map = {}
    for row in conn.execute('SELECT code, id FROM uoms'):
        uom_map[row[0]] = row[1]

    for _, r in df.iterrows():
        menu_sku = safe_str(r.get('MENU SKU'))
        if not menu_sku:
            continue
        menu_name = safe_str(r.get('MENU NAME')) or menu_sku
        recipe_id_ref = safe_str(r.get('RECIPE ID')) or menu_sku

        existing_menu = conn.execute('SELECT id FROM menus WHERE code = ?', (menu_sku,)).fetchone()
        if existing_menu:
            menu_id = existing_menu[0]
            conn.execute(
                'UPDATE menus SET name=?, category_id=?, updated_at=datetime(\'now\') WHERE id=?',
                (menu_name, menu_cat_id, menu_id)
            )
        else:
            cur = conn.execute(
                'INSERT INTO menus (category_id, code, name, description, is_active) VALUES (?, ?, ?, ?, 1)',
                (menu_cat_id, menu_sku, menu_name, f'Imported from {f.name}',)
            )
            menu_id = cur.lastrowid
            menu_count += 1

        # Default variant
        existing_var = conn.execute('SELECT id FROM menu_variants WHERE menu_id = ? AND code = \'REGULAR\'', (menu_id,)).fetchone()
        if existing_var:
            variant_id = existing_var[0]
            conn.execute(
                'UPDATE menu_variants SET name=?, price_amount=0, is_default=1, is_active=1, updated_at=datetime(\'now\') WHERE id=?',
                ('Reguler', variant_id)
            )
        else:
            cur = conn.execute(
                'INSERT INTO menu_variants (menu_id, code, name, price_amount, product_type, is_default, is_active) VALUES (?, \'REGULAR\', \'Reguler\', 0, \'prepared\', 1, 1)',
                (menu_id,)
            )
            variant_id = cur.lastrowid
            variant_count += 1

        # Recipe
        existing_recipe = conn.execute('SELECT id FROM recipes WHERE menu_variant_id = ?', (variant_id,)).fetchone()
        if existing_recipe:
            recipe_id = existing_recipe[0]
        else:
            cur = conn.execute(
                'INSERT INTO recipes (menu_variant_id, name) VALUES (?, ?)',
                (variant_id, f'{menu_name} · Reguler')
            )
            recipe_id = cur.lastrowid
            recipe_count += 1

        # Recipe version (v1, active)
        existing_ver = conn.execute('SELECT id FROM recipe_versions WHERE recipe_id = ? AND version_no = 1', (recipe_id,)).fetchone()
        if existing_ver:
            version_id = existing_ver[0]
            conn.execute(
                'UPDATE recipe_versions SET status=\'active\', effective_from=datetime(\'now\') WHERE id=?',
                (version_id,)
            )
        else:
            cur = conn.execute(
                'INSERT INTO recipe_versions (recipe_id, version_no, status, effective_from, notes) VALUES (?, 1, \'active\', datetime(\'now\'), \'Imported from CSV BOM\')',
                (recipe_id,)
            )
            version_id = cur.lastrowid
            version_count += 1

        # BOM lines from 04_BOM_DETAIL
        if bom_df is not None:
            bom_rows = bom_df[bom_df.apply(lambda row: safe_str(row.get('MENU SKU')) == menu_sku, axis=1)]
            line_no = 0
            for _, br in bom_rows.iterrows():
                comp_sku = safe_str(br.get('COMPONENT SKU'))
                if not comp_sku:
                    continue
                qty = safe_num(br.get('STOCK QTY / SALE') or br.get('RECIPE QTY / SALE'))
                if qty is None or qty <= 0:
                    continue
                item_id = item_map.get(comp_sku)
                if item_id is None:
                    continue
                line_no += 1
                existing_line = conn.execute(
                    'SELECT id FROM recipe_items WHERE recipe_version_id = ? AND line_no = ?',
                    (version_id, line_no)
                ).fetchone()
                if existing_line:
                    conn.execute(
                        'UPDATE recipe_items SET inventory_item_id=?, quantity_base=?, updated_at=datetime(\'now\') WHERE id=?',
                        (item_id, qty, existing_line[0])
                    )
                else:
                    conn.execute(
                        'INSERT INTO recipe_items (recipe_version_id, line_no, inventory_item_id, quantity_base) VALUES (?, ?, ?, ?)',
                        (version_id, line_no, item_id, qty)
                    )
                bom_count += 1
    conn.commit()
    log(f'Menus: {menu_count}, Variants: {variant_count}, Recipes: {recipe_count}, Versions: {version_count}, BOM lines: {bom_count}')


def import_opening_stock(conn, csv_dir, location_id):
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_11_OPENING_STOCK.csv'
    if not f.exists():
        log('11_OPENING_STOCK.csv not found')
        return
    df = read_csv(f)
    item_map = {}
    for row in conn.execute('SELECT sku, id FROM inventory_items'):
        item_map[row[0]] = row[1]
    count = 0
    for _, r in df.iterrows():
        sku = safe_str(r.get('SKU'))
        if not sku:
            continue
        item_id = item_map.get(sku)
        if item_id is None:
            continue
        qty = safe_num(r.get('OPENING QTY'))
        if qty is None or qty == 0:
            continue
        cost = safe_num(r.get('UNIT COST')) or 0
        ref = safe_str(r.get('REFERENCE')) or 'OPENING_STOCK_IMPORT'
        idem = f'opening:{sku}:{ref}'
        existing = conn.execute('SELECT id FROM stock_ledger WHERE idempotency_key = ?', (idem,)).fetchone()
        if existing:
            continue
        conn.execute(
            '''INSERT INTO stock_ledger
               (stock_location_id, inventory_item_id, lot_id, movement_type, quantity_delta_base,
                occurred_at, posted_at, source_type, source_id, idempotency_key, reason, actor_user_id, created_at)
               VALUES (?, ?, NULL, \'opening_balance\', ?, datetime(\'now\'), datetime(\'now\'), \'opening\', ?, ?, \'Opening stock import\', NULL, datetime(\'now\'))''',
            (location_id, item_id, qty, ref, idem)
        )
        count += 1
    conn.commit()
    log(f'Opening stock ledger rows: {count}')


def import_ledger(conn, csv_dir, location_id):
    f = csv_dir / 'GCIMS_Inventory_Management_V1_READY_TO_USE_(1)_15_INVENTORY_LEDGER.csv'
    if not f.exists():
        log('15_INVENTORY_LEDGER.csv not found')
        return
    df = read_csv(f)
    item_map = {}
    for row in conn.execute('SELECT sku, id FROM inventory_items'):
        item_map[row[0]] = row[1]
    count = 0
    skipped = 0
    for _, r in df.iterrows():
        sku = safe_str(r.get('SKU'))
        if not sku:
            continue
        item_id = item_map.get(sku)
        if item_id is None:
            skipped += 1
            continue
        date = safe_str(r.get('DATE')) or ''
        opening = safe_num(r.get('OPENING QTY')) or 0
        gr_in = safe_num(r.get('GR IN')) or 0
        base_cons = safe_num(r.get('BASE CONSUMPTION')) or 0
        addon_cons = safe_num(r.get('ADD-ON CONSUMPTION')) or 0
        adj_in = safe_num(r.get('ADJ IN')) or 0
        adj_out = safe_num(r.get('ADJ OUT')) or 0
        status = safe_str(r.get('STATUS')) or ''

        idem_base = f'ledger:{sku}:{date}'
        movements = []
        if opening != 0:
            movements.append(('opening_balance', opening, 'opening', idem_base + ':opening'))
        if gr_in != 0:
            movements.append(('goods_receipt', gr_in, 'goods_receipt', idem_base + ':gr'))
        if base_cons != 0:
            movements.append(('sale_consumption', -abs(base_cons), 'sale', idem_base + ':consume'))
        if addon_cons != 0:
            movements.append(('sale_consumption', -abs(addon_cons), 'sale', idem_base + ':addon_consume'))
        if adj_in != 0:
            movements.append(('adjustment_in', adj_in, 'adjustment', idem_base + ':adj_in'))
        if adj_out != 0:
            movements.append(('adjustment_out', -abs(adj_out), 'adjustment', idem_base + ':adj_out'))

        for mv_type, qty, src_type, idem in movements:
            existing = conn.execute('SELECT id FROM stock_ledger WHERE idempotency_key = ?', (idem,)).fetchone()
            if existing:
                continue
            conn.execute(
                '''INSERT INTO stock_ledger
                   (stock_location_id, inventory_item_id, lot_id, movement_type, quantity_delta_base,
                    occurred_at, posted_at, source_type, source_id, idempotency_key, reason, actor_user_id, created_at)
                   VALUES (?, ?, NULL, ?, ?, ?, datetime(\'now\'), ?, ?, ?, \'Ledger import\', NULL, datetime(\'now\'))''',
                (location_id, item_id, mv_type, qty, date, src_type, date, idem)
            )
            count += 1
    conn.commit()
    log(f'Ledger rows imported: {count} (skipped unknown items: {skipped})')


def main():
    db_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(DEFAULT_DB)
    csv_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(DEFAULT_CSV_DIR)

    if not csv_dir.exists():
        print(f'CSV directory not found: {csv_dir}')
        sys.exit(1)

    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute('PRAGMA foreign_keys = ON')

    try:
        init_db(conn)
        import_uoms(conn, csv_dir)
        import_categories_and_items(conn, csv_dir)
        import_suppliers(conn, csv_dir)
        location_id = import_stock_locations(conn)
        import_menus_and_recipes(conn, csv_dir)
        import_opening_stock(conn, csv_dir, location_id)
        import_ledger(conn, csv_dir, location_id)

        # Summary
        print()
        print('=' * 60)
        print('IMPORT SUMMARY')
        print('=' * 60)
        for table in ['uoms', 'inventory_categories', 'inventory_items', 'suppliers',
                      'menu_categories', 'menus', 'menu_variants', 'recipes',
                      'recipe_versions', 'recipe_items', 'stock_locations',
                      'stock_ledger', 'cashier_shifts']:
            try:
                cnt = conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]
                print(f'  {table:<28} {cnt:>6}')
            except Exception:
                print(f'  {table:<28}  N/A')
        print(f'  Database: {db_path}')
    finally:
        conn.close()


if __name__ == '__main__':
    main()

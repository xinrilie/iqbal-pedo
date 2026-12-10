-- GCIMS Offline-First — SQLite Schema (Satu Toko)
-- Dibangun dari referensi skema PostgreSQL GCIMS (db/migrations/0001–0014)
-- Disederhanakan untuk 1 outlet, tanpa server, tanpa multi-tenancy.

PRAGMA foreign_keys = ON;

-- ============================================================================
-- 1. MASTER DATA
-- ============================================================================

CREATE TABLE IF NOT EXISTS uoms (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    code          VARCHAR(20) NOT NULL UNIQUE,
    name          VARCHAR(80) NOT NULL,
    dimension     VARCHAR(20) NOT NULL CHECK (dimension IN ('mass','volume','count','length','other')),
    decimal_scale SMALLINT NOT NULL DEFAULT 3 CHECK (decimal_scale BETWEEN 0 AND 6),
    is_active     INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO uoms (code, name, dimension, decimal_scale) VALUES
    ('ml', 'Mililiter', 'volume', 3),
    ('l',  'Liter',     'volume', 3),
    ('g',  'Gram',      'mass',   3),
    ('kg', 'Kilogram',  'mass',   3),
    ('pcs','Pieces',     'count',  0),
    ('box','Box',        'count',  3);

CREATE TABLE IF NOT EXISTS inventory_categories (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    code  VARCHAR(40) NOT NULL UNIQUE,
    name  VARCHAR(100) NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inventory_items (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id        INTEGER REFERENCES inventory_categories(id),
    sku                VARCHAR(60) NOT NULL UNIQUE,
    name               VARCHAR(160) NOT NULL,
    description        TEXT,
    base_uom_id        INTEGER NOT NULL REFERENCES uoms(id),
    minimum_stock_base NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (minimum_stock_base >= 0),
    safety_stock_base  NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (safety_stock_base >= 0),
    lead_time_days     INTEGER CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
    track_lot          INTEGER NOT NULL DEFAULT 0 CHECK (track_lot IN (0,1)),
    track_expiry       INTEGER NOT NULL DEFAULT 0 CHECK (track_expiry IN (0,1)),
    allow_negative_stock INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0,1)),
    is_active          INTEGER NOT NULL DEFAULT 1,
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT ck_expiry_requires_lot CHECK (track_expiry = 0 OR track_lot = 1)
);

CREATE TABLE IF NOT EXISTS item_uom_conversions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
    from_uom_id       INTEGER NOT NULL REFERENCES uoms(id),
    factor_to_base    NUMERIC(18,8) NOT NULL CHECK (factor_to_base > 0),
    valid_from        DATE NOT NULL DEFAULT (date('now')),
    valid_to          DATE,
    created_at        TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (inventory_item_id, from_uom_id, valid_from)
);

CREATE TABLE IF NOT EXISTS suppliers (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    code           VARCHAR(50) NOT NULL UNIQUE,
    name           VARCHAR(160) NOT NULL,
    contact_name   VARCHAR(120),
    email          VARCHAR(254),
    phone          VARCHAR(40),
    address        TEXT,
    is_active      INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 2. MENU, VARIAN, RESEP & BOM
-- ============================================================================

CREATE TABLE IF NOT EXISTS menu_categories (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    code     VARCHAR(40) NOT NULL UNIQUE,
    name     VARCHAR(100) NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS menus (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER REFERENCES menu_categories(id),
    code        VARCHAR(60) NOT NULL UNIQUE,
    name        VARCHAR(160) NOT NULL,
    description TEXT,
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS menu_variants (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id          INTEGER NOT NULL REFERENCES menus(id),
    code             VARCHAR(60) NOT NULL,
    name             VARCHAR(100) NOT NULL DEFAULT 'Reguler',
    price_amount     BIGINT NOT NULL CHECK (price_amount >= 0),
    product_type     VARCHAR(20) NOT NULL DEFAULT 'prepared' CHECK (product_type IN ('prepared','retail')),
    retail_inventory_item_id INTEGER REFERENCES inventory_items(id),
    retail_quantity_base NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (retail_quantity_base > 0),
    is_default       INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
    is_active        INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1)),
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (menu_id, code)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_default_variant_per_menu
    ON menu_variants (menu_id) WHERE is_default = 1;

CREATE TABLE IF NOT EXISTS recipes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_variant_id INTEGER NOT NULL UNIQUE REFERENCES menu_variants(id),
    name            VARCHAR(160) NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recipe_versions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id       INTEGER NOT NULL REFERENCES recipes(id),
    version_no      INTEGER NOT NULL CHECK (version_no > 0),
    status          VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
    effective_from  TEXT,
    effective_to    TEXT,
    notes           TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (recipe_id, version_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_single_active_version_per_recipe
    ON recipe_versions (recipe_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS recipe_items (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_version_id  INTEGER NOT NULL REFERENCES recipe_versions(id),
    line_no            SMALLINT NOT NULL CHECK (line_no > 0),
    inventory_item_id  INTEGER NOT NULL REFERENCES inventory_items(id),
    quantity_base      NUMERIC(18,6) NOT NULL CHECK (quantity_base > 0),
    preparation_note   TEXT,
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (recipe_version_id, line_no)
);

-- ============================================================================
-- 3. LOKASI STOK & LOT
-- ============================================================================

CREATE TABLE IF NOT EXISTS stock_locations (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    code        VARCHAR(50) NOT NULL UNIQUE,
    name        VARCHAR(120) NOT NULL,
    location_type VARCHAR(20) NOT NULL DEFAULT 'warehouse' CHECK (location_type IN ('warehouse','bar','kitchen','storage','other')),
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory_lots (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
    stock_location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    lot_code          VARCHAR(100) NOT NULL,
    supplier_lot_code VARCHAR(100),
    received_at       TEXT NOT NULL DEFAULT (datetime('now')),
    manufactured_at   DATE,
    expiry_date       DATE,
    unit_cost_base_amount BIGINT CHECK (unit_cost_base_amount IS NULL OR unit_cost_base_amount >= 0),
    notes             TEXT,
    created_at        TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (inventory_item_id, stock_location_id, lot_code)
);

-- ============================================================================
-- 4. STOCK LEDGER (append-only, sumber kebenaran saldo)
-- ============================================================================

CREATE TABLE IF NOT EXISTS stock_ledger (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    stock_location_id   INTEGER NOT NULL REFERENCES stock_locations(id),
    inventory_item_id   INTEGER NOT NULL REFERENCES inventory_items(id),
    lot_id              INTEGER REFERENCES inventory_lots(id),
    movement_type       VARCHAR(30) NOT NULL CHECK (movement_type IN (
        'opening_balance','goods_receipt','sale_consumption','waste',
        'adjustment_in','adjustment_out','transfer_in','transfer_out',
        'return_to_stock','stocktake_in','stocktake_out')),
    quantity_delta_base NUMERIC(18,6) NOT NULL CHECK (quantity_delta_base <> 0),
    occurred_at         TEXT NOT NULL,
    posted_at           TEXT NOT NULL DEFAULT (datetime('now')),
    source_type         VARCHAR(30) NOT NULL CHECK (source_type IN (
        'opening','goods_receipt','sale','waste','adjustment','transfer','return','stocktake','system')),
    source_id           TEXT,
    source_line_id      TEXT,
    source_line_sequence SMALLINT NOT NULL DEFAULT 1 CHECK (source_line_sequence > 0),
    idempotency_key     VARCHAR(180) NOT NULL UNIQUE,
    reversal_of_ledger_id INTEGER REFERENCES stock_ledger(id),
    reason              TEXT,
    actor_user_id       INTEGER,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (
        (movement_type IN ('opening_balance','goods_receipt','adjustment_in','transfer_in','return_to_stock','stocktake_in') AND quantity_delta_base > 0)
        OR
        (movement_type IN ('sale_consumption','waste','adjustment_out','transfer_out','stocktake_out') AND quantity_delta_base < 0)
    )
);

CREATE INDEX IF NOT EXISTS ix_stock_ledger_item_time
    ON stock_ledger (stock_location_id, inventory_item_id, occurred_at, id);
CREATE INDEX IF NOT EXISTS ix_stock_ledger_source
    ON stock_ledger (source_type, source_id, source_line_id);

-- View saldo stok per item/lot
CREATE VIEW IF NOT EXISTS v_stock_on_hand AS
SELECT
    stock_location_id,
    inventory_item_id,
    lot_id,
    SUM(quantity_delta_base) AS on_hand_qty_base
FROM stock_ledger
GROUP BY stock_location_id, inventory_item_id, lot_id;

-- ============================================================================
-- 5. RESERVASI STOK (untuk order draft sebelum pembayaran)
-- ============================================================================

CREATE TABLE IF NOT EXISTS stock_reservations (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id         TEXT NOT NULL,
    stock_location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    status           VARCHAR(16) NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','consumed','released','expired')),
    idempotency_key  VARCHAR(180) NOT NULL UNIQUE,
    reserved_at      TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at       TEXT NOT NULL,
    consumed_at      TEXT,
    released_at      TEXT,
    expired_at       TEXT,
    release_reason   TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (expires_at > reserved_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_reservation_active_order
    ON stock_reservations (order_id) WHERE status = 'reserved';

CREATE TABLE IF NOT EXISTS stock_reservation_lines (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id      INTEGER NOT NULL REFERENCES stock_reservations(id),
    stock_location_id   INTEGER NOT NULL REFERENCES stock_locations(id),
    inventory_item_id   INTEGER NOT NULL REFERENCES inventory_items(id),
    lot_id              INTEGER REFERENCES inventory_lots(id),
    quantity_reserved_base NUMERIC(18,6) NOT NULL CHECK (quantity_reserved_base > 0),
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (reservation_id, inventory_item_id, lot_id)
);

-- ============================================================================
-- 6. PENGADAAN (PO & Good Receipt)
-- ============================================================================

CREATE TABLE IF NOT EXISTS purchase_orders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    po_number       VARCHAR(60) NOT NULL UNIQUE,
    supplier_id     INTEGER NOT NULL REFERENCES suppliers(id),
    status          VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','sent','partially_received','fully_received','closed','cancelled')),
    ordered_at      TEXT,
    expected_at     TEXT,
    subtotal_amount BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_amount >= 0),
    discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_amount      BIGINT NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    shipping_amount BIGINT NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
    total_amount    BIGINT NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    notes           TEXT,
    created_by      TEXT,
    approved_by     TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (total_amount = subtotal_amount - discount_amount + tax_amount + shipping_amount)
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_order_id        INTEGER NOT NULL REFERENCES purchase_orders(id),
    line_no                  SMALLINT NOT NULL CHECK (line_no > 0),
    inventory_item_id        INTEGER NOT NULL REFERENCES inventory_items(id),
    description_snapshot     VARCHAR(200) NOT NULL,
    purchase_uom_id          INTEGER NOT NULL REFERENCES uoms(id),
    quantity_ordered         NUMERIC(18,6) NOT NULL CHECK (quantity_ordered > 0),
    base_qty_per_purchase_unit NUMERIC(18,8) NOT NULL CHECK (base_qty_per_purchase_unit > 0),
    quantity_ordered_base    NUMERIC(18,6) NOT NULL CHECK (quantity_ordered_base > 0),
    unit_price_purchase_uom  BIGINT NOT NULL CHECK (unit_price_purchase_uom >= 0),
    discount_amount          BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    line_total_amount        BIGINT NOT NULL CHECK (line_total_amount >= 0),
    notes                    TEXT,
    UNIQUE (purchase_order_id, line_no)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
    receipt_number   VARCHAR(60) NOT NULL UNIQUE,
    status           VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','posted','rejected')),
    received_at      TEXT NOT NULL DEFAULT (datetime('now')),
    supplier_document_no VARCHAR(100),
    notes            TEXT,
    received_by      TEXT,
    approved_by      TEXT,
    posted_at        TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
    id                            INTEGER PRIMARY KEY AUTOINCREMENT,
    goods_receipt_id              INTEGER NOT NULL REFERENCES goods_receipts(id),
    purchase_order_item_id        INTEGER NOT NULL REFERENCES purchase_order_items(id),
    stock_location_id             INTEGER NOT NULL REFERENCES stock_locations(id),
    inventory_item_id             INTEGER NOT NULL REFERENCES inventory_items(id),
    lot_id                        INTEGER REFERENCES inventory_lots(id),
    quantity_received_purchase_uom NUMERIC(18,6) NOT NULL CHECK (quantity_received_purchase_uom > 0),
    quantity_rejected_purchase_uom NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (quantity_rejected_purchase_uom >= 0),
    base_qty_per_purchase_unit    NUMERIC(18,8) NOT NULL CHECK (base_qty_per_purchase_unit > 0),
    quantity_accepted_base        NUMERIC(18,6) NOT NULL CHECK (quantity_accepted_base >= 0),
    unit_cost_base_amount         BIGINT CHECK (unit_cost_base_amount IS NULL OR unit_cost_base_amount >= 0),
    rejection_reason              TEXT,
    notes                         TEXT,
    CHECK (quantity_received_purchase_uom >= quantity_rejected_purchase_uom),
    CHECK (quantity_accepted_base = ROUND((quantity_received_purchase_uom - quantity_rejected_purchase_uom) * base_qty_per_purchase_unit, 6)),
    CHECK (quantity_rejected_purchase_uom = 0 OR rejection_reason IS NOT NULL AND rejection_reason <> '')
);

-- ============================================================================
-- 7. PENJUALAN (POS Order & Payment)
-- ============================================================================

CREATE TABLE IF NOT EXISTS sales_orders (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number      VARCHAR(60) NOT NULL UNIQUE,
    stock_location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    order_type        VARCHAR(20) NOT NULL CHECK (order_type IN ('dine_in','takeaway')),
    table_label       VARCHAR(40),
    status            VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_payment','confirmed','completed','cancelled','partially_cancelled','partially_refunded','refunded')),
    currency_code     CHAR(3) NOT NULL DEFAULT 'IDR',
    gross_subtotal_amount BIGINT NOT NULL DEFAULT 0 CHECK (gross_subtotal_amount >= 0),
    discount_amount   BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_amount        BIGINT NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    grand_total_amount BIGINT NOT NULL DEFAULT 0 CHECK (grand_total_amount >= 0),
    customer_note     TEXT,
    created_by        TEXT,
    placed_at         TEXT,
    confirmed_at      TEXT,
    completed_at      TEXT,
    cancelled_at      TEXT,
    cancel_reason     TEXT,
    idempotency_key   VARCHAR(120) UNIQUE,
    version_no        INTEGER NOT NULL DEFAULT 1,
    idempotency_request_hash CHAR(64),
    created_at        TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (grand_total_amount = gross_subtotal_amount - discount_amount + tax_amount)
);

CREATE TABLE IF NOT EXISTS sales_order_items (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id           INTEGER NOT NULL REFERENCES sales_orders(id),
    line_no            SMALLINT NOT NULL CHECK (line_no > 0),
    menu_variant_id    INTEGER NOT NULL REFERENCES menu_variants(id),
    recipe_version_id  INTEGER REFERENCES recipe_versions(id),
    menu_name_snapshot VARCHAR(160) NOT NULL,
    variant_name_snapshot VARCHAR(100) NOT NULL,
    sku_snapshot       VARCHAR(60),
    quantity           NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    unit_price_amount  BIGINT NOT NULL CHECK (unit_price_amount >= 0),
    gross_amount       BIGINT NOT NULL CHECK (gross_amount >= 0),
    discount_amount    BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_rate           NUMERIC(7,4) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
    tax_amount         BIGINT NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    total_amount       BIGINT NOT NULL CHECK (total_amount >= 0),
    item_note          TEXT,
    UNIQUE (order_id, line_no),
    CHECK (total_amount = gross_amount - discount_amount + tax_amount)
);

CREATE TABLE IF NOT EXISTS sales_order_item_recipe_lines (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    sales_order_item_id INTEGER NOT NULL REFERENCES sales_order_items(id),
    line_no            SMALLINT NOT NULL CHECK (line_no > 0),
    inventory_item_id  INTEGER NOT NULL REFERENCES inventory_items(id),
    item_name_snapshot VARCHAR(160) NOT NULL,
    sku_snapshot       VARCHAR(60) NOT NULL,
    base_uom_code_snapshot VARCHAR(20) NOT NULL,
    quantity_base      NUMERIC(18,6) NOT NULL CHECK (quantity_base > 0),
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sales_order_item_id, line_no)
);

CREATE TABLE IF NOT EXISTS payments (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id          INTEGER NOT NULL REFERENCES sales_orders(id),
    payment_number    VARCHAR(80) NOT NULL UNIQUE,
    method            VARCHAR(24) NOT NULL CHECK (method IN ('cash','qris','card','bank_transfer','other')),
    status            VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','expired','cancelled','reconciliation_required')),
    amount            BIGINT NOT NULL CHECK (amount > 0),
    currency_code     CHAR(3) NOT NULL DEFAULT 'IDR',
    idempotency_key   VARCHAR(120) NOT NULL UNIQUE,
    cash_received_amount BIGINT CHECK (cash_received_amount IS NULL OR cash_received_amount >= 0),
    cash_change_amount BIGINT CHECK (cash_change_amount IS NULL OR cash_change_amount >= 0),
    created_by        TEXT,
    initiated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    confirmed_at      TEXT,
    created_at        TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 8. SHIFT KASIR
-- ============================================================================

CREATE TABLE IF NOT EXISTS cashier_shifts (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    cashier_user_id    TEXT NOT NULL,
    status             VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    opened_at          TEXT NOT NULL DEFAULT (datetime('now')),
    opening_cash_amount BIGINT NOT NULL CHECK (opening_cash_amount >= 0),
    closed_at          TEXT,
    closing_cash_amount BIGINT CHECK (closing_cash_amount IS NULL OR closing_cash_amount >= 0),
    expected_cash_amount BIGINT CHECK (expected_cash_amount IS NULL OR expected_cash_amount >= 0),
    variance_amount    BIGINT,
    closing_note       TEXT,
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (
        (status = 'open' AND closed_at IS NULL AND closing_cash_amount IS NULL AND expected_cash_amount IS NULL AND variance_amount IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL AND closing_cash_amount IS NOT NULL AND expected_cash_amount IS NOT NULL AND variance_amount = closing_cash_amount - expected_cash_amount)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cashier_shift_one_open
    ON cashier_shifts (cashier_user_id) WHERE status = 'open';

-- ============================================================================
-- 9. AUDIT LOG (append-only)
-- ============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id TEXT,
    actor_type  VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user','system')),
    action      VARCHAR(80) NOT NULL,
    entity_type VARCHAR(80) NOT NULL,
    entity_id   TEXT,
    before_data TEXT,  -- JSON
    after_data  TEXT,  -- JSON
    reason      TEXT,
    request_id  VARCHAR(120),
    occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS ix_audit_entity_time ON audit_logs (entity_type, entity_id, occurred_at DESC);

-- ============================================================================
-- 10. PENGATURAN SISTEM
-- ============================================================================

CREATE TABLE IF NOT EXISTS system_settings (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    setting_key   VARCHAR(120) NOT NULL UNIQUE,
    setting_value TEXT NOT NULL,  -- JSON
    description   TEXT,
    updated_by    TEXT,
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 11. PENGGUNA & PIN (untuk login lokal, 1 toko)
-- ============================================================================

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name     VARCHAR(160) NOT NULL,
    role          VARCHAR(20) NOT NULL CHECK (role IN ('admin','kasir')),
    pin_hash      TEXT NOT NULL,
    is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

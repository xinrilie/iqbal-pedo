-- GCIMS SQLite schema (single file, offline-first).
-- Generated from the PostgreSQL migrations 0001-0014 in this folder:
-- same tables/columns the services use, SQLite types, no FK/CHECK
-- (services validate), TEXT uuid PKs get ids from src/lib/db.js.

CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    legal_name TEXT,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    timezone_name TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS outlets (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    address TEXT,
    timezone_name TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    password_hash TEXT,
    pin_hash TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    auth_token_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS company_memberships (
    company_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    membership_status TEXT NOT NULL DEFAULT 'active',
    joined_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (company_id, user_id)
);

CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    scope TEXT NOT NULL DEFAULT 'outlet',
    is_system_role INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS permissions (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL UNIQUE,
    module TEXT NOT NULL,
    description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
    role_id TEXT NOT NULL,
    permission_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_role_assignments (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    outlet_id TEXT,
    assigned_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, user_id, role_id, outlet_id)
);

CREATE TABLE IF NOT EXISTS uoms (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    dimension TEXT NOT NULL,
    decimal_scale INTEGER NOT NULL DEFAULT 3,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inventory_categories (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    category_id TEXT,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    base_uom_id TEXT NOT NULL,
    minimum_stock_base NUMERIC NOT NULL DEFAULT 0,
    safety_stock_base NUMERIC NOT NULL DEFAULT 0,
    lead_time_days INTEGER,
    track_lot INTEGER NOT NULL DEFAULT 0,
    track_expiry INTEGER NOT NULL DEFAULT 0,
    allow_negative_stock INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    brand TEXT,
    division TEXT,
    item_type TEXT,
    subcategory TEXT,
    specification TEXT,
    canonical_name TEXT,
    reference_status TEXT,
    UNIQUE (company_id, sku),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS item_uom_conversions (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    from_uom_id TEXT NOT NULL,
    factor_to_base NUMERIC NOT NULL,
    valid_from TEXT NOT NULL DEFAULT CURRENT_DATE,
    valid_to TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    conversion_basis TEXT NOT NULL DEFAULT 'same_dimension',
    conversion_note TEXT,
    UNIQUE (company_id, inventory_item_id, from_uom_id, valid_from)
);

CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    contact_name TEXT,
    email TEXT,
    phone TEXT,
    address TEXT,
    payment_terms TEXT,
    default_lead_time_days INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS supplier_inventory_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    supplier_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    supplier_sku TEXT,
    purchase_uom_id TEXT NOT NULL,
    default_unit_price INTEGER,
    minimum_order_qty NUMERIC,
    lead_time_days INTEGER,
    is_preferred INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (supplier_id, inventory_item_id)
);

CREATE TABLE IF NOT EXISTS menu_categories (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS menus (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    category_id TEXT,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    image_url TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    canonical_name TEXT,
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS menu_variants (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    menu_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT 'Reguler',
    price_amount INTEGER NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    is_test_price INTEGER NOT NULL DEFAULT 0,
    product_type TEXT NOT NULL DEFAULT 'prepared',
    retail_inventory_item_id TEXT,
    retail_quantity_base NUMERIC NOT NULL DEFAULT 1,
    UNIQUE (menu_id, code),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS outlet_menu_variants (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    menu_variant_id TEXT NOT NULL,
    price_amount INTEGER NOT NULL,
    is_available INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (outlet_id, menu_variant_id)
);

CREATE TABLE IF NOT EXISTS recipes (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    menu_variant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (menu_variant_id),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS recipe_versions (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    recipe_id TEXT NOT NULL,
    version_no INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    effective_from TEXT,
    effective_to TEXT,
    notes TEXT,
    created_by TEXT,
    approved_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (recipe_id, version_no),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS recipe_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    recipe_version_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    inventory_item_id TEXT NOT NULL,
    quantity_base NUMERIC NOT NULL,
    preparation_note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (recipe_version_id, line_no)
);

CREATE TABLE IF NOT EXISTS stock_locations (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    location_type TEXT NOT NULL DEFAULT 'warehouse',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (outlet_id, code),
    UNIQUE (company_id, outlet_id, id),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS inventory_lots (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    supplier_id TEXT,
    lot_code TEXT NOT NULL,
    supplier_lot_code TEXT,
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    manufactured_at TEXT,
    expiry_date TEXT,
    unit_cost_base_amount INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (inventory_item_id, stock_location_id, lot_code),
    UNIQUE (company_id, inventory_item_id, stock_location_id, id)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    po_number TEXT NOT NULL,
    supplier_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    ordered_at TEXT,
    expected_at TEXT,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    subtotal_amount INTEGER NOT NULL DEFAULT 0,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    shipping_amount INTEGER NOT NULL DEFAULT 0,
    total_amount INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_by TEXT,
    approved_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    idempotency_key TEXT,
    idempotency_request_hash TEXT,
    UNIQUE (outlet_id, po_number),
    UNIQUE (company_id, id),
    UNIQUE (company_id, outlet_id, id)
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    purchase_order_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    inventory_item_id TEXT NOT NULL,
    description_snapshot TEXT NOT NULL,
    purchase_uom_id TEXT NOT NULL,
    quantity_ordered NUMERIC NOT NULL,
    base_qty_per_purchase_unit NUMERIC NOT NULL,
    quantity_ordered_base NUMERIC NOT NULL,
    unit_price_purchase_uom INTEGER NOT NULL,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    line_total_amount INTEGER NOT NULL,
    notes TEXT,
    UNIQUE (purchase_order_id, line_no),
    UNIQUE (company_id, id, inventory_item_id)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    purchase_order_id TEXT NOT NULL,
    receipt_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    supplier_document_no TEXT,
    notes TEXT,
    received_by TEXT,
    approved_by TEXT,
    posted_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    idempotency_key TEXT,
    idempotency_request_hash TEXT,
    UNIQUE (outlet_id, receipt_number),
    UNIQUE (company_id, id),
    UNIQUE (company_id, id, outlet_id)
);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    goods_receipt_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    purchase_order_item_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    lot_id TEXT,
    quantity_received_purchase_uom NUMERIC NOT NULL,
    quantity_rejected_purchase_uom NUMERIC NOT NULL DEFAULT 0,
    base_qty_per_purchase_unit NUMERIC NOT NULL,
    quantity_accepted_base NUMERIC NOT NULL,
    unit_cost_base_amount INTEGER,
    rejection_reason TEXT,
    notes TEXT,
    purchase_order_id TEXT,
    received_lot_code TEXT,
    supplier_lot_code TEXT,
    manufactured_at TEXT,
    expiry_date TEXT
);

CREATE TABLE IF NOT EXISTS sales_orders (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    order_number TEXT NOT NULL,
    order_type TEXT NOT NULL,
    table_label TEXT,
    queue_name TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    gross_subtotal_amount INTEGER NOT NULL DEFAULT 0,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    grand_total_amount INTEGER NOT NULL DEFAULT 0,
    customer_note TEXT,
    created_by TEXT,
    cashier_user_id TEXT,
    placed_at TEXT,
    confirmed_at TEXT,
    completed_at TEXT,
    cancelled_at TEXT,
    cancel_reason TEXT,
    idempotency_key TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    version_no INTEGER NOT NULL DEFAULT 1,
    idempotency_request_hash TEXT,
    cashier_shift_id TEXT,
    voided_at TEXT,
    voided_by TEXT,
    void_reason TEXT,
    UNIQUE (outlet_id, order_number),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS sales_order_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    menu_variant_id TEXT NOT NULL,
    recipe_version_id TEXT,
    menu_name_snapshot TEXT NOT NULL,
    variant_name_snapshot TEXT NOT NULL,
    sku_snapshot TEXT,
    quantity NUMERIC NOT NULL,
    unit_price_amount INTEGER NOT NULL,
    gross_amount INTEGER NOT NULL,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    tax_rate NUMERIC NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    total_amount INTEGER NOT NULL,
    item_note TEXT,
    UNIQUE (order_id, line_no),
    UNIQUE (company_id, id),
    UNIQUE (company_id, order_id, id)
);

CREATE TABLE IF NOT EXISTS sales_order_item_recipe_lines (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    sales_order_item_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    inventory_item_id TEXT NOT NULL,
    item_name_snapshot TEXT NOT NULL,
    sku_snapshot TEXT NOT NULL,
    base_uom_code_snapshot TEXT NOT NULL,
    quantity_base NUMERIC NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sales_order_item_id, line_no)
);

CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    payment_number TEXT NOT NULL,
    method TEXT NOT NULL,
    provider_code TEXT,
    provider_reference TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    amount INTEGER NOT NULL,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    idempotency_key TEXT NOT NULL,
    initiated_at TEXT NOT NULL DEFAULT (datetime('now')),
    confirmed_at TEXT,
    cash_received_amount INTEGER,
    cash_change_amount INTEGER,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    idempotency_request_hash TEXT,
    UNIQUE (payment_number),
    UNIQUE (company_id, idempotency_key),
    UNIQUE (company_id, order_id, id)
);

CREATE TABLE IF NOT EXISTS payment_events (
    id TEXT PRIMARY KEY NOT NULL,
    payment_id TEXT NOT NULL,
    provider_code TEXT NOT NULL,
    provider_event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    signature_valid INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL DEFAULT '{}',
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    processed_at TEXT,
    processing_status TEXT NOT NULL DEFAULT 'received',
    processing_error TEXT,
    UNIQUE (provider_code, provider_event_id)
);

CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    payment_id TEXT NOT NULL,
    refund_number TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'requested',
    amount INTEGER NOT NULL,
    reason_code TEXT NOT NULL,
    reason_note TEXT,
    provider_reference TEXT,
    requested_by TEXT,
    approved_by TEXT,
    processed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, order_id, id)
);

CREATE TABLE IF NOT EXISTS refund_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    refund_id TEXT NOT NULL,
    sales_order_item_id TEXT NOT NULL,
    quantity NUMERIC NOT NULL,
    amount INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (refund_id, sales_order_item_id)
);

CREATE TABLE IF NOT EXISTS stocktakes (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    stocktake_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    cutoff_at TEXT NOT NULL,
    started_at TEXT,
    completed_at TEXT,
    created_by TEXT,
    reviewed_by TEXT,
    approved_by TEXT,
    posted_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (outlet_id, stocktake_number),
    UNIQUE (company_id, id),
    UNIQUE (company_id, id, stock_location_id)
);

CREATE TABLE IF NOT EXISTS stocktake_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    stocktake_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    lot_id TEXT,
    system_qty_base NUMERIC NOT NULL,
    counted_qty_base NUMERIC,
    variance_qty_base NUMERIC,
    reason_code TEXT,
    notes TEXT,
    counted_by TEXT,
    counted_at TEXT,
    UNIQUE (stocktake_id, inventory_item_id, lot_id)
);

CREATE TABLE IF NOT EXISTS stock_ledger (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    lot_id TEXT,
    movement_type TEXT NOT NULL,
    quantity_delta_base NUMERIC NOT NULL,
    occurred_at TEXT NOT NULL,
    posted_at TEXT NOT NULL DEFAULT (datetime('now')),
    source_type TEXT NOT NULL,
    source_id TEXT,
    source_line_id TEXT,
    source_line_sequence INTEGER NOT NULL DEFAULT 1,
    idempotency_key TEXT NOT NULL UNIQUE,
    reversal_of_ledger_id TEXT,
    reason TEXT,
    actor_user_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT,
    actor_user_id TEXT,
    actor_type TEXT NOT NULL DEFAULT 'user',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    before_data TEXT,
    after_data TEXT,
    reason TEXT,
    request_id TEXT,
    ip_address TEXT,
    user_agent TEXT,
    occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT,
    setting_key TEXT NOT NULL,
    setting_value TEXT NOT NULL,
    description TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, outlet_id, setting_key)
);

CREATE TABLE IF NOT EXISTS kitchen_tickets (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    ticket_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    priority INTEGER NOT NULL DEFAULT 100,
    station_code TEXT,
    queued_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    ready_at TEXT,
    served_at TEXT,
    cancelled_at TEXT,
    cancel_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (outlet_id, ticket_number),
    UNIQUE (company_id, id),
    UNIQUE (company_id, outlet_id, id),
    UNIQUE (company_id, order_id)
);

CREATE TABLE IF NOT EXISTS kitchen_ticket_items (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    kitchen_ticket_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    sales_order_item_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    menu_name_snapshot TEXT NOT NULL,
    variant_name_snapshot TEXT NOT NULL,
    quantity NUMERIC NOT NULL,
    item_note TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    started_at TEXT,
    ready_at TEXT,
    served_at TEXT,
    cancelled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (kitchen_ticket_id, line_no),
    UNIQUE (kitchen_ticket_id, sales_order_item_id),
    UNIQUE (company_id, kitchen_ticket_id, id)
);

CREATE TABLE IF NOT EXISTS kitchen_ticket_events (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    kitchen_ticket_id TEXT NOT NULL,
    kitchen_ticket_item_id TEXT,
    event_type TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT,
    actor_user_id TEXT,
    reason TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS outbox_events (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT,
    aggregate_type TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    dedupe_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempt_count INTEGER NOT NULL DEFAULT 0,
    available_at TEXT NOT NULL DEFAULT (datetime('now')),
    locked_at TEXT,
    locked_by TEXT,
    published_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS payment_webhook_inbox (
    id TEXT PRIMARY KEY NOT NULL,
    provider_code TEXT NOT NULL,
    provider_event_id TEXT NOT NULL,
    provider_reference TEXT,
    event_type TEXT NOT NULL,
    signature_valid INTEGER NOT NULL,
    sanitized_payload TEXT NOT NULL,
    matched_payment_id TEXT,
    processing_status TEXT NOT NULL DEFAULT 'received',
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    processed_at TEXT,
    processing_error TEXT,
    UNIQUE (provider_code, provider_event_id)
);

CREATE TABLE IF NOT EXISTS stock_reservations (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'reserved',
    idempotency_key TEXT NOT NULL,
    reserved_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    released_at TEXT,
    expired_at TEXT,
    release_reason TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, id),
    UNIQUE (company_id, id, stock_location_id),
    UNIQUE (company_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS stock_reservation_lines (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    reservation_id TEXT NOT NULL,
    stock_location_id TEXT NOT NULL,
    inventory_item_id TEXT NOT NULL,
    lot_id TEXT,
    quantity_reserved_base NUMERIC NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (reservation_id, inventory_item_id, lot_id)
);

CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    user_id TEXT,
    expense_date TEXT NOT NULL,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS ix_expenses_outlet_date ON expenses (company_id, outlet_id, expense_date DESC);

CREATE TABLE IF NOT EXISTS cashier_shifts (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    cashier_user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    opened_at TEXT NOT NULL DEFAULT (datetime('now')),
    opening_cash_amount INTEGER NOT NULL,
    closed_at TEXT,
    closing_cash_amount INTEGER,
    expected_cash_amount INTEGER,
    variance_amount INTEGER,
    closing_note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS cash_drawer_events (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL,
    outlet_id TEXT NOT NULL,
    cashier_shift_id TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_single_active_version_per_recipe ON recipe_versions (recipe_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_order_idempotency ON sales_orders (outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_ledger_source_line_movement ON stock_ledger (source_type, source_line_id, movement_type, source_line_sequence) WHERE source_line_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_order_company_outlet_id ON sales_orders (company_id, outlet_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_reservation_active_order ON stock_reservations (company_id, outlet_id, order_id) WHERE status = 'reserved';
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_idempotency ON purchase_orders (company_id, outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_goods_receipts_idempotency ON goods_receipts (company_id, outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cashier_shift_one_open_per_user ON cashier_shifts (company_id, outlet_id, cashier_user_id) WHERE status = 'open';

CREATE VIEW IF NOT EXISTS v_stock_on_hand AS
SELECT company_id, outlet_id, stock_location_id, inventory_item_id, lot_id,
       SUM(quantity_delta_base) AS on_hand_qty_base
FROM stock_ledger
GROUP BY company_id, outlet_id, stock_location_id, inventory_item_id, lot_id;

CREATE VIEW IF NOT EXISTS v_stock_available AS
SELECT soh.company_id, soh.outlet_id, soh.stock_location_id, soh.inventory_item_id,
       soh.lot_id, soh.on_hand_qty_base,
       COALESCE(r.reserved_qty_base, 0) AS reserved_qty_base,
       (soh.on_hand_qty_base - COALESCE(r.reserved_qty_base, 0)) AS available_qty_base
FROM v_stock_on_hand soh
LEFT JOIN (
  SELECT sr.company_id, sr.outlet_id, sr.stock_location_id, srl.inventory_item_id,
         srl.lot_id, SUM(srl.quantity_reserved_base) AS reserved_qty_base
  FROM stock_reservation_lines srl
  JOIN stock_reservations sr ON sr.company_id = srl.company_id AND sr.id = srl.reservation_id
  WHERE sr.status = 'reserved' AND sr.expires_at > datetime('now')
  GROUP BY sr.company_id, sr.outlet_id, sr.stock_location_id, srl.inventory_item_id, srl.lot_id
) r ON r.company_id = soh.company_id AND r.outlet_id = soh.outlet_id
   AND r.stock_location_id = soh.stock_location_id
   AND r.inventory_item_id = soh.inventory_item_id AND r.lot_id IS soh.lot_id;

CREATE VIEW IF NOT EXISTS v_purchase_order_item_receipts AS
SELECT poi.id AS purchase_order_item_id, poi.purchase_order_id,
       poi.quantity_ordered_base,
       COALESCE(SUM(CASE WHEN gr.status = 'posted' THEN gri.quantity_accepted_base END), 0) AS quantity_received_base,
       poi.quantity_ordered_base - COALESCE(SUM(CASE WHEN gr.status = 'posted' THEN gri.quantity_accepted_base END), 0) AS quantity_outstanding_base
FROM purchase_order_items poi
LEFT JOIN goods_receipt_items gri ON gri.purchase_order_item_id = poi.id
LEFT JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
GROUP BY poi.id, poi.purchase_order_id, poi.quantity_ordered_base;

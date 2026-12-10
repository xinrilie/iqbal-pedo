# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-11

### Changed
- Migrated the database from PostgreSQL to a single-file SQLite database
  (offline-first, one outlet) via a dialect-translating adapter in
  `src/lib/db.js`. The active schema is `db/sqlite_schema.sql`; the previous
  PostgreSQL artifacts moved to `db/legacy-postgres/`.
- Migration, backup, and restore tooling rewritten for SQLite
  (encrypted single-file backups, drill restores that never overwrite the
  live database).

### Added
- Void bill for completed orders: audited status transition, payment void,
  optional stock restoration from the frozen recipe snapshot, active kitchen
  ticket cancellation (permission `pos.order.void`).
- Order discounts (percent basis points or fixed IDR) allocated per line with
  tax computed after discount, gated by `pos.order.discount`.
- Plan workbook catalog importer (`scripts/import_plan_catalog.py`): 220
  inventory items, 55 menus, 401 BOM lines.
- SakuPOS sales importer (`scripts/import_sakupos_sales.py`): historical
  sales from a SakuPOS backup `.sqlite` file, consumed through GCIMS recipes.
- Database adapter integration tests with real rollback/persistence coverage.

## [0.3.0] - 2026-11

PostgreSQL-based POS & inventory MVP: cashier catalog with recipe (BOM)
products and retail SKUs, cash payment, shifts, KDS API, procurement
(suppliers, purchase orders, goods receipts), stocktakes with maker-checker
approvals, and the admin panel.

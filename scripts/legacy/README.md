# Legacy scripts

- `import_csv_to_sqlite.py` — importer for the retired 0000 SQLite schema.
  Superseded by `scripts/import_plan_catalog.py` (current schema).
- `generate_reference_catalog_seed.py` — generates the PostgreSQL catalog
  seed in `db/legacy-postgres/seeds/`. Kept as the source of the original
  conversion rules; not run by any npm script.
- `test-create-draft-order.ps1`, `test-login-catalog.ps1` — manual
  PowerShell smoke scripts from the PostgreSQL era.

Nothing here is invoked by `npm test` or the runtime. Kept for reference;
safe to delete in a future cleanup.

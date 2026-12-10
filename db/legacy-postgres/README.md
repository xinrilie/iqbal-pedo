# Legacy PostgreSQL artifacts

Everything under this folder belongs to the previous PostgreSQL era of GCIMS
(migrations 0000-0014, seeds, preflight checks, dev fixtures) and is **not**
applied by the current SQLite runner. The active schema is
[`../sqlite_schema.sql`](../sqlite_schema.sql).

These files are kept for historical reference and because several contract
tests (`tests/inventory-contract.test.js`, `tests/procurement-rules.test.js`,
`tests/endpoint-contract.test.js`) still assert against the PostgreSQL
migration texts (0004/0005/0006/0012).

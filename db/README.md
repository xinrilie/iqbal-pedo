# Database — SQLite (offline-first)

Satu file SQLite lokal, tanpa server database. Default: `./db/gcims_offline.db`
(env `DB_PATH`).

## Setup

```powershell
# 1) Lihat rencana (tidak mengubah apa pun)
npm.cmd run db:migrate -- --dry-run
# 2) Terapkan skema db/sqlite_schema.sql (idempoten, aman diulang)
npm.cmd run db:migrate
# 3) Buat company/outlet/lokasi + akun admin prototipe
npm.cmd run bootstrap:admin
```

Skema aktif adalah [`sqlite_schema.sql`](./sqlite_schema.sql) — diturunkan dari
migrasi PostgreSQL `0001`–`0014` (tabel/kolom sama, tipe SQLite). File-file di
`migrations/` adalah arsip referensi historis dan **tidak** dijalankan oleh
runner ini. `0000_sqlite_offline_first.sql` memakai skema berbeda (id INTEGER,
tanpa company/outlet) dan tidak kompatibel: migrasi akan menolak menerapkannya
ke file DB lama — pindahkan file lama lalu buat baru.

Katalog awal (menu/BOM dari workbook Plan) belum diporting ke SQLite; seed
PostgreSQL di `seeds/` tidak dijalankan oleh script mana pun. Buat katalog
melalui panel admin untuk sekarang.

## Backup & restore

```powershell
# .env: GCIMS_BACKUP_KEY = base64 dari 32 byte acak. Simpan di luar repo.
npm.cmd run db:backup          # -> backups/gcims-sqlite-<timestamp>.gcims.enc (AES-256-GCM)
# Restore drill (tidak pernah menimpa DB aktif):
# .env: GCIMS_RESTORE_DB_PATH=./db/gcims_restore.db
npm.cmd run db:restore -- ./backups/<file>.gcims.enc
```

## File terkait

- `sqlite_schema.sql` — skema aktif.
- `migrations/`, `seeds/`, `preflight/`, `checks/`, `dev/` — artefak era PostgreSQL (referensi/test fixture lama).
- `scripts/migrate.js`, `scripts/backup-db.js`, `scripts/restore-db.js` — perintah di atas.

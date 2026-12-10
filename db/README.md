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
`legacy-postgres/migrations/` adalah arsip referensi historis dan **tidak** dijalankan oleh
runner ini. `0000_sqlite_offline_first.sql` memakai skema berbeda (id INTEGER,
tanpa company/outlet) dan tidak kompatibel: migrasi akan menolak menerapkannya
ke file DB lama — pindahkan file lama lalu buat baru.

Katalog awal diimpor dari workbook Plan (`D:\\Project\\Aud\\Plan\\csv_export`) dengan:

```powershell
D:\\Python312\\python.exe -X utf8 scripts\\import_plan_catalog.py --db .\\db\\db_gcims_test.db
```

Hasil: 220 item inventori, 55 menu (49 varian aktif + resep BOM 401 baris,
6 menu `NOT APPLICABLE` tanpa resep), harga varian adalah harga uji
(`is_test_price=1`) — ganti dengan harga sungguhan di panel admin. Stok awal
tidak diisi; masukkan lewat stock opname / goods receipt. Seed PostgreSQL di
`legacy-postgres/seeds/` adalah arsip legacy.

## Import penjualan SakuPOS

Bila kasir memakai SakuPOS (Flutter, offline), ekspor backup databasenya
(Pengaturan > Backup .sqlite), lalu impor penjualannya:

D:\Python312\python.exe -X utf8 scripts\import_sakupos_sales.py --source <backup-sakupos.sqlite> --db .\db\db_gcims_test.db

Hanya transaksi completed yang diimpor (voided dilewati), item dicocokkan ke
menu GCIMS berdasarkan nama persis; item tak terpetakan atau stok kurang
membatalkan seluruh import tanpa menulis apa pun. Stok dipotong lewat BOM
GCIMS. Import bersifat idempoten per nomor invoice.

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
- `legacy-postgres/` — artefak era PostgreSQL: `migrations/`, `seeds/`, `preflight/`, `checks/`, `dev/` lama (referensi/test fixture lama).
- `scripts/migrate.js`, `scripts/backup-db.js`, `scripts/restore-db.js` — perintah di atas.

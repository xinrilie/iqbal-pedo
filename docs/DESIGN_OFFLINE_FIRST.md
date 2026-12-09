# Desain GCIMS Offline-First (Satu Outlet)

Dokumen ini merancang versi offline-first dari GCIMS Backend MVP untuk satu outlet toko tunggal, tanpa kebutuhan server terpusat atau PostgreSQL. Semua data disimpan secara lokal di perangkat kasir.

## 1. Tujuan dan Batasan

| Aspek | Keputusan |
|-------|-----------|
| Jumlah outlet | 1 (single outlet) |
| Koneksi internet | Tidak diperlukan untuk operasi harian |
| Database | SQLite lokal (file tunggal) |
| Autentikasi | PIN 6 digit (admin & kasir), persisten di lokal |
| Sinkronisasi | Opsional (eksport/import CSV atau sinkron antar perangkat melalui file) |
| Printer struk | Thermal 58mm/80mm atau export PNG/PDF |
| Platform | Windows Desktop / Web / Android (Flutter atau Electron) |

## 2. Arsitektur

```
+---------------------------------------------------------------+
|                     Aplikasi Lokal (Offline-First)             |
|                                                               |
|  +----------------+  +----------------+  +----------------+   |
|  |   UI Kasir     |  |   UI Admin     |  |   UI Laporan   |   |
|  |  (POS layar    |  |  (Master,      |  |  (Z-report,   |   |
|  |   sentuh)      |  |   Stok, User)  |  |   Shift)       |   |
|  +----------------+  +----------------+  +----------------+   |
|                                                               |
|  +-----------------------------------------------------+     |
|  |              Logic Bisnis Lokal (JS/Dart)            |     |
|  |  - Katalog, keranjang, draft order                   |     |
|  |  - Pembayaran cash & QRIS offline                    |     |
|  |  - Reservasi & konsumsi stok (ACID via SQLite)       |     |
|  |  - Shift kasir (open/blind close, Z-report)          |     |
|  |  - Receipt & export PNG                              |     |
|  +-----------------------------------------------------+     |
|                                                               |
|  +-----------------------------------------------------+     |
|  |              SQLite Database Lokal                   |     |
|  |  - menu, varian, resep BOM                           |     |
|  |  - stock_ledger, inventory_items, lots               |     |
|  |  - sales_orders, sales_order_items                   |     |
|  |  - payments, receipts                                |     |
|  |  - shifts, users, pins                               |     |
|  +-----------------------------------------------------+     |
+---------------------------------------------------------------+
```

Tidak ada Fastify/PostgreSQL. Semua berjalan dalam satu proses lokal. Jika dibutuhkan akses dari beberapa perangkat, database SQLite dapat dibagikan via jaringan lokal atau sinkronisasi file.

## 3. Teknologi yang Direkomendasikan

| Layer | Pilihan Offline-First | Alasan |
|-------|----------------------|--------|
| Frontend | Flutter (mobile/desktop/web) atau Electron + HTML/JS | Adaptif HP & tablet, offline by design |
| Database Lokal | SQLite (via `better-sqlite3` di Node, atau `drift`/`sqflite` di Flutter) | File tunggal, ACID, tidak butuh server |
| State | Riverpod (Flutter) atau store sederhana (JS) | Reactif untuk UI kasir |
| Autentikasi | PIN 6 digit + hash bcrypt/argon2 di SQLite | Sederhana, tidak butuh JWT/server |
| Cetak struk | Thermal printer via esc/pos atau export PNG/PDF | Kompatibel printer thermal UMKM |
| Sinkronisasi (opsional) | Export/import CSV atau rsync file SQLite | Tidak butuh infrastructure server |

## 4. Model Data SQLite (Tabel Utama)

```sql
-- Pengguna dan PIN
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','kasir')),
  pin_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Toko / Outlet (satu baris saja)
CREATE TABLE outlets (
  id TEXT PRIMARY KEY,
  company_code TEXT NOT NULL,
  outlet_code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  tax_rate REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'IDR'
);

-- Katalog menu dan varian
CREATE TABLE menu_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  price_amount INTEGER NOT NULL, -- integer Rupiah
  stock_location_id TEXT
);

CREATE TABLE menu_variants (
  id TEXT PRIMARY KEY,
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
  name TEXT NOT NULL,
  price_override INTEGER, -- null = pakai harga dasar
  is_active INTEGER NOT NULL DEFAULT 1,
  recipe_version_id TEXT
);

-- Resep BOM (versi aktif)
CREATE TABLE recipe_versions (
  id TEXT PRIMARY KEY,
  menu_variant_id TEXT NOT NULL REFERENCES menu_variants(id),
  status TEXT NOT NULL CHECK (status IN ('draft','active','archived')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE recipe_lines (
  id TEXT PRIMARY KEY,
  recipe_version_id TEXT NOT NULL REFERENCES recipe_versions(id),
  ingredient_id TEXT NOT NULL REFERENCES inventory_items(id),
  quantity_base TEXT NOT NULL, -- string desimal untuk presisi
  uom_code TEXT NOT NULL
);

-- Inventory items & lokasi stok
CREATE TABLE inventory_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  uom_base TEXT NOT NULL,
  track_expiry INTEGER NOT NULL DEFAULT 0,
  allow_negative_stock INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE stock_locations (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

-- Stock ledger (append-only)
CREATE TABLE stock_ledger (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  location_id TEXT NOT NULL REFERENCES stock_locations(id),
  movement_type TEXT NOT NULL, -- sale_consumption, goods_receipt, adjustment, waste, transfer
  quantity_delta TEXT NOT NULL,
  lot_id TEXT,
  reference_type TEXT, -- order, po, grn, adjustment
  reference_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Lots (untuk expiry/FEFO)
CREATE TABLE lots (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  received_at TEXT NOT NULL,
  expiry_at TEXT,
  quantity_on_hand TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

-- Order & pembayaran
CREATE TABLE sales_orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  stock_location_id TEXT NOT NULL,
  order_type TEXT NOT NULL CHECK (order_type IN ('dine_in','takeaway')),
  status TEXT NOT NULL CHECK (status IN ('draft','pending_payment','confirmed','completed','cancelled','partially_cancelled','partially_refunded','refunded')),
  subtotal INTEGER NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  change_amount INTEGER NOT NULL DEFAULT 0,
  version_no INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sales_order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES sales_orders(id),
  menu_variant_id TEXT NOT NULL,
  variant_name_snapshot TEXT NOT NULL,
  quantity TEXT NOT NULL,
  price_amount INTEGER NOT NULL, -- integer Rupiah, snapshot
  tax_amount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL,
  recipe_version_id_snapshot TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES sales_orders(id),
  method TEXT NOT NULL CHECK (method IN ('cash','qris')),
  amount_received INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','expired','cancelled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  change_amount INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Shift kasir (opening & blind closing)
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  opening_cash INTEGER NOT NULL,
  closing_cash INTEGER, -- null saat shift masih terbuka
  expected_cash INTEGER, -- dihitung saat closing
  difference INTEGER, -- closing - expected
  status TEXT NOT NULL CHECK (status IN ('open','closed')),
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);

-- Receipt / struk
CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES sales_orders(id),
  receipt_number TEXT NOT NULL UNIQUE,
  printed_at TEXT NOT NULL DEFAULT (datetime('now')),
  printed_by TEXT NOT NULL REFERENCES users(id)
);

-- Audit log (untuk chase lokal)
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Index untuk performa
CREATE INDEX idx_ledger_item_location ON stock_ledger(item_id, location_id);
CREATE INDEX idx_orders_status ON sales_orders(status);
CREATE INDEX idx_orders_created_at ON sales_orders(created_at);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_shifts_status ON shifts(status);
```

## 5. Alur Bisnis Utama

### 5.1 Onboarding (first launch)
1. Wizard 30 detik: nama toko, PIN admin 6 digit, pilih data contoh atau kosong.
2. Buat satu outlet default.
3. Semua disimpan di SQLite lokal.

### 5.2 Login Kasir / Admin
1. Masukkan PIN 6 digit.
2. Cocokkan `pin_hash` di `users` (bcrypt).
3. Buat sesi in-memory (tidak butuh JWT/server).

### 5.3 Kasir: Buat Order
1. Buka katalog (menu & varian aktif, estimasi porsi dari stok tersedia).
2. Tambah item ke keranjang (kuantitas desimal 3 angka di belakang koma).
3. Backend hitung subtotal/pajak/diskon/total dengan integer arithmetic.
4. Simpan draft order di `sales_orders` + `sales_order_items`.
5. Reservasi stok atomik (lock baris `inventory_items` deterministik by UUID ascending).

### 5.4 Pembayaran Cash
1. Validasi uang diterima ≥ total.
2. Hitung kembalian server.
3. Buat `payments` status `succeeded`, method `cash`.
4. Ubah order ke `confirmed`, buat tiket produksi/KDS, posting ke `stock_ledger`.
5. Semua dalam satu transaksi SQLite (ACID).

### 5.5 Shift Kasir
1. Buka shift dengan modal awal laci (`opening_cash`).
2. Semua transaksi cash tercatat terkait shift aktif.
3. Tutup shift (blind closing): hitung `expected_cash`, input `closing_cash` secara blind, hitung selisih.
4. Buat Z-report (omzet, jumlah transaksi, breakdown cash/non-cash, selisih kas).

### 5.6 Admin: Manajemen
- Master menu, varian, harga.
- Resep BOM (versi aktif).
- Inventory: ledger, stok opname, penerimaan barang.
- User & PIN (admin & kasir).
- Laporan keuangan & riwayat shift.
- Backup/restore file SQLite.

## 6. Sinkronisasi Opsional (Jika Dibutuhkan di Masa Depan)

Jika ingin satu database diakses beberapa kasir di perangkat berbeda:

| Opsi | Mekanisme | Kelebihan | Kekurangan |
|------|-----------|-----------|------------|
| File SQLite shared | Buka file SQLite dari folder jaringan lokal | Sederhana, real-time | Risiko korupsi jika write bersamaan |
| Export/Import CSV | Export transaksi harian, import ke pusat | Aman, tidak butuh koneksi terus-menerus | Tidak real-time |
| Sync server (masa depan) | Pusat PostgreSQL + sinkronisasi diferensial | Real-time, multi-outlet | Butuh server & internet |

Rekomendasi untuk satu outlet: **tanpa sinkronisasi**, backup file SQLite harian.

## 7. Struktur Proyek (Rekomendasi)

```
gcims-offline/
├── src/
│   ├── main.js / main.dart          # Entry point aplikasi lokal
│   ├── db/                          # SQLite schema & migrations
│   │   ├── 0001_initial.sql
│   │   └── migrator.js
│   ├── services/
│   │   ├── order-service.js         # Draft order, keranjang
│   │   ├── payment-service.js       # Cash & QRIS offline
│   │   ├── inventory-service.js     # Stok, ledger, reservasi
│   │   ├── shift-service.js         # Open/close shift, Z-report
│   │   ├── auth-service.js          # PIN login, hash
│   │   └── receipt-service.js       # Struk & export PNG
│   ├── ui/
│   │   ├── pos/                     # Layar kasir
│   │   ├── admin/                   # Layar admin
│   │   └── shared/                  # Komponen bersama
│   └── utils/
│       ├── money.js                 # Integer arithmetic Rupiah
│       ├── ids.js                   # UUID generator
│       └── crypto.js                # bcrypt PIN hash
├── db/
│   └── migrations/                  # Ordered SQLite migrations
├── public/                          # Aset statis (logo, font)
├── tests/                           # Unit test (Jest / Vitest / pytest)
├── package.json (atau pubspec.yaml)
├── .env.example                     # Konfigurasi lokal (PIN, printer, dll)
└── README.md
```

## 8. Perbandingan dengan Versi Client-Server Saat Ini

| Aspek | GCIMS Saat Ini (Client-Server) | Offline-First (Rancang) |
|-------|-------------------------------|-------------------------|
| Server | Fastify + PostgreSQL (harus nyala) | Tidak butuh server |
| Database | PostgreSQL (multi-user) | SQLite lokal (single file) |
| Autentikasi | JWT cookie + CSRF + RBAC | PIN 6 digit lokal |
| Multi-outlet | Didukung | Tidak (1 outlet saja) |
| Offline | Tidak bisa | 100% offline |
| Cetak struk | Via browser | Thermal / PNG export |
| Kompleksitas | Tinggi (server, DB, migrasi) | Rendah (file tunggal) |
| Backup | pg_dump / encrypted backup | Copy file SQLite |

## 9. Roadmap Implementasi

| Fase | Fokus | Estimasi |
|------|-------|----------|
| Fase 1 | Scaffold aplikasi lokal, SQLite, PIN auth, katalog dasar | 1-2 minggu |
| Fase 2 | POS kasir: keranjang, draft order, pembayaran cash, receipt | 2 minggu |
| Fase 3 | Stok: ledger, reservasi, konsumsi, FEFO | 2 minggu |
| Fase 4 | Shift kasir: open/blind close, Z-report | 1 minggu |
| Fase 5 | Admin: master menu, BOM, user, laporan | 2 minggu |
| Fase 6 | Backup/restore, export PNG struk, testing | 1 minggu |

## 10. Keputusan Langsung

Jika memilih mengembangkan versi offline-first:
1. Buat proyek terpisah (mis. `gcims-offline`) atau cabang baru di repo yang sama.
2. Pilih Flutter jika target HP/tablet/desktop; pilih Electron jika hanya Windows desktop dengan teknologi yang sama dengan repo saat ini (JS).
3. Mulai dari Fase 1 (scaffold + SQLite + PIN auth).

Apakah Anda ingin saya melanjutkan membuat implementasi awal (scaffold + SQLite + auth PIN) untuk versi offline-first ini?
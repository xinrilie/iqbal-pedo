# Inventory Core (Offline-First, Satu Toko) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun modul inventory core Fase 2 untuk GCIMS offline-first: input opening stock, good receipt, adjustment, dan view saldo stok, semuanya berbasis SQLite lokal pada satu toko.

**Arsitektur:** Aplikasi desktop Python (tkinter stdlib) yang langsung baca/tulis ke SQLite (`db/gcims_offline.db`). Setiap mutasi stok ditulis ke `stock_ledger` (append-only). Saldo dihitung dari `v_stock_on_hand`. Tidak ada server, tidak ada multi-outlet, tidak ada JWT.

**Tech Stack:** Python 3.12+ (stdlib: `sqlite3`, `tkinter`, `pathlib`, `dataclasses`), database SQLite yang sudah terisi data master (275 item, 55 menu, 55 varian, 55 resep, 401 baris BOM).

**Spec:** `D:\Coding\Py\GCIMS_Backend_MVP\db/migrations/0000_sqlite_offline_first.sql` (skema SQLite) dan `D:\Project\Aud\Plan\plan.txt` (Fase 2: Opening Stock, Good Receipt, Adjustment, Inventory Ledger, Stock Balance).

## Global Constraints

- Python 3.12+ (`D:\Python312\python.exe -X utf8`), hanya stdlib (tidak ada pip install baru).
- Semua fungsi memiliki type hints (modern syntax: `\|`, lowercase generics, `collections.abc`).
- SQL pakai parameterized query (hindari string concatenation).
- `stock_ledger` append-only: tidak ada UPDATE/DELETE pada baris ledger yang sudah ada.
- Saldo stok = SUM(quantity_delta_base) per item/lokasi/lot dari `stock_ledger`.
- Validasi: stok tidak boleh minus kecuali `allow_negative_stock = 1`.
- Satu lokasi stok saja (`MAIN`).

## Review Focus

1. **Saldo minus tanpa validasi** — jika `allow_negative_stock = 0` dan qty yang dikurangi lebih besar dari saldo, harus ditolak dengan pesan error jelas.
2. **Idempotensi duplicate opening stock** — memasukkan opening stock untuk item yang sudah ada harus ditolak atau diabaikan (idempotency key).
3. **Item yang tidak ada di master** — input stok dengan SKU yang tidak terdaftar di `inventory_items` harus ditolak.
4. **Tanggal occurred_at tidak valid** — format ISO datetime harus divalidasi sebelum disimpan ke `stock_ledger`.
5. **Koneksi database tidak ditutup** — setiap operasi DB harus `close()` atau pakai context manager.

---

### Task 1: Modul operasi database stok (`src/inventory_ops.py`)

**Files:**
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src\inventory_ops.py`
- Test: `D:\Coding\Py\GCIMS_Backend_MVP\tests\test_inventory_ops.py`

**Interfaces:**
- Consumes: path ke file SQLite, tabel `inventory_items`, `stock_locations`, `stock_ledger` yang sudah ada.
- Produces: fungsi `get_on_hand(item_id, location_id) -> Decimal`, `post_opening(item_id, qty, occurred_at, reason, idem_key) -> None`, `post_goods_receipt(...)`, `post_adjustment(...)`, `raise InsufficientStockError`.

- [ ] **Step 1: Write failing test**

```python
def test_post_opening_increases_on_hand():
    from inventory_ops import post_opening, get_on_hand, InsufficientStockError
    ...
    assert get_on_hand(item_id, loc_id) == Decimal('10.000000')
```

Run: `D:\Python312\python.exe -X utf8 -m pytest tests/test_inventory_ops.py::test_post_opening_increases_on_hand -v`
Expected: FAIL (module not found / function not defined)

- [ ] **Step 2: Implement `inventory_ops.py`**

Fungsi inti: `get_on_hand`, `post_opening`, `post_goods_receipt`, `post_adjustment`, semua pakai parameterized query, validasi saldo mencukupi, idempotency key UNIQUE.

- [ ] **Step 3: Run test to verify it passes**

Run: `D:\Python312\python.exe -X utf8 -m pytest tests/test_inventory_ops.py -v`
Expected: 100% PASS

- [ ] **Step 4: Commit**

```bash
git add src/inventory_ops.py tests/test_inventory_ops.py
git commit -m "feat(inventory): add stock ledger post functions"
```

---

### Task 2: UI Opening Stock (`src/ui/opening_stock.py`)

**Files:**
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src/ui/opening_stock.py`

**Interfaces:**
- Consumes: fungsi dari `inventory_ops.py` (`get_items_for_dropdown`, `post_opening`).
- Produces: jendela tkinter dengan dropdown item, input qty, tanggal, tombol Simpan.

- [ ] **Step 1: Write assert-based self-check** (GUI tidak memerlukan pytest, cukup verifikasi manual + test backend layer)

- [ ] **Step 2: Implement tkinter form**

Dropdown item (sku + nama), field qty (desimal), tanggal, reason, tombol Simpan yang memanggil `post_opening`.

- [ ] **Step 3: Manual verification**

Jalankan: `D:\Python312\python.exe -X utf8 src/ui/opening_stock.py`
Buka form, input opening stock untuk 1 item, cek saldo muncul di view (Task 4).

- [ ] **Step 4: Commit**

```bash
git add src/ui/opening_stock.py
git commit -m "feat(ui): add opening stock input form"
```

---

### Task 3: UI Good Receipt (`src/ui/goods_receipt.py`)

**Files:**
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src/ui/goods_receipt.py`

**Interfaces:**
- Consumes: fungsi dari `inventory_ops.py` (`post_goods_receipt`).
- Produces: jendela tkinter untuk input penerimaan barang (no PO opsional, item, qty terima, qty tolak, alasan tolak).

- [ ] **Step 1: Implement tkinter form**

Input penerimaan barang, qty diterima vs qty ditolak, net qty diposting ke ledger sebagai `goods_receipt` (positif).

- [ ] **Step 2: Manual verification**

Input good receipt, cek saldo bertambah sesuai accepted qty.

- [ ] **Step 3: Commit**

```bash
git add src/ui/goods_receipt.py
git commit -m "feat(ui): add good receipt input form"
```

---

### Task 4: UI Adjustment (`src/ui/adjustment.py`)

**Files:**
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src/ui/adjustment.py`

**Interfaces:**
- Consumes: fungsi dari `inventory_ops.py` (`post_adjustment`).
- Produces: jendela tkinter untuk input penyesuaian stok (plus/minus, alasan).

- [ ] **Step 1: Implement tkinter form**

Pilih item, arah (IN/OUT), qty, alasan. OUT mengurangi saldo, divalidasi tidak boleh minus.

- [ ] **Step 2: Manual verification**

Input adjustment OUT, verifikasi saldo berkurang dan tidak boleh melebihi saldo tersedia.

- [ ] **Step 3: Commit**

```bash
git add src/ui/adjustment.py
git commit -m "feat(ui): add stock adjustment form"
```

---

### Task 5: View Saldo Stok (`src/ui/stock_balance.py`) + Entry Point (`src/main.py`)

**Files:**
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src/ui/stock_balance.py`
- Create: `D:\Coding\Py\GCIMS_Backend_MVP\src/main.py`

**Interfaces:**
- Consumes: `get_on_hand` dari `inventory_ops.py`, query ke `v_stock_on_hand`.
- Produces: tabel tampilkan semua item dengan saldo terkini, tombol buka form opening/GR/adjustment.

- [ ] **Step 1: Implement stock balance table**

Tampilkan daftar item dengan saldo terkini dari `v_stock_on_hand`, urutkan by SKU.

- [ ] **Step 2: Implement main.py menu**

Menu utama: "Opening Stock", "Good Receipt", "Adjustment", "Lihat Saldo Stok", "Keluar".

- [ ] **Step 3: Manual verification end-to-end**

Jalankan `src/main.py`, input opening stock → lihat saldo di tabel → input adjustment → saldo berubah.

- [ ] **Step 4: Commit**

```bash
git add src/ui/stock_balance.py src/main.py
git commit -m "feat(ui): add stock balance view and main menu"
```

---

Plan complete and saved to `docs/superpowers/plans/2026-12-09-inventory-core-offline.md`. Please review the plan. Does it capture what you want?

Which execution approach would you prefer?

- **Native** — I implement every task myself in this session (cheapest, fastest, one reviewer at the end).
- **Subagent-driven** — A fresh subagent implements each task and a fresh reviewer checks it before the next starts (most thorough).

For this plan I recommend **Native**, because tasks depend on shared interfaces (`inventory_ops.py`) and mistakes are cheap to fix inline with `ponytail` smallest-change approach.

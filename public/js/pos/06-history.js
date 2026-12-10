// Ordered browser script; shared page state is initialized by earlier files.
async function renderHistory() {
  $('#pos-layout').classList.add('hidden');
  $('#success-view').classList.add('hidden');
  $('#history-view').classList.remove('hidden');
  try { await refreshShift(); } catch {}
  renderHistoryDrafts();
  const container = $('#history-list');
  container.innerHTML = '<div class="history-empty">Memuat riwayat transaksi…</div>';
  try {
    const result = await request('/cashier/transactions?limit=100');
    state.history = result.data ?? [];
    if (!state.history.length) {
      container.innerHTML = '<div class="history-empty">Belum ada transaksi lunas untuk akun ini.</div>';
      return;
    }
    const canVoid = state.permissions.includes('pos.order.void');
    container.innerHTML = state.history.map((entry) => `<article class="history-card"><div><strong>${escapeHtml(entry.order_number)}</strong><span>${escapeHtml(new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.confirmed_at)))}</span></div><strong class="history-amount">${formatMoney(entry.grand_total_amount)}</strong><span class="status-pill">Lunas · ${escapeHtml(entry.method)}</span><span class="history-actions"><button type="button" class="print-btn" data-print-receipt="${escapeHtml(entry.order_id)}">Cetak</button>${canVoid ? `<button type="button" class="void-btn" data-void-order="${escapeHtml(entry.order_id)}">Void</button>` : ''}</span></article>`).join('');
    bindVoidButtons(container);
    bindPrintButtons(container);
  } catch (error) {
    container.innerHTML = `<div class="history-empty">Riwayat gagal dimuat: ${escapeHtml(error.message)}</div>`;
  }
}

function bindPrintButtons(container) {
  container.querySelectorAll('[data-print-receipt]').forEach((button) => {
    button.addEventListener('click', () => printReceiptFromHistory(button.dataset.printReceipt));
  });
}

async function printReceiptFromHistory(orderId) {
  try {
    const receipt = await request(`/orders/${encodeURIComponent(orderId)}/receipt`);
    const payment = receipt.payments?.[0];
    if (!payment) throw new Error('Struk tidak tersedia untuk transaksi ini.');
    const savedCart = state.cart;
    const savedOrder = state.currentOrder;
    const savedDirty = state.draftDirty;
    showSuccess({ payment, receipt, order: receipt.order, received: payment.cash_received_amount ?? receipt.order.grand_total_amount });
    state.cart = savedCart;
    state.currentOrder = savedOrder;
    state.draftDirty = savedDirty;
  } catch (error) { toast(error.message); }
}

function bindVoidButtons(container) {
  container.querySelectorAll('[data-void-order]').forEach((button) => {
    button.addEventListener('click', () => startVoidOrder(button));
  });
}

function startVoidOrder(button) {
  const card = button.closest('.history-card');
  const orderId = button.dataset.voidOrder;
  if (!card || !orderId) return;
  card.innerHTML = `<div class="void-form">
    <input type="text" class="void-reason" maxlength="240" placeholder="Alasan void (min. 5 karakter)">
    <label><input type="checkbox" class="void-restore" checked> Kembalikan stok</label>
    <button type="button" class="void-btn void-confirm">Voidkan</button>
    <button type="button" class="void-cancel">Batal</button>
  </div>`;
  card.querySelector('.void-cancel').addEventListener('click', () => renderHistory());
  card.querySelector('.void-confirm').addEventListener('click', async () => {
    const reason = card.querySelector('.void-reason').value.trim();
    if (reason.length < 5) { toast('Alasan void minimal 5 karakter.'); return; }
    const restoreStock = card.querySelector('.void-restore').checked;
    try {
      await request(`/orders/${orderId}/void`, { method: 'POST', body: { reason, restore_stock: restoreStock } });
      toast('Transaksi berhasil di-void.');
      renderHistory();
    } catch (error) { toast(error.message); }
  });
  card.querySelector('.void-reason').focus();
}

function changeQuantity(variantId, delta) {
  if (state.busy || state.paymentRequest) return;
  const line = state.cart.find((entry) => entry.variantId === variantId);
  if (!line) return;
  const product = state.products.find((entry) => entry.menu_variant_id === variantId);
  if (delta > 0 && product?.available_quantity != null && line.quantity >= Number(product.available_quantity)) {
    showStockAlert(`Stok hanya cukup untuk ${product.available_quantity} porsi. Kurangi jumlah pesanan atau pilih menu lain.`);
    return;
  }
  line.quantity += delta;
  if (line.quantity <= 0) {
    if (state.currentOrder && state.cart.length === 1) {
      line.quantity = 1;
      toast('Draft harus memiliki minimal satu item.');
      return;
    }
    state.cart = state.cart.filter((entry) => entry.variantId !== variantId);
  }
  state.draftDirty = Boolean(state.currentOrder);
  renderCart();
  renderMenuGrid();
}

function removeLine(variantId) {
  if (state.busy || state.paymentRequest) return;
  if (state.currentOrder && state.cart.length === 1) {
    toast('Draft harus memiliki minimal satu item. Tambahkan item lain sebelum menghapus yang terakhir.');
    return;
  }
  state.cart = state.cart.filter((entry) => entry.variantId !== variantId);
  state.draftDirty = Boolean(state.currentOrder);
  renderCart();
  renderMenuGrid();
}


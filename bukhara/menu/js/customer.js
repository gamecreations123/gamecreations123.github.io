// Customer menu: choose branch → browse → cart → place order → live tracking.
/* global db, CFG, $, $$, esc, money, statusBadge, branchStatus, toast */
const S = { branches: [], cats: [], dishes: [], branch: null, table: null, cat: 'All', q: '', cart: {}, channel: null, poll: null, token: null };

// QR codes open ?branch=san-juan&table=7
const qs = new URLSearchParams(location.search);
// The scanned table is remembered for this browser tab (survives reloads), and only for that branch.
let qrTable = null;
try { qrTable = JSON.parse(sessionStorage.getItem('bukhara-table')); } catch { /* none */ }
if (qs.get('branch')) {
  const t = parseInt(qs.get('table'), 10);
  qrTable = t >= 1 && t <= 200 ? { branch: qs.get('branch'), table: t } : null;  // the pick-up QR has no table
  sessionStorage.setItem('bukhara-table', JSON.stringify(qrTable));
}

async function loadMenu() {
  const [b, c, d] = await Promise.all([
    db.from('branches').select('*').order('sort'),
    db.from('categories').select('*').order('sort'),
    db.from('dishes').select('id,category_id,name,description,price,photo_url,sort').order('sort')  // RLS returns available dishes only
  ]);
  const err = b.error || c.error || d.error;
  if (err) throw err;
  S.branches = b.data; S.cats = c.data; S.dishes = d.data;
  if (S.branch) S.branch = S.branches.find(x => x.id === S.branch.id) || S.branch;
}

// ---------------------------------------------------------------- routing
function show(id, focus) {
  $$('.view').forEach(v => { v.hidden = v.id !== id; });
  renderCartBar();
  if (focus) {
    window.scrollTo(0, 0);
    const h = $(`#${id} h1, #${id} h2`);
    h.tabIndex = -1; h.focus({ preventScroll: true });
  }
}
function route(e) {
  stopTracking();
  const h = location.hash, focus = !!e;
  if (h.startsWith('#order/')) return showTrack(h.slice(7), focus);
  if (h.startsWith('#branch/')) {
    const b = S.branches.find(x => x.id === h.slice(8));
    if (b) return showMenu(b, focus);
  }
  showHome(focus);
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------- home
function showHome(focus) {
  show('home', focus);
  $('#branchList').innerHTML = S.branches.map(b =>
    `<button class="branch" type="button" data-branch="${esc(b.id)}" aria-label="${esc(b.name)} menu">
       <span class="bname">${esc(b.name)}</span><span class="addr">${esc(b.address)}</span>${statusBadge(b)}
       <span class="go" aria-hidden="true">View menu →</span></button>`).join('');
  renderTrackBanner('#trackBanner');
}
function savedOrders() { try { return JSON.parse(localStorage.getItem('bukhara-orders')) || []; } catch { return []; } }
function renderTrackBanner(sel) {
  const o = savedOrders().find(x => Date.now() - x.at < 12 * 3600e3);
  $(sel).innerHTML = o ? `<div class="track-banner"><span>Order <b>#${esc(o.id)}</b> · see its status</span><a class="btn btn-ghost" href="#order/${esc(o.token)}">Track</a></div>` : '';
}

// ---------------------------------------------------------------- menu
function visibleCats() { return S.cats.filter(c => !c.branch_only || c.branch_only === S.branch.id); }
function canOrder() { return S.branch.accepting_orders && branchStatus(S.branch).open; }
function closedReason() {
  if (!S.branch.accepting_orders) return 'Online ordering is paused at this branch right now. Please order at the counter.';
  const s = branchStatus(S.branch);
  return s.open ? '' : `This branch is closed now · ${s.text}. You can still browse the menu.`;
}

function showMenu(b, focus) {
  if (!S.branch || S.branch.id !== b.id) { S.cat = 'All'; S.q = ''; $('#search').value = ''; }
  S.branch = b;
  S.table = qrTable && qrTable.branch === b.id ? qrTable.table : null;
  try { S.cart = JSON.parse(localStorage.getItem('bukhara-cart-' + b.id)) || {}; } catch { S.cart = {}; }
  $('#branchName').textContent = b.name;
  $('#tableChip').hidden = !S.table;
  $('#tableChip').textContent = 'Table ' + S.table;
  show('menu', focus);
  updateBranchStatus(); pruneCart(true); renderCats(); renderDishes(); renderCartBar();
  renderTrackBanner('#menuTrack');
}
function updateBranchStatus() {
  $('#branchStatus').innerHTML = statusBadge(S.branch);
  const note = closedReason();
  $('#closedNote').hidden = !note;
  $('#closedNote').textContent = note;
}
function renderCats() {
  $('#cats').innerHTML = [{ id: 'All', name: 'All' }, ...visibleCats()].map(c =>
    `<button class="cat" type="button" data-cat="${c.id}" aria-pressed="${S.cat === c.id}">${esc(c.name)}</button>`).join('');
}
function renderDishes() {
  const q = S.q.trim().toLowerCase();
  let html = '';
  for (const c of visibleCats()) {
    if (S.cat !== 'All' && S.cat !== c.id) continue;
    const list = S.dishes.filter(d => d.category_id === c.id && (!q || (d.name + ' ' + d.description).toLowerCase().includes(q)));
    if (!list.length) continue;
    html += `<h3 class="cat-title">${esc(c.name)}</h3>${c.note ? `<p class="cat-note">${esc(c.note)}</p>` : ''}<div class="dishes">${list.map(dishCard).join('')}</div>`;
  }
  $('#dishList').innerHTML = html || `<p class="empty">No dishes match “${esc(S.q)}”. Try another word.</p>`;
}
function stepper(d, qty) {
  return `<span class="stepper"><button class="icon-btn" type="button" data-sub="${d.id}" aria-label="Remove one ${esc(d.name)}">−</button>`
    + `<output aria-label="${esc(d.name)} quantity">${qty}</output>`
    + `<button class="icon-btn" type="button" data-add="${d.id}" aria-label="Add one more ${esc(d.name)}"${qty >= 20 ? ' disabled' : ''}>+</button></span>`;
}
function dishCard(d) {
  const qty = S.cart[d.id] || 0;
  const ctl = d.price === null ? '<span class="muted">Ask our staff</span>'
    : qty ? stepper(d, qty) : `<button class="add" type="button" data-add="${d.id}" aria-label="Add ${esc(d.name)} to your order">Add</button>`;
  return `<article class="dish">${d.photo_url ? `<img src="${esc(d.photo_url)}" alt="${esc(d.name)}" loading="lazy" decoding="async" width="104" height="104">` : ''}`
    + `<div class="info"><h4>${esc(d.name)}</h4>${d.description ? `<p>${esc(d.description)}</p>` : ''}`
    + `<div class="row"><span class="price${d.price === null ? ' tbc' : ''}">${money(d.price)}</span>${ctl}</div></div></article>`;
}

// ---------------------------------------------------------------- cart
const cents = v => Math.round(Number(v) * 100);
function saveCart() { localStorage.setItem('bukhara-cart-' + S.branch.id, JSON.stringify(S.cart)); }
function cartLines() {
  return Object.entries(S.cart).map(([id, qty]) => ({ d: S.dishes.find(x => x.id === +id), qty })).filter(l => l.d && l.d.price !== null);
}
function cartTotal() { return cartLines().reduce((s, l) => s + cents(l.d.price) * l.qty, 0) / 100; }
// Drop dishes that were hidden, lost their price, or are not served at this branch.
function pruneCart(silent) {
  const ok = new Set(cartLines().filter(l => visibleCats().some(c => c.id === l.d.category_id)).map(l => String(l.d.id)));
  const gone = Object.keys(S.cart).filter(id => !ok.has(id));
  gone.forEach(id => delete S.cart[id]);
  if (gone.length) { saveCart(); if (!silent) toast('Some dishes are no longer available and were removed from your order.'); }
}
function changeQty(id, delta) {
  const q = Math.max(0, Math.min(20, (S.cart[id] || 0) + delta));
  if (q) S.cart[id] = q; else delete S.cart[id];
  saveCart();
}
function renderCartBar() {
  const n = S.branch ? cartLines().reduce((s, l) => s + l.qty, 0) : 0;
  $('#cartBar').hidden = $('#menu').hidden || !n;
  $('#cartCount').textContent = n + (n === 1 ? ' item' : ' items');
  $('#cartTotal').textContent = money(cartTotal());
}

function waText(lines, total) {
  const type = $('input[name=type]:checked').value, name = $('#custName').value.trim(), table = $('#tableNo').value, notes = $('#notes').value.trim();
  return [`Hi Bukhara! New order for ${S.branch.name}`, name ? `Name: ${name}` : null,
    type === 'dine-in' ? `Dine-in${table ? ' · Table ' + table : ''}` : 'Pick-up', '',
    ...lines.map(l => `${l.qty} x ${l.d.name} — ${money(cents(l.d.price) * l.qty / 100)}`), '',
    notes ? `Notes: ${notes}` : null, `Total: ${money(total)}`].filter(x => x !== null).join('\n');
}
function updateWa() {
  const wa = CFG.WHATSAPP[S.branch.id], lines = cartLines();
  $('#waBtn').hidden = !wa || !lines.length;
  if (wa) $('#waBtn').href = 'https://wa.me/' + wa + '?text=' + encodeURIComponent(waText(lines, cartTotal()));
}
function renderSheet() {
  const lines = cartLines(), total = cartTotal(), type = $('input[name=type]:checked').value;
  $('#cartBranch').textContent = S.branch.name + (S.table ? ` · Table ${S.table}` : '');
  $('#cartLines').innerHTML = lines.length ? lines.map(l =>
    `<li><span class="nm">${esc(l.d.name)}</span>${stepper(l.d, l.qty)}<span class="lt">${money(cents(l.d.price) * l.qty / 100)}</span></li>`).join('')
    : '<li class="muted">Your order is empty.</li>';
  $('#sheetTotal').textContent = money(total);
  $('#placeBtn').textContent = 'Place order · ' + money(total);
  $('#placeBtn').disabled = !lines.length || !canOrder();
  $('#tableField').hidden = type !== 'dine-in';
  if (!canOrder()) $('#formError').textContent = closedReason();
  updateWa();
}
async function refreshMenu() {
  try { await loadMenu(); } catch { return; }  // keep what we have; the server recomputes prices anyway
  pruneCart(); updateBranchStatus(); renderCats(); renderDishes(); renderCartBar();
  if ($('#cart').open) renderSheet();
}
async function openCart() {
  $('#formError').textContent = '';
  if (S.table && !$('#tableNo').value) $('#tableNo').value = S.table;
  if (!$('#custName').value) $('#custName').value = localStorage.getItem('bukhara-name') || '';
  renderSheet();
  $('#cart').showModal();
  await refreshMenu();  // latest prices and availability before checkout
}

$('#checkout').addEventListener('submit', async e => {
  e.preventDefault();
  const lines = cartLines(), type = $('input[name=type]:checked').value;
  const name = $('#custName').value.trim(), table = parseInt($('#tableNo').value, 10), notes = $('#notes').value.trim();
  const problem = !lines.length ? ['Your order is empty.'] : !name ? ['Please enter your name.', '#custName']
    : type === 'dine-in' && !(table >= 1 && table <= 200) ? ['Please enter your table number (1–200).', '#tableNo']
    : !canOrder() ? [closedReason()] : null;
  if (problem) { $('#formError').textContent = problem[0]; if (problem[1]) $(problem[1]).focus(); return; }

  const btn = $('#placeBtn');
  btn.disabled = true; btn.textContent = 'Sending…'; $('#formError').textContent = '';
  const { data, error } = await db.rpc('place_order', {
    p_branch: S.branch.id, p_table: type === 'dine-in' ? table : null, p_name: name, p_type: type, p_notes: notes,
    p_items: lines.map(l => ({ dish_id: l.d.id, qty: l.qty }))
  });
  if (error) {
    $('#formError').textContent = (error.message && !/violates|syntax|function/i.test(error.message) ? error.message : 'We could not send your order.') + ' You can also send it on WhatsApp below.';
    if (/no longer available/i.test(error.message)) await refreshMenu();
    renderSheet(); $('#formError').focus();
    return;
  }
  const o = data[0];
  localStorage.setItem('bukhara-orders', JSON.stringify([{ token: o.token, id: o.order_id, branch: S.branch.id, at: Date.now() }, ...savedOrders()].slice(0, 5)));
  localStorage.setItem('bukhara-name', name);
  S.cart = {}; saveCart(); $('#notes').value = '';
  $('#cart').close();
  location.hash = '#order/' + o.token;
});

// ---------------------------------------------------------------- order tracking
const STEPS = [['received', 'Received'], ['preparing', 'Preparing'], ['ready', 'Ready']];
async function showTrack(token, focus) {
  show('track', focus);
  if (!/^[0-9a-f-]{36}$/i.test(token)) { $('#trackBody').innerHTML = '<p class="error">This order link is not valid.</p>'; return; }
  S.token = token;
  await loadOrder();
  // live: the database pushes status changes to a channel named after this order's secret token
  S.channel = db.channel('order:' + token).on('broadcast', { event: 'status' }, loadOrder).subscribe();
  S.poll = setInterval(loadOrder, CFG.POLL_MS);
}
function stopTracking() {
  if (S.channel) { db.removeChannel(S.channel); S.channel = null; }
  clearInterval(S.poll); S.token = null;
}
async function loadOrder() {
  const token = S.token;
  if (!token) return;
  const { data: o, error } = await db.rpc('get_order', { p_token: token });
  if (token !== S.token) return;
  if (error || !o) { $('#trackBody').innerHTML = `<p class="error">${error ? 'We could not load your order. Retrying…' : 'We could not find this order.'}</p>`; return; }
  S.trackBranch = o.branch_id;
  const idx = STEPS.findIndex(s => s[0] === o.status), done = o.status === 'completed';
  const headline = { received: 'Order received', preparing: 'Being prepared', ready: o.order_type === 'pick-up' ? 'Ready for pick-up!' : 'Your order is ready!',
    completed: 'Completed — enjoy!', cancelled: 'Order cancelled' }[o.status];
  const sub = { received: 'The kitchen has your order.', preparing: 'Our team is cooking it now.', ready: o.order_type === 'pick-up' ? 'Collect it at the counter.' : 'It is on its way to your table.',
    completed: 'Thank you for ordering at Bukhara.', cancelled: 'Please speak to our staff.' }[o.status];
  $('#trackBody').innerHTML = `
    <p class="muted">Order <b>#${esc(o.id)}</b> · ${esc(o.branch_name)} · ${o.order_type === 'dine-in' ? 'Table ' + esc(o.table_no) : 'Pick-up'}</p>
    <h3 class="big-status" id="statusText">${esc(headline)}</h3><p>${esc(sub)}</p>
    ${o.status === 'cancelled' ? '' : `<ol class="steps" aria-label="Order progress">${STEPS.map((s, i) =>
      `<li class="${done || i < idx ? 'done' : i === idx ? 'now' : ''}"${i === idx ? ' aria-current="step"' : ''}>${s[1]}</li>`).join('')}</ol>`}
    <div class="order-box">
      <ul class="lines">${o.items.map(i => `<li><span class="nm">${esc(i.qty)} × ${esc(i.name)}</span><span class="lt">${money(i.line_total)}</span></li>`).join('')}</ul>
      ${o.notes ? `<p class="muted">Notes: ${esc(o.notes)}</p>` : ''}
      <p class="total"><span>Total</span><b>${money(o.total)}</b></p>
      <p class="pay">Pay at the restaurant.</p>
    </div>`;
}

// ---------------------------------------------------------------- events
document.addEventListener('click', e => {
  const t = e.target.closest('[data-add],[data-sub],[data-branch],[data-cat]');
  if (!t || t.disabled) return;
  if (t.dataset.branch) { location.hash = '#branch/' + t.dataset.branch; return; }
  if (t.dataset.cat) { S.cat = t.dataset.cat === 'All' ? 'All' : +t.dataset.cat; renderCats(); renderDishes(); return; }
  const add = 'add' in t.dataset, id = +(add ? t.dataset.add : t.dataset.sub), box = t.closest('#cart') ? '#cartLines' : '#dishList';
  changeQty(id, add ? 1 : -1);
  renderDishes(); renderCartBar();
  if ($('#cart').open) renderSheet();
  // keep keyboard focus on the same dish after re-rendering
  const f = $(`${box} [data-${add ? 'add' : 'sub'}="${id}"]`) || $(`${box} [data-add="${id}"]`) || (box === '#cartLines' ? $('#closeCart') : null);
  if (f) f.focus();
});
$('#search').addEventListener('input', e => { S.q = e.target.value; renderDishes(); });
$('#openCart').addEventListener('click', openCart);
$('#closeCart').addEventListener('click', () => $('#cart').close());
$('#checkout').addEventListener('change', e => { if (e.target.name === 'type') renderSheet(); });
$('#checkout').addEventListener('input', updateWa);  // name, table and notes go into the WhatsApp text
$('#backBtn').addEventListener('click', () => { location.hash = '#home'; });
$('#trackBack').addEventListener('click', () => { location.hash = S.trackBranch ? '#branch/' + S.trackBranch : '#home'; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#menu').hidden) refreshMenu(); });
setInterval(() => {  // keep "Open now" badges current
  $$('[data-branch]').forEach(btn => { const b = S.branches.find(x => x.id === btn.dataset.branch); if (b) btn.querySelector('.st').outerHTML = statusBadge(b); });
  if (S.branch && !$('#menu').hidden) updateBranchStatus();
}, 60000);

(async () => {
  try { await loadMenu(); } catch {
    $('#branchList').innerHTML = '<p class="error">We could not load the menu. Check your connection.</p><button class="btn btn-ghost" type="button" onclick="location.reload()">Try again</button>';
    return;
  }
  const qb = qs.get('branch');
  if (qb && !location.hash && S.branches.some(b => b.id === qb)) history.replaceState(null, '', location.pathname + location.search + '#branch/' + qb);
  route();
})();

// Owner panel: live orders, menu manager, statistics, QR cards, branch settings.
/* global db, CFG, $, $$, esc, money, ttParts, fmtTime, DAYS, toast, qrcode */
const A = { branches: [], cats: [], dishes: [], orders: [], known: null, sound: false, audio: null, channel: null, poll: null, newIds: new Set() };
const ACTIVE = ['received', 'preparing', 'ready'];
const NEXT = { received: ['preparing', 'Start preparing'], preparing: ['ready', 'Mark ready'], ready: ['completed', 'Complete'] };

// ---------------------------------------------------------------- sign in
async function boot() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return showLogin();
  const { data: isAdmin, error } = await db.rpc('is_admin');
  if (error || !isAdmin) {
    await db.auth.signOut();
    return showLogin(error ? 'Could not check your account. Try again.' : 'This account is not on the owner list.');
  }
  $('#login').hidden = true; $('#adminApp').hidden = false; $('#signOut').hidden = false;
  $('#who').textContent = session.user.email;
  await loadBase();
  initOrders();
}
function showLogin(msg = '') {
  $('#adminApp').hidden = true; $('#signOut').hidden = true; $('#login').hidden = false; $('#who').textContent = '';
  $('#loginError').textContent = msg;
}
$('#login').addEventListener('submit', async e => {
  e.preventDefault();
  $('#loginError').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
  if (error) { $('#loginError').textContent = 'Wrong email or password.'; return; }
  $('#password').value = '';
  boot();
});
$('#signOut').addEventListener('click', async () => { stopOrders(); await db.auth.signOut(); location.reload(); });

async function loadBase() {
  const [b, c, d] = await Promise.all([
    db.from('branches').select('*').order('sort'),
    db.from('categories').select('*').order('sort'),
    db.from('dishes').select('*').order('sort')
  ]);
  if (b.error || c.error || d.error) { toast('Could not load the menu. Check your connection.'); return; }
  A.branches = b.data; A.cats = c.data; A.dishes = d.data;
  const opts = A.branches.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  $('#fBranch').innerHTML = '<option value="">All branches</option>' + opts;
  $('#qrBranch').innerHTML = opts;
}
const branchName = id => (A.branches.find(b => b.id === id) || {}).name || id;

// ---------------------------------------------------------------- tabs
$$('[role=tab]').forEach(tab => tab.addEventListener('click', () => selectTab(tab)));
$('.tabs').addEventListener('keydown', e => {  // arrow keys move between tabs
  const tabs = $$('[role=tab]'), i = tabs.indexOf(document.activeElement);
  if (i < 0 || !['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
  const t = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  t.focus(); selectTab(t);
});
function selectTab(tab) {
  $$('[role=tab]').forEach(t => { const on = t === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $('#' + t.getAttribute('aria-controls')).hidden = !on; });
  ({ 't-menu': renderMenuEditor, 't-stats': loadStats, 't-qr': initQr, 't-settings': renderSettings })[tab.id]?.();
}

// ---------------------------------------------------------------- live orders
function initOrders() {
  loadOrders();
  A.channel = db.channel('orders-board')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => loadOrders())
    .subscribe(status => { $('#live').textContent = status === 'SUBSCRIBED' ? '● Live' : 'Reconnecting…'; });
  A.poll = setInterval(loadOrders, CFG.POLL_MS);  // backup in case the live connection drops
}
function stopOrders() { if (A.channel) db.removeChannel(A.channel); clearInterval(A.poll); }

async function loadOrders() {
  const since = new Date(Date.now() - 48 * 3600e3).toISOString();
  const { data, error } = await db.from('orders')
    .select('id,branch_id,table_no,customer_name,order_type,notes,status,total,created_at,order_items(name,qty,line_total)')
    .gte('created_at', since).order('created_at', { ascending: false }).limit(300);
  if (error) { $('#live').textContent = 'Connection problem — retrying'; return; }
  const fresh = A.known ? data.filter(o => !A.known.has(o.id)) : [];
  A.known = new Set(data.map(o => o.id));
  A.orders = data;
  if (fresh.length) alertNew(fresh);
  renderOrders();
}
function renderOrders() {
  const fb = $('#fBranch').value, fs = $('#fStatus').value;
  const list = A.orders.filter(o => (!fb || o.branch_id === fb) && (fs === '' || (fs === 'active' ? ACTIVE.includes(o.status) : o.status === fs)));
  $('#orderList').innerHTML = list.length ? list.map(o => {
    const t = new Date(o.created_at), n = NEXT[o.status];
    return `<article class="order${A.newIds.has(o.id) ? ' is-new' : ''}" aria-label="Order ${o.id}">
      <header><h3>#${o.id}</h3><span class="sbadge s-${o.status}">${o.status}</span></header>
      <div class="where">${esc(branchName(o.branch_id))} · ${o.order_type === 'dine-in' ? 'Table ' + esc(o.table_no) : 'Pick-up'}</div>
      <div class="muted">${esc(o.customer_name)} · ${fmtTime(ttParts(t).min)} · ${t.toLocaleDateString('en-TT', { timeZone: 'America/Port_of_Spain', day: 'numeric', month: 'short' })}</div>
      <ul>${o.order_items.map(i => `<li>${esc(i.qty)} × ${esc(i.name)} <span class="muted">${money(i.line_total)}</span></li>`).join('')}</ul>
      ${o.notes ? `<p class="notes"><b>Notes:</b> ${esc(o.notes)}</p>` : ''}
      <div class="foot"><span class="tot">${money(o.total)}</span>
        <span>${n ? `<button class="btn btn-red" type="button" data-status="${n[0]}" data-id="${o.id}">${n[1]}</button>` : ''}
        ${ACTIVE.includes(o.status) ? `<button class="btn btn-ghost" type="button" data-status="cancelled" data-id="${o.id}" aria-label="Cancel order ${o.id}">Cancel</button>` : ''}</span></div>
    </article>`;
  }).join('') : '<p class="muted">No orders here yet.</p>';
}
$('#orderList').addEventListener('click', async e => {
  const b = e.target.closest('[data-status]');
  if (!b) return;
  const id = +b.dataset.id, status = b.dataset.status;
  if (status === 'cancelled' && !confirm(`Cancel order #${id}?`)) return;
  b.disabled = true;
  const { error } = await db.from('orders').update({ status }).eq('id', id);
  if (error) { toast('Could not update the order. Try again.'); b.disabled = false; return; }
  A.newIds.delete(id); updateNewCount();
  await loadOrders();
  $(`#orderList [data-id="${id}"]`)?.focus();
});
$('#fBranch').addEventListener('change', renderOrders);
$('#fStatus').addEventListener('change', renderOrders);

function alertNew(orders) {
  orders.forEach(o => A.newIds.add(o.id));
  updateNewCount();
  toast(orders.length === 1 ? `New order #${orders[0].id} · ${branchName(orders[0].branch_id)}` : `${orders.length} new orders`);
  if (A.sound) beep();
}
function updateNewCount() {
  const n = A.newIds.size;
  $('#newCount').hidden = !n; $('#newCount').textContent = n + ' new';
  document.title = (n ? `(${n}) ` : '') + 'Bukhara — Owner panel';
}
document.addEventListener('pointerdown', () => { if (A.newIds.size && document.hasFocus()) setTimeout(() => { A.newIds.clear(); updateNewCount(); }, 8000); });
$('#soundBtn').addEventListener('click', () => {  // browsers only allow sound after a tap
  A.sound = !A.sound;
  if (A.sound && !A.audio) A.audio = new (window.AudioContext || window.webkitAudioContext)();
  $('#soundBtn').setAttribute('aria-pressed', A.sound);
  $('#soundBtn').textContent = A.sound ? '🔔 Sound alerts on' : '🔔 Turn on sound alerts';
  if (A.sound) beep();
});
function beep() {
  const ctx = A.audio; if (!ctx) return;
  [0, .25].forEach(t => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(.25, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + t + .2);
    o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .22);
  });
}

// ---------------------------------------------------------------- menu manager
function renderMenuEditor() {
  $('#menuEditor').innerHTML = A.cats.map((c, i) => `
    <section class="cat-block" aria-labelledby="cat-${c.id}">
      <header><h3 id="cat-${c.id}">${esc(c.name)}</h3>
        <button class="icon-btn" type="button" data-move="${c.id}" data-dir="-1" aria-label="Move ${esc(c.name)} up"${i === 0 ? ' disabled' : ''}>↑</button>
        <button class="icon-btn" type="button" data-move="${c.id}" data-dir="1" aria-label="Move ${esc(c.name)} down"${i === A.cats.length - 1 ? ' disabled' : ''}>↓</button></header>
      ${c.branch_only ? `<p class="muted">Only shown at ${esc(branchName(c.branch_only))}.</p>` : ''}
      ${A.dishes.filter(d => d.category_id === c.id).map(dishRow).join('')}
      <form class="dish-row" data-new="${c.id}">
        <div class="thumb" aria-hidden="true">New</div>
        <div class="grid">
          <input class="input" name="name" placeholder="New dish name" aria-label="New dish name in ${esc(c.name)}" maxlength="60" required>
          <input class="input" name="price" type="number" step="0.01" min="0" placeholder="TT$" aria-label="Price of the new dish">
          <input class="input full" name="description" placeholder="Description (optional)" aria-label="Description of the new dish" maxlength="300">
          <div class="acts full"><button class="btn btn-ghost" type="submit">Add dish</button></div>
        </div>
      </form>
    </section>`).join('');
}
function dishRow(d) {
  return `<form class="dish-row${d.available ? '' : ' off'}" data-dish="${d.id}">
    ${d.photo_url ? `<img class="thumb" src="${esc(d.photo_url)}" alt="${esc(d.name)}" loading="lazy" width="72" height="72">` : '<div class="thumb" aria-hidden="true">No photo</div>'}
    <div class="grid">
      <input class="input" name="name" value="${esc(d.name)}" aria-label="Name" maxlength="60" required>
      <input class="input" name="price" type="number" step="0.01" min="0" value="${d.price ?? ''}" placeholder="to confirm" aria-label="Price of ${esc(d.name)} in TT$">
      <textarea class="input full" name="description" aria-label="Description of ${esc(d.name)}" maxlength="300" rows="2">${esc(d.description)}</textarea>
      <div class="acts full">
        <label class="check"><input type="checkbox" name="available"${d.available ? ' checked' : ''}> Available</label>
        <span class="btn btn-ghost file">Photo<input type="file" accept="image/jpeg,image/png,image/webp" data-photo="${d.id}" aria-label="Upload a photo of ${esc(d.name)}"></span>
        ${d.photo_url ? `<button class="btn btn-ghost" type="button" data-nophoto="${d.id}">Remove photo</button>` : ''}
        <button class="btn btn-red" type="submit">Save</button>
      </div>
    </div></form>`;
}
function readDishForm(f) {
  const price = f.price.value.trim();
  return { name: f.name.value.trim(), description: f.description.value.trim(), price: price === '' ? null : Number(price) };
}
async function saveDish(id, patch) {
  const { data, error } = await db.from('dishes').update(patch).eq('id', id).select().single();
  if (error) { toast('Not saved: ' + (error.message.includes('check') ? 'check the name and price.' : error.message)); return false; }
  Object.assign(A.dishes.find(d => d.id === id), data);
  return true;
}
$('#menuEditor').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, v = readDishForm(f);
  if (v.price !== null && !(v.price > 0)) { toast('Price must be more than 0, or empty for “to confirm”.'); return; }
  if (f.dataset.new) {
    const sort = Math.max(0, ...A.dishes.filter(d => d.category_id === +f.dataset.new).map(d => d.sort)) + 10;
    const { data, error } = await db.from('dishes').insert({ ...v, category_id: +f.dataset.new, sort }).select().single();
    if (error) { toast('Not added: check the name and price.'); return; }
    A.dishes.push(data); renderMenuEditor(); toast(`${data.name} added.`);
    return;
  }
  const id = +f.dataset.dish;
  if (await saveDish(id, { ...v, available: f.available.checked })) { renderMenuEditor(); toast('Saved.'); $(`[data-dish="${id}"] button[type=submit]`).focus(); }
});
$('#menuEditor').addEventListener('change', async e => {
  if (e.target.name === 'available') {  // sold out / available saves immediately
    const id = +e.target.closest('[data-dish]').dataset.dish;
    if (await saveDish(id, { available: e.target.checked })) { e.target.closest('.dish-row').classList.toggle('off', !e.target.checked); toast(e.target.checked ? 'Back on the menu.' : 'Hidden from the menu (sold out).'); }
    return;
  }
  if (!e.target.dataset.photo) return;
  const file = e.target.files[0], id = +e.target.dataset.photo;
  if (!file) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) { toast('Use a JPG, PNG or WebP photo under 2 MB.'); return; }
  toast('Uploading…');
  const path = `dish-${id}-${Date.now()}.${file.type.split('/')[1].replace('jpeg', 'jpg')}`;
  const { error } = await db.storage.from('dish-photos').upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
  if (error) { toast('Upload failed: ' + error.message); return; }
  const url = db.storage.from('dish-photos').getPublicUrl(path).data.publicUrl;
  if (await saveDish(id, { photo_url: url })) { renderMenuEditor(); toast('Photo saved.'); }
});
$('#menuEditor').addEventListener('click', async e => {
  const np = e.target.closest('[data-nophoto]');
  if (np && await saveDish(+np.dataset.nophoto, { photo_url: null })) { renderMenuEditor(); toast('Photo removed.'); return; }
  const mv = e.target.closest('[data-move]');
  if (!mv) return;
  const i = A.cats.findIndex(c => c.id === +mv.dataset.move), j = i + +mv.dataset.dir, a = A.cats[i], b = A.cats[j];
  if (!b) return;
  const [r1, r2] = await Promise.all([db.from('categories').update({ sort: b.sort }).eq('id', a.id), db.from('categories').update({ sort: a.sort }).eq('id', b.id)]);
  if (r1.error || r2.error) { toast('Could not reorder. Try again.'); return; }
  [a.sort, b.sort] = [b.sort, a.sort];
  if (a.sort === b.sort) { a.sort += +mv.dataset.dir; }  // equal sorts: nudge so the order actually changes
  A.cats.sort((x, y) => x.sort - y.sort);
  renderMenuEditor();
  $(`[data-move="${a.id}"][data-dir="${mv.dataset.dir}"]`)?.focus();
});

// ---------------------------------------------------------------- statistics
async function loadStats() {
  $('#statsBody').innerHTML = '<p class="muted">Loading…</p>';
  const since = new Date(Date.now() - 7 * 24 * 3600e3).toISOString();
  const { data, error } = await db.from('orders').select('id,branch_id,total,status,created_at,order_items(name,qty)')
    .gte('created_at', since).neq('status', 'cancelled').limit(5000);
  if (error) { $('#statsBody').innerHTML = '<p class="error">Could not load statistics.</p>'; return; }
  const today = ttParts().ymd, sum = list => list.reduce((s, o) => s + Number(o.total), 0);
  const todays = data.filter(o => ttParts(new Date(o.created_at)).ymd === today);
  const byBranch = A.branches.map(b => [b.name, sum(data.filter(o => o.branch_id === b.id))]);
  const dishQty = {};
  data.forEach(o => o.order_items.forEach(i => { dishQty[i.name] = (dishQty[i.name] || 0) + i.qty; }));
  const top = Object.entries(dishQty).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const hours = Array(24).fill(0);
  data.forEach(o => hours[ttParts(new Date(o.created_at)).hour]++);
  const busy = hours.map((n, h) => [fmtTime(h * 60).replace(':00', ''), n]).filter((x, h) => hours.slice(h).some(Boolean) && hours.slice(0, h + 1).some(Boolean));
  const chart = (rows, fmt) => {
    const max = Math.max(1, ...rows.map(r => r[1]));
    return rows.length ? `<div class="chart">${rows.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><span class="track" aria-hidden="true"><span class="fill" style="display:block;width:${(v / max * 100).toFixed(1)}%"></span></span><b>${fmt(v)}</b></div>`).join('')}</div>`
      : '<p class="muted">No orders yet.</p>';
  };
  $('#statsBody').innerHTML = `
    <div class="stats">
      <div class="stat">Orders today<b>${todays.length}</b></div><div class="stat">Revenue today<b>${money(sum(todays))}</b></div>
      <div class="stat">Orders · last 7 days<b>${data.length}</b></div><div class="stat">Revenue · last 7 days<b>${money(sum(data))}</b></div>
    </div>
    <h3>Revenue per branch · last 7 days</h3>${chart(byBranch, money)}
    <h3>Best-selling dishes · last 7 days</h3>${chart(top, n => n + ' sold')}
    <h3>Busiest hours · last 7 days</h3>${chart(busy, n => n + (n === 1 ? ' order' : ' orders'))}`;
}

// ---------------------------------------------------------------- QR cards
function initQr() { if (!$('#qrBase').value) $('#qrBase').value = new URL('./', location.href).href; }
$('#qrMake').addEventListener('click', () => {
  const b = A.branches.find(x => x.id === $('#qrBranch').value), from = +$('#qrFrom').value, to = +$('#qrTo').value;
  let base;
  try { base = new URL($('#qrBase').value); } catch { base = null; }
  const err = !base ? 'Enter the menu address, e.g. https://gamecreations123.github.io/bukhara/menu/'
    : !(from >= 1 && to <= 200 && from <= to) ? 'Tables must be between 1 and 200, “from” not above “to”.'
    : to - from > 99 ? 'At most 100 cards at a time.' : '';
  $('#qrError').textContent = err;
  if (err) return;
  const tables = [...($('#qrPickup').checked ? [null] : []), ...Array.from({ length: to - from + 1 }, (_, i) => from + i)];
  $('#qrSheet').innerHTML = tables.map(t => {
    const url = new URL(base); url.search = ''; url.hash = '';
    url.searchParams.set('branch', b.id); if (t) url.searchParams.set('table', t);
    const qr = qrcode(0, 'M'); qr.addData(url.href); qr.make();
    return `<div class="qr-card">
      <img class="logo" src="../logo.jpg" alt="Bukhara logo" width="84" height="84">
      <div class="cta">Scan to order</div>
      <div class="qr">${qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: 'QR code: ' + url.href })}</div>
      <div class="tbl">${t ? 'Table ' + t : 'Pick-up'}</div>
      <div class="br">${esc(b.name)}</div>
      <div class="tag">SCAN. CHOOSE. ORDER. · PAY AT THE COUNTER</div>
    </div>`;
  }).join('');
  $('#qrPrint').disabled = false;
});
$('#qrPrint').addEventListener('click', () => window.print());

// ---------------------------------------------------------------- settings
const toHHMM = m => String(Math.floor(m % 1440 / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const toMin = v => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
function renderSettings() {
  $('#settingsBody').innerHTML = A.branches.map(b => `
    <form class="branch-form" data-branch-form="${esc(b.id)}">
      <h3>${esc(b.name)}</h3>
      <label class="field">Address<input class="input" name="address" value="${esc(b.address)}" maxlength="120" required></label>
      <label class="field">Phone<input class="input" name="phone" value="${esc(b.phone)}" maxlength="20" required></label>
      <label class="check"><input type="checkbox" name="accepting"${b.accepting_orders ? ' checked' : ''}> Taking online orders</label>
      <table class="hours"><caption class="sr">Opening hours of ${esc(b.name)}</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Opens</th><th scope="col">Closes</th><th scope="col">Closed</th></tr></thead>
        <tbody>${DAYS.map((day, i) => { const h = b.hours[i]; return `<tr><th scope="row">${day.slice(0, 3)}</th>
          <td><input class="input" type="time" name="open${i}" value="${h ? toHHMM(h[0]) : '11:00'}" aria-label="${day} opens"></td>
          <td><input class="input" type="time" name="close${i}" value="${h ? toHHMM(h[1]) : '22:00'}" aria-label="${day} closes"></td>
          <td><label class="check"><input type="checkbox" name="closed${i}"${h ? '' : ' checked'} aria-label="Closed on ${day}"></label></td></tr>`; }).join('')}</tbody>
      </table>
      <button class="btn btn-red" type="submit">Save ${esc(b.name)}</button>
    </form>`).join('');
}
$('#settingsBody').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, id = f.dataset.branchForm;
  const hours = DAYS.map((_, i) => {
    if (f['closed' + i].checked) return null;
    const o = toMin(f['open' + i].value), c = toMin(f['close' + i].value);
    return [o, c <= o ? c + 1440 : c];  // closing earlier than opening = after midnight
  });
  const { data, error } = await db.from('branches').update({ address: f.address.value.trim(), phone: f.phone.value.trim(), accepting_orders: f.accepting.checked, hours })
    .eq('id', id).select().single();
  if (error) { toast('Not saved: check the phone number and hours.'); return; }
  Object.assign(A.branches.find(b => b.id === id), data);
  toast(`${data.name} saved.`);
});

$('#pwForm').addEventListener('submit', async e => {
  e.preventDefault();
  const a = $('#newPw').value, b = $('#newPw2').value;
  $('#pwError').textContent = a.length < 10 ? 'Use at least 10 characters.' : a !== b ? 'The two passwords are different.' : '';
  if ($('#pwError').textContent) return;
  const { error } = await db.auth.updateUser({ password: a });
  if (error) { $('#pwError').textContent = 'Not changed: ' + error.message; return; }
  e.target.reset(); toast('Password changed. Use the new one next time you sign in.');
});

db.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') showLogin(); });
boot();

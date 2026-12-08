import { configured, rpc, S, t, html, raw, mount, icon, applyTheme, safeUrl, fmtDate, fmtTime, dayOf, todayStr, addDays, addMonths, monthStart, monthLabel, dayLabel, dowOf, weekdayName, money } from './common.js';

const app = document.getElementById('app');
const st = { step: 1, services: [], service: null, month: null, cal: {}, day: null, slots: [], slot: null, busy: false, error: '' };
const STEPS = ['s_service', 's_date', 's_time', 's_you'];

const ERR = { slot_taken: 'e_slot', slot_unavailable: 'e_slot', invalid_name: 'e_name', invalid_phone: 'e_phone', consent_required: 'e_consent', too_many_requests: 'e_many' };

function shell(inner) {
  const s = S.settings, hero = safeUrl(s.hero_url), logo = safeUrl(s.logo_url);
  const insta = (s.instagram || '').replace(/^@/, '').replace(/[^\w.]/g, '');
  mount(app, html`
    <header class="hero ${hero ? 'photo' : ''}" style="${hero ? `background-image:url('${encodeURI(hero).replace(/'/g, '%27')}')` : ''}">
      ${logo ? html`<img class="logo" src="${logo}" alt="">` : ''}
      <h1>${s.name}</h1>${s.tagline ? html`<p>${s.tagline}</p>` : ''}
    </header>
    <main class="wrap"><div class="sheet">${inner}</div>
      <footer class="contact">
        ${s.phone ? html`<a href="tel:${s.phone.replace(/[^\d+]/g, '')}">${icon('phone', 18)} ${s.phone}</a>` : ''}
        ${s.address ? html`<span>${icon('pin', 18)} ${s.address}</span>` : ''}
        ${insta ? html`<a href="https://instagram.com/${insta}" rel="noopener">${icon('insta', 18)} @${insta}</a>` : ''}
      </footer></main>`);
}

const stepper = () => html`<ol class="steps" aria-label="Progress">${STEPS.map((k, i) => html`<li class="${i < st.step ? 'on' : ''}" ${i === st.step - 1 ? raw('aria-current="step"') : ''}>${t(k)}</li>`)}</ol>`;
const errBox = () => (st.error ? html`<div class="err" role="alert">${st.error}</div>` : '');
const summaryBox = () => html`<div class="summary">
  <div>${icon('scissors', 18)} <strong>${st.service.name}</strong> · ${st.service.duration_min} ${t('min')} · ${money(st.service.price)}</div>
  ${st.day ? html`<div>${icon('cal', 18)} ${st.slot ? fmtDate(st.slot) : dayLabel(st.day)}</div>` : ''}
  ${st.slot ? html`<div>${icon('clock', 18)} ${fmtTime(st.slot)}</div>` : ''}</div>`;

function render() {
  const v = { 1: viewServices, 2: viewDate, 3: viewTime, 4: viewForm, 5: viewDone }[st.step]();
  shell(html`${st.step < 5 ? stepper() : ''}<div class="view">${v}</div>`);
}

// ---- step 1 ----
function viewServices() {
  if (!st.services.length) return html`<p class="muted center">${t('no_services')}</p>`;
  return html`<h2>${t('choose_service')}</h2><p class="muted small" style="margin:6px 0 16px">${t('book_sub')}</p>
    <div class="cards">${st.services.map((s) => html`
      <button class="card ${st.service?.id === s.id ? 'sel' : ''}" data-act="service" data-id="${s.id}">
        ${safeUrl(s.image_url) ? html`<img src="${safeUrl(s.image_url)}" alt="" loading="lazy">` : html`<span class="ph">${icon('scissors', 26)}</span>`}
        <span class="grow"><h3>${s.name}</h3>${s.description ? html`<span class="muted small">${s.description}</span>` : ''}
          <span class="meta"><span>${icon('clock', 16)} ${s.duration_min} ${t('min')}</span></span></span>
        <span class="price">${money(s.price)}</span></button>`)}</div>`;
}

// ---- step 2 ----
async function loadMonth() {
  const from = st.month, to = addDays(addMonths(from, 1), -1);
  const rows = await rpc('public_calendar', { p_service: st.service.id, p_from: from, p_to: to });
  st.cal = Object.fromEntries(rows.map((r) => [r.day, r.state]));
}
function viewDate() {
  const first = st.month, offset = (dowOf(first) + 6) % 7, days = Math.round((new Date(addMonths(first, 1)) - new Date(first)) / 864e5);
  const minMonth = monthStart(todayStr()), maxMonth = monthStart(addDays(todayStr(), S.settings.horizon_days));
  const cells = [...Array(offset).fill(null), ...Array.from({ length: days }, (_, i) => addDays(first, i))];
  const lab = { available: 'lg_available', full: 'lg_full', closed: 'lg_closed', unavailable: 'lg_unavail' };
  return html`${summaryBox()}<h2 style="margin-top:18px">${t('choose_date')}</h2>
    <div class="cal-head"><button class="iconbtn" data-act="month" data-d="-1" aria-label="Previous month" ${first <= minMonth ? 'disabled' : ''}>${icon('back')}</button>
      <h3>${monthLabel(first)}</h3>
      <button class="iconbtn" data-act="month" data-d="1" aria-label="Next month" ${first >= maxMonth ? 'disabled' : ''}>${icon('next')}</button></div>
    <div class="grid7">${[1, 2, 3, 4, 5, 6, 0].map((i) => html`<div class="dow">${weekdayName(i)}</div>`)}
      ${cells.map((d) => { if (!d) return html`<div class="day blank"></div>`; const s = st.cal[d] || 'unavailable';
        return s === 'available'
          ? html`<button class="day available ${st.day === d ? 'sel' : ''}" data-act="day" data-d="${d}" aria-label="${d}">${+d.slice(8)}</button>`
          : html`<div class="day ${s}" title="${t(lab[s])}" aria-label="${d}, ${t(lab[s])}">${+d.slice(8)}</div>`; })}</div>
    <div class="legend"><span><i style="background:color-mix(in srgb,var(--accent) 35%,#fff)"></i>${t('lg_available')}</span><span><i style="background:var(--bad-bg)"></i>${t('lg_full')}</span>
      <span><i style="background:#eee3da"></i>${t('lg_closed')}</span><span><i style="background:#f4f0ec;opacity:.6"></i>${t('lg_unavail')}</span></div>
    <div class="actions"><button class="btn ghost" data-act="back">${t('back')}</button></div>`;
}

// ---- step 3 ----
function viewTime() {
  return html`${summaryBox()}<h2 style="margin-top:18px">${t('choose_time')}</h2>${errBox()}
    ${st.slots.length ? html`<div class="slots" style="margin-top:14px">${st.slots.map((s) => html`<button class="slot ${st.slot === s ? 'sel' : ''}" data-act="slot" data-s="${s}">${fmtTime(s)}</button>`)}</div>`
      : html`<p class="muted" style="margin-top:14px">${t('no_slots')}</p>`}
    <div class="actions"><button class="btn ghost" data-act="back">${t('back')}</button></div>`;
}

// ---- step 4 ----
function viewForm() {
  return html`${summaryBox()}<h2 style="margin-top:18px">${t('your_details')}</h2>${errBox()}
    <form id="f" novalidate>
      <label for="n">${t('full_name')}</label><input id="n" name="name" autocomplete="name" maxlength="100" required>
      <label for="p">${t('phone')}</label><input id="p" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+34 600 123 456" maxlength="25" required>
      <div class="hint">${t('phone_hint')}</div>
      <label for="o">${t('notes')}</label><textarea id="o" name="notes" maxlength="500"></textarea>
      <label class="check"><input type="checkbox" name="consent" required><span>${t('consent')}</span></label>
      <p class="muted small">${t('pending_note')}</p>
      <div class="actions"><button type="button" class="btn ghost" data-act="back">${t('back')}</button>
        <button class="btn" style="flex:2" ${st.busy ? 'disabled' : ''}>${st.busy ? t('sending') : t('send')}</button></div>
    </form>`;
}

// ---- step 5 ----
function viewDone() {
  const link = `${location.origin}${location.pathname}?s=${st.token}`;
  return html`<div class="done"><div class="badge">${icon('clock', 34)}</div><h2>${t('done_title')}</h2>
    <p style="margin:12px 0">${t('done_msg')}</p>${summaryBox()}
    <p class="muted small" style="margin-top:16px">${t('track_save')}</p><div class="linkbox">${link}</div>
    <a class="btn ghost block" href="${link}">${t('track')}</a>
    <button class="btn block" style="margin-top:10px" data-act="again">${t('new_booking')}</button></div>`;
}

// ---- actions ----
const mapErr = (e) => t(ERR[e.code] || 'e_generic');
async function goDate() { st.step = 2; st.error = ''; st.month = monthStart(todayStr()); st.day = null; st.slot = null; render(); await loadMonth(); render(); }
async function loadSlots(day) {
  st.slots = await rpc('public_slots', { p_service: st.service.id, p_day: day });
}
async function submit(f) {
  const d = new FormData(f); st.error = '';
  const phone = String(d.get('phone')).replace(/[\s().-]/g, '');
  if (String(d.get('name')).trim().length < 2) st.error = t('e_name');
  else if (!/^\+[1-9]\d{7,14}$/.test(phone)) st.error = t('e_phone');
  else if (!d.get('consent')) st.error = t('e_consent');
  if (st.error) { st.draft = Object.fromEntries(d); render(); restoreDraft(); return; }
  st.busy = true; st.draft = Object.fromEntries(d); render(); restoreDraft();
  try {
    const r = await rpc('public_create_request', { p_service: st.service.id, p_starts: st.slot, p_name: String(d.get('name')).trim(), p_phone: phone, p_notes: String(d.get('notes')).trim() || null, p_consent: true });
    st.token = r.token; st.step = 5; st.busy = false; render(); scrollTo(0, 0);
  } catch (e) {
    st.busy = false;
    if (e.code === 'slot_taken' || e.code === 'slot_unavailable') { st.error = mapErr(e); st.step = 3; st.slot = null; await loadSlots(st.day); render(); }
    else { st.error = mapErr(e); render(); restoreDraft(); }
  }
}
function restoreDraft() { const f = document.getElementById('f'); if (f && st.draft) for (const [k, v] of Object.entries(st.draft)) { const el = f.elements[k]; if (el) el.type === 'checkbox' ? (el.checked = true) : (el.value = v); } }

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  try {
    if (a === 'service') { st.service = st.services.find((s) => s.id === b.dataset.id); await goDate(); }
    else if (a === 'month') { st.month = addMonths(st.month, +b.dataset.d); render(); await loadMonth(); render(); }
    else if (a === 'day') { st.day = b.dataset.d; st.slot = null; st.step = 3; st.error = ''; st.slots = []; render(); await loadSlots(st.day); render(); }
    else if (a === 'slot') { st.slot = b.dataset.s; st.step = 4; st.error = ''; render(); scrollTo(0, 0); }
    else if (a === 'back') { st.error = ''; if (st.step === 2) { st.step = 1; render(); } else if (st.step === 3) { st.step = 2; st.slot = null; render(); } else if (st.step === 4) { st.step = 3; render(); } }
    else if (a === 'again') { Object.assign(st, { step: 1, service: null, day: null, slot: null, draft: null }); render(); }
  } catch { st.error = t('e_generic'); render(); }
});
document.addEventListener('submit', (ev) => { if (ev.target.id === 'f') { ev.preventDefault(); submit(ev.target); } });

// ---- status page (?s=<private token>) ----
async function statusPage(token) {
  let r; try { r = await rpc('public_booking_status', { p_token: token }); } catch { r = null; }
  if (!r) return shell(html`<p class="center">${t('e_notfound')}</p>`);
  shell(html`<div class="done"><h2>${t('summary')}</h2><p style="margin:12px 0"><span class="pill ${r.status}">${t('st_' + r.status)}</span></p>
    <p class="muted">${t('st_' + r.status + '_d')}</p>
    <div class="summary" style="text-align:left;margin-top:16px"><div>${icon('scissors', 18)} <strong>${r.service}</strong></div>
      <div>${icon('cal', 18)} ${fmtDate(r.starts_at)}</div><div>${icon('clock', 18)} ${fmtTime(r.starts_at)}</div></div></div>`);
}

(async function init() {
  if (!configured) { mount(app, html`<div class="wrap"><p class="err" style="margin-top:40px">${t('e_config')}</p></div>`); return; }
  try {
    applyTheme(await rpc('public_settings'), '');
    const tok = new URLSearchParams(location.search).get('s');
    if (tok) return statusPage(tok);
    st.services = (await rpc('public_services')) || [];
    render();
  } catch { mount(app, html`<div class="wrap"><p class="err" style="margin-top:40px">${t('e_generic')}</p></div>`); }
})();

import { configured, sb, rpc, S, t, html, raw, mount, icon, applyTheme, toast, fmtDate, fmtTime, fmtDateTime, fmtDateShort, dayOf, todayStr, addDays, addMonths, monthStart, monthLabel, dowOf, dayLabel, dayShort, weekdayName, money, safeUrl } from '../common.js';

const app = document.getElementById('app');
const A = { tab: 'home', calView: 'week', calDay: null, filter: { status: 'all', when: 'upcoming' }, services: [], pending: 0 };
const $ = (s, r = document) => r.querySelector(s);
const STATUS_LIVE = ['pending', 'confirmed'];

// ---------- errors / actions ----------
function errText(e) {
  const m = e.code || e.message || '';
  if (m.includes('slot_unavailable') || m.includes('slot_taken')) return t('e_slot_admin');
  if (m.includes('invalid_status')) return t('e_invalid_status');
  if (m.includes('forbidden') || m.includes('permission denied')) return t('e_forbidden');
  if (m.includes('time zone')) return t('e_tz');
  return m || 'Error';
}
const SEND_NOW = new Set(['ok_accepted', 'ok_rejected', 'ok_cancelled', 'ok_moved', 'ok_added']);
async function act(fn, okKey, after = refresh) {
  try { await fn(); if (okKey) toast(t(okKey));
    if (SEND_NOW.has(okKey)) sb.functions.invoke('send-notifications');   // deliver immediately; cron retries otherwise closeModal(); await after(); }
  catch (e) { toast(errText(e), 'err'); if (String(e.message).includes('invalid_status')) { closeModal(); await after(); } }
}

// ---------- modal ----------
function openModal(tpl, wire) {
  closeModal();
  const back = document.createElement('div'); back.className = 'modal-back'; back.id = 'modal';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${tpl.__raw}</div>`;
  back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
  document.body.append(back); wire?.(back.firstElementChild); return back.firstElementChild;
}
const closeModal = () => $('#modal')?.remove();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// ---------- login ----------
function loginView(err = '') {
  mount(app, html`<form class="login" id="login"><h1>${S.settings.name || t('a_title')}</h1><p class="muted center small">${t('a_title')}</p>
    ${err ? html`<div class="err" role="alert">${err}</div>` : ''}
    <label for="e">${t('email')}</label><input id="e" name="email" type="email" autocomplete="username" required>
    <label for="p">${t('password')}</label><input id="p" name="password" type="password" autocomplete="current-password" required>
    <button class="btn block" style="margin-top:20px">${t('sign_in')}</button></form>`);
  $('#login').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = new FormData(ev.target);
    const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
    if (error) return loginView(t('e_login'));
    start();
  });
}

async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return loginView();
  let ok = false; try { ok = await rpc('is_admin'); } catch { /* not admin */ }
  if (!ok) { await sb.auth.signOut(); return loginView(t('e_notadmin')); }
  const { data: s } = await sb.from('salon_settings').select('*').eq('id', 1).single();
  applyTheme(s, ' · ' + t('a_title'));
  A.calDay = todayStr();
  shell(); await showTab(A.tab);
  clearInterval(A.timer); A.timer = setInterval(() => { if (!document.hidden && !$('#modal') && ['home', 'list'].includes(A.tab)) refresh(); }, 30000);
}

function shell() {
  const nav = [['home', 'n_home', 'home'], ['list', 'n_list', 'list'], ['cal', 'n_cal', 'cal'], ['serv', 'n_serv', 'scissors'], ['set', 'n_set', 'gear']];
  mount(app, html`<header class="top"><h1>${S.settings.name}</h1><button data-go="out">${t('sign_out')}</button></header>
    <main class="page" id="main"></main>
    <nav class="nav">${nav.map(([k, l, i]) => html`<button data-go="${k}" class="${A.tab === k ? 'on' : ''}">${icon(i, 24)}${t(l)}${k === 'home' && A.pending ? html`<span class="badge">${A.pending}</span>` : ''}</button>`)}</nav>`);
}
const main = () => $('#main');
const refresh = async () => { const y = scrollY; await showTab(A.tab); scrollTo(0, y); };
async function showTab(tab) {
  A.tab = tab; shell();
  try { await { home: homeView, list: listView, cal: calView, serv: servView, set: setView }[tab](); }
  catch (e) { main().innerHTML = `<div class="err">${esc2(errText(e))}</div>`; }
}
const esc2 = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// ---------- appointment card ----------
const list = (p) => rpc('admin_list_appointments', p);
const digits = (p) => p.replace(/\D/g, '');
function notifBox(a) {
  if (!a.notif_status) return '';
  const s = a.notif_status, retrying = s === 'failed' && a.notif_attempts < 5;
  return html`<div class="nt ${s}">${s === 'failed' ? '⚠️ ' : ''}${t('nt_' + s)}${retrying ? ' (…)' : ''}
    ${a.notif_error && s !== 'skipped' ? html`<span class="small">${a.notif_error}</span>` : ''}
    ${s === 'failed' ? html`<button class="btn sm ghost" data-a="retry" data-id="${a.id}">${t('nt_retry')}</button>
      <a class="btn sm ghost" href="tel:${a.phone}">${t('nt_contact')}</a>` : ''}</div>`;
}
function card(a, compact = false) {
  const live = a.status === 'pending' || a.status === 'expired';
  return html`<article class="appt ${a.status === 'expired' ? 'pending' : a.status}" data-id="${a.id}">
    <div class="row sb"><span class="who">${icon('user', 18)} ${a.customer_name}</span><span class="pill ${a.status}">${t('st_' + (a.status === 'expired' ? 'pending' : a.status))}</span></div>
    <div class="when">${fmtDateShort(a.starts_at)} · ${fmtTime(a.starts_at)}–${fmtTime(a.ends_at)}</div>
    <div class="line">${icon('scissors', 16)} ${a.service_name} · ${a.duration_min} ${t('min')}</div>
    <div class="line">${icon('phone', 16)} <a href="tel:${a.phone}">${a.phone}</a> · <a href="https://wa.me/${digits(a.phone)}" rel="noopener" target="_blank">WhatsApp</a></div>
    ${a.notes ? html`<div class="note">${a.notes}</div>` : ''}
    ${a.decision_reason ? html`<div class="line">↳ ${a.decision_reason}</div>` : ''}
    <div class="line small">${t('submitted')}: ${fmtDateTime(a.created_at)}${a.source === 'manual' ? ' · ' + t('manual') : ''}${a.status === 'expired' ? ' · ' + t('expired_note') : ''}</div>
    ${notifBox(a)}
    <div class="acts">
      ${live ? html`<button class="btn good big" data-a="accept" data-id="${a.id}">${icon('check')} ${t('accept')}</button>
        <button class="btn bad" data-a="reject" data-id="${a.id}">${t('reject')}</button>
        <button class="btn ghost" data-a="resched" data-id="${a.id}">${t('reschedule')}</button>` : ''}
      ${a.status === 'confirmed' ? html`<button class="btn ghost" data-a="resched" data-id="${a.id}">${t('reschedule')}</button>
        <button class="btn bad" data-a="cancel" data-id="${a.id}">${t('cancel_appt')}</button>` : ''}
      ${!compact && a.status !== 'rejected' && a.status !== 'cancelled' ? html`<button class="btn ghost" data-a="edit" data-id="${a.id}">${t('edit')}</button>` : ''}
    </div></article>`;
}
let CACHE = new Map();
const remember = (rows) => rows.forEach((r) => CACHE.set(r.id, r));
const cards = (rows, empty) => (rows.length ? rows.map((a) => card(a)) : html`<div class="empty">${empty}</div>`);

// ---------- Home ----------
async function homeView() {
  const today = todayStr(), now = new Date();
  const [pend, tod, up] = await Promise.all([
    list({ p_status: ['pending', 'expired'] }), list({ p_from: today, p_to: today, p_status: ['confirmed'] }),
    list({ p_from: addDays(today, 1), p_to: addDays(today, 7), p_status: ['confirmed'] })]);
  const pending = pend.filter((a) => new Date(a.ends_at) > now);
  remember([...pending, ...tod, ...up]); A.pending = pending.length; shell();
  mount(main(), html`
    <div class="stats"><div class="stat ${pending.length ? 'alert' : ''}"><b>${pending.length}</b><span>${t('c_pending')}</span></div>
      <div class="stat"><b>${tod.length}</b><span>${t('c_today')}</span></div><div class="stat"><b>${up.length}</b><span>${t('c_week')}</span></div>
      <div class="stat"><b>${tod.length + up.length}</b><span>${t('c_confirmed')}</span></div></div>
    <h2>${t('pending_req')}</h2>${cards(pending, t('none_pending'))}
    <h2>${t('today')}</h2>${cards(tod, t('none_today'))}
    <h2>${t('upcoming')}</h2>${cards(up, t('none_up'))}
    <div class="actions"><button class="btn" data-a="add">${icon('plus')} ${t('add_appt')}</button></div>`);
  document.title = (A.pending ? `(${A.pending}) ` : '') + S.settings.name + ' · ' + t('a_title');
}

// ---------- All appointments ----------
async function listView() {
  const { status, when } = A.filter, today = todayStr();
  const p = when === 'upcoming' ? { p_from: today, p_to: addDays(today, 365) } : { p_from: addDays(today, -365), p_to: addDays(today, -1) };
  if (status !== 'all') p.p_status = status === 'pending' ? ['pending', 'expired'] : [status];
  let rows = await list(p); if (when === 'past') rows.reverse(); remember(rows);
  const chip = (k, v, l) => html`<button class="chip ${A.filter[k] === v ? 'on' : ''}" data-a="filter" data-k="${k}" data-v="${v}">${t(l)}</button>`;
  mount(main(), html`<div class="chips">${chip('when', 'upcoming', 'f_upcoming')}${chip('when', 'past', 'f_past')}</div>
    <div class="chips">${chip('status', 'all', 'f_all')}${chip('status', 'pending', 'c_pending')}${chip('status', 'confirmed', 'c_confirmed')}${chip('status', 'rejected', 'st_rejected')}${chip('status', 'cancelled', 'st_cancelled')}</div>
    ${cards(rows, t('none'))}`);
}

// ---------- Calendar ----------
const weekStart = (d) => addDays(d, -((dowOf(d) + 6) % 7));
async function calView() {
  const v = A.calView, d = A.calDay;
  const monthEnd = addDays(addMonths(d, 1), -1);
  const range = v === 'day' ? [d, d] : v === 'week' ? [weekStart(d), addDays(weekStart(d), 6)] : [weekStart(monthStart(d)), addDays(weekStart(monthEnd), 6)];
  const [rows, off] = await Promise.all([list({ p_from: range[0], p_to: range[1], p_status: STATUS_LIVE }),
    sb.from('time_off').select('*').order('starts_at').then((r) => r.data || [])]);
  remember(rows); A.off = off;
  const offOn = (day) => off.filter((o) => dayOf(o.starts_at) <= day && dayOf(new Date(new Date(o.ends_at) - 1)) >= day);
  const title = v === 'month' ? monthLabel(d) : v === 'week' ? `${dayShort(range[0])} – ${dayShort(range[1])}` : dayLabel(d);
  const apptsOn = (day) => rows.filter((a) => dayOf(a.starts_at) === day);
  const item = (a) => html`<div class="wi ${a.status}" data-a="open" data-id="${a.id}"><b>${fmtTime(a.starts_at)}</b> ${a.customer_name}<br><span class="muted">${a.service_name}</span></div>`;
  const blockItem = (o) => html`<div class="wi block">⛔ ${o.reason || t('blocked')}</div>`;
  let body;
  if (v === 'day') {
    const items = [...apptsOn(d).map((a) => ({ k: a.starts_at, h: html`<div class="tl-row ${a.status}" data-a="open" data-id="${a.id}"><span class="t">${fmtTime(a.starts_at)}–${fmtTime(a.ends_at)}</span><span><b>${a.customer_name}</b><br><span class="muted small">${a.service_name} · ${a.phone}</span></span></div>` })),
      ...offOn(d).map((o) => ({ k: o.starts_at, h: html`<div class="tl-row block"><span class="t">⛔</span><span>${o.reason || t('blocked')} <span class="muted small">${fmtTime(o.starts_at)} → ${fmtDateTime(o.ends_at)}</span></span></div>` }))]
      .sort((x, y) => new Date(x.k) - new Date(y.k));
    body = items.length ? html`<div class="tl">${items.map((i) => i.h)}</div>` : html`<div class="empty">${t('none')}</div>`;
  } else if (v === 'week') {
    body = html`<div class="weekgrid">${Array.from({ length: 7 }, (_, i) => addDays(range[0], i)).map((day) => html`
      <div class="wcol ${day === todayStr() ? 'today' : ''}"><h4 data-a="goday" data-d="${day}">${weekdayName(dowOf(day))} ${+day.slice(8)}</h4>${offOn(day).map(blockItem)}${apptsOn(day).map(item)}</div>`)}</div>`;
  } else {
    const days = []; for (let x = range[0]; x <= range[1]; x = addDays(x, 1)) days.push(x);
    body = html`<div class="mgrid">${[1, 2, 3, 4, 5, 6, 0].map((i) => html`<div class="dow">${weekdayName(i)}</div>`)}
      ${days.map((day) => { const ap = apptsOn(day), c = ap.filter((a) => a.status === 'confirmed').length, p = ap.length - c;
        return html`<button class="mday ${day === todayStr() ? 'today' : ''} ${day.slice(0, 7) !== d.slice(0, 7) ? 'out' : ''} ${offOn(day).length ? 'off' : ''}" data-a="goday" data-d="${day}"><span>${+day.slice(8)}</span>
          <span>${c ? html`<small class="c">${c}</small>` : ''}${p ? html`<br><small class="p">${p}</small>` : ''}</span></button>`; })}</div>`;
  }
  const seg = (k, l) => html`<button class="${v === k ? 'on' : ''}" data-a="calview" data-v="${k}">${t(l)}</button>`;
  mount(main(), html`<div class="cal-tools"><div class="row"><button class="iconbtn" data-a="calnav" data-n="-1" aria-label="Previous">${icon('back')}</button>
      <button class="btn ghost sm" data-a="caltoday">${t('today')}</button><button class="iconbtn" data-a="calnav" data-n="1" aria-label="Next">${icon('next')}</button></div>
      <div class="seg">${seg('day', 'day')}${seg('week', 'week')}${seg('month', 'month')}</div></div>
    <h2 style="text-transform:capitalize">${title}</h2>${body}
    <div class="actions"><button class="btn" data-a="add">${icon('plus')} ${t('add_appt')}</button><button class="btn ghost" data-a="block">⛔ ${t('block_time')}</button></div>`);
}

// ---------- Services ----------
async function servView() {
  const { data } = await sb.from('services').select('*').order('active', { ascending: false }).order('sort_order').order('name');
  A.services = data || [];
  mount(main(), html`<div class="actions" style="margin:0 0 14px"><button class="btn" data-a="svc-edit" data-id="">${icon('plus')} ${t('svc_add')}</button></div>
    ${A.services.map((s) => html`<div class="svc-row" style="${s.active ? '' : 'opacity:.6'}"><div class="grow"><b>${s.name}</b> ${s.active ? '' : html`<span class="tag">${t('hidden')}</span>`}
      <div class="muted small">${s.duration_min} ${t('min')} · ${money(s.price)}</div></div>
      <button class="btn sm ghost" data-a="svc-edit" data-id="${s.id}">${t('edit')}</button>
      <button class="btn sm ${s.active ? 'bad' : 'ghost'}" data-a="svc-toggle" data-id="${s.id}">${s.active ? t('remove') : t('restore')}</button></div>`)}`);
}
function serviceModal(id) {
  const s = A.services.find((x) => x.id === id) || { name: '', description: '', duration_min: 60, price: 0, image_url: '', active: true };
  openModal(html`<h2>${id ? t('edit') : t('svc_add')}</h2><form id="sf">
    <label>${t('svc_name')}</label><input name="name" value="${s.name}" required maxlength="80">
    <label>${t('svc_desc')}</label><textarea name="description" maxlength="500">${s.description || ''}</textarea>
    <div class="g2"><div><label>${t('svc_dur')}</label><input name="duration_min" type="number" min="5" max="480" step="5" value="${s.duration_min}" required></div>
      <div><label>${t('svc_price')}</label><input name="price" type="number" min="0" step="0.01" value="${s.price}" required></div></div>
    <label>${t('svc_img')}</label><input name="image_url" type="url" value="${s.image_url || ''}">
    <label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}><span>${t('svc_active')}</span></label>
    <div class="actions"><button type="button" class="btn ghost" data-a="close">${t('close')}</button><button class="btn">${t('save')}</button></div></form>`,
  (m) => m.querySelector('#sf').addEventListener('submit', (ev) => { ev.preventDefault(); const f = new FormData(ev.target);
    const row = { name: f.get('name').trim(), description: f.get('description').trim() || null, duration_min: +f.get('duration_min'), price: +f.get('price'), image_url: f.get('image_url').trim() || null, active: f.has('active') };
    act(async () => { const q = id ? sb.from('services').update(row).eq('id', id) : sb.from('services').insert(row); const { error } = await q; if (error) throw error; }, 'ok_saved'); }));
}

// ---------- Settings ----------
async function setView() {
  const [{ data: s }, { data: hours }, { data: breaks }, { data: off }] = await Promise.all([
    sb.from('salon_settings').select('*').eq('id', 1).single(), sb.from('business_hours').select('*').order('start_time'),
    sb.from('recurring_breaks').select('*').order('start_time'), sb.from('time_off').select('*').order('starts_at', { ascending: false })]);
  const link = new URL('../', location.href).href;
  const inp = (k, l, type = 'text', extra = '') => html`<label>${t(l)}</label><input name="${k}" type="${type}" value="${s[k] ?? ''}" ${raw(extra)}>`;
  const sched = (kind, rows, label) => html`<h2>${t(label)}</h2><div class="formcard">${[1, 2, 3, 4, 5, 6, 0].map((wd) => { const r = rows.filter((x) => x.weekday === wd);
    return html`<div class="hrow"><span class="d">${weekdayName(wd, 'long')}</span>${r.length ? r.map((x) => html`
      <input type="time" value="${x.start_time.slice(0, 5)}" data-a="sch" data-kind="${kind}" data-id="${x.id}" data-f="start_time" aria-label="start">–
      <input type="time" value="${x.end_time.slice(0, 5)}" data-a="sch" data-kind="${kind}" data-id="${x.id}" data-f="end_time" aria-label="end">
      <button class="iconbtn" data-a="sch-del" data-kind="${kind}" data-id="${x.id}" aria-label="${t('remove')}">${icon('x')}</button>`) : (kind === 'hours' ? html`<span class="muted">${t('closed')}</span>` : '')}
      <button class="btn sm ghost" data-a="sch-add" data-kind="${kind}" data-wd="${wd}">${icon('plus', 16)} ${t(kind === 'hours' ? 'add_range' : 'add_break')}</button></div>`; })}</div>`;
  mount(main(), html`
    <div class="share"><b>${t('share')}</b><div class="linkbox">${link}</div><button class="btn sm" data-a="copy" data-v="${link}">${t('copy')}</button></div>
    <form id="sf1"><h2>${t('set_salon')}</h2><div class="formcard">${inp('name', 'set_name')}${inp('tagline', 'set_tag')}${inp('logo_url', 'set_logo', 'url')}${inp('hero_url', 'set_hero', 'url')}
      <div class="g2"><div>${inp('primary_color', 'set_c1', 'color')}</div><div>${inp('accent_color', 'set_c2', 'color')}</div></div>
      ${inp('phone', 'set_phone', 'tel')}${inp('address', 'set_addr')}${inp('instagram', 'set_insta')}
      <div class="g2"><div>${inp('timezone', 'set_tz')}</div><div>${inp('currency', 'set_cur', 'text', 'maxlength="3"')}</div></div>
      <label>${t('set_lang')}</label><select name="language"><option value="en" ${s.language === 'en' ? 'selected' : ''}>English</option><option value="es" ${s.language === 'es' ? 'selected' : ''}>Español</option></select>
      <h3 style="margin-top:22px">${t('set_rules')}</h3>
      <div class="g2"><div>${inp('slot_step_min', 'set_step', 'number', 'min="5" max="120" step="5"')}</div><div>${inp('buffer_min', 'set_buf', 'number', 'min="0" max="120" step="5"')}</div>
      <div>${inp('pending_hold_hours', 'set_hold', 'number', 'min="1" max="168"')}</div><div>${inp('min_notice_hours', 'set_notice', 'number', 'min="0"')}</div></div>
      ${inp('horizon_days', 'set_hor', 'number', 'min="1" max="365"')}
      <div class="actions"><button class="btn">${t('save')}</button></div></div></form>
    ${sched('hours', hours || [], 'set_hours')}${sched('breaks', breaks || [], 'set_breaks')}
    <h2>${t('set_off')}</h2><div class="formcard">${(off || []).length ? off.map((o) => html`<div class="hrow"><span class="grow"><b>${fmtDateTime(o.starts_at)}</b> → ${fmtDateTime(o.ends_at)}<br><span class="muted small">${o.reason || ''}</span></span>
      <button class="iconbtn" data-a="off-del" data-id="${o.id}" aria-label="${t('delete')}">${icon('x')}</button></div>`) : html`<p class="muted">${t('none')}</p>`}
      <div class="actions"><button class="btn ghost" data-a="block">⛔ ${t('block_time')}</button></div></div>`);
  $('#sf1').addEventListener('submit', (ev) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    for (const k of ['slot_step_min', 'buffer_min', 'pending_hold_hours', 'min_notice_hours', 'horizon_days']) f[k] = +f[k];
    for (const k of ['tagline', 'logo_url', 'hero_url', 'phone', 'address', 'instagram']) f[k] = f[k].trim() || null;
    f.currency = f.currency.toUpperCase();
    act(async () => { const { error } = await sb.from('salon_settings').update(f).eq('id', 1); if (error) throw error; applyTheme({ ...S.settings, ...f }, ' · ' + t('a_title')); }, 'ok_saved'); });
}

// ---------- appointment dialogs ----------
function slotPicker(m, { service, exclude, onPick }) {
  const box = m.querySelector('[data-slots]'), day = m.querySelector('[name=day]');
  const load = async () => {
    if (!day.value || !service()) return; box.innerHTML = '<div class="spinner"></div>'; onPick(null);
    const slots = await rpc('admin_slots', { p_service: service(), p_day: day.value, p_exclude: exclude || null });
    box.innerHTML = slots.length ? `<div class="slots">${slots.map((s) => `<button type="button" class="slot" data-s="${s}">${fmtTime(s)}</button>`).join('')}</div>` : `<p class="muted">${t('no_times')}</p>`;
  };
  day.addEventListener('change', load);
  box.addEventListener('click', (e) => { const b = e.target.closest('.slot'); if (!b) return; box.querySelectorAll('.slot').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); onPick(b.dataset.s); });
  return load;
}
function reschedModal(id) {
  const a = CACHE.get(id); let pick = null;
  openModal(html`<h2>${t('resched_title')}</h2><p class="muted">${a.customer_name} · ${a.service_name}<br>${fmtDateTime(a.starts_at)}</p>
    <label>${t('pick_day')}</label><input type="date" name="day" min="${todayStr()}" value="${dayOf(a.starts_at)}"><label>${t('pick_time')}</label><div data-slots></div>
    <div class="actions"><button class="btn ghost" data-a="close">${t('close')}</button><button class="btn good" id="go" disabled>${t('confirm_move')}</button></div>`,
  (m) => { const go = m.querySelector('#go');
    const load = slotPicker(m, { service: () => a.service_id, exclude: id, onPick: (s) => { pick = s; go.disabled = !s; } }); load();
    go.addEventListener('click', () => act(() => rpc('admin_reschedule', { p_id: id, p_starts: pick }), 'ok_moved')); });
}
function reasonModal(id, kind) {
  const a = CACHE.get(id), rej = kind === 'reject';
  openModal(html`<h2>${t(rej ? 'reject_title' : 'cancel_title')}</h2><p class="muted">${a.customer_name} · ${fmtDateTime(a.starts_at)}</p>
    <label>${t('reason')}</label><textarea id="why" maxlength="300"></textarea>
    <div class="actions"><button class="btn ghost" data-a="close">${t('keep')}</button><button class="btn bad" id="go" style="background:var(--bad);color:#fff">${t(rej ? 'confirm_reject' : 'confirm_cancel')}</button></div>`,
  (m) => m.querySelector('#go').addEventListener('click', () => act(() => rpc(rej ? 'admin_reject' : 'admin_cancel', { p_id: id, p_reason: m.querySelector('#why').value }), rej ? 'ok_rejected' : 'ok_cancelled')));
}
function editModal(id) {
  const a = CACHE.get(id);
  openModal(html`<h2>${t('edit')}</h2><p class="muted">${a.phone} · ${a.service_name} · ${fmtDateTime(a.starts_at)}</p>
    <label>${t('full_name')}</label><input id="nm" value="${a.customer_name}" maxlength="100"><label>${t('notes')}</label><textarea id="nt" maxlength="500">${a.notes || ''}</textarea>
    <div class="actions"><button class="btn ghost" data-a="close">${t('close')}</button><button class="btn" id="go">${t('save')}</button></div>`,
  (m) => m.querySelector('#go').addEventListener('click', () => act(() => rpc('admin_update_details', { p_id: id, p_name: m.querySelector('#nm').value, p_notes: m.querySelector('#nt').value }), 'ok_saved')));
}
async function addModal() {
  const { data: svcs } = await sb.from('services').select('id,name,duration_min').eq('active', true).order('name'); let pick = null;
  openModal(html`<h2>${t('add_appt')}</h2>
    <label>${t('service')}</label><select name="svc">${(svcs || []).map((s) => html`<option value="${s.id}">${s.name} (${s.duration_min} ${t('min')})</option>`)}</select>
    <label>${t('date')}</label><input type="date" name="day" min="${todayStr()}" value="${A.calDay || todayStr()}"><label>${t('pick_time')}</label><div data-slots></div>
    <label>${t('full_name')}</label><input name="nm" maxlength="100"><label>${t('phone')}</label><input name="ph" type="tel" placeholder="+34 600 123 456"><label>${t('notes')}</label><textarea name="no" maxlength="500"></textarea>
    <label class="check"><input type="checkbox" name="ok"><span>${t('notify_ok')}</span></label>
    <div class="actions"><button class="btn ghost" data-a="close">${t('close')}</button><button class="btn" id="go" disabled>${t('add')}</button></div>`,
  (m) => { const go = m.querySelector('#go'), q = (n) => m.querySelector(`[name=${n}]`);
    const load = slotPicker(m, { service: () => q('svc').value, onPick: (s) => { pick = s; go.disabled = !s; } }); load(); q('svc').addEventListener('change', load);
    go.addEventListener('click', () => act(() => rpc('admin_create_appointment', { p_service: q('svc').value, p_starts: pick, p_name: q('nm').value, p_phone: q('ph').value.replace(/[\s().-]/g, ''), p_notes: q('no').value, p_notify: q('ok').checked }), 'ok_added')); });
}
function blockModal() {
  openModal(html`<h2>${t('block_time')}</h2><div class="g2"><div><label>${t('from')}</label><input type="date" name="from" value="${A.calDay || todayStr()}"></div><div><label>${t('to')}</label><input type="date" name="to" value="${A.calDay || todayStr()}"></div></div>
    <label class="check"><input type="checkbox" name="all" checked><span>${t('whole_day')}</span></label>
    <div class="g2" id="hrs" hidden><div><label>${t('from')}</label><input type="time" name="t1" value="09:00"></div><div><label>${t('to')}</label><input type="time" name="t2" value="18:00"></div></div>
    <label>${t('reason_short')}</label><input name="why" maxlength="200">
    <div class="actions"><button class="btn ghost" data-a="close">${t('close')}</button><button class="btn" id="go">${t('save')}</button></div>`,
  (m) => { const q = (n) => m.querySelector(`[name=${n}]`);
    q('all').addEventListener('change', () => { m.querySelector('#hrs').hidden = q('all').checked; });
    m.querySelector('#go').addEventListener('click', () => act(async () => {
      const n = await rpc('admin_add_time_off', { p_from: q('from').value, p_to: q('to').value < q('from').value ? q('from').value : q('to').value, p_start: q('all').checked ? null : q('t1').value, p_end: q('all').checked ? null : q('t2').value, p_reason: q('why').value });
      if (n > 0) toast(t('block_warn', { n }), 'err'); }, 'ok_saved')); });
}

// ---------- global event delegation ----------
document.addEventListener('click', async (ev) => {
  const go = ev.target.closest('[data-go]');
  if (go) { if (go.dataset.go === 'out') { await sb.auth.signOut(); clearInterval(A.timer); return loginView(); } return showTab(go.dataset.go); }
  const b = ev.target.closest('[data-a]'); if (!b || b.tagName === 'INPUT') return;
  const { a, id } = b.dataset;
  switch (a) {
    case 'close': return closeModal();
    case 'accept': b.disabled = true; return act(() => rpc('admin_accept', { p_id: id }), 'ok_accepted');
    case 'reject': case 'cancel': return reasonModal(id, a);
    case 'resched': return reschedModal(id);
    case 'edit': return editModal(id);
    case 'add': return addModal();
    case 'block': return blockModal();
    case 'retry': { const n = await sb.from('notifications').select('id').eq('appointment_id', id).eq('status', 'failed').order('created_at', { ascending: false }).limit(1);
      return act(() => rpc('admin_retry_notification', { p_id: n.data[0].id }), 'ok_saved'); }
    case 'filter': A.filter[b.dataset.k] = b.dataset.v; return refresh();
    case 'open': { const x = CACHE.get(id); return openModal(html`${card(x)}<div class="actions"><button class="btn ghost" data-a="close">${t('close')}</button></div>`); }
    case 'calview': A.calView = b.dataset.v; return refresh();
    case 'caltoday': A.calDay = todayStr(); return refresh();
    case 'calnav': { const n = +b.dataset.n; A.calDay = A.calView === 'day' ? addDays(A.calDay, n) : A.calView === 'week' ? addDays(A.calDay, 7 * n) : addMonths(A.calDay, n); return refresh(); }
    case 'goday': A.calDay = b.dataset.d; A.calView = 'day'; return refresh();
    case 'svc-edit': return serviceModal(id);
    case 'svc-toggle': { const s = A.services.find((x) => x.id === id); return act(async () => { const { error } = await sb.from('services').update({ active: !s.active }).eq('id', id); if (error) throw error; }, 'ok_saved'); }
    case 'sch-add': return act(async () => { const { error } = await sb.from(b.dataset.kind === 'hours' ? 'business_hours' : 'recurring_breaks').insert({ weekday: +b.dataset.wd, start_time: b.dataset.kind === 'hours' ? '09:00' : '13:00', end_time: b.dataset.kind === 'hours' ? '18:00' : '14:00' }); if (error) throw error; }, null);
    case 'sch-del': return act(async () => { const { error } = await sb.from(b.dataset.kind === 'hours' ? 'business_hours' : 'recurring_breaks').delete().eq('id', id); if (error) throw error; }, null);
    case 'off-del': return act(async () => { const { error } = await sb.from('time_off').delete().eq('id', id); if (error) throw error; }, null);
    case 'copy': await navigator.clipboard?.writeText(b.dataset.v); return toast(t('copied'));
  }
});
document.addEventListener('change', (ev) => { const i = ev.target; if (i.dataset.a !== 'sch') return;
  act(async () => { const { error } = await sb.from(i.dataset.kind === 'hours' ? 'business_hours' : 'recurring_breaks').update({ [i.dataset.f]: i.value }).eq('id', i.dataset.id); if (error) throw error; }, 'ok_saved'); });

(async function init() {
  if (/^es/i.test(navigator.language)) S.settings.language = 'es';
  if (!configured) return mount(app, html`<div class="login"><div class="err">${t('e_config')}</div></div>`);
  start();
})();

// Shared helpers for the customer menu and the owner panel.
/* global supabase */
const CFG = window.BUKHARA;
const db = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
const TZ = 'America/Port_of_Spain';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// TT$ amounts: whole dollars stay short (TT$45), cents shown when present (TT$45.50).
function money(n) {
  if (n === null || n === undefined) return 'Price to confirm';
  const v = Number(n);
  return 'TT$' + (Number.isInteger(v) ? v : v.toFixed(2));
}

// Local Trinidad number (787-4992) → tel:+18687874992
function telHref(phone) {
  const d = String(phone).replace(/\D/g, '');
  return 'tel:+' + (d.length === 7 ? '1868' + d : d.length === 10 ? '1' + d : d);
}

// Day, minute of day, date and hour in Trinidad time, whatever the device's time zone is.
function ttParts(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
  }).formatToParts(date).map(x => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: hour * 60 + Number(p.minute), hour, ymd: `${p.year}-${p.month}-${p.day}` };
}

function fmtTime(m) {
  m %= 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  return (h % 12 || 12) + ':' + String(mm).padStart(2, '0') + (h < 12 ? 'AM' : 'PM');
}

// hours: 7 entries (Sunday first) of [open, close] minutes or null; close > 1440 = after midnight.
function statusAt(hours, day, min) {
  const today = hours[day], yesterday = hours[(day + 6) % 7];
  if (yesterday && yesterday[1] > 1440 && min < yesterday[1] - 1440) return { open: true, text: 'Closes ' + fmtTime(yesterday[1]) };
  if (today && min >= today[0] && min < today[1]) return { open: true, text: 'Closes ' + fmtTime(today[1]) };
  if (today && min < today[0]) return { open: false, text: 'Opens ' + fmtTime(today[0]) };
  for (let i = 1; i <= 7; i++) {
    const next = hours[(day + i) % 7];
    if (next) return { open: false, text: 'Opens ' + fmtTime(next[0]) + (i === 1 ? ' tomorrow' : ' ' + DAYS[(day + i) % 7]) };
  }
  return { open: false, text: 'Closed' };
}
function branchStatus(b) { const n = ttParts(); return statusAt(b.hours, n.day, n.min); }
function statusBadge(b) {
  const s = branchStatus(b);
  return `<span class="st ${s.open ? 'open' : 'closed'}">${s.open ? 'Open now' : 'Closed'} · ${esc(s.text)}</span>`;
}

// self-checks of the after-midnight logic (Curepe closes 1AM weekdays, 3AM Fri & Sat; opens 3PM Sunday)
(() => {
  const curepe = [[900, 1500], [660, 1500], [660, 1500], [660, 1500], [660, 1500], [660, 1620], [660, 1620]];
  console.assert(statusAt(curepe, 0, 150).text === 'Closes 3:00AM', 'Sun 2:30AM open from Saturday');
  console.assert(statusAt(curepe, 0, 200).text === 'Opens 3:00PM', 'Sun 3:20AM closed until 3PM');
  console.assert(statusAt(curepe, 1, 30).open, 'Mon 12:30AM open from Sunday');
  console.assert(statusAt([null, ...curepe.slice(1)], 0, 700).text === 'Opens 11:00AM tomorrow', 'closed day skipped');
})();

function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}

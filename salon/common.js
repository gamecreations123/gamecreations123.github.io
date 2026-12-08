import { createClient } from './vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { STRINGS } from './i18n.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const sb = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_ANON_KEY || 'unset');

// ---- safe HTML templating: every interpolated value is escaped unless it came from html`` / raw() ----
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const raw = (s) => ({ __raw: String(s) });
const val = (v) => (Array.isArray(v) ? v.map(val).join('') : v && v.__raw !== undefined ? v.__raw : esc(v));
export const html = (strs, ...vals) => raw(strs.reduce((o, s, i) => o + s + (i < vals.length ? val(vals[i]) : ''), ''));
export const mount = (el, tpl) => { el.innerHTML = tpl.__raw; };

// ---- i18n ----
export const S = { settings: { language: 'en', timezone: 'UTC', currency: 'USD', name: '' } };
export const t = (k, v = {}) =>
  (STRINGS[S.settings.language]?.[k] ?? STRINGS.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? '');

// ---- dates: all instants are shown in the salon's time zone; calendar days are 'YYYY-MM-DD' strings ----
const lang = () => (S.settings.language === 'es' ? 'es' : 'en');
const fmt = (opts) => new Intl.DateTimeFormat(lang(), { timeZone: S.settings.timezone, ...opts });
export const fmtTime = (iso) => fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
export const fmtDate = (iso) => fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
export const fmtDateShort = (iso) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
export const fmtDateTime = (iso) => `${fmtDateShort(iso)}, ${fmtTime(iso)}`;
export const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: S.settings.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
export const todayStr = () => dayOf(new Date());
export const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const dowOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();           // 0 = Sunday
export const monthStart = (d) => d.slice(0, 8) + '01';
export const addMonths = (d, n) => { const x = new Date(monthStart(d) + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
export const monthLabel = (d) => new Intl.DateTimeFormat(lang(), { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(d + 'T00:00:00Z'));
export const dayLabel = (d) => new Intl.DateTimeFormat(lang(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d + 'T00:00:00Z'));
export const dayShort = (d) => new Intl.DateTimeFormat(lang(), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d + 'T00:00:00Z'));
export const weekdayName = (i, style = 'short') => new Intl.DateTimeFormat(lang(), { timeZone: 'UTC', weekday: style }).format(new Date(Date.UTC(2023, 0, 1 + i)));
export const money = (n) => new Intl.NumberFormat(lang(), { style: 'currency', currency: S.settings.currency }).format(n);

// ---- data access ----
export async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.message });
  return data;
}

export const ICON = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', cal: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', phone: '<path d="M6.5 4h3l1.5 4-2 1.2a11 11 0 005.8 5.8L16 13l4 1.5v3a2 2 0 01-2.2 2A15.5 15.5 0 014.5 6.2 2 2 0 016.5 4z"/>',
  pin: '<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 10-13 0C5.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/>',
  insta: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/><circle cx="17" cy="7" r=".6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  next: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>', user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  scissors: '<circle cx="6.5" cy="6.5" r="2.5"/><circle cx="6.5" cy="17.5" r="2.5"/><path d="M8.5 8l11 9M8.5 16l11-9"/>',
  home: '<path d="M4 11l8-6.5 8 6.5M6 9.5V20h12V9.5"/>', list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
};
export const icon = (n, size = 20) => raw(`<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`);

// ---- theme ----
const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : d);
export function applyTheme(s, titleSuffix = '') {
  Object.assign(S.settings, s);
  const r = document.documentElement.style;
  r.setProperty('--primary', hex(s.primary_color, '#8a5a4b'));
  r.setProperty('--accent', hex(s.accent_color, '#c9a46a'));
  document.title = (s.name || 'Salon') + titleSuffix;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', hex(s.primary_color, '#8a5a4b'));
}
// Only http(s) URLs are allowed for images the owner configures
export const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

export function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.setAttribute('role', 'status'); el.textContent = msg;
  document.body.append(el); setTimeout(() => el.classList.add('out'), 3200); setTimeout(() => el.remove(), 3700);
}

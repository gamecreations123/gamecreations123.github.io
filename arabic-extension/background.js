// Translation through Google Translate's free public endpoint (unofficial: it can change or rate-limit). No key, no account.
// Content scripts cannot call it directly (CORS), so they message this worker.
const cache = new Map();

// data = response of ...translate_a/single?client=gtx&dt=t&dt=rm ; q = array of strings that were sent joined by "\n"
export function parseGtx(data, n) {
  const chunks = Array.isArray(data?.[0]) ? data[0] : [];
  const text = chunks.filter((c) => typeof c?.[0] === 'string').map((c) => c[0]).join('').split('\n').map((s) => s.trim());
  const rm = chunks.filter((c) => c && c[0] == null && c[1] == null).map((c) => c[3] ?? c[2]).filter((s) => typeof s === 'string').map((s) => s.trim());   // one per line
  const fit = (a) => (a.length === n ? a : a.length === n + 1 && !a[n] ? a.slice(0, n) : null);   // null = could not split reliably
  return { text: fit(text), translit: fit(rm) };
}

async function translate(q, tl) {
  const key = tl + '|' + q.join('\n'); if (cache.has(key)) return cache.get(key);
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=ar&tl=' + encodeURIComponent(tl) + '&dt=t&dt=rm';
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'q=' + encodeURIComponent(q.join('\n')) }); if (!r.ok) throw new Error('HTTP ' + r.status);
  const out = parseGtx(await r.json(), q.length); cache.set(key, out); return out;
}

globalThis.chrome?.runtime?.onMessage?.addListener((m, _s, reply) => {
  if (m?.type !== 'tr' || !Array.isArray(m.q) || m.q.length > 60 || !['es', 'en'].includes(m.tl)) return;
  translate(m.q.map((s) => String(s).slice(0, 500)), m.tl).then((r) => reply({ ok: true, ...r }), (e) => reply({ ok: false, error: String(e.message || e) }));
  return true;   // async reply
});

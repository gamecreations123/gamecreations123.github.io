import { SAMPLE } from './lessons.js';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('kalimat.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('kalimat.' + k, JSON.stringify(v)); } catch { /* storage blocked: keep working without saving */ } } };

// ---------- i18n: `lang` = language of the meanings: es | en | both ----------
let lang = store.get('lang', 'es');
const UI = {
  es: { lessons: 'Lecciones', words: 'Palabras', create: 'Crear', newLesson: 'Nueva lección', demo: 'Práctica (sin vídeo)', pressPlay: 'Pulsa ▶ para empezar', play: '▶ Reproducir', pause: '⏸ Pausa', restart: '↺ Reiniciar',
    save: '☆ Guardar palabra', saved: '★ Guardada', replay: '↺ Repetir', close: 'Cerrar', noWords: 'Aún no has guardado palabras. Toca una palabra en una lección para guardarla.', del: 'Quitar',
    title: 'Título', video: 'Enlace o ID de YouTube (opcional)', wordsLbl: 'Palabras', wordsHelp: 'Una palabra por línea: árabe | transliteración | español | inglés. Opcional: una línea «= español | inglés» con la traducción de la frase. Línea en blanco = nueva frase.',
    prepare: 'Preparar sincronización', markTitle: 'Marca cada palabra justo cuando se dice', mark: 'MARCAR', undo: 'Deshacer', next: 'Siguiente palabra', done: 'Listo: todas marcadas', saveLesson: 'Guardar lección', download: 'Descargar JSON',
    impTitle: 'O importa la transcripción del vídeo', impHelp: 'En YouTube abre el vídeo → «…más» → «Mostrar transcripción», selecciona todo el texto, cópialo y pégalo aquí (también vale un archivo SRT/VTT). Las palabras saldrán solas.', impBtn: 'Crear lección desde la transcripción', errTr: 'No encontré texto en árabe con tiempos (ej. 0:05).', lookup: 'Buscar significado ↗', errTitle: 'Escribe un título.', errWords: 'Añade al menos una palabra en árabe.', errYT: 'No se pudo cargar YouTube. Comprueba tu conexión.', saved1: 'Lección guardada', delLesson: 'Borrar lección', mine: 'Tuya', transcript: 'Transcripción', speed: 'Velocidad', tapHint: 'Toca una palabra para ver su significado', back: '← Volver' },
  en: { lessons: 'Lessons', words: 'Words', create: 'Create', newLesson: 'New lesson', demo: 'Practice (no video)', pressPlay: 'Press ▶ to start', play: '▶ Play', pause: '⏸ Pause', restart: '↺ Restart',
    save: '☆ Save word', saved: '★ Saved', replay: '↺ Replay', close: 'Close', noWords: 'No saved words yet. Tap a word in a lesson to save it.', del: 'Remove',
    title: 'Title', video: 'YouTube link or ID (optional)', wordsLbl: 'Words', wordsHelp: 'One word per line: Arabic | transliteration | Spanish | English. Optional: a line "= Spanish | English" with the sentence translation. Blank line = new phrase.',
    prepare: 'Prepare syncing', markTitle: 'Mark each word exactly when it is spoken', mark: 'MARK', undo: 'Undo', next: 'Next word', done: 'Done: all words marked', saveLesson: 'Save lesson', download: 'Download JSON',
    impTitle: 'Or import the video transcript', impHelp: 'On YouTube open the video → “…more” → “Show transcript”, select all the text, copy it and paste it here (an SRT/VTT file works too). Words will appear on their own.', impBtn: 'Create lesson from transcript', errTr: 'No Arabic text with timestamps found (e.g. 0:05).', lookup: 'Look up meaning ↗', errTitle: 'Enter a title.', errWords: 'Add at least one Arabic word.', errYT: 'Could not load YouTube. Check your connection.', saved1: 'Lesson saved', delLesson: 'Delete lesson', mine: 'Yours', transcript: 'Transcript', speed: 'Speed', tapHint: 'Tap a word to see its meaning', back: '← Back' },
};
const T = (k) => UI[lang === 'en' ? 'en' : 'es'][k];
const meaning = (w) => (lang === 'both' ? [w.es, w.en].filter(Boolean).join(' · ') : (w[lang] || w.es || w.en || ''));
const ttl = (L) => (typeof L.title === 'string' ? L.title : L.title[lang === 'en' ? 'en' : 'es']);
const sentence = (L, n) => { const x = L.lines?.[n]; return x ? (lang === 'both' ? [x.es, x.en].filter(Boolean).join(' · ') : x[lang] || x.es || x.en || '') : ''; };
const lessons = () => [...SAMPLE, ...store.get('lessons', [])];
const vocab = () => store.get('vocab', {});
const toast = (m) => { const e = Object.assign(document.createElement('div'), { className: 'toast', textContent: m }); document.body.append(e); setTimeout(() => e.remove(), 1800); };

// ---------- players: same tiny interface for YouTube and the practice clock ----------
let ytLoad;
const loadYT = () => (ytLoad ??= new Promise((res, rej) => {
  if (window.YT?.Player) return res();
  const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => rej(new Error('yt'));
  window.onYouTubeIframeAPIReady = res; document.head.append(s);
}));
export const ytId = (v) => { v = (v || '').trim(); const m = v.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/) || v.match(/^([\w-]{11})$/); return m ? m[1] : ''; };

function makePlayer(el, videoId, endAt, onError) {
  if (!videoId) {   // practice clock
    el.innerHTML = `<div class="practice"><div><div style="font-size:2.4rem">🎧</div>${esc(T('demo'))}</div></div>`;
    let t = 0, playing = false, last = 0, r = 1;
    const tick = () => { if (playing) { const n = performance.now(); t += ((n - last) / 1000) * r; last = n; if (t >= endAt) { t = endAt; playing = false; } } };
    return { time: () => (tick(), t), play: () => { last = performance.now(); playing = true; }, pause: () => { tick(); playing = false; }, seek: (x) => { t = Math.max(0, x); last = performance.now(); },
      rate: (x) => { tick(); r = x; }, playing: () => (tick(), playing), destroy() {} };
  }
  const box = document.createElement('div'); el.append(box); let p, ready = false, dead = false;
  loadYT().then(() => { if (!dead) p = new YT.Player(box, { videoId, playerVars: { playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 0 }, events: { onReady: () => (ready = true) } }); }).catch(() => onError?.());
  return { time: () => (ready ? p.getCurrentTime() : 0), play: () => ready && p.playVideo(), pause: () => ready && p.pauseVideo(), seek: (x) => ready && p.seekTo(Math.max(0, x), true),
    rate: (x) => ready && p.setPlaybackRate(x), playing: () => ready && p.getPlayerState() === 1, destroy() { dead = true; try { p?.destroy(); } catch { /* ignore */ } } };
}

// ---------- shell / router ----------
let cleanup = () => {};
function shell(active, inner) {
  app.innerHTML = `<main class="page">${inner}</main><nav class="nav"><a href="#/" class="${active === 'home' ? 'on' : ''}"><b>📚</b>${T('lessons')}</a>
    <a href="#/vocab" class="${active === 'vocab' ? 'on' : ''}"><b>★</b>${T('words')} (${Object.keys(vocab()).length})</a><a href="#/create" class="${active === 'create' ? 'on' : ''}"><b>＋</b>${T('create')}</a></nav>`;
}
function route() {
  cleanup(); cleanup = () => {}; $('.modal-back')?.remove();
  const [, page, id] = location.hash.split('/');
  ({ lesson: lessonView, vocab: vocabView, create: createView }[page] || homeView)(decodeURIComponent(id || ''));
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);
const langSwitch = () => `<div class="seg" role="group" aria-label="Language">${[['es', 'ES'], ['en', 'EN'], ['both', 'ES+EN']].map(([k, l]) => `<button data-lang="${k}" class="${lang === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
document.addEventListener('click', (e) => { const b = e.target.closest('[data-lang]'); if (b) { lang = b.dataset.lang; store.set('lang', lang); route(); } });

// ---------- home ----------
function homeView() {
  shell('home', `<div class="top"><h1>Kalimat<span>كلمات</span></h1>${langSwitch()}</div>
    ${lessons().map((L) => `<button class="lcard" data-open="${esc(L.id)}"><span class="ar">${esc(L.words[0]?.ar)}</span><span class="grow" style="flex:1"><b>${esc(ttl(L))}</b><br>
      <small>${L.words.length} ${T('words').toLowerCase()} · ${L.videoId ? 'YouTube' : T('demo')}</small></span><span class="tag">${esc(L.level || T('mine'))}</span></button>`).join('')}
    <a class="btn block" href="#/create" style="text-decoration:none;margin-top:8px">${T('newLesson')}</a>`);
  $('.page').addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) location.hash = '#/lesson/' + encodeURIComponent(b.dataset.open); });
}

// ---------- lesson: words appear one by one, in sync with the video ----------
function lessonView(id) {
  const L = lessons().find((x) => x.id === id); if (!L) return homeView();
  const W = [...L.words].sort((a, b) => a.t - b.t), end = (W.at(-1)?.t ?? 0) + 3;
  const lines = [...new Set(W.map((w) => w.line))].map((n) => W.filter((w) => w.line === n));
  shell('home', `<div class="top"><a class="btn ghost sm" href="#/" style="text-decoration:none">${T('back')}</a>${langSwitch()}</div><h2 style="margin-top:0">${esc(ttl(L))}</h2>
    <div class="video" id="video"></div>
    <div class="controls"><button class="btn sm" id="pp"></button><button class="btn ghost sm" id="rs">${T('restart')}</button><span class="help">${T('speed')}</span>
      <div class="seg">${[0.5, 0.75, 1].map((r) => `<button data-rate="${r}" class="${r === 1 ? 'on' : ''}">${r}×</button>`).join('')}</div></div>
    <section class="stage" aria-live="polite"><div class="words" id="words"></div><div class="cap" id="cap"><span class="hint">${T('tapHint')}</span></div></section>
    <h2>${T('transcript')}</h2><div class="tx">${lines.map((ln, i) => `<button class="tl" data-line="${i}"><div class="a">${ln.map((w) => esc(w.ar)).join(' ')}</div><div class="m">${esc(sentence(L, ln[0].line) || ln.map(meaning).join(' · '))}</div></button>`).join('')}</div>
    ${L.custom ? `<button class="btn ghost sm" id="del" style="margin-top:16px">${T('delLesson')}</button>` : ''}`);
  const err = () => $('#video').insertAdjacentHTML('beforebegin', `<div class="err">${T('errYT')}</div>`);
  const player = makePlayer($('#video'), L.videoId, end, err), pp = $('#pp'); let key = '', curLine = -1, raf;
  const paint = () => { pp.textContent = player.playing() ? T('pause') : T('play'); };
  const frame = () => {
    const t = player.time(); let i = -1; W.forEach((w, n) => { if (w.t <= t) i = n; });
    const shown = i < 0 ? [] : W.filter((w) => w.line === W[i].line && w.t <= t), k = `${i < 0 ? -1 : W[i].line}:${shown.length}:${i}`;
    if (k !== key) {
      key = k;
      $('#words').innerHTML = shown.map((w) => `<button class="w ${w === W[i] ? 'now' : ''}" data-i="${W.indexOf(w)}"><span class="a" lang="ar">${esc(w.ar)}</span><span class="g">${esc(meaning(w))}</span></button>`).join('');
      $('#cap').innerHTML = i < 0 ? `<span class="hint">${T('tapHint')}</span>` : `<b>${esc(W[i].tr)}</b>${W[i].tr && sentence(L, W[i].line) ? '<br>' : ''}${esc(sentence(L, W[i].line))}`;
      const ln = i < 0 ? -1 : lines.findIndex((l) => l[0].line === W[i].line);
      if (ln !== curLine) { curLine = ln; document.querySelectorAll('.tl').forEach((e, n) => e.classList.toggle('cur', n === ln)); }
    }
    paint(); raf = requestAnimationFrame(frame);
  };
  frame(); cleanup = () => { cancelAnimationFrame(raf); player.destroy(); };
  pp.onclick = () => (player.playing() ? player.pause() : player.play());
  $('#rs').onclick = () => { player.seek(0); player.play(); };
  document.querySelectorAll('[data-rate]').forEach((b) => (b.onclick = () => { player.rate(+b.dataset.rate); document.querySelectorAll('[data-rate]').forEach((x) => x.classList.toggle('on', x === b)); }));
  document.querySelectorAll('.tl').forEach((b) => (b.onclick = () => { player.seek(lines[+b.dataset.line][0].t - 0.2); player.play(); }));
  $('#words').onclick = (e) => { const b = e.target.closest('.w'); if (!b) return; const was = player.playing(); player.pause(); wordCard(W[+b.dataset.i], () => player.seek(W[+b.dataset.i].t - 0.3), () => was && player.play()); };
  $('#del')?.addEventListener('click', () => { store.set('lessons', store.get('lessons', []).filter((x) => x.id !== L.id)); location.hash = '#/'; });
}

function wordCard(w, replay, onClose) {
  const render = () => {
    const on = !!vocab()[w.ar];
    $('.modal-back')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true"><div class="big" lang="ar">${esc(w.ar)}</div><div class="tr">${esc(w.tr)}</div>
      <div class="mean">${esc(meaning(w)) || `<a href="https://translate.google.com/?sl=ar&tl=${lang === 'en' ? 'en' : 'es'}&text=${encodeURIComponent(w.ar)}&op=translate" target="_blank" rel="noopener" style="color:var(--gold)">${T('lookup')}</a>`}</div><div class="row"><button class="btn ghost" id="rp">${T('replay')}</button><button class="btn" id="sv">${on ? T('saved') : T('save')}</button></div>
      <button class="btn ghost block" id="cl" style="margin-top:10px">${T('close')}</button></div></div>`);
    $('#sv').onclick = () => { const v = vocab(); v[w.ar] ? delete v[w.ar] : (v[w.ar] = { ar: w.ar, tr: w.tr, es: w.es, en: w.en }); store.set('vocab', v); render(); };
    $('#rp').onclick = () => { $('.modal-back').remove(); replay(); onClose(true); };
    const close = () => { $('.modal-back')?.remove(); onClose(); };
    $('#cl').onclick = close; $('.modal-back').onmousedown = (e) => e.target.classList.contains('modal-back') && close();
  };
  render();
}

// ---------- saved words ----------
function vocabView() {
  const list = Object.values(vocab());
  shell('vocab', `<div class="top"><h1>${T('words')}</h1>${langSwitch()}</div>${list.length ? list.map((w) => `<div class="vrow"><span class="a" lang="ar">${esc(w.ar)}</span>
    <span class="grow"><b>${esc(w.tr)}</b><br>${esc(meaning(w))}</span><button class="btn ghost sm" data-del="${esc(w.ar)}">${T('del')}</button></div>`).join('') : `<p class="hint">${T('noWords')}</p>`}`);
  $('.page').addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (!b) return; const v = vocab(); delete v[b.dataset.del]; store.set('vocab', v); vocabView(); });
}

// ---------- create a lesson: paste words, then stamp each one while the video plays ----------
function parseWords(text) {
  const out = [], lines = []; let line = 0, gap = false;
  for (const raw of text.split('\n')) {
    if (!raw.trim()) { gap = out.length > 0; continue; }
    if (raw.trim().startsWith('=')) { const [es = '', en = ''] = raw.trim().slice(1).split('|').map((x) => x.trim()); if (out.length) lines[gap ? line + 1 : line] = { es, en }; continue; }
    if (gap) { line++; gap = false; }
    const [ar, tr = '', es = '', en = ''] = raw.split('|').map((s) => s.trim()); if (ar) out.push({ ar, tr, es, en, line });
  }
  return { words: out, lines };
}
// Transcript (YouTube "Show transcript" copy, SRT or VTT) -> words. Each caption's words are spread over its duration by letter count.
const TS = String.raw`(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d+))?`, TS_LINE = new RegExp(`^\\s*${TS}(?:\\s*-->\\s*${TS})?\\s*(.*)$`);
const secs = (h, m, s, f) => (+h || 0) * 3600 + +m * 60 + +s + (f ? +('0.' + f) : 0);
export function parseTranscript(text) {
  const segs = []; let cur = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim(), m = line.match(TS_LINE);
    if (m) { cur = { t: secs(m[1], m[2], m[3], m[4]), end: m[6] ? secs(m[5], m[6], m[7], m[8]) : null, text: m[9] || '' }; segs.push(cur); }
    else if (cur && line && !/^(WEBVTT|\d+)$/.test(line)) cur.text += ' ' + line;
  }
  segs.sort((a, b) => a.t - b.t); const words = [], lines = [];
  segs.forEach((g, i) => {
    const toks = g.text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, '')).filter((w) => /[\u0600-\u06FF]/.test(w));
    if (!toks.length) return;
    const dur = Math.min(g.end != null ? g.end - g.t : (segs[i + 1]?.t ?? g.t + 4) - g.t, 8) * 0.9 || 2, total = toks.reduce((a, w) => a + w.length, 0), line = lines.length; let at = g.t;
    lines.push({ es: '', en: '' });
    toks.forEach((ar) => { words.push({ ar, tr: '', es: '', en: '', t: Math.round(at * 100) / 100, line }); at += (ar.length / total) * dur; });
  });
  return { words, lines };
}
function createView() {
  shell('create', `<div class="top"><h1>${T('newLesson')}</h1></div><div id="step1"><label for="ti">${T('title')}</label><input id="ti" maxlength="80">
    <label for="yt">${T('video')}</label><input id="yt" placeholder="https://youtu.be/…" inputmode="url"><label for="wl">${T('wordsLbl')}</label>
    <textarea id="wl" dir="auto" placeholder="مرحبا | marḥaban | hola | hello"></textarea><p class="help">${T('wordsHelp')}</p><div id="e1"></div>
    <button class="btn block" id="go" style="margin-top:12px">${T('prepare')}</button>
    <h2>${T('impTitle')}</h2><p class="help">${T('impHelp')}</p><textarea id="tr" dir="auto" style="min-height:120px"></textarea><div id="e2"></div>
    <button class="btn block" id="imp" style="margin-top:12px">${T('impBtn')}</button></div><div id="step2" hidden></div>`);
  $('#imp').onclick = () => {
    const title = $('#ti').value.trim(), { words, lines } = parseTranscript($('#tr').value), e = $('#e2');
    if (!title) return (e.innerHTML = `<div class="err">${T('errTitle')}</div>`);
    if (!words.length) return (e.innerHTML = `<div class="err">${T('errTr')}</div>`);
    const L = { id: 'u' + Date.now().toString(36), title, level: '', videoId: ytId($('#yt').value), custom: true, words, lines };
    store.set('lessons', [...store.get('lessons', []), L]); location.hash = '#/lesson/' + encodeURIComponent(L.id);
  };
  $('#go').onclick = () => {
    const title = $('#ti').value.trim(), { words, lines } = parseWords($('#wl').value), vid = ytId($('#yt').value), e = $('#e1');
    if (!title) return (e.innerHTML = `<div class="err">${T('errTitle')}</div>`);
    if (!words.length) return (e.innerHTML = `<div class="err">${T('errWords')}</div>`);
    $('#step1').hidden = true; timing(title, vid, words, lines);
  };
}
function timing(title, vid, words, lines) {
  const s2 = $('#step2'); s2.hidden = false; let n = 0;
  s2.innerHTML = `<h2 style="margin-top:0">${T('markTitle')}</h2><div class="video" id="video"></div><div class="controls"><button class="btn sm" id="pp"></button><button class="btn ghost sm" id="rs">${T('restart')}</button>
    <div class="seg">${[0.5, 0.75, 1].map((r) => `<button data-rate="${r}" class="${r === 1 ? 'on' : ''}">${r}×</button>`).join('')}</div></div>
    <div class="hint">${T('next')} (${'<span id="cnt"></span>'})</div><div class="next" id="nx" lang="ar"></div><button class="btn mark" id="mk">${T('mark')}</button>
    <div class="row"><button class="btn ghost" id="un">${T('undo')}</button></div><div id="fin"></div>`;
  const player = makePlayer($('#video'), vid, 1e9, () => $('#video').insertAdjacentHTML('beforebegin', `<div class="err">${T('errYT')}</div>`));
  const timer = setInterval(() => { $('#pp').textContent = player.playing() ? T('pause') : T('play'); }, 200); cleanup = () => { clearInterval(timer); removeEventListener('keydown', keys); player.destroy(); };
  const refresh = () => {
    $('#cnt').textContent = `${Math.min(n + 1, words.length)}/${words.length}`; $('#nx').textContent = n < words.length ? words[n].ar : '✓'; $('#mk').disabled = n >= words.length;
    $('#fin').innerHTML = n >= words.length ? `<p class="hint"><b>${T('done')}</b></p><div class="row"><button class="btn" id="sv">${T('saveLesson')}</button><button class="btn ghost" id="dl">${T('download')}</button></div>` : '';
    if (n >= words.length) { $('#sv').onclick = () => { const L = build(); store.set('lessons', [...store.get('lessons', []), L]); toast(T('saved1')); location.hash = '#/lesson/' + encodeURIComponent(L.id); };
      $('#dl').onclick = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(build(), null, 2)], { type: 'application/json' })), download: 'lesson.json' }); a.click(); URL.revokeObjectURL(a.href); }; }
  };
  const build = () => ({ id: 'u' + Date.now().toString(36), title, level: '', videoId: vid, custom: true, words, lines });
  const mark = () => { if (n < words.length) { words[n].t = Math.round(player.time() * 100) / 100; n++; refresh(); } };
  const keys = (e) => { if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON/.test(e.target.tagName)) { e.preventDefault(); mark(); } }; addEventListener('keydown', keys);
  $('#mk').onclick = mark; $('#un').onclick = () => { if (n) { n--; refresh(); } };
  $('#pp').onclick = () => (player.playing() ? player.pause() : player.play()); $('#rs').onclick = () => { player.seek(0); player.play(); };
  document.querySelectorAll('[data-rate]').forEach((b) => (b.onclick = () => { player.rate(+b.dataset.rate); document.querySelectorAll('[data-rate]').forEach((x) => x.classList.toggle('on', x === b)); }));
  refresh();
}

route();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

// Runs inside youtube.com/watch: reads the video's Arabic captions, shows the words one by one under the player as they are spoken.
(() => {
  const UI = {
    es: { title: 'Kalimat · palabras en árabe', load: 'Cargando subtítulos en árabe…', none: 'Este vídeo no tiene subtítulos en árabe, así que no hay palabras que mostrar.', fail: 'No pude leer los subtítulos: ', wait: '▶ Dale al play: las palabras saldrán aquí una a una.', noTr: 'Sin traducción (el traductor no respondió).' },
    en: { title: 'Kalimat · Arabic words', load: 'Loading Arabic captions…', none: 'This video has no Arabic captions, so there are no words to show.', fail: 'Could not read the captions: ', wait: '▶ Press play: the words will appear here one by one.', noTr: 'No translation (the translator did not answer).' },
  };
  let lang = 'es', run = 0, raf = 0, box, st;   // st = {words, gloss: Map, sent: [], ver}
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };   // textContent only: captions are untrusted

  async function captions(id) {
    const html = await (await fetch('/watch?v=' + encodeURIComponent(id), { credentials: 'include' })).text();
    const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var|<\/script>)/s);
    if (!m) throw new Error('player data not found');
    const tracks = JSON.parse(m[1]).captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const t = tracks.filter((x) => (x.languageCode || '').startsWith('ar')).sort((a, b) => (a.kind === 'asr') - (b.kind === 'asr'))[0];   // manual before automatic
    if (!t) return null;
    const r = await fetch(t.baseUrl + '&fmt=json3', { credentials: 'include' }), txt = await r.text();
    if (!r.ok || !txt) throw new Error('YouTube returned no caption data (' + r.status + ')');
    return JSON.parse(txt);
  }

  const tr = async (q) => { const r = await chrome.runtime.sendMessage({ type: 'tr', q, tl: lang }); if (!r?.ok) throw new Error(r?.error || 'no answer'); return r; };

  async function translateAll(token) {   // shortcut: first 1500 distinct words / 400 phrases only, to stay inside the free endpoint's limits
    const uniq = [...new Set(st.words.map((w) => w.ar))].slice(0, 1500);
    const lines = []; st.words.forEach((w) => { (lines[w.line] ||= []).push(w.ar); });
    try {
      for (let i = 0; i < uniq.length; i += 40) {
        const part = uniq.slice(i, i + 40), r = await tr(part); if (token !== run) return;
        part.forEach((a, k) => st.gloss.set(a, { g: r.text?.[k] || '', r: r.translit?.[k] || '' })); st.ver++;
      }
      for (let i = 0; i < Math.min(lines.length, 400); i += 15) {
        const part = lines.slice(i, i + 15).map((l) => l.join(' ')), r = await tr(part); if (token !== run) return;
        part.forEach((_, k) => { st.sent[i + k] = r.text?.[k] || ''; }); st.ver++;
      }
    } catch (e) { if (token === run) { st.err = true; st.ver++; } }
  }

  function lastAt(words, t) { let lo = 0, hi = words.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (words[m].t <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; }

  function loop(token) {
    let key = '';
    const frame = () => {
      if (token !== run) return;
      const v = document.querySelector('video'), stage = box.querySelector('.k-stage');
      if (v && st) {
        const i = lastAt(st.words, v.currentTime), w = st.words[i], quiet = !w || v.currentTime - w.t > 6, k = (quiet ? -1 : i) + '|' + st.ver;
        if (k !== key) {
          key = k; stage.replaceChildren();
          if (quiet) stage.append(el('div', 'k-msg', UI[lang].wait));
          else {
            const row = el('div', 'k-words');
            st.words.forEach((x, j) => { if (x.line === w.line && j <= i) {
              const g = st.gloss.get(x.ar), c = el('div', 'k-w' + (j === i ? ' now' : ''));
              c.append(el('div', 'k-a', x.ar)); if (g?.r) c.append(el('div', 'k-r', g.r)); if (g?.g) c.append(el('div', 'k-g', g.g)); row.append(c);
            } });
            stage.append(row, el('div', 'k-s', st.sent[w.line] || (st.err ? UI[lang].noTr : '')));
          }
        }
      }
      raf = requestAnimationFrame(frame);
    };
    frame();
  }

  function mount() {
    box?.remove(); cancelAnimationFrame(raf); run++; st = null;
    const id = new URLSearchParams(location.search).get('v'); if (location.pathname !== '/watch' || !id) return;
    const token = run, host = document.querySelector('#below') || document.querySelector('#primary-inner') || document.querySelector('#player')?.parentElement;
    if (!host) return;
    box = el('div'); box.id = 'kalimat-box';
    const top = el('div', 'k-top'), sw = el('div', 'k-lang');
    for (const l of ['es', 'en']) { const b = el('button', l === lang ? 'on' : '', l.toUpperCase()); b.onclick = () => { lang = l; chrome.storage.local.set({ lang }); mount(); }; sw.append(b); }
    top.append(el('span', '', UI[lang].title), sw); const stage = el('div', 'k-stage'); stage.append(el('div', 'k-msg', UI[lang].load)); box.append(top, stage);
    host.prepend(box);
    captions(id).then((data) => {
      if (token !== run) return;
      if (!data) return stage.replaceChildren(el('div', 'k-msg', UI[lang].none));
      const words = globalThis.KalimatWords.json3ToWords(data);
      if (!words.length) return stage.replaceChildren(el('div', 'k-msg', UI[lang].none));
      st = { words, gloss: new Map(), sent: [], ver: 0 }; loop(token); translateAll(token);
    }).catch((e) => { if (token === run) stage.replaceChildren(el('div', 'k-msg', UI[lang].fail + (e.message || e))); });
  }

  const start = async () => { try { lang = (await chrome.storage.local.get('lang')).lang || 'es'; } catch {} mount(); };
  document.addEventListener('yt-navigate-finish', mount);   // YouTube changes video without reloading the page
  start();
})();

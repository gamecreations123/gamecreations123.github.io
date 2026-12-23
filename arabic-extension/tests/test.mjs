// node arabic-extension/tests/test.mjs  — unit tests + the content script running on a fake YouTube page (no real YouTube, no real translator).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('..', import.meta.url)), rd = (f) => readFileSync(dir + f, 'utf8');
await import('../words.js'); const { json3ToWords, segmentsToWords } = globalThis.KalimatWords; const { parseGtx } = await import('../background.js');
let fails = 0; const ok = (n, c, d = '') => { console.log((c ? 'PASS  ' : 'FAIL  ') + n + (c ? '' : '  ' + d)); if (!c) fails++; };

const AUTO = { events: [{ tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: 'مرحبا' }, { utf8: ' كيف', tOffsetMs: 500 }, { utf8: ' حالك', tOffsetMs: 1200 }] }, { tStartMs: 900, dDurationMs: 100, segs: [{ utf8: '\n' }] }, { tStartMs: 5000, dDurationMs: 2000, segs: [{ utf8: '[موسيقى]' }] }, { tStartMs: 6000, dDurationMs: 4000, segs: [{ utf8: 'أنا بخير، شكرا!' }] }] };
const w = json3ToWords(AUTO);
ok('json3: per-word times from auto captions', w.slice(0, 3).map((x) => x.t).join() === '1,1.5,2.2', JSON.stringify(w));
ok('json3: sound tags / blank events dropped, punctuation stripped, 2 phrases', w.map((x) => x.ar).join(' ') === 'مرحبا كيف حالك أنا بخير شكرا' && w[3].line === 1 && w[2].line === 0);
ok('json3: no events -> no words', json3ToWords({}).length === 0 && json3ToWords(null).length === 0);
ok('segments: spread by letter count', segmentsToWords([{ t: 0, text: 'مرحبا كيف' }]).length === 2);

const g = parseGtx([[['Hola\n', 'مرحبا\n'], ['mundo', 'عالم'], [null, null, null, 'marhaba'], [null, null, null, 'alam']]], 2);
ok('parseGtx splits text per line and translit per line', JSON.stringify(g) === JSON.stringify({ text: ['Hola', 'mundo'], translit: ['marhaba', 'alam'] }), JSON.stringify(g));
ok('parseGtx returns null when it cannot split reliably', parseGtx([[['uno dos', 'x']]], 3).text === null && parseGtx(null, 2).text === null);

const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 800 } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const player = { captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?lang=en' }, { languageCode: 'ar', kind: 'asr', baseUrl: 'https://www.youtube.com/api/timedtext?lang=ar&k=asr' }] } } };
let mode = 'ok';
await p.route('https://www.youtube.com/**', async (r) => {
  const u = new URL(r.request().url());
  if (u.pathname === '/watch' && !u.searchParams.has('fmt')) {
    if (r.request().resourceType() === 'document') return r.fulfill({ contentType: 'text/html', body: '<html><body><div id="player"></div><div id="below"><div id="info">x</div></div><video></video></body></html>' });
    const pr = mode === 'noar' ? { captions: { playerCaptionsTracklistRenderer: { captionTracks: [] } } } : player;
    return r.fulfill({ contentType: 'text/html', body: '<script>var ytInitialPlayerResponse = ' + JSON.stringify(pr) + ';var meta = 1;</script>' });
  }
  if (u.pathname === '/api/timedtext') return r.fulfill(mode === 'blocked' ? { status: 200, body: '' } : { contentType: 'application/json', body: JSON.stringify(AUTO) });
  r.fulfill({ status: 404, body: '' });
});
let stored = {}, asked = [];
await p.exposeFunction('__tr', (q, tl) => { asked.push(tl + ':' + q.length); return { ok: true, text: q.map((x) => '«' + x.split(' ').length + ':' + tl + '»'), translit: q.map((x) => 'tr-' + x.length) }; });
await p.addInitScript(() => {
  window.chrome = { runtime: { sendMessage: (m) => window.__tr(m.q, m.tl) }, storage: { local: { get: async () => ({ lang: localStorage.k_lang }), set: async (o) => { localStorage.k_lang = o.lang; } } } };
  window.__t = 0; document.addEventListener('DOMContentLoaded', () => Object.defineProperty(document.querySelector('video'), 'currentTime', { get: () => window.__t }));
});
const load = async () => { await p.goto('https://www.youtube.com/watch?v=abc123'); await p.addScriptTag({ content: rd('words.js') }); await p.addScriptTag({ content: rd('content.js') }); };
p.on('console', (m) => process.env.DBG && console.log('console:', m.text())); await load(); await p.waitForSelector('#kalimat-box .k-msg', { timeout: 5000 }).catch(async (e) => { console.log(await p.content()); throw e; });
ok('box is inserted inside #below, before the video info', await p.evaluate(() => document.querySelector('#below').firstElementChild.id === 'kalimat-box'));
await p.waitForFunction(() => document.querySelector('.k-msg')?.textContent.includes('Dale al play'));
ok('before playing it invites you to press play', (await p.locator('.k-msg').textContent()).includes('play'));
const at = async (t) => { await p.evaluate((x) => (window.__t = x), t); await p.waitForTimeout(250); return p.evaluate(() => [...document.querySelectorAll('.k-w')].map((e) => e.querySelector('.k-a').textContent + '/' + (e.querySelector('.k-g')?.textContent || '') + '/' + (e.querySelector('.k-r')?.textContent || '')).concat(document.querySelector('.k-s')?.textContent || '')); };
let s = await at(1.2); ok('t=1.2s: first word only, Arabic + transliteration + gloss', s[0].startsWith('مرحبا/«1:es»/tr-') && s.length === 2, JSON.stringify(s));
s = await at(1.7); ok('t=1.7s: second word joined the first (one by one)', s.length === 3 && s[1].startsWith('كيف'), JSON.stringify(s));
s = await at(2.5); ok('t=2.5s: whole phrase with sentence translation under it', s.length === 4 && s[3] === '«3:es»', JSON.stringify(s));
ok('current word highlighted', (await p.locator('.k-w.now .k-a').textContent()) === 'حالك');
s = await at(6.1); ok('next phrase replaces the first', s[0].startsWith('أنا') && s.length === 4, JSON.stringify(s));
s = await at(1.2); ok('seeking backwards works', s[0].startsWith('مرحبا') && s.length === 2, JSON.stringify(s));
s = await at(30); ok('long silence clears the words', (await p.locator('.k-w').count()) === 0);
await p.click('.k-lang button:text("EN")'); await p.waitForSelector('#kalimat-box .k-msg'); await p.evaluate(() => (window.__t = 1.2)); await p.waitForTimeout(500);
ok('switching to EN re-translates with tl=en and remembers it', (await p.locator('.k-g').first().textContent()).includes(':en') && asked.some((x) => x.startsWith('en:')) && (await p.evaluate(() => localStorage.k_lang)) === 'en');
await p.evaluate(() => { history.pushState({}, '', '/watch?v=zzz'); document.dispatchEvent(new Event('yt-navigate-finish')); }); await p.waitForTimeout(500);
ok('navigating to another video leaves exactly one box', (await p.locator('#kalimat-box').count()) === 1);
mode = 'noar'; await load(); await p.waitForFunction(() => document.querySelector('.k-msg')?.textContent.includes('no ')); ok('video without Arabic captions says so', (await p.locator('.k-msg').textContent()).includes('Arabic captions') || (await p.locator('.k-msg').textContent()).includes('subtítulos'));
mode = 'blocked'; await load(); await p.waitForFunction(() => /No pude|Could not/.test(document.querySelector('.k-msg')?.textContent || '')); ok('empty caption response gives a readable error, no crash', /No pude|Could not/.test(await p.locator('.k-msg').textContent()));
mode = 'ok'; await p.route('**/*', (r) => r.continue());
ok('no JS errors', errs.length === 0, errs.join(' | '));
await b.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL TESTS PASSED'); process.exit(fails ? 1 : 0);

// Run: node arabic/tests/test.mjs   (needs playwright; serves the app from a local static server)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module'; const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const srv = http.createServer((req, res) => { let f = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)); if (f.endsWith('/')) f += 'index.html';
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
await new Promise((r) => srv.listen(0, r)); const BASE = `http://localhost:${srv.address().port}/`;
let fails = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) fails++; };
const browser = await chromium.launch(); const errors = [];
const mk = async (dev) => { const c = await browser.newContext({ ...(devices[dev] || {}), serviceWorkers: 'block' }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };

let p = await mk('iPhone 13'); await p.goto(BASE);
ok('home lists the demo lesson', (await p.locator('.lcard').count()) === 1 && (await p.locator('.lcard').textContent()).includes('Saludos básicos'));
await p.click('.lcard'); await p.click('#pp');
const seen = []; for (let i = 0; i < 40; i++) { seen.push(await p.locator('.w').count()); await p.waitForTimeout(100); }
ok('words appear one by one while playing (1 → 2 → 3, then next phrase restarts at 1)', seen.includes(1) && seen.includes(2) && seen.includes(3), seen.join());
await p.click('#rs'); await p.waitForTimeout(900);
ok('gloss under each word + sentence translation in the caption', (await p.locator('.w .a').first().textContent()) === 'مرحبا' && (await p.locator('.w .g').first().textContent()) === 'hola' && (await p.locator('#cap').textContent()).includes('¿Cómo estás?'), await p.locator('#words').textContent());
await p.click('.w >> nth=0'); ok('tapping a word pauses and opens its card', (await p.locator('.modal .big').textContent()) === 'مرحبا' && (await p.locator('.modal').textContent()).includes('marḥaban'));
await p.click('#sv'); ok('word can be saved', (await p.locator('#sv').textContent()).includes('Guardada'));
await p.click('#cl'); await p.click('[data-lang=en]'); ok('English meanings', (await p.locator('.tl').first().textContent()).includes('Hello! How are you?'));
await p.click('.nav a >> nth=1'); await p.waitForSelector('.vrow'); ok('saved word listed in Words', (await p.locator('.vrow').count()) === 1 && (await p.locator('.vrow').textContent()).includes('hello'), await p.locator('.vrow').allTextContents().then(String));
await p.reload(); await p.click('.nav a >> nth=1'); await p.waitForSelector('.vrow'); ok('saved words persist after reload', (await p.locator('.vrow').count()) === 1);
await p.click('[data-del]'); ok('word can be removed', (await p.locator('.vrow').count()) === 0);

// create a lesson (practice clock, no video): stamp every word, save, play it
await p.click('.nav a >> nth=2'); await p.fill('#ti', 'Mi lección'); await p.fill('#wl', 'مرحبا | marḥaban | hola | hello\nكتاب | kitāb | libro | book\n= Hola, libro | Hello, book\n\nشكرا | shukran | gracias | thank you\n= Gracias | Thanks');
await p.click('#go'); await p.click('#pp'); await p.waitForTimeout(600); await p.click('#mk'); await p.waitForTimeout(500); await p.click('#mk'); await p.waitForTimeout(500); await p.click('#mk');
ok('timing tool reports all words marked', (await p.locator('#fin').textContent()).includes('Done'));
await p.click('#sv'); await p.waitForSelector('.words', { state: 'attached' }); ok('saved lesson opens', (await p.locator('h2').first().textContent()) === 'Mi lección');
await p.goto(BASE); ok('sentence translations saved from the creator', JSON.stringify(JSON.parse(await p.evaluate(() => localStorage.getItem('kalimat.lessons')))[0].lines) === JSON.stringify([{ es: 'Hola, libro', en: 'Hello, book' }, { es: 'Gracias', en: 'Thanks' }]));
ok('custom lesson persists', (await p.locator('.lcard').count()) === 2);
ok('no horizontal overflow on phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await p.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/arabic-home.png' : '/dev/null' });
await p.click('.lcard >> nth=0'); await p.click('#pp'); await p.waitForTimeout(1500); await p.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/arabic-lesson.png' : '/dev/null' });

p = await mk('iPad (gen 7)'); await p.goto(BASE); await p.click('.lcard'); ok('tablet layout fits', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
ok('no JS errors', errors.length === 0, errors.join('|'));
await browser.close(); srv.close(); console.log(fails ? `\n${fails} FAILED` : '\nALL TESTS PASSED'); process.exit(fails ? 1 : 0);

// TEST ONLY: full customer + owner flow in real Chromium against the local stack (run-local.sh e2e).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');  // the preinstalled global copy
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:54321/menu/';
const SHOTS = process.env.SHOTS || '';
const OPEN_TIME = new Date('2026-12-17T19:00:00-04:00');  // Thursday 7PM in Trinidad: every branch open
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '\n  ', e.message.split('\n').slice(0, 8).join('\n   ')); }
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

const browser = await chromium.launch();
const errors = [];
async function ctx(opts) {
  const c = await browser.newContext(opts);
  const p = await c.newPage();
  await p.clock.setFixedTime(OPEN_TIME);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  return p;
}
const cust = await ctx({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const owner = await ctx({ viewport: { width: 1280, height: 900 } });
const dish = name => cust.locator('.dish', { has: cust.locator('h4', { hasText: new RegExp(`^${name}$`) }) });

await step('owner signs in and sees an empty live board', async () => {
  await owner.goto(BASE + 'admin.html');
  await owner.fill('#email', 'owner@test.local');
  await owner.fill('#password', 'wrong');
  await owner.click('#login button[type=submit]');
  await owner.locator('#loginError', { hasText: 'Wrong email or password' }).waitFor();
  await owner.fill('#password', 'owner-pass');
  await owner.click('#login button[type=submit]');
  await owner.locator('#adminApp').waitFor();
  await owner.locator('#live', { hasText: 'Live' }).waitFor();
  await owner.locator('#orderList', { hasText: 'No orders here yet' }).waitFor();
});

await step('QR link opens Broadway Arima, table 7, open now, breakfast shown unpriced', async () => {
  await cust.goto(BASE + '?branch=broadway-arima&table=7');
  await cust.locator('#branchName', { hasText: 'Broadway Arima' }).waitFor();
  assert.match(await cust.locator('#tableChip').innerText(), /7/);
  assert.match(await cust.locator('#branchStatus').innerText(), /open/i);
  await cust.locator('.cat', { hasText: 'Trini Breakfast' }).waitFor();
  const unpriced = await cust.locator('.price.tbc').count();
  assert.ok(unpriced >= 6, 'unpriced dishes shown as "Price to confirm"');
  assert.equal(await cust.locator('.dish', { has: cust.locator('.tbc') }).locator('button.add').count(), 0, 'unpriced dishes cannot be added');
  await shot(cust, '1-menu');
});

await step('the scanned table survives a reload and is not applied to other branches', async () => {
  await cust.reload();
  await cust.locator('#tableChip', { hasText: 'Table 7' }).waitFor();
  await cust.goto(BASE + '#branch/curepe');
  await cust.locator('#branchName', { hasText: 'Curepe' }).waitFor();
  assert.ok(await cust.locator('#tableChip').isHidden());
  await cust.goto(BASE + '#branch/broadway-arima');
  await cust.locator('#tableChip', { hasText: 'Table 7' }).waitFor();
});

await step('other branches do not show Trini Breakfast', async () => {
  const p = await ctx({ viewport: { width: 390, height: 844 } });
  await p.goto(BASE + '#branch/san-juan');
  await p.locator('#branchName', { hasText: 'San Juan' }).waitFor();
  assert.equal(await p.locator('.cat', { hasText: 'Trini Breakfast' }).count(), 0);
  await p.close();
});

await step('search filters dishes', async () => {
  await cust.fill('#search', 'shrimp');
  await cust.waitForTimeout(300);
  const names = await cust.locator('.dish h4').allInnerTexts();
  assert.ok(names.length > 0 && names.every(n => /shrimp/i.test(n)), names.join());
  await cust.fill('#search', '');
});

let orderId;
await step('customer builds a cart and places an order (TT$45×2 + TT$55 = TT$145)', async () => {
  await dish('Chicken Pizza').locator('button.add').click();
  await dish('Chicken Pizza').locator('[data-add]').click();
  await dish('Chicken Hoagie').locator('button.add').click();
  assert.match(await cust.locator('#cartTotal').innerText(), /TT\$145/);
  await cust.click('#openCart');
  await cust.locator('#sheetTotal', { hasText: 'TT$145' }).waitFor();
  assert.equal(await cust.inputValue('#tableNo'), '7');
  await cust.fill('#custName', 'Test Customer');
  await cust.fill('#notes', 'No onions please');
  await shot(cust, '2-cart');
  await cust.click('#placeBtn');
  await cust.locator('#statusText').waitFor();
  assert.match(await cust.locator('#trackBody').innerText(), /TT\$145/);
  orderId = (await cust.locator('#trackBody b').first().innerText()).replace('#', '');
  await shot(cust, '3-tracking');
});

await step('the order appears on the owner board live (no reload), with alert', async () => {
  const card = owner.locator('.order', { hasText: '#' + orderId });
  await card.waitFor({ timeout: 5000 });
  const text = await card.textContent();
  assert.match(text, /Table 7/);
  assert.match(text, /No onions please/);
  assert.match(text, /TT\$145/);
  assert.ok(await card.evaluate(e => e.classList.contains('is-new')));
  await owner.locator('#newCount', { hasText: '1 new' }).waitFor();
  await shot(owner, '4-board');
});

for (const [btn, text] of [['Start preparing', /being prepared/i], ['Mark ready', /is ready/i]]) {
  await step(`owner taps “${btn}” → customer tracking updates live`, async () => {
    await owner.locator('.order', { hasText: '#' + orderId }).getByRole('button', { name: btn }).click();
    await cust.locator('#statusText', { hasText: text }).waitFor({ timeout: 5000 });
  });
}
await shot(cust, '5-ready');

await step('owner hides a dish (sold out) → it disappears from the customer menu', async () => {
  await owner.click('#t-menu');
  const row = owner.locator('.dish-row', { has: owner.locator(`input[name=name][value="Beef Pizza"]`) });
  await row.locator('input[name=available]').uncheck();
  await owner.locator('#toast', { hasText: 'Hidden from the menu' }).waitFor();
  await cust.goto(BASE + '#branch/broadway-arima');
  await cust.reload();
  await cust.locator('#branchName', { hasText: 'Broadway Arima' }).waitFor();
  await dish('Chicken Pizza').waitFor();
  assert.equal(await dish('Beef Pizza').count(), 0);
});

await step('owner changes a price → customer cart total uses the new price, and so does the database', async () => {
  await dish('Lamb Pizza').locator('button.add').click();  // added at TT$55
  assert.match(await cust.locator('#cartTotal').innerText(), /TT\$55/);
  const row = owner.locator('.dish-row', { has: owner.locator(`input[name=name][value="Lamb Pizza"]`) });
  await row.locator('input[name=price]').fill('58.50');
  await row.getByRole('button', { name: 'Save' }).click();
  await owner.locator('#toast', { hasText: 'Saved' }).waitFor();
  await cust.click('#openCart');  // opening the cart re-reads prices
  await cust.locator('#sheetTotal', { hasText: 'TT$58.50' }).waitFor();
  await cust.fill('#custName', 'Price Test');
  await cust.click('#placeBtn');
  await cust.locator('#statusText').waitFor({ timeout: 5000 }).catch(async () => { throw new Error('not placed: ' + await cust.locator('#formError').textContent()); });
  assert.match(await cust.locator('#trackBody').innerText(), /TT\$58\.50/);
});

await step('a tampered client price is ignored by the server', async () => {
  const r = await cust.evaluate(async () => {
    const d = (await db.from('dishes').select('id').eq('name', 'Chicken Pizza')).data[0];
    return db.rpc('place_order', { p_branch: 'curepe', p_table: 3, p_name: 'Hacker', p_type: 'dine-in', p_notes: '',
      p_items: [{ dish_id: d.id, qty: 1, price: 1 }] });
  });
  assert.equal(Number(r.data[0].total), 45);
});

await step('a stranger (not signed in) cannot read orders', async () => {
  const r = await cust.evaluate(async () => (await db.from('orders').select('*')));
  assert.ok(r.error || r.data.length === 0, 'orders must not be readable');
});

await step('owner uploads a dish photo → it shows on the customer menu', async () => {
  const row = owner.locator('.dish-row', { has: owner.locator(`input[name=name][value="Chicken Pizza"]`) });
  await row.locator('input[type=file]').setInputFiles({ name: 'p.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(new URL('../../logo.jpg', import.meta.url)) });
  await owner.locator('#toast', { hasText: 'Photo saved' }).waitFor();
  await cust.goto(BASE + '#branch/broadway-arima'); await cust.reload();
  await dish('Chicken Pizza').locator('img').waitFor();
  assert.ok(await dish('Chicken Pizza').locator('img').evaluate(i => i.complete && i.naturalWidth > 0));
});

await step('category reorder, statistics and QR cards work', async () => {
  const first = await owner.locator('.cat-block h3').first().innerText();
  await owner.getByRole('button', { name: `Move ${first} down` }).click();
  await owner.locator('.cat-block h3').nth(1).filter({ hasText: first }).waitFor();
  await owner.click('#t-stats');
  await owner.locator('.stat', { hasText: 'Orders today' }).waitFor();
  assert.match(await owner.locator('#statsBody').innerText(), /Chicken Pizza/);
  await shot(owner, '6-stats');
  await owner.click('#t-qr');
  await owner.selectOption('#qrBranch', 'curepe');
  await owner.fill('#qrFrom', '1'); await owner.fill('#qrTo', '20');
  await owner.click('#qrMake');
  assert.equal(await owner.locator('.qr-card').count(), 20 + (await owner.isChecked('#qrPickup') ? 1 : 0));
  assert.match(await owner.locator('.qr-card').last().innerText(), /Table 20/);
  await shot(owner, '7-qr');
});

await step('owner pauses a branch → customers cannot order there; then resumes', async () => {
  await owner.click('#t-settings');
  const form = owner.locator('[data-branch-form="curepe"]');
  await form.locator('input[name=accepting]').uncheck();
  await form.getByRole('button', { name: /Save/ }).click();
  await owner.locator('#toast', { hasText: /Curepe.* saved/ }).waitFor();
  const r = await cust.evaluate(async () => {
    const d = (await db.from('dishes').select('id').eq('name', 'Chicken Pizza')).data[0];
    return db.rpc('place_order', { p_branch: 'curepe', p_table: 3, p_name: 'X', p_type: 'dine-in', p_notes: '', p_items: [{ dish_id: d.id, qty: 1 }] });
  });
  assert.ok(r.error, 'order refused while paused');
  await form.locator('input[name=accepting]').check();
  await form.getByRole('button', { name: /Save/ }).click();
});

await step('keyboard: tabs move with arrow keys; all tap targets ≥ 44px on the customer menu', async () => {
  await owner.focus('#t-settings'); await owner.keyboard.press('ArrowLeft');
  assert.equal(await owner.evaluate(() => document.activeElement.id), 't-qr');
  await cust.goto(BASE + '#branch/broadway-arima'); await cust.reload();
  await dish('Chicken Pizza').waitFor();
  const small = await cust.$$eval('button, a, input, select', els => els.filter(e => e.offsetParent).map(e => [e.getBoundingClientRect(), e]).filter(([r]) => r.height < 44 || r.width < 44).map(([r, e]) => `${e.tagName}.${e.className}:${Math.round(r.width)}x${Math.round(r.height)}`));
  assert.deepEqual(small, []);
  const overflow = await cust.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false, 'no horizontal scroll at 390px');
});

await step('no JavaScript errors in either page', async () => { assert.deepEqual(errors, []); });

await browser.close();
const failed = results.filter(r => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);

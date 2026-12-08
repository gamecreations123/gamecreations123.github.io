import { chromium, devices } from 'playwright';
import { spawnSync } from 'node:child_process';

const BASE = process.env.BASE, PSQL = process.env.PSQL_CMD, SHOTS = process.env.SHOTS;
const q = (sql) => { const [c, a] = process.getuid() === 0 ? ['su', ['postgres', '-c', PSQL]] : ['bash', ['-c', PSQL]];
  const r = spawnSync(c, a, { input: sql, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
let fails = 0; const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); if (!cond) fails++; };

const browser = await chromium.launch();
const ctx = (dev) => browser.newContext({ ...(devices[dev] || {}), ...(dev === 'Desktop' ? { viewport: { width: 1280, height: 800 } } : {}), baseURL: BASE });
const jsErrors = []; const track = (p) => { p.on('pageerror', (e) => jsErrors.push(e.message)); return p; };
const SUCCESS = 'Your appointment request has been submitted successfully. Your appointment is pending confirmation from the salon.';
const SUBMIT = 'form#f .btn:not(.ghost)';

async function book(page, { service, dayIdx = 0, slotIdx = 0, name, phone, notes = '' }) {
  await page.goto('/salon/'); await page.locator('.card', { hasText: service }).click();
  await page.locator('.day.available').nth(dayIdx).click();
  await page.locator('.slot').first().waitFor();
  const slots = page.locator('.slot'); const n = await slots.count(); const slot = slots.nth(slotIdx < 0 ? n + slotIdx : slotIdx);
  const time = (await slot.textContent()).trim(); await slot.click();
  await page.fill('#n', name); await page.fill('#p', phone); if (notes) await page.fill('#o', notes);
  await page.check('input[name=consent]'); await page.click(SUBMIT);
  await page.locator('.done').waitFor(); return time;
}

let tokA, dayA, timeA;
// ===== customer on a phone (Android emulation) =====
{
  const c = await ctx('Pixel 7'); const p = track(await c.newPage());
  await p.goto('/salon/');
  ok('portal shows salon name + services', (await p.locator('h1').textContent()) === 'Maison Aurora' && (await p.locator('.card').count()) === 4);
  ok('no admin link on the public page', !(await p.content()).includes('admin'));
  await p.locator('.card', { hasText: 'Haircut' }).click();
  ok('calendar distinguishes closed and available days', (await p.locator('.day.closed').count()) > 0 && (await p.locator('.day.available').count()) > 0);
  await p.locator('.day.available').first().click();
  timeA = (await p.locator('.slot').first().textContent()).trim(); ok('slots offered', /^\d\d:\d\d$/.test(timeA));
  await p.locator('.slot').first().click();
  await p.fill('#n', 'Ana Test'); await p.fill('#p', '600111222'); await p.check('input[name=consent]'); await p.click(SUBMIT);
  ok('phone without country code is refused', (await p.locator('.err').textContent()).includes('country code'));
  await p.fill('#p', '+34 600 111 222'); await p.fill('#o', 'First visit'); await p.uncheck('input[name=consent]'); await p.click(SUBMIT);
  ok('consent is required', (await p.locator('.err').textContent()).includes('tick'));
  await p.check('input[name=consent]'); await p.click(SUBMIT); await p.locator('.done').waitFor();
  ok('exact "pending" message shown', (await p.locator('.done p').first().textContent()).trim() === SUCCESS);
  await p.screenshot({ path: `${SHOTS}/customer-done-mobile.png` });
  const row = q(`select status||'|'||customer_name||'|'||notes from public.appointments where customer_name='Ana Test'`);
  ok('request stored as pending', row === 'pending|Ana Test|First visit', row);
  tokA = q(`select public_token from public.appointments where customer_name='Ana Test'`);
  dayA = q(`select (starts_at at time zone 'Europe/Madrid')::date from public.appointments where customer_name='Ana Test'`);
  await book(p, { service: 'Manicure', slotIdx: -1, name: 'Bea Test', phone: '+34600333444' });
  await book(p, { service: 'Haircut', slotIdx: 12, name: 'Cleo Test', phone: '+34600555666' });
  await book(p, { service: 'Manicure', slotIdx: 8, name: '<img src=x onerror="window.__xss=1">', phone: '+34600777000', notes: '<script>window.__xss=1</script>' });
  await p.goto('/salon/'); await p.locator('.card', { hasText: 'Haircut' }).click();
  await p.locator(`.day.available[data-d="${dayA}"]`).click(); await p.locator('.slot').first().waitFor();
  const offered = await p.locator('.slot').allTextContents();
  ok('a pending request hides its time from other customers', !offered.includes(timeA), offered.join());
  await c.close();
}

// ===== administrator on a tablet =====
const adm = await ctx('iPad (gen 7)'); const a = track(await adm.newPage());
await a.goto('/salon/admin/');
await a.fill('input[name=email]', 'owner@salon.test'); await a.fill('input[name=password]', 'wrong'); await a.click('#login .btn');
ok('wrong password refused', (await a.locator('.err').textContent()).includes('Wrong'));
await a.fill('input[name=email]', 'stranger@x.test'); await a.fill('input[name=password]', 'pw-stranger'); await a.click('#login .btn');
ok('valid login that is not an admin is refused', (await a.locator('.err').textContent()).includes('not authorised'));
await a.fill('input[name=email]', 'owner@salon.test'); await a.fill('input[name=password]', 'pw-owner-1'); await a.click('#login .btn');
await a.locator('.appt').first().waitFor();
const cardA = a.locator('.appt', { hasText: 'Ana Test' });
const txt = await cardA.textContent();
ok('admin sees name, phone, service, time, notes, status, submission date', ['Ana Test', '+34600111222', 'Haircut', 'First visit', 'Pending', timeA, 'Requested'].every((s) => txt.includes(s)), txt);
ok('XSS payload shown as text, never executed', !(await a.evaluate(() => window.__xss)) && (await a.locator('.appt', { hasText: 'onerror' }).count()) === 1);
ok('pending counter badge', (await a.locator('.nav .badge').textContent()) === '4');
await a.screenshot({ path: `${SHOTS}/admin-home-tablet.png`, fullPage: true });

await cardA.locator('[data-a=accept]').click(); await a.locator('.toast').filter({ hasText: 'confirmed' }).waitFor();
ok('accept -> CONFIRMED in DB', q(`select status from public.appointments where customer_name='Ana Test'`) === 'confirmed');
ok('accept queued a WhatsApp notification with correct data', q(`select kind||'|'||status||'|'||to_phone||'|'||(payload->>'service') from public.notifications n join public.appointments a on a.id=n.appointment_id where a.customer_name='Ana Test'`) === 'confirmed|queued|+34600111222|Haircut & Styling');
await a.click('[data-go=list]'); await a.locator('.appt', { hasText: 'Ana Test' }).locator('.nt').waitFor();
ok('card shows notification as queued, not "sent"', (await a.locator('.appt', { hasText: 'Ana Test' }).locator('.nt').textContent()).includes('queued'));
await a.click('[data-go=home]'); await a.locator('.stats').waitFor();

await a.locator('.appt', { hasText: 'Bea Test' }).locator('[data-a=reject]').click(); await a.fill('#why', 'Sorry, we are full'); await a.click('#go');
await a.locator('.toast').filter({ hasText: 'rejected' }).waitFor();
ok('reject -> REJECTED in DB + notification queued', q(`select a.status||'|'||n.kind||'|'||n.status from public.appointments a join public.notifications n on n.appointment_id=a.id where a.customer_name='Bea Test'`) === 'rejected|rejected|queued');

const before = q(`select starts_at from public.appointments where customer_name='Cleo Test'`);
await a.locator('.appt', { hasText: 'Cleo Test' }).locator('[data-a=resched]').click();
const d0 = new Date(dayA + 'T00:00:00Z'); d0.setUTCDate(d0.getUTCDate() + (d0.getUTCDay() === 6 ? 2 : 1)); const newDay = d0.toISOString().slice(0, 10);
await a.fill('.modal input[name=day]', newDay); await a.locator('.modal .slot').first().waitFor(); await a.locator('.modal .slot').nth(2).click(); await a.click('#go');
await a.locator('.toast').filter({ hasText: 'rescheduled' }).waitFor();
ok('reschedule moves the appointment and confirms it', before !== q(`select starts_at from public.appointments where customer_name='Cleo Test'`)
  && q(`select (starts_at at time zone 'Europe/Madrid')::date||'|'||status from public.appointments where customer_name='Cleo Test'`) === `${newDay}|confirmed`);
ok('reschedule notification carries new + old time', q(`select (payload->>'starts_at') is not null and (payload->>'old_starts_at') is not null from public.notifications n join public.appointments a on a.id=n.appointment_id where a.customer_name='Cleo Test' and kind='rescheduled'`) === 't');

// calendar views
await a.click('[data-go=cal]'); await a.locator('.seg').waitFor();
await a.click('[data-a=calview][data-v=month]'); await a.locator('.mgrid').waitFor();
ok('month view shows appointment counts', (await a.locator('.mday .c').count()) > 0);
await a.screenshot({ path: `${SHOTS}/admin-month-tablet.png`, fullPage: true });
await a.locator(`.mday[data-d="${dayA}"]`).click(); await a.locator('.tl').waitFor();
ok('day view lists the confirmed appointment', (await a.locator('.tl').textContent()).includes('Ana Test'));
await a.click('[data-a=calview][data-v=week]'); await a.locator('.weekgrid').waitFor();
ok('week view lists the confirmed appointment', (await a.locator('.weekgrid').textContent()).includes('Ana Test'));
// manual appointment
await a.click('[data-a=add]'); await a.locator('.modal .slot').first().waitFor();
await a.fill('.modal input[name=nm]', 'Walkin Wanda'); await a.fill('.modal input[name=ph]', '+34 600 888 999'); await a.locator('.modal .slot').last().click();
await a.click('#go'); await a.locator('.toast').filter({ hasText: 'added' }).waitFor();
ok('manual appointment confirmed; notification recorded as skipped (no consent)', q(`select a.status||'|'||a.source||'|'||n.status from public.appointments a join public.notifications n on n.appointment_id=a.id where a.customer_name='Walkin Wanda'`) === 'confirmed|manual|skipped');

// failed notification must be shown as failed, with a retry
q(`update public.notifications set status='failed', attempts=5, last_error='(#131030) recipient not allowed' where appointment_id=(select id from public.appointments where customer_name='Ana Test')`);
await a.click('[data-go=list]'); await a.locator('.appt', { hasText: 'Ana Test' }).waitFor();
const nt = await a.locator('.appt', { hasText: 'Ana Test' }).locator('.nt').textContent();
ok('failed delivery is shown as NOT delivered, with the error', nt.includes('NOT delivered') && nt.includes('recipient not allowed'));
await a.locator('.appt', { hasText: 'Ana Test' }).locator('[data-a=retry]').click(); await a.locator('.toast').first().waitFor();
ok('admin can retry a failed notification', q(`select status from public.notifications n join public.appointments a on a.id=n.appointment_id where a.customer_name='Ana Test'`) === 'queued');
await a.click('[data-a=filter][data-k=status][data-v=rejected]'); await a.locator('.appt.rejected').first().waitFor();
ok('rejected appointments are listed under their filter', (await a.locator('.appt.rejected').count()) === 1);

// services + settings
await a.click('[data-go=serv]'); await a.click('[data-a=svc-edit][data-id=""]'); await a.fill('.modal input[name=name]', 'Gel Pedicure'); await a.fill('.modal input[name=duration_min]', '50'); await a.fill('.modal input[name=price]', '38'); await a.click('.modal .btn:not(.ghost)');
await a.locator('.svc-row', { hasText: 'Gel Pedicure' }).waitFor();
ok('admin created a service', q(`select duration_min||'|'||price from public.services where name='Gel Pedicure'`) === '50|38.00');
await a.locator('.svc-row', { hasText: 'Gel Pedicure' }).locator('[data-a=svc-toggle]').click(); await a.locator('.svc-row', { hasText: 'Hidden' }).waitFor();
ok('removed service is deactivated', q(`select active from public.services where name='Gel Pedicure'`) === 'f');
await a.click('[data-go=set]'); await a.locator('#sf1').waitFor();
await a.click('[data-a=block]'); await a.fill('.modal input[name=from]', newDay); await a.fill('.modal input[name=to]', newDay); await a.fill('.modal input[name=why]', 'Holiday'); await a.click('#go');
await a.locator('.toast').first().waitFor(); await a.waitForTimeout(400);
ok('day off stored', q(`select count(*) from public.time_off where reason='Holiday'`) === '1');
await a.fill('input[name=primary_color]', '#336699'); await a.click('#sf1 .btn');
await a.locator('.toast').filter({ hasText: 'Saved' }).waitFor();
ok('branding saved', q(`select primary_color from public.salon_settings`) === '#336699');
await a.screenshot({ path: `${SHOTS}/admin-settings-tablet.png`, fullPage: true });
await adm.close();

// ===== customer after admin changes =====
{
  const c = await ctx('iPhone 13'); const p = track(await c.newPage());
  await p.goto(`/salon/?s=${tokA}`); await p.locator('.pill').waitFor();
  ok('customer status link shows Confirmed', (await p.locator('.pill').textContent()) === 'Confirmed');
  const tokB = q(`select public_token from public.appointments where customer_name='Bea Test'`);
  await p.goto(`/salon/?s=${tokB}`); await p.locator('.pill').waitFor();
  ok('customer status link shows the rejection', (await p.locator('.pill').textContent()) === 'Not accepted');
  ok('status page leaks no personal data', !(await p.content()).includes('Test') && !(await p.content()).includes('+346'));
  await p.goto('/salon/'); await p.locator('.card', { hasText: 'Haircut' }).click(); await p.locator('.day.available').first().waitFor();
  ok('blocked day is not bookable', (await p.locator(`.day.available[data-d="${newDay}"]`).count()) === 0);
  await p.goto('/salon/'); await p.locator('.card').first().waitFor();
  ok('removed service not listed', (await p.locator('.card', { hasText: 'Gel Pedicure' }).count()) === 0);
  await c.close();
}

// ===== unauthorized access over the real API =====
{
  const c = await ctx('Desktop'); const p = track(await c.newPage()); await p.goto('/salon/');
  const probe = await p.evaluate(async () => {
    const { SUPABASE_ANON_KEY: k } = await import('/salon/config.js'); const h = { apikey: k, Authorization: 'Bearer ' + k, 'content-type': 'application/json' }; const out = {};
    for (const t of ['appointments', 'customers', 'notifications', 'admins', 'services', 'time_off']) { const r = await fetch('/rest/v1/' + t + '?select=*', { headers: h }); out[t] = [r.status, (await r.text()).slice(0, 200)]; }
    for (const f of ['admin_list_appointments', 'admin_accept', 'claim_notifications']) { const r = await fetch('/rest/v1/rpc/' + f, { method: 'POST', headers: h, body: '{}' }); out[f] = [r.status, (await r.text()).slice(0, 120)]; }
    const w = await fetch('/rest/v1/appointments', { method: 'PATCH', headers: h, body: '{"status":"confirmed"}' }); out.patch = [w.status, ''];
    return out; });
  for (const [k, [s, b]] of Object.entries(probe)) ok(`anonymous visitor blocked from ${k}`, s >= 400 && !/Ana|Bea|\+346/.test(b || ''), `${s} ${b}`);
  await c.close();
}

// ===== responsive: no horizontal overflow on phones / tablet / desktop =====
for (const dev of ['iPhone 13', 'Pixel 7', 'iPad (gen 7)', 'Desktop']) {
  const c = await ctx(dev); const p = track(await c.newPage()); await p.goto('/salon/'); await p.locator('.card').first().waitFor();
  const w1 = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await p.locator('.card').first().click(); await p.locator('.day.available').first().click(); await p.locator('.slot').first().click();
  const w2 = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  ok(`customer portal fits ${dev}`, w1 && w2); await p.screenshot({ path: `${SHOTS}/customer-form-${dev.replace(/\W+/g, '')}.png` });
  const p2 = track(await c.newPage()); await p2.goto('/salon/admin/'); await p2.fill('input[name=email]', 'owner@salon.test'); await p2.fill('input[name=password]', 'pw-owner-1'); await p2.click('#login .btn'); await p2.locator('.stats').waitFor();
  ok(`admin dashboard fits ${dev}`, await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); await p2.screenshot({ path: `${SHOTS}/admin-${dev.replace(/\W+/g, '')}.png` });
  await c.close();
}
ok('no uncaught JS errors', jsErrors.length === 0, jsErrors.join(' | '));
await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL E2E TESTS PASSED'); process.exit(fails ? 1 : 0);

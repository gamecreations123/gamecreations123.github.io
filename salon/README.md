# Salon booking system

Public booking page: `/salon/` · Owner dashboard: `/salon/admin/` (the quiz game at the site root is untouched).

**Stack:** static HTML/JS (GitHub Pages) → Supabase (Postgres + Auth + Edge Functions) → WhatsApp Cloud API.
Customers never touch a table: the public page can only call `public_*` functions (availability, create request, own-booking status by private token).
All other access needs a Supabase login that is listed in `public.admins`. Row-level security is on for every table and table grants are revoked from `anon`.

## Status — read this first

| Part | State |
|---|---|
| Database, security, availability, double-booking prevention | Built and **tested** (`bash supabase/tests/run.sh`: 70+ assertions incl. 2 and 30 simultaneous requests) |
| Customer page, admin dashboard | Built. **Browser tests written (`supabase/tests/e2e`) but NOT yet run** |
| WhatsApp sender + delivery webhook (Edge Functions) | Written. **Never executed against Meta** (needs your WhatsApp account) |
| Hosting, Supabase project, WhatsApp account | **Not created** (they must be in your name) |

## Deploy (about 1 hour, plus Meta approval time)

1. **Supabase**: create a project at supabase.com (use **Pro, ~$25/mo** for production: no pausing, backups). SQL Editor → run `supabase/migrations/0001_schema.sql`, then (optional sample services) `supabase/seed.sql`.
2. **Owner login**: Authentication → Users → *Add user* (email + strong password). Then in the SQL Editor:
   `insert into public.admins (user_id) select id from auth.users where email = 'owner@example.com';`
   Also enable Auth → *Providers → Email → disable "Allow new users to sign up"* so nobody else can create accounts.
3. **Connect the pages**: put your Project URL and the **anon public** key in `salon/config.js` (never the service_role key). Commit and push; enable GitHub Pages for the repo. Booking link: `https://<user>.github.io/salon/`.
4. **Salon details**: open `/salon/admin/` → Settings: name, colours, logo/photo URLs, **time zone** (e.g. `Europe/Madrid`), currency, language, opening hours, breaks. Add your services.
5. **WhatsApp** (see below), then deploy the functions:
   ```
   supabase functions deploy send-notifications
   supabase functions deploy whatsapp-webhook --no-verify-jwt
   supabase secrets set WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_APP_SECRET=... WHATSAPP_VERIFY_TOKEN=<any long random text> CRON_SECRET=<any long random text>
   ```
6. **Retries and expiry** (SQL Editor; replace the placeholders):
   ```sql
   create extension if not exists pg_cron; create extension if not exists pg_net;
   select cron.schedule('send-notifications', '* * * * *', $$ select net.http_post(
     url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-notifications',
     headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer <ANON_KEY>','x-cron-secret','<CRON_SECRET>'),
     body := '{}'::jsonb) $$);
   select cron.schedule('expire-pending', '*/10 * * * *', $$ update public.appointments set status='expired' where status='pending' and expires_at <= now() $$);
   ```
7. Until step 5 is done, accepted bookings still work and notifications stay **queued** (the dashboard says "queued", never "sent").

## WhatsApp setup (required for automatic messages)

1. Create a **Meta Business** account → **WhatsApp Business Platform** (Cloud API) app. Add a **dedicated phone number** (not already used in the WhatsApp app).
2. Create a System User token with `whatsapp_business_messaging` (permanent token) → `WHATSAPP_TOKEN`; copy the *Phone number ID* and the app secret.
3. Create these **Utility** templates (language = the salon language, `en` or `es`); body variables must match:
   - `appointment_confirmed`: `Hello {{1}}!\n\nYour appointment at {{2}} has been confirmed.\n\nService: {{3}}\nDate: {{4}}\nTime: {{5}}\n\nWe look forward to seeing you!`
   - `appointment_rescheduled`: `Hello {{1}}, your appointment at {{2}} has been rescheduled.\n\nService: {{3}}\nNew date: {{4}}\nNew time: {{5}}\n\nSee you then!`
   - `appointment_cancelled`: `Hello {{1}}, your appointment at {{2}} ({{3}}, {{4}} at {{5}}) has been cancelled. Please contact us to book another time.`
   - `appointment_rejected`: `Hello {{1}}, unfortunately {{2}} could not accept your appointment request. Please choose another time on our booking page.`
4. Webhook: callback URL `https://<PROJECT_REF>.supabase.co/functions/v1/whatsapp-webhook`, verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`.
5. Consent: the booking form has a required checkbox; the time is stored. Appointments added by staff only send messages if you tick "customer agreed".

## Owner guide

* **Home**: red badge = requests waiting. Press **Accept** (green) to confirm, **Reject** to decline (optional reason), **Reschedule** to propose another time. The customer is notified automatically.
* If a card shows **"Notification NOT delivered"**, the message failed: press *Retry* or *Contact the customer* (phone call / manual WhatsApp).
* **Calendar**: day / week / month. **Add appointment** for phone bookings. **Block time** for holidays, days off or a few hours.
* **Services**: add, edit, *Remove* (hides it from customers; history is kept). **Settings**: hours, breaks, buffer, how long pending requests hold a time, branding, your booking link.
* Pending requests hold their time for 24 h (configurable); after that the time opens up again, and you can still accept it if it is free.

## Costs (estimates, verify before paying)

Supabase Pro ≈ $25/mo · GitHub Pages $0 · domain (optional) ≈ $10–15/yr · WhatsApp: no monthly fee, Meta charges per template message (cents or less, depends on country; check Meta's current price list).

## Known limits (deliberate shortcuts)

* One bookable resource (one chair). Several stylists need a `staff_id` in the overlap constraint.
* Customers cannot cancel themselves; they call the salon. No email/SMS channel (WhatsApp only). Images are pasted as URLs (no upload).
* The buffer is fixed per appointment when it is created; changing it later does not alter existing appointments.
* Staff can have several admin accounts, but all have the same rights.

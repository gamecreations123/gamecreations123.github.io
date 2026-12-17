# Bukhara · Digital QR menu

Customers scan the QR code on their table, choose dishes, and send the order to the kitchen. The owner watches orders arrive live, moves each one through **Received → Preparing → Ready**, and the customer's phone updates on its own. Payment stays at the counter: there is no online payment.

- **Customer menu:** `index.html` (QR codes open `index.html?branch=san-juan&table=7`)
- **Owner panel:** `admin.html` (password login)
- **Database, security rules and menu:** `supabase/schema.sql`

Everything runs on free plans: GitHub Pages (or Vercel) for the pages, Supabase for the database, login, live updates and photos.

---

## How it fits together

```
 Customer phone ──(anon key)──▶ Supabase ◀──(owner login)── Owner panel
   index.html                    · Postgres + Row Level Security
                                 · place_order(): checks dishes, hours, quantities,
                                   prices from the DATABASE, rate limit
                                 · get_order(secret token): one order's status only
                                 · Realtime: new orders → owner, status → that customer
                                 · Storage: dish photos
```

- No framework and no build step: plain HTML, CSS and JavaScript (supabase-js and a QR library are in `vendor/`).
- The website only ever holds the **anon public key**. It can read the menu and call `place_order` / `get_order`, nothing else. Orders, statistics and menu changes need the owner's login, and the database itself checks that (Row Level Security), not the page.

---

## Set it up in 5 steps

### 1. Create the Supabase project (free)
1. Go to <https://supabase.com>, sign up, and click **New project**. Name: `bukhara`. Region: the closest to Trinidad (e.g. *East US*). Save the database password somewhere safe.
2. Wait about a minute for it to start.

### 2. Create the database
1. In Supabase, open **SQL Editor → New query**.
2. Open `supabase/schema.sql` from this folder, copy **all** of it, paste it, click **Run**. You should see *Success*.
   This creates the tables, the security rules, the photo storage and the full menu (4 branches, 6 categories, 42 dishes, with the prices from the current website). There are **no** fake orders: statistics start at zero.

### 3. Create the owner's login
1. **Authentication → Sign In / Providers → Email**: keep Email on, and turn **off** "Allow new users to sign up" (only the owner logs in).
2. **Authentication → Users → Add user → Create new user**: the owner's email and a strong password. Tick *Auto Confirm User*.
3. Back in **SQL Editor**, run (with the owner's email):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'OWNER-EMAIL-HERE';
   ```
   Only accounts in `admins` can see orders or change anything. Repeat for a manager if needed.

### 4. Connect the website to Supabase
1. **Project Settings → API**: copy the **Project URL** and the **anon public** key.
   ⚠️ Never copy the `service_role` key anywhere. This app does not need it.
2. Open `js/config.js` and paste them:
   ```js
   SUPABASE_URL: 'https://abcd1234.supabase.co',
   SUPABASE_ANON_KEY: 'eyJhbGciOi...',
   ```
   (On Vercel you can instead set the variables from `.env.example` and use the build command `node scripts/make-config.mjs`.)
3. **Authentication → URL Configuration → Site URL**: put the address of the menu (step 5).

### 5. Put it online
- **GitHub Pages:** push this folder to the repository; it is served at `https://<user>.github.io/<path>/menu/`. (Here: `https://gamecreations123.github.io/bukhara/menu/`.)
- **Vercel:** *Add New → Project*, import the repository, set *Root Directory* to `bukhara/menu`, *Framework* "Other", *Build Command* `node scripts/make-config.mjs`, add the variables from `.env.example`, then **Deploy**.

Open the address on a phone, place a test order, and watch it appear in `admin.html`. Delete test orders afterwards in **Table Editor → orders** so they don't count in the statistics.

---

## Print the QR cards
1. Open `admin.html`, log in, go to **QR codes**.
2. Choose the branch and tables (e.g. 1 to 20). Tick *Add a pick-up card* for the counter.
3. Check that *Menu address* is the real online address (the QR codes point there).
4. **Generate cards → Print / Save as PDF.** Two cards per A4 page; cut and put them in table stands.
Scan one with a phone before printing them all.

## Using the owner panel every day
- **Live orders:** new orders appear by themselves, glow and show a "new" count. Tap **Turn on sound alerts** once when you open the panel (browsers only allow sound after a tap). Each order has one big button for the next step: *Start preparing → Mark ready → Complete*. The customer sees each change at once. *Cancel* asks first. Filter by branch or status.
- **Menu:** change a price and tap **Save**. Untick **Available** when a dish sells out: it disappears from the menu immediately; tick it again to bring it back. **Photo** uploads a picture (JPG/PNG/WebP under 2 MB). ↑ ↓ change the order of categories. "Add dish" at the bottom of each category. A dish with an empty price shows "Price to confirm" and cannot be ordered.
- **Statistics:** orders and money today and over the last 7 days, money per branch, best sellers, busiest hours. Cancelled orders are not counted.
- **Settings:** change your password at the bottom. Each branch's address, phone and opening hours (a closing time earlier than the opening time means after midnight). Untick **Taking online orders** to pause a branch (busy night, kitchen problem). Outside opening hours the menu can still be browsed but orders are refused.

---

## Security (what the database enforces)
- Every table has Row Level Security. The public can read branches, categories and **available** dishes, and nothing else.
- Customers cannot write to tables directly. Orders go through `place_order()`, which:
  - takes **prices from the database**, never from the phone, and recomputes the total;
  - accepts 1 to 30 lines and 1 to 20 of each dish, only available, priced dishes, and Trini Breakfast only at Broadway Arima;
  - refuses orders when the branch is paused or closed (Trinidad time, including after-midnight hours);
  - checks name, table (1 to 200), order type and notes length;
  - **rate limit:** at most 5 orders per phone/IP every 10 minutes, and 60 per branch every 10 minutes.
- A customer follows their order with a random secret token (in their link). They cannot list or see anyone else's order.
- Only logged-in accounts listed in `admins` can see orders and statistics, change the menu, prices, hours or photos.
- The rate limit identifies phones by IP address. Several phones on the restaurant's Wi-Fi share one IP: if that becomes a problem, raise the `5` in `place_order` in the SQL editor.

---

## Before going live: owner to confirm (TODO-CONFIRM-WITH-OWNER)
1. **Prices for Chicken Gyro and the Trini Breakfast items.** They show "Price to confirm" and can't be ordered until a price is set in **Menu**.
2. **WhatsApp numbers** in `js/config.js`. They are the branch phone numbers; confirm each one has WhatsApp (or empty it to hide the button).
3. **Dish photos.** None are included; upload real photos in **Menu**.
4. **"Weekdays" hours** were read as Monday to Thursday (Friday and Saturday have their own hours). Correct them in **Settings** if needed.
5. The current website's "And More" line is a note, not a dish, so it isn't on the digital menu.

---

## Tests (for developers)
`tests/` holds a local test stack. It never touches the real Supabase project:
- `tests/run-local.sh db`: a throwaway Postgres + `schema.sql` + `db.test.sql` (security, prices, validation, rate limit, hours).
- `tests/run-local.sh e2e`: the above + PostgREST + a small Supabase stand-in (`fake-supabase.mjs`) + a Chromium run of the whole flow (`e2e.mjs`): order → owner board live → status → customer tracking live, sold-out dish hidden, price change in the cart, photo upload, QR cards, pause a branch, keyboard and 44px tap targets.

Needs Postgres 14+, Node 18+, Playwright with Chromium, a PostgREST binary (`POSTGREST=/path/to/postgrest`), and `npm install` in `tests/`. Realtime is exercised against the stand-in, so after deploying, do the live check in step 5 against the real Supabase too.

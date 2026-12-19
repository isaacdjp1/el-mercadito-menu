# El Mercadito — launch checklist

Updated 2026-12-16. **Deployed to production** at https://el-mercadito-menu-six.vercel.app (Vercel team
IC Restaurando, project `el-mercadito-menu`, region yul1, Hobby plan). Supabase project `el-mercadito-menu`
has migrations 1–8 applied (verified by query), public sign-up disabled and the setup code issued; the live
`/setup` reports database, schema, auth and storage OK. The two Boss accounts are not created yet.
Each remaining step waits for the owner's go-ahead.

## Local verification (all passing)

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors (6 intentional `window.location` warnings: full reloads after sign-in/out) |
| `npm run build` | passes |
| `npm run test:unit` | 23 / 23 notifications + MP3 · 29 / 29 promotion pricing + flyer validation · 9 / 9 setup code |
| `npm run test:db` | 144 / 144 (all 8 migrations on PGlite over legacy data, re-run, RLS, fresh DB) |
| `npm run test:setup` | 96 / 96 (first-run setup of the two Bosses on an empty database, production build) |
| `npm run test:e2e` | payments/menu/analytics 107 / 107 · station workflow all pass · accounts 132 / 132 · final features 113 / 113 · menu & promotions 94 / 94 |
| Browser | phone (375 px), tablet (768 px), desktop (1280 px), EN and ES: kitchen, barista, counter, My hours, Boss attendance, staff form, sound settings, customer menu; offer popup → ORDER NOW → cart → order → Spanish kitchen ticket; `/manage`; `/admin/promotions` |

Demo data is reset to a clean state (6 accounts, 6 tables, menu, no orders, payments, shifts or custom sound).

## 1. Supabase project

- [x] Project **`el-mercadito-menu`**, region **Canada (Central), ca-central-1**, created by the owner.
- [x] Migrations 1–7 applied in order in the SQL editor (each verified byte-for-byte before running):
  21 tables, all with RLS; buckets `product-images`, `notification-sounds`, `promotion-flyers`; 16 tables in
  Realtime; browsers read-only; `place_order` server-only.
- [x] **Authentication → Sign In / Providers → "Allow new users to sign up" turned off** (verified after reload).
- [x] Migration 8 `supabase/migrations/20261221000000_initial_setup.sql` applied (verified: 22 tables, all
  with RLS; `initial_setup` private to the server; primary-slot column and unique index; setup open).
- [x] Migration 9 `supabase/migrations/20261222000000_order_flow_push.sql` applied 2026-12-16 before the
  code that uses it was deployed (verified byte-for-byte; 8 order columns, `payments.received_cents`, 3 checks,
  `push_subscriptions` / `push_config` with RLS and no browser access, default estimate 15 min; data intact).
- [x] Migration 10 `supabase/migrations/20261223000000_personal_sounds.sql` applied 2026-12-16 before the
  code that uses it was deployed (verified byte-for-byte; `employee_sound_settings` with RLS, 8 columns,
  6 checks, no browser privileges; private bucket `staff-sounds`, 3 MB, MP3 only; every table still has RLS;
  data intact: 6 orders, 0 payments, 4 employees, 38 products, 41 activity rows).
- [x] Migration 11 `supabase/migrations/20261224000000_daily_numbers_settlements_staff_push.sql` applied
  2026-12-16 before the code that uses it was deployed, after an in-database backup of the touched tables
  (private schema `backup_20261224`: modifier options/groups/links, products, categories, orders, employee
  permissions; RLS on). Verified byte-for-byte (SHA-256 c9f934ee…); data intact (6 orders with their numbers
  and totals, 0 payments, 4 employees, 38 products); business date 2026-12-16 backfilled, counter at #106
  (next order today #107, tomorrow #101); old global unique replaced by (business_date, order_number);
  `daily_order_counters`, `payment_settlements`, `staff_push_subscriptions` with RLS and no browser access;
  `settle_orders` / `place_order` not callable by browsers; Regular Milk free + 3.25% / Oat / Almond / Soy
  +$0.50; optional "Coffee flavour" (7 options, $0.00) on Latte, Cappuccino, Flat White, Mocha, Macchiato,
  Cortado; Latte order Temperature > Flavour > Milk > Coffee; Spanish name/description fixes; nobody can
  change prices until the Boss allows it. The backup schema can be dropped after the restaurant review:
  `drop schema backup_20261224 cascade;`
- [x] Migration 12 `supabase/migrations/20261225000000_cash_tax_option.sql` (optional HST on cash) applied
  2026-12-16 before the code was deployed, after a backup of orders, payments and order_activity in the
  private schema `backup_20261225` (RLS on). Verified byte-for-byte (SHA-256 9767f1b8…); 6 orders and 3
  payments unchanged, all 3 payments marked tax applied, no order with tax removed; new columns and both
  checks present; `confirm_payment_v2` server only (security definer, not callable by browsers); old
  `confirm_payment` kept. Backup can be dropped after review: `drop schema backup_20261225 cascade;`
- [x] Migration 13 `supabase/migrations/20261226000000_bar_order_type.sql` (BAR QR order type) applied
  2026-12-17 before the code was deployed, after a backup of orders, station_tickets and order_items in the
  private schema `backup_20261226` (RLS on). Verified byte-for-byte (SHA-256 fc66e731…); 7 orders, tickets
  and items unchanged, no historical order has a type, check constraint present, `place_order` stores the
  type and is still server-only. Production already has an active table named `BAR` (No. 9).
  Backup can be dropped after review: `drop schema backup_20261226 cascade;`
- [x] Migration 14 `supabase/migrations/20261227000000_kitchen_printing.sql` (kitchen printing: new
  `print_devices` and `print_jobs` tables only) applied 2026-12-18, approved by the owner, after a backup of
  orders, station_tickets and order_items in the private schema `backup_20261227` (RLS on; 15 / 17 / 17 rows,
  content fingerprints identical to the live tables). Verified byte-for-byte in the SQL editor (SHA-256
  2cfe1294…b2fe2, 6,294 bytes). After: orders, tickets, items, payments (9) and settlements unchanged
  (same counts and md5 fingerprints as before); both tables exist and are empty, RLS on, no anon /
  authenticated privileges, kitchen-only trigger and KITCHEN station check present, function not executable
  by browsers. All backup schemas kept (`backup_20261224` … `backup_20261227`).
- [ ] Staff devices: each Barista / Kitchen phone → ☰ → sound → "Notifications on this device" (iPhone: from
  the Home Screen app). Delivery to a real phone must be checked on the device itself.
- [ ] Boss: price modifiers/flavours as wanted in Admin → Menu; grant "Can change prices" only to whom it
  should apply.
- [x] One-time setup code issued 2026-12-16, valid until 2026-12-30: only its hash is in the database; the
  code is in the owner's private file `.data/SETUP-CODE-el-mercadito-menu.txt` (delete it after the setup).
  Re-issue if needed: `npm run setup:code` (infrastructure).

## 2. Connection (no keys typed by hand)

- [ ] In Vercel, connect the Supabase project with the official integration (Vercel → Integrations →
  Supabase → `el-mercadito-menu`). It provides the URL, public key and secret key to the server. The app
  accepts the integration's variable names. The secret key never reaches a browser.
- Optional: `PUBLIC_BASE_URL` (final HTTPS origin; otherwise the site's own address is used),
  `SESSION_SECRET` (otherwise derived from the secret key), `STAFF_LOGIN_DOMAIN`.
- Do not set `DEMO_*` or `SHOW_DEMO_LOGINS` in production.

## 3. First visit: the two Boss accounts (in the website)

- [ ] Open the site: it goes to **`/setup`** ("EL MERCADITO — INITIAL SETUP"). The **Connection** box must
  show ✓ for keys, database, database version, sign-in and storage (checked live). If it shows ✗, the
  message says what is missing.
- [ ] **CREATE ADMINISTRATOR ACCOUNT** → setup code → Boss 1 → Boss 2 → number of tables → **Create both**.
  The setup also loads the published menu, extras and the tables into the empty database.
- [ ] Both Bosses sign in at `/login` (email or username). `/setup` is closed for good.
- [ ] **Staff & accounts** → create the Barista and Kitchen accounts (temporary password or private
  invitation link, language, permissions). No terminal, no `.env` editing.

## 4. Owner review before opening

- [ ] Menu descriptions still say "sourdough toast" / "bacon or sausage" (The Canuck, Smashed Avocado,
  French Omelette, BLT, Deli, Veggie). Update the text in Admin → Menu & products.
- [ ] "Both (bacon & sausage)" is $0.00: set a surcharge if one applies.
- [ ] **Almond and Soy milk are $0.00** and **yogurt instead of potatoes is $0.00**: no published price was
  available. Set the surcharges in Admin → Menu & products → Modifier groups. Oat stays +$0.50.
- [ ] Regular / decaf is offered on Frappe too (assumed espresso-based). Unlink it if the Frappe is made
  without espresso.
- [ ] Check which drinks take milk and leave out any milk a drink can't be made with ("Options offered").
- [ ] Decide each Barista's **Can manage promotions** permission (Staff & accounts). Station product
  creation is on by default for Kitchen and Barista; switch it off per person if not wanted.
- [ ] Create the first promotions and the popup setting in Admin → Promotions & Specials.
- [ ] Upload dish photos (none were available from the old site).
- [ ] Optional: upload the new-order MP3 (≤ 3 MB, ≤ 5 s) in Admin → Settings.

## 5. Vercel

- [x] Project `el-mercadito-menu` in team IC Restaurando, deployed with the Vercel CLI; `vercel.json` pins
  framework `nextjs` and region `yul1` (Montréal, next to Supabase ca-central-1). `.vercelignore` keeps
  `.env*`, `.data` and local uploads out of the upload.
- [x] Supabase connected through the official integration (Supabase org integrations → Vercel), 18 vars in
  Production. Redeploy after any variable change.
- [ ] Hobby is for non-commercial use: move the team to Pro before real trading.
- [ ] Attach the domain, HTTPS only, then set `PUBLIC_BASE_URL`.
- [ ] Smoke test on the real domain: Boss sign-in, place a test order from a table QR, accept it on the
  kitchen tablet (sound plays), take payment as a Barista, check the order in Analytics, clock in/out.
  Then refund or cancel the test order.

## 6. Domain and QR codes

- [ ] The domain must be final **before** printing: QR codes encode `PUBLIC_BASE_URL/menu?table=CODE`.
  Codes are permanent per table; renaming a table doesn't change its QR.
- [ ] Print from Admin → Tables & QR (PNG, ZIP or `/print/tables`).

## 7. Station devices

- [ ] Keep kitchen and barista tablets plugged in, awake (no auto-lock) and on the board page.
- [ ] Tap "Turn on order sounds" once after each browser start (browser autoplay rule).
- [ ] Kitchen printer (after migration 14): Admin → Devices & Printers → Add kitchen printer, then run the
  pairing command on the Windows PC next to the printer (guide: `/print-agent/README.html`). Send a test
  print, place one food order and one drinks-only order, and check that only the food prints, once.

## Known limitations

- **No push notifications.** Sounds play only while a staff screen is open (background tabs included).
  Nothing plays when the browser is closed or the device sleeps.
- **Customer notes are not translated**; they show as typed.
- `CASHIER` remains a value in the Postgres `staff_role` enum (Postgres can't drop enum values) but is
  blocked by a check constraint and has no `roles` row.
- **Time clock is attendance only**, not payroll. Shifts open more than 16 h need Boss review.
  Signing out doesn't clock out.
- Demo mode uses one-process SSE. Production uses Supabase Realtime with RLS (staff receive only their
  station's tickets), plus a 20-second polling fallback.
- The PGlite migration tests can't emulate Supabase Auth or Storage internals. Verify sign-in, an MP3
  upload and a flyer upload once on the real project.
- Flyers that aren't 9:16 are accepted with a warning and shown whole (letterboxed), never cropped.
- Staff-made products have no per-product tax; the global tax applies (as for every product).

## Customer notifications — check on real phones

Automated tests prove encryption, delivery, isolation and expiry against a local push service. Real
delivery has **not** yet been confirmed on physical devices. Before relying on it:

- [ ] Android (Chrome): place an order, tap ENABLE ORDER NOTIFICATIONS, allow; accept it on the Barista
  screen, change the estimate, mark it ready → three notifications; tapping one opens the order.
- [ ] iPhone (iOS 16.4+): open the order in Safari, Share → Add to Home Screen, open it from the Home Screen,
  enable, then repeat the steps above.
- [ ] Desktop Chrome or Edge: same as Android.
- [ ] Turn notifications off on the card → no further notifications for that order.


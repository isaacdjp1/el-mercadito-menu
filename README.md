# El Mercadito — QR Ordering & Restaurant Management

A standalone dine-in ordering platform for **El Mercadito**, 85 Talbot St E, Leamington, Ontario.
Customers scan a table QR code, order in English or Spanish and **pay at the counter** (no online
payment). Orders split automatically into **Kitchen** and **Barista** tickets that staff work in real time
under their own private accounts, each in their own language (English or Latin American Spanish), with
new-order sounds and a built-in time clock. The Boss creates every account, manages tables and QR codes, the menu
and extras, prices, tax, staff and payments, and sees business and per-employee sales analytics built from
confirmed payments.

It is fully independent of elmercaditoleamington.ca. That site was used only as the source for menu
names, descriptions and prices.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Supabase (PostgreSQL, Auth, Realtime,
Storage, RLS) · deployable to Vercel.

---

## Quick start (demo mode, no accounts needed)

```bash
npm install
npm run dev
```

Open http://localhost:3000. Without Supabase credentials the app runs in **DEMO mode**:

- A local demo database (`.data/demo-db.json`) seeded with the real menu (36 active items, 5 categories),
  the Arepas and Tortillas extras, 6 starter tables and demo staff. Demo mode is labelled throughout the UI.
- Demo staff accounts (password `demo1234`; demo mode only, never created in Supabase). Sign in with the
  username **or** the email. During `npm run dev` the sign-in page lists them as one-tap shortcuts; a
  production build (`npm run build && npm start`) never shows them.

| Username | Email | Role | Language | Can reassign |
|---|---|---|---|---|
| boss | admin@demo.local | Boss / Admin (also takes payments) | English | ✓ |
| ana | ana@demo.local | Kitchen | English | |
| luis | luis@demo.local | Kitchen | Español | ✓ |
| sofia | sofia@demo.local | Barista (takes counter payments) | Español | |
| mateo | mateo@demo.local | Barista (takes counter payments) | English | ✓ |
| carla | carla@demo.local | Barista (takes counter payments; was the demo Cashier) | Español | |

- Realtime runs over Server-Sent Events from the same process.
- To reset demo data, delete `.data/demo-db.json` (or use `npm run demo:reset`) and restart, or use
  Admin → Demo data → Reset.

**Clean demo state** (after a reset): the 6 accounts above, 6 tables (Table 1–6), the published menu with
the breakfast modifiers (Meat / Eggs / Bread), Arepas and Tortillas extras, 13% HST, the default new-order
chime, and **no** orders, payments, shifts or audit entries. Existing demo data from an older version is
upgraded in place (version 4): the Cashier becomes a Barista, languages are set, and the new modifier
groups are added and linked.

Demo mode is for trying the system on one machine. Use Supabase for real service.

## Environment variables

Copy `.env.example` to `.env.local`. Nothing secret is ever sent to the browser: only the two
`NEXT_PUBLIC_` values are public by design.

**In production nobody types these.** Connect the Supabase project to the Vercel project with the official
integration (Vercel → Integrations → Supabase): Vercel then provides the URL and keys to the server. The
app also accepts the integration's names (`SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`). `SESSION_SECRET` is optional (derived
from the secret key) and `PUBLIC_BASE_URL` defaults to the site's own address.

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Production | Supabase project URL. Leave all three Supabase values empty for demo mode. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production | Public anon key (RLS applies). |
| `SUPABASE_SERVICE_ROLE_KEY` | Production | **Server only.** Never prefix with `NEXT_PUBLIC_`, never commit. |
| `SESSION_SECRET` | Production (recommended) | 32+ random characters used to sign staff session cookies, e.g. `openssl rand -base64 48`. If unset, a secret is derived from the service-role key. Changing it signs everyone out. |
| `PUBLIC_BASE_URL` | Production | Public origin used in table QR codes and in invitation / reset links, e.g. `https://order.example.ca`. |
| `STAFF_LOGIN_DOMAIN` | Optional | Username-only accounts get an internal Supabase Auth address `username@<domain>` that is never shown or emailed. Default `staff.elmercadito.invalid`. Set once, before creating accounts. |
| `TAX_RATE_BPS` | Optional | Fallback tax in basis points (1300 = 13% HST) until the payments migration stores it in the DB (then edit it in Admin → Settings). |
| `DEMO_DB_FILE`, `DEMO_STAFF` | Demo / tests only | A separate demo database file; `DEMO_STAFF=none` starts with no accounts so the initial setup runs (its code is written next to the file). |
| `DEMO_SESSION_SECRET` | Demo only | Optional secret for demo session cookies. |
| `SHOW_DEMO_LOGINS` | Demo only | `false` hides the demo shortcuts during `npm run dev`; `true` shows them in a demo production build. Ignored with Supabase. |

## Production setup (Supabase + Vercel)

> Status (2026-12-16): Supabase project `el-mercadito-menu` exists with migrations 1–8 applied (9: see LAUNCH.md), public
> sign-up disabled and the setup code issued. Deployed to https://el-mercadito-menu-six.vercel.app (see LAUNCH.md).

1. **Create a Supabase project** (Canada Central region recommended).
2. **Apply the migrations in this order** (SQL editor, one file per run, or `supabase db push`):

   | # | File | What it does |
   |---|---|---|
   | 1 | `20261215000000_init.sql` | Tables, enums, `place_order`, RLS, Realtime, `product-images` bucket |
   | 2 | `20261216000000_payments_extras_analytics.sql` | Pay-at-counter fields, `payments` ledger, `confirm_payment` / `refund_payment`, extras, editable tax, menu corrections |
   | 3 | `20261217000000_cashier_role.sql` | Historical: adds the `CASHIER` enum value that migration 4 uses. Kept separate because Postgres can't use a new enum value in the same transaction that adds it. Migration 5 retires the role. |
   | 4 | `20261217000100_staff_accounts_attribution.sql` | Usernames, login tracking, lockout, session versions, invitation/reset tokens, staff audit log, `orders.handled_by` (backfilled from the first accepted ticket), tighter RLS on employees, audit and tokens |
   | 5 | `20261218000000_barista_payments_language_time_sounds.sql` | **No Cashier role**: Cashier accounts become Baristas, payments are a role rule (Boss + Barista, never Kitchen) enforced by check constraints and RLS; `employees.preferred_language` (en/es); time-clock correction columns on `employee_shifts`; breakfast modifiers (Eggs, Meat incl. "Both", Bread) linked to existing products; `notification-sounds` storage bucket (MP3 only, 3 MB) |
   | 6 | `20261219000000_menu_availability_promotions.sql` | Staff permissions `can_manage_products` (default on) and `can_manage_promotions` (default off); product authorship; "none" ticket labels on optional groups; per-product option exclusions; `promotions` + `promotion_products` (public RLS reads only live offers, no client writes); `order_items.promotion_id` + snapshot; `place_order` v3; Realtime for promotions and option tables; `promotion-flyers` bucket (JPG/PNG/WebP, 6 MB); menu data: Meat → optional **Protein** ("No protein"), milks 3.25% / Oat / Almond / Soy, **Side** (potatoes or yogurt), **Coffee** (regular / decaf) |
   | 7 | `20261220000000_api_grants.sql` | Explicit API privileges, so the app works even when the project was created with "Grant API access to new tables automatically" off: `service_role` full access; `anon` / `authenticated` **SELECT only** (RLS filters rows; no browser writes); `current_staff_role()` executable for RLS; order/payment functions server-only; same defaults for future tables |
   | 8 | `20261221000000_initial_setup.sql` | First-time setup: `employees.primary_admin_slot` (1 or 2, unique, must stay an active ADMIN) and the single-row, server-only `initial_setup` table (hash of the one-time setup code, expiry, failed-attempt lock, claim against simultaneous attempts, completion time). Installs that already have a Boss are marked as set up. |
   | 9 | `20261222000000_order_flow_push.sql` | Order management, additive only: `orders.accepted_by/at` (whole-order acceptance), `cancel_reason`, `refund_review` (paid order cancelled → Boss decides; nothing is refunded automatically), preparation estimate `prep_minutes` (5–240, 5-minute steps), `prep_started_at`, `prep_updated_at/by`; `payments.received_cents` (cash handed over, for change); server-only `push_subscriptions` (one row per order and browser) and `push_config` (VAPID key pair when not set in env); setting `default_prep_minutes` = 15. Backfills only empty columns from existing tickets and activity; no row is deleted or rewritten. |
   | 10 | `20261223000000_personal_sounds.sql` | Personal notification sounds, additive only: server-only table `employee_sound_settings` (one row per employee: optional personal MP3 path/name/size/duration, `volume_pct` 0–100 default 80, `muted`; checks for ≤ 3 MB, ≤ 5 s, path `staff/<employee>/<uuid>.mp3`, sound fully described or absent; cascades with the employee; RLS on, no browser privileges) and the **private** Storage bucket `staff-sounds` (MP3 only, 3 MB). The restaurant default sound and every existing row are untouched. |
   | 11 | `20261224000000_daily_numbers_settlements_staff_push.sql` | Launch release, additive only. **Daily order numbers**: `orders.business_date` (America/Toronto, backfilled from `created_at`), numbers unique per business day (`orders_business_date_number_key`; the old global unique is dropped, every existing number kept), server-only `daily_order_counters` (seeded from existing days), `place_order` v4 takes the next number with a row lock, starting at #101 each day. **Table settlements**: server-only `payment_settlements` (idempotent by `client_request_id`) and `payments.settlement_id`; `settle_orders()` locks the selected unpaid orders, refuses the whole settlement if any is no longer unpaid, rounds cash once to 5¢ (on the highest-numbered order), card exact, and writes one `confirm_payment` row per order. **Staff push**: server-only `staff_push_subscriptions` (one device = one employee, per station). `modifier_options.archived_at` (archive / reactivate), `employees.can_edit_prices` (default off). **Coffee options** (once, only if the menu exists): Regular Milk added free as the default, 3.25% / Oat / Almond / Soy set to +$0.50; optional "Coffee flavour" group (7 flavours, $0.00) linked to Latte, Cappuccino, Flat White, Mocha, Macchiato, Cortado; drink option order Temperature → Flavour → Milk → Coffee. Spanish wording fixes applied only while the text is still the original. Orders, payments and history untouched. |
   | 12 | `20261225000000_cash_tax_option.sql` | **Optional HST on cash**, additive only. `orders.tax_waived_cents / tax_waived_by / tax_waived_reason`; `payments.tax_applied` (default true — every existing payment stays "taxed"), `tax_waived_cents`, `tax_waived_by`, `tax_waived_reason`, with a check that a waiver only exists on a cash row with no tax, an employee and a reason. New `confirm_payment_v2()` (server only) locks the order, recomputes tax and cash rounding from the order row and rejects any other total, refuses no-tax on card, without a reason, or when the order has no tax, and writes a `TAX_REMOVED` activity row. The old `confirm_payment()` is kept for table settlements and the previous deployment. Existing orders and payments are not modified. |
   | 13 | `20261226000000_bar_order_type.sql` | **Order type for the BAR QR**, additive only. Adds `orders.order_type` (`'DINE_IN'` / `'TAKEAWAY'` or NULL, with a check) and re-creates `place_order()` to store it, otherwise identical to migration 11. Only BAR orders carry a type; regular table orders and all historical orders stay NULL. Needed because no existing column could hold it. The app ignores the column until it exists, so the code can be deployed before or after it. |
   | 14 | `20261227000000_kitchen_printing.sql` | **Kitchen printing**, additive only (new tables, nothing existing changed). `print_devices` (paired Kitchen Print Agents: KITCHEN only, printer settings, SHA-256 hash of the device token and of the short-lived pairing code, heartbeat) and `print_jobs` (persistent print queue with a unique idempotency key per ticket and printer, status, attempts, backoff, claim expiry). A trigger refuses any job that is not for a KITCHEN ticket of the same order, not for a KITCHEN device, or whose payload contains a non-kitchen item. Both tables server-only (RLS on, no browser privileges). The kitchen auto-acceptance needs no schema change; the app works before this is applied (only printing needs it). |

   Postgres can't remove an enum value, so `CASHIER` stays in the `staff_role` type for history, but its
   `roles` row is deleted (the foreign key blocks it) and a check constraint forbids it.

   Every migration is additive and safe to re-run; existing orders, payments and employees are kept.
   They are tested on PGlite with `npm run test:db` (see Testing).
3. **In Supabase → Authentication → Sign In / Providers, turn off "Allow new users to sign up".** Accounts are
   created only through the app (server-side, with the secret key).
4. **Connect Supabase to Vercel** with the official integration (no keys copied by hand), and deploy when
   authorised. Serve over HTTPS only (session cookies are `Secure` in production).
5. **Open the site.** With no Boss account yet, every visit to `/` or `/login` goes to **`/setup`**
   ("EL MERCADITO — INITIAL SETUP"). It shows whether the server is really connected (database, schema
   version, sign-in service, storage: checked live), asks for the one-time **setup code**, then the two
   Boss accounts, and on Supabase also loads the published menu, extras and the starter tables into the
   empty database. See [Initial setup](#initial-setup-two-boss-accounts).
6. **Everything else happens in the app**: the Bosses create Barista and Kitchen accounts in
   **Admin → Staff & accounts**. Set `PUBLIC_BASE_URL` (or just use the final domain) **before printing QR codes**.

`npm run seed:supabase` still exists for infrastructure use (menu, extras and tables only, never Boss accounts).

## Initial setup (two Boss accounts)

The first time the site is opened, and only while no Boss account exists, `/setup` shows
**EL MERCADITO — INITIAL SETUP** → **CREATE ADMINISTRATOR ACCOUNT**:

1. **Setup code**: a one-time code (`XXXX-XXXX-XXXX-XXXX`, 80 bits) handed over with the installation.
   Only its SHA-256 is stored, in a table browsers can't read. It expires after 14 days; 10 wrong codes lock
   the setup for 15 minutes. Issue a new one with `npm run setup:code` (infrastructure only). In demo mode the
   server writes it to `.data/demo-db.setup-code.txt`.
2. **Boss 1** and **Boss 2**: full name, email, username, password + confirmation, language. Emails, usernames
   and passwords must differ between the two; passwords follow the staff rules (10–72, letter + number).
3. **Review → Create both**: one request creates both accounts in Supabase Auth (passwords hashed by Supabase,
   never stored by the app) and in `employees` (role ADMIN, every permission, `primary_admin_slot` 1 and 2).
   A database claim lets only one request run the setup; the unique slot makes a third primary Boss
   impossible; any failure rolls back both accounts. Then the setup closes **permanently**: `/setup`
   redirects to sign-in and the endpoints answer 410.

The two **primary Bosses** can't be deactivated or given another role (app and database check), so the
restaurant always keeps two full administrators. Their passwords can still be reset by the other Boss.
There is no public registration anywhere. Setup endpoints accept same-origin JSON only.

## Staff accounts

There is **no public registration**. The sign-in page has no sign-up link, `/register` does not exist, and
every account API requires an active Boss session.

**Roles**

| Role | Lands on | Can do |
|---|---|---|
| Boss / Admin | `/admin` | Everything: menu, prices, tables, staff accounts, payments, refunds, all reports |
| Kitchen | `/kitchen` | Food tickets only |
| Barista | `/barista` | Drink tickets **and counter payments** (`/cashier`, "Counter payments"): confirm cash/card, optional card tip. No refunds, no reports, no prices |

There is no separate Cashier role any more. Taking payments is a **role rule**, not a toggle: the Boss and
every Barista can, Kitchen staff never can (enforced in the server and by a database check constraint).
Moving someone from Barista to Kitchen removes payment access immediately. Kitchen and barista staff can
additionally get **Can reassign** (shift lead: take over or pass tickets).

Every account has a **language** (English / Español), set by the Boss and switchable by the employee with
the EN/ES switch on any staff screen. It's saved on the account, so it follows the person to any device.

**Creating an account** (Admin → Staff & accounts → New account): full name, email and/or username, role,
permissions, and either
- a **temporary password** that the person must change at first sign-in (`/account/password`), or
- a **private invitation link** (`/account/setup?token=…`, valid 72 h, single use) for the person to choose
  their own password. The link is shown once to the Boss to share in person or by private message; only a
  SHA-256 hash of it is stored.

**Passwords**: 10–72 characters with at least one letter and one number. Hashed with scrypt (demo) or by
Supabase Auth (production). Never stored or logged in plain text.

**Forgot password** (`/login/forgot`): there is no email provider, so the request flags the account for the
Boss (shown at the top of Staff & accounts). The answer is the same whether or not the account exists, and
requests are throttled. The Boss then sets a temporary password or creates a one-time **reset link**
(24 h).

**Boss controls per account** (Staff & accounts → an employee): edit, change role, activate/deactivate,
reset password, **sign out everywhere**, **unlock**, and the full audit history (sign-ins, failed attempts,
lockouts, role and permission changes, resets, who did what and when), plus online status, last sign-in,
last activity, shifts and recent order activity. Safeguards: the Boss can't demote or deactivate their own
account, and the last active Boss can't be removed.

**Sessions & lockout**
- Sessions are signed, `httpOnly`, `SameSite=Lax` cookies (14 h, one long shift). Each account has a `session_version`;
  bumping it invalidates every cookie for that person at once. That happens on deactivation, role change,
  password reset or change, "sign out everywhere", and **sign-out** (so a copied cookie can't be replayed;
  signing out therefore also ends that person's sessions on other devices).
- In Supabase mode the cookie must also match a live Supabase Auth session for the same user.
- 5 wrong passwords lock the account for 15 minutes (the Boss can unlock early). Error messages never reveal
  whether an account exists.
- Staff with a temporary password can't use any staff page or API until they choose a new one.

## Routes

| Route | Who | Purpose |
|---|---|---|
| `/menu?table=CODE` | Customers | Bilingual menu, modifiers, cart, place order (no account) |
| `/order/:id?token=…` | Customers | Live order status, per station |
| `/setup` | Owner, once | **Initial setup**: connection status, one-time setup code, the two primary Boss accounts. Closed for good afterwards (redirects to `/login`) |
| `/login` | Staff | Sign in with email or username (no registration) |
| `/login/forgot` | Staff | Ask the Boss for a password reset |
| `/account/setup?token=…` | Invited staff | Set a password from a one-time invitation or reset link |
| `/account/password` | Signed-in staff | Change own password (forced after a temporary password) |
| `/time` | Signed-in staff | **My hours**: clock in / out, live session timer, today / week / month, last 14 days, previous shifts |
| `/manage` | Kitchen, Barista, Boss | **Menu & availability** for the station: switch products, options (milks, proteins…) and extras on/off; create and edit the station's own products; promotions (view, or manage with permission) |
| `/kitchen` | Kitchen, Admin | Food tickets |
| `/barista` | Barista, Admin | Drink tickets |
| `/admin` | Admin | Overview, live orders, sales, station and staff activity |
| `/admin/orders` | Admin | Filter by date, status, table, station, employee; detail and history |
| `/admin/tables` | Admin | Add, rename, deactivate or remove tables; QR PNG, ZIP, print |
| `/admin/analytics` | Boss | Revenue KPIs, pending orders and payments, cash vs card, by table, product/category/extra, **sales by employee**, daily/weekly/monthly/custom range, CSV |
| `/admin/analytics/employees/:id` | Boss | One employee's profile: sales over time, tickets accepted and completed, items prepared (by product), payments handled, hours worked and shifts, order history |
| `/admin/cashier`, `/cashier` | Boss, Baristas | "Counter payments": pending payments; record cash/card actually received; optional card tip; refunds (Boss) |
| `/admin/time` | Boss | **Hours & attendance**: who is clocked in now, hours by employee (today, week, month, any range), every shift, corrections with a reason, missing entries, shifts needing review |
| `/admin/products` | Admin | Products, prices, photos, stations, availability (out of stock), categories, modifiers, archive/restore |
| `/admin/promotions` | Boss | **Promotions & Specials**: flyers, offers, prices, dates, popup settings |
| `/admin/extras` | Admin | Extras & add-ons: name, quantity included, price, photo, availability, where offered |
| `/admin/settings` | Admin | New-order sound (upload / preview / replace / remove MP3), tax rate and label |
| `/admin/staff` | Boss | Create accounts (password or invitation), roles, permissions, online status, last sign-in, resets, unlock, sign out everywhere, activation, audit history |
| `/print/tables` | Admin | Printable QR sheet (2 per page) |

## How it works

### Order flow
Customer scans table QR → `/menu?table=CODE` → cart → **POST `/api/orders`**. The server:

1. Resolves the table by its permanent code and rejects unknown, removed or deactivated tables.
2. Loads the live products, modifier groups and options, and rejects unavailable items, foreign or
   unavailable options, and missing or excess required choices.
3. **Computes every price server-side in integer cents** (base + modifier deltas) × qty, adds 13% HST
   (configurable). Prices sent by the client are ignored.
4. Calls `place_order()`, one Postgres transaction that inserts the master order, one
   **station ticket per station** and the items, and logs `ORDER_PLACED`.
5. **Duplicate protection**: the client sends a `clientRequestId` (UUID) per cart. It is a unique
   column, so retries and double taps return the existing order.

### Payments (pay at counter)
- Checkout shows **Subtotal, HST and Total** and "Please pay at the counter." / "Por favor, realiza tu pago
  en caja." The customer does not choose a method, enter card data or add a tip; the order API rejects any
  such fields (400).
- Every order starts `PENDING`. Statuses: `PENDING`, `PAID`, `REFUNDED`, `CANCELLED`. Kitchen, barista and
  counter screens show **Unpaid / Paid · Cash / Paid · Card** ("Sin pagar / Pagado · Efectivo / Pagado ·
  Tarjeta").
- The Barista (or the Boss) records the method actually used in **Counter payments**:
  - **Cash**: the final amount (after HST) is rounded once to the nearest 5¢ (`…1, …2 → …0`; `…3, …4 → …5`).
    No tip on cash.
  - **Card**: exact cents. An optional tip can be typed into a private field on the counter screen. Tips
    are never added automatically and never taxed.
  - HST applies the same way to both methods.
- Subtotal, tax, tip, rounding and total are stored separately; the database enforces
  `total = subtotal + tax + tip + rounding`. Each confirmation or refund writes one row to the append-only
  `payments` ledger with who and when. A paid order can't be confirmed twice and must be refunded (Boss
  only) before it can be cancelled.
- Tax is set in **Settings** (13% HST by default). Each order keeps the rate it was placed with.
- **No online payment.** HST is charged on cash and card alike by default.
- **No tax on cash (per transaction).** In the payment dialog, when **Cash** is selected the cashier sees
  **Charge tax (13%)** (selected by default) and **No tax (0%)**. No tax needs a reason and updates the summary
  at once (subtotal, HST $0.00, cash rounding as usual, total). The server recomputes everything from the
  order (`counterTotals`, then `confirm_payment_v2` checks it again) and never uses amounts sent by the
  browser. Card always charges HST; switching methods returns to "Charge tax". The order keeps its subtotal
  and items; its HST becomes what was actually charged ($0.00) and the removed amount, employee and reason
  are stored on the order and the payment and in a `TAX_REMOVED` activity event. Shown as **No tax** in the
  order history list, the Boss's order detail (with amount, employee and reason), recent orders, and as
  "No tax (0%)" on the customer's order page (the reason stays staff-only). Table settlements always charge
  HST. Refunds return exactly what was collected.

### Recent orders by table and table settlement
- Barista board → **Recent orders / Pedidos recientes** (the Boss: **Admin → Table balances**, any business
  day). Today's orders plus anything unpaid from the last 24 h, grouped by table but never merged: every
  order keeps its own id, daily number, items, total, payment and status.
- Per table: number of orders, what was consumed (product quantities), subtotal, HST, total, amount paid and
  balance. Filters: all, open, unpaid, partially paid, fully paid, recently completed. Search by table or
  order number.
- Pay one order (the normal counter payment) or tick several and **Settle selected**: the dialog lists each
  order number and its total, the combined balance, method, cash received and change, and needs an explicit
  confirmation. The server (`settle_orders`) locks the orders, refuses everything if one was already paid,
  rounds cash once to 5¢ on the combined amount (the cent difference goes on the highest-numbered order),
  charges card exactly, and writes one payment row per order linked to the settlement, attributed to the
  employee. Unselected orders are never touched. Retrying the same settlement (same request id) never pays
  twice.

### Daily order numbers
Order numbers restart at **#101** every day at midnight **America/Toronto**. Each order also stores its
`business_date` and keeps its permanent UUID; numbers are unique within a business day (database
constraint) and taken with a row lock, so simultaneous orders never share a number. History is never
renumbered. Customers, tickets, the counter and admin history show the number; admin history also shows
the business day and can search by number.

### Coffee options
Drinks ask in this order: size (if any) → temperature (Hot / Iced, only where the product offers it) →
flavour → milk → other (regular / decaf). **Flavours** (Hazelnut, Vanilla, Caramel, Pistachio, Banana,
Sugar-Free Caramel, Salted Caramel) are optional, one at most, never pre-selected, $0.00 until the Boss sets a
price. **Milks**: Regular Milk free (default); 3.25%, Oat, Almond and Soy +$0.50 each. Everything comes from
the database: the Boss edits groups, names (EN/ES), prices, min/max and product links in **Admin → Menu**, and
can **archive / reactivate** options (archived options leave the menu, past orders keep their snapshot). The
Barista switches each flavour or milk on/off in real time; the server re-validates every choice and price.
The ticket shows exactly what was chosen (e.g. *Iced · Vanilla · Oat Milk (+$0.50)*).

### First visit: welcome and language
The first time a phone opens the QR menu it shows the El Mercadito logo and a bilingual welcome with
**ENGLISH** / **ESPAÑOL**. The choice is saved in that browser (`em_lang`) and applies to the whole customer
experience; returning customers never see it again, and the EN/ES switch in the header changes it any time.
The animation is a short fade, off with *reduce motion*. Employees keep their own language preference.

### View my order
After ordering, a floating **View my order / Ver mi pedido** button (receipt icon, safe-area aware, above the
cart bar) opens the order; with several active orders from the same phone it opens a small panel listing
them. The list lives only on that phone with each order's private token, so no one else's order can appear,
and delivered + paid or cancelled orders drop off by themselves.

### Keep the screen on while waiting (Wake Lock)
The order-tracking page asks the phone to keep its screen on (Screen Wake Lock API) while the order is
**Sent / Accepted / Preparing**, and releases it as soon as the order is **Ready**, completed or cancelled,
or the customer leaves the page. Phones drop the lock when the page is hidden (another app, screen locked);
it is requested again when the page is visible and the order is still being prepared. No other page uses it.
Supported in Chrome/Edge on Android and computers, Safari 16.4+ on iPhone/iPad in the browser, Home Screen
apps on iOS 18.4+, Firefox 126+. Where it is unsupported or refused (older iOS, battery saver), a small
dismissible note says the screen may turn off and that the order keeps going.

### Analytics
All money figures come from the `payments` ledger: only confirmed payments count, and refunds are
subtracted on the day they happen. Pending (outstanding), cash, card, tips, tax and rounding are reported
separately. The page checks itself: chart buckets, tables, methods, and product plus extra revenue must
add up to the same totals, and any mismatch is listed under "Reconciliation". Dates are bucketed in
Toronto time; weeks start on Monday. The Boss dashboard also shows orders in progress, completed orders
and outstanding (unpaid) payments.

### Sales attribution by employee
Three different things are tracked and reported **separately**, so no revenue is counted twice:

| | Who | Source | Counts as revenue? |
|---|---|---|---|
| **Order owner** | The first employee to accept *any* of the order's station tickets. Another station accepting its own ticket later does **not** change the owner. The Boss can reassign the owner on the order page (logged). | `orders.handled_by` | **Yes**: each payment belongs to one order, each order to at most one owner |
| **Preparation** | Who marked each item ready / completed each ticket | `order_items.ready_by`, `station_tickets.completed_by` | No (activity) |
| **Payment confirmation** | Who recorded the payment at the counter (a Barista or the Boss) | `payments.recorded_by` | No (activity) |

Per employee: orders owned, completed orders, net sales, collected, average order value, tickets accepted,
tickets completed, items prepared (and which products), payments handled and their amount, refunds, and
hours worked, with a series by day, week or month over any date range (presets: today, 7 / 30 days, this
month, this year, custom), a comparison chart and a profile page. Only the Boss sees these reports;
employees see only their own hours (`/time`). Orders nobody
accepted appear as **Unattributed**, and *Σ employees + unattributed = total sales* is checked on every
report.

### Extras & add-ons
Extras (initially **Arepas**: 1 order = 2, $10.00; **Tortillas**: 1 order = 3, $3.00) are data, not code.
Each one can be offered on specific products and/or whole categories, sold on its own, or both. Attached
extras are snapshotted on the order item; standalone extras become their own order lines and go to the
extra's station.

### Station workflow (Kitchen and Barista)
**Kitchen: hands-free.** Its ticket is **received automatically** the moment the order is placed (status
ACCEPTED, nobody assigned, recorded as `TICKET_AUTO_RECEIVED`), appears on the kitchen screen with the
sound and a NEW highlight, and goes to the kitchen printer. The cook's only action is **✓ READY** (any
kitchen employee; a conditional update, so two cooks tapping together can't complete it twice). READY
records the employee and time on the ticket and its items, updates the customer's tracking and moves the
ticket to the "Ready · waiting for pickup" rail, where **Picked up** is optional. An accidental READY (or
Picked up) can be undone **only by the Boss**: "↩ Undo READY (Boss)" on the kitchen screen asks for a
reason, puts the ticket back in the queue as received (items too) and steps the customer's order back from
Ready; within 12 h of READY, never for cancelled orders, payments untouched, logged in the order history
(`TICKET_REOPENED`) and the staff audit log (`KITCHEN_READY_UNDONE`). Kitchen employees get 403. The automatic receipt
does **not** accept, pay or ready the customer's order: until the counter accepts it or the kitchen marks it
ready, the order and its kitchen ticket still show as *received* to the customer. The Barista can still
cancel an order until the kitchen marks its food READY (then it needs the Boss); the kitchen screen
announces the cancellation. A kitchen ticket still waiting as NEW from the last 12 h (e.g. placed before
this version) is received when the kitchen board loads; older tickets are never touched.

**Barista: unchanged.** Ticket: **NEW → ACCEPTED → PREPARING → READY → COMPLETED** (or CANCELLED).

- **Accept**: a conditional update (`WHERE status='NEW' AND assigned_employee_id IS NULL`), so exactly one
  employee wins a race. That employee becomes the ticket's assignee.
- **Start preparing**, **Mark item ready**, **Item done / handed over**, **Mark all ready**, **Complete
  ticket**: only the assignee (or an admin) can act. Other staff get "assigned to X".
- **Reassign / take over** needs the `can_reassign` permission (shift leads) or the Admin role, and is
  logged.
- Items are tracked individually: `accepted_by/at`, `prepared_by` + `started_at`, `ready_by/at`,
  `completed_by/at`. Tickets record `accepted_by`, `started_by`, `completed_by` and their timestamps.
- Ticket status is derived from its items. The **master order** status is derived from its tickets: it
  becomes READY only when every station is ready, and COMPLETED only when every station item is completed.
- Every transition writes `order_activity` (employee, from → to, timestamp). Admin → Orders → an order
  shows this full preparation history.
- Boards update live and show elapsed time (amber after 8 min, red after 15). The kitchen screen shows,
  without opening anything: a large order number, table or BAR with For Here / Takeaway, time received and
  minutes elapsed, quantities and product names in large type, each choice on its own labelled line
  (**Eggs: Over Easy · Bread: White Bread**) in the employee's language, extras, item notes and the order's
  notes / allergies as the customer wrote them, and one large READY button. Oldest first, several
  columns on landscape tablets (3 at 1280 px), one column on phones; no prices or payment status.
- New orders play a sound and show a notification (see *Notifications*). **Clock In / Clock Out** sits in
  every staff header (see *Time clock*).
- Barista tickets show **Unpaid** until a Barista or the Boss confirms, then **Paid · Cash** or **Paid ·
  Card**. Baristas reach the counter from their board ("$ Counter"). The kitchen sees no payment details.
- Kitchen and barista staff never see financial reports or price editors.

### Automatic kitchen printing (Kitchen Print Agent)
A website cannot print silently to a printer, so a small agent runs on a **Windows PC** next to the kitchen
printer: `public/print-agent/el-mercadito-print-agent.mjs` (Node.js 18+, no dependencies), installed with
`install-windows.ps1` as a Windows scheduled task that starts with Windows and restarts if it stops. Setup
guide: `/print-agent/README.html` (linked from **Admin → Devices & Printers**).

- **Pairing**: the Boss adds a kitchen printer and gets a one-time code (8 characters, expires in 15 min,
  stored as a hash). The agent trades it for a random device token (only its SHA-256 hash is stored; the
  token stays in `C:\ProgramData\ElMercaditoPrintAgent`, Administrators only). No admin password or
  Supabase key is ever on the PC. **Remove** revokes the token at once.
- **Flow**: placing an order queues one job per kitchen ticket per active printer with automatic printing
  on (idempotency key `ticket + printer`). The agent polls `POST /api/print-agent/poll` every 4 s
  (HTTPS, works behind any router), claims due jobs, prints, and reports `printed` / `failed`.
- **Kitchen only**, enforced by the server and by a database trigger: KITCHEN tickets, KITCHEN items,
  KITCHEN devices. Drinks, Barista tickets, prices, payments and contact details are never sent.
- **Reliability**: failures retry with backoff (5 s … 5 min, 10 tries, then *failed*); a claim not reported
  within 90 s returns to the queue (crash, restart, network); the agent's local journal of printed job ids
  prevents a second copy after a crash between printing and reporting; jobs not printed within 3 h are
  marked failed instead of printing late; open kitchen tickets that missed a job are re-queued. The order
  and the kitchen board never wait for the printer.
- **Printers**: ESC/POS thermal printers by USB (Windows spooler, RAW) or network (TCP 9100), 58 or
  80 mm, PC850 accents or plain ASCII; non-ESC/POS Windows printers in plain-text mode.
- **Admin → Devices & Printers**: online/offline (heartbeat within 45 s), printer chosen from the PC's
  list or IP address, paper width, ticket language, automatic printing on/off, test print, pending and
  failed jobs, retry / cancel, reprint. Reprints (also from the kitchen screen) say *** REPRINT *** on
  paper and are recorded in the order history; printer changes go to the staff audit log.

### Language per employee
Each employee has `preferred_language` (`en` / `es`). Staff screens load in that language; the EN/ES switch
saves a change to the account (`POST /api/account/preferences`). Translation happens **at display time**:
every order item keeps a snapshot with the canonical product / option ids and both the English and Spanish
names (product, modifier group, option, extra), so the same order shows in English to one cook and in
Spanish to another, and old orders follow later language changes. If a name is missing in one language the
other is shown, then a neutral "—", so a choice is never hidden. Customer free-text notes are not
translated. Accounting never depends on language.

### Breakfast and drink options
Stored in the database as ordinary modifier groups (Admin → Menu & products → Modifier groups), so the Boss
can rename options, set prices, mark options unavailable, change whether a group is required, and link
groups to other products. Each product can also leave out some of a group's options ("Options offered" in
the product form, e.g. no soy on the Matcha). Prices start at $0.00 except the published +$0.50 oat milk.

| Group | Options (EN / ES) | Products |
|---|---|---|
| **Protein** (optional) | Bacon / Tocino · Sausage / Salchicha · Both (bacon & sausage) / Ambos. Nothing chosen → the ticket says **No protein / Sin proteína** (one line, never contradictory) | The Canuck |
| **Side** (required, potatoes pre-selected) | Potatoes (home fries) / Papas caseras · Yogurt instead of potatoes / Yogur en lugar de papas (a substitution, not an add-on) | The Canuck, French Omelette |
| **Coffee** (required, regular pre-selected) | Regular (caffeinated) / Café regular · Decaf (decaffeinated) / Descafeinado | Espresso, Canadiano, Cappuccino, Latte, Flat White, Macchiato, Cortado, Mocha, Frappe |
| **Milk** (drinks with milk only) | 3.25% Milk (default) · Oat Milk (+$0.50) · Almond Milk · Soy Milk | milk drinks (not Espresso / Canadiano) |
| **Eggs** (required) | Over Easy / Volteados (yema líquida) · Medium / Término medio (yema semilíquida) · Well Done / Bien cocidos · Scrambled / Revueltos · Poached / Escalfados | The Canuck, Smashed Avocado |
| **Bread** (required) | Multigrain Bread / Pan multigrano · White Bread / Pan blanco | The Canuck, Smashed Avocado, French Omelette, Shakshouka, BLT, Deli, Veggie and Monte Cristo sandwiches |

Not linked: Colombian (perico eggs), Huevos Rancheros and Shakshouka (their egg style is part of the
recipe; Shakshouka still gets the bread choice), French Toast, Pancakes, and sandwiches on a bun or
ciabatta. The Boss can link the groups to any of these. The server validates every choice (required,
maximum, belongs to the product, available) and computes the price; the customer menu won't enable
**Add** until required choices are made.

### Station menu management (`/manage`)
Kitchen and Barista staff open **🗂 Menu** from their board. They can switch their station's products,
options and extras on or off (the QR menu updates at once through Realtime, and the server refuses orders
with anything switched off). With **Can add products** (on by default, set per person by the Boss) they can
create products for their own station: names and descriptions EN/ES, price, category, photo, availability
and option groups. Tax stays the global setting. They can edit or remove products made by station staff;
the Boss's menu items are locked for them except for availability. Removing an ordered product archives it,
so order history is kept. Every change is in the audit log.

They can also edit the **names and descriptions (EN/ES) of every product of their station**, including the
Boss's, and **rename or add options** of their station's groups (e.g. a new flavour). **Prices** — of
products and options — need the Boss's **Can change prices** permission (off by default, per employee);
without it the price fields are locked and the server refuses changes (`PRICE_FORBIDDEN`). Every change is
audited with the employee, time and the fields changed; past orders keep their own names and prices.

### Promotions & Specials
- **Who**: the Boss has full control. A Barista with **Can manage promotions** (off by default, granted per
  person) creates offers with flyers for barista products. Kitchen staff only view.
- **Offer**: internal name, title and description EN/ES, flyer (1080 × 1920, 9:16, JPG/PNG/WebP up to
  6 MB, validated from the file bytes; never cropped or stretched) plus an optional wide flyer for
  desktops, one or more products, pricing (special price, % off, $ off, or featured with no discount),
  start/end (Toronto time), published, popup, priority, button text, and which optional option groups
  are left out.
- **Customer menu**: a ★ Offers tab and a "Special Offers / Ofertas especiales" section; promoted products
  carry an "Offer" badge. The popup shows the flyer over a blurred backdrop with a close button and
  **ORDER NOW / PEDIR AHORA**. The Boss chooses: every time the menu opens, once per visit, or not
  automatically, and either the top-priority offer or all popup offers in turn. Changing category never
  re-opens it.
- **ORDER NOW** asks for any required choices, then adds the bundle to the cart at the offer price
  (option surcharges are added on top) and opens the cart. If a product is off, the offer is marked
  unavailable and can't be added.
- **Server**: the offer must be published and within its dates, and every product and option available.
  The server computes the bundle price and splits it across the items in whole cents. Each order item
  stores the promotion id and a snapshot (title, regular price, discount), so later edits or deletion
  never change past orders. An offer that was sold is archived on delete, not erased.

### Time clock (attendance, not payroll)
- **Employees** clock in and out from any staff header or from **My hours** (`/time`): live session timer,
  today / this week / this month, the last 14 days and previous shifts. Times come from the server.
- **Rules**: one open shift per employee (also a unique index, so two devices pressing at once still make
  one shift); no clock-out without an open shift; employees can only clock themselves and can never edit
  hours. **Signing out does not clock out**, because tablets are shared mid-shift.
- **Totals** are split by America/Toronto day (a shift past midnight counts on both days; weeks start
  Monday; DST-aware). Daily, weekly and monthly totals are sums of the same per-day figures, so nothing is
  counted twice.
- **Interrupted sessions**: a shift left open for more than 16 hours (forgotten clock-out, dead tablet)
  is flagged **Needs review**, shown to the Boss and the employee, and **not counted** until the Boss
  closes or corrects it.
- **Boss** (`/admin/time`): who is clocked in now and since when, hours per employee for today / week /
  month / any range, every clock-in and clock-out, **Correct** (new times + required reason) and **Add
  missing entry**. Corrections keep the original times on the row, record who corrected and why, and write
  `SHIFT_CORRECTED` (before / after / reason) to the audit log. Overlapping, future, reversed or
  over-24-hour entries are rejected. No wages are calculated.

### Notifications (new-order sounds)
- When a new ticket reaches a station, that screen plays the new-order sound and shows a prominent
  notification ("New order #123" / "Pedido nuevo #123"). Changes to an existing ticket (items changed,
  handed to you, order cancelled) show a quieter notification with a soft tone, never the new-order sound.
  Normal progress (accepted, ready) is silent, and your own actions are never announced back to you.
- **No repeats**: each device remembers which tickets it already announced (per station and employee, kept
  24 h), so reloads, reconnects, polling and repeated realtime events never ring twice for the same order.
  Several orders arriving together play one sound. A ticket already waiting when you open the screen for
  the first time on a device doesn't ring.
- Works the same with Supabase Realtime (production), the demo SSE stream and the 20-second polling
  fallback: the board reloads and the alert logic compares what it sees.
- **Per device**: volume, mute and **Test sound** under the 🔔 button. These never change the Boss's
  setting.
- **Autoplay**: browsers block sound until the person interacts with the page. Until then the board shows
  a pulsing **"Turn on order sounds"** button; any tap on the screen also unlocks it.
- **How the sound is played**: the employee's MP3 (or the restaurant default) is downloaded and decoded when
  the board opens and played through Web Audio, which the first tap unlocks. A plain `<audio>` element is not
  used for alerts: iPhone/iPad Safari and Home Screen apps only let it start inside a tap, which made orders
  play the default chime although the **Test** button (a tap) played the custom file. Web Audio also makes the
  volume slider work on iOS. If the file is missing or not playable the default chime plays, and the sound
  panel shows **Last order alert: Played your sound / Played the default chime** with the reason.
- **What it can't do**: the custom sound plays while a staff screen is open (also in a background tab or
  behind other windows on a computer; the tab title shows "(1) ●"). With the app closed, in the background
  on a phone, or the phone locked, only a push notification can arrive, and the browser / operating system
  plays **its own notification sound** — the Web Push standard has no way to pick a custom sound, and
  Chrome, Safari and iOS ignore one. Keep station tablets awake and the board open for the custom sound.

### Custom notification sound
Admin → Settings → **New-order sound**: upload an **MP3, at most 3 MB and 5 seconds**, preview it, replace
it or remove it (back to the built-in chime). The browser checks first for a quick answer; the server then
checks everything again: `.mp3` name and audio MIME type, size, and the real duration by walking the MPEG
audio frames (a WAV, image or script renamed to `.mp3` is rejected). Only validated bytes are written,
under a random server-chosen name, to the `notification-sounds` Storage bucket (public read, MP3 only,
3 MB limit, writes only through the server) or `public/uploads/sounds` in demo mode. The replaced file is
deleted. Uploads, replacements and removals are audited. Open station screens pick up the new sound without
a reload.

### My notification sound (each employee)
On the Barista and Kitchen screens (🔔 button, or ☰ → **My notification sound / Mi sonido de notificación**)
every employee can upload their **own** MP3 (same limits: MP3 only, ≤ 3 MB, ≤ 5 s, checked in the browser
and again on the server), preview it before saving, test it, change the volume, mute/unmute, replace it,
or **restore the default**. What plays: the employee's personal sound → otherwise the restaurant default
set by the Boss → otherwise the built-in chime. Settings are stored on the employee's account
(`employee_sound_settings`), so they follow them to any device after signing in; Barista and Kitchen are
independent and nobody can read or change anyone else's (the API never takes an employee id — it always
acts on the signed-in employee — and the Boss's restaurant sound is a separate setting). Personal files are
kept in the **private** `staff-sounds` bucket (demo: `.data/staff-sounds/`) and are only streamed through
`/api/me/sound/file` to their owner. Alerts are per station and de-duplicated per employee and order, so
one new ticket rings once. Uploads, replacements and removals are audited.

### BAR QR: For Here / Takeaway
The table named **BAR** in Admin → Tables & QR (any capitalisation) is the bar's QR code. After the
welcome/language screen it asks **"Where would you like to enjoy your order?" — Dine In (For Here) /
Takeaway (To Go)**, or in Spanish **"¿Dónde deseas disfrutar tu pedido?" — Para Aquí / Para Llevar**, before
the menu. The choice is kept for that browser tab (each customer's own phone), shown in the header chip and
in the cart (both can change it), and sent with the order. The server requires it for BAR orders and ignores
it for every other table, so Table 1, Table 2… never ask and their orders keep `order_type = NULL`. BAR
orders keep `table_name = "BAR"` (no table number); every scan places its own independent order. The type is
shown on the tracking page (customer's language), on the Barista and Kitchen tickets, at the counter, in
recent orders, in the staff push text and in Admin orders and order detail as **For Here / Para Aquí** or
**Takeaway / Para Llevar**. Payment, HST, cash rounding and settlements are unchanged. To make a table the
BAR QR, rename it to `BAR`; its printed QR code stays the same.

### Tables
Tables are unlimited and numbered automatically (`Table N`, where N is never reused). Each has a
permanent random `code` used in its QR URL. Renaming does not change the QR. Deactivating makes the
QR show a "not taking orders" notice. **Removing archives** the table: it leaves the list, but its
row and all its orders stay in history.

### Security
- All writes go through Next.js route handlers that check the session and role, then use the Supabase
  **service-role key on the server only**.
- **RLS is enabled on every table.** Anonymous users can read only the public menu. Staff can read
  orders, and only their own station's tickets and items (admins see all). This is also what filters
  Supabase Realtime events. No policy grants insert, update or delete to `anon` or `authenticated`.
- `place_order`, `confirm_payment` and `refund_payment` are executable only by `service_role`.
  Payments are readable only by the Boss and Baristas.
- Employees: the Boss reads every row; other staff read only their own. `account_tokens` has no policies at
  all (server only). `staff_audit_log` is readable only by the Boss. Nobody but the server can create
  accounts, change roles or write the audit log, so staff can't create accounts or elevate themselves.
- Account creation, role changes, resets, lockouts, sign-ins and sign-outs are written to
  `staff_audit_log`; order ownership changes to `order_activity`.
- Time records: staff read only their own shifts through the API, nobody but the server writes them,
  only the Boss corrects them (with a reason, audited), and the database rejects a second open shift and
  reversed times.
- Notification sounds: Boss-only upload, server-side MP3 validation, random file names, size/type limits
  on the bucket too.
- Customer order pages need the order's secret token.
- Products, tables, staff and modifier options are archived or deactivated rather than deleted where
  history depends on them. Order items keep a **snapshot** of name, price and chosen options, so menu
  edits never rewrite past orders.

### Customer order notifications — browser support

The order page always updates on its own (every 4 seconds, and immediately when a notification arrives
or the page comes back to the foreground). Web push is offered only where the browser supports it; the
page says honestly when it doesn't. Permission is asked only after **ENABLE ORDER NOTIFICATIONS** is tapped.

| Browser | What the customer gets |
|---|---|
| Android: Chrome, Edge, Samsung Internet, Firefox | Web push from the browser tab. Chrome/Edge also offer **Add to Home Screen** (install button on the card). |
| Desktop: Chrome, Edge, Firefox; Safari on macOS 13+ | Web push from the tab (while the browser is running). |
| iPhone / iPad, iOS / iPadOS **16.4+** | Web push only after **Add to Home Screen** (Apple's rule). The card shows the steps: Share → Add to Home Screen → open El Mercadito from the Home Screen → enable. Each order page has its own manifest, so the icon reopens that order. |
| iPhone / iPad before 16.4, in-app browsers, or notifications blocked | No push; the card says so and the page keeps updating while it's open. |

Pushes carry only the order number and timing (no names, items or amounts). Delivery depends on the
phone's own settings (Focus / Do Not Disturb, battery saver, the browser being allowed to notify).
Automated tests cover encryption, delivery, isolation and expiry against a local push service; real
devices must be checked by hand (see LAUNCH.md).

### Staff notifications on devices (Barista / Kitchen)
- Board → ☰ / 🔔 → **Notifications on this device / Notificaciones en este dispositivo**. Real Web Push
  (service worker, VAPID, server delivery): new tickets for the employee's station, cancellations (to the
  other station) and tickets handed to them, also with the board closed or the phone locked — where the
  browser supports it. Each device belongs to the employee who registered it last (`staff_push_subscriptions`,
  server only); expired subscriptions (404/410) and repeated failures are removed.
- Messages carry the order number and table only. A test notification is sent when a device is turned on;
  the screen only says it was *accepted by the push service* — arrival on the device can't be confirmed by
  the server.
- **Sound**: the employee's custom MP3 plays only while the board is open. In the background the phone uses
  its own notification sound (browsers don't allow custom sounds for web push).
- **iPhone / iPad**: iOS 16.4+ and only from the Home Screen (Share → Add to Home Screen on `/barista` or
  `/kitchen`, open it from there and sign in). **Android**: Chrome, installable as an app. Unsupported
  browsers fall back to Realtime/polling with sound while the board is open.

## Menu data

**Out of stock**: toggle a product's availability in Admin. It stays on the customer menu, greyed out with
an "OUT OF STOCK" / "AGOTADO" label, can't be added to the cart, and comes back the moment it's switched
on again (customer menus update live). Out-of-stock items are never deleted. **Deleting** a product that
has been ordered archives it (restorable from the Archived tab); a never-ordered product is removed.

Corrections applied on 2026-12-16: "Smashed Avo" → **Smashed Avocado**, "Shakshuka" → **Shakshouka**, and
**Burrito Bowl** archived (kept for order history, restorable). Prices were not changed.

Seeded from the published menu on 2026-12-15 (`src/lib/seed/menu.ts`): Brunch (8), Lunch (10),
Coffee (10), No Coffee (5), Smoothies (5), with English and Spanish text and published prices.
Modifiers come only from the menu's own text: hot/iced at the same price, oat milk +$0.50, and the
listed flavours, teas, pinto or black beans, mayo or mustard, plus the owner-requested breakfast choices
(Meat, Eggs, Bread; see above). **No drink sizes are published**, so none are seeded.

**For the owner to review:** some published descriptions still say "sourdough toast" or "your choice of
bacon or sausage" (The Canuck, Smashed Avocado, French Omelette, BLT, Deli, Veggie). The bread choice is now
Multigrain or White, so update the descriptions in Admin → Menu & products. The "Both" meat option starts
at $0.00; set a surcharge there if one applies. Add a "size"-type modifier group in Admin if needed, and barista tickets
will show it on the Size row.

**Photos:** the reference site currently has no usable dish photographs. Its photo `<img>` paths
return 404 and its CSS dish images are plain gradient placeholders. Products therefore start without
photos. Upload real ones in Admin → Menu & products (stored in the Supabase `product-images` bucket,
or `public/uploads` in demo mode). The menu shows them full-width.

## Testing

| Command | What it checks |
|---|---|
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run build` | Production build |
| `npm run test:unit` | Wake Lock controller (acquire, release at Ready / on leaving, re-acquire on return, unsupported / refused); one CAD price format ($0.50 CAD / $0,50 CAD, thousands, negatives, no line breaks); counter totals with and without HST on cash (brief example $3.75 → $4.24/$4.25 or $3.75, rounding both ways, card always taxed); table summary and settlement math (counts, HST, balance, cash rounding once, allocation); business day around Toronto midnight and DST; new-order vs update detection and duplicate suppression; MP3 validation (duration, size, disguised files); promotion pricing, cent allocation, live window; flyer validation (PNG/JPEG/WebP sizes, SVG/GIF/text rejected, 9:16); setup-code format, bias-free alphabet and hashing; notification support per browser (Android, desktop, Safari on Mac, iPhone/iPad tab vs Home Screen, old iOS, blocked); expected ready time, 12:45 PM / 12:45 p. m. in Toronto time, countdown, valid estimates |
| `npm run test:e2e` | With `npm run dev` running in **demo mode** (it resets the demo data). Includes `tests/e2e/final-features.mjs`: no Cashier role, Barista payments and Kitchen refusal, per-employee language, all 30 Canuck combinations, bread on every bread product, required choices and server prices, owner vs preparer vs payment processor, clock in/out, duplicates, totals, corrections with audit, needs-review shifts, MP3 upload limits, realtime alerts. `tests/e2e/personal-sounds.mjs`: Barista and Kitchen upload different sounds and each gets only their own, private file route, 401 signed out, strict schema (no employee id), cross-site refused, non-MP3 / WAV / >5 s / >3 MB / empty rejected, persistence after signing in again, replace, restaurant default and priority, restore default. `tests/e2e/menu-promotions.mjs`: protein / no protein, yogurt substitution, regular/decaf, four milks, per-product exclusions, station availability (option and product off → menu and server), staff-made products and their limits, promotion permissions, flyer upload checks, offer pricing and snapshot, expired/scheduled/unpublished/unavailable offers refused, popup settings. Also: menu CRUD and stock, extras, counter checkout (no customer method/tip), cash rounding and card tips at the cashier, payments and refunds, analytics reconciliation, station workflow, **accounts** (creation with password or invitation, username/email sign-in, weak passwords, lockout and unlock, forced password change, session revocation, deactivation, role change, logout, reset links, forgot password, audit log, no registration, no self-elevation) and **attribution** (owner = first acceptor, no double counting, preparation vs cashier activity, Boss override, role access) |
| `npm run test:setup` | After `npm run build`. Starts its own production server on an **empty** demo database (port 3100) and checks the whole first run: redirects to `/setup`, setup code (wrong code, lock, expiry of the lock, cross-site and non-JSON refused, code stored only as a hash), validation of both Bosses, 5 simultaneous submissions (exactly one wins), setup closed for good, both Bosses sign in (email / username) with full access, primary Boss protection, Barista and Kitchen creation (password / invitation), forced password change, backend permissions, resets, session revocation, deactivation, clock in/out, a QR order through kitchen and counter, and a restart keeping everything. |
| `npm run test:flow` | After `npm run build` (also part of `test:e2e`). Starts its own production server (port 3110) and a local **HTTPS mock push service** that decrypts every message with the test browser's keys. Checks: 3 phones ordering at the same table at the same instant (own ids, numbers, items, HST, totals, payments; tokens can't open other orders), 8 concurrent orders, Barista counter grouped by table, Kitchen/customer refusals, accept once (2 Baristas racing), estimate ±5 with stale-screen protection and limits, cash rounding / received / change, exact card cents, one payment per order (racing confirmations), ready / completed, kitchen-started orders can't be cancelled by a Barista, cancel with reason, paid order → refund review (no automatic refund), full audit history, push: subscribe only with the order's token, endpoint allow-list, cross-site refused, VAPID + aes128gcm, Spanish text, disable, expired (410) subscriptions deleted, no cross-order delivery; site and per-order manifests, icons, Apple Home Screen tags, no-referrer, manifests only for the order's own token. |
| `node tests/e2e/launch-release.mjs` | After `npm run build` (also part of `test:e2e`, port 3120, own mock push service). Daily numbers from #101 with 10 simultaneous orders, admin business date and number search; coffee option order, optional single flavour, Regular free / other milks +50¢ once, flavour switched off or archived refused, reactivation, snapshot kept; station text/option editing and price permission with audit; recent orders by table, settlement (cash rounding, change, per-order allocation, idempotent retry, already-paid refusal, card exact, Boss view); staff push per device and station (test message, new ticket, cancellation to the other station, reassignment, expired device removed, unsubscribe) and the customer "being prepared" push. |
| `node tests/e2e/cash-tax.mjs` | After `npm run build` (also part of `test:e2e`, port 3130). Cash with HST by default (client totals ignored), cash without HST (reason required, rounding, removed amount / employee / reason on order and payment, audit event), card always taxed and no-tax refused on card, where the status shows (customer page without the reason, recent orders, history), 5 simultaneous confirmations → exactly one payment, kitchen and anonymous refused, refund of a no-tax payment, other payments untouched. |
| `node tests/visual/alert-sounds.mjs` | Local demo server only. In headless Chrome with iPhone's rule (an `<audio>` element may start only inside a tap), places Barista and Kitchen orders and checks **which file actually played**: each employee's own MP3, through Web Audio, at their volume; nothing when muted; the default chime (with the reason) when the file is missing or not audio, or when no sound is set; and the "Last order alert" line in the panel. Same requirements as the sweep below. |
| `node tests/visual/bar-order-type.mjs` | Local demo server only (adds a table named BAR there). Server rules (BAR requires For Here / Takeaway, regular tables ignore it), the question in English and Spanish, cart and tracking labels, two independent BAR orders, no question on a regular table, Barista board and Admin labels, no offer popup behind the question, and the tracking-page wake lock (held while preparing, released at Ready, re-requested on return). |
| `node tests/visual/responsive-sweep.mjs` | Against a **local demo** server only (`BASE=http://localhost:3000`, `LANG_SWEEP=es` for Spanish). Opens 31 customer and staff screens (menu, product sheet with every option group, offer popup and sheet, cart, order tracking, admin pages, boards, payment dialog) in headless Chrome at 14 sizes from 320×568 to 1920×1080 plus phone landscape, and reports page overflow, off-screen elements, clipped or spilling text, overlapping text, dialogs outside the viewport, and JS errors; saves a screenshot of each. Needs Google Chrome and `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i --no-save playwright-core`. See `RESPONSIVE-AUDIT.md`. |
| `node tests/e2e/kitchen-printing.mjs` | With `npm run dev` (part of `test:e2e`). Kitchen auto-receipt (order not accepted by it, Barista ticket still NEW, customer still sees received), simultaneous and retried orders (one ticket each), READY only (two cooks at once: one wins; Barista blocked; food-only → customer READY), Boss-only printer API, then pairs the **real agent** with a fake network ESC/POS printer: one print per ticket with every modifier and no drinks/prices, drinks-only orders never print, printer offline → retried → printed once, agent restart, crash recovery from the journal, reprint marked, test print, auto-print off, cancel / retry, removal revokes the token. |
| `node tests/unit/print-format.mjs` | Ticket layout (part of `test:unit`): 58 / 80 mm widths, order number, table / BAR, For Here / Takeaway, quantities, choices, extras, notes, reprint marking, Spanish, PC850 accents, ASCII mode, cut command, Barista items and payment details never printed. |
| `node tests/visual/kitchen-board.mjs` | Local demo server only. In Chrome: the one-time sound step, orders appearing with no tap, NEW highlight, the sound playing, every detail on the card, no drinks or payments, font and button sizes, READY moving the ticket, several orders at once, refresh, BAR + Takeaway, no sideways scroll from 320 to 1920 px (portrait and landscape), Spanish, and Admin → Devices & Printers. |
| `npm run test:db` | Applies all fourteen migrations to an in-memory Postgres (PGlite) over legacy data and checks constraints, the `handled_by` backfill, the Cashier → Barista conversion (payment history kept), languages, time-clock constraints, the breakfast modifiers and links, the sound bucket, migration 6 (Protein/Side/Coffee/milks, promotion constraints, `place_order` v3 snapshot, promotions RLS, flyer bucket, Realtime, history untouched), migration 7 (read-only browser roles, server full access, RLS on every table, a fresh project with no default grants), migration 8 (setup closed on installs with a Boss, open on an empty one, `initial_setup` private and single-row, hash-only, primary slots 1–2 unique, ADMIN-only, can't be deactivated or demoted), migration 9 (new order columns and their limits, backfills only fill empty values, push tables private to the server, default estimate), migration 10 (personal sound limits, one row per employee, Barista and Kitchen independent, private bucket, no browser access, cascade, restaurant settings untouched), migration 11 (Toronto business date backfill, counters seeded, #101 per day with no repeats, retried orders get no second number, settlement allocation / cash rounding once / card exact / idempotent retry / atomic refusal when an order is already paid / unselected orders untouched, staff push constraints, Regular Milk + $0.50 milks, optional flavour group, all server-only), migration 13 (order_type check, historical orders untouched and NULL, TAKEAWAY / DINE_IN stored, two BAR orders stay independent, regular tables NULL, place_order still server-only), migration 14 (orders, tickets, items and payments unchanged; KITCHEN-only devices; one job per ticket and printer; Barista tickets, mixed payloads and mismatched orders refused by the database; server-only tables), idempotency, RLS for every new table, and a fresh database. One-time setup: `npm i --no-save @electric-sql/pglite`. Never touches a real database. |

## Scripts

| Command | |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and serve |
| `npm run seed:supabase` | Infrastructure only: seed menu, extras and tables into an empty Supabase database (never Boss accounts) |
| `npm run setup:code` | Infrastructure only: issue a new one-time code for `/setup` while no Boss exists |
| `npm run demo:reset` | Delete demo data (re-seeded on the next start) |

## Project layout

```
supabase/migrations/   SQL schema, RLS, place_order(), realtime, storage
scripts/               Supabase seeding
src/lib/server/        Server-only: auth, data access (Supabase | demo), order workflow, admin services
src/lib/seed/menu.ts   The published menu (EN/ES, CAD cents)
src/app/api/           Route handlers (public order API, station actions, admin)
src/app/menu, order    Customer experience
src/components/        Station board (kitchen/barista), shared UI
src/app/admin          Admin dashboard
```

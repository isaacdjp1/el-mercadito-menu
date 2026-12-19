# Kitchen workflow, iPhone sound and automatic kitchen printing

Report for the "Master kitchen workflow, iOS audio fix & automatic kitchen printing" request.
Status: deployed to production 2026-12-18 (commits 747db3b, 9b7c949). Migration 14 applied the same day
with the owner's approval, after a backup in `backup_20261227` (see LAUNCH.md). The Boss-only READY
correction and the sound-banner fix below were added afterwards.

## 1. iPhone custom MP3: root cause and fix

**Root cause.** The board played a custom MP3 with an `<audio>` element (`new Audio(url).play()`).
iPhone and iPad Safari, including Home Screen apps, only let a media element start inside a tap. The
"Test" button is a tap, so it worked. A new order arrives through Realtime, not a tap, so `play()` was
refused and the board fell back to the default chime. iOS also ignores `audio.volume`, so the volume
slider did nothing there.

**Fix** (`src/lib/client/sound.ts`):
- The MP3 is fetched and decoded once into an `AudioBuffer`.
- It plays through the Web Audio context that the employee's first tap unlocked. Once unlocked, that
  context may play at any time.
- A gain node applies the volume on iOS too. Mute is respected.
- The last playback (custom / default / muted / blocked, plus the reason for any fallback) is recorded,
  shown in the sound panel, and sent as an `em-alert-sound` event, which the tests read.
- Kitchen and Barista sounds stay independent: each board uses its own station sound or the
  employee's personal sound.
- New on the kitchen screen: a large yellow "Tap here once to turn on order sounds" banner while sound
  is still locked. Any tap on the screen unlocks it and the banner disappears. The banner floats at the
  bottom of the screen and never pushes content down. When it first shipped it sat in the page, so the
  first finger-down of a shift removed it and moved every ticket up about 100 px mid-tap; a tap meant for
  one ticket could land on another. A test now checks that the first tap moves nothing.

**Honest limits.**
- In a page that is open and in front, the custom MP3 plays after one tap per browser start.
- iOS suspends a page's audio when the screen locks or the app goes to the background. No website can
  play its own MP3 then.
- In the background, the only alert is a Web Push notification, which uses the **system sound**, never
  the MP3, and only if the employee enabled notifications from the Home Screen app.
- Kitchen tablets should stay on the board, plugged in, with auto-lock off.

**Automated vs. needs a device.** Automated: headless Chrome with iPhone's rule emulated (a media
element may only start inside a tap). There, the kitchen and barista boards play the custom MP3 for an
order that arrives later, at the chosen volume (`tests/visual/alert-sounds.mjs`, `kitchen-board.mjs`).
Still needed on a real iPhone/iPad: hear the MP3 when an order arrives, check volume and the mute
switch, and check behaviour after locking and unlocking.

## 2. Kitchen: automatic receipt, READY only

**Before:** a cook had to tap Accept, then Start, then Ready.

**Now:**
- When an order is placed, its kitchen ticket is **received automatically**: ticket and items go to
  ACCEPTED, `accepted_at` is set, nobody is assigned, and `TICKET_AUTO_RECEIVED` is logged.
- The ticket appears on every kitchen screen with the sound and a NEW highlight, and goes to the
  printer.
- The cook's only action is **✓ READY**.

The separate states stay separate:

| State | Who / what changes it | Effect of the automatic kitchen receipt |
|---|---|---|
| Customer order status | Derived from all tickets + counter acceptance | **None.** An auto-received kitchen ticket counts as NEW, so the order stays NEW and the customer sees "received". |
| Barista acceptance | Barista taps Accept (unchanged) | None. The barista ticket stays NEW. |
| Kitchen receipt | Automatic on order placement | ACCEPTED, unassigned. |
| Kitchen ready | Cook taps READY | Ticket and items READY; `ready_by`, `ready_at`; cook recorded. |
| Payment | Barista / Boss at the counter (unchanged) | None. Kitchen has no payment permission and sees no payment data. |

**READY:**
- Any kitchen employee or the Boss can tap it.
- It is a conditional update on the ticket's current status, so when two cooks tap together exactly
  one wins and the other gets "already ready" (409). Refreshing or retrying never completes twice.
- It records the cook on the ticket and items, credits them for sales attribution if nobody was, logs
  `TICKET_READY`, and recomputes the order.
  - Food-only order: becomes READY and the customer is notified.
  - Mixed order: becomes "being prepared" until the drink is ready too.
- The ticket moves to the "Ready · waiting for pickup" rail. **Picked up** is optional.

**Safety and history:**
- Idempotent: an order is placed once per `clientRequestId`, and the receipt is a conditional update.
- No duplicate tickets.
- Barista-only orders never create a kitchen ticket.
- Kitchen tickets that were still NEW from the last 12 h are received when the kitchen board loads.
  Older and historical tickets are never touched.
- The Barista can still cancel until the kitchen marks the food READY; after that it needs the Boss.
  Before, the cutoff was when the kitchen started, a step that no longer exists.

### Correcting an accidental READY (Boss only)
- Only the Boss (ADMIN) sees "↩ Undo READY (Boss)", on the ready column and in the picked-up history.
  The server refuses everyone else with 403, so a cook can never undo a completed ticket, even by
  calling the API directly.
- A reason is required (3–200 characters).
- Allowed for a kitchen ticket that is READY or Picked up, within 12 h of READY, on an order that isn't
  cancelled.
- The ticket goes back to the kitchen queue as received and its items back to received. The ready and
  picked-up stamps are cleared, and the customer's order steps back from Ready (or Completed).
- Payment, totals, tips, tax and sales attribution are not touched. Nothing is reprinted.
- It is a conditional update, so a double tap reopens once.
- Logged as `TICKET_REOPENED` (with the reason) in the order history and `KITCHEN_READY_UNDONE` in the
  staff audit log.

## 3. Kitchen screen redesign (`src/components/kitchen-board.tsx`)

**Each ticket shows, without opening anything:**
- Order number (48 px).
- Table or BAR.
- For Here / Takeaway badge.
- Time received and minutes elapsed (amber at 8 min, red at 15).
- Order notes and allergies in a highlighted box.
- Quantity chip and product name (24 px).
- Every choice on its own "Group: Option" line (18 px), extras, and item notes.
- A full-width **✓ READY** button, at least 64 px tall.

**Layout:**
- Tickets are shown oldest first. New tickets get the NEW badge for 3 minutes.
- Columns adapt to the screen: 3 tickets side by side on a 1280 × 800 landscape tablet, with the ready
  rail on the right; 1 column on phones.
- No prices, payment status or customer contact details. Bilingual (EN/ES).
- Printer status chips appear when a printer is paired, plus a reprint link on each ticket.

The Barista board is unchanged.

## 4. Automatic kitchen printing

### Why an agent
A web page cannot print silently. Browsers always show a print dialog, and iPad Safari cannot print
automatically at all. So a small program runs on a **Windows PC next to the kitchen printer**. Connecting
a printer to a tablet does **not** enable silent printing.

### Architecture
```
Customer order ──► placeOrder() ──► kitchen ticket (auto-received)
                         │
                         └─► print_jobs (one per kitchen ticket per active auto-print printer,
                              idempotency key orig:<ticket>:<device>)       ← never blocks the order
Windows PC: El Mercadito Print Agent (Node.js 18+, scheduled task, starts with Windows)
   every 4 s  POST /api/print-agent/poll  (HTTPS, Bearer device token)
              ◄── due jobs (claimed for 90 s) + printer settings
   prints ESC/POS ──► USB printer (Windows spooler, RAW) or network printer (TCP 9100)
   POST /api/print-agent/jobs/<id>  printed | failed (error)
```

**Pairing:**
- The Boss adds a printer in **Admin → Devices & Printers** and gets a code like `ABCD-EFGH`: 8
  characters, valid 15 minutes, single use, stored as a SHA-256 hash.
- The agent trades the code for a random 256-bit device token. Only the token's hash is stored.
- The token stays in `C:\ProgramData\ElMercaditoPrintAgent`, readable only by SYSTEM and
  Administrators.
- Pairing attempts are throttled per IP.
- Remove revokes the token at once and cancels pending jobs.

**Reliability:**
- **Idempotency:** one ORIGINAL job per ticket per printer (unique key, also enforced by the database).
- **Duplicates after a crash:** the agent writes each printed job id to a local journal before
  reporting. After a crash between printing and reporting, it reports instead of printing again.
- **Lost claims:** a job claimed but not reported within 90 s returns to the queue (crash, network,
  restart).
- **Retries:** backoff of 5 s, 10 s, 20 s … up to 5 min. After 10 tries the job is marked *failed*,
  shown in Admin, and logged in the order history.
- **Late prints:** jobs not printed within 3 h are marked failed rather than printed late.
- **Missed jobs:** every 30 s the server re-queues jobs for open kitchen tickets that have none
  (orders placed while the printer was added, or during an outage).
- **Single instance:** a lock file stops two copies of the agent printing at once.
- **Offline / restart:** the queue lives on the server, so the agent catches up when it is back.
- **Orders never wait:** queueing never throws. If the tables are missing (migration not applied) or
  the printer is offline, orders and the kitchen board work normally.

**Status:**
- Online means a heartbeat within the last 45 s.
- Also reported: last seen, last print, last error, agent version, PC name, the PC's printer list,
  pending and failed counts, and the job list.
- The kitchen screen shows a chip per printer: online, offline, or N failed.

### Kitchen only (enforced three times)
1. **Server:** jobs are built only from KITCHEN tickets and only KITCHEN items. Reprints refuse
   non-kitchen tickets. No prices, payment state, customer name or phone are ever in the payload.
2. **Database trigger (migration 14):** refuses a job whose device is not KITCHEN, whose ticket is not
   a KITCHEN ticket of the same order, or whose payload contains a non-KITCHEN item.
3. **Agent:** skips any non-KITCHEN line.

Devices can only have station KITCHEN (check constraint). Only the Boss can add, change, retry, cancel or
remove printers; there is no setting an ordinary employee can change. Kitchen staff (and the Boss) can
reprint a kitchen ticket. The paper says *** REPRINT *** and the reprint is logged in the order history.

### Ticket contents
- Header: "KITCHEN TICKET", restaurant name, order number in double size, table or BAR, For Here /
  Takeaway, time received.
- Each item: quantity and name in bold, choices, extras, item notes.
- "SPECIAL INSTRUCTIONS" with the order notes.
- Paper cut at the end.
- 58 mm (32 columns) or 80 mm (48 columns). PC850 code page keeps Spanish accents; ASCII mode is for
  printers without it. English or Spanish per printer.

### Printer compatibility
| Printer | Connection | Status |
|---|---|---|
| ESC/POS thermal (Epson TM-T20/T88, Star TSP100 in ESC/POS mode, Xprinter, Rongta, MUNBYN, HOIN…) on USB | `WINDOWS`: installed Windows printer, RAW bytes through the spooler | Implemented; **not yet tested on a real Windows PC** |
| ESC/POS thermal with Ethernet/Wi-Fi | `NETWORK`: TCP port 9100 | Implemented and **tested end to end** against a simulated network printer |
| Any other Windows printer (laser, inkjet) | `TEXT`: plain text through Out-Printer | Implemented, untested on hardware; no cut, no large type |
| Star printers in Star mode, Bluetooth-only printers, iPad AirPrint | — | Not supported |

### Windows installation
Full guide: `/print-agent/README.html`, linked from Admin → Devices & Printers.
1. Install Node.js 18 or later (LTS) on the kitchen PC, and the printer's Windows driver (USB) or note
   its IP address (network).
2. Admin → Devices & Printers → **Add kitchen printer**, then copy the command shown.
3. On the PC, open PowerShell **as Administrator** in the folder with the downloaded agent files and run:
   `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Code ABCD-EFGH`
   This checks Node, copies the agent to Program Files, pairs, and registers the scheduled task "El
   Mercadito Print Agent". The task runs at startup as SYSTEM and restarts every minute if it stops.
4. Back in Admin, choose the printer from the PC's list (or enter IP and port), set the paper width,
   and press **Test print**.
5. Removal: `uninstall-windows.ps1`, and **Remove** in Admin.

Agent commands: `pair`, `run`, `printers`, `sample` (prints a sample ticket), `preview` (shows the ticket
as text), `status`.

## 5. Security

**The PC holds:**
- No admin password, Supabase key or VAPID key. The only secret is its own device token, stored as a
  hash on the server and revocable from Admin.
- The agent only talks to the site over HTTPS. Pairing refuses plain HTTP, except localhost for
  development.

**Agent endpoints:**
- They accept only a valid device token, and return only that device's jobs and settings.
- Its jobs contain kitchen-only data.

**Database:**
- Both tables are server only: RLS on, no browser privileges, and no execute on the trigger function
  for browser roles.

**Admin:**
- Admin APIs check the session and role on the server: ADMIN to manage, ADMIN or KITCHEN to reprint.
- Printer creation, changes, test prints, pairing codes and removal are written to the staff audit log.

**Out of scope:** no change to payments, HST, rounding, settlements or the Barista workflow. Orders are
never merged.

## 6. Database changes: migration 14 (applied 2026-12-18)

- File: `supabase/migrations/20261227000000_kitchen_printing.sql`
- SHA-256: `2cfe129492d4ce4c468156b60a62db63c5343f34c8c1fdfe0496b474cc3b2fe2` (6,294 bytes, 109 lines)
- Creates the tables `print_devices` and `print_jobs`, two indexes, the trigger function
  `print_jobs_kitchen_only()` and its trigger, RLS, and grants.
- Additive and re-runnable (`if not exists`). **No existing table, row, function or policy is changed.**
- The automatic receipt and READY flow need **no** migration. Until migration 14 is applied, Admin →
  Devices & Printers says printing isn't set up yet and orders work normally. The code can be deployed
  before or after it.
- Tested on PGlite (`npm run test:db`):
  - Applied over existing data with orders, tickets, items and payments unchanged.
  - Re-run safe.
  - Rejects Barista tickets, Barista devices, mixed payloads and tickets from another order.
  - One job per ticket per printer.
  - Tables unreadable by anon and authenticated.
  - A fresh database with all 14 migrations.

Proposed production procedure, only after approval:
```sql
-- 1. Backup (private schema, same pattern as migrations 12–13)
create schema if not exists backup_20261227;
create table backup_20261227.orders          as table public.orders;
create table backup_20261227.station_tickets as table public.station_tickets;
create table backup_20261227.order_items     as table public.order_items;
alter table backup_20261227.orders enable row level security;
alter table backup_20261227.station_tickets enable row level security;
alter table backup_20261227.order_items enable row level security;
revoke all on schema backup_20261227 from public, anon, authenticated;
-- 2. Paste the migration file, after confirming its SHA-256 in the SQL editor.
-- 3. Verify: row counts unchanged; to_regclass('public.print_devices') and
--    to_regclass('public.print_jobs') exist; RLS on; no privileges for anon / authenticated.
```

## 7. Tests

Final local runs, demo mode (no production data touched):

| Suite | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors (11 earlier warnings, none new) |
| `npm run build` | success |
| `npm run test:unit` (11 suites, incl. new `print-format`: 24 checks) | all passed |
| `npm run test:db` (all 14 migrations on PGlite) | 285 passed, 0 failed |
| `tests/e2e/kitchen-printing.mjs` (new: real agent + simulated network printer, Boss-only undo) | 90 passed, 0 failed |
| `tests/e2e/order-flow.mjs` | 121 passed, 0 failed |
| `tests/e2e/launch-release.mjs` | 80 passed, 0 failed |
| `tests/e2e/cash-tax.mjs` | 29 passed, 0 failed |
| other `test:e2e` suites (regression, accounts, final features, payments/menu, promotions, personal sounds, station workflow) | all passed |
| `tests/visual/kitchen-board.mjs` (new, incl. Boss undo and "first tap moves nothing") | 40 passed, 0 failed |
| `tests/visual/alert-sounds.mjs` | 12 passed, 0 failed |
| `tests/visual/bar-order-type.mjs` | 29 passed, 0 failed |

Widths checked on the kitchen screen: 320, 360, 375, 390, 412, 430, 768, 1024, 1280, 1440 and 1920 px,
plus 800 × 1280 and 1024 × 768 tablets in portrait and landscape. None scrolls sideways, nothing is cut
off, and the READY button is at least 64 px tall. Admin → Devices & Printers was checked at 390, 768 and
1280 px.

Full responsive sweep (`tests/visual/responsive-sweep.mjs`): 401 screen × width checks ran. The kitchen and
barista boards passed at every width. Two failures, both on Admin → Table balances at 1024 px wide: amounts
of $200 or more ("$227.72 CAD") are 5 px wider than their column. That screen was not changed here; it shows
up because the test runs left large demo balances. The last three screens (cashier payment dialog,
`/manage`, `/time`) did not finish, because the test computer kept suspending headless Chrome. Those screens
were not changed either.

Existing tests that described the old kitchen Accept / Start flow were updated to the new behaviour. Their
other checks are unchanged.

**Still needs real devices:**
- A real Windows PC with a USB ESC/POS printer: install script, spooler RAW printing, scheduled task
  after reboot, cut command.
- A real network printer.
- Spanish accents on the actual printer's code page.
- iPhone/iPad: the custom MP3 on a live order, volume and mute switch, and lock/unlock behaviour.
- The kitchen screen on the actual 10–11" tablet.

## 8. Limitations

- **Printing needs a Windows PC with Node.js 18+.** No silent printing from iPad, Android tablets or
  browsers. macOS/Linux could run the agent in network mode but have no installer.
- **The scheduled task runs as SYSTEM.** It uses printers installed for all users (normal for USB
  drivers) or network printers. A printer installed only in one user's profile may not be visible.
- **Polling:** each agent makes one small HTTPS request every 4 s (about 21,600 a day). Prints start
  within about 4 s of the order.
- **Undo READY is Boss only** and limited to 12 h after READY. A kitchen employee who taps READY by
  mistake asks the Boss. Picked up is optional; READY tickets stay in the ready rail until someone taps
  Picked up.
- **Background sound:** custom MP3s can't play while an iPhone is locked or the app is in the background.
  Web Push uses the system sound.
- **A Boss on both boards uses one personal sound** for both.
- Jobs not printed within 3 h are marked failed instead of printing late. Reprint them if needed.

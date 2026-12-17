# Notification sound, screen wake lock and BAR order type — December 2026

## 1. Root cause of the custom notification sound problem

The board played custom MP3s with `new Audio(url).play()`. iPhone/iPad Safari and installed Home Screen
apps only let an `<audio>` element start **inside a tap**. Three things follow:

- **"Test" button:** this is a tap, so it played the uploaded file. Upload and selection looked fine.
- **New order:** this arrives from Realtime or polling with no tap, so `play()` was refused (`NotAllowedError`).
- **Fallback:** the code caught the refusal and played the built-in chime. That chime uses Web Audio, which
  the first tap had already unlocked, so staff heard the default sound.

On iOS `<audio>.volume` is also fixed, so the volume slider had no effect on custom sounds.

I reproduced this in Chrome with iPhone's tap rule enforced. Before the fix the custom file was refused and
the default chime played; after the fix the custom file plays.

Upload, storage, per-employee settings, the sound API and Realtime were all correct. Only the playback step
was wrong.

**Fix (`src/lib/client/sound.ts`):**
- **Playback:** the sound is downloaded and decoded when the board opens, then played through the unlocked
  Web Audio context with a gain node, so volume works everywhere.
- **Fallback:** the default chime plays only if no sound is set, or the file is missing or not playable. The
  reason is recorded.
- **Unlocking:** the first tap also plays a silent sample, which older iOS needs. On iOS 17+ alerts are
  allowed to play with the silent switch on. Audio is resumed after the phone wakes.
- **Visibility for staff:** the sound panel now shows **"Last order alert: Played your sound / Played the
  default chime"** and the reason, so staff can see what actually played. It also explains the
  background / locked-screen limit.

**Background and locked screen:** these alerts arrive as Web Push notifications, and the operating system
plays its own notification sound. The Web Push standard has no way to choose a custom sound; Chrome, Safari
and iOS ignore one. A custom MP3 can only play while a board is open on screen (or in a background tab on a
computer). The README and the sound panel say so.

**Independent sounds:** sounds belong to each employee's account. Barista and Kitchen staff are different
accounts, so they have independent sounds. The restaurant default (Boss) applies to anyone without a
personal sound.

## 2. Files and components modified

| Area | Files |
|---|---|
| Sound playback | `src/lib/client/sound.ts`, `src/components/order-alerts.tsx` (decode on load), `src/components/my-sound.tsx` (last-alert line, background note), `src/lib/i18n-staff.ts` |
| Wake lock | new `src/lib/client/wake-lock.ts`, `src/app/order/[id]/order-status.tsx`, `src/lib/i18n.ts` |
| BAR order type | new `src/lib/order-type.ts`, new `src/components/order-type-screen.tsx`, `src/app/menu/page.tsx`, `src/app/menu/customer-menu.tsx` (question, header chip, cart row, payload, offer popup waits for the choice), `src/app/api/menu/route.ts`, `src/lib/server/orders.ts` (validation, storage, customer view, ticket view, push text), `src/lib/server/order-flow.ts`, `src/lib/server/admin.ts`, `src/lib/server/analytics.ts`, `src/lib/types.ts`, `src/lib/server/db/types.ts` |
| Order-type badge | `src/components/ui.tsx` (`OrderTypeBadge`), `src/components/station-board.tsx` (Barista and Kitchen), `src/components/order-controls.tsx` (counter), `src/components/recent-orders.tsx`, `src/components/cashier.tsx`, `src/app/admin/orders/orders-admin.tsx`, `src/app/admin/orders/[id]/order-detail.tsx`, `src/app/admin/analytics/analytics.tsx` |
| Database | new `supabase/migrations/20261226000000_bar_order_type.sql` |
| Tests | new `tests/unit/wake-lock.mjs`, `tests/visual/alert-sounds.mjs`, `tests/visual/bar-order-type.mjs`; `tests/db/migrations.mjs` (migration 13); `package.json` |
| Docs | `README.md` (migration 13, sound playback and its limits, BAR, wake lock, testing) |

## 3. Wake lock

**When it holds the screen on:**
- Only on the order-tracking page.
- Only while the order is Sent / Accepted / Preparing.

**When it lets go:**
- Released at **Ready**, Completed or Cancelled, or when the customer leaves the page. The phone then goes
  back to its normal screen-off timer.
- Phones release it automatically when the page is hidden. It is requested again when the page is visible
  and the order is still being prepared.

**Unsupported or refused:** the page shows a small note that can be dismissed: "Your phone may turn its
screen off while you wait…". If the lock was refused, it is retried on the next tap.

**Device support:**

| Platform | Support |
|---|---|
| Chrome / Edge, Android and computers | Supported (84+) |
| Safari, iPhone / iPad, in the browser | Supported (16.4+) |
| Home Screen apps on iOS | 18.4+ only (earlier versions ignored the lock) |
| Firefox | Supported (126+) |
| Battery saver / low-power mode | May refuse the lock |

## 4. BAR QR identification

**How a table becomes the BAR QR:**
- The BAR QR is the table named **BAR** in Admin → Tables & QR (any capitalisation, spaces ignored).
- Its permanent QR code and table record are unchanged. Renaming a table to `BAR` makes it the BAR QR.

**Customer flow:** after the language screen the customer must choose:

| | Question | Choices |
|---|---|---|
| English | "Where would you like to enjoy your order?" | Dine In — For Here / Takeaway — To Go |
| Spanish | "¿Dónde deseas disfrutar tu pedido?" | Para Aquí / Para Llevar |

The choice is kept per browser tab. It can be changed from the header chip or the cart. The offer popup
waits until a choice is made.

**Server rules:**
- The server identifies BAR from the table record and **requires** the type for BAR orders.
- It **ignores** a type for every other table, so regular orders keep `order_type = NULL`.
- BAR orders keep `table_name = "BAR"` and get no table number.
- Each scan places its own independent order. Payment, HST, cash rounding and settlements are untouched.

## 5. Database migration

**Required:** yes. No existing column could hold the order type: `notes` is the customer's own text and
`payment_method` is fixed.

**What `20261226000000_bar_order_type.sql` does:**
- It is additive and safe to re-run.
- It adds `orders.order_type` (`DINE_IN` / `TAKEAWAY` / NULL, with a check).
- It re-creates `place_order` so it also stores the type; otherwise the function is identical to migration
  11.
- Historical orders are not modified.

**Status:** tested on in-memory Postgres. **Not applied to production.**

**Deploy order:** the database function ignores fields it doesn't know, so the code works before the
migration. However, BAR orders only remember their type once the migration is applied.

## 6. Tests and results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Clean |
| ESLint | 0 errors (11 warnings, all from before this work) |
| `npm run test:unit` | 10 suites pass, including the new wake-lock suite (16 checks) |
| `npm run test:db` | 267 passed, 0 failed (10 new checks for migration 13) |
| `npm run test:e2e` | All 9 suites pass (108, 132, 113, 96, 32, 119, 80, 29 checks…) |
| `next build` | Succeeds |
| `tests/visual/alert-sounds.mjs` (iPhone tap rule enforced) | 12/12 |
| Same rule on the **old** code | Custom file refused, default chime played: root cause confirmed |
| `tests/visual/bar-order-type.mjs` | 29/29 |
| Responsive sweep: menu, cart, tracking, EN + ES, 14 sizes | 56/56 each |
| Order-type screen at 320×568, 390×844, 844×390 landscape, 1280×800 | No overflow; equal-height cards |

**`alert-sounds.mjs` checks:**
- Barista and Kitchen each play their own file, through Web Audio.
- Volume is 35 % after the employee sets it.
- Muted plays nothing.
- A missing file and a file that isn't audio both fall back to the chime, with the reason recorded.
- No personal sound plays the chime.
- The panel shows what played.

**`bar-order-type.mjs` checks:**
- Server rules.
- The question in English and Spanish.
- Takeaway and For Here, shown in the cart and on the tracking page.
- Two independent BAR orders.
- No question on a regular table.
- Barista board and Admin labels.
- No offer popup behind the question.
- Wake lock: held while preparing, released at Ready, re-requested after returning to the page.

## 7. Remaining limitations

**Not tested on real phones:**
- The Xcode iOS Simulator is not set up on this Mac.
- iPhone behaviour was tested by enforcing Safari's tap rule in Chrome, not on Safari itself.
- Before relying on it, test once on the restaurant's actual iPhone/iPad and Android devices: a custom
  sound on a new order, and the tracking screen staying on.

**Background and locked screen:** the operating system's notification sound always plays there. A custom
MP3 there is not possible with Web Push.

**Sounds per account, not per station:** the Boss can open both boards and hears the same personal sound on
each. The restaurant default is one sound for both stations. Separate per-station sounds for one account
would need another migration.

**Production BAR table:** BAR is identified by the table name. I could not read production data, so confirm
the bar's table is named `BAR` in Admin → Tables & QR.

**Older iOS Home Screen apps:** before iOS 18.4 they ignore the wake lock. The discreet note does not appear
there, because the browser reports success.

# Responsive UI audit — December 2026

Scope: every customer screen and every staff/admin screen, in English and
Spanish, at 14 viewport sizes. Visual and layout changes only. There are no
database migrations, no schema changes, and no changes to prices, tax, cart,
order or payment logic.

## How it was tested

`tests/visual/responsive-sweep.mjs` opens 31 screens in headless Google Chrome
against a **local demo** server. It refuses any other host. On each screen it
reports:

- horizontal overflow of the page;
- elements outside the viewport, unless they are inside a horizontal scroller;
- text clipped by its box;
- text spilling out of its own box;
- flex siblings whose text overlaps;
- dialogs that leave the viewport or scroll sideways;
- JavaScript errors.

It also saves a screenshot of every run, and the screenshots were reviewed by
eye as contact sheets.

**Viewports:** 320×568, 360×740, 375×812, 390×844, 412×915, 430×932,
480×854, 768×1024 (iPad portrait), 1024×768 (iPad landscape), 1024×1366
(iPad Pro), 1280×800, 1440×900, 1920×1080, plus 844×390 (phone landscape).
Widths below 768 px run with mobile emulation and touch.

**Screens:**
- **Customer:** landing, first-visit welcome / language choice, menu (top and
  scrolled), product sheet (Latte: temperature, flavour, five milks, coffee),
  product sheet with extras (Huevos Rancheros), offer popup, offer sheet, cart,
  order tracking.
- **Staff:** login, forgot password, admin overview, orders, order detail,
  products, extras, promotions, staff, hours, settings, analytics, table
  balances, counter payments (admin), tables & QR, kitchen board, barista
  board, counter payments, payment confirmation (cash → no tax, with the reason
  field), station manager, my hours.

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i --no-save playwright-core
BASE=http://localhost:3000 OUT=/tmp/shots node tests/visual/responsive-sweep.mjs
LANG_SWEEP=es BASE=http://localhost:3000 OUT=/tmp/shots-es node tests/visual/responsive-sweep.mjs
```

## Issues found and fixed

| # | Screen | Issue | Fix | Files |
|---|---|---|---|---|
| 1 | Product sheet: option cards | Name and `+$0.50` price shared one line in a fixed two-column grid, so they overlapped or wrapped badly on phones ("Leche de almendra +0,50 CAD"). | Each option is a card with a radio/check mark, the name, and the price on its own line under the name, so the two can never overlap. A container query, not the screen width, chooses one or two columns: one column below about 430 px, where a word like "(decaffeinated)" would otherwise break mid-word. Cards have equal minimum heights, a ring for the selected state, and `min-w-0` with natural wrapping. | `src/app/menu/customer-menu.tsx` |
| 2 | Product / offer / extra sheets | Quantity + "Add to cart · $X" was at the very bottom of a long sheet and wrapped onto two rows with a stray "·" at the start of a line. | One shared `AddBar`, pinned to the bottom of the sheet while options scroll. On narrow sheets the button shows "Add / Agregar" with the total underneath; on wider sheets it shows the full label. | `customer-menu.tsx`, `src/lib/i18n.ts` (`addShort`) |
| 3 | Product sheet | Group labels (Required / Optional / Choose up to N) and long product names had no wrapping rules. Padding was too wide at 320 px. | Legends wrap; titles use `break-words`; padding is 20 px on phones. | `customer-menu.tsx` |
| 4 | Extras rows in the product sheet | The price could split across lines. | The price never wraps; names wrap. | `customer-menu.tsx` |
| 5 | Cart | Long names or notes could push the line price. | Names and notes wrap; the price stays on one line. | `customer-menu.tsx` |
| 6 | Every text field (iPhone Safari) | 14 px inputs make iOS zoom the whole page on focus. | Inputs are 16 px on phones and 14 px from 640 px up. | `src/app/globals.css` |
| 7 | Prices everywhere | `Intl` es-CA output differs between browsers ("0,50 $", "0,50 CAD", "CA$0.50"). | One formatter: `$0.50 CAD` / `$0,50 CAD`, thousands `$1,234.56 CAD` / `$1.234,56 CAD`, and a non-breaking space before CAD. The same function feeds every screen (96 call sites). | `src/lib/config.ts` |
| 8 | Welcome / language screen | Content was centred with `justify-center` inside a scroll container, so at 320×568 and in landscape the logo and the Español button were cut off and could not be scrolled to. | Safe centring (`my-auto`), bottom safe area, and tighter spacing on short screens. | `src/components/welcome.tsx` |
| 9 | Offer popup | Same centring problem on short or landscape screens. | Safe centring, safe areas, and a smaller flyer on screens under 520 px tall. | `customer-menu.tsx` |
| 10 | Admin order detail | The items table (item + 4 timestamps + amount) was 530 px wide and cut off on phones. | Below 768 px the four timestamps stack under each item: two columns, one at 320 px. Columns are unchanged from 768 px up. | `src/app/admin/orders/[id]/order-detail.tsx` |
| 11 | Admin promotions | The page was 5 px wider than a 320 px screen: a grid without explicit columns grew to its widest child. | `grid-cols-1` (shrinkable tracks), `min-w-0`, tighter card padding on phones. | `src/components/promotions-manager.tsx` |
| 12 | Admin analytics | The employee tables pushed the page 35 px past 320 px. The date-range picker was a pill that became a blob when it wrapped. | The tables scroll sideways inside their own card. The picker is a rounded rectangle when it wraps and a pill from 768 px. The same picker fix applies to Hours and to employee analytics. | `analytics.tsx`, `employees/[id]/employee-detail.tsx`, `attendance-admin.tsx` |
| 13 | Admin analytics tiles | Large amounts overflowed narrow tiles. | The amount never breaks; "CAD" is set smaller and may drop below it. | `analytics.tsx` |
| 14 | Admin overview tiles | Amounts broke mid-word ("$50.00 CA / D"). | New `Money` component: unbreakable amount, smaller "CAD". | `src/components/ui.tsx`, `src/app/admin/overview.tsx` |
| 15 | Admin overview, live orders | At 320 px the price sat in a fixed 72 px box and ran into the NEW badge. | Below 420 px the price and status stack; above that they share a row with a minimum width for alignment. | `overview.tsx` |
| 16 | Admin overview, station cards | "ACCEPTED" did not fit a fifth of the card. | Lower-case labels, slightly larger, without letter-spacing. | `overview.tsx` |
| 17 | Admin products | The inline price button was a fixed 96 px, narrower than "$12.50 CAD". | Minimum width instead of a fixed width; no wrapping. | `src/app/admin/products/products-admin.tsx` |
| 18 | Admin orders table | Time and table wrapped inside cells, making rows tall and cramped. The customer name sat inline. | Time, table and total don't wrap (the table already scrolls inside its card); the customer name sits under the number, truncated. | `src/app/admin/orders/orders-admin.tsx` |
| 19 | Payment confirmation dialog | The confirm button could be below the fold on short screens. At 320 px the dialog was 2 px too wide (a grid without explicit columns). | The confirm button is pinned to the bottom of the dialog, and the grid uses `grid-cols-1`. Same grid fix in the table-settlement dialog. Payment logic is unchanged. | `src/components/cashier.tsx`, `src/components/recent-orders.tsx` |

## Results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Clean |
| `npx eslint src tests/visual` | 0 errors (7 earlier warnings, unchanged) |
| `npm run test:unit` | 9 suites, all pass, including the new `tests/unit/format.mjs` (13 checks on the CAD format) |
| `npm run test:db` | 257 passed, 0 failed |
| `npm run test:e2e` | All suites pass (108, 132, 113, 96, 32 personal-sound, 119, 80 and 29 checks; exit 0) |
| Responsive sweep, English (434 runs) | First run: 23 failures on 4 screens (issues 10–17). After the fixes, every screen that had failed is clean (140/140). |
| Responsive sweep, Spanish (434 runs) | 431/434; the 3 remaining (issues 10 and 19 at 320 px) were fixed and re-checked: 140/140 |
| Offers (popup, card, sheet), both languages | 42/42 each |

## Remaining limitations

- The sweep uses desktop Chrome with mobile emulation (viewport, touch, mobile
  user agent). It is not real iPhone Safari or Android Chrome. Safe-area insets
  (notch, home bar) are honoured in CSS but read as zero in emulation, so check
  them on a real device.
- Wide data tables (admin orders, analytics by table, attendance) still scroll
  sideways inside their card on phones, on purpose: they are reference tables
  with many columns.
- Item names in admin order detail, kitchen, barista and receipts come from the
  menu data. "Leche entera 3.25%" uses a decimal point in Spanish because that
  is how the product is named; menu data was not changed.
- Chart axis labels in analytics use a compact `$12` / `$1k` form, which is
  intended for axes.

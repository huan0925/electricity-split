# Spec — 分表電費分攤工具 v1

Decisions behind this spec: [GRILL.md](GRILL.md).

## Goal
A free static web page a small landlord (1–5 rooms, shared Taipower meter + per-room sub-meters)
opens from LINE, fills in one bill, and gets per-room amounts with the full calculation shown,
reconciled to the bill, ready to paste into LINE. Not a rent system.

## Inputs
| Field | Rule |
|---|---|
| Period dates | 開始日 / 結束日 (`<input type="date">`, inclusive), optional. Set months (≤ 45 days → 1) and season (more days wins, tie → nonSummer); > 70 days or end < start is an error shown under the dates. Added in roadmap item 6. |
| Period label | Auto `115年10/15–12/14` from the dates; free text overrides. Optional. |
| Billing months | 1 or 2 (default 2). |
| Season | `summer` / `nonSummer` (default: nonSummer for Oct–May, summer for Jun–Sep, based on today). Shown for `taipower` and for `seasonal` custom pricing; hidden for `flat` custom pricing (it then only drives the Taipower-bill estimate, and messages do not name a season for an entered bill). |
| Bill total kWh | Integer ≥ 1. Auto-filled as Σ room kWh + public kWh when only public kWh is entered. |
| Actual (Taipower) bill amount (NT$) | Integer ≥ 0. In `custom` mode the field is hidden (internal cap calculation only). Auto-filled with the progressive charge for total kWh × season × billing months; the user can type over it when the real bill differs (clearing it returns to auto). |
| Rooms (1 or more, no upper limit) | name, previous reading, current reading (integers, current ≥ previous). |
| Public kWh | Integer ≥ 0, optional (e.g. a public sub-meter). Auto-filled as total kWh − Σ room kWh. |
| Mode | `taipower` or `custom`. Chosen first (step 1); no default. |
| Custom pricing | `flat` (default, year-round) price, or `seasonal` summer + non-summer prices. Chosen in step 1 with the method. Price > 0 with at most 2 decimals. |
| Charge amount (custom) | Read-only, auto: `round_half_up(totalKwh × price)`: what the rooms add up to. |

## Flow
1. **Choose billing method**: Taipower average price (recommended) or landlord custom per-kWh price.
   For `custom`, the same step asks year-round vs summer/non-summer prices and takes the price(s).
   Steps 2–3 and the result stay hidden until a method is chosen.
2. **Method inputs**: `taipower`: period, months, season, total kWh, bill amount (the split basis).
   `custom`: period, months, season (seasonal pricing only), total kWh, the read-only charge amount.
   No bill amount field and no cap check is shown (Arlo, 2026-12-14).
3. **Rooms and result**: room readings, then the live result and LINE message.

Switching method keeps every value entered. A fixed flat amount per room is not supported.

## Definitions
- `roomKwh_i = current_i − previous_i`; `totalKwh = Σ roomKwh_i + publicKwh`.
  Give either one and the other is derived (`publicKwh` must be ≥ 0); give both and they must agree.
- `publicShare = publicKwh / N` (N = rooms).
- `effectiveKwh_i = roomKwh_i + publicShare`.
- **Progressive charge**: per tier, `kWh in tier × rate`, tier bounds × billing months; sum rounded half-up to NT$.
- **Reference total** = actual bill amount if given, else progressive charge (flagged `estimated`).
- **Cap (當期每度平均電價)** = reference total ÷ totalKwh. **Max legal price** = floor to the cent.

## Modes
- **Taipower mode**: `raw_i = referenceTotal × effectiveKwh_i / totalKwh`. Floor each, then give +1
  to the largest fractional remainders (ties: earlier room first) until Σ = reference total. Exact integer math.
- **Custom mode**: `price` = flat, or seasonal price for the season. `charge = round_half_up(totalKwh × price)`;
  `raw_i = effectiveKwh_i × price`, split by the same largest-remainder rule so Σ amount_i = charge exactly.
  Compare with reference total (the Taipower bill) and cap:
  - `overcharge = price > cap` (exact: `priceCents × totalKwh > referenceTotal × 100`), computed internally.
  - Nothing about the cap, the average price or an estimated bill is displayed (Arlo, 2026-12-14): no
    warning, no compliance line, no 每度平均電價 line, no 約 $X（依累進費率估算） bill line.

## Output
- Progressive tier table (tier range, kWh, rate, subtotal) + total, and diff vs actual bill if given.
- Public kWh (derived `total − Σ rooms`, or entered from a public meter) and per-room share; included in every room's amount and in the LINE message.
- Per room: readings, own kWh, public share, formula, raw value, final amount (and rounding adjustment in Taipower mode).
- Totals: Σ rooms vs reference total (Taipower mode always equal).
- Legal note, disclaimer, rate source + verified date.
- LINE message text + one-click copy.

## Errors (block results, show message)
Non-integer / negative readings; current < previous; totalKwh < Σ room kWh; neither totalKwh nor publicKwh;
publicKwh non-integer or negative; Σ room kWh + publicKwh ≠ totalKwh when both are entered; no rooms / > 10 rooms;
invalid price; bill amount non-integer or negative.

## Disclaimer (shown verbatim in UI)
The former legal note about the cap was removed (Arlo, 2026-12-14).
本工具僅供試算參考，不構成法律意見，實際應以台電帳單及契約為準。

## Non-goals (v1)
Bill straddling seasons by day proration; vacant rooms; time-of-use tariffs; accounts; LINE API. (History in localStorage was added by roadmap item 6.)

## Verification
`npm test` (node:test) must prove, with hand-computed expected numbers:
1. Progressive charge (summer/non-summer, monthly/bimonthly, all tiers).
2. Taipower mode split reconciles exactly to the bill, with correct largest-remainder rounding.
3. Custom year-round mode amounts; seasonal price selection.
4. Overcharge warning numbers (cap, excess per kWh, excess total, max legal price), including the equal-to-cap boundary.
5. Validation errors.
6. LINE message contains the per-room calculation and totals.

## Risks
- **Rate change**: Dec-2026 審議會 may set new rates from 2027-01-01. Rates live in `src/rates.js` with
  `verifiedOn`; updating is a one-file change + test expectations.
- Legal wording is a summary, not legal advice; the disclaimer says so.

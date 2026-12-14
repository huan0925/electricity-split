# electricity-split — 分表電費分攤

A free static web tool for small Taiwanese landlords (1–5 rooms) with one shared Taipower meter plus
per-room sub-meters. Enter the bill and the sub-meter readings to get each room's amount. The page
shows the full calculation, the room amounts add up to the bill, and the result can be copied as a
LINE message in one click.

The page works in three steps: choose the billing method, fill in only the inputs that method needs,
then enter the room readings and read the result.

- **Taipower mode (recommended)**: each room pays (own kWh + an equal share of public kWh) × the bill's
  average price. Rounding uses the largest-remainder method, so the rooms add up exactly to the bill.
- **Custom price mode**: one price all year, or separate summer and non-summer prices. The Taipower bill
  amount field is hidden in this mode.
- **No legal-cap display** (Arlo, 2026-12-14): the page shows no legal cap, no average-price calculation
  line, no over-cap warning and no estimated-bill line. The cap is still computed internally (`calc.js`
  `cap`/`compliance`, `checker.js` `legal`).
- **Auto-fill**: enter the bill's total kWh and the bill amount fills in from the Taipower progressive
  rates (summer / non-summer, monthly / bimonthly). Type over it when the real bill differs.
- **Public electricity**: public kWh fills in as total − rooms, or enter it from a public meter (then the
  total is rooms + public). It is split equally among the rooms and included in every room's amount.
- **Per-room sharing**: each room gets its own LINE message (only that room's own kWh, public share,
  per-kWh price and amount) and its own link. The whole-building Taipower bill stays with the landlord:
  it is in neither the message nor the link. The link carries that room's bill in the URL fragment
  (`#v=2&…`; Taipower mode sends the price as a reduced fraction, never the bill total or building kWh), so
  the tenant opens it and sees only their bill; nothing is stored on a server, and the fragment is not
  sent to the host. The page recomputes the amount from the link and rejects hand-edited links. Older
  `#v=1` links still open, without the bill they carried. The combined message with every room is still
  there. On a phone, 「用 LINE 傳」 opens the system share sheet (Web Share API); without it, the phone
  follows `line.me/R/share` in the same tab so the LINE app picks it up.
- **Billing period on a calendar**: pick the start and end dates; 單月／雙月, 夏月／非夏月 and the period
  name follow from them. A period crossing 6/1 or 10/1 shows how many days fall in each season.
- **History on this device only**: 「存下這期」 keeps the readings and amounts in the browser's localStorage
  (never uploaded). 「開始下一期」 fills each room's 上期讀數 from last period, and the history card shows each
  room's usage over the last six periods.
- **Tenant checker** (`check.html`): a tenant checks whether the landlord's amount is right. They enter what
  was charged, their own kWh, an optional public-share kWh, and how the landlord prices (a fixed per-kWh price,
  or Taipower rates). The whole meter's Taipower bill is optional: with it, Taipower mode uses the bill's
  average; without it, the tenant's own kWh is estimated on the progressive rates (labelled 估算). The page
  shows the expected amount, the difference and match/mismatch (NT$1 rounding counts as a match). On a
  mismatch it writes a polite LINE message showing the working. The check can be shared as a link.
- Shows the Taipower progressive-rate check of the bill, a disclaimer and the date
  the rates were verified.

Docs: [grill decisions](docs/GRILL.md) · [spec](docs/SPEC.md) · [tickets](docs/TICKETS.md) · [roadmap](docs/ROADMAP.md)

## Run

```sh
npm start      # http://127.0.0.1:8080  (no build step)
npm test       # node:test — engine, LINE message, form parsing, jsdom UI smoke test
```

You can host it on any static host (e.g. GitHub Pages) by serving the repo root. The only runtime
files are `index.html`, `check.html`, `styles.css` and `src/*.js`. Nothing leaves the browser; history stays in its localStorage.

## Updating rates

All rates are in `src/rates.js`, along with `verifiedOn`. When Taipower changes residential rates,
edit that file, update the expected values in `test/progressive.test.js`, and run `npm test`.

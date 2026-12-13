# Roadmap after v1

v1 (tickets T1–T4, PR #5) is the free landlord calculator. The next three items continue the numbering.
Each one is a direction, not a spec yet. Grill it, then write a spec, before building.

| # | Item | Role in the product | Status |
|---|---|---|---|
| 5 | Meter photo recognition | **Paid feature** | Planned |
| 6 | Calendar billing periods with history | Retention | Planned |
| 7 | Tenant-first overcharge checker | **Traffic entry** | Planned |

## 5. Meter photo recognition (paid)
- The landlord photographs each sub-meter (and optionally the Taipower bill). The page reads the
  numbers into the room's 本期讀數 (and total kWh / bill amount), and the landlord confirms each one before it is used.
- Paid, because recognition costs money per photo and saves the most time for landlords with many rooms.
  The manual entry in the house view stays free.
- Open questions: on-device OCR vs a server API (v1 sends nothing off the device, so photos leaving the
  phone needs explicit consent and a privacy note); how to charge (per photo, monthly, per building);
  what accuracy is good enough to show, and how a wrong read gets flagged (e.g. reading < last period).

## 6. Calendar billing periods with history
- Pick the billing period on a calendar instead of typing 帳期名稱. The season and single/two-month
  period follow from the dates, and a period that crosses the summer boundary can be prorated by days
  (a v1 non-goal).
- Keep each period's readings, so next period's 上期讀數 fills itself in, and show each room's usage over time.
- Open questions: where history lives (localStorage first; an account only if sync is needed); export/backup;
  editing a closed period.

## 7. Tenant-first overcharge checker (traffic entry)
- A page for tenants: enter the per-kWh price you are charged plus your building's Taipower bill (or
  just total kWh, using the progressive-rate estimate). It answers whether the price is over the legal cap
  (當期每度平均電價) and by how much, and shows the same compliance / over-cap stamp as the receipt.
- Traffic entry: tenants search for "電費 每度 合法" far more often than landlords look for a splitter.
  The result invites them to send the landlord this tool, which brings landlords in.
- Reuses `calc.js` (progressive charge, cap) and the receipt + stamp UI; no new maths.
- Open questions: tone (inform, not accuse); lease-date caveat (only leases signed on or after 113-07-15);
  a standalone URL for SEO, and how to share it.

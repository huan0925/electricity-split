# Roadmap after v1

v1 (tickets T1–T4, PR #5) is the free landlord calculator. The next three items continue the numbering.
Each one is a direction, not a spec yet. Grill it, then write a spec, before building.

| # | Item | Role in the product | Status |
|---|---|---|---|
| 5 | Meter photo recognition | **Paid feature** | Built behind a switch (server API); off until Arlo's keys |
| 6 | Calendar billing periods with history | Retention | Built (free) |
| 7 | Tenant-first overcharge checker | **Traffic entry** | Built (free) |

## 5. Meter photo recognition (paid): server API, off until configured
**On-device OCR was paused by Arlo on 2026-12-14** because it needs a ~15 MB model, too heavy for a page
opened from LINE. **Later the same day Arlo approved the server-API route:** a Cloudflare Worker
(`worker/`) forwards one shrunk photo to Gemini Flash-Lite. It supports two modes, a sub-meter (`meter`)
and the Taipower bill (`bill`), and follows the guardrails spec of 2026-12-14: Turnstile, a 5/min per-IP
limit, a 400/day cap, JPEG/PNG only up to 1 MB, fixed prompts, range-checked answers, and no image
storage or image logging.
- The page compresses and redraws each photo (EXIF dropped), asks for consent with the privacy note
  first, and fills nothing until the landlord confirms or corrects the numbers.
- Off by default. The buttons appear only when `index.html` has both `<meta name="ocr-worker">` and
  `<meta name="turnstile-sitekey">`. What Arlo must provide is listed in `worker/README.md`.
- Free for now (Gemini free tier). Charging is still an open question.

- The landlord photographs each sub-meter (and optionally the Taipower bill). The page reads the
  numbers into the room's 本期讀數 (and total kWh / bill amount), and the landlord confirms each one before it is used.
- Paid, because recognition costs money per photo and saves the most time for landlords with many rooms.
  Manual entry on the room cards stays free.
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

**Built (free), decisions taken:**
- Step 2 has 開始日／結束日 date pickers (both inclusive). From the dates: ≤ 45 days → 單月, else 雙月;
  season = the one with more days (tie → 非夏月); more than 70 days or end < start is an error. A period that
  crosses 6/1 or 10/1 shows the day split; the split still uses the real bill amount, so no proration maths
  was added (the progressive estimate uses the majority season). Months and season stay editable.
- 帳期名稱 fills in as the ROC date range (e.g. `115年10/15–12/14`) until the landlord types their own.
- History lives only in this browser's `localStorage` (`electricity-split:history:v1`), max 24 periods, saved
  by an explicit 「存下這期」 button (needs dates). Same start + end replaces the entry. Private mode or a
  blocked store shows a message instead of failing.
- 「開始下一期」 starts the day after the last period, same rooms and pricing, 上期讀數 = last 本期讀數.
- Usage over time: per-room bars for the last 6 saved periods, with the change from the period before.
- Not built: export/backup, sync, editing a closed period other than opening and saving it again.

## 7. Tenant-first overcharge checker (traffic entry)
- A page for tenants: enter the per-kWh price you are charged plus your building's Taipower bill (or
  just total kWh, using the progressive-rate estimate). It answers whether the price is over the legal cap
  (當期每度平均電價) and by how much, and says so in plain text (a clear warning when over).
- Traffic entry: tenants search for "電費 每度 合法" far more often than landlords look for a splitter.
  The result invites them to send the landlord this tool, which brings landlords in.
- Reuses `calc.js` (progressive charge, cap) and the receipt UI; no new maths.
- Open questions: tone (inform, not accuse); lease-date caveat (only leases signed on or after 113-07-15);
  a standalone URL for SEO, and how to share it.

**Built (free), decisions taken:**
- Standalone page `check.html`, linked from the landlord page header and every tenant bill link; it links
  back to the splitter.
- Arlo (2026-12-14) repositioned it: **verify the landlord's amount**, not hunt for the legal cap.
  Inputs: amount charged, own kWh, optional public-share kWh, and the landlord's method: a fixed per-kWh
  price, or Taipower rates. No lease-date question.
- Arlo (later 2026-12-14): tenants usually don't know the whole meter's bill, so it is optional in both modes.
  Taipower mode: bill kWh + amount → the bill's average; bill kWh only → amount estimated on the progressive
  rates (labelled 估算) until typed; no bill → the tenant's own billed kWh on the progressive rates (估算,
  tier lines shown, with a note that the real average is usually higher because the whole meter reaches
  higher tiers). A bill amount without its kWh is an error.
- Result is instant: expected = (own + public kWh) × price (or × bill ÷ total kWh), the difference in NT$,
  and 相符／不相符 (within NT$1 counts as a match: rounding). Receipt UI with two bars (charged vs expected).
- Legal cap vs the Taipower average is secondary: a closed 「參考」 section under the result, shown only when
  the real bill (kWh and amount) is entered; never from an estimate, and it never changes the verdict. No compliance stamp anywhere.
- Polite LINE message only on a mismatch: shows the working, asks, offers "如果是我算錯了"; on an
  undercharge it just lets the landlord know. Links this check and the free splitter.
- Shareable: inputs travel in the URL fragment (`check.html#c=2&…`), recomputed on open, never sent to a
  server. Links from the earlier version (`#c=1`) are not read.

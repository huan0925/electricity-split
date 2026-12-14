# Grill log — v1 (2026-12-13)

Questions raised before spec, each with the default taken. Executor proposed, answered from the
brief's context (commander role); none hit an escalation trigger (direction / cost / legal /
data-loss / irreversible / merge).

| # | Question | Decision | Why |
|---|----------|----------|-----|
| 1 | Which Taipower tariff? | 表燈非時間電價 — 住宅用 (residential, non-TOU), 6 progressive tiers. | Shared-meter rentals are almost always on this tariff. |
| 2 | Which rate values? | Non-summer 1.78 / 2.26 / 3.13 / 4.24 / 5.27 / 7.03; summer 1.78 / 2.55 / 3.80 / 5.14 / 6.44 / 8.86 per kWh; tier bounds 120/330/500/700/1000 kWh per month. Summer = Jun 1 – Sep 30. Stored in one data file with a "verified on" date. | Verified 2026-12-13; the Oct-2026 rate review froze prices. The Dec-2026 review may change rates from 2027-01-01, so rates must be one-file updatable (see Risks in SPEC). |
| 3 | Monthly or bimonthly bills? | Selectable, default **bimonthly** (2 months); tier bounds × months. | Most small households are read bimonthly; Taipower doubles each tier. |
| 4 | A bill straddling summer and non-summer? | v1: the user picks one season for the bill. Out of scope: day-proportional proration. | The split uses the **actual bill amount**, so the season only affects the progressive *estimate* and the custom seasonal price, not reconciliation. Documented limitation. |
| 5 | What does "Taipower mode" charge each room? | Each room pays (own kWh + equal public share) × the bill's own average price (bill ÷ total kWh). Rounded to whole NT$ with largest-remainder so rooms sum **exactly** to the bill. | Charging each room its own progressive tiers on a shared meter is wrong and cannot reconcile; the average price is also the legal cap, so this mode is compliant by construction. |
| 6 | Where does the bill total come from? | Optional "actual bill amount" input. If given it is the reference; if blank, the progressive calculation is used and labelled "estimated". The tool always shows the progressive breakdown for checking the bill. | Lets landlords verify Taipower's number and still works without the paper bill. |
| 7 | What is "public electricity"? | Public kWh = bill total kWh − Σ room sub-meter kWh; split **equally** among all rooms entered. A negative public kWh is an input error. | Brief: public split equally. Vacant-room handling is out of scope. |
| 8 | Room inputs? | Previous and current sub-meter readings (integer kWh), 1–10 rooms, default 3, editable names. | Landlords read the meters; integers keep the math exact. |
| 9 | What is the legal cap exactly? | The bill's **當期每度平均電價** = bill amount ÷ bill kWh (not a nationwide figure). Price must be ≤ cap; compared exactly with integer math. Displayed as "max chargeable price, to the cent, rounded down". | Per the 2024 amendment of 住宅租賃定型化契約應記載及不得記載事項 (effective 2024-07-15), replacing the old "highest tier" cap. |
| 10 | Who does the cap apply to? | Note always shown: binding for leases signed **on or after 2024-07-15**; not retroactive. Warning shown regardless of lease date, phrased as "exceeds the cap for leases signed on/after 2024-07-15". | The brief says "after"; the rule's effective date is 7/15, so "on or after" is the accurate wording. No lease-date input in v1. |
| 11 | Custom price modes? | Year-round single price (**default**) or summer/non-summer prices; the bill's season picks the price. Public kWh charged at the same price. Room amount rounded half-up to whole NT$. | Matches brief. |
| 12 | When does the overcharge warning fire? | When custom price > cap (per kWh). Also shown: total collected vs the bill (excess NT$), and max legal price. | Per-kWh is the legal test; the total is the evidence a landlord/tenant can see. |
| 13 | LINE message contents? | Plain text: period, bill kWh/amount, average price, public kWh and share, per-room readings + formula + amount, total vs bill, cap compliance line, rate source date, disclaimer. One-click copy (Clipboard API, with a select-text fallback). | LINE-native, transparent evidence. No LINE API, no login. |
| 14 | Stack? | Static HTML + vanilla ES modules, no build, no runtime deps. Tests: Node's built-in `node:test`. Hosting target: GitHub Pages (not enabled in this PR). | Zero cost, nothing to maintain, opens instantly in the LINE in-app browser. |
| 15 | Data / privacy? | Everything runs in the browser; no network calls, no analytics, no storage in v1. | Small free tool; nothing to leak. Remembering readings is a follow-up. |
| 16 | Language? | UI and LINE message in Traditional Chinese; repo docs in English. | Target users. |

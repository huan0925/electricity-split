# Photo OCR Worker (roadmap item 5)

Cloudflare Worker that reads a sub-meter photo (`meter`) or a Taipower bill photo (`bill`) using
Gemini Flash-Lite. The page on GitHub Pages shrinks the photo, gets a Turnstile token and posts both
here. The Gemini key exists only as a Worker secret. Everything runs on free tiers.

## API

`POST /ocr` with `multipart/form-data`:

| field | value |
|---|---|
| `mode` | `meter` or `bill`; anything else is refused |
| `image` | JPEG or PNG (checked by magic bytes), max 1MB. The page sends about 300KB, redrawn on a canvas so EXIF is gone |
| `token` | Turnstile token from the page |

The prompt is fixed in the Worker. A `prompt` field from the page is ignored.

Success (HTTP 200). A bill field is `null` when it cannot be read:

```json
{"ok":true,"mode":"meter","data":{"reading":12345.6}}
{"ok":true,"mode":"bill","data":{"totalKwh":812,"amount":3456,"periodStart":"2026-10-15","periodEnd":"2026-12-13"}}
```

Errors return `{"ok":false,"error":CODE,"message":"<zh-TW text to show>"}`. On every error, the page
falls back to manual entry.

| CODE | HTTP | when |
|---|---|---|
| `bad_origin` | 403 | Origin not in `ALLOWED_ORIGINS` (this includes plain curl with no Origin) |
| `bad_method` / `bad_request` | 405 / 400 | not POST, or not multipart |
| `bad_mode` | 400 | mode is not `meter`/`bill` |
| `bad_type` | 415 | not JPEG/PNG |
| `too_large` | 413 | over 1MB |
| `missing_token` / `turnstile_failed` | 401 / 403 | no token, or Turnstile rejects it (wrong hostname included) |
| `rate_limited` | 429 | more than 5 requests per minute from one IP |
| `daily_cap` | 503 | 400 calls today (Pacific day, matching Gemini's reset), or Google itself says the quota is used up. Message: 今日辨識額度已滿，請手動輸入 |
| `unreadable` | 422 | Gemini's answer fails the schema or range checks (negative numbers, bad dates, period not 1 to 70 days, nothing readable) |
| `upstream` | 502 | Gemini error |
| `not_configured` | 503 | secrets or bindings missing |

`GET /health` returns `{"ok":true}`.

The checks run in this order, cheapest first: origin, method, form/mode/type/size, token present,
per-IP limit, Turnstile, daily cap, Gemini. A call counts toward the daily cap only after it passes
Turnstile, just before Gemini is called.

## Privacy and logging

- Images are never stored. They are held in memory for the one request and sent to Gemini.
- Logs contain only `{"event":"ocr","mode":...,"result":<code>}`. They never hold image bytes, model
  text, IPs or tokens.
- On the Gemini free tier, Google may use inputs to improve its products. The page must say so before
  upload: 照片會上傳辨識、不儲存，免費版 Google 可能用於改善產品. Bills show a name and address,
  so this line is required.
- If billing is ever turned on for the Gemini key, set a Google Cloud budget alert first. The Worker
  never switches to paid use by itself. Google's own 429 is shown as "quota full".

## What Arlo must provide (all free)

1. **A Cloudflare account** (free plan), logged in once on the deploying machine with
   `npx wrangler login`. Alternatively, give an API token with "Edit Cloudflare Workers" and
   "Workers KV Storage: Edit" permissions as `CLOUDFLARE_API_TOKEN`.
2. **A Gemini API key** from Google AI Studio (https://aistudio.google.com/apikey), on the free tier
   with no billing attached. It goes only into `wrangler secret put GEMINI_API_KEY`, never into the repo or a chat.
3. **A Turnstile widget** (Cloudflare dashboard > Turnstile > Add widget, mode "Managed"), with
   hostnames `huan0925.github.io` and `localhost`. This gives two keys:
   - **site key** (public): goes in the frontend config (`src/photo-ocr.js`).
   - **secret key**: goes only into `wrangler secret put TURNSTILE_SECRET`.
4. Confirmation of the `workers.dev` subdomain, which sets the Worker URL
   `https://electricity-split-ocr.<subdomain>.workers.dev`. The frontend needs this URL.

## Deploy

```sh
cd worker
npm install
npx wrangler login                                  # Arlo's Cloudflare account
npx wrangler kv namespace create OCR_COUNTER        # paste the printed id into wrangler.toml
npx wrangler secret put GEMINI_API_KEY              # paste the key at the prompt
npx wrangler secret put TURNSTILE_SECRET
npx wrangler deploy                                 # prints the workers.dev URL
scripts/smoke.sh https://electricity-split-ocr.<subdomain>.workers.dev
```

Free-tier headroom: Workers allows 100k requests a day; KV allows 1k writes a day (one write per call
that passes Turnstile, so 400 at most); Turnstile and the rate-limit binding are free.

## Acceptance evidence

`scripts/smoke.sh <URL> [ORIGIN] [TOKEN]` exercises these cases: no Origin, no token, bad token,
bad mode, non-image, 1.1MB file, and a 7-call burst (429 after 5). Set `METER_PHOTO=` and
`BILL_PHOTO=` to include real photos. A real Turnstile token works only once, so take tokens from the
page, or deploy once with the public test secret `1x0000000000000000000000000000000AA` (test tokens
report hostname `example.com`; add it to `TURNSTILE_HOSTNAMES` for that run only).

To test the daily cap on the live Worker without spending quota:

```sh
npx wrangler kv key put --remote --binding OCR_COUNTER "count:$(TZ=America/Los_Angeles date +%F)" 400
# a valid request now returns 503 daily_cap and Gemini is not called; then delete the key:
npx wrangler kv key delete --remote --binding OCR_COUNTER "count:$(TZ=America/Los_Angeles date +%F)"
```

Offline tests run in the repo's normal `npm test` (`test/worker-ocr.test.js`, with stubbed
Turnstile, Gemini, KV and rate limiter).

## Local dev

`cp .dev.vars.example .dev.vars`, add a Gemini key, then run `npm run dev`. The local runtime needs
direct internet access to reach Turnstile and Gemini. Without it, every request fails closed with
`turnstile_failed`.

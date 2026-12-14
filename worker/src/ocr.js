// Photo OCR proxy logic (entry: index.js): the page posts one meter or Taipower-bill photo, this Worker forwards it to Gemini
// Flash-Lite with a fixed prompt and returns checked numbers. The Gemini key lives only in the Worker
// secret GEMINI_API_KEY. Guardrails (docs: worker/README.md): Turnstile, per-IP rate limit, daily cap,
// input limits, no image storage or image logging, schema + range checks on the model's answer.

export const MAX_BYTES = 1024 * 1024; // hard cap; the page shrinks photos to about 300KB
export const MODES = Object.freeze(['meter', 'bill']);
const DEFAULT_DAILY_CAP = 400; // Gemini free tier is about 500 requests/day; stop short of it
const DEFAULT_MODEL = 'gemini-2.5-flash-lite';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const MESSAGES = {
  bad_origin: '此來源不允許使用辨識服務',
  bad_method: '不支援的請求方式',
  bad_request: '請求格式錯誤',
  bad_mode: '辨識類型只能是電表或電費單',
  bad_type: '只接受 JPEG 或 PNG 照片',
  too_large: '照片太大（上限 1MB），請重拍或手動輸入',
  missing_token: '缺少人機驗證，請重新整理頁面',
  turnstile_failed: '人機驗證未通過，請重新整理頁面',
  rate_limited: '辨識太頻繁，請稍候一分鐘再試',
  daily_cap: '今日辨識額度已滿，請手動輸入',
  upstream: '辨識服務暫時無法使用，請手動輸入',
  unreadable: '看不清楚照片上的數字，請重拍或手動輸入',
  not_configured: '辨識服務尚未設定完成，請手動輸入',
  not_found: '找不到此路徑',
};
const STATUS = {
  bad_origin: 403, bad_method: 405, bad_request: 400, bad_mode: 400, bad_type: 415, too_large: 413,
  missing_token: 401, turnstile_failed: 403, rate_limited: 429, daily_cap: 503, upstream: 502,
  unreadable: 422, not_configured: 503, not_found: 404,
};

// Fixed prompts: the page sends only `mode`, never prompt text.
export const PROMPTS = Object.freeze({
  meter:
    'This photo shows one household electricity meter (kWh). Read the cumulative energy register ' +
    '(the main kWh counter, mechanical drums or LCD). Include a decimal part only if the register shows one ' +
    '(a red last drum or a digit after a decimal point). Ignore serial numbers, barcodes, model numbers, ' +
    'voltage/current ratings and dates. If the register is not clearly readable, return null. ' +
    'Answer only with JSON {"reading": number|null}.',
  bill:
    'This photo shows a Taiwan Power Company (台灣電力公司) electricity bill. Extract: ' +
    'totalKwh = 計費度數 / 用電度數 for this billing period (kWh, number); ' +
    'amount = 應繳總金額 in NTD (number, no commas); ' +
    'periodStart and periodEnd = 計費期間 start and end dates converted from ROC (民國) years to Gregorian ' +
    '(ROC year + 1911), formatted YYYY-MM-DD. Use null for any field you cannot read with confidence. ' +
    'Do not return names, addresses or account numbers. Answer only with JSON.',
});

const SCHEMAS = {
  meter: {
    type: 'OBJECT',
    properties: { reading: { type: 'NUMBER', nullable: true } },
    required: ['reading'],
  },
  bill: {
    type: 'OBJECT',
    properties: {
      totalKwh: { type: 'NUMBER', nullable: true },
      amount: { type: 'NUMBER', nullable: true },
      periodStart: { type: 'STRING', nullable: true },
      periodEnd: { type: 'STRING', nullable: true },
    },
    required: ['totalKwh', 'amount', 'periodStart', 'periodEnd'],
  },
};

class OcrError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Exact match, or a `http://localhost:*` style entry that allows any port on that host. */
export function originAllowed(origin, env) {
  if (!origin) return false;
  return allowedOrigins(env).some((rule) =>
    rule.endsWith(':*') ? origin.startsWith(rule.slice(0, -1)) && /^\d+$/.test(origin.slice(rule.length - 1)) : origin === rule);
}

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function fail(code, headers) {
  return json({ ok: false, error: code, message: MESSAGES[code] }, STATUS[code], headers);
}

/** Only counts and error codes are logged: never image bytes, model text, IPs or tokens. */
function logOutcome(mode, code) {
  console.log(JSON.stringify({ event: 'ocr', mode: mode ?? null, result: code }));
}

/** Sniff the real format from magic bytes; the declared Content-Type is not trusted. */
export function sniffImage(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png';
  return null;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Gemini's free quota resets at midnight Pacific time, so the daily counter follows that day. */
export function quotaDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
}

async function readForm(request) {
  const declared = Number(request.headers.get('Content-Length'));
  if (declared > MAX_BYTES + 64 * 1024) throw new OcrError('too_large');
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.startsWith('multipart/form-data')) throw new OcrError('bad_request');
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new OcrError('bad_request');
  }
  const mode = form.get('mode');
  if (!MODES.includes(mode)) throw new OcrError('bad_mode');
  const file = form.get('image');
  if (!file || typeof file === 'string') throw new OcrError('bad_type');
  if (file.size > MAX_BYTES) throw new OcrError('too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) throw new OcrError('bad_type');
  const token = form.get('token');
  if (typeof token !== 'string' || !token || token.length > 2048) throw new OcrError('missing_token');
  return { mode, bytes, mime, token };
}

async function verifyTurnstile(token, ip, env) {
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  let outcome;
  try {
    const res = await fetch(SITEVERIFY, { method: 'POST', body });
    outcome = await res.json();
  } catch {
    throw new OcrError('turnstile_failed');
  }
  if (!outcome?.success) throw new OcrError('turnstile_failed');
  const hosts = String(env.TURNSTILE_HOSTNAMES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (hosts.length && !hosts.includes(outcome.hostname)) throw new OcrError('turnstile_failed');
}

async function rateLimit(ip, env) {
  const { success } = await env.OCR_RATE_LIMIT.limit({ key: ip || 'unknown' });
  if (!success) throw new OcrError('rate_limited');
}

/** Soft daily cap in KV: read, refuse at the cap, else count this call before Gemini is asked. */
async function takeDailySlot(env, now) {
  const cap = Number(env.DAILY_CAP) || DEFAULT_DAILY_CAP;
  const key = `count:${quotaDay(now)}`;
  const used = Number(await env.OCR_COUNTER.get(key)) || 0;
  if (used >= cap) throw new OcrError('daily_cap');
  await env.OCR_COUNTER.put(key, String(used + 1), { expirationTtl: 3 * 24 * 3600 });
}

async function askGemini(mode, bytes, mime, env) {
  const model = env.GEMINI_MODEL || DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data: toBase64(bytes) } }, { text: PROMPTS[mode] }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMAS[mode], maxOutputTokens: 200 },
  };
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(body),
    });
  } catch {
    throw new OcrError('upstream');
  }
  if (res.status === 429) throw new OcrError('daily_cap'); // Google's own quota ran out: same answer, manual entry
  if (!res.ok) throw new OcrError('upstream');
  let text;
  try {
    text = (await res.json())?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  } catch {
    throw new OcrError('upstream');
  }
  if (!text) throw new OcrError('unreadable');
  try {
    return JSON.parse(text);
  } catch {
    throw new OcrError('unreadable');
  }
}

const isNum = (v, max) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
const optNum = (v, max) => v === null || v === undefined || isNum(v, max);

function isoDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

/** Schema and range checks on the model's answer. Returns the clean data, or throws `unreadable`. */
export function validate(mode, raw, now = new Date()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new OcrError('unreadable');
  if (mode === 'meter') {
    if (!isNum(raw.reading, 9_999_999)) throw new OcrError('unreadable');
    return { reading: Math.round(raw.reading * 10) / 10 };
  }
  const { totalKwh = null, amount = null, periodStart = null, periodEnd = null } = raw;
  if (!optNum(totalKwh, 1_000_000) || !optNum(amount, 10_000_000)) throw new OcrError('unreadable');
  const start = periodStart === null ? null : isoDay(periodStart);
  const end = periodEnd === null ? null : isoDay(periodEnd);
  if ((periodStart !== null && !start) || (periodEnd !== null && !end)) throw new OcrError('unreadable');
  if (start && end) {
    const days = (end - start) / 86_400_000;
    if (days < 1 || days > 70) throw new OcrError('unreadable'); // Taipower periods are one or two months
  }
  for (const d of [start, end]) {
    if (d && (d.getUTCFullYear() < 2000 || d - now > 62 * 86_400_000)) throw new OcrError('unreadable');
  }
  const data = {
    totalKwh: totalKwh === null ? null : Math.round(totalKwh * 10) / 10,
    amount: amount === null ? null : Math.round(amount),
    periodStart: start ? periodStart : null,
    periodEnd: end ? periodEnd : null,
  };
  if (Object.values(data).every((v) => v === null)) throw new OcrError('unreadable');
  return data;
}

function configured(env) {
  return Boolean(env.GEMINI_API_KEY && env.TURNSTILE_SECRET && env.OCR_RATE_LIMIT && env.OCR_COUNTER);
}

/** The Worker's fetch handler; `now` is injectable for tests. */
export async function handle(request, env, now = new Date()) {
  const { pathname } = new URL(request.url);
  const origin = request.headers.get('Origin');

  if (pathname === '/health' && request.method === 'GET') return json({ ok: true }, 200);
  if (pathname !== '/ocr') return fail('not_found');
  if (!originAllowed(origin, env)) {
    logOutcome(null, 'bad_origin');
    return fail('bad_origin');
  }
  const headers = cors(origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return fail('bad_method', { ...headers, Allow: 'POST, OPTIONS' });
  if (!configured(env)) {
    logOutcome(null, 'not_configured');
    return fail('not_configured', headers);
  }

  let mode = null;
  try {
    const input = await readForm(request);
    mode = input.mode;
    const ip = request.headers.get('CF-Connecting-IP') ?? '';
    await rateLimit(ip, env);
    await verifyTurnstile(input.token, ip, env);
    await takeDailySlot(env, now);
    const data = validate(mode, await askGemini(mode, input.bytes, input.mime, env), now);
    logOutcome(mode, 'ok');
    return json({ ok: true, mode, data }, 200, headers);
  } catch (err) {
    const code = err instanceof OcrError ? err.code : 'upstream';
    logOutcome(mode, code);
    return fail(code, headers);
  }
}

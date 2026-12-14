// DOM helpers shared by the landlord page (app.js) and the tenant checker (check.js). No side effects on import.

/** Tiny element builder; children are text (set via textContent) or nodes — never HTML. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Same as h() for SVG elements. */
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Line icons (24×24, stroked with currentColor) used instead of emoji. */
const ICONS = {
  close: ['M6 6l12 12', 'M18 6 6 18'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  plug: ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0Z', 'M12 17v4'],
};
export const icon = (name, cls = 'icon') => s('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
  ICONS[name].map((d) => s('path', { d })));

/** LINE's official share URL: opens LINE's friend/group picker with the text filled in. */
export const lineShareUrl = (text) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

const isTouch = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches);

/**
 * A "用 LINE 傳" link. On a phone it opens the system share sheet (Web Share API), where LINE is one tap.
 * Without Web Share, a phone follows line.me/R/share in the same tab: opened in a new tab, the app often
 * does not catch it and the browser lands on LINE's web page instead. Desktop opens it in a new tab.
 */
export function lineButton(text, label, attrs = {}) {
  const url = lineShareUrl(text);
  return h('a', { class: 'btn line-btn', href: url, target: '_blank', rel: 'noopener', ...attrs, onclick: (e) => {
    if (!isTouch()) return;
    e.preventDefault();
    const data = { text };
    if (typeof navigator.share === 'function' && (navigator.canShare?.(data) ?? true)) {
      navigator.share(data).catch((err) => { if (err?.name !== 'AbortError') location.href = url; });
    } else {
      location.href = url;
    }
  } }, label);
}

export const pageBase = () => `${location.origin}${location.pathname}`;

/** Copies text; falls back to selecting `box` (opening its <details>) so the user can long-press copy. */
export async function copy(text, box, status, done = '已複製，貼到 LINE 即可。') {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = done;
  } catch {
    const details = box?.closest('details');
    if (details) details.open = true; // a box inside a closed <details> cannot be selected
    box?.focus();
    box?.select();
    const ok = box && document.execCommand && document.execCommand('copy');
    status.textContent = ok ? done : (box ? '無法自動複製，文字已選取，請長按複製。' : '無法自動複製，請長按選取文字。');
  }
}

export const receiptHead = (title, sub) => h('header', { class: 'receipt-head' },
  s('svg', { class: 'receipt-logo', viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false' },
    s('path', { d: 'M6 22 24 7l18 15v19a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3Z' }),
    s('path', { class: 'bolt', d: 'M26.5 15 17 28h6.5l-2 10 9.5-13.5h-6.5Z' })),
  h('p', { class: 'receipt-title' }, title),
  h('p', { class: 'receipt-sub' }, sub));

/** "2026/12/14" — printed on a receipt like a till date. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
};

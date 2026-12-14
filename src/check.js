// Tenant checker page (check.html): DOM wiring only. All maths live in checker.js / calc.js.
import { progressiveCharge } from './calc.js';
import {
  toCheckInput, checkPrice, verdictText, leaseText, detailLines, landlordMessage, shareText,
  encodeCheck, decodeCheck, isCheckHash, RATE_SOURCE,
} from './checker.js';
import { fmtCents, fmtMoney, fmtRatio } from './message.js';
import { seasonForMonth } from './rates.js';
import { h, s, copy, lineShareUrl, pageBase, stampEl, receiptHead, today } from './dom.js';
import { toInt } from './form.js';

const form = document.getElementById('checkForm');
const out = document.getElementById('checkResult');
const field = (name) => form.elements.namedItem(name);

function readRaw() {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) ?? '');
  return {
    price: get('price'), usage: get('usage'), totalKwh: get('totalKwh'),
    billAmount: field('billAmount').dataset.manual === '1' ? get('billAmount') : '',
    months: get('months'), season: get('season'), lease: get('lease'),
  };
}

/** The bill amount shows the progressive estimate until the tenant types the real one. */
function syncEstimate(raw) {
  const el = field('billAmount');
  const manual = el.dataset.manual === '1';
  const kwh = toInt(raw.totalKwh);
  if (!manual) {
    el.value = Number.isInteger(kwh) && kwh >= 1
      ? String(progressiveCharge({ kwh, season: raw.season === 'summer' ? 'summer' : 'nonSummer', months: raw.months === '1' ? 1 : 2 }).total)
      : '';
  }
  el.classList.toggle('auto', !manual && el.value !== '');
  form.querySelector('[data-tag-for="billAmount"]').hidden = manual || el.value === '';
}

function stampFor(r) {
  if (r.verdict === 'over') return stampEl('over', '超過上限', `每度多收 ${fmtRatio(r.excessNum, r.excessDen, 4)} 元`);
  if (r.verdict === 'legal') return stampEl('legal', '合法收費', `每度 ${fmtCents(r.priceCents)} ≤ ${fmtRatio(r.cap.num, r.cap.den, 4)} 元`);
  const title = { likelyOver: '很可能超過', likelyLegal: '很可能合法' }[r.verdict] ?? '需看帳單';
  return stampEl('maybe', title, '填帳單後確定');
}

/** Two bars on one scale: what the landlord charges per kWh vs the bill's average (the cap). */
function compareBars(r) {
  const capCents = r.reference ? (r.cap.num * 100) / r.cap.den : r.range.hiCents;
  const rows = [
    { label: '房東收', cents: r.priceCents, cls: r.verdict === 'over' || r.verdict === 'likelyOver' ? 'bar-over' : 'bar-price' },
    r.reference
      ? { label: '合法上限', cents: capCents, cls: 'bar-cap' }
      : { label: '一般上限', cents: r.range.hiCents, lo: r.range.loCents, cls: 'bar-cap' },
  ];
  const W = 300; const rowH = 34; const labelW = 64; const max = Math.max(...rows.map((x) => x.cents)) * 1.15;
  const x = (c) => labelW + (c / max) * (W - labelW - 70);
  const text = (c) => fmtRatio(Math.round(c * 100), 10000, 2);
  return s('svg', {
    class: 'compare', viewBox: `0 0 ${W} ${rows.length * rowH + 4}`, role: 'img',
    'aria-label': rows.map((row) => `${row.label} 每度 ${row.lo ? `${text(row.lo)}–` : ''}${text(row.cents)} 元`).join('，'),
  }, rows.map((row, i) => [
    s('text', { x: 0, y: i * rowH + 22, class: 'bar-label' }, row.label),
    row.lo && s('rect', { x: labelW, y: i * rowH + 8, width: x(row.lo) - labelW, height: 20, rx: 4, class: 'bar-lo' }),
    s('rect', { x: labelW, y: i * rowH + 8, width: Math.max(x(row.cents) - labelW, 2), height: 20, rx: 4, class: row.cls, 'fill-opacity': row.lo ? 0.45 : 1 }),
    s('text', { x: x(row.cents) + 6, y: i * rowH + 23, class: 'bar-value' }, `${row.lo ? `${text(row.lo)}–` : ''}${text(row.cents)} 元`),
  ]));
}

function hero(r) {
  if (r.verdict === 'over') return [h('p', { class: 'hero-label' }, '這期約多付'), h('p', { class: 'hero-amount' }, fmtMoney(r.overpaid))];
  if (r.verdict === 'legal') return [h('p', { class: 'hero-label' }, '這期每度最多可收'), h('p', { class: 'hero-amount' }, `${fmtCents(r.cap.maxLegalCents)} 元`)];
  return [h('p', { class: 'hero-label' }, '填上台電帳單總度數，就能算出確切上限'), h('p', { class: 'hero-amount small' }, '還差帳單')];
}

const checkLink = (raw) => `${pageBase()}#${encodeCheck(raw)}`;
const toolLink = () => new URL('./', location.href).href;

function render() {
  const raw = readRaw();
  syncEstimate(raw);
  if (!raw.price.trim() && !raw.usage.trim()) {
    out.replaceChildren(h('h2', { class: 'step-head' }, h('span', { class: 'step-num', 'aria-hidden': 'true' }, '3'), '檢查結果'),
      h('p', { class: 'empty' }, '填上房東每度收費和你的用電度數，結果會馬上出現在這裡。'));
    return;
  }
  const r = checkPrice(toCheckInput(raw));
  const head = h('h2', { class: 'step-head' }, h('span', { class: 'step-num', 'aria-hidden': 'true' }, '3'), '檢查結果');
  if (!r.ok) {
    out.replaceChildren(head, h('div', { class: 'errors-box' }, h('p', {}, '還差一點，有幾個地方再確認一下：'),
      h('ul', { class: 'errors' }, r.errors.map((e) => h('li', {}, e.message)))));
    return;
  }
  const link = checkLink(raw);
  const children = [head,
    h('div', { class: 'receipt-wrap' }, h('article', { class: 'receipt', 'aria-label': '電費合法檢查' },
      receiptHead('電費合法檢查', `查核 ${today()}`),
      h('p', { class: `verdict ${r.verdict}` }, verdictText(r)),
      compareBars(r),
      h('div', { class: 'hero' }, ...hero(r), stampFor(r)),
      h('ul', { class: 'room-lines' }, detailLines(r).map((line) => h('li', {}, line))),
      r.reference?.source === 'estimated' && h('p', { class: 'receipt-note' }, '* 帳單金額是依台電累進費率估算；實際帳單不同時請在上方改成帳單金額。'),
      h('p', { class: 'lease-note' }, leaseText(r.lease)),
      h('p', { class: 'receipt-foot' }, RATE_SOURCE),
    )),
  ];

  if (r.verdict !== 'legal') {
    const msg = landlordMessage(r, { checkLink: link, toolLink: toolLink() });
    const box = h('textarea', { readonly: true, id: 'landlordMsg', 'aria-label': '給房東的訊息' });
    box.value = msg;
    const status = h('p', { class: 'copy-status', role: 'status' });
    children.push(h('div', { class: 'panel' },
      h('h3', { class: 'section-title' }, r.reference ? '有禮貌地跟房東說' : '先跟房東要帳單'),
      h('p', { class: 'hint' }, '語氣是詢問、不是指責。可以先看過、改成你習慣的說法再傳。'),
      box,
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn line-btn', id: 'msgLine', href: lineShareUrl(msg), target: '_blank', rel: 'noopener' }, '用 LINE 傳給房東'),
        h('button', { type: 'button', class: 'primary', onclick: () => copy(msg, box, status) }, '複製訊息')),
      status));
  }

  const share = shareText(r, link);
  const linkBox = h('input', { readonly: true, class: 'room-link', id: 'checkLink', 'aria-label': '這次檢查的連結' });
  linkBox.value = link;
  const status = h('p', { class: 'copy-status', role: 'status' });
  children.push(h('div', { class: 'panel' },
    h('h3', { class: 'section-title' }, '分享這次檢查'),
    h('p', { class: 'hint' }, '連結裡只有上面填的數字，打開就是同一份結果；不會存到任何伺服器。'),
    linkBox,
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn line-btn', id: 'shareLine', href: lineShareUrl(share), target: '_blank', rel: 'noopener' }, '用 LINE 分享給朋友'),
      h('button', { type: 'button', class: 'secondary', onclick: () => copy(link, linkBox, status, '已複製連結。') }, '複製連結')),
    status));
  out.replaceChildren(...children);
}

/** A shared check link (#c=1&…) fills the form, so the result shows straight away. */
function loadFromHash() {
  const raw = isCheckHash(location.hash) ? decodeCheck(location.hash) : null;
  if (!raw) return;
  for (const k of ['price', 'usage', 'totalKwh', 'months', 'season']) field(k).value = raw[k];
  field('billAmount').value = raw.billAmount;
  field('billAmount').dataset.manual = raw.billAmount ? '1' : '';
  form.querySelector(`input[name="lease"][value="${raw.lease}"]`).checked = true;
}

field('season').value = seasonForMonth(new Date().getMonth() + 1);
document.getElementById('rateSource').textContent = RATE_SOURCE;
form.addEventListener('input', (e) => {
  if (e.target.hasAttribute?.('data-auto')) e.target.dataset.manual = e.target.value.trim() ? '1' : '';
  render();
});
form.addEventListener('change', render);
form.addEventListener('submit', (e) => e.preventDefault());
window.addEventListener('hashchange', () => { loadFromHash(); render(); });
loadFromHash();
render();

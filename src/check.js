// Tenant checker page (check.html): DOM wiring only. All maths live in checker.js / calc.js.
import { progressiveCharge } from './calc.js';
import {
  toCheckInput, checkAmount, verdictText, detailLines, legalText, landlordMessage, shareText,
  encodeCheck, decodeCheck, isCheckHash, RATE_SOURCE,
} from './checker.js';
import { fmtMoney } from './message.js';
import { seasonForMonth } from './rates.js';
import { h, s, copy, lineShareUrl, pageBase, receiptHead, today } from './dom.js';
import { toInt } from './form.js';

const form = document.getElementById('checkForm');
const out = document.getElementById('checkResult');
const field = (name) => form.elements.namedItem(name);
const FIELDS = ['charged', 'usage', 'publicKwh', 'price', 'totalKwh', 'months', 'season'];

function readRaw() {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) ?? '');
  const raw = Object.fromEntries(FIELDS.map((k) => [k, get(k)]));
  raw.mode = get('mode') || 'price';
  raw.billAmount = field('billAmount').dataset.manual === '1' ? get('billAmount') : '';
  return raw;
}

/** Fixed price → price field. Taipower → billing period instead. The whole meter's bill is optional in both. */
function syncMode(mode) {
  const taipower = mode === 'taipower';
  document.getElementById('priceRow').hidden = taipower;
  document.getElementById('periodRow').hidden = !taipower;
  document.getElementById('billHint').textContent = taipower
    ? '整個電表的台電帳單，房客通常拿不到，不知道就留白：會用你的度數依台電累進費率估算。有帳單就照帳單平均算，比較準。'
    : '有整個電表的台電帳單才填，會順便告訴你每度價格有沒有超過台電平均電價（合法上限）。';
}

/** Taipower mode: the bill amount shows the progressive estimate until the tenant types the real one. */
function syncEstimate(raw) {
  const el = field('billAmount');
  const manual = el.dataset.manual === '1';
  const kwh = toInt(raw.totalKwh);
  if (!manual) {
    el.value = raw.mode === 'taipower' && Number.isInteger(kwh) && kwh >= 1
      ? String(progressiveCharge({ kwh, season: raw.season === 'summer' ? 'summer' : 'nonSummer', months: raw.months === '1' ? 1 : 2 }).total)
      : '';
  }
  el.classList.toggle('auto', !manual && el.value !== '');
  form.querySelector('[data-tag-for="billAmount"]').hidden = manual || el.value === '';
}

/** Two bars on one scale: what the landlord charged vs what the pricing works out to. */
function compareBars(r) {
  const rows = [
    { label: '房東收', amount: r.charged, cls: r.verdict === 'match' ? 'bar-price' : 'bar-over' },
    { label: r.reference?.source === 'own' ? '估算' : '應收', amount: r.expected, cls: 'bar-cap' },
  ];
  const W = 300; const rowH = 34; const labelW = 64; const max = Math.max(1, ...rows.map((x) => x.amount)) * 1.2;
  const x = (a) => labelW + (a / max) * (W - labelW - 70);
  return s('svg', {
    class: 'compare', viewBox: `0 0 ${W} ${rows.length * rowH + 4}`, role: 'img',
    'aria-label': rows.map((row) => `${row.label} ${fmtMoney(row.amount)}`).join('，'),
  }, rows.map((row, i) => [
    s('text', { x: 0, y: i * rowH + 22, class: 'bar-label' }, row.label),
    s('rect', { x: labelW, y: i * rowH + 8, width: Math.max(x(row.amount) - labelW, 2), height: 20, rx: 4, class: row.cls }),
    s('text', { x: x(row.amount) + 6, y: i * rowH + 23, class: 'bar-value' }, fmtMoney(row.amount)),
  ]));
}

function hero(r) {
  if (r.verdict === 'match') return [h('p', { class: 'hero-label' }, '差額'), h('p', { class: 'hero-amount' }, r.diff ? `${fmtMoney(Math.abs(r.diff))}（四捨五入）` : '$0')];
  return [h('p', { class: 'hero-label' }, r.verdict === 'over' ? '房東多收' : '房東少收'), h('p', { class: 'hero-amount' }, fmtMoney(Math.abs(r.diff)))];
}

const checkLink = (raw) => `${pageBase()}#${encodeCheck(raw)}`;
const toolLink = () => new URL('./', location.href).href;
const stepHead = () => h('h2', { class: 'step-head' }, h('span', { class: 'step-num', 'aria-hidden': 'true' }, '3'), '核對結果');

function render() {
  const raw = readRaw();
  syncMode(raw.mode);
  syncEstimate(raw);
  if (!raw.charged.trim() && !raw.usage.trim()) {
    out.replaceChildren(stepHead(), h('p', { class: 'empty' }, '填上房東收的金額和你的用電度數，結果會馬上出現在這裡。'));
    return;
  }
  const r = checkAmount(toCheckInput(raw));
  if (!r.ok) {
    out.replaceChildren(stepHead(), h('div', { class: 'errors-box' }, h('p', {}, '還差一點，有幾個地方再確認一下：'),
      h('ul', { class: 'errors' }, r.errors.map((e) => h('li', {}, e.message)))));
    return;
  }
  const link = checkLink(raw);
  const children = [stepHead(),
    h('div', { class: 'receipt-wrap' }, h('article', { class: 'receipt', 'aria-label': '電費金額核對' },
      receiptHead('電費金額核對', `核對 ${today()}`),
      h('p', { class: `verdict ${r.verdict}`, role: r.verdict === 'match' ? null : 'alert' }, verdictText(r)),
      compareBars(r),
      h('div', { class: 'hero' }, ...hero(r)),
      h('ul', { class: 'room-lines' }, detailLines(r).map((line) => h('li', {}, line))),
      r.reference?.source === 'estimated'
        && h('p', { class: 'receipt-note' }, '* 帳單金額是依台電累進費率估算；實際帳單不同時請在上方改成帳單金額。'),
      r.reference?.source === 'own'
        && h('p', { class: 'receipt-note' }, '* 沒有台電帳單，是用你自己的度數估算。整個電表用得越多，台電每度平均越高，所以照帳單平均算常會比估算多一些；跟房東要帳單總度數和金額填上，就能算準。'),
      h('p', { class: 'receipt-foot' }, RATE_SOURCE),
    )),
  ];

  if (r.verdict !== 'match') {
    const msg = landlordMessage(r, { checkLink: link, toolLink: toolLink() });
    const box = h('textarea', { readonly: true, id: 'landlordMsg', 'aria-label': '給房東的訊息' });
    box.value = msg;
    const status = h('p', { class: 'copy-status', role: 'status' });
    children.push(h('div', { class: 'panel' },
      h('h3', { class: 'section-title' }, '有禮貌地問房東'),
      h('p', { class: 'hint' }, '語氣是詢問、不是指責，附上你的算法。可以先看過、改成你習慣的說法再傳。'),
      box,
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn line-btn', id: 'msgLine', href: lineShareUrl(msg), target: '_blank', rel: 'noopener' }, '用 LINE 傳給房東'),
        h('button', { type: 'button', class: 'primary', onclick: () => copy(msg, box, status) }, '複製訊息')),
      status));
  }

  const share = shareText(r, link);
  const linkBox = h('input', { readonly: true, class: 'room-link', id: 'checkLink', 'aria-label': '這次核對的連結' });
  linkBox.value = link;
  const status = h('p', { class: 'copy-status', role: 'status' });
  children.push(h('div', { class: 'panel' },
    h('h3', { class: 'section-title' }, '分享這次核對'),
    h('p', { class: 'hint' }, '連結裡只有上面填的數字，打開就是同一份結果；不會存到任何伺服器。'),
    linkBox,
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn line-btn', id: 'shareLine', href: lineShareUrl(share), target: '_blank', rel: 'noopener' }, '用 LINE 分享給朋友'),
      h('button', { type: 'button', class: 'secondary', onclick: () => copy(link, linkBox, status, '已複製連結。') }, '複製連結')),
    status));

  if (r.legal) {
    children.push(h('details', { class: 'legal-ref', id: 'legalRef' },
      h('summary', {}, '參考：每度價格和合法上限'),
      h('p', {}, legalText(r)),
      h('p', { class: 'hint' }, '這只是每度單價的參考，不影響上面的金額核對。')));
  }
  out.replaceChildren(...children);
}

/** A shared check link (#c=2&…) fills the form, so the result shows straight away. */
function loadFromHash() {
  const raw = isCheckHash(location.hash) ? decodeCheck(location.hash) : null;
  if (!raw) return;
  for (const k of FIELDS) field(k).value = raw[k];
  field('billAmount').value = raw.billAmount;
  field('billAmount').dataset.manual = raw.billAmount ? '1' : '';
  form.querySelector(`input[name="mode"][value="${raw.mode}"]`).checked = true;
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

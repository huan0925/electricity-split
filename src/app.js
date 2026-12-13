// DOM wiring only: read form → computeSplit → render. All maths live in calc.js.
import { computeSplit } from './calc.js';
import { toInput, toInt } from './form.js';
import { formatLineMessage, fmtRatio, fmtInt, fmtMoney } from './message.js';
import { RATES, seasonForMonth } from './rates.js';

const MAX_ROOMS = 10;
const form = document.getElementById('form');
const roomsEl = document.getElementById('rooms');
const resultsEl = document.getElementById('results');

/** Tiny element builder; children are text (set via textContent) or nodes — never HTML. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

function addRoom() {
  if (roomsEl.children.length >= MAX_ROOMS) return;
  const row = h('div', { class: 'room' },
    h('label', {}, '房間', h('input', { 'data-f': 'name', placeholder: `房間${roomsEl.children.length + 1}` })),
    h('label', {}, '上期讀數', h('input', { 'data-f': 'prev', inputmode: 'numeric' })),
    h('label', {}, '本期讀數', h('input', { 'data-f': 'curr', inputmode: 'numeric' })),
    h('button', { type: 'button', class: 'remove', 'aria-label': '刪除此房間', onclick: () => { row.remove(); update(); } }, '✕'),
    h('p', { class: 'kwh' }),
  );
  roomsEl.append(row);
  update();
}

function readRaw() {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) ?? '');
  return {
    periodLabel: get('periodLabel'),
    months: get('months'), season: get('season'), totalKwh: get('totalKwh'), billAmount: get('billAmount'),
    mode: get('mode'), pricing: get('pricing'), flat: get('flat'), summer: get('summer'), nonSummer: get('nonSummer'),
    rooms: [...roomsEl.children].map((row) => {
      const v = (f) => row.querySelector(`[data-f="${f}"]`).value;
      return { name: v('name'), prev: v('prev'), curr: v('curr') };
    }),
  };
}

function syncVisibility(raw) {
  document.getElementById('customFields').hidden = raw.mode !== 'custom';
  document.getElementById('flatPrice').hidden = raw.pricing === 'seasonal';
  document.getElementById('seasonalPrice').hidden = raw.pricing !== 'seasonal';
  document.getElementById('addRoom').disabled = roomsEl.children.length >= MAX_ROOMS;
  [...roomsEl.children].forEach((row, i) => {
    const prev = toInt(row.querySelector('[data-f="prev"]').value);
    const curr = toInt(row.querySelector('[data-f="curr"]').value);
    row.querySelector('[data-f="name"]').placeholder = `房間${i + 1}`;
    row.querySelector('.kwh').textContent = Number.isInteger(prev) && Number.isInteger(curr) && curr >= prev
      ? `本期用電 ${fmtInt(curr - prev)} 度` : '';
  });
}

function isEmpty(raw) {
  return !raw.totalKwh.trim() && raw.rooms.every((r) => !r.prev.trim() && !r.curr.trim());
}

function renderTiers(r) {
  const p = r.progressive;
  return h('details', {},
    h('summary', {}, `台電累進費率試算：${fmtMoney(p.total)}`
      + (r.billDiff === null ? '' : r.billDiff === 0 ? '（與帳單相符）' : `（帳單 ${r.billDiff > 0 ? '多' : '少'} ${fmtMoney(Math.abs(r.billDiff))}）`)),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '級距（度）'), h('th', {}, '度數'), h('th', {}, '每度'), h('th', {}, '金額'))),
      h('tbody', {},
        p.rows.map((t) => h('tr', {},
          h('td', {}, t.to === null ? `${fmtInt(t.from)} 以上` : `${fmtInt(t.from)}–${fmtInt(t.to)}`),
          h('td', {}, fmtInt(t.kwh)), h('td', {}, fmtRatio(t.rateCents, 100, 2)), h('td', {}, fmtRatio(t.amountCents, 100, 2)))),
        h('tr', { class: 'total-row' }, h('td', {}, '合計（四捨五入）'), h('td', {}, fmtInt(r.totalKwh)), h('td', {}), h('td', {}, fmtMoney(p.total))),
      ),
    ),
    h('p', { class: 'lead' }, `夏月／非夏月跨期帳單台電會依天數分算，此試算以所選季別計；分攤一律以上方帳單金額為準。`),
  );
}

function renderResult(raw) {
  resultsEl.replaceChildren();
  if (isEmpty(raw)) {
    resultsEl.append(h('h2', {}, '結果'), h('p', { class: 'lead' }, '輸入帳單總度數與各房讀數後，這裡會即時顯示分攤結果。'));
    return;
  }
  const r = computeSplit(toInput(raw));
  resultsEl.append(h('h2', {}, '結果'));
  if (!r.ok) {
    resultsEl.append(h('ul', { class: 'errors' }, r.errors.map((e) => h('li', {}, e.message))));
    return;
  }

  const avg = fmtRatio(r.cap.num, r.cap.den, 4);
  if (r.mode === 'custom') {
    const price = fmtRatio(r.priceCents, 100, 2);
    resultsEl.append(r.compliance.overcharge
      ? h('div', { class: 'banner warn', role: 'alert' },
        h('strong', {}, '⚠ 可能超收電費'), h('br'),
        `每度 ${price} 元 > 台電當期每度平均電價 ${avg} 元，每度多收 ${fmtRatio(r.compliance.excessNum, r.compliance.excessDen, 4)} 元，`
        + `本期合計比帳單多收 ${fmtMoney(Math.max(r.collectedMinusReference, 0))}。`
        + `113年7月15日起簽訂之租約，每度最高可收 ${fmtRatio(r.cap.maxLegalCents, 100, 2)} 元。`)
      : h('div', { class: 'banner ok' }, `✔ 每度 ${price} 元 ≤ 台電當期每度平均電價 ${avg} 元`));
  }

  resultsEl.append(h('dl', { class: 'summary' },
    h('dt', {}, r.reference.source === 'bill' ? '台電帳單金額' : '估算帳單金額'), h('dd', {}, fmtMoney(r.reference.total)),
    h('dt', {}, '當期每度平均電價'), h('dd', {}, `${avg} 元`),
    h('dt', {}, '合法每度上限（取到分）'), h('dd', {}, `${fmtRatio(r.cap.maxLegalCents, 100, 2)} 元`),
    h('dt', {}, '公共用電'), h('dd', {}, `${fmtInt(r.publicKwh)} 度（每間 ${fmtRatio(r.publicKwh, r.rooms.length, 2)} 度）`),
  ));
  if (r.reference.source === 'estimated') {
    resultsEl.append(h('p', { class: 'lead' }, '未填帳單金額，以累進費率估算；請盡量填入帳單上的實際金額。'));
  }

  const rate = r.mode === 'custom' ? `${fmtRatio(r.priceCents, 100, 2)} 元` : `${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度`;
  resultsEl.append(h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, '房間'), h('th', {}, '自用'), h('th', {}, '公共'), h('th', {}, '應收'))),
    h('tbody', {},
      r.rooms.flatMap((x) => [
        h('tr', {}, h('td', {}, x.name), h('td', {}, fmtInt(x.kwh)), h('td', {}, fmtRatio(r.publicKwh, r.rooms.length, 2)), h('td', {}, fmtMoney(x.amount))),
        h('tr', {}, h('td', { class: 'formula', colspan: '4' },
          `(${fmtInt(x.kwh)} + ${fmtRatio(r.publicKwh, r.rooms.length, 2)}) × ${rate} = ${fmtRatio(x.rawNum, x.rawDen, 2)} → ${fmtMoney(x.amount)}`
          + (x.adjustment ? `（尾差 +${x.adjustment}）` : ''))),
      ]),
      h('tr', { class: 'total-row' }, h('td', {}, '合計'), h('td', {}, fmtInt(r.roomKwhSum)), h('td', {}, fmtInt(r.publicKwh)), h('td', {}, fmtMoney(r.collected))),
    ),
  ));
  resultsEl.append(h('p', {}, r.collectedMinusReference === 0
    ? `✔ 各房合計 ${fmtMoney(r.collected)} ＝ 帳單 ${fmtMoney(r.reference.total)}`
    : `各房合計 ${fmtMoney(r.collected)}，與帳單 ${fmtMoney(r.reference.total)} 差 ${r.collectedMinusReference > 0 ? '+' : '−'}${fmtMoney(Math.abs(r.collectedMinusReference))}`));
  resultsEl.append(renderTiers(r));

  const text = formatLineMessage(r, { periodLabel: raw.periodLabel });
  const box = h('textarea', { readonly: true, 'aria-label': 'LINE 訊息內容' });
  box.value = text;
  const status = h('p', { class: 'copy-status', role: 'status' });
  resultsEl.append(
    h('h2', {}, 'LINE 訊息'), box,
    h('button', { type: 'button', class: 'primary', onclick: () => copy(text, box, status) }, '📋 一鍵複製'),
    h('p', {}, h('a', { href: `https://line.me/R/share?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, '或直接用 LINE 分享')),
    status,
  );
}

async function copy(text, box, status) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = '已複製，貼到 LINE 即可。';
  } catch {
    box.focus();
    box.select();
    const ok = document.execCommand && document.execCommand('copy');
    status.textContent = ok ? '已複製，貼到 LINE 即可。' : '無法自動複製，文字已選取，請長按複製。';
  }
}

function update() {
  const raw = readRaw();
  syncVisibility(raw);
  renderResult(raw);
}

form.elements.namedItem('season').value = seasonForMonth(new Date().getMonth() + 1);
document.getElementById('rateSource').textContent =
  `費率依據：${RATES.name}，查核日 ${RATES.verifiedOn}。${RATES.note}`;
document.getElementById('addRoom').addEventListener('click', addRoom);
form.addEventListener('input', update);
form.addEventListener('change', update);
form.addEventListener('submit', (e) => e.preventDefault());
for (let i = 0; i < 3; i++) addRoom();

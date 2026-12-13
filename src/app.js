// DOM wiring only: read form → computeSplit → render. All maths live in calc.js.
import { computeSplit, autoFill, MAX_ROOMS, defaultRoomName } from './calc.js';
import { toInput, toInt } from './form.js';
import {
  formatLineMessage, fmtInt, fmtMoney, fmtCents,
  avgPriceText, publicKwhText, publicShareText, roomFormulaText, readingsText, reconcileText, complianceText, chargeText,
} from './message.js';
import { RATES, seasonForMonth } from './rates.js';
import {
  roomShareData, shareUrl, roomView, decodeShare, isShareHash, formatRoomMessage, roomTitleText, roomDetailLines,
} from './share.js';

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
    h('label', {}, '房間', h('input', { 'data-f': 'name', placeholder: defaultRoomName(roomsEl.children.length) })),
    h('label', {}, '上期讀數', h('input', { 'data-f': 'prev', inputmode: 'numeric' })),
    h('label', {}, '本期讀數', h('input', { 'data-f': 'curr', inputmode: 'numeric' })),
    h('button', { type: 'button', class: 'remove', 'aria-label': '刪除此房間', onclick: () => { if (roomsEl.children.length > 1) { row.remove(); update(); } } }, '✕'),
    h('p', { class: 'kwh' }),
  );
  roomsEl.append(row);
  update();
}

// Fields marked data-auto are filled in by the page until the user types their own value;
// clearing the field hands it back to the page. Only typed values are read as input.
const AUTO_FIELDS = ['totalKwh', 'billAmount', 'publicKwh'];
const field = (name) => form.elements.namedItem(name);
const isManual = (name) => field(name).dataset.manual === '1';

function readRaw() {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) ?? '');
  const typed = (k) => (isManual(k) ? get(k) : '');
  return {
    periodLabel: get('periodLabel'),
    months: get('months'), season: get('season'),
    totalKwh: typed('totalKwh'), billAmount: typed('billAmount'), publicKwh: typed('publicKwh'),
    mode: get('mode'), pricing: get('pricing'), flat: get('flat'), summer: get('summer'), nonSummer: get('nonSummer'),
    rooms: [...roomsEl.children].map((row) => {
      const v = (f) => row.querySelector(`[data-f="${f}"]`).value;
      return { name: v('name'), prev: v('prev'), curr: v('curr') };
    }),
  };
}

// Step 2 copy per billing method. Taipower: the bill amount is what the rooms split. Custom: the rooms
// split total kWh × own price (charge field), and the Taipower bill sits apart, only for the cap check.
const STEP2 = {
  taipower: {
    title: '2. 台電帳單',
    billLabel: '帳單金額 NT$',
    billHint: '填總度數後，金額依台電累進費率（季別、單／雙月）自動帶入；實際帳單金額不同時直接改成帳單上的數字。各房依「帳單金額 ÷ 總度數」的每度平均電價分攤。',
  },
  custom: {
    title: '2. 用電度數與應收總額',
    billLabel: '台電帳單金額 NT$（只用來檢查上限）',
    billHint: '不影響各房收費。「台電帳單金額 ÷ 總度數」是合法每度上限，用來檢查你的每度價格。填總度數後依台電累進費率自動估算，請改成帳單上的實際金額。',
  },
};

function syncVisibility(raw) {
  const copy = STEP2[raw.mode]; // undefined until a billing method is picked in step 1
  for (const id of ['step2', 'step3', 'results']) document.getElementById(id).hidden = !copy;
  if (copy) {
    document.getElementById('step2Title').textContent = copy.title;
    document.getElementById('billAmountLabel').textContent = copy.billLabel;
    document.getElementById('billAmountHint').textContent = copy.billHint;
  }
  const custom = raw.mode === 'custom';
  document.getElementById('customFields').hidden = !custom;
  // The season only matters for Taipower rates or a seasonal custom price; a year-round price hides it.
  document.getElementById('seasonField').hidden = custom && raw.pricing !== 'seasonal';
  document.getElementById('chargeField').hidden = !custom;
  document.getElementById('chargeHint').hidden = !custom;
  document.getElementById('capCheck').hidden = !custom;
  // Custom mode moves the Taipower bill out of the kWh row into its own cap-check block.
  const billField = document.getElementById('billAmountField');
  const billHint = document.getElementById('billAmountHint');
  if (custom && billField.parentElement.id !== 'capCheck') document.getElementById('capCheck').append(billField, billHint);
  if (!custom && billField.parentElement.id !== 'kwhRow') document.getElementById('kwhRow').append(billField);
  if (!custom) document.getElementById('kwhRow').after(billHint);
  document.getElementById('flatPrice').hidden = raw.pricing === 'seasonal';
  document.getElementById('seasonalPrice').hidden = raw.pricing !== 'seasonal';
  document.getElementById('addRoom').disabled = roomsEl.children.length >= MAX_ROOMS;
  [...roomsEl.children].forEach((row, i) => {
    const prev = toInt(row.querySelector('[data-f="prev"]').value);
    const curr = toInt(row.querySelector('[data-f="curr"]').value);
    row.querySelector('[data-f="name"]').placeholder = defaultRoomName(i);
    row.querySelector('.remove').disabled = roomsEl.children.length <= 1;
    row.querySelector('.kwh').textContent = Number.isInteger(prev) && Number.isInteger(curr) && curr >= prev
      ? `本期用電 ${fmtInt(curr - prev)} 度` : '';
  });
}

/** Writes derived total kWh / public kWh / bill amount into every field the user has not typed in. */
function syncAutoFields(raw) {
  const auto = autoFill(toInput(raw));
  for (const name of AUTO_FIELDS) {
    const el = field(name);
    const manual = isManual(name);
    if (!manual) el.value = auto[name] === null ? '' : String(auto[name]);
    const isAuto = !manual && el.value !== '';
    el.classList.toggle('auto', isAuto);
    form.querySelector(`[data-tag-for="${name}"]`).hidden = !isAuto;
  }
  const charge = field('chargeAmount'); // read-only: always total kWh × price, never typed
  charge.value = auto.chargeAmount === null ? '' : String(auto.chargeAmount);
  charge.classList.toggle('auto', charge.value !== '');
  form.querySelector('[data-tag-for="chargeAmount"]').hidden = charge.value === '';
}

function isEmpty(raw) {
  return !raw.totalKwh.trim() && !raw.publicKwh.trim() && raw.rooms.every((r) => !r.prev.trim() && !r.curr.trim());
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
          h('td', {}, fmtInt(t.kwh)), h('td', {}, fmtCents(t.rateCents)), h('td', {}, fmtCents(t.amountCents)))),
        h('tr', { class: 'total-row' }, h('td', {}, '合計（四捨五入）'), h('td', {}, fmtInt(r.totalKwh)), h('td', {}), h('td', {}, fmtMoney(p.total))),
      ),
    ),
    h('p', { class: 'lead' }, r.mode === 'custom'
      ? '此試算只用來估計台電帳單；合法上限以上方台電帳單金額為準，各房收費依你的每度價格。'
      : '夏月／非夏月跨期帳單台電會依天數分算，此試算以所選季別計；分攤一律以上方帳單金額為準。'),
  );
}

function renderResult(raw) {
  resultsEl.replaceChildren();
  if (!STEP2[raw.mode]) return;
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

  if (r.mode === 'custom') {
    const text = complianceText(r);
    resultsEl.append(r.compliance.overcharge
      ? h('div', { class: 'banner warn', role: 'alert' }, h('strong', {}, '可能超收電費'), h('br'), text)
      : h('div', { class: 'banner ok' }, text));
  }

  const custom = r.mode === 'custom';
  const referenceLabel = r.reference.source === 'bill' ? '台電帳單金額' : custom ? '台電帳單金額（累進費率估算）' : '帳單金額（累進費率估算）';
  resultsEl.append(h('dl', { class: 'summary' },
    h('dt', {}, '台電帳單'), h('dd', {}, `${fmtInt(r.totalKwh)} 度`),
    custom && [h('dt', {}, '本期應收總額'), h('dd', {}, chargeText(r))],
    h('dt', {}, custom ? `${referenceLabel}（檢查上限用）` : referenceLabel), h('dd', {}, fmtMoney(r.reference.total)),
    h('dt', {}, '當期每度平均電價'), h('dd', {}, `${avgPriceText(r)} 元`),
    h('dt', {}, '合法每度上限（取到分）'), h('dd', {}, `${fmtCents(r.cap.maxLegalCents)} 元`),
    h('dt', {}, '公共用電'), h('dd', {}, `${publicKwhText(r)}，${r.rooms.length} 間平分，每間 ${publicShareText(r)} 度`),
  ));
  if (r.reference.source === 'estimated') {
    resultsEl.append(h('p', { class: 'lead' }, custom
      ? '台電帳單金額是依累進費率自動帶入的估算值，合法上限以實際帳單為準；請在上方改成帳單金額。'
      : '帳單金額是依台電累進費率自動帶入的估算值；與實際帳單不同時，請在上方改成帳單金額。'));
  }

  resultsEl.append(h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, '房間'), h('th', {}, '自用'), h('th', {}, '公共'), h('th', {}, '應收'))),
    h('tbody', {},
      r.rooms.flatMap((room) => [
        h('tr', {}, h('td', {}, room.name), h('td', {}, fmtInt(room.kwh)), h('td', {}, publicShareText(r)), h('td', {}, fmtMoney(room.amount))),
        h('tr', {}, h('td', { class: 'formula', colspan: '4' }, readingsText(room), h('br'), roomFormulaText(r, room))),
      ]),
      h('tr', { class: 'total-row' }, h('td', {}, '合計'), h('td', {}, fmtInt(r.roomKwhSum)), h('td', {}, fmtInt(r.publicKwh)), h('td', {}, fmtMoney(r.collected))),
    ),
  ));
  resultsEl.append(h('p', {}, reconcileText(r)));
  resultsEl.append(renderTiers(r));

  resultsEl.append(
    h('h2', {}, '分房 LINE 訊息'),
    h('p', { class: 'lead' }, '每間只含自己的金額、度數、公共分攤與算式，分別傳給各房客。連結打開只看得到該房帳單，資料都在連結裡，不會存到任何伺服器。'),
    ...r.rooms.map((_, i) => renderRoomShare(r, i, raw.periodLabel)),
  );

  const text = formatLineMessage(r, { periodLabel: raw.periodLabel });
  const box = h('textarea', { readonly: true, id: 'lineAll', 'aria-label': '全部房間 LINE 訊息內容' });
  box.value = text;
  const status = h('p', { class: 'copy-status', role: 'status' });
  resultsEl.append(
    h('h2', {}, '全部房間合併訊息'),
    h('p', { class: 'lead' }, '所有房間的明細在同一則訊息，適合房客群組或自己留存。'),
    box,
    h('button', { type: 'button', class: 'primary', onclick: () => copy(text, box, status) }, '📋 一鍵複製'),
    status,
  );
}

const pageBase = () => `${location.origin}${location.pathname}`;

function renderRoomShare(r, i, periodLabel) {
  const view = roomView(r, i, { periodLabel });
  const link = shareUrl(pageBase(), roomShareData(r, i, { periodLabel }));
  const text = formatRoomMessage(view, { link });
  const box = h('textarea', { readonly: true, class: 'room-msg', 'aria-label': `${view.room.name} 的 LINE 訊息` });
  box.value = text;
  const linkBox = h('input', { readonly: true, class: 'room-link', 'aria-label': `${view.room.name} 的帳單連結` });
  linkBox.value = link;
  const status = h('p', { class: 'copy-status', role: 'status' });
  return h('details', { class: 'room-share' },
    h('summary', {}, `${view.room.name}：${fmtMoney(view.room.amount)}`),
    box,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: () => copy(text, box, status) }, '📋 複製訊息'),
      h('button', { type: 'button', class: 'secondary', onclick: () => copy(link, linkBox, status, '已複製連結。') }, '🔗 複製連結'),
    ),
    linkBox,
    status,
  );
}

/** Tenant view: a shared link (#v=1&…) shows that one room's bill instead of the calculator. */
function renderTenant() {
  const tenantEl = document.getElementById('tenant');
  const shared = isShareHash(location.hash);
  tenantEl.hidden = !shared;
  form.hidden = shared;
  document.querySelector('header .lead').hidden = shared;
  if (!shared) { update(); return; }
  resultsEl.hidden = true;
  const v = decodeShare(location.hash);
  const back = h('p', {}, h('a', { href: pageBase() }, '我是房東，自己算電費 →'));
  if (!v.ok) {
    tenantEl.replaceChildren(h('h2', {}, '連結無法讀取'),
      h('p', { class: 'errors' }, '這個帳單連結不完整或內容被改過，請向房東重新索取。'), back);
    return;
  }
  const text = formatRoomMessage(v, { link: location.href });
  const status = h('p', { class: 'copy-status', role: 'status' });
  tenantEl.replaceChildren(
    h('h2', {}, roomTitleText(v)),
    h('p', { class: 'amount' }, '應繳 ', h('strong', {}, fmtMoney(v.room.amount))),
    h('ul', { class: 'room-lines' }, roomDetailLines(v).map((line) => h('li', {}, line))),
    h('button', { type: 'button', class: 'secondary', onclick: () => copy(text, null, status) }, '📋 複製這份明細'),
    status,
    h('p', { class: 'lead' }, '這份帳單內容由房東產生，只存在這個連結裡，不會上傳。'),
    back,
  );
}

async function copy(text, box, status, done = '已複製，貼到 LINE 即可。') {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = done;
  } catch {
    box?.focus();
    box?.select();
    const ok = box && document.execCommand && document.execCommand('copy');
    status.textContent = ok ? done : (box ? '無法自動複製，文字已選取，請長按複製。' : '無法自動複製，請長按選取文字。');
  }
}

function update() {
  const raw = readRaw();
  syncAutoFields(raw);
  syncVisibility(raw);
  renderResult(raw);
}

form.elements.namedItem('season').value = seasonForMonth(new Date().getMonth() + 1);
document.getElementById('rateSource').textContent =
  `費率依據：${RATES.name}，查核日 ${RATES.verifiedOn}。${RATES.note}`;
document.getElementById('addRoom').addEventListener('click', addRoom);
form.addEventListener('input', (e) => {
  if (e.target.hasAttribute?.('data-auto')) e.target.dataset.manual = e.target.value.trim() ? '1' : '';
  update();
});
form.addEventListener('change', update);
form.addEventListener('submit', (e) => e.preventDefault());
for (let i = 0; i < 3; i++) addRoom();
window.addEventListener('hashchange', renderTenant);
renderTenant();

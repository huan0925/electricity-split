// DOM wiring only: read form → computeSplit → render. All maths live in calc.js.
import { computeSplit, autoFill, defaultRoomName } from './calc.js';
import { toInput, toInt } from './form.js';
import {
  formatLineMessage, fmtInt, fmtMoney, fmtCents, fmtRatio,
  avgPriceText, publicKwhText, publicShareText, roomFormulaText, readingsText, reconcileText, complianceText, chargeText,
} from './message.js';
import { RATES, seasonForMonth } from './rates.js';
import { periodInfo, periodSummaryText } from './period.js';
import { loadHistory, saveEntry, deleteEntry, entryFrom, nextPeriodSeed, usageSeries } from './history.js';
import {
  roomShareData, shareUrl, roomView, decodeShare, isShareHash, formatRoomMessage, roomTitleText, roomDetailLines,
} from './share.js';

const form = document.getElementById('form');
const roomsEl = document.getElementById('rooms');
const resultsEl = document.getElementById('results');

/** One colour per room, used on its input row, result card, share card and the usage bar. */
const ROOM_COLORS = ['#1F6F5C', '#E8912F', '#3B6FB6', '#B8521A', '#7A5BA6', '#2E8F9E', '#C2477A', '#6B8E23', '#8C6D46', '#4F5D75'];
const roomColor = (i) => ROOM_COLORS[i % ROOM_COLORS.length];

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

/** Line icons (24×24, stroked with currentColor) used instead of emoji. */
const ICONS = {
  close: ['M6 6l12 12', 'M18 6 6 18'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  plug: ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0Z', 'M12 17v4'],
};
const icon = (name, cls = 'icon') => s('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
  ICONS[name].map((d) => s('path', { d })));

/** Same as h() for SVG elements. */
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const pct = (part, whole) => `${whole > 0 ? (100 * part) / whole : 0}%`;

/** Step 3: one card per room, any number of rooms. */
function addRoom() {
  const row = h('div', { class: 'room' },
    h('label', {}, '房間名稱', h('input', { 'data-f': 'name', placeholder: defaultRoomName(roomsEl.children.length) })),
    h('label', {}, '上期讀數', h('input', { 'data-f': 'prev', inputmode: 'numeric', placeholder: '例：1000' })),
    h('label', {}, '本期讀數', h('input', { 'data-f': 'curr', inputmode: 'numeric', placeholder: '例：1200' })),
    h('button', { type: 'button', class: 'remove', 'aria-label': '刪除此房間', onclick: () => {
      if (roomsEl.children.length <= 1) return;
      row.remove();
      update();
    } }, icon('close')),
    h('p', { class: 'kwh' }),
  );
  roomsEl.append(row);
  update();
  return row;
}

// Fields marked data-auto are filled in by the page until the user types their own value;
// clearing the field hands it back to the page. Only typed values are read as input.
const AUTO_FIELDS = ['totalKwh', 'billAmount', 'publicKwh'];
const TYPED_FIELDS = [...AUTO_FIELDS, 'periodLabel'];
const field = (name) => form.elements.namedItem(name);
const isManual = (name) => field(name).dataset.manual === '1';

function readRaw() {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) ?? '');
  const typed = (k) => (isManual(k) ? get(k) : '');
  return {
    periodLabel: get('periodLabel'), periodStart: get('periodStart'), periodEnd: get('periodEnd'),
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
    title: '台電帳單',
    billLabel: '帳單金額 NT$',
    billHint: '填總度數後，金額依台電累進費率（季別、單／雙月）自動帶入；實際帳單金額不同時直接改成帳單上的數字。各房依「帳單金額 ÷ 總度數」的每度平均電價分攤。',
  },
  custom: {
    title: '用電度數與應收總額',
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
  const rows = [...roomsEl.children];
  rows.forEach((row, i) => {
    const kwh = rowKwh(row);
    row.style.setProperty('--room-color', roomColor(i));
    row.querySelector('[data-f="name"]').placeholder = defaultRoomName(i);
    row.querySelector('.remove').disabled = rows.length <= 1;
    row.querySelector('.kwh').textContent = kwh === null ? '' : `本期用電 ${fmtInt(kwh)} 度`;
  });
}

/** A row's own kWh, or null until both readings are valid. */
function rowKwh(row) {
  const prev = toInt(row.querySelector('[data-f="prev"]').value);
  const curr = toInt(row.querySelector('[data-f="curr"]').value);
  return Number.isInteger(prev) && Number.isInteger(curr) && curr >= prev ? curr - prev : null;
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
  // The period name follows the calendar dates until the landlord types their own.
  const info = periodInfo(raw.periodStart, raw.periodEnd);
  const label = field('periodLabel');
  if (!isManual('periodLabel')) label.value = info.ok ? info.label : '';
  label.classList.toggle('auto', !isManual('periodLabel') && label.value !== '');
  form.querySelector('[data-tag-for="periodLabel"]').hidden = isManual('periodLabel') || label.value === '';
  const periodHint = document.getElementById('periodHint');
  periodHint.textContent = info.ok || info.message ? periodSummaryText(info) : '選好日期，單／雙月和夏月／非夏月會自動判斷。';
  periodHint.classList.toggle('warn-text', !info.ok && Boolean(info.message));
  const charge = field('chargeAmount'); // read-only: always total kWh × price, never typed
  charge.value = auto.chargeAmount === null ? '' : String(auto.chargeAmount);
  charge.classList.toggle('auto', charge.value !== '');
  form.querySelector('[data-tag-for="chargeAmount"]').hidden = charge.value === '';
}

/** Step progress: done steps get a check, the first unfinished one is "current", hidden steps are locked. */
function syncProgress(raw, r) {
  const picked = Boolean(STEP2[raw.mode]);
  const done = [picked, picked && field('totalKwh').value !== '', Boolean(r?.ok), false];
  const current = r?.ok ? 3 : done.indexOf(false);
  document.querySelectorAll('#progress li').forEach((li, i) => {
    li.classList.toggle('done', done[i]);
    li.classList.toggle('locked', i > 0 && !picked);
    if (i === current) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
}

function isEmpty(raw) {
  return !raw.totalKwh.trim() && !raw.publicKwh.trim() && raw.rooms.every((r) => !r.prev.trim() && !r.curr.trim());
}

/**
 * Progressive tiers as a staircase: width = kWh in the tier, height = price per kWh, so each block's
 * area is that tier's charge. The dashed line is the average price (the legal cap); in custom mode a
 * solid line shows the landlord's own price, so an overcharge is visible at a glance.
 */
function tierChart(r) {
  const W = 340; const H = 200; const left = 4; const right = 4; const top = 30; const bottom = 34;
  const plotW = W - left - right; const plotH = H - top - bottom;
  const rows = r.progressive.rows;
  const avgCents = (r.cap.num * 100) / r.cap.den;
  const maxCents = Math.max(...rows.map((t) => t.rateCents), avgCents, r.priceCents ?? 0) * 1.12;
  const y = (cents) => top + plotH - (cents / maxCents) * plotH;
  const raw = rows.map((t) => Math.max((t.kwh / r.totalKwh) * plotW, 26));
  const scale = plotW / raw.reduce((a, b) => a + b, 0);
  let x = left;
  const blocks = rows.flatMap((t, i) => {
    const w = raw[i] * scale;
    const g = [
      s('rect', { class: `t${i}`, x: x + 0.5, y: y(t.rateCents), width: Math.max(w - 1, 1), height: top + plotH - y(t.rateCents), rx: 3 }),
      s('text', { class: 'rate-label', x: x + w / 2, y: y(t.rateCents) - 5, 'text-anchor': 'middle' }, fmtCents(t.rateCents)),
      w >= 40 && s('text', { x: x + w / 2, y: H - bottom + 16, 'text-anchor': 'middle' }, `${fmtInt(t.kwh)}度`),
    ];
    x += w;
    return g;
  });
  const lines = [
    s('line', { class: 'avg-line', x1: left, x2: W - right, y1: y(avgCents), y2: y(avgCents) }),
    s('text', { class: 'avg-text', x: left + 2, y: y(avgCents) - 6 }, `平均 ${avgPriceText(r)} 元／度（上限）`),
  ];
  if (r.mode === 'custom') {
    lines.push(
      s('line', { class: 'price-line', x1: left, x2: W - right, y1: y(r.priceCents), y2: y(r.priceCents) }),
      s('text', { class: 'price-text', x: W - right - 2, y: y(r.priceCents) - 6, 'text-anchor': 'end' }, `你的價格 ${fmtCents(r.priceCents)} 元／度`),
    );
  }
  const label = `台電累進費率階梯圖：${rows.map((t) => `${fmtInt(t.kwh)} 度 × ${fmtCents(t.rateCents)} 元`).join('，')}；`
    + `平均每度 ${avgPriceText(r)} 元${r.mode === 'custom' ? `，你的價格每度 ${fmtCents(r.priceCents)} 元` : ''}。`;
  return s('svg', { class: 'tier-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
    s('line', { class: 'axis', x1: left, x2: W - right, y1: top + plotH, y2: top + plotH }),
    blocks, lines);
}

function renderTiers(r) {
  const p = r.progressive;
  const diff = r.billDiff === null ? '' : r.billDiff === 0 ? '（與帳單相符）' : `（帳單 ${r.billDiff > 0 ? '多' : '少'} ${fmtMoney(Math.abs(r.billDiff))}）`;
  return h('div', { class: 'panel tiers' },
    h('h3', { class: 'section-title' }, '台電帳單怎麼算出來的'),
    h('p', { class: 'hint' }, '電費是「累進」的：用得越多，後面每一度越貴。每一階的面積就是那一段的電費。'),
    tierChart(r),
    h('details', {},
      h('summary', {}, `台電累進費率試算：${fmtMoney(p.total)}${diff}`),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, '級距（度）'), h('th', {}, '度數'), h('th', {}, '每度'), h('th', {}, '金額'))),
        h('tbody', {},
          p.rows.map((t) => h('tr', {},
            h('td', {}, t.to === null ? `${fmtInt(t.from)} 以上` : `${fmtInt(t.from)}–${fmtInt(t.to)}`),
            h('td', {}, fmtInt(t.kwh)), h('td', {}, fmtCents(t.rateCents)), h('td', {}, fmtCents(t.amountCents)))),
          h('tr', { class: 'total-row' }, h('td', {}, '合計（四捨五入）'), h('td', {}, fmtInt(r.totalKwh)), h('td', {}), h('td', {}, fmtMoney(p.total))),
        ),
      ),
      h('p', { class: 'hint' }, r.mode === 'custom'
        ? '此試算只用來估計台電帳單；合法上限以上方台電帳單金額為準，各房收費依你的每度價格。'
        : '夏月／非夏月跨期帳單台電會依天數分算，此試算以所選季別計；分攤一律以上方帳單金額為準。'),
    ),
  );
}

/** Puts the legal maximum into whichever price field is in use, so the landlord can fix it in one tap. */
function useLegalMax(r) {
  const name = r.customPricing === 'seasonal' ? r.season : 'flat';
  const el = field(name);
  el.value = fmtCents(r.cap.maxLegalCents);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function renderCompliance(r) {
  const text = complianceText(r);
  if (!r.compliance.overcharge) {
    return h('div', { class: 'banner ok' }, h('strong', { class: 'banner-title' }, '每度價格在合法範圍內'), text);
  }
  return h('div', { class: 'banner warn' },
    h('strong', { class: 'banner-title' }, '每度價格超過合法上限，調整一下就好'),
    text,
    r.cap.maxLegalCents > 0 && h('button', { type: 'button', onclick: () => useLegalMax(r) },
      `改成每度 ${fmtCents(r.cap.maxLegalCents)} 元（合法上限）`),
  );
}

/** Who used how much electricity: one stacked bar of every room's own kWh plus the shared public kWh. */
function usageBar(r) {
  const segs = r.rooms.map((room, i) => ({ label: room.name, kwh: room.kwh, color: roomColor(i) }));
  const aria = `用電比例：${segs.map((x) => `${x.label} ${fmtInt(x.kwh)} 度`).join('，')}，公共 ${fmtInt(r.publicKwh)} 度`;
  return [
    h('div', { class: 'stack', role: 'img', 'aria-label': aria },
      segs.map((x) => h('span', { style: `width:${pct(x.kwh, r.totalKwh)};background:${x.color}` })),
      h('span', { class: 'public-fill', style: `width:${pct(r.publicKwh, r.totalKwh)}` })),
    h('ul', { class: 'stack-legend', 'aria-hidden': 'true' },
      segs.map((x) => h('li', {}, h('span', { class: 'swatch', style: `background:${x.color}` }), `${x.label} ${fmtInt(x.kwh)} 度`)),
      h('li', {}, h('span', { class: 'swatch public-fill' }), `公共 ${fmtInt(r.publicKwh)} 度`)),
  ];
}

/**
 * The receipt's ink stamp. Taipower mode charges the bill's own average price, so it is legal by
 * construction; custom mode is legal when price ≤ that average.
 */
function stamp(v) {
  const over = v.mode === 'custom' && v.compliance.overcharge;
  const sub = v.mode !== 'custom'
    ? '依台電均價・未加價'
    : over
      ? `每度多收 ${fmtRatio(v.compliance.excessNum, v.compliance.excessDen, 4)} 元`
      : `每度 ${fmtCents(v.priceCents)} ≤ ${avgPriceText(v)} 元`;
  const title = over ? '超過上限' : '合法收費';
  return h('div', { class: `stamp ${over ? 'over' : 'legal'}`, role: 'img', 'aria-label': `${title}：${sub}` },
    h('span', { class: 'stamp-title' }, title), h('span', { class: 'stamp-sub' }, sub));
}

/** "2026/12/14" — printed on the receipt like a till date. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
};

const receiptHead = (title, sub) => h('header', { class: 'receipt-head' },
  s('svg', { class: 'receipt-logo', viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false' },
    s('path', { d: 'M6 22 24 7l18 15v19a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3Z' }),
    s('path', { class: 'bolt', d: 'M26.5 15 17 28h6.5l-2 10 9.5-13.5h-6.5Z' })),
  h('p', { class: 'receipt-title' }, title),
  h('p', { class: 'receipt-sub' }, sub));

function roomCard(r, room, i, maxEff) {
  return h('article', { class: 'room-card', style: `--room-color:${roomColor(i)}` },
    h('div', { class: 'top' },
      h('span', { class: 'name' }, h('span', { class: 'swatch', 'aria-hidden': 'true' }), room.name),
      h('span', { class: 'leader', 'aria-hidden': 'true' }),
      h('span', { class: 'money' }, fmtMoney(room.amount))),
    h('div', { class: 'meter', 'aria-hidden': 'true' },
      h('span', { class: 'own', style: `width:${pct(room.kwh, maxEff)}` }),
      h('span', { class: 'public-fill', style: `width:${pct(room.publicShare, maxEff)}` })),
    h('p', { class: 'meter-key' },
      `自用 ${fmtInt(room.kwh)} 度 ＋ 公共 ${publicShareText(r)} 度`,
      h('span', { class: 'pct' }, `・佔本期 ${fmtRatio(100 * room.amount, Math.max(r.collected, 1), 0)}%`)),
    h('p', { class: 'formula' }, readingsText(room), h('br'), roomFormulaText(r, room)),
  );
}

function renderResult(raw) {
  resultsEl.replaceChildren();
  if (!STEP2[raw.mode]) return null;
  const head = h('h2', { class: 'step-head' }, h('span', { class: 'step-num', 'aria-hidden': 'true' }, '4'), '分攤結果');
  if (isEmpty(raw)) {
    resultsEl.append(head, h('p', { class: 'empty' }, icon('plug', 'empty-icon'),
      '填好帳單總度數和各房電表讀數，結果會在這裡即時顯示。'));
    return null;
  }
  const r = computeSplit(toInput(raw));
  resultsEl.append(head);
  if (!r.ok) {
    resultsEl.append(h('div', { class: 'errors-box' }, h('p', {}, '還差一點，有幾個地方再確認一下：'),
      h('ul', { class: 'errors' }, r.errors.map((e) => h('li', {}, e.message)))));
    return r;
  }

  const custom = r.mode === 'custom';
  const maxEff = Math.max(...r.rooms.map((x) => x.effectiveKwh));
  const referenceLabel = r.reference.source === 'bill' ? '台電帳單金額' : custom ? '台電帳單金額（累進費率估算）' : '帳單金額（累進費率估算）';
  const period = raw.periodLabel.trim();
  resultsEl.append(h('div', { class: 'receipt-wrap' }, h('article', { class: 'receipt', 'aria-label': '電費分攤收據' },
    receiptHead('電費分攤明細', `${period ? `${period}・` : ''}開立 ${today()}`),
    h('dl', { class: 'summary' },
      h('dt', {}, '台電帳單'), h('dd', {}, `${fmtInt(r.totalKwh)} 度`),
      custom && [h('dt', {}, '本期應收總額'), h('dd', {}, chargeText(r))],
      h('dt', {}, custom ? `${referenceLabel}（檢查上限用）` : referenceLabel), h('dd', {}, fmtMoney(r.reference.total)),
      h('dt', {}, '當期每度平均電價'), h('dd', {}, `${avgPriceText(r)} 元`),
      h('dt', {}, '合法每度上限（取到分）'), h('dd', {}, `${fmtCents(r.cap.maxLegalCents)} 元`),
      h('dt', {}, '公共用電'), h('dd', {}, `${publicKwhText(r)}，${r.rooms.length} 間平分，每間 ${publicShareText(r)} 度`),
    ),
    r.reference.source === 'estimated' && h('p', { class: 'receipt-note' }, custom
      ? '* 台電帳單金額是依累進費率自動帶入的估算值，合法上限以實際帳單為準；請在上方改成帳單金額。'
      : '* 帳單金額是依台電累進費率自動帶入的估算值；與實際帳單不同時，請在上方改成帳單金額。'),
    h('p', { class: 'receipt-rule' }, '誰用了多少電'),
    ...usageBar(r),
    h('p', { class: 'receipt-rule' }, '各房應繳'),
    h('div', { class: 'room-cards' }, r.rooms.map((room, i) => roomCard(r, room, i, maxEff))),
    h('div', { class: 'hero' },
      h('p', { class: 'hero-label' }, custom ? `本期 ${r.roomCount} 間應收合計` : `本期 ${r.roomCount} 間電費合計`),
      h('p', { class: 'hero-amount' }, fmtMoney(r.collected)),
      h('p', { class: 'reconcile' }, reconcileText(r)),
      stamp(r)),
    h('p', { class: 'receipt-foot' }, `費率依據：${RATES.name}（查核日 ${RATES.verifiedOn}）`),
  )));
  if (custom) resultsEl.append(renderCompliance(r));
  resultsEl.append(renderTiers(r));

  const text = formatLineMessage(r, { periodLabel: raw.periodLabel });
  const box = h('textarea', { readonly: true, id: 'lineAll', 'aria-label': '全部房間 LINE 訊息內容' });
  box.value = text;
  const status = h('p', { class: 'copy-status', role: 'status' });
  resultsEl.append(h('div', { class: 'panel share-panel' },
    h('h3', { class: 'section-title' }, '傳給每位房客'),
    h('p', { class: 'hint' }, '每間只看得到自己的金額、度數和算式。按「用 LINE 傳」選房客就能送出；連結打開是一張清楚的收據，資料都在連結裡，不會存到任何伺服器。'),
    ...r.rooms.map((_, i) => renderRoomShare(r, i, raw.periodLabel)),
    h('div', { class: 'combined' },
    h('h3', { class: 'section-title' }, '全部房間合併成一則'),
    h('p', { class: 'hint' }, '所有房間的明細在同一則訊息，適合房客群組或自己留存。'),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'primary', onclick: () => copy(text, box, status) }, '一鍵複製'),
      h('a', { class: 'btn line-btn', href: lineShareUrl(text), target: '_blank', rel: 'noopener' }, '用 LINE 傳')),
    status,
    h('details', {}, h('summary', {}, '預覽合併訊息'), box),
  )));
  resultsEl.append(renderSave(raw, r));
  return r;
}

// ── History (item 6): saved only in this browser's localStorage ───────────────────────────────────────
const store = (() => { try { return window.localStorage; } catch { return null; } })();
const typedFields = () => Object.fromEntries(TYPED_FIELDS.map((k) => [k, isManual(k)]));

function renderSave(raw, r) {
  const status = h('p', { class: 'copy-status', role: 'status' });
  const dated = periodInfo(raw.periodStart, raw.periodEnd).ok;
  const saved = dated && loadHistory(store).some((e) => e.id === `${raw.periodStart}_${raw.periodEnd}`);
  return h('div', { class: 'panel save-panel' },
    h('h3', { class: 'section-title' }, '存到這台裝置'),
    h('p', { class: 'hint' }, dated
      ? '存下這期的讀數和金額，下一期打開就會自動帶入上期讀數，也能看各房用電的變化。只存在這個瀏覽器，不會上傳。'
      : '先在步驟 2 選好帳期的開始日和結束日，才能存成紀錄。'),
    h('button', { type: 'button', class: 'primary wide', id: 'saveHistory', disabled: !dated || !store, onclick: () => {
      const res = saveEntry(store, entryFrom(raw, typedFields(), r));
      status.textContent = res.ok ? `已存好「${raw.periodLabel.trim() || raw.periodStart}」，共 ${res.list.length} 期紀錄。` : res.message;
      if (res.ok) renderHistory();
    } }, saved ? '更新這期紀錄' : '存下這期'),
    status);
}

/** Small bar chart per room: own kWh over the saved periods, oldest left. */
function usageChart(series) {
  const W = 120; const H = 36; const n = series.periods.length;
  const max = Math.max(1, ...series.rooms.flatMap((x) => x.kwh.filter((k) => k !== null)));
  const bw = W / Math.max(n, 1);
  return series.rooms.map((room, i) => {
    const last = room.kwh.at(-1);
    const prev = room.kwh.at(-2);
    const change = last !== null && prev != null ? last - prev : null;
    const aria = `${room.name} 各期用電：${room.kwh.map((k, j) => `${series.periods[j].label} ${k === null ? '無' : `${fmtInt(k)} 度`}`).join('，')}`;
    return h('li', { class: 'usage-row', style: `--room-color:${roomColor(i)}` },
      h('span', { class: 'usage-name' }, room.name),
      s('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': aria },
        room.kwh.map((k, j) => k !== null && s('rect', {
          x: j * bw + 2, width: Math.max(bw - 4, 2), y: H - Math.max((k / max) * H, 2), height: Math.max((k / max) * H, 2), rx: 2,
          class: j === n - 1 ? 'latest' : '',
        }))),
      h('span', { class: 'usage-kwh' }, last === null ? '—' : `${fmtInt(last)} 度`,
        change !== null && change !== 0 && h('small', { class: change > 0 ? 'up' : 'down' }, `${change > 0 ? '+' : '−'}${fmtInt(Math.abs(change))}`)));
  });
}

function renderHistory() {
  const card = document.getElementById('history');
  const list = loadHistory(store);
  card.hidden = list.length === 0 || isShareHash(location.hash);
  if (!list.length) { document.getElementById('historyBody').replaceChildren(); return; }
  const latest = list[0];
  const series = usageSeries(list);
  document.getElementById('historyBody').replaceChildren(
    h('p', { class: 'lead' }, `上一期：${latest.label || latest.start}，${latest.rooms.length} 間${latest.collected === null ? '' : `，合計 ${fmtMoney(latest.collected)}`}。`),
    h('button', { type: 'button', class: 'primary wide', id: 'startNext', onclick: () => applyEntry(nextPeriodSeed(latest), { next: true }) },
      '開始下一期（自動帶入上期讀數）'),
    h('p', { class: 'receipt-rule' }, `各房用電變化（最近 ${series.periods.length} 期）`),
    h('ul', { class: 'usage-list' }, usageChart(series)),
    h('details', {},
      h('summary', {}, `全部紀錄（${list.length} 期）`),
      h('ul', { class: 'history-list' }, list.map((e) => h('li', {},
        h('span', { class: 'history-label' }, e.label || `${e.start}–${e.end}`,
          h('small', {}, `${e.rooms.length} 間・${e.collected === null ? '' : fmtMoney(e.collected)}`)),
        h('button', { type: 'button', class: 'secondary', onclick: () => applyEntry(e) }, '打開'),
        h('button', { type: 'button', class: 'remove', 'aria-label': `刪除 ${e.label || e.start} 的紀錄`, onclick: () => {
          if (!window.confirm(`刪除「${e.label || e.start}」這期紀錄？`)) return;
          deleteEntry(store, e.id);
          renderHistory();
          update();
        } }, icon('close'))))),
      h('p', { class: 'hint' }, '紀錄只存在這個瀏覽器；清除瀏覽資料或換手機就不見了。')),
  );
}

/** Fills the form from a saved period (or a next-period seed) and re-renders. */
function applyEntry(e, { next = false } = {}) {
  const set = (name, value, manual = false) => {
    const el = field(name);
    el.value = value ?? '';
    if (el.hasAttribute('data-auto')) el.dataset.manual = manual && el.value ? '1' : '';
  };
  form.querySelector(`input[name="mode"][value="${e.mode}"]`).checked = true;
  form.querySelector(`input[name="pricing"][value="${e.pricing}"]`).checked = true;
  for (const k of ['flat', 'summer', 'nonSummer']) set(k, e[k]);
  set('periodStart', e.start);
  set('periodEnd', e.end);
  set('periodLabel', next ? '' : e.label, !next && e.labelManual);
  for (const k of AUTO_FIELDS) set(k, next ? '' : e[k], true);
  field('months').value = String(e.months);
  if (e.season) field('season').value = e.season;
  roomsEl.replaceChildren();
  for (const room of e.rooms) {
    addRoom();
    const row = roomsEl.lastElementChild;
    row.querySelector('[data-f="name"]').value = room.name;
    row.querySelector('[data-f="prev"]').value = String(room.prev);
    row.querySelector('[data-f="curr"]').value = String(room.curr);
  }
  selected = 0;
  update();
  document.getElementById(next ? 'step2' : 'results').scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  (next ? field('periodEnd') : null)?.focus({ preventScroll: true });
}

const pageBase = () => `${location.origin}${location.pathname}`;
/** LINE's official share URL: opens LINE's friend/group picker with the text filled in. */
const lineShareUrl = (text) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

function renderRoomShare(r, i, periodLabel) {
  const view = roomView(r, i, { periodLabel });
  const link = shareUrl(pageBase(), roomShareData(r, i, { periodLabel }));
  const text = formatRoomMessage(view, { link });
  const box = h('textarea', { readonly: true, class: 'room-msg', 'aria-label': `${view.room.name} 的 LINE 訊息` });
  box.value = text;
  const linkBox = h('input', { readonly: true, class: 'room-link', 'aria-label': `${view.room.name} 的帳單連結` });
  linkBox.value = link;
  const status = h('p', { class: 'copy-status', role: 'status' });
  return h('article', { class: 'room-share', style: `--room-color:${roomColor(i)}` },
    h('p', { class: 'share-head' }, h('span', { class: 'name' }, view.room.name), h('span', { class: 'money' }, fmtMoney(view.room.amount))),
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn line-btn', href: lineShareUrl(text), target: '_blank', rel: 'noopener', 'aria-label': `用 LINE 傳給 ${view.room.name}` }, '用 LINE 傳'),
      h('button', { type: 'button', class: 'primary', onclick: () => copy(text, box, status) }, '複製訊息'),
      h('button', { type: 'button', class: 'secondary', onclick: () => copy(link, linkBox, status, '已複製連結。') }, '複製連結'),
    ),
    status,
    h('details', {}, h('summary', {}, '預覽訊息與連結'), box, linkBox),
  );
}

/** Tenant view: a shared link (#v=1&…) shows that one room's bill instead of the calculator. */
function renderTenant() {
  const tenantEl = document.getElementById('tenant');
  const shared = isShareHash(location.hash);
  tenantEl.hidden = !shared;
  form.hidden = shared;
  document.getElementById('progress').hidden = shared;
  document.querySelector('header .trust').hidden = shared;
  renderHistory();
  if (!shared) { update(); return; }
  resultsEl.hidden = true;
  const v = decodeShare(location.hash);
  const back = h('p', {}, h('a', { href: pageBase() }, '我是房東，自己算電費 →'));
  if (!v.ok) {
    tenantEl.replaceChildren(h('h2', {}, '連結無法讀取'),
      h('div', { class: 'errors-box' }, h('p', { class: 'errors' }, '這個帳單連結不完整或內容被改過，請向房東重新索取。')), back);
    return;
  }
  const share = v.publicKwh / v.roomCount;
  const eff = v.room.kwh + share;
  const text = formatRoomMessage(v, { link: location.href });
  const status = h('p', { class: 'copy-status', role: 'status' });
  tenantEl.replaceChildren(
    h('div', { class: 'receipt-wrap' }, h('article', { class: 'receipt', 'aria-label': '電費收據' },
      receiptHead('房東傳來的電費明細', v.periodLabel || '本期電費'),
      h('h2', { class: 'receipt-room' }, roomTitleText(v)),
      h('p', { class: 'amount' }, h('span', {}, '應繳 '), h('strong', {}, fmtMoney(v.room.amount))),
      h('div', { class: 'split-viz', style: `--room-color:${roomColor(0)}` },
        h('div', { class: 'meter', 'aria-hidden': 'true' },
          h('span', { class: 'own', style: `width:${pct(v.room.kwh, eff)}` }),
          h('span', { class: 'public-fill', style: `width:${pct(share, eff)}` })),
        h('p', { class: 'meter-key' }, `你的用電 ${fmtInt(v.room.kwh)} 度 ＋ 公共分攤 ${publicShareText(v)} 度`)),
      h('ul', { class: 'room-lines' }, roomDetailLines(v).map((line) => h('li', {}, line))),
      h('div', { class: 'tenant-stamp' }, stamp(v)),
    )),
    h('button', { type: 'button', class: 'secondary wide', onclick: () => copy(text, null, status) }, '複製這份明細'),
    status,
    h('p', { class: 'verified' }, icon('check', 'inline-icon'), '金額和算式已自動核對，連結內容若被改過，這頁只會顯示「連結無法讀取」。這份帳單只存在連結裡，不會上傳。'),
    back,
  );
}

async function copy(text, box, status, done = '已複製，貼到 LINE 即可。') {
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

function update() {
  const raw = readRaw();
  syncAutoFields(raw);
  raw.periodLabel = field('periodLabel').value; // the auto label is written by syncAutoFields
  syncVisibility(raw);
  syncProgress(raw, renderResult(raw));
}

form.elements.namedItem('season').value = seasonForMonth(new Date().getMonth() + 1);
document.getElementById('rateSource').textContent =
  `費率依據：${RATES.name}，查核日 ${RATES.verifiedOn}。${RATES.note}`;
document.getElementById('addRoom').addEventListener('click', () => {
  const row = addRoom();
  row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  row.querySelector('[data-f="prev"]').focus({ preventScroll: true });
});
/** Picking the period's dates sets 單／雙月 and the season; both stay editable afterwards. */
function applyPeriodDates() {
  const info = periodInfo(field('periodStart').value, field('periodEnd').value);
  if (!info.ok) return;
  field('months').value = String(info.months);
  field('season').value = info.season;
}
const isDateField = (el) => el.name === 'periodStart' || el.name === 'periodEnd';
form.addEventListener('input', (e) => {
  if (e.target.hasAttribute?.('data-auto')) e.target.dataset.manual = e.target.value.trim() ? '1' : '';
  if (isDateField(e.target)) applyPeriodDates();
  update();
});
form.addEventListener('change', (e) => {
  if (isDateField(e.target)) applyPeriodDates();
  update();
});
form.addEventListener('submit', (e) => e.preventDefault());
for (let i = 0; i < 3; i++) addRoom();
window.addEventListener('hashchange', renderTenant);
renderTenant();

/**
 * tabel.js — Табель: смены, календарь, учёт времени, начисление ЗП.
 * Здесь же ведутся сотрудники, графики 4 смен и доступ в приложение (роль + PIN):
 * новый сотрудник с доступом сразу получает учётную запись для входа.
 */
const TB_STORE  = 'cnc_tabel';
const TB_MONTHS = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const TB_DOW    = ['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
const TB_CODE_LABEL = { 'Д': 'День', 'Н': 'Ночь', 'В': 'Выходной', 'О': 'Отпуск', 'Б': 'Больничный', 'П': 'Прогул' };

// Смены 1–4: бригады 12 ч, цикл День → Ночь → 2 дня отдыха (сдвиги 0, 1, 2, 3 — четыре бригады закрывают сутки без пробелов).
// Смена 5: администрация 5/2 (8 ч).
const TB_ADMIN_SHIFT = 5;
const tbShiftLabel = id => id === TB_ADMIN_SHIFT ? `Смена ${id} · Админ` : `Смена ${id}`;
const _brig = (id, offset) => ({ id, name: `Смена ${id} (Бригада №${id})`, type: 'cycle_dn48', dayHours: 12, nightHours: 12, dayTime: '08:00-20:00', nightTime: '20:00-08:00', offset });
const TB_DEFAULT_TEMPLATES = {
  1: _brig(1, 0), 2: _brig(2, 1), 3: _brig(3, 2), 4: _brig(4, 3),
  5: { id: 5, name: 'Смена 5 (Администрация)', type: '5_2', dayHours: 8, nightHours: 0, dayTime: '08:00-17:00', nightTime: '', offset: 0 },
};
const TB_DEFAULT_EMPLOYEES = [
  { id: 'emp1', shiftId: 1, tabNum: 'ТН-001', name: 'Коваленко А.С.',  role: 'Наладчик ЧПУ 6р',      payType: 'hourly', rate: 320,   bonus: 5000 },
  { id: 'emp2', shiftId: 1, tabNum: 'ТН-002', name: 'Ткаченко М.И.',   role: 'Оператор ЧПУ 5р',      payType: 'hourly', rate: 270,   bonus: 3500 },
  { id: 'emp3', shiftId: 2, tabNum: 'ТН-003', name: 'Петренко Д.В.',   role: 'Оператор ЧПУ 5р',      payType: 'hourly', rate: 270,   bonus: 3500 },
  { id: 'emp4', shiftId: 2, tabNum: 'ТН-004', name: 'Кравчук О.Р.',    role: 'Оператор ЧПУ 4р',      payType: 'hourly', rate: 245,   bonus: 2500 },
  { id: 'emp5', shiftId: 3, tabNum: 'ТН-005', name: 'Мельник И.О.',    role: 'Оператор ЧПУ 5р',      payType: 'hourly', rate: 270,   bonus: 3500 },
  { id: 'emp6', shiftId: 3, tabNum: 'ТН-006', name: 'Савченко Р.Г.',   role: 'Наладчик ЧПУ 5р',      payType: 'hourly', rate: 300,   bonus: 4000 },
  { id: 'emp9', shiftId: 4, tabNum: 'ТН-009', name: 'Зайцев А.Н.',     role: 'Оператор ЧПУ 5р',      payType: 'hourly', rate: 270,   bonus: 3500 },
  { id: 'emp10', shiftId: 4, tabNum: 'ТН-010', name: 'Лисенко К.В.',   role: 'Наладчик ЧПУ 5р',      payType: 'hourly', rate: 300,   bonus: 4000 },
  { id: 'emp7', shiftId: 5, tabNum: 'ТН-007', name: 'Сидоренко В.П.',  role: 'Начальник цеха',       payType: 'salary', rate: 48000, bonus: 7000 },
  { id: 'emp8', shiftId: 5, tabNum: 'ТН-008', name: 'Бондаренко Е.М.', role: 'Технолог / Экономист', payType: 'salary', rate: 36000, bonus: 4000 },
];

let tb = null;                       // данные табеля (хранятся в localStorage)
let tbYear = new Date().getFullYear(), tbMonth = new Date().getMonth();
let tbView = 'shifts';
let tbEditCell = null, tbEditEmpId = null;

const tbClone = o => JSON.parse(JSON.stringify(o));
const tbFmt   = v => Math.round(v).toLocaleString('ru-RU');

// ─── Хранение ────────────────────────────────────────────────────────────────
function tbLoad() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(TB_STORE) || 'null'); } catch (e) {}
  const now = new Date();
  tb = Object.assign({
    employees: tbClone(TB_DEFAULT_EMPLOYEES),
    timesheet: {},
    templates: tbClone(TB_DEFAULT_TEMPLATES),
    payroll:   { nightBonusPct: 20, overtimeMult: 1.5, taxPct: 19.5, basis: 'timesheet' },
    // Дата, от которой отсчитывается цикл «день — ночь — отдых»: цикл не сбрасывается на границе месяцев
    anchor:    localDateStr(new Date(now.getFullYear(), now.getMonth(), 1)),
    v: saved ? 1 : 2,                 // у сохранённых данных без метки версии — версия 1 (запустится миграция)
  }, saved || {});
  if (!Array.isArray(tb.employees)) tb.employees = [];
  tb.timesheet = tb.timesheet || {};
  tb.templates = Object.assign(tbClone(TB_DEFAULT_TEMPLATES), tb.templates || {});
  // Миграция v1 → v2: раньше смена 4 была администрацией. Теперь смены 1–4 — бригады, администрация — смена 5.
  if ((tb.v || 1) < 2) {
    const old4 = saved && saved.templates && saved.templates[4];
    if (old4 && old4.type === '5_2') {
      tb.templates = Object.assign({}, tb.templates, { 5: Object.assign({}, old4, { id: 5, name: /Администрация/.test(old4.name || '') ? 'Смена 5 (Администрация)' : old4.name }), 4: tbClone(TB_DEFAULT_TEMPLATES[4]) });
      tb.employees.forEach(e => { if (e.shiftId === 4) e.shiftId = 5; });
    }
    tb.v = 2;
    try { localStorage.setItem(TB_STORE, JSON.stringify(tb)); } catch (e) {}
  }
  tb.payroll   = Object.assign({ nightBonusPct: 20, overtimeMult: 1.5, taxPct: 19.5, basis: 'timesheet' }, tb.payroll || {});
}
function tbEnsure() { if (!tb) tbLoad(); }
function tbSave()   { if (typeof syncStateChanged === 'function') syncStateChanged(); try { localStorage.setItem(TB_STORE, JSON.stringify(tb)); } catch (e) { console.error('tabel save', e); } }

// Замена всех данных (восстановление из копии / импорт)
function tbReplaceData(data) {
  if (!data || !Array.isArray(data.employees)) return;
  localStorage.setItem(TB_STORE, JSON.stringify(data));
  tb = null; tbLoad();
}

// ─── Период и график ─────────────────────────────────────────────────────────
const tbKey  = (y = tbYear, m = tbMonth) => `${y}-${pad(m + 1)}`;
const tbDays = (y = tbYear, m = tbMonth) => new Date(y, m + 1, 0).getDate();
const tbUtcDay = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };

function tbStandardHours(y = tbYear, m = tbMonth) {
  let h = 0;
  for (let d = 1; d <= tbDays(y, m); d++) { const w = new Date(y, m, d).getDay(); if (w !== 0 && w !== 6) h += 8; }
  return h;
}

function tbComputeCell(shiftId, y, m, d) {
  const tpl  = tb.templates[shiftId] || tb.templates[1];
  const date = new Date(y, m, d);
  if (tpl.type === '5_2') {
    const w = date.getDay();
    if (w === 0 || w === 6) return { code: 'В', hours: 0, timeRange: '', machine: '' };
    return { code: 'Д', hours: n(tpl.dayHours) || 8, timeRange: tpl.dayTime || '08:00-17:00', machine: 'Администрация' };
  }
  const idx = (((tbUtcDay(localDateStr(date)) - tbUtcDay(tb.anchor)) + (parseInt(tpl.offset, 10) || 0)) % 4 + 4) % 4;
  if (idx === 0) return { code: 'Д', hours: n(tpl.dayHours)   || 12, timeRange: tpl.dayTime   || '08:00-20:00', machine: '' };
  if (idx === 1) return { code: 'Н', hours: n(tpl.nightHours) || 12, timeRange: tpl.nightTime || '20:00-08:00', machine: '' };
  return { code: 'В', hours: 0, timeRange: '', machine: '' };
}

function tbBuildEmployeeMonth(emp, y, m) {
  const rec = {};
  for (let d = 1; d <= tbDays(y, m); d++) rec[d] = tbComputeCell(emp.shiftId, y, m, d);
  return rec;
}

// Гарантирует, что на месяц у всех сотрудников есть строки (новые месяцы заполняются по графику)
function tbEnsurePeriod(y = tbYear, m = tbMonth) {
  tbEnsure();
  const key = tbKey(y, m);
  if (!tb.timesheet[key]) tb.timesheet[key] = {};
  let changed = false;
  tb.employees.forEach(emp => {
    if (!tb.timesheet[key][emp.id]) { tb.timesheet[key][emp.id] = tbBuildEmployeeMonth(emp, y, m); changed = true; }
  });
  if (changed) tbSave();
}

function tbApplySchedule(silent = false) {
  if (!silent) {
    if (!requirePerm('canTabel')) return;
    if (!confirm('Перестроить табель месяца по графикам смен? Ручные правки за этот месяц будут потеряны.')) return;
  }
  tbEnsure();
  tb.timesheet[tbKey()] = {};
  tbEnsurePeriod();
  tbSave();
  if (!silent) { renderTabel(); showNotif('✅ Табель заполнен по графикам 4 смен', 'success'); }
}

// ─── Расчёт часов и зарплаты ─────────────────────────────────────────────────
// Часы оператора по журналу станков: сколько времени станки реально работали под его именем (всего и ночью)
const _mhCache = {};
function tbMachineHours(empId, y = tbYear, m = tbMonth) {
  const key = tbKey(y, m), now = Date.now();
  if (!_mhCache[key] || now - _mhCache[key].t > 3000) {
    _mhCache[key] = { t: now, rep: computeReport({ start: new Date(y, m, 1).getTime(), end: new Date(y, m + 1, 1).getTime(), label: key }) };
  }
  const E = _mhCache[key].rep.byEmp[empId] || { runSec: 0, nightSec: 0, parts: 0 };
  return { total: E.runSec / 3600, night: E.nightSec / 3600, parts: E.parts };
}

// basis: 'timesheet' — часы из табеля (по умолчанию), 'machine' — часы работы станков за оператором
function tbStats(emp, y = tbYear, m = tbMonth, basis = (tb.payroll && tb.payroll.basis)) {
  const rec = (tb.timesheet[tbKey(y, m)] || {})[emp.id] || {};
  const standardHours = tbStandardHours(y, m);
  let workDays = 0, totalHours = 0, dayHours = 0, nightHours = 0, vacationDays = 0, sickDays = 0, offOrAbsentDays = 0;

  for (let d = 1; d <= tbDays(y, m); d++) {
    const c = rec[d] || { code: '', hours: 0 };
    const h = n(c.hours);
    if (h > 0) { workDays++; totalHours += h; if (c.code === 'Н') nightHours += h; else dayHours += h; }
    if (c.code === 'О') vacationDays++;
    else if (c.code === 'Б') sickDays++;
    else if (c.code === 'В' || c.code === 'П') offOrAbsentDays++;
  }

  if (basis === 'machine') {
    const mh = tbMachineHours(emp.id, y, m);
    totalHours = Math.round(mh.total * 10) / 10; nightHours = Math.round(mh.night * 10) / 10; dayHours = Math.max(0, Math.round((totalHours - nightHours) * 10) / 10);
  }
  const overtimeHours = Math.max(0, totalHours - standardHours);
  const regularHours  = totalHours - overtimeHours;
  const rate  = n(emp.rate), bonus = n(emp.bonus);
  const nightK = n(tb.payroll.nightBonusPct) / 100;
  const otK    = n(tb.payroll.overtimeMult) || 1.5;
  const taxK   = n(tb.payroll.taxPct) / 100;

  let hourly = rate, basePay;
  if (emp.payType === 'salary') {
    hourly  = standardHours > 0 ? rate / standardHours : 0;
    basePay = rate * (standardHours > 0 ? Math.min(1, totalHours / standardHours) : 0);
  } else {
    basePay = regularHours * rate;
  }
  const nightBonusPay = nightHours * hourly * nightK;
  const overtimePay   = overtimeHours * hourly * otK;
  const leavePay      = vacationDays * 8 * hourly * 0.8 + sickDays * 8 * hourly * 0.6;
  const grossPay = basePay + nightBonusPay + overtimePay + leavePay + bonus;
  const taxes    = grossPay * taxK;
  return { standardHours, workDays, totalHours, dayHours, nightHours, overtimeHours, vacationDays, sickDays,
           offOrAbsentDays, rate, bonus, basePay, nightBonusPay, overtimePay, leavePay, grossPay, taxes, netPay: grossPay - taxes };
}

const tbSorted = () => [...tb.employees].sort((a, b) => (a.shiftId || 1) - (b.shiftId || 1));

// Сводка по месяцу (для Telegram и отчётов)
function tbMonthTotals(y = new Date().getFullYear(), m = new Date().getMonth()) {
  tbEnsurePeriod(y, m);
  const rows = tbSorted().map(emp => ({ emp, s: tbStats(emp, y, m) }));
  return {
    rows, y, m,
    hours: rows.reduce((a, r) => a + r.s.totalHours, 0),
    gross: rows.reduce((a, r) => a + r.s.grossPay, 0),
    tax:   rows.reduce((a, r) => a + r.s.taxes, 0),
    net:   rows.reduce((a, r) => a + r.s.netPay, 0),
  };
}

// Кто сегодня на смене (по табелю)
function tbOnShiftToday() {
  tbEnsure();
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  tbEnsurePeriod(y, m);
  const out = { day: [], night: [] };
  tbSorted().forEach(emp => {
    const c = ((tb.timesheet[tbKey(y, m)] || {})[emp.id] || {})[d];
    if (c && n(c.hours) > 0) (c.code === 'Н' ? out.night : out.day).push(emp.name);
  });
  return out;
}

// ─── Права и вспомогательные ─────────────────────────────────────────────────
function tbCanEdit() { return typeof can === 'function' && can('canTabel'); }

function tbBadge(shiftId) {
  return `<span class="tb-badge s${shiftId}">${tbShiftLabel(shiftId)}</span>`;
}

function tbOpenModal(id)  { document.getElementById(id)?.classList.add('open'); }
function tbCloseModal(id) { document.getElementById(id)?.classList.remove('open'); }
function tbCloseAllModals() { document.querySelectorAll('.tb-modal.open').forEach(el => el.classList.remove('open')); }

// ─── Главная отрисовка ───────────────────────────────────────────────────────
function tbFillPeriodSelects() {
  const ms = document.getElementById('tb-month'), ys = document.getElementById('tb-year');
  if (!ms || !ys) return;
  if (!ms.options.length) ms.innerHTML = TB_MONTHS.map((t, i) => `<option value="${i}">${t}</option>`).join('');
  const base = new Date().getFullYear();
  const from = Math.min(base - 1, tbYear), to = Math.max(base + 1, tbYear);
  let html = '';
  for (let y = from; y <= to; y++) html += `<option value="${y}">${y}</option>`;
  if (ys.innerHTML !== html) ys.innerHTML = html;
  ms.value = tbMonth; ys.value = tbYear;
}

function tbChangePeriod() {
  tbMonth = parseInt(document.getElementById('tb-month').value, 10);
  tbYear  = parseInt(document.getElementById('tb-year').value, 10);
  renderTabel();
}

function tbSwitchView(v) {
  tbView = v;
  renderTabel();
}

function renderTabel() {
  if (!document.getElementById('tb-month')) return;
  tbEnsurePeriod();
  tbFillPeriodSelects();

  const canE = tbCanEdit(), canU = can('canManageUsers'), canX = can('canExport');
  document.querySelectorAll('[data-tb-edit]').forEach(el => { el.style.display = canE ? '' : 'none'; });
  document.querySelectorAll('[data-tb-users]').forEach(el => { el.style.display = canU ? '' : 'none'; });
  document.querySelectorAll('[data-tb-export]').forEach(el => { el.style.display = canX ? '' : 'none'; });

  document.querySelectorAll('#tb-tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === tbView));
  document.querySelectorAll('.tb-section').forEach(s => { s.style.display = s.id === 'tb-view-' + tbView ? 'block' : 'none'; });

  tbRenderKpis();
  if (tbView === 'shifts')   tbRenderShifts();
  if (tbView === 'calendar') tbRenderCalendar();
  if (tbView === 'time')     tbRenderTime();
  if (tbView === 'payroll')  tbRenderPayroll();
}

function tbRenderKpis() {
  const all = tb.employees.map(e => tbStats(e));
  const set = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  set('tb-kpi-norm',  tbStandardHours() + ' ч');
  set('tb-kpi-fact',  all.reduce((a, s) => a + s.totalHours, 0) + ' ч');
  set('tb-kpi-over',  all.reduce((a, s) => a + s.overtimeHours, 0) + ' ч');
  set('tb-kpi-fund',  tbFmt(all.reduce((a, s) => a + s.netPay, 0)) + ' ₴');
}

// ─── 1. Табель смен ──────────────────────────────────────────────────────────
function tbCellTitle(c) {
  const p = [];
  if (c.timeRange) p.push('Время: ' + c.timeRange);
  if (c.machine)   p.push('Участок: ' + c.machine);
  return p.join(' · ') || 'Нажмите, чтобы изменить';
}

function tbRenderShifts() {
  const days = tbDays(), key = tbKey();
  const filter = document.getElementById('tb-shift-filter').value;
  const todayStr = todayLocal();
  const canE = tbCanEdit();

  let head = '<th class="tb-name tb-head">Сотрудник / смена</th>';
  for (let d = 1; d <= days; d++) {
    const w = new Date(tbYear, tbMonth, d).getDay();
    const isToday = `${tbYear}-${pad(tbMonth + 1)}-${pad(d)}` === todayStr;
    head += `<th class="tb-dayh${w === 0 || w === 6 ? ' wk' : ''}${isToday ? ' today' : ''}"><b>${d}</b><span>${TB_DOW[w]}</span></th>`;
  }
  head += '<th class="tb-sum">Дней</th><th class="tb-sum fact">Часов</th><th class="tb-sum over">Сверх.</th>';
  document.getElementById('tb-head-row').innerHTML = head;

  const body = tbSorted().filter(e => filter === 'all' || String(e.shiftId) === filter).map(emp => {
    const rec = tb.timesheet[key][emp.id] || {};
    const s = tbStats(emp);
    const acc = typeof getUsers === 'function' ? getUsers().some(u => u.empId === emp.id) : false;
    let cells = '';
    for (let d = 1; d <= days; d++) {
      const c = rec[d] || { code: '', hours: 0 };
      const w = new Date(tbYear, tbMonth, d).getDay();
      const h = n(c.hours);
      const label = TB_CODE_LABEL[c.code] || 'не задано';
      cells += `<td class="tb-dc${w === 0 || w === 6 ? ' wk' : ''}">
        <button type="button" class="tb-chip" data-c="${esc(c.code)}" ${emp.shiftId === TB_ADMIN_SHIFT ? 'data-adm="1"' : ''}
          title="${esc(tbCellTitle(c))}" aria-label="${esc(emp.name)}, ${d} ${TB_MONTHS[tbMonth].toLowerCase()}: ${label}${h ? ', ' + h + ' ч' : ''}"
          onclick="tbOpenCell('${emp.id}', ${d})"><span>${esc(c.code) || '—'}</span>${h > 0 ? `<small>${h}ч</small>` : ''}</button></td>`;
    }
    return `<tr>
      <td class="tb-name">
        <button type="button" class="tb-emp-link" ${canE ? `onclick="tbOpenEmployee('${emp.id}')"` : 'disabled'}>${esc(emp.name)}${acc ? ' <i title="Есть доступ в приложение" aria-label="есть доступ в приложение">🔑</i>' : ''}</button>
        <div class="tb-emp-sub">
          <select class="tb-mini-select" ${canE ? '' : 'disabled'} aria-label="Смена сотрудника ${esc(emp.name)}" onchange="tbChangeShift('${emp.id}', this.value)">
            ${[1, 2, 3, 4, 5].map(i => `<option value="${i}" ${emp.shiftId == i ? 'selected' : ''}>${i === TB_ADMIN_SHIFT ? 'Смена 5 (Адм)' : 'Смена ' + i}</option>`).join('')}
          </select>
          <span>${esc(emp.role)}</span>
        </div>
      </td>${cells}
      <td class="tb-sum">${s.workDays}</td><td class="tb-sum fact">${s.totalHours}</td>
      <td class="tb-sum ${s.overtimeHours > 0 ? 'over' : 'zero'}">${s.overtimeHours > 0 ? '+' + s.overtimeHours : '0'}</td></tr>`;
  }).join('');

  // Покрытие: сколько человек из бригад (смены 1–3) работает днём и ночью. 0 — дыра в графике.
  const cover = (code, label) => {
    let r = `<tr class="tb-foot"><td class="tb-name">${label}</td>`;
    for (let d = 1; d <= days; d++) {
      const cnt = tb.employees.filter(e => e.shiftId !== TB_ADMIN_SHIFT && (((tb.timesheet[key][e.id] || {})[d] || {}).code === code)).length;
      r += `<td class="tb-dc ${cnt === 0 ? 'tb-gap' : ''}" ${cnt === 0 ? 'title="Никто из бригад не работает"' : ''}>${cnt}</td>`;
    }
    return r + '<td colspan="3"></td></tr>';
  };
  const empty = [1, 2, 3, 4].filter(id => !tb.employees.some(e => e.shiftId === id));
  const note = document.getElementById('tb-notice');
  if (note) note.innerHTML = empty.length ? `<div class="tb-warn" role="status">⚠️ В ${empty.length > 1 ? 'сменах' : 'смене'} ${empty.join(', ')} нет сотрудников — в графике остаются дни без смены на линии. Добавьте людей кнопкой «＋ Сотрудник».</div>` : '';
  document.getElementById('tb-body').innerHTML = body
    ? body + cover('Д', 'Покрытие: день (бригады)') + cover('Н', 'Покрытие: ночь (бригады)')
    : '<tr><td class="tb-empty" colspan="40">Нет сотрудников. Добавьте первого кнопкой «＋ Сотрудник».</td></tr>';
}

function tbChangeShift(empId, shiftId) {
  if (!requirePerm('canTabel')) { renderTabel(); return; }
  const emp = tb.employees.find(e => e.id === empId);
  if (!emp) return;
  emp.shiftId = parseInt(shiftId, 10);
  tb.timesheet[tbKey()][emp.id] = tbBuildEmployeeMonth(emp, tbYear, tbMonth);
  tbSave(); renderTabel();
  showNotif(`${emp.name}: Смена ${emp.shiftId}`, 'success');
}

// ─── 2. Календарь сотрудника ─────────────────────────────────────────────────
let tbCalEmp = '';
function tbRenderCalendar() {
  const sel = document.getElementById('tb-cal-emp');
  const list = tbSorted();
  const html = list.map(e => `<option value="${e.id}">[${tbShiftLabel(e.shiftId)}] ${esc(e.name)}</option>`).join('');
  if (sel.innerHTML !== html) sel.innerHTML = html;
  if (!list.some(e => e.id === tbCalEmp)) tbCalEmp = list[0]?.id || '';
  sel.value = tbCalEmp;

  const emp = tb.employees.find(e => e.id === tbCalEmp);
  const grid = document.getElementById('tb-cal-grid');
  const sum  = document.getElementById('tb-cal-sum');
  if (!emp) { sum.innerHTML = ''; grid.innerHTML = '<div class="tb-empty" style="grid-column:1/-1">Добавьте сотрудника, чтобы увидеть календарь.</div>'; return; }

  const s = tbStats(emp), tpl = tb.templates[emp.shiftId] || tb.templates[1];
  sum.innerHTML = `<span>График: <b>${esc(tpl.name)}</b></span><span>Смен: <b>${s.workDays}</b></span><span>Часов: <b class="ok">${s.totalHours} ч</b></span><span>К выплате: <b class="pri">${tbFmt(s.netPay)} ₴</b></span>`;

  const first = new Date(tbYear, tbMonth, 1).getDay();
  let out = '<div class="tb-cal-pad" aria-hidden="true"></div>'.repeat(first === 0 ? 6 : first - 1);
  const rec = tb.timesheet[tbKey()][emp.id] || {};
  for (let d = 1; d <= tbDays(); d++) {
    const c = rec[d] || { code: '', hours: 0, timeRange: '', machine: '' };
    const w = new Date(tbYear, tbMonth, d).getDay();
    const h = n(c.hours);
    const lbl = c.code === 'Д' && emp.shiftId === TB_ADMIN_SHIFT ? 'Админ' : (c.code === 'В' ? (emp.shiftId === TB_ADMIN_SHIFT ? 'Выходной' : 'Отдых') : (TB_CODE_LABEL[c.code] || 'Не задано'));
    out += `<button type="button" class="tb-cal-day" data-c="${esc(c.code)}" ${emp.shiftId === TB_ADMIN_SHIFT ? 'data-adm="1"' : ''} onclick="tbOpenCell('${emp.id}', ${d})"
        aria-label="${d} ${TB_MONTHS[tbMonth].toLowerCase()}: ${lbl}${h ? ', ' + h + ' ч' : ''}">
      <b class="${w === 0 || w === 6 ? 'wk' : ''}">${d}</b>
      <span class="tb-cal-lbl">${lbl}${h ? ' · ' + h + 'ч' : ''}</span>
      ${c.timeRange ? `<small>${esc(c.timeRange)}</small>` : ''}</button>`;
  }
  grid.innerHTML = out;
}
function tbCalEmpChange(id) { tbCalEmp = id; tbRenderCalendar(); }

// ─── 3. Учёт времени ─────────────────────────────────────────────────────────
function tbRenderTime() {
  document.getElementById('tb-time-body').innerHTML = tbSorted().map(emp => {
    const s = tbStats(emp);
    return `<tr>
      <td class="muted">${esc(emp.tabNum)}</td>
      <td><b>${esc(emp.name)}</b> ${tbBadge(emp.shiftId)}<div class="tb-emp-sub"><span>${esc(emp.role)}</span></div></td>
      <td class="c">${s.standardHours}</td><td class="c">${s.workDays}</td>
      <td class="c ok"><b>${s.totalHours}</b></td><td class="c">${s.dayHours}</td><td class="c">${s.nightHours}</td>
      <td class="c ${s.overtimeHours > 0 ? 'warn' : 'muted'}">${s.overtimeHours}</td>
      <td class="c">${s.vacationDays}</td><td class="c">${s.sickDays}</td><td class="c muted">${s.offOrAbsentDays}</td></tr>`;
  }).join('') || '<tr><td class="tb-empty" colspan="11">Нет сотрудников</td></tr>';
}

// ─── 4. Начисление ЗП ────────────────────────────────────────────────────────
function tbRenderPayroll() {
  const canE = tbCanEdit();
  const set = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  set('tb-cfg-night', tb.payroll.nightBonusPct); set('tb-cfg-ot', tb.payroll.overtimeMult); set('tb-cfg-tax', tb.payroll.taxPct);
  const bs = document.getElementById('tb-cfg-basis'); if (bs) bs.value = tb.payroll.basis === 'machine' ? 'machine' : 'timesheet';
  ['tb-cfg-night', 'tb-cfg-ot', 'tb-cfg-tax', 'tb-cfg-basis'].forEach(id => { document.getElementById(id).disabled = !canE; });

  let g = 0, t = 0, nn = 0;
  const rows = tbSorted().map(emp => {
    const s = tbStats(emp);
    g += s.grossPay; t += s.taxes; nn += s.netPay;
    return `<tr>
      <td><b>${esc(emp.name)}</b> ${tbBadge(emp.shiftId)}<div class="tb-emp-sub"><span>${esc(emp.role)} · ${s.totalHours} ч</span></div></td>
      <td class="c"><select class="tb-mini-select" ${canE ? '' : 'disabled'} aria-label="Тип оплаты ${esc(emp.name)}" onchange="tbUpdatePay('${emp.id}','payType',this.value)">
        <option value="hourly" ${emp.payType === 'hourly' ? 'selected' : ''}>₴/час</option><option value="salary" ${emp.payType === 'salary' ? 'selected' : ''}>Оклад</option></select></td>
      <td class="r"><input class="tb-num" type="number" min="0" step="${emp.payType === 'salary' ? 1000 : 10}" value="${esc(emp.rate)}" ${canE ? '' : 'disabled'} aria-label="Ставка ${esc(emp.name)}" onchange="tbUpdatePay('${emp.id}','rate',this.value)"></td>
      <td class="r">${tbFmt(s.basePay)} ₴</td>
      <td class="r night">+${tbFmt(s.nightBonusPay)} ₴</td>
      <td class="r warn">+${tbFmt(s.overtimePay)} ₴</td>
      <td class="r">${tbFmt(s.leavePay)} ₴</td>
      <td class="r"><input class="tb-num" type="number" min="0" step="500" value="${esc(emp.bonus)}" ${canE ? '' : 'disabled'} aria-label="Премия ${esc(emp.name)}" onchange="tbUpdatePay('${emp.id}','bonus',this.value)"></td>
      <td class="r"><b>${tbFmt(s.grossPay)} ₴</b></td>
      <td class="r bad">−${tbFmt(s.taxes)} ₴</td>
      <td class="r ok"><b>${tbFmt(s.netPay)} ₴</b></td></tr>`;
  }).join('');
  tbRenderHoursCompare();
  document.getElementById('tb-pay-body').innerHTML = (rows || '<tr><td class="tb-empty" colspan="11">Нет сотрудников</td></tr>') +
    `<tr class="tb-total"><td colspan="8" class="r">ИТОГО</td><td class="r">${tbFmt(g)} ₴</td><td class="r bad">−${tbFmt(t)} ₴</td><td class="r ok">${tbFmt(nn)} ₴</td></tr>`;
}

function tbRenderHoursCompare() {
  const el = document.getElementById('tb-hours-compare');
  if (!el) return;
  const rows = tbSorted().map(emp => {
    const a = tbStats(emp, tbYear, tbMonth, 'timesheet'), mh = tbMachineHours(emp.id, tbYear, tbMonth);
    const diff = mh.total - a.totalHours, util = a.totalHours > 0 ? mh.total / a.totalHours * 100 : 0;
    return `<tr><td><b>${esc(emp.name)}</b></td><td class="c">${a.totalHours}</td><td class="c">${fmtDec(mh.total)}</td>
      <td class="c ${diff < 0 ? 'warn' : 'ok'}">${diff > 0 ? '+' : ''}${fmtDec(diff)}</td><td class="c">${a.nightHours}</td><td class="c">${fmtDec(mh.night)}</td>
      <td class="c">${fmtDec(util, 0)}%</td><td class="c">${fmtN(mh.parts)}</td></tr>`;
  }).join('');
  el.innerHTML = `
    <h3 class="rep-h">Часы оператора (табель) и часы станков (журнал)</h3>
    <div class="tb-scroll"><table class="tb-table">
      <thead><tr><th>Сотрудник</th><th class="c">Табель, ч</th><th class="c">Станки, ч</th><th class="c">Разница</th><th class="c">Ночь (табель)</th><th class="c">Ночь (станки)</th><th class="c">Загрузка</th><th class="c">Деталей</th></tr></thead>
      <tbody>${rows || '<tr><td class="tb-empty" colspan="8">Нет сотрудников</td></tr>'}</tbody>
    </table></div>
    <div class="hint">«Табель» — часы присутствия по графику, «Станки» — время, пока станки работали под именем оператора (если ведёт несколько станков сразу, часы суммируются). База расчёта зарплаты выбирается выше; по умолчанию — табель.</div>`;
}

function tbUpdatePayrollCfg() {
  if (!requirePerm('canTabel')) { renderTabel(); return; }
  tb.payroll.nightBonusPct = n(document.getElementById('tb-cfg-night').value);
  tb.payroll.overtimeMult  = n(document.getElementById('tb-cfg-ot').value) || 1;
  tb.payroll.taxPct        = n(document.getElementById('tb-cfg-tax').value);
  tb.payroll.basis         = document.getElementById('tb-cfg-basis').value === 'machine' ? 'machine' : 'timesheet';
  tbSave(); renderTabel();
  showNotif('Коэффициенты расчёта ЗП обновлены', 'success');
}

function tbUpdatePay(empId, field, value) {
  if (!requirePerm('canTabel')) { renderTabel(); return; }
  const emp = tb.employees.find(e => e.id === empId);
  if (!emp) return;
  if (field === 'payType') { emp.payType = value; emp.rate = value === 'salary' ? 35000 : 260; }
  else emp[field] = n(value);
  tbSave(); renderTabel();
}

// ─── Ячейка дня ──────────────────────────────────────────────────────────────
function tbOpenCell(empId, day) {
  if (!requirePerm('canTabel')) return;
  const emp = tb.employees.find(e => e.id === empId);
  if (!emp) return;
  tbEditCell = { empId, day };
  const c = ((tb.timesheet[tbKey()] || {})[empId] || {})[day] || { code: '', hours: 0, timeRange: '', machine: '' };
  const g = id => document.getElementById(id);
  g('tb-cell-title').textContent = `${emp.name} · Смена ${emp.shiftId}`;
  g('tb-cell-date').textContent  = `${day} ${TB_MONTHS[tbMonth].toLowerCase()} ${tbYear}`;
  g('tb-cell-code').value  = c.code || '';
  g('tb-cell-hours').value = c.hours || 0;
  g('tb-cell-time').value  = c.timeRange || '';
  const names = [...new Set([...machines.map(m => m.name), 'ОТК / Наладка', 'Администрация', c.machine].filter(Boolean))];
  g('tb-cell-machine').innerHTML = '<option value="">Не указан</option>' + names.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  g('tb-cell-machine').value = c.machine || '';
  tbOpenModal('tb-cell-modal');
}

function tbPreset(code, hours, range) {
  document.getElementById('tb-cell-code').value  = code;
  document.getElementById('tb-cell-hours').value = hours;
  document.getElementById('tb-cell-time').value  = range || '';
}

function tbSaveCell() {
  if (!tbEditCell || !requirePerm('canTabel')) return;
  const g = id => document.getElementById(id);
  const { empId, day } = tbEditCell;
  const key = tbKey();
  tb.timesheet[key] = tb.timesheet[key] || {};
  tb.timesheet[key][empId] = tb.timesheet[key][empId] || {};
  tb.timesheet[key][empId][day] = {
    code: g('tb-cell-code').value.trim().toUpperCase(),
    hours: Math.min(24, Math.max(0, n(g('tb-cell-hours').value))),
    timeRange: g('tb-cell-time').value.trim(),
    machine: g('tb-cell-machine').value,
  };
  tbSave(); tbCloseModal('tb-cell-modal'); tbEditCell = null; renderTabel();
  showNotif('Смена, часы и ЗП обновлены', 'success');
}

// ─── Графики 4 смен ──────────────────────────────────────────────────────────
function tbOpenTemplates() {
  if (!requirePerm('canTabel')) return;
  document.getElementById('tb-tpl-anchor').value = tb.anchor;
  document.getElementById('tb-tpl-list').innerHTML = [1, 2, 3, 4, 5].map(id => {
    const t = tb.templates[id], cyc = t.type === 'cycle_dn48';
    return `<section class="tb-tpl">
      <div class="tb-tpl-head">
        <input class="input" id="tb-tpl-name-${id}" value="${esc(t.name)}" aria-label="Название смены ${id}">
        <span class="tb-tag">${cyc ? 'День → Ночь → 2 дня отдыха' : '5/2 (Пн–Пт)'}</span>
      </div>
      <div class="tb-tpl-grid">
        <div><label class="field-label" for="tb-tpl-dh-${id}">Дневная (ч)</label><input class="input" id="tb-tpl-dh-${id}" type="number" min="1" max="24" step="0.5" value="${esc(t.dayHours)}"></div>
        <div><label class="field-label" for="tb-tpl-dt-${id}">Время дня</label><input class="input" id="tb-tpl-dt-${id}" value="${esc(t.dayTime)}"></div>
        ${cyc ? `
        <div><label class="field-label" for="tb-tpl-nh-${id}">Ночная (ч)</label><input class="input" id="tb-tpl-nh-${id}" type="number" min="1" max="24" step="0.5" value="${esc(t.nightHours)}"></div>
        <div><label class="field-label" for="tb-tpl-of-${id}">Сдвиг цикла</label>
          <select class="input" id="tb-tpl-of-${id}">
            ${['День в дату начала', 'Ночь в дату начала', 'Отдых (1-й день)', 'Отдых (2-й день)'].map((l, i) => `<option value="${i}" ${t.offset == i ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div>` : `<div class="tb-tpl-note">Сб и Вс — выходные автоматически.</div>`}
      </div></section>`;
  }).join('');
  tbOpenModal('tb-tpl-modal');
}

function tbSaveTemplates() {
  if (!requirePerm('canTabel')) return;
  const g = id => document.getElementById(id);
  const anchor = g('tb-tpl-anchor').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) { showNotif('Укажите дату начала цикла', 'error'); return; }
  tb.anchor = anchor;
  [1, 2, 3, 4, 5].forEach(id => {
    const t = tb.templates[id];
    t.name     = g(`tb-tpl-name-${id}`).value.trim() || t.name;
    t.dayHours = n(g(`tb-tpl-dh-${id}`).value) || t.dayHours;
    t.dayTime  = g(`tb-tpl-dt-${id}`).value.trim() || t.dayTime;
    if (t.type === 'cycle_dn48') {
      t.nightHours = n(g(`tb-tpl-nh-${id}`).value) || 12;
      t.offset     = parseInt(g(`tb-tpl-of-${id}`).value, 10) || 0;
    }
  });
  tb.timesheet[tbKey()] = {};
  tbEnsurePeriod(); tbSave();
  tbCloseModal('tb-tpl-modal'); renderTabel();
  showNotif('✅ Графики сохранены, месяц пересчитан', 'success');
}

function tbResetTemplates() {
  if (!requirePerm('canTabel') || !confirm('Вернуть стандартные графики смен?')) return;
  tb.templates = tbClone(TB_DEFAULT_TEMPLATES);
  tbSave(); tbOpenTemplates();
}

// ─── Сотрудники и доступ в приложение ───────────────────────────────────────
const tbAccountOf = empId => (typeof getUsers === 'function' ? getUsers() : []).find(u => u.empId === empId) || null;
const tbAdminsLeft = (users, exceptId) => users.some(u => u.role === 'admin' && u.id !== exceptId);

function tbOpenEmployee(empId) {
  if (!requirePerm('canTabel')) return;
  tbEditEmpId = empId || null;
  const emp = empId ? tb.employees.find(e => e.id === empId) : null;
  const acc = emp ? tbAccountOf(emp.id) : null;
  const g = id => document.getElementById(id);
  g('tb-emp-title').textContent = emp ? 'Сотрудник' : 'Новый сотрудник';
  g('tb-emp-name').value  = emp?.name || '';
  g('tb-emp-role').value  = emp?.role || '';
  g('tb-emp-shift').value = emp?.shiftId || 1;
  g('tb-emp-pay').value   = emp?.payType || 'hourly';
  g('tb-emp-tab').value   = emp?.tabNum || `ТН-${pad(tb.employees.length + 1).padStart(3, '0')}`;
  g('tb-emp-rate').value  = emp ? emp.rate : 260;
  g('tb-emp-bonus').value = emp ? emp.bonus : 3000;
  g('tb-emp-tgid').value  = emp?.tgId || '';
  g('tb-emp-access').value = acc?.role || '';
  g('tb-emp-pin').value    = '';
  g('tb-emp-pin').placeholder = acc ? 'Оставьте пустым, чтобы не менять' : '4–8 цифр';
  g('tb-emp-access-wrap').style.display = can('canManageUsers') ? 'block' : 'none';
  g('tb-emp-delete').style.display = emp ? '' : 'none';
  tbToggleAccessPin();
  tbOpenModal('tb-emp-modal');
}

function tbToggleAccessPin() {
  const on = !!document.getElementById('tb-emp-access').value;
  document.getElementById('tb-emp-pin-wrap').style.display = on ? 'block' : 'none';
}

// Проверка доступа ДО сохранения (чтобы не получить сотрудника без учётной записи или наоборот)
function tbCheckAccess(empId, role, pin) {
  const users = getUsers();
  const cur = empId ? users.find(u => u.empId === empId) : null;
  if (!role) {
    if (cur && cur.id === currentUser?.id) return 'Нельзя снять доступ у самого себя';
    if (cur && !tbAdminsLeft(users, cur.id)) return 'Должен остаться хотя бы один администратор';
    return '';
  }
  if (!ROLES[role]) return 'Неверная роль';
  const finalPin = pin || cur?.pin || '';
  if (finalPin.length < 4) return 'PIN — минимум 4 символа';
  if (users.some(u => u.pin === finalPin && u.id !== cur?.id)) return 'Этот PIN уже занят';
  if (cur && cur.role === 'admin' && role !== 'admin' && !tbAdminsLeft(users, cur.id)) return 'Должен остаться хотя бы один администратор';
  return '';
}

function tbApplyAccess(emp, role, pin) {
  const users = getUsers();
  const idx = users.findIndex(u => u.empId === emp.id);
  if (!role) { if (idx >= 0) users.splice(idx, 1); saveUsers(users); return; }
  if (idx >= 0) users[idx] = { ...users[idx], name: emp.name, role, pin: pin || users[idx].pin };
  else users.push({ id: 'u' + Date.now(), name: emp.name, role, pin, empId: emp.id, createdAt: nowISO() });
  saveUsers(users);
  const me = users.find(u => u.id === currentUser?.id);
  if (me) { currentUser = me; resetModuleCache(); applyRoleUI(); renderNavBar(); }
}

function tbSaveEmployee() {
  if (!requirePerm('canTabel')) return;
  const g = id => document.getElementById(id);
  const name = g('tb-emp-name').value.trim();
  if (!name) { showNotif('Введите ФИО сотрудника', 'error'); return; }
  const manage = can('canManageUsers');
  const role = g('tb-emp-access').value, pin = g('tb-emp-pin').value.trim();
  if (manage) { const err = tbCheckAccess(tbEditEmpId, role, pin); if (err) { showNotif(err, 'error'); return; } }

  const data = {
    name, role: g('tb-emp-role').value.trim() || 'Оператор ЧПУ', shiftId: parseInt(g('tb-emp-shift').value, 10) || 1,
    payType: g('tb-emp-pay').value, tabNum: g('tb-emp-tab').value.trim() || `ТН-${String(Date.now()).slice(-3)}`,
    rate: n(g('tb-emp-rate').value), bonus: n(g('tb-emp-bonus').value),
    tgId: g('tb-emp-tgid').value.trim().replace(/[^\d-]/g, ''),
  };
  let emp = tbEditEmpId ? tb.employees.find(e => e.id === tbEditEmpId) : null;
  if (emp) {
    const shiftChanged = emp.shiftId !== data.shiftId;
    Object.assign(emp, data);
    if (shiftChanged) tb.timesheet[tbKey()][emp.id] = tbBuildEmployeeMonth(emp, tbYear, tbMonth);
  } else {
    emp = { id: 'emp_' + Date.now(), ...data };
    tb.employees.push(emp);
    tb.timesheet[tbKey()][emp.id] = tbBuildEmployeeMonth(emp, tbYear, tbMonth);
  }
  if (manage) tbApplyAccess(emp, role, pin);
  else { // имя в учётной записи должно совпадать с именем сотрудника
    const users = getUsers(), u = users.find(x => x.empId === emp.id);
    if (u && u.name !== emp.name) { u.name = emp.name; saveUsers(users); }
  }
  tbSave(); tbCloseModal('tb-emp-modal'); renderTabel();
  showNotif(`✅ ${name}: сохранено`, 'success');
}

function tbDeleteEmployee() {
  if (!requirePerm('canTabel') || !tbEditEmpId) return;
  const emp = tb.employees.find(e => e.id === tbEditEmpId);
  if (!emp) return;
  const acc = tbAccountOf(emp.id);
  if (acc) {
    if (acc.id === currentUser?.id) { showNotif('Нельзя удалить самого себя', 'error'); return; }
    if (!tbAdminsLeft(getUsers(), acc.id)) { showNotif('Должен остаться хотя бы один администратор', 'error'); return; }
    if (!can('canManageUsers')) { showNotif('У сотрудника есть доступ в приложение — удалить может только администратор', 'error'); return; }
  }
  if (!confirm(`Удалить сотрудника «${emp.name}» из табеля${acc ? ' и закрыть ему доступ в приложение' : ''}?`)) return;
  tb.employees = tb.employees.filter(e => e.id !== emp.id);
  Object.values(tb.timesheet).forEach(p => { delete p[emp.id]; });
  if (acc) saveUsers(getUsers().filter(u => u.id !== acc.id));
  tbSave(); tbCloseModal('tb-emp-modal'); renderTabel();
  showNotif('Сотрудник удалён', 'success');
}

// Все учётные записи (в том числе не привязанные к сотруднику): роль, PIN, удаление
function tbOpenAccess() {
  if (!requirePerm('canManageUsers')) return;
  tbRenderAccess();
  tbOpenModal('tb-access-modal');
}

function tbRenderAccess() {
  const users = getUsers();
  document.getElementById('tb-access-list').innerHTML = users.map(u => {
    const emp = u.empId ? tb.employees.find(e => e.id === u.empId) : null;
    return `<div class="tb-acc-row" data-uid="${esc(u.id)}">
      <div class="tb-acc-name"><b>${esc(u.name)}</b>${u.id === currentUser?.id ? ' <span class="tb-me">вы</span>' : ''}
        <small>${emp ? 'сотрудник табеля' : 'без сотрудника'}</small></div>
      <select class="input" data-f="role" aria-label="Роль: ${esc(u.name)}">
        ${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${r.icon} ${r.label}</option>`).join('')}</select>
      <input class="input" data-f="pin" type="password" inputmode="numeric" maxlength="8" value="${esc(u.pin)}" aria-label="PIN: ${esc(u.name)}">
      <button type="button" class="tb-x" ${u.id === currentUser?.id ? 'disabled' : ''} aria-label="Удалить учётную запись ${esc(u.name)}" onclick="tbDeleteAccount('${esc(u.id)}')">🗑</button>
    </div>`;
  }).join('');
  renderRolesMatrix();
}

function tbSaveAccess() {
  if (!requirePerm('canManageUsers')) return;
  const users = getUsers();
  const rows = [...document.querySelectorAll('#tb-access-list .tb-acc-row')];
  const next = users.map(u => {
    const row = rows.find(r => r.dataset.uid === u.id);
    return row ? { ...u, role: row.querySelector('[data-f="role"]').value, pin: row.querySelector('[data-f="pin"]').value.trim() } : u;
  });
  if (next.some(u => u.pin.length < 4))                   { showNotif('PIN — минимум 4 символа у каждого', 'error'); return; }
  if (new Set(next.map(u => u.pin)).size !== next.length) { showNotif('Есть одинаковые PIN — они должны быть разными', 'error'); return; }
  if (!next.some(u => u.role === 'admin'))                { showNotif('Должен остаться хотя бы один администратор', 'error'); return; }
  saveUsers(next);
  const me = next.find(u => u.id === currentUser?.id);
  if (me) { currentUser = me; resetModuleCache(); applyRoleUI(); renderNavBar(); }
  tbCloseModal('tb-access-modal'); renderTabel();
  showNotif('✅ Доступ обновлён', 'success');
}

function tbDeleteAccount(id) {
  if (!requirePerm('canManageUsers')) return;
  if (id === currentUser?.id) { showNotif('Нельзя удалить себя', 'error'); return; }
  const users = getUsers();
  if (!tbAdminsLeft(users, id)) { showNotif('Должен остаться хотя бы один администратор', 'error'); return; }
  if (!confirm('Удалить учётную запись? Сотрудник останется в табеле, но не сможет войти.')) return;
  saveUsers(users.filter(u => u.id !== id));
  tbRenderAccess(); renderTabel();
}

// ─── Экспорт ─────────────────────────────────────────────────────────────────
function tbExportCsv() {
  if (!requirePerm('canExport')) return;
  const q = v => { v = String(v ?? ''); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const days = tbDays(), key = tbKey();
  const head = ['Таб. номер', 'Смена', 'ФИО', 'Должность'];
  for (let d = 1; d <= days; d++) head.push(`${d}.${pad(tbMonth + 1)}`);
  head.push('Дней', 'Всего часов', 'Ночные (ч)', 'Сверхурочные (ч)', 'Ставка/Оклад', 'Начислено', 'К выплате');
  const lines = [head.join(';')];
  tbSorted().forEach(emp => {
    const rec = (tb.timesheet[key] || {})[emp.id] || {}, s = tbStats(emp);
    const row = [emp.tabNum, emp.shiftId === TB_ADMIN_SHIFT ? `Смена ${TB_ADMIN_SHIFT} (Администрация)` : 'Смена ' + emp.shiftId, emp.name, emp.role];
    for (let d = 1; d <= days; d++) { const c = rec[d]; row.push(c && c.code ? (n(c.hours) > 0 ? `${c.code}(${n(c.hours)})` : c.code) : ''); }
    row.push(s.workDays, s.totalHours, s.nightHours, s.overtimeHours, s.rate, Math.round(s.grossPay), Math.round(s.netPay));
    lines.push(row.map(q).join(';'));
  });
  downloadFile(`Табель_${TB_MONTHS[tbMonth]}_${tbYear}.csv`, '\uFEFF' + lines.join('\n'), 'text/csv;charset=utf-8;');
  showNotif('⬇ Табель выгружен в CSV', 'success');
}

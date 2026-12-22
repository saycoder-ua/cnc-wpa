/**
 * events.js — журнал действий со станками, границы смен, «кто на смене», оператор у станка.
 * Журнал — основа отчётов: из событий старт/пауза/продолжение/финиш/сброс считаются работа,
 * простои (с причинами) и выпуск деталей по сменам, станкам и операторам.
 */
const EV_ICON  = { start: '▶', pause: '⏸', resume: '▶', finish: '✅', reset: '⏹', bar: '🔩', stock: '📦', stockwarn: '⚠️',
                   defect: '❌', tool: '🔧', setup: '⚙️', service: '🧹', brk: '🍽', note: '📝', shift: '🔄', operator: '👤' };
const EV_QUICK = [
  { type: 'tool',    text: 'Замена инструмента' },
  { type: 'setup',   text: 'Наладка / смена программы' },
  { type: 'service', text: 'Обслуживание (СОЖ, стружка)' },
  { type: 'brk',     text: 'Перерыв оператора' },
];
const EV_KEEP_DAYS = 400;

// ─── Границы смен (из графика смены 1 в «Табеле»: день HH-HH, ночь — остальное время) ────────
function shiftHours() {
  const t = (typeof tb !== 'undefined' && tb && tb.templates && tb.templates[1]) || null;
  const m = /(\d{1,2}):\d{2}\s*-\s*(\d{1,2}):\d{2}/.exec((t && t.dayTime) || '');
  let a = m ? +m[1] : 8, b = m ? +m[2] : 20;
  if (!(a >= 0 && b > a && b <= 24)) { a = 8; b = 20; }
  return { dayStart: a, dayEnd: b };
}

function shiftWindow(dateStr, kind) {
  const { dayStart, dayEnd } = shiftHours();
  const [y, mo, d] = dateStr.split('-').map(Number);
  const start = kind === 'day' ? new Date(y, mo - 1, d, dayStart) : new Date(y, mo - 1, d, dayEnd);
  const end   = kind === 'day' ? new Date(y, mo - 1, d, dayEnd)   : new Date(y, mo - 1, d + 1, dayStart);
  return { key: dateStr + '_' + (kind === 'day' ? 'D' : 'N'), kind, dateStr, start: +start, end: +end,
           label: `${kind === 'day' ? 'День' : 'Ночь'} ${pad(d)}.${pad(mo)}` };
}
function shiftInfoAt(ts) {
  const { dayStart, dayEnd } = shiftHours();
  const d = new Date(ts), h = d.getHours() + d.getMinutes() / 60;
  if (h >= dayStart && h < dayEnd) return shiftWindow(localDateStr(d), 'day');
  const base = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (h < dayStart ? 1 : 0));
  return shiftWindow(localDateStr(base), 'night');
}
const prevShift = w => shiftInfoAt(w.start - 60000);
function recentShifts(n = 8) { const out = [shiftInfoAt(Date.now())]; while (out.length < n) out.push(prevShift(out[out.length - 1])); return out; }
function shiftWindowByKey(key) { const [ds, k] = key.split('_'); return shiftWindow(ds, k === 'D' ? 'day' : 'night'); }
const hhmm = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

// ─── Кто на смене (по Табелю) ────────────────────────────────────────────────
function onDutyNow(nowMs = Date.now()) {
  tbEnsure();
  const out = [];
  for (const off of [0, -1]) {
    const base = new Date(nowMs); base.setDate(base.getDate() + off);
    const y = base.getFullYear(), m = base.getMonth(), d = base.getDate();
    tbEnsurePeriod(y, m);
    tb.employees.forEach(emp => {
      const c = ((tb.timesheet[tbKey(y, m)] || {})[emp.id] || {})[d];
      if (!c || !(n(c.hours) > 0)) return;
      let sh, sm, eh, em;
      const r = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/.exec(c.timeRange || '');
      if (r) { sh = +r[1]; sm = +r[2]; eh = +r[3]; em = +r[4]; }
      else if (c.code === 'Н') { sh = 20; sm = 0; eh = 8; em = 0; } else { sh = 8; sm = 0; eh = 20; em = 0; }
      const start = new Date(y, m, d, sh, sm).getTime();
      let end = new Date(y, m, d, eh, em).getTime();
      if (end <= start) end += 86400000;
      if (nowMs >= start && nowMs < end && !out.some(x => x.emp.id === emp.id)) out.push({ emp, kind: c.code === 'Н' ? 'night' : 'day', until: end });
    });
  }
  return out;
}

function currentShiftSummary(nowMs = Date.now()) {
  const duty = onDutyNow(nowMs);
  const crew = duty.filter(x => x.emp.shiftId !== TB_ADMIN_SHIFT).map(x => x.emp);
  const admin = duty.filter(x => x.emp.shiftId === TB_ADMIN_SHIFT).map(x => x.emp);
  const info = shiftInfoAt(nowMs);
  return { info, kind: info.kind, crew, admin, brigades: [...new Set(crew.map(e => e.shiftId))].sort(), until: info.end };
}

function renderShiftBadge() {
  const el = document.getElementById('shift-badge');
  if (!el) return;
  const s = currentShiftSummary();
  const kind = s.kind === 'day' ? 'день' : 'ночь';
  const ok = s.brigades.length > 0;
  el.className = 'shift-badge ' + (ok ? 'ok' : 'gap');
  el.textContent = ok ? `Смена ${s.brigades.join(' + ')} · ${kind} · до ${hhmm(s.until)}` : `Нет смены на линии · ${kind} · до ${hhmm(s.until)}`;
  el.title = (s.crew.length ? 'На смене: ' + s.crew.map(e => e.name).join(', ') : 'По табелю на линии никто не работает')
           + (s.admin.length ? '\nАдминистрация: ' + s.admin.map(e => e.name).join(', ') : '');
}

// ─── Оператор у станка ───────────────────────────────────────────────────────
// Авто: операторы текущей смены распределяются по станкам по кругу. Можно назначить вручную.
function machineOperator(m, nowMs = Date.now()) {
  tbEnsure();
  const duty = onDutyNow(nowMs).filter(x => x.emp.shiftId !== TB_ADMIN_SHIFT).map(x => x.emp);
  if (m.operatorEmpId) {
    const e = tb.employees.find(x => x.id === m.operatorEmpId);
    if (e) return { emp: e, auto: false, onShift: duty.some(x => x.id === e.id) };
  }
  if (!duty.length) return { emp: null, auto: true, onShift: false };
  const ops = duty.filter(e => /оператор/i.test(e.role));
  const pool = ops.length ? ops : duty;
  const idx = Math.max(0, machines.findIndex(x => x.id === m.id));
  return { emp: pool[idx % pool.length], auto: true, onShift: true };
}
const operatorLabel = m => { const o = machineOperator(m); return o.emp ? o.emp.name : 'нет оператора на смене'; };

function setMachineOperator(id, empId) {
  if (!requirePerm('canEdit')) { renderMachine(id); return; }
  const m = machines.find(x => x.id === id);
  if (!m) return;
  m.operatorEmpId = empId || '';
  const o = machineOperator(m);
  logEvent(m, 'operator', empId ? `Оператор назначен вручную: ${o.emp ? o.emp.name : '—'}` : 'Оператор: авто по смене');
  saveState(); renderMachine(id);
}

function operatorSelectHTML(m) {
  tbEnsure();
  const o = machineOperator(m);
  const canE = can('canEdit');
  const staff = tb.employees.filter(e => e.shiftId !== TB_ADMIN_SHIFT);
  const duty = new Set(onDutyNow().map(x => x.emp.id));
  const auto = o.auto && o.emp ? `Авто · ${o.emp.name}` : (o.auto ? 'Авто · нет оператора на смене' : 'Авто (по смене)');
  return `<div class="op-row">
    <span class="op-ico" aria-hidden="true">👤</span>
    <select class="op-select ${o.emp ? '' : 'warn'}" ${canE ? '' : 'disabled'} aria-label="Оператор станка ${esc(m.name)}" onclick="event.stopPropagation()" onchange="setMachineOperator(${m.id}, this.value)">
      <option value="" ${m.operatorEmpId ? '' : 'selected'}>${esc(auto)}</option>
      ${staff.map(e => `<option value="${e.id}" ${m.operatorEmpId === e.id ? 'selected' : ''}>${esc(e.name)}${duty.has(e.id) ? ' · на смене' : ''}</option>`).join('')}
    </select>
    ${o.emp && !o.onShift ? '<span class="op-flag" title="Сотрудник сейчас не на смене по табелю">не на смене</span>' : ''}
  </div>`;
}

// ─── Запись событий ──────────────────────────────────────────────────────────
function logEvent(m, type, text, data = {}, ts = Date.now(), id = '') {
  if (id && events.some(e => e.id === id)) return null;   // то же событие уже записано (другим устройством или сервером)
  const op = machineOperator(m, ts);
  const rec = {
    id: id || (ts + '_' + m.id + '_' + type + '_' + Math.random().toString(36).slice(2, 6)),
    ts, t: new Date(ts).toISOString(), machineId: m.id, machineName: m.name, type, text,
    opId: op.emp ? op.emp.id : '', op: op.emp ? op.emp.name : '', shiftKey: shiftInfoAt(ts).key, data,
  };
  events.push(rec);
  dbManager.addRecord('events', rec);
  return rec;
}

async function loadEvents() {
  events = await dbManager.getAllRecords('events');
  events.sort((a, b) => a.ts - b.ts);
  const cutoff = Date.now() - EV_KEEP_DAYS * 86400000;
  const old = events.filter(e => e.ts < cutoff);
  if (old.length) { old.forEach(e => dbManager.deleteRecord('events', e.id)); events = events.filter(e => e.ts >= cutoff); }
}

// ─── Вкладка «История» в карточке станка ────────────────────────────────────
function historyTabHTML(m) {
  const shifts = recentShifts(8);
  const key = m.histShift && shifts.some(s => s.key === m.histShift) ? m.histShift : shifts[0].key;
  const win = shiftWindowByKey(key);
  const list = events.filter(e => e.machineId === m.id && e.ts >= win.start && e.ts < win.end).sort((a, b) => b.ts - a.ts);
  const canE = can('canEdit');
  const rows = list.slice(0, 150).map(e => `
    <li class="ev ev-${e.type}">
      <span class="ev-time">${hhmm(e.ts)}</span><span class="ev-ico" aria-hidden="true">${EV_ICON[e.type] || '•'}</span>
      <span class="ev-text">${esc(e.text)}${e.op ? `<small>${esc(e.op)}</small>` : ''}</span>
    </li>`).join('');
  return `
    <div class="hist-top">
      <select class="input hist-shift" aria-label="Смена" onchange="setHistoryShift(${m.id}, this.value)">
        ${shifts.map((s, i) => `<option value="${s.key}" ${s.key === key ? 'selected' : ''}>${i === 0 ? 'Текущая · ' : ''}${s.label} (${hhmm(s.start)}–${hhmm(s.end)})</option>`).join('')}
      </select>
      <span class="hist-count">${list.length} событ.</span>
    </div>
    ${canE ? `
    <div class="hist-quick">
      ${EV_QUICK.map((q, i) => `<button type="button" class="hist-chip" onclick="addMachineEvent(${m.id}, ${i})">${EV_ICON[q.type]} ${q.text}</button>`).join('')}
    </div>
    <div class="hist-note">
      <input class="input" id="hist-note-${m.id}" placeholder="Заметка: что сделали со станком…" maxlength="160" onkeydown="if(event.key==='Enter')addMachineNote(${m.id})">
      <button type="button" class="btn btn-accent" style="flex:none;width:auto;padding:0 14px" onclick="addMachineNote(${m.id})">＋</button>
    </div>` : ''}
    <ul class="ev-list">${rows || '<li class="ev-empty">За эту смену событий пока нет. Запуск, пауза, замена прутка и брак записываются автоматически.</li>'}</ul>
    ${list.length > 150 ? `<div class="hint">Показаны последние 150 из ${list.length}. Полный список — в «Отчётах».</div>` : ''}`;
}

function setHistoryShift(id, key) {
  const m = machines.find(x => x.id === id); if (!m) return;
  m.histShift = key; renderMachine(id);
}
function addMachineEvent(id, i) {
  if (!requirePerm('canEdit')) return;
  const m = machines.find(x => x.id === id), q = EV_QUICK[i]; if (!m || !q) return;
  logEvent(m, q.type, q.text); m.histShift = ''; renderMachine(id);
}
function addMachineNote(id) {
  if (!requirePerm('canEdit')) return;
  const m = machines.find(x => x.id === id), inp = document.getElementById('hist-note-' + id);
  const t = inp ? inp.value.trim() : '';
  if (!m || !t) return;
  logEvent(m, 'note', t); m.histShift = ''; renderMachine(id);
}

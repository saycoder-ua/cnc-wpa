/**
 * floor.js — Цех (только администратор): текущая смена, общие показатели за смену,
 * подробные карточки станков (статус, оператор, партия, материал, последнее событие),
 * сводная таблица за смену и кнопки Telegram / CSV с подробным отчётом по цеху.
 */
const FLOOR_LABELS = { running: 'В работе', paused: 'Пауза', done: 'Готово', idle: 'Простой' };
let _floorFull = 0;

function floorState(m) {
  if (m.running) return m.isPaused ? 'paused' : 'running';
  return m.status === 'ЗАВЕРШЕНО' ? 'done' : 'idle';
}
function floorPct(m) {
  if (m.running && m.totalSec > 0) return Math.min(100, Math.max(0, ((m.totalSec - m.remainSec) / m.totalSec) * 100));
  return floorState(m) === 'done' ? 100 : 0;
}
function lastEventOf(m) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].machineId === m.id) return events[i];
  return null;
}

function floorTileHTML(m) {
  const st = floorState(m), o = machineOperator(m), last = lastEventOf(m);
  const c = m.stock && m.stock.enabled ? stockCalc(m) : null;
  const pause = m.isPaused && m.pauseLog && m.pauseLog.length ? m.pauseLog[m.pauseLog.length - 1].reason : '';
  return `
    <button class="floor-tile ${st}" data-floor-id="${m.id}" data-floor-state="${st}" onclick="openMachineFromFloor(${m.id})"
            aria-label="${esc(m.name)}: ${FLOOR_LABELS[st]}. Открыть карточку станка">
      <span class="floor-tile-name">${esc(m.name)}</span>
      <span class="floor-tile-state">${FLOOR_LABELS[st]}${pause ? ' · ' + esc(pause.replace(/^[^\wА-Яа-я]+\s*/, '')) : ''}</span>
      <span class="floor-tile-op ${o.emp ? '' : 'warn'}">👤 ${esc(o.emp ? o.emp.name : 'нет оператора')}</span>
      <span class="floor-tile-time" data-f="clock">${m.running ? formatClock(m.remainSec) : '—'}</span>
      <span class="floor-tile-bar"><i data-f="bar" style="width:${floorPct(m).toFixed(1)}%"></i></span>
      <span class="floor-tile-parts" data-f="parts">${doneParts(m)} / ${esc(m.qty)} шт.</span>
      ${c && c.cap > 0 ? `<span class="floor-tile-stock ${c.level}">🔩 ${Math.max(0, c.remParts)} дет.${c.etaSec ? ' · ~' + fmtHM(c.etaSec) : ''}</span>` : ''}
      ${last ? `<span class="floor-tile-last">${hhmm(last.ts)} ${EV_ICON[last.type] || ''} ${esc(shortStr(last.text, 38))}</span>` : ''}
    </button>`;
}

function renderFloor() {
  const root = document.getElementById('floor-root');
  if (!root) return;
  _floorFull = Date.now();
  if (!can('canManageUsers')) { root.innerHTML = '<div class="floor-empty">Раздел «Цех» доступен только администратору.</div>'; return; }

  const sh = currentShiftSummary(), rep = computeReport(reportWindow('shift')), t = rep.t;
  const c = { running: 0, paused: 0, done: 0, idle: 0 };
  machines.forEach(m => { c[floorState(m)]++; });
  const ok = sh.brigades.length > 0;
  root.innerHTML = `
    <div class="floor-shift ${ok ? '' : 'gap'}">
      <b>${ok ? `Смена ${sh.brigades.join(' + ')} · ${sh.kind === 'day' ? 'день' : 'ночь'} · до ${hhmm(sh.until)}` : `Нет смены на линии · до ${hhmm(sh.until)}`}</b>
      <span>На смене: ${sh.crew.length ? esc(sh.crew.map(e => e.name).join(', ')) : 'по табелю никого'}</span>
      ${sh.admin.length ? `<span>Администрация: ${esc(sh.admin.map(e => e.name).join(', '))}</span>` : ''}
    </div>
    <div class="floor-actions tb-noprint">
      <button class="tb-btn primary" onclick="sendFloorReportToTelegram()">📤 Telegram</button>
      <button class="tb-btn" onclick="exportFloorCsv()">⬇ CSV (подробно)</button>
    </div>
    <div class="tb-kpis">
      <div class="tb-kpi"><span>Станков в работе</span><b class="ok">${c.running} / ${machines.length}</b></div>
      <div class="tb-kpi"><span>Выпуск за смену</span><b class="pri">${fmtN(t.parts)} шт.</b></div>
      <div class="tb-kpi"><span>Брак за смену</span><b class="${t.scrap ? 'bad' : ''}">${fmtN(t.scrap)} шт.</b></div>
      <div class="tb-kpi"><span>Простои</span><b class="warn">${fmtHM(t.pauseSec)}</b></div>
      <div class="tb-kpi"><span>Загрузка парка</span><b>${fmtDec(t.util, 0)}%</b></div>
      <div class="tb-kpi"><span>Замен прутка</span><b>${t.bars}</b></div>
    </div>
    <div class="floor-summary">${['running', 'paused', 'done', 'idle'].map(k => `<span class="floor-chip ${k}"><i></i>${FLOOR_LABELS[k]} <b>${c[k]}</b></span>`).join('')}</div>
    <div id="floor-grid" class="floor-grid">${machines.length ? machines.map(floorTileHTML).join('') : '<div class="floor-empty">В цехе пока нет станков.</div>'}</div>
    <h3 class="rep-h">Сводка по станкам за смену</h3>
    <div class="tb-scroll"><table class="tb-table">
      <thead><tr><th>Станок</th><th>Оператор</th><th class="r">Деталей</th><th class="r">Работа</th><th class="r">Пауза</th><th class="r">Брак</th><th class="r">Прутков</th></tr></thead>
      <tbody>${reportMachineRows(rep).map(M => { const m = machines.find(x => String(x.id) === String(M.id));
        return `<tr><td><b>${esc(M.name)}</b></td><td class="muted">${esc(m ? operatorLabel(m) : M.opNames)}</td><td class="r">${fmtN(M.parts)}</td><td class="r">${fmtHM(M.runSec)}</td><td class="r">${fmtHM(M.pauseSec)}</td><td class="r ${M.scrap ? 'bad' : ''}">${fmtN(M.scrap)}</td><td class="r">${M.bars}</td></tr>`; }).join('') || '<tr><td class="tb-empty" colspan="7">Нет станков</td></tr>'}</tbody>
    </table></div>
    <div class="hint">Подробные графики и периоды — во вкладке «Отчёты».</div>`;
}

// Раз в секунду — только бегущие цифры; целиком — раз в 10 секунд или при смене статуса
function tickFloor() {
  if (activeMainView !== 'floor') return;
  const grid = document.getElementById('floor-grid');
  if (!grid) return;
  if (Date.now() - _floorFull > 10000) { renderFloor(); return; }
  for (const m of machines) {
    const tile = grid.querySelector(`[data-floor-id="${m.id}"]`);
    if (!tile || tile.dataset.floorState !== floorState(m)) { renderFloor(); return; }
    tile.querySelector('[data-f="clock"]').textContent = m.running ? formatClock(m.remainSec) : '—';
    tile.querySelector('[data-f="bar"]').style.width   = floorPct(m).toFixed(1) + '%';
    tile.querySelector('[data-f="parts"]').textContent = `${doneParts(m)} / ${m.qty} шт.`;
  }
  if (grid.querySelectorAll('.floor-tile').length !== machines.length) renderFloor();
}
setInterval(tickFloor, 1000);

function openMachineFromFloor(id) {
  switchMainView('machines');
  const card = document.getElementById('card-' + id);
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function sendFloorReportToTelegram() {
  if (!requirePerm('canManageUsers')) return;
  sendReportToTelegram('shift', { live: true, title: 'ОТЧЁТ ПО ЦЕХУ' });
}
function exportFloorCsv() {
  if (!requirePerm('canManageUsers')) return;
  exportReportCsv('shift', { live: true });
}

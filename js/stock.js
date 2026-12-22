/**
 * stock.js — Пруток / заготовка: учёт расхода материала на станке.
 * Расход считается по изготовленным деталям: длина детали + ширина отрезки на каждую (пруток)
 * или 1 заготовка на деталь. Заранее (за N минут до конца материала) показывается предупреждение
 * и уходит сообщение в Telegram с именем оператора смены.
 */
function stockDefault() {
  return { enabled: false, kind: 'bar', material: '', barLen: 3000, partLen: 50, cutW: 3, tail: 100,
           blanks: 0, used: 0, barsUsed: 0, warnMin: 15, warned: false, endAlert: false, autoPause: false };
}
// Возвращает ТОТ ЖЕ объект (недостающие поля добираются из значений по умолчанию), чтобы правки не терялись
function stockOf(m) {
  if (!m.stock) m.stock = stockDefault();
  const d = stockDefault();
  for (const k in d) if (!(k in m.stock)) m.stock[k] = d[k];
  return m.stock;
}

// Детали, уже израсходованные с текущего прутка / из текущей тары (с учётом идущей партии)
const stockUsedParts = m => stockOf(m).used + (m.running ? doneParts(m) : 0);

// Фиксация расхода при завершении, сбросе или закрытой вкладке (вызывается из machines.js / app.js)
function stockCommit(m, parts) { const s = stockOf(m); s.used += Math.max(0, Math.floor(parts || 0)); }

function stockCalc(m) {
  const s = stockOf(m), used = stockUsedParts(m), ps = secPerPart(m);
  const out = { s, used, ps, pitch: 0, cap: 0, usedMm: 0, leftMm: 0 };
  if (s.kind === 'bar') {
    out.pitch  = n(s.partLen) + n(s.cutW);
    out.cap    = out.pitch > 0 ? Math.max(0, Math.floor((n(s.barLen) - n(s.tail)) / out.pitch)) : 0;
    out.usedMm = used * out.pitch;
    out.leftMm = n(s.barLen) - out.usedMm;
  } else {
    out.cap = Math.max(0, Math.floor(n(s.blanks)));
  }
  out.remParts = out.cap - used;
  out.etaSec   = out.remParts > 0 && ps > 0 ? out.remParts * ps : 0;
  out.pct      = out.cap > 0 ? Math.max(0, Math.min(100, out.remParts / out.cap * 100)) : 0;
  out.level    = out.remParts <= 0 ? 'out'
               : ((out.etaSec > 0 && out.etaSec <= n(s.warnMin) * 60) || out.pct <= 15 ? 'low' : 'ok');
  return out;
}

const stockWord = s => s.kind === 'bar' ? 'пруток' : 'заготовки';

function stockLiveHTML(m) {
  const c = stockCalc(m), s = c.s;
  if (!s.enabled) return '<div class="stock-off">Учёт выключен. Включите его и заполните параметры ниже — приложение посчитает остаток и заранее предупредит о замене.</div>';
  if (c.cap <= 0) return '<div class="stock-off">Заполните параметры: ' + (s.kind === 'bar' ? 'длину прутка и детали.' : 'количество заготовок в таре.') + '</div>';

  const msg = c.level === 'out' ? (m.stockPaused ? `⏸ Автопауза: ${s.kind === 'bar' ? 'пруток закончился' : 'заготовки закончились'}. Замените и нажмите «Продолжить»` : `🛑 ${s.kind === 'bar' ? 'Пруток исчерпан' : 'Заготовки закончились'} — замените`)
            : c.level === 'low' ? `⚠️ Скоро замена${c.etaSec ? ': ~' + fmtDur(c.etaSec) : ''}` : '✅ Материала достаточно';
  let visual;
  if (s.kind === 'bar') {
    const L = Math.max(1, n(s.barLen));
    const used = Math.min(100, c.usedMm / L * 100), tail = Math.min(n(s.tail) / L * 100, 100 - used), left = Math.max(0, 100 - used - tail);
    visual = `<div class="stock-bar" role="img" aria-label="Использовано ${used.toFixed(0)}%, годный остаток ${left.toFixed(0)}%, хвостовик ${tail.toFixed(0)}%">
      <i class="u" style="width:${used}%"></i><i class="l ${c.level}" style="width:${left}%"></i><i class="t" style="width:${tail}%"></i></div>
      <div class="stock-legend"><span><i class="u"></i>израсходовано</span><span><i class="l ${c.level}"></i>годный остаток</span><span><i class="t"></i>хвостовик</span></div>`;
  } else if (c.cap <= 48) {
    visual = `<div class="stock-cells" role="img" aria-label="Осталось ${Math.max(0, c.remParts)} из ${c.cap}">${
      Array.from({ length: c.cap }, (_, i) => `<i class="${i < c.remParts ? 'f ' + c.level : ''}"></i>`).join('')}</div>`;
  } else {
    visual = `<div class="stock-bar" role="img" aria-label="Осталось ${c.pct.toFixed(0)}%"><i class="l ${c.level}" style="width:${c.pct}%"></i></div>`;
  }
  const cells = s.kind === 'bar'
    ? [['Осталось деталей', Math.max(0, c.remParts)], ['Остаток прутка', Math.max(0, Math.round(c.leftMm)) + ' мм'], ['Хватит на', c.etaSec ? fmtDur(c.etaSec) : '—'], ['Замен за всё время', s.barsUsed]]
    : [['Заготовок осталось', Math.max(0, c.remParts)], ['Было в таре', c.cap], ['Хватит на', c.etaSec ? fmtDur(c.etaSec) : '—'], ['Израсходовано', c.used]];
  return `<div class="stock-status ${c.level}">${msg}</div>${visual}
    <div class="stock-grid">${cells.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
}

function stockTabHTML(m) {
  const s = stockOf(m), id = m.id, canE = can('canEdit');
  const f = (label, field, unit, extra = '') => `
    <div class="field-group"><label class="field-label" for="st-${field}-${id}">${label}</label>
      <input class="input" id="st-${field}-${id}" type="number" min="0" ${extra} value="${esc(String(s[field]))}" ${canE ? '' : 'disabled'} oninput="stockSet(${id}, '${field}', this.value, true)"></div>`;
  return `
    <div id="stock-live-${id}" class="stock-live">${stockLiveHTML(m)}</div>
    <div class="toggle-row">
      <label class="toggle"><input type="checkbox" ${s.enabled ? 'checked' : ''} ${canE ? '' : 'disabled'} onchange="stockToggle(${id}, this.checked)"><span class="toggle-slider"></span></label>
      <span class="toggle-label">Вести учёт и предупреждать о замене</span>
    </div>
    <div class="toggle-row" style="margin-top:-2px">
      <label class="toggle"><input type="checkbox" ${s.autoPause ? 'checked' : ''} ${canE && s.enabled ? '' : 'disabled'} onchange="stockAutoPauseSet(${id}, this.checked)"><span class="toggle-slider"></span></label>
      <span class="toggle-label">Автопауза таймера, когда материал закончится</span>
    </div>
    <div class="hint" style="margin:-4px 0 10px">Выключено — таймер идёт как обычно, учёт только предупреждает. Включено — станок сам встаёт на паузу, оператор получает сообщение; продолжить можно после отметки замены.</div>
    <div class="stock-kind" role="group" aria-label="Тип материала">
      <button type="button" class="${s.kind === 'bar' ? 'active' : ''}" ${canE ? '' : 'disabled'} onclick="stockKind(${id}, 'bar')">🔩 Пруток</button>
      <button type="button" class="${s.kind === 'blank' ? 'active' : ''}" ${canE ? '' : 'disabled'} onclick="stockKind(${id}, 'blank')">📦 Заготовка</button>
    </div>
    <div class="field-group"><label class="field-label" for="st-material-${id}">Материал (марка, диаметр)</label>
      <input class="input" id="st-material-${id}" value="${esc(s.material)}" placeholder="Сталь 45, Ø20" ${canE ? '' : 'disabled'} oninput="stockSet(${id}, 'material', this.value, false)"></div>
    ${s.kind === 'bar' ? `
      <div class="input-row">${f('Длина прутка, мм', 'barLen')}${f('Длина детали, мм', 'partLen', '', 'step="0.1"')}</div>
      <div class="input-row">${f('Ширина отрезки, мм', 'cutW', '', 'step="0.1"')}${f('Хвостовик (не в дело), мм', 'tail')}</div>`
    : `<div class="input-row">${f('Заготовок в таре, шт', 'blanks')}<div></div></div>`}
    ${f('Предупредить заранее за, мин', 'warnMin')}
    ${canE ? `
    <div class="stock-actions">
      ${s.kind === 'bar'
        ? `<button type="button" class="btn btn-success" onclick="stockReplaceBar(${id})">🔩 Заменил пруток</button>`
        : `<div class="stock-add"><input class="input" id="stock-add-${id}" type="number" min="1" placeholder="+ шт." aria-label="Добавить заготовок"><button type="button" class="btn btn-success" onclick="stockAddBlanks(${id})">＋ Пополнил</button></div>`}
      <div class="stock-add"><input class="input" id="stock-rem-${id}" type="number" min="0" placeholder="${s.kind === 'bar' ? 'Остаток, мм' : 'Остаток, шт.'}" aria-label="Фактический остаток"><button type="button" class="btn btn-muted" onclick="stockSetRemain(${id})">Сверить остаток</button></div>
    </div>` : ''}
    <div class="hint">Расход считается по изготовленным деталям. «Сверить остаток» — если фактический остаток на станке отличается от расчётного.</div>`;
}

// ─── Запуск и продолжение с учётом материала ─────────────────────────────────
function stockExhausted(m) { const s = m.stock; if (!s || !s.enabled) return false; const c = stockCalc(m); return c.cap > 0 && c.remParts <= 0; }

// При запуске серии: если материал по учёту закончен и включена автопауза — не запускаем; если не хватит на всю серию — предупреждаем
function stockStartCheck(m, qty) {
  const s = m.stock;
  if (!s || !s.enabled) return '';
  const c = stockCalc(m);
  if (c.cap <= 0) return '';
  if (c.remParts <= 0 && s.autoPause) {
    showNotif(`🔩 ${m.name}: ${stockWord(s)} закончились по учёту — отметьте замену во вкладке «Пруток»`, 'error');
    m.activeTab = 'stock'; renderMachine(m.id);
    return 'block';
  }
  if (c.remParts < qty) {
    const t = `ℹ️ ${m.name}: материала хватит на ${Math.max(0, c.remParts)} из ${qty} дет.${s.autoPause ? ' — станок встанет на паузу для замены' : ''}`;
    setTimeout(() => showNotif(t, 'accent'), 1800);
  }
  return '';
}

function stockResumeBlocked(m) {
  const s = m.stock;
  if (s && s.enabled && s.autoPause && stockExhausted(m)) {
    showNotif(`🔩 ${m.name}: сначала отметьте замену (кнопка «${s.kind === 'bar' ? 'Заменил пруток' : 'Пополнил'}») или «Сверить остаток»`, 'error');
    m.activeTab = 'stock'; renderMachine(m.id);
    return true;
  }
  return false;
}

function stockAutoPauseSet(id, on) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) { renderMachine(id); return; }
  stockOf(m).autoPause = !!on; saveState(); renderMachine(id);
}

// После замены / пополнения / сверки: станок, вставший по автопаузе, можно продолжать
function stockAfterRefill(m) { if (m.stockPaused && !stockExhausted(m)) m.stockPaused = false; }

function stockSet(id, field, value, numeric) {
  const m = machines.find(x => x.id === id); if (!m || !can('canEdit')) return;
  const s = stockOf(m);
  s[field] = numeric ? Math.max(0, n(value)) : String(value);
  if (field !== 'material') { s.warned = false; s.endAlert = false; }
  saveState();
  const live = document.getElementById('stock-live-' + id); if (live) live.innerHTML = stockLiveHTML(m);
}
function stockToggle(id, on) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) { renderMachine(id); return; }
  stockOf(m).enabled = !!on; saveState(); renderMachine(id);
}
function stockKind(id, kind) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) return;
  const s = stockOf(m); if (s.kind === kind) return;
  s.kind = kind; s.used = 0; s.warned = false; s.endAlert = false; saveState(); renderMachine(id);
}
function stockReplaceBar(id) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) return;
  const s = stockOf(m), c = stockCalc(m);
  s.barsUsed++;
  logEvent(m, 'bar', `Замена прутка №${s.barsUsed}${s.material ? ' (' + s.material + ')' : ''}, с прутка изготовлено ${c.used} дет.`, { parts: c.used, mm: Math.round(c.usedMm), bars: s.barsUsed });
  s.used = m.running ? -doneParts(m) : 0;   // идущая партия не должна «списываться» со свежего прутка
  s.warned = false; s.endAlert = false;
  stockAfterRefill(m);
  saveState(); m.histShift = ''; renderMachine(id);
  showNotif(m.isPaused && m.stockPaused === false && m.running ? '🔩 Замена записана — нажмите «Продолжить»' : '🔩 Замена прутка записана', 'success');
}
function stockAddBlanks(id) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) return;
  const add = Math.floor(n(document.getElementById('stock-add-' + id)?.value));
  if (!(add > 0)) { showNotif('Укажите, сколько заготовок добавлено', 'error'); return; }
  const s = stockOf(m); s.blanks = n(s.blanks) + add; s.warned = false; s.endAlert = false;
  const left = stockCalc(m).remParts;
  logEvent(m, 'stock', `Пополнены заготовки: +${add} шт. (в таре ${left})`, { add, left });
  stockAfterRefill(m);
  saveState(); m.histShift = ''; renderMachine(id);
}
function stockSetRemain(id) {
  const m = machines.find(x => x.id === id); if (!m || !requirePerm('canEdit')) return;
  const raw = document.getElementById('stock-rem-' + id)?.value;
  if (raw === '' || raw == null) { showNotif('Введите фактический остаток', 'error'); return; }
  const s = stockOf(m), v = Math.max(0, n(raw)), run = m.running ? doneParts(m) : 0;
  if (s.kind === 'bar') {
    const pitch = n(s.partLen) + n(s.cutW);
    if (pitch <= 0) return;
    s.used = Math.max(0, Math.round((n(s.barLen) - v) / pitch)) - run;
  } else { s.blanks = v + run; s.used = 0; }
  s.warned = false; s.endAlert = false;
  logEvent(m, 'stock', `Остаток сверен: ${v} ${s.kind === 'bar' ? 'мм' : 'шт.'}`, { v });
  stockAfterRefill(m);
  saveState(); m.histShift = ''; renderMachine(id);
}

// Раз в секунду: обновить шкалу и проверить, не пора ли предупредить оператора
function stockTick(m) {
  const s = m.stock;
  if (!s || !s.enabled) return;
  const live = document.getElementById('stock-live-' + m.id);
  const c = stockCalc(m);
  if (live) live.innerHTML = stockLiveHTML(m);
  if (!m.running || m.isPaused) return;

  const who = operatorLabel(m);
  // Личное сообщение оператору смены (если у него указан Telegram ID), иначе — в общий чат
  const sendToOperator = (mm, text) => { const e = machineOperator(mm).emp; sendTimedTelegram(text, e && e.tgId ? String(e.tgId).trim() : ''); };
  if (c.remParts > 0 && c.etaSec > 0 && c.etaSec <= n(s.warnMin) * 60 && !s.warned) {
    s.warned = true; saveState();
    const left = Math.ceil(c.etaSec / 60);
    playBeep();
    showNotif(`⚠️ ${m.name}: ${stockWord(s)} закончится через ~${left} мин`, 'accent');
    logEvent(m, 'stockwarn', `Предупреждение: ${stockWord(s)} закончится через ~${left} мин (осталось ${c.remParts} дет.)`, { rem: c.remParts, eta: c.etaSec }, Date.now(), `sw_${m.id}_${s.barsUsed}_${s.kind}_warn`);
    if (tgAllowed('alertStock')) sendToOperator(m, `🔩 <b>${esc(m.name)}</b>: ${stockWord(s)} закончится через ~${left} мин\n📦 Осталось деталей: <b>${c.remParts}</b>\n👤 Оператор: <b>${esc(who)}</b>\n<i>Подготовьте ${s.kind === 'bar' ? 'новый пруток' : 'заготовки'} заранее.</i>`);
  }
  if (c.cap > 0 && c.remParts <= 0 && !s.endAlert) {
    s.endAlert = true; saveState();
    playBeep();
    showNotif(`🛑 ${m.name}: ${stockWord(s)} закончились`, 'error');
    logEvent(m, 'stockwarn', `${s.kind === 'bar' ? 'Пруток исчерпан' : 'Заготовки закончились'} — нужна замена`, { rem: c.remParts }, Date.now(), `sw_${m.id}_${s.barsUsed}_${s.kind}_end`);
    if (tgAllowed('alertStock')) sendToOperator(m, `🛑 <b>${esc(m.name)}</b>: ${s.kind === 'bar' ? 'пруток исчерпан' : 'заготовки закончились'}!\n👤 Оператор: <b>${esc(who)}</b>${s.autoPause ? '\n⏸ Станок поставлен на паузу автоматически. Замените ' + (s.kind === 'bar' ? 'пруток' : 'заготовки') + ' и нажмите «Продолжить».' : ''}`);
  }
  // Автопауза: материал закончился — станок встаёт сам (срабатывает и на сервере, и на открытом устройстве; событие с общим id не дублируется)
  if (c.cap > 0 && c.remParts <= 0 && s.autoPause && m.running && !m.isPaused) {
    pauseMachineByReason(m.id, s.kind === 'bar' ? '🔩 Закончился пруток (автопауза)' : '📦 Закончились заготовки (автопауза)',
      { auto: 'stock', quiet: true, eventId: `autopause_${m.id}_${Math.round(Date.parse(m.startedAt || 0) / 1000)}_${(m.pauseLog || []).length}` });
  }
}

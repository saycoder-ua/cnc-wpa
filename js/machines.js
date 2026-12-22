function doneParts(m) {
  if (!m.running && m.totalSec === 0 && m.status !== 'ЗАВЕРШЕНО') return 0;
  if (m.status === 'ЗАВЕРШЕНО') return Math.max(0, Math.floor(n(m.qty)));
  const elapsed = m.totalSec - m.remainSec;
  const ps = secPerPart(m);
  if (ps <= 0) return 0;
  return Math.min(Math.floor(n(m.qty)), Math.floor(elapsed / ps));
}

function safeEvalMath(expr) {
  // Разбор с приоритетом операций: * / % выше + -, поддерживаются скобки и унарный минус.
  // a % b означает «b процентов от a» (как и раньше).
  const src = String(expr).replace(/[^0-9+\-*/.%()]/g, '');
  if (!src) return 0;
  const tokens = src.match(/\d+\.?\d*|\.\d+|[+\-*/%()]/g) || [];
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos++]; const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = tokens[pos++]; const r = parseFactor();
      if (op === '*') v *= r;
      else if (op === '/') v = r !== 0 ? v / r : 0;
      else v = v * r / 100;
    }
    return v;
  }
  function parseFactor() {
    const t = tokens[pos++];
    if (t === undefined) return 0;
    if (t === '-') return -parseFactor();
    if (t === '+') return parseFactor();
    if (t === '(') { const v = parseExpr(); if (peek() === ')') pos++; return v; }
    const x = parseFloat(t);
    return isFinite(x) ? x : 0;
  }
  try { const v = parseExpr(); return isFinite(v) ? v : 0; } catch (e) { return 0; }
}

/* Audio chime notification using Web Audio API */
function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch(e){}
}

/* Детали из активной (идущей/на паузе) партии. Завершённые партии уже лежат в history,
   поэтому в статистике и проценте брака их второй раз считать нельзя. */
function activeDoneParts(m) { return m.running ? doneParts(m) : 0; }

function machineFactory(id) {
  return {
    id, name: 'Станок №' + id, status: 'ОЖИДАНИЕ', statusClass: '', collapsed: false, activeTab: 'timer',
    qty: '100', min: '3', sec: '30', isDec: false, shiftH: '12', shiftM: '0', partM: '', partS: '',
    totalSec: 0, remainSec: 0, endTime: null, running: false, isPaused: false, startedAt: null,
    warnedAt: false, pauseLog: [], operatorEmpId: '', stock: stockDefault(), histShift: '',
    settingsCollapsed: false /* BUGFIX/UX: сворачивание блока настроек таймера при запуске (см. скриншот) */
  };
}

/* НОВОЕ: сворачивание/разворачивание блока ввода настроек таймера (по иконке ⚙️) */
function toggleTimerSettings(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  m.settingsCollapsed = !m.settingsCollapsed;
  renderMachine(id);
  saveState();
}

/* РЕФАКТОРИНГ (было дублирование в confirmPause): единая точка постановки станка на паузу.
   Используется и модалкой на экране, и Telegram-командой /pause. */
// opts: auto — пауза поставлена автоматически ('stock' — закончился материал); quiet — не слать общее сообщение о паузе; eventId — постоянный id события
function pauseMachineByReason(id, reason, opts = {}) {
  const m = machines.find(x => x.id === id);
  if (!m || !m.running || m.isPaused) return null;
  m.remainSec = Math.max(0, Math.ceil((m.endTime - Date.now()) / 1000));
  m.isPaused = true;
  m.status = 'ПАУЗА';
  m.statusClass = 'paused';
  if (!m.pauseLog) m.pauseLog = [];
  m.pauseLog.push({ pausedAt: nowISO(), reason, resumeAt: null, pausedSec: null });
  m.stockPaused = opts.auto === 'stock';
  logEvent(m, 'pause', `${opts.auto ? 'Автопауза' : 'Пауза'}: ${reason}`, Object.assign({ done: doneParts(m), reason }, opts.auto ? { auto: opts.auto } : {}), Date.now(), opts.eventId || '');
  renderMachine(id);
  if (typeof renderStats === 'function') renderStats();
  saveState();
  if (!opts.quiet && tgAllowed('alertPause')) sendTelegramMsg(`⏸ <b>${esc(m.name)}</b> на паузе\n📋 Причина: ${esc(reason)}\n📦 ${doneParts(m)} / ${esc(m.qty)} шт.`);
  return m;
}

/* БАГФИКС: раньше oninput дергал renderMachine() -> el.outerHTML = ...,
   что убивало фокус в поле ввода после каждого символа (нельзя было
   набрать многозначное число). Теперь простые числовые поля обновляют
   только производные значения (баннер, "Сделано/Всего", блок Смены),
   не трогая сам <input>. Полная перерисовка карточки происходит только
   при структурных изменениях (старт/пауза/сброс/смена вкладки/пресет). */
// Минимальные допустимые значения для числовых полей
const FIELD_MINS = {
  qty:    1,    // деталей не меньше 1
  min:    0,    // минуты ≥ 0
  sec:    0,    // секунды ≥ 0
  shiftH: 0,
  shiftM: 0,
  partM:  0,
  partS:  0,
};
const FIELD_MAXS = {
  sec:    59,   // секунды ≤ 59
  shiftM: 59,
  partS:  59,
};

function sanitizeFieldValue(field, raw) {
  const parsed = parseFloat(String(raw).replace(',', '.'));
  if (!isFinite(parsed)) return '0';
  let val = parsed;
  if (FIELD_MINS[field] !== undefined) val = Math.max(FIELD_MINS[field], val);
  if (FIELD_MAXS[field] !== undefined) val = Math.min(FIELD_MAXS[field], val);
  // Для десятичного режима min допускаем дробные, для остальных — целые
  if (field !== 'min') val = Math.floor(val);
  return String(val);
}

function updateMachineField(id, field, value) {
  const m = machines.find(x => x.id === id);
  if (!m) return;

  const clean = sanitizeFieldValue(field, value);
  m[field] = clean;

  // Если значение было скорректировано — обновить сам инпут визуально
  const numVal = parseFloat(value);
  if (isFinite(numVal) && String(numVal) !== clean) {
    // Ищем input по data-атрибуту или по контексту карточки
    const card = document.querySelector(`[data-machine-id="${id}"]`);
    if (card) {
      card.querySelectorAll(`input[data-field="${field}"]`).forEach(el => {
        el.value = clean;
      });
    }
  }

  refreshDerived(id);
  saveState();
}

function refreshDerived(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;

  const ps = secPerPart(m);
  const totalSec = Math.round(n(m.qty) * ps);

  const bannerTotalEl = document.getElementById(`banner-total-${id}`);
  if (bannerTotalEl) bannerTotalEl.innerHTML = `Итого серия: <b>${(totalSec / 3600).toFixed(2)} ч.</b> (${fmtDur(totalSec)})`;

  const bannerEndEl = document.getElementById(`banner-end-${id}`);
  if (bannerEndEl) bannerEndEl.innerHTML = totalSec > 0 ? `<span class="banner-end-time">Конец серии: ${plusShort(totalSec)}</span>` : '';

  const doneEl = document.getElementById(`done-parts-${id}`);
  if (doneEl) doneEl.textContent = `${doneParts(m)} / ${m.qty} шт.`;

  const shiftBox = document.getElementById(`shift-calc-${id}`);
  if (shiftBox) {
    const sr = shiftRes(m);
    shiftBox.style.display = sr ? '' : 'none';
    shiftBox.innerHTML = sr ? shiftCalcBoxHTML(sr) : '';
  }
}

function shiftCalcBoxHTML(shift) {
  return `
    <div class="calc-row">Успеете сделать: <span>${shift.qty} шт.</span></div>
    <div class="calc-row">Загрузка смены: <span>${shift.used} (${shift.eff}%)</span></div>
    <div class="calc-row">Остаток времени: <span>${shift.left}</span></div>
    <div class="calc-row">Завершение: <span>${shift.end}</span></div>
  `;
}

function applyPreset(id, min, sec) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  m.isDec = false;
  m.min = String(Math.max(0, Math.floor(n(min))));
  m.sec = String(Math.max(0, Math.min(59, Math.floor(n(sec)))));
  renderMachine(id);
  saveState();
}

function deletePreset(index, event) {
  if (event) event.stopPropagation();
  customPresets.splice(index, 1);
  try { localStorage.setItem('cnc_presets', JSON.stringify(customPresets)); } catch (e) {}
  render();
}

function addPresetFromMachine(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  const min = Math.max(0, Math.floor(n(m.min)));
  const sec = Math.max(0, Math.min(59, Math.floor(n(m.sec))));
  if (min === 0 && sec === 0) { showNotif('Время не может быть 0:00', 'error'); return; }
  const label = `${min}:${pad(sec)}`;
  customPresets.push({ label, min, sec });
  try { localStorage.setItem('cnc_presets', JSON.stringify(customPresets)); } catch (e) {}
  renderMachine(id);
}

function getShiftRemainingTime() {
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  let shiftName = 'Дневная смена';
  let endMin = 20 * 60; // 20:00

  if (curMin >= 8 * 60 && curMin < 20 * 60) {
    shiftName = 'Дневная смена';
    endMin = 20 * 60;
  } else {
    shiftName = 'Ночная смена';
    endMin = (curMin >= 20 * 60) ? (32 * 60) : (8 * 60);
  }

  let totalSec = (endMin - curMin) * 60 - now.getSeconds();
  if (totalSec < 0) totalSec = 0;

  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const targetDate = new Date(now.getTime() + totalSec * 1000);
  const endTimeStr = pad(targetDate.getHours()) + ':' + pad(targetDate.getMinutes());

  return { shiftName, hours, minutes, totalSec, endTimeStr };
}

function autoSetShiftTime(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  const rem = getShiftRemainingTime();
  m.shiftH = String(rem.hours);
  m.shiftM = String(rem.minutes);
  renderMachine(id);
  saveState();
}



function addMachine() {
  if (!requirePerm('canEdit')) return;
  // id = max существующих + 1: на свежей установке счётчик отставал, и новый станок получал id 1 (дубль)
  const nextId = Math.max(counter, ...machines.map(x => Number(x.id) + 1));
  counter = nextId + 1;
  const m = machineFactory(nextId);
  machines.push(m);
  render();
  saveState();
  showNotif(`Добавлен ${m.name}`, 'success');
}

function deleteMachine(id) {
  if (!requirePerm('canDelete')) return;
  if (machines.length <= 1) {
    showNotif('Нельзя удалить единственный станок', 'error');
    return;
  }
  machines = machines.filter(m => m.id !== id);
  localStorage.removeItem('cnc_m_' + id);
  render();
  saveState();
  showNotif('Станок удалён', '');
}

function toggleCollapse(id) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  m.collapsed = !m.collapsed;
  renderMachine(id);
  saveState();
}

function switchTab(id, tab) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  m.activeTab = tab;
  renderMachine(id);
  saveState();
}

function updateMachineName(id, val) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  m.name = val || ('Станок №' + id);
  saveState();
}

function toggleDec(id) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  m.isDec = !m.isDec;
  renderMachine(id);
  saveState();
}

function handleMainBtn(id) {
  if (!requirePerm('canEdit')) return;
  const m = machines.find(m => m.id === id);
  if (!m) return;

  if (!m.running) {
    startTimer(id);
  } else if (m.running && !m.isPaused) {
    openPauseModal(id);
  } else if (m.running && m.isPaused) {
    resumeTimer(id);
  }
}

function startTimer(id) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  const q = Math.floor(n(m.qty));
  const ps = secPerPart(m);

  if (q <= 0 || ps <= 0) {
    showNotif('Задайте количество деталей и время на деталь', 'error');
    return;
  }
  if (stockStartCheck(m, q) === 'block') return;     // материал по учёту закончен — сначала отметьте замену
  m.stockPaused = false;

  m.totalSec = Math.round(q * ps);
  m.remainSec = m.totalSec;
  m.startedAt = nowISO();
  m.endTime = Date.now() + m.totalSec * 1000;
  m.running = true;
  m.isPaused = false;
  m.status = 'В РАБОТЕ';
  m.statusClass = 'running';
  m.warnedAt = false;
  m.settingsCollapsed = true; /* по скриншоту: при первом запуске сворачиваем блок настроек */
  logEvent(m, 'start', `Запуск серии: ${q} шт., цикл ${fmtDur(ps)}`, { done: 0, qty: q, cycle: ps });

  renderMachine(id);
  if (typeof renderStats === 'function') renderStats();
  saveState();
  showNotif(`▶ ${m.name}: Таймер запущен на ${fmtDur(m.totalSec)}`, 'success');
  if (tgAllowed('alertStart')) sendTelegramMsg(`▶ <b>${esc(m.name)}</b> запущен!\n⏱ Время обработки: ${fmtDur(m.totalSec)}\n📦 Задание: ${q} шт.\n🏁 Окончание: ${plusShort(m.totalSec)}`);
}

function openPauseModal(id) {
  pauseTarget = id;
  selectedReason = '';
  document.querySelectorAll('.reason-btn').forEach(b => b.classList.remove('selected'));
  document.getElementById('pause-custom').value = '';
  document.getElementById('pause-modal').classList.add('open');
}

function selectReason(btn, reason) {
  document.querySelectorAll('.reason-btn').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  selectedReason = reason;
}

function confirmPause() {
  if (!pauseTarget) return;
  const id = pauseTarget;
  const mBefore = machines.find(m => m.id === id);
  if (!mBefore) return;

  const customReason = document.getElementById('pause-custom').value.trim();
  const reason = customReason || selectedReason || '⏸ Простой';

  const m = pauseMachineByReason(id, reason); /* единая функция паузы (см. также Telegram /pause) */

  document.getElementById('pause-modal').classList.remove('open');
  pauseTarget = null;

  if (m) showNotif(`⏸ ${m.name} на паузе: ${reason}`, 'accent');
}

function cancelPause() {
  document.getElementById('pause-modal').classList.remove('open');
  pauseTarget = null;
}

function resumeTimer(id) {
  const m = machines.find(m => m.id === id);
  if (!m) return;
  if (stockResumeBlocked(m)) return;
  m.stockPaused = false;

  m.endTime = Date.now() + m.remainSec * 1000;
  m.isPaused = false;
  m.status = 'В РАБОТЕ';
  m.statusClass = 'running';
  logEvent(m, 'resume', 'Продолжение работы', { done: doneParts(m) });

  if (m.pauseLog && m.pauseLog.length > 0) {
    const lastPause = m.pauseLog[m.pauseLog.length - 1];
    if (!lastPause.resumeAt) {
      lastPause.resumeAt = nowISO();
      lastPause.pausedSec = Math.round((Date.parse(lastPause.resumeAt) - Date.parse(lastPause.pausedAt)) / 1000);
    }
  }

  renderMachine(id);
  if (typeof renderStats === 'function') renderStats();
  saveState();
  showNotif(`▶ ${m.name} продолжен`, 'success');
}

function resetTimer(id) {
  if (!requirePerm('canEdit')) return;
  const m = machines.find(m => m.id === id);
  if (!m) return;

  // Не терять уже сделанные детали: предложить записать частичный результат в журнал
  if (m.running) {
    const partial = doneParts(m);
    if (partial > 0 && confirm(`Станок «${m.name}»: уже изготовлено ${partial} шт. Записать их в журнал перед сбросом?`)) {
      const doneSec = Math.max(0, m.totalSec - m.remainSec);
      const rec = {
        id: Date.now() + '_' + m.id + '_partial',
        machineId: m.id, machineName: m.name, qty: partial,
        startedAt: m.startedAt, finishedAt: nowISO(), durationSec: doneSec, partial: true
      };
      history.unshift(rec);
      dbManager.addRecord('history', rec);
    }
  }

  if (m.running) {
    const part = doneParts(m);
    stockCommit(m, part);
    logEvent(m, 'reset', `Сброс таймера: сделано ${part} из ${m.qty} шт.`, { done: part });
  }
  m.running = false;
  m.isPaused = false;
  m.totalSec = 0;
  m.remainSec = 0;
  m.endTime = null;
  m.startedAt = null;
  m.status = 'ОЖИДАНИЕ';
  m.statusClass = '';
  m.settingsCollapsed = false; /* при сбросе возвращаем настройки на виду */

  renderMachine(id);
  if (typeof renderStats === 'function') renderStats();
  saveState();
  showNotif(`⏹ ${m.name} сброшен`, '');
}



function tickTimers() {
  const now = Date.now();
  let updated = false;

  machines.forEach(m => {
    if (m.running && !m.isPaused) {
      m.remainSec = Math.max(0, Math.ceil((m.endTime - now) / 1000));
      
      const warnMin = parseInt(document.getElementById('tg-warn')?.value || '5', 10);
      if (!m.warnedAt && m.remainSec <= warnMin * 60 && m.remainSec > 0) {
        m.warnedAt = true;
        playBeep();
        if (tgAllowed('alertWarn')) sendTimedTelegram(`⚠️ <b>${esc(m.name)}</b>: осталось меньше ${warnMin} минут! (${formatClock(m.remainSec)})`);
      }

      if (m.remainSec <= 0) {
        m.running = false;
        m.status = 'ЗАВЕРШЕНО';
        m.statusClass = 'done';
        playBeep();
        
        const endTs = m.endTime || now;
        const rec = {
          id: endTs + '_' + m.id,
          machineId: m.id,
          machineName: m.name,
          qty: m.qty,
          startedAt: m.startedAt,
          finishedAt: new Date(endTs).toISOString(),
          durationSec: m.totalSec
        };
        
        if (!history.some(h => h.id === rec.id)) { history.unshift(rec); dbManager.addRecord('history', rec); }
        stockCommit(m, n(m.qty));
        logEvent(m, 'finish', `Завершено: ${m.qty} шт.`, { done: n(m.qty), qty: n(m.qty) }, endTs, 'finish_' + m.id + '_' + endTs);

        if (tgAllowed('alertFinish')) sendTimedTelegram(`✅ <b>${esc(m.name)}</b> завершил обработку серии ${m.qty} шт.!`);
        showNotif(`✅ ${m.name} завершил обработку!`, 'success');

        /* БАГФИКС: раньше при завершении обновлялись только текст часов/прогресс-бар,
           а рамка карточки, бейдж статуса и кнопка ЗАПУСК/ПАУЗА оставались "как при работе"
           до следующего клика где-либо. Теперь перерисовываем карточку целиком. */
        renderMachine(m.id);
        updated = true;
        return;
      }

      const clockEl = document.getElementById(`clock-${m.id}`);
      const progEl = document.getElementById(`prog-${m.id}`);
      const doneEl = document.getElementById(`done-parts-${m.id}`);

      if (clockEl) clockEl.textContent = formatClock(m.remainSec);
      if (doneEl) doneEl.textContent = `${doneParts(m)} / ${m.qty} шт.`;
      if (progEl && m.totalSec > 0) {
        const pct = Math.min(100, Math.max(0, ((m.totalSec - m.remainSec) / m.totalSec) * 100));
        progEl.style.width = pct + '%';
        progEl.style.backgroundColor = progressColor(pct);
      }
      updated = true;
    }
  });

  machines.forEach(stockTick);   // после пересчёта таймеров: остаток материала считается по свежим данным
  if (updated && typeof renderStats === 'function') renderStats();
}



function buildMachineCardHTML(m) {
  const statusCls = m.statusClass || (m.running ? (m.isPaused ? 'paused' : 'running') : '');
  const ps = secPerPart(m);
  const totalSec = n(m.qty) * ps;
  const shift = shiftRes(m);
  if (!['timer', 'stock', 'history'].includes(m.activeTab)) m.activeTab = 'timer';
  const canE = typeof can === 'function' ? can('canEdit')   : true;
  const canD = typeof can === 'function' ? can('canDelete') : true;
  
  const mainBtnLabel = !m.running ? '▶ ЗАПУСК' : (m.isPaused ? '▶ ПРОДОЛЖИТЬ' : '⏸ ПАУЗА');
  const mainBtnClass = !m.running ? 'btn-success' : (m.isPaused ? 'btn-success' : 'btn-accent');
  /* БАГФИКС: раньше прогресс-бар при каждой полной перерисовке карточки
     (напр. при переключении вкладки) на долю секунды "прыгал" в 0%,
     пока не сработает следующий tick. Теперь считаем начальное значение сразу. */
  const initPct = m.totalSec > 0 ? Math.min(100, Math.max(0, ((m.totalSec - m.remainSec) / m.totalSec) * 100)) : 0;

  const presetsHTML = customPresets.map((p, idx) => `
    <div class="preset-btn-wrap">
      <button class="preset-btn" onclick="applyPreset(${m.id}, ${p.min}, ${p.sec})">${p.label}</button>
      <button class="preset-del-btn" onclick="deletePreset(${idx}, event)">✕</button>
    </div>
  `).join('');

  return `
  <div class="card ${statusCls}" id="card-${m.id}" data-machine-id="${m.id}">
    <div class="card-header" onclick="toggleCollapse(${m.id})">
      <div style="display:flex;align-items:center;gap:8px">
        <input class="machine-name-input" value="${esc(m.name)}" onclick="event.stopPropagation()" oninput="updateMachineName(${m.id}, this.value)">
        ${m.startedAt && m.running ? `<span class="start-time-tag">Старт: ${timeFromISO(m.startedAt)}</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="status-badge ${statusCls}">${m.status || 'ОЖИДАНИЕ'}</span>
        <span class="collapse-arrow ${m.collapsed ? '' : 'open'}">▼</span>
      </div>
    </div>

    <div class="card-body" style="display:${m.collapsed ? 'none' : 'block'}">
      ${operatorSelectHTML(m)}
      <div class="tabs">
        <button class="tab-btn ${m.activeTab==='timer'?'active':''}" onclick="switchTab(${m.id},'timer')">⏱ Таймер</button>
        <button class="tab-btn ${m.activeTab==='stock'?'active':''}" onclick="switchTab(${m.id},'stock')">🔩 Пруток</button>
        <button class="tab-btn ${m.activeTab==='history'?'active':''}" onclick="switchTab(${m.id},'history')">📜 История</button>
      </div>

      ${m.activeTab === 'timer' ? `
        <div id="settings-${m.id}" style="display:${m.settingsCollapsed ? 'none' : 'block'}">
          <div class="field-group">
            <label class="field-label">Количество деталей <span class="tooltip-wrap"><span class="tooltip-icon">?</span><span class="tooltip-box">Общее кол-во деталей в партии</span></span></label>
            <div style="position:relative">
              <input class="input" type="number" min="1" value="${m.qty}" data-field="qty" oninput="updateMachineField(${m.id},'qty',this.value)" onblur="clampInput(this,1,null)">
              <button class="secondary-btn" style="position:absolute;right:4px;top:4px;width:auto;padding:6px 10px;margin:0" onclick="openCalc(${m.id},'qty')">🧮</button>
            </div>
          </div>

          <div class="presets">
            ${presetsHTML}
            <button class="preset-add-btn" onclick="addPresetFromMachine(${m.id})">➕ Пресет</button>
          </div>

          <div class="toggle-row">
            <label class="toggle"><input type="checkbox" ${m.isDec?'checked':''} onchange="toggleDec(${m.id})"><span class="toggle-slider"></span></label>
            <span class="toggle-label">Ввод в десятичных минутах (3.5 = 3м 30с)</span>
          </div>

          ${!m.isDec ? `
            <div class="input-row">
              <div class="field-group">
                <label class="field-label">Минуты</label>
                <input class="input" type="number" min="0" value="${m.min}" data-field="min" oninput="updateMachineField(${m.id},'min',this.value)" onblur="clampInput(this,0,null)">
              </div>
              <div class="field-group">
                <label class="field-label">Секунды</label>
                <input class="input" type="number" min="0" max="59" value="${m.sec}" data-field="sec" oninput="updateMachineField(${m.id},'sec',this.value)" onblur="clampInput(this,0,59)">
              </div>
            </div>
          ` : `
            <div class="field-group">
              <label class="field-label">Десятичные минуты (напр. 2.5)</label>
              <input class="input" type="number" step="0.1" min="0" value="${m.min}" data-field="min" oninput="updateMachineField(${m.id},'min',this.value)" onblur="clampInput(this,0,null)">
            </div>
          `}

          <div class="banner">
            <span id="banner-total-${m.id}">Итого серия: <b>${(totalSec/3600).toFixed(2)} ч.</b> (${fmtDur(totalSec)})</span>
            <span id="banner-end-${m.id}">${totalSec > 0 ? `<span class="banner-end-time">Конец серии: ${plusShort(totalSec)}</span>` : ''}</span>
          </div>
        </div>

        <div class="result-panel">
          <button class="settings-gear-btn" onclick="toggleTimerSettings(${m.id})" title="Показать/скрыть настройки таймера">⚙️</button>
          <div class="result-col">
            <div class="result-label">Осталось</div>
            <div class="result-value" id="clock-${m.id}">${formatClock(m.remainSec)}</div>
          </div>
          <div class="result-col">
            <div class="result-label">Сделано / Всего</div>
            <div class="result-value" id="done-parts-${m.id}">${doneParts(m)} / ${m.qty} шт.</div>
          </div>
          <div class="result-col">
            <div class="result-label">Конец в</div>
            <div class="result-value">${m.running && m.remainSec > 0 ? plusShort(m.remainSec) : '--:--'}</div>
          </div>
        </div>

        <div class="progress-bg"><div class="progress-bar" id="prog-${m.id}" style="width:${initPct}%;background:${progressColor(initPct)}"></div></div>

        <div class="btn-row" ${canE ? '' : 'style="display:none"'}>
          <button class="btn ${mainBtnClass}" onclick="handleMainBtn(${m.id})">${mainBtnLabel}</button>
          <button class="btn" style="background:var(--danger-dim);color:var(--danger);flex:none;width:46px" onclick="openQuickDefectModal(${m.id})" title="Зафиксировать брак">❌</button>
          <button class="btn btn-muted" onclick="resetTimer(${m.id})">СБРОС</button>
          ${canD ? `<button class="btn btn-danger-ghost" onclick="deleteMachine(${m.id})" title="Удалить">🗑</button>` : ''}
        </div>
      ` : ''}

      ${m.activeTab === 'stock' ? stockTabHTML(m) : ''}
      ${m.activeTab === 'history' ? historyTabHTML(m) : ''}
    </div>
  </div>
  `;
}



function shiftRes(m) {
  const ss = n(m.shiftH) * 3600 + n(m.shiftM) * 60;
  const ps = n(m.partM) * 60 + n(m.partS);
  if (!ss || !ps) return null;
  const qty = Math.floor(ss / ps);
  const used = qty * ps;
  const left = ss - used;
  return { qty, used: fmtDur(used), left: fmtDur(left), eff: (used / ss * 100).toFixed(1), end: plusShort(ss) };
}

function renderMachine(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  const el = document.getElementById(`card-${id}`);
  if (el) {
    el.outerHTML = buildMachineCardHTML(m);
  } else {
    render();
  }
}


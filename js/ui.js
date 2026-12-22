/**
 * ui.js — Управление интерфейсом, навигация, модули
 * CNC Мониторинг Pro
 */

// ─── Клэмп инпутов: принудительно фиксирует значение при потере фокуса ───────
function clampInput(el, minVal, maxVal) {
  let val = parseFloat(el.value);
  if (!isFinite(val)) { el.value = minVal ?? 0; return; }
  if (minVal !== null && val < minVal) val = minVal;
  if (maxVal !== null && val > maxVal) val = maxVal;
  // Для целочисленных полей убираем дробную часть
  if (el.step !== '0.1') val = Math.floor(val);
  el.value = val;
}

// ─── Шапка: виджет даты ───────────────────────────────────────────────────────
const HDR_DOW    = ['ВС', 'ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];
const HDR_MONTHS = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];

function renderHeaderClock() {
  const now   = new Date();
  const numEl = document.getElementById('hdr-date-num');
  const dowEl = document.getElementById('hdr-date-dow');
  if (numEl) numEl.textContent = pad(now.getDate());
  if (dowEl) dowEl.textContent = `${HDR_DOW[now.getDay()]}, ${HDR_MONTHS[now.getMonth()]}`;
}

// ─── Сворачивание карточек ────────────────────────────────────────────────────
function toggleCard(bodyId, arrowId) {
  const body  = document.getElementById(bodyId);
  const arrow = document.getElementById(arrowId);
  if (!body) return;
  const isHidden = body.style.display === 'none';
  body.style.display = isHidden ? 'block' : 'none';
  if (arrow) arrow.classList.toggle('open', isHidden);
}

// ─── Переключение основных вкладок ────────────────────────────────────────────
function switchMainView(view) {
  activeMainView = view;
  // Табель — широкая таблица: на вкладке «Табель» убираем ограничение ширины колонки
  document.body.classList.toggle('wide-view', view === 'calendar' || view === 'stats' || view === 'floor');

  // Убираем active у всех кнопок
  document.querySelectorAll('.top-nav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('nav-' + view);
  if (btn) btn.classList.add('active');

  // Скрываем все панели
  const panels = {
    stats:    document.getElementById('stats-card'),
    tg:       document.getElementById('tg-card'),
    machines: document.getElementById('machines'),
    history:  document.getElementById('history-card'),
    calendar: document.getElementById('calendar-card'),
    defects:  document.getElementById('defects-card'),
    floor:    document.getElementById('floor-card'),
  };
  Object.values(panels).forEach(el => { if (el) el.style.display = 'none'; });

  // Показываем нужную панель
  switch (view) {
    case 'machines':
      if (panels.machines) panels.machines.style.display = 'block';
      break;
    case 'calendar':
      if (panels.calendar) {
        panels.calendar.style.display = 'block';
        renderTabel();
      }
      break;
    case 'defects':
      if (panels.defects) {
        panels.defects.style.display = 'block';
        document.getElementById('defects-body').style.display = 'block';
        populateDefectMachineSelect();
        renderDefectsList();
      }
      break;
    case 'stats':
      if (panels.stats) {
        panels.stats.style.display = 'block';
        document.getElementById('stats-body').style.display = 'block';
        renderReports();
      }
      break;
    case 'tg':
      if (panels.tg) {
        panels.tg.style.display = 'block';
        document.getElementById('tg-body').style.display = 'block';
        // FIX: подгружаем UI настроек оповещений при переходе на вкладку
        if (typeof loadTgNotifUI === 'function') loadTgNotifUI();
      }
      break;
    case 'history':
      if (panels.history) {
        panels.history.style.display = 'block';
        renderHistory();
      }
      break;
    case 'floor':
      if (panels.floor) { panels.floor.style.display = 'block'; renderFloor(); }
      break;
  }
}

// ─── Рендер навигационной панели ─────────────────────────────────────────────
function renderNavBar() {
  const nav     = document.getElementById('top-nav');
  const modules = getEnabledModules();
  if (!nav) return;

  // Фильтр по роли (если авторизация загружена)
  const visible = (typeof getVisibleModules === 'function' && typeof currentUser !== 'undefined' && currentUser)
    ? getVisibleModules()
    : null; // null = показать всё (до входа не вызывается)

  const filtered = modules
    .filter(m => m.enabled || m.alwaysVisible)
    .filter(m => !visible || visible.includes(m.id));

  nav.innerHTML = filtered.map(m => `
    <button class="top-nav-btn ${activeMainView === m.id ? 'active' : ''}"
            id="nav-${m.id}"
            onclick="switchMainView('${m.id}')">
      ${m.label}
    </button>
  `).join('');

}

// ─── Панель настроек модулей ──────────────────────────────────────────────────
function openModuleSettings() {
  const modal   = document.getElementById('module-settings-modal');
  const list    = document.getElementById('module-settings-list');
  if (!modal || !list) return;

  const modules = getEnabledModules();

  // FIX: показываем только модули доступные для роли текущего пользователя
  const visible = (typeof getVisibleModules === 'function' && currentUser)
    ? getVisibleModules() : null;

  const available = modules.filter(m => {
    if (m.alwaysVisible) return false;          // станки нельзя скрыть
    if (visible && !visible.includes(m.id)) return false; // не в роли
    return true;
  });

  if (available.length === 0) {
    list.innerHTML = '<div style="color:#8c8c8c;font-size:11px;text-align:center;padding:16px">Нет модулей для управления</div>';
    modal.classList.add('open');
    return;
  }

  list.innerHTML = available.map(m => `
    <label class="module-toggle-row">
      <span class="module-toggle-label">${m.icon} ${m.label.replace(m.icon, '').trim()}</span>
      <label class="toggle-switch">
        <input type="checkbox" ${m.enabled ? 'checked' : ''}
               onchange="toggleModule('${m.id}', this.checked)">
        <span class="toggle-slider"></span>
      </label>
    </label>
  `).join('');

  modal.classList.add('open');
}

function closeModuleSettings() {
  const modal = document.getElementById('module-settings-modal');
  if (modal) modal.classList.remove('open');
}

function toggleModule(id, enabled) {
  // FIX: нельзя включить модуль недоступный для текущей роли
  const visible = (typeof getVisibleModules === 'function' && currentUser)
    ? getVisibleModules() : null;
  if (enabled && visible && !visible.includes(id)) {
    showNotif('Этот модуль недоступен для вашей роли', 'error');
    // Сбросить чекбокс обратно
    const cb = document.querySelector(`#module-settings-list input[onchange*="'${id}'"]`);
    if (cb) cb.checked = false;
    return;
  }

  const modules    = getEnabledModules();
  const enabledMap = {};
  modules.forEach(m => { enabledMap[m.id] = m.id === id ? enabled : m.enabled; });

  // saveModuleSettings сам вызывает renderNavBar (через state.js)
  saveModuleSettings(enabledMap);

  // Если отключили текущую вкладку — переключаемся на станки
  if (!enabled && activeMainView === id) switchMainView('machines');
}

// ─── Рендер основного контента ────────────────────────────────────────────────
function render() {
  const container = document.getElementById('machines');
  if (container) container.innerHTML = machines.map(m => buildMachineCardHTML(m)).join('');

  // FIX: рендерим только видимые панели чтобы не тратить ресурсы на скрытое
  if (activeMainView === 'history') renderHistory();
  if (activeMainView === 'stats')   renderStats();
}

// ─── Журнал завершений ────────────────────────────────────────────────────────
let _journalSelected = new Set(); // Set<id>

function renderHistory() { renderJournal(); }

function renderJournal() {
  const listEl    = document.getElementById('journal-list');
  const countEl   = document.getElementById('journal-count-label');
  const machSel   = document.getElementById('journal-filter-machine');
  if (!listEl) return;

  const search    = (document.getElementById('journal-search')?.value || '').toLowerCase();
  const sort      = document.getElementById('journal-sort')?.value || 'date-desc';
  const machFilter = machSel?.value || '';

  // Обновить список станков в фильтре
  if (machSel && machSel.options.length <= 1) {
    const names = [...new Set(history.map(h => h.machineName || ('Станок №' + h.machineId)))];
    names.forEach(n => {
      const opt = document.createElement('option');
      opt.value = n; opt.textContent = n;
      machSel.appendChild(opt);
    });
  }

  // Фильтрация
  let items = history.filter(h => {
    const name = (h.machineName || ('Станок №' + h.machineId)).toLowerCase();
    if (search && !name.includes(search)) return false;
    if (machFilter && (h.machineName || ('Станок №' + h.machineId)) !== machFilter) return false;
    return true;
  });

  // Сортировка
  items = [...items].sort((a, b) => {
    switch (sort) {
      case 'date-asc':  return Date.parse(a.finishedAt||0) - Date.parse(b.finishedAt||0);
      case 'date-desc': return Date.parse(b.finishedAt||0) - Date.parse(a.finishedAt||0);
      case 'qty-desc':  return n(b.qty||0) - n(a.qty||0);
      case 'qty-asc':   return n(a.qty||0) - n(b.qty||0);
      case 'dur-desc':  return n(b.durationSec||0) - n(a.durationSec||0);
      case 'dur-asc':   return n(a.durationSec||0) - n(b.durationSec||0);
      default:          return 0;
    }
  });

  if (countEl) countEl.textContent = `${items.length} записей`;

  if (items.length === 0) {
    listEl.innerHTML = '<div class="journal-empty">Записей не найдено</div>';
    return;
  }

  listEl.innerHTML = items.map(h => {
    const id      = h.id;
    const name    = esc(h.machineName || ('Станок №' + h.machineId));
    const qty     = h.qty || 0;
    const dur     = fmtDur(h.durationSec || 0);
    const date    = h.finishedAt ? new Date(h.finishedAt).toLocaleString('ru-RU', {
                      day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}) : '—';
    const checked = _journalSelected.has(id) ? 'checked' : '';
    return `
      <div class="journal-row ${_journalSelected.has(id) ? 'selected' : ''}"
           onclick="toggleJournalItem('${id}', event)">
        <input type="checkbox" class="journal-cb" ${checked}
               onclick="event.stopPropagation(); toggleJournalItem('${id}')">
        <div class="journal-row-body">
          <div class="journal-row-title">${name}</div>
          <div class="journal-row-meta">
            <span class="journal-tag">📦 ${qty} шт.</span>
            <span class="journal-tag">⏱ ${dur}</span>
            <span class="journal-tag muted">📅 ${date}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  _updateJournalSelectionUI();
}

function toggleJournalItem(id, event) {
  if (_journalSelected.has(id)) _journalSelected.delete(id);
  else _journalSelected.add(id);
  renderJournal();
}

function toggleAllJournal(checked) {
  if (checked) {
    history.forEach(h => _journalSelected.add(h.id));
  } else {
    _journalSelected.clear();
  }
  renderJournal();
}

function _updateJournalSelectionUI() {
  const cnt     = _journalSelected.size;
  const countEl = document.getElementById('journal-selected-count');
  const delBtn  = document.getElementById('journal-delete-btn');
  const allCb   = document.getElementById('journal-check-all');
  if (countEl) countEl.textContent = cnt > 0 ? `Выбрано: ${cnt}` : '';
  if (delBtn)  delBtn.style.display = cnt > 0 ? 'inline-flex' : 'none';
  if (allCb)   allCb.indeterminate  = cnt > 0 && cnt < history.length;
  if (allCb && cnt === history.length && cnt > 0) allCb.checked = true;
}

async function deleteSelectedJournal() {
  if (_journalSelected.size === 0) return;
  if (!requirePerm('canDelete')) return;
  if (!confirm(`Удалить ${_journalSelected.size} записей из журнала?`)) return;

  for (const id of _journalSelected) {
    await dbManager.deleteRecord('history', id);
  }
  history = history.filter(h => !_journalSelected.has(h.id));
  _journalSelected.clear();

  // Сбросить фильтр станков (обновится при рендере)
  const machSel = document.getElementById('journal-filter-machine');
  if (machSel) machSel.innerHTML = '<option value="">Все станки</option>';

  renderJournal();
  showNotif('🗑 Записи удалены', 'success');
}

// ─── Резервное копирование ────────────────────────────────────────────────────
function backupToLocalStorage() {
  const data = {
    tgToken:  document.getElementById('tg-token')?.value  || '',
    tgChatId: document.getElementById('tg-chat')?.value   || '',
    tgWarnMin: document.getElementById('tg-warn')?.value  || '5',
    counter, machines, history, defects, dayMetaMap, tabel: tb, at: nowISO()
  };
  try { localStorage.setItem('cnc_backup', JSON.stringify(data)); } catch (e) {}
  showNotif('💾 Резервная копия сохранена на устройстве', 'success');
}

function restoreFromLocalStorage() {
  try {
    const d = JSON.parse(localStorage.getItem('cnc_backup') || 'null');
    if (!d) { showNotif('Резервная копия не найдена', 'error'); return; }
    if (d.tgToken)   document.getElementById('tg-token').value = d.tgToken;
    if (d.tgChatId)  document.getElementById('tg-chat').value  = d.tgChatId;
    if (d.tgWarnMin) document.getElementById('tg-warn').value  = d.tgWarnMin;
    counter    = d.counter    || 1;
    history    = d.history    || [];
    defects    = d.defects    || [];
    dayMetaMap = d.dayMetaMap || {};
    machines   = d.machines?.length ? d.machines : [machineFactory(1)];
    if (d.tabel) { tbReplaceData(d.tabel); renderTabel(); }
    // Раньше данные оставались только в памяти и пропадали после перезагрузки — пишем в IndexedDB
    history.forEach(r => r && r.id && dbManager.addRecord('history', r));
    defects.forEach(r => r && r.id && dbManager.addRecord('defects', r));
    Object.entries(dayMetaMap).forEach(([k, v]) => dbManager.addRecord('calendar', { ...v, dateStr: k }));
    render();
    saveState();
    saveTgBadge();
    showNotif('📥 Данные полностью восстановлены', 'success');
  } catch (e) { showNotif('Ошибка восстановления', 'error'); }
}

// ─── Калькулятор ──────────────────────────────────────────────────────────────
function openCalc(id, field) {
  calcTarget = { machineId: id, field };
  calcExpr   = '0';
  calcEvaled = false;
  document.getElementById('calc-display').textContent = '0';
  document.getElementById('calc-modal').classList.add('open');
}

function closeCalc() { document.getElementById('calc-modal').classList.remove('open'); }

function calcInput(v) {
  if (calcEvaled) { calcExpr = v; calcEvaled = false; }
  else if (calcExpr === '0' && v !== '.') calcExpr = v;
  else calcExpr += v;
  document.getElementById('calc-display').textContent = calcExpr;
}

function calcClear() {
  calcExpr = '0'; calcEvaled = false;
  document.getElementById('calc-display').textContent = '0';
}

function calcBackspace() {
  calcExpr = calcExpr.slice(0, -1) || '0';
  document.getElementById('calc-display').textContent = calcExpr;
}

function calcEval() {
  try {
    const res = safeEvalMath(calcExpr);
    calcExpr  = String(Number(res.toFixed(4)));
    calcEvaled = true;
    document.getElementById('calc-display').textContent = calcExpr;
  } catch (e) { showNotif('Ошибка расчёта', 'error'); }
}

function calcInsert() {
  try {
    const res = calcEvaled ? parseFloat(calcExpr) : safeEvalMath(calcExpr);
    if (calcTarget) {
      const m = machines.find(m => m.id === calcTarget.machineId);
      if (m) {
        const clean = sanitizeFieldValue(calcTarget.field, res);
        if (parseFloat(clean) <= 0 && calcTarget.field !== 'qty') {
          showNotif('Значение должно быть больше 0', 'error');
          return;
        }
        m[calcTarget.field] = clean;
        renderMachine(m.id);
        saveState();
      }
    }
    closeCalc();
  } catch (e) { showNotif('Ошибка сохранения', 'error'); }
}

// ─── Экспорт ──────────────────────────────────────────────────────────────────
async function exportCsv() {
  const allHistory = await dbManager.getAllRecords('history');
  const h = 'machineId,machineName,startedAt,finishedAt,durationSec,qty';
  const r = allHistory.map(item => [
    item.machineId,
    '"' + (item.machineName || '').replace(/"/g, '""') + '"',
    item.startedAt  || '',
    item.finishedAt || '',
    item.durationSec || 0,
    item.qty || 0
  ].join(','));
  downloadFile('cnc-shift-history.csv', [h, ...r].join('\n'), 'text/csv');
}

async function exportJson() {
  const [allHistory, allDefects, allCalendar] = await Promise.all([
    dbManager.getAllRecords('history'),
    dbManager.getAllRecords('defects'),
    dbManager.getAllRecords('calendar'),
  ]);
  downloadFile('cnc-full-backup.json', JSON.stringify({
    exportedAt: nowISO(), history: allHistory, defects: allDefects,
    calendar: allCalendar, machines, tabel: (tbEnsure(), tb)
  }, null, 2), 'application/json');
}

// Импорт полного JSON-бэкапа (файл из кнопки «JSON»). Записи добавляются/обновляются по id.
function importJsonFile(input) {
  const f = input.files && input.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const d = JSON.parse(reader.result);
      if (!d || (!Array.isArray(d.history) && !Array.isArray(d.defects) && !Array.isArray(d.calendar) && !d.tabel && !Array.isArray(d.events))) throw new Error('format');
      if (!confirm('Импорт добавит записи из файла к текущим данным (записи с одинаковым id будут перезаписаны). Продолжить?')) return;
      for (const r of d.history  || []) if (r && r.id)      await dbManager.addRecord('history',  r);
      for (const r of d.defects  || []) if (r && r.id)      await dbManager.addRecord('defects',  r);
      for (const r of d.calendar || []) if (r && r.dateStr) await dbManager.addRecord('calendar', r);
      for (const r of d.events   || []) if (r && r.id)      await dbManager.addRecord('events',   r);
      if (d.tabel) tbReplaceData(d.tabel);
      if (d.events && d.events.length) { events = await dbManager.getAllRecords('events'); events.sort((a, b) => a.ts - b.ts); }
      history = await dbManager.getAllRecords('history');
      history.sort((a, b) => Date.parse(b.finishedAt || 0) - Date.parse(a.finishedAt || 0));
      defects = await dbManager.getAllRecords('defects');
      defects.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
      (await dbManager.getAllRecords('calendar')).forEach(c => { if (c.dateStr) dayMetaMap[c.dateStr] = c; });
      render(); renderDefectsList(); renderTabel();
      showNotif('📥 Данные импортированы', 'success');
    } catch (e) { showNotif('Не удалось прочитать файл бэкапа', 'error'); }
    input.value = '';
  };
  reader.readAsText(f);
}

function downloadFile(name, content, type) {
  const a = document.createElement('a');
  a.href     = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ─── Уведомления ─────────────────────────────────────────────────────────────
function showNotif(text, type) {
  const el = document.getElementById('notif');
  if (!el) return;
  el.textContent = text;
  el.className   = 'notif' + (type ? ' ' + type : '');
  el.style.display = 'block';
  clearTimeout(notifTimer);
  notifTimer = setTimeout(() => { el.style.display = 'none'; }, 3800);
}

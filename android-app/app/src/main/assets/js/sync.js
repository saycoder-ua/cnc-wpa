/**
 * sync.js — подключение к серверу (необязательно). Приложение работает и без него (данные на устройстве);
 * с сервером несколько устройств видят одни и те же данные, а Telegram, отчёты в конце смены, предупреждения
 * о прутке и таблица работают круглосуточно, с одним отправителем (без дублей).
 *
 * Что синхронизируется: состояние (станки, табель, учётные записи, настройки оповещений) — целиком, с проверкой
 * версии; записи (события, журнал, брак) — по id, только новые. Токен бота хранится только на сервере.
 */
const SYNC = { on: false, online: false, url: '', key: '', cfg: {}, seq: 0, sv: 0, dirty: false, applying: false, pushing: false,
               lastLocal: 0, queue: { events: [], history: [], defects: [] }, del: [], needKey: false, msg: '', machineVersions: {}, machineBaseline: {} };
const SYNC_STORES = ['events', 'history', 'defects'];
const SYNC_UI_FIELDS = ['collapsed', 'activeTab', 'histShift', 'settingsCollapsed'];   // вид карточки остаётся «своим» на каждом устройстве

const syncUrl = () => (localStorage.getItem('cnc_server_url') || (/^https?:$/.test(location.protocol) ? location.origin : '')).replace(/\/$/, '');

async function syncFetch(path, opts = {}, timeout = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  try {
    return await fetch(SYNC.url + path, { ...opts, signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'x-key': SYNC.key, ...(opts.headers || {}) } });
  } finally { clearTimeout(t); }
}

// Прокси к серверу для Telegram и таблицы (токен на устройстве не хранится)
async function syncTelegram(path, body) {
  try {
    const r = await syncFetch(path, { method: 'POST', body: JSON.stringify(body) }, 30000);
    const d = await r.json();
    return !!d.ok;
  } catch (e) { console.error('server proxy:', e); return false; }
}

function syncSetStatus(msg) { SYNC.msg = msg; const el = document.getElementById('srv-status'); if (el) el.textContent = msg; }

async function syncInit() { try { await _syncInit(); } finally { syncRenderUI(); } }
async function _syncInit() {
  // ссылка-приглашение http://адрес:8080/#key=… — ключ запоминается, вводить вручную не нужно
  const invite = location.hash.match(/^#key=([\w-]+)$/);
  if (invite) {
    localStorage.setItem('cnc_server_key', invite[1]);
    localStorage.removeItem('cnc_server_url');
    history.replaceState(null, '', location.pathname);
  }
  SYNC.url = syncUrl(); SYNC.key = localStorage.getItem('cnc_server_key') || '';
  if (!SYNC.url) { syncSetStatus('Сервер не подключён: приложение работает автономно.'); return; }
  try {
    const r = await syncFetch('/api/ping', {}, 3000);
    const d = await r.json();
    if (!d.server) throw new Error('not a server');
  } catch (e) { syncSetStatus(localStorage.getItem('cnc_server_url') ? `Сервер ${SYNC.url} недоступен.` : 'Сервер не подключён: приложение работает автономно.'); return; }
  if (!SYNC.key) { SYNC.needKey = true; syncSetStatus('Сервер найден. Введите ключ доступа (он выводится в консоли сервера) и нажмите «Подключиться».'); return; }
  await syncConnect();
}

async function syncConnect() {
  try {
    const r = await syncFetch('/api/config', {}, 5000);
    if (r.status === 401) { SYNC.needKey = true; syncSetStatus('Неверный ключ доступа.'); return false; }
    const d = await r.json();
    SYNC.cfg = d; SYNC.on = true; SYNC.online = true; SYNC.needKey = false;
  } catch (e) { syncSetStatus(`Сервер ${SYNC.url} недоступен.`); return false; }

  try { SYNC.queue = JSON.parse(localStorage.getItem('cnc_sync_q') || 'null') || SYNC.queue; SYNC.del = JSON.parse(localStorage.getItem('cnc_sync_d') || '[]'); } catch (e) {}
  SYNC.seq = parseInt(localStorage.getItem('cnc_sync_seq') || '0', 10);
  SYNC.sv  = parseInt(localStorage.getItem('cnc_sync_sv')  || '0', 10);

  // Подмена записи в IndexedDB: новые записи этого устройства уходят в очередь на сервер
  if (!dbManager._syncWrapped) {
    const add = dbManager.addRecord.bind(dbManager), del = dbManager.deleteRecord.bind(dbManager);
    dbManager.addRecord    = (s, r)  => { if (SYNC.on && !SYNC.applying && SYNC_STORES.includes(s)) syncEnqueue(s, r); return add(s, r); };
    dbManager.deleteRecord = (s, id) => { if (SYNC.on && !SYNC.applying && SYNC_STORES.includes(s)) { SYNC.del.push({ store: s, id }); syncPersistQueue(); syncKick(); } return del(s, id); };
    dbManager._syncWrapped = true; dbManager._rawAdd = add; dbManager._rawDel = del;
  }
  await syncFirstContact();
  clearInterval(SYNC._timer); SYNC._timer = setInterval(syncTick, 5000);
  syncSetStatus(`Подключено к серверу ${SYNC.url}. Telegram, отчёты смены и предупреждения работают на сервере.`);
  if (typeof loadTgNotifUI === 'function') loadTgNotifUI();
  syncRenderUI();
  return true;
}

// Первое подключение: если на сервере пусто — отправляем всё своё; иначе забираем данные сервера, а недостающие записи отправляем ему
async function syncFirstContact() {
  const r = await syncFetch(`/api/changes?since=${SYNC.seq}&sv=${SYNC.sv}`, {}, 30000);
  const d = await r.json();
  if (d.stateVersion === 0 && !d.state) {
    SYNC.queue = { events: [...events], history: [...history], defects: [...defects] };
    SYNC.dirty = true; syncPersistQueue();
    await syncPush(true);
  } else {
    if (d.full || !SYNC.seq) {                         // чего нет на сервере — отправим ему
      const have = { events: new Set(d.records.events.map(x => x.id)), history: new Set(d.records.history.map(x => x.id)), defects: new Set(d.records.defects.map(x => x.id)) };
      SYNC.queue = { events: events.filter(x => !have.events.has(x.id)), history: history.filter(x => !have.history.has(x.id)), defects: defects.filter(x => !have.defects.has(x.id)) };
      syncPersistQueue();
    }
    SYNC.lastLocal = 0; SYNC.dirty = false;
    await syncApplyChanges(d, true);
    // Если версия уже была сохранена в localStorage, state может не прийти.
    // Всё равно запоминаем текущий снимок, иначе первая правка после перезагрузки
    // ошибочно выглядела бы как изменение всех станков.
    syncRememberMachines();
    if (SYNC.queue.events.length || SYNC.queue.history.length || SYNC.queue.defects.length) await syncPush(false);
  }
}

function syncEnqueue(store, rec) { SYNC.queue[store].push(rec); syncPersistQueue(); syncKick(); }
function syncPersistQueue() { try { localStorage.setItem('cnc_sync_q', JSON.stringify(SYNC.queue)); localStorage.setItem('cnc_sync_d', JSON.stringify(SYNC.del)); } catch (e) { /* переполнение — отправим при следующей возможности */ } }

// Вызывается из saveState / tbSave / saveUsers / сохранения настроек оповещений
function syncStateChanged() {
  if (!SYNC.on || SYNC.applying) return;
  SYNC.dirty = true; SYNC.lastLocal = Date.now(); syncKick();
}
function syncKick() { clearTimeout(SYNC._kick); SYNC._kick = setTimeout(() => syncPush(false), 1200); }

function syncMachineSnapshot(m) {
  const copy = Object.assign({}, m);
  SYNC_UI_FIELDS.forEach(f => delete copy[f]);
  return JSON.stringify(copy);
}
function syncRememberMachines() {
  SYNC.machineBaseline = {};
  machines.forEach(m => { SYNC.machineBaseline[String(m.id)] = syncMachineSnapshot(m); });
}
function syncBuildState() {
  tbEnsure();
  const machinePatches = machines.filter(m => SYNC.machineBaseline[String(m.id)] !== syncMachineSnapshot(m));
  const known = Object.keys(SYNC.machineBaseline);
  const live = new Set(machines.map(m => String(m.id)));
  return { machines, machinePatches, machineDeletes: known.filter(id => !live.has(id)), counter, tabel: tb, users: getUsers(), tgNotif: getTgNotifSettings(), tgWarn: document.getElementById('tg-warn')?.value || '5' };
}

async function syncPush(force) {
  if (!SYNC.on || SYNC.pushing) return;
  SYNC.pushing = true;
  const q = SYNC.queue, dl = SYNC.del, wasDirty = SYNC.dirty;
  SYNC.queue = { events: [], history: [], defects: [] }; SYNC.del = []; SYNC.dirty = false;
  try {
    const body = { baseVersion: SYNC.sv, records: q, deleted: dl };
    if (wasDirty || force) { body.state = syncBuildState(); body.machineBaseVersions = SYNC.machineVersions; }
    const r = await syncFetch('/api/push', { method: 'POST', body: JSON.stringify(body) }, 60000);
    if (!r.ok) throw new Error('push ' + r.status);
    const d = await r.json();
    SYNC.online = true;
    if (body.state && !d.conflict) {
      SYNC.machineVersions = d.machineVersions || SYNC.machineVersions;
      SYNC.sv = d.stateVersion; localStorage.setItem('cnc_sync_sv', String(SYNC.sv));
      syncRememberMachines();
    }
    if (d.conflict) SYNC.msg = d.machineConflicts && d.machineConflicts.length ? 'Этот станок уже изменён на другом устройстве — загружаем актуальные данные.' : 'Данные на сервере изменились — загружаем актуальные.';
    syncPersistQueue();
  } catch (e) {
    // не вышло — возвращаем в очередь
    SYNC.online = false;
    SYNC_STORES.forEach(s => { SYNC.queue[s] = q[s].concat(SYNC.queue[s]); });
    SYNC.del = dl.concat(SYNC.del); SYNC.dirty = SYNC.dirty || wasDirty; syncPersistQueue();
  } finally { SYNC.pushing = false; syncRenderBadge(); }
}

async function syncTick() {
  if (!SYNC.on || document.hidden) return;
  try {
    const r = await syncFetch(`/api/changes?since=${SYNC.seq}&sv=${SYNC.sv}`, {}, 10000);
    if (!r.ok) throw new Error('pull ' + r.status);
    await syncApplyChanges(await r.json(), false);
    SYNC.online = true;
    if (SYNC.dirty || SYNC.queue.events.length || SYNC.queue.history.length || SYNC.queue.defects.length || SYNC.del.length) syncPush(false);
  } catch (e) { SYNC.online = false; }
  syncRenderBadge();
}

async function syncApplyChanges(d, initial) {
  SYNC.applying = true;
  let touched = false;
  try {
    for (const s of SYNC_STORES) {
      const arr = s === 'events' ? events : s === 'history' ? history : defects;
      const have = new Set(arr.map(x => String(x.id)));
      for (const rec of d.records[s] || []) {
        if (have.has(String(rec.id))) continue;
        if (s === 'events') events.push(rec); else arr.unshift(rec);
        dbManager._rawAdd(s, rec); touched = true;
      }
    }
    for (const x of d.deleted || []) {
      if (x.store === 'history') history = history.filter(r => String(r.id) !== String(x.id));
      else if (x.store === 'defects') defects = defects.filter(r => String(r.id) !== String(x.id));
      else if (x.store === 'events') events = events.filter(r => String(r.id) !== String(x.id));
      dbManager._rawDel(x.store, x.id); touched = true;
    }
    if (touched) { events.sort((a, b) => a.ts - b.ts); history.sort((a, b) => Date.parse(b.finishedAt || 0) - Date.parse(a.finishedAt || 0)); }
    SYNC.seq = d.seq; localStorage.setItem('cnc_sync_seq', String(SYNC.seq));

    if (d.machineVersions) SYNC.machineVersions = d.machineVersions;
    // состояние: не затираем то, что пользователь только что менял
    if (d.state && d.stateVersion > SYNC.sv) {
      const busy = SYNC.dirty || SYNC.pushing || (Date.now() - SYNC.lastLocal < 3000 && !initial);
      if (!busy) { syncApplyState(d.state); SYNC.sv = d.stateVersion; localStorage.setItem('cnc_sync_sv', String(SYNC.sv)); touched = true; }
    }
    if (touched) syncRerender();
  } finally { SYNC.applying = false; }
}

function syncApplyState(st) {
  const keep = {};
  machines.forEach(m => { keep[m.id] = {}; SYNC_UI_FIELDS.forEach(f => { if (f in m) keep[m.id][f] = m[f]; }); });
  machines = (st.machines || []).map(m => Object.assign({}, m, keep[m.id] || {}));
  if (st.counter) counter = st.counter;
  if (st.tabel) tbReplaceData(st.tabel);
  if (st.users) localStorage.setItem('cnc_users', JSON.stringify(st.users));
  if (st.tgNotif) localStorage.setItem('cnc_tg_notif', JSON.stringify(st.tgNotif));
  if (st.tgWarn) { const w = document.getElementById('tg-warn'); if (w) w.value = st.tgWarn; }
  if (currentUser) { const me = getUsers().find(u => u.id === currentUser.id); if (me) currentUser = me; }
  saveState();
  syncRememberMachines();
}

function syncRerender() {
  if (typeof render === 'function') render();
  if (typeof renderShiftBadge === 'function') renderShiftBadge();
  if (activeMainView === 'calendar') renderTabel();
  if (activeMainView === 'floor')    renderFloor();
  if (activeMainView === 'stats')    renderReports();
  if (activeMainView === 'history' && typeof renderJournal === 'function') renderJournal();
  if (activeMainView === 'defects' && typeof renderDefectsList === 'function') renderDefectsList();
}

function syncRenderBadge() {
  const el = document.getElementById('srv-dot');
  if (el) { el.className = 'srv-dot ' + (SYNC.on ? (SYNC.online ? 'ok' : 'off') : ''); el.title = SYNC.on ? (SYNC.online ? 'Подключено к серверу' : 'Нет связи с сервером — данные сохранятся и отправятся позже') : ''; }
}

// ─── Настройки: подключение, Google-таблица, устройство ───────────────────────
function syncRenderUI() {
  const g = id => document.getElementById(id);
  if (!g('srv-url')) return;
  g('srv-url').value = localStorage.getItem('cnc_server_url') || '';
  g('srv-url').placeholder = /^https?:$/.test(location.protocol) ? location.origin + ' (авто)' : 'http://192.168.1.50:8080';
  g('srv-key').value = '';
  g('srv-key').placeholder = SYNC.key ? '•••••• (сохранён)' : 'Ключ из консоли сервера';
  g('srv-status').textContent = SYNC.msg;
  const sc = sheetsCfg();
  g('gs-url').value = SYNC.on ? '' : (sc.url || ''); g('gs-secret').value = '';
  g('gs-url').placeholder = SYNC.on ? (SYNC.cfg.sheets ? 'Задан на сервере ' + SYNC.cfg.sheetsUrl : 'https://script.google.com/macros/s/…/exec') : 'https://script.google.com/macros/s/…/exec';
  g('dev-name').value = localStorage.getItem('cnc_device') === '-' ? '' : deviceTag();
  g('dev-name').disabled = SYNC.on;
  if (SYNC.on) { g('tg-chat').value = SYNC.cfg.tgChat || ''; g('tg-token').placeholder = SYNC.cfg.tg ? '•••••• сохранён на сервере' : '123456:ABCdefGHI...'; saveTgBadge(); }
  syncRenderBadge();
}

async function syncConnectUI() {
  const url = document.getElementById('srv-url').value.trim().replace(/\/$/, ''), key = document.getElementById('srv-key').value.trim();
  if (url) localStorage.setItem('cnc_server_url', url); else localStorage.removeItem('cnc_server_url');
  if (key) localStorage.setItem('cnc_server_key', key);
  SYNC.url = syncUrl(); SYNC.key = localStorage.getItem('cnc_server_key') || '';
  if (!SYNC.url) { syncSetStatus('Укажите адрес сервера.'); return; }
  syncSetStatus('Подключаюсь…');
  try { const r = await syncFetch('/api/ping', {}, 4000); if (!(await r.json()).server) throw 0; } catch (e) { syncSetStatus(`Сервер ${SYNC.url} не отвечает.`); return; }
  if (!SYNC.key) { syncSetStatus('Введите ключ доступа.'); return; }
  const ok = await syncConnect();
  if (ok) showNotif('🖥 Сервер подключён', 'success');
}

function syncDisconnect() {
  SYNC.on = false; clearInterval(SYNC._timer);
  localStorage.removeItem('cnc_server_key'); localStorage.removeItem('cnc_server_url');
  ['cnc_sync_seq', 'cnc_sync_sv', 'cnc_sync_q', 'cnc_sync_d'].forEach(k => localStorage.removeItem(k));
  SYNC.key = ''; syncSetStatus('Сервер отключён: приложение работает автономно (Telegram — с этого устройства).');
  syncRenderUI();
}

// Сохранение токена бота и чата (на сервере) или адреса Google-таблицы
async function syncSaveConfig(body) {
  try {
    const r = await syncFetch('/api/config', { method: 'POST', body: JSON.stringify(body) }, 8000);
    SYNC.cfg = await r.json(); return true;
  } catch (e) { return false; }
}

async function saveSheetsSettings() {
  const url = document.getElementById('gs-url').value.trim(), secret = document.getElementById('gs-secret').value.trim();
  if (SYNC.on) {
    const body = {}; if (url) body.sheetsUrl = url; if (secret) body.sheetsSecret = secret;
    const ok = await syncSaveConfig(body);
    showNotif(ok ? '✅ Google-таблица: настройки сохранены на сервере' : '❌ Не удалось сохранить на сервере', ok ? 'success' : 'error');
  } else {
    const c = sheetsCfg(); if (url) c.url = url; if (secret) c.secret = secret;
    localStorage.setItem('cnc_sheets', JSON.stringify(c));
    showNotif('✅ Google-таблица: настройки сохранены', 'success');
  }
  syncRenderUI();
}

function saveDeviceName() {
  const v = document.getElementById('dev-name').value.trim();
  localStorage.setItem('cnc_device', v || '-');
  showNotif('✅ Название устройства сохранено', 'success');
}

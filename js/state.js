/**
 * state.js — Глобальное состояние, IndexedDB менеджер, реестр модулей
 * CNC Plus WPA v3.2 — исправлена система модулей
 */

// ─── Глобальное состояние ─────────────────────────────────────────────────────
let machines = [], history = [], defects = [], events = [], dayMetaMap = {}, counter = 1;
let calcTarget = null, calcExpr = '0', calcEvaled = false;
let pauseTarget = null, selectedReason = '';
let notifTimer = null;
let activeMainView = 'machines';

// ─── Состояние календаря ──────────────────────────────────────────────────────
let calCurrentDate = new Date();
let selectedCalDateStr = null;
let salaryRates = JSON.parse(localStorage.getItem('cnc_salary_rates') || 'null') || {
  hourly: 250, piece: 12, overtime: 1.5, nightCoef: 1.2
};

// ─── Реестр модулей ───────────────────────────────────────────────────────────
// ЕДИНСТВЕННЫЙ источник правды о модулях.
// alwaysVisible  — нельзя скрыть через настройки
// defaultEnabled — включён по умолчанию при первом запуске
const MODULE_REGISTRY = [
  { id: 'machines', label: '⚙️ Станки',    icon: '⚙️', defaultEnabled: true,  alwaysVisible: true  },
  { id: 'floor',    label: '🗺️ Цех',      icon: '🗺️', defaultEnabled: true,  alwaysVisible: false },
  { id: 'calendar', label: '📅 Табель',    icon: '📅', defaultEnabled: true,  alwaysVisible: false },
  { id: 'defects',  label: '❌ Брак',      icon: '❌', defaultEnabled: true,  alwaysVisible: false },
  { id: 'stats',    label: '📊 Отчёты',    icon: '📊', defaultEnabled: true,  alwaysVisible: false },
  { id: 'history',  label: '🧾 Журнал',    icon: '🧾', defaultEnabled: true,  alwaysVisible: false },
  { id: 'tg',       label: '📱 Настройки', icon: '📱', defaultEnabled: true,  alwaysVisible: false },
];

// ─── Кэш настроек модулей (сбрасывается при saveModuleSettings) ───────────────
let _moduleSettingsCache = null;

function getEnabledModules() {
  // Используем кэш чтобы избежать повторного парсинга JSON при каждом вызове
  if (!_moduleSettingsCache) {
    _moduleSettingsCache = JSON.parse(localStorage.getItem('cnc_modules') || 'null');
  }
  const saved = _moduleSettingsCache;
  return MODULE_REGISTRY.map(m => ({
    ...m,
    enabled: m.alwaysVisible
      ? true
      : (saved && saved[m.id] !== undefined ? saved[m.id] : m.defaultEnabled)
  }));
}

function saveModuleSettings(enabledMap) {
  _moduleSettingsCache = enabledMap; // обновляем кэш синхронно
  localStorage.setItem('cnc_modules', JSON.stringify(enabledMap));
  // Запускаем перерисовку навбара — единственное место где это делается
  renderNavBar();
}

// Сброс кэша (нужен при logout/login чтобы подхватить свежие данные)
function resetModuleCache() {
  _moduleSettingsCache = null;
}

// ─── Утилиты ─────────────────────────────────────────────────────────────────
const n = v => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : 0; };
const nowISO  = () => new Date().toISOString();
const pad     = x  => String(x).padStart(2, '0');
const nowShort = () => { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const timeFromISO = iso => { if (!iso) return ''; const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const plusShort   = s  => { const d = new Date(Date.now() + s * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

// Локальные даты (YYYY-MM-DD по времени устройства, а не по UTC)
const localDateStr = d => { d = d instanceof Date ? d : new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const todayLocal   = () => localDateStr(new Date());
const isoDay       = iso => iso ? localDateStr(new Date(iso)) : '';

function formatClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  return pad(Math.floor(sec / 3600)) + ':' + pad(Math.floor((sec % 3600) / 60)) + ':' + pad(sec % 60);
}

function fmtDur(sec) {
  sec = Math.max(0, Math.floor(sec));
  if (!sec) return '0с';
  if (sec >= 3600) return Math.floor(sec / 3600) + 'ч ' + Math.floor((sec % 3600) / 60) + 'м';
  if (sec >= 60)   return Math.floor(sec / 60) + 'м ' + (sec % 60) + 'с';
  return sec + 'с';
}

function secPerPart(m) { return m.isDec ? n(m.min) * 60 : n(m.min) * 60 + n(m.sec); }

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function progressColor(p) {
  return p > 50 ? 'var(--success)' : p > 20 ? 'var(--accent)' : 'var(--danger)';
}

// ─── Пресеты времени ──────────────────────────────────────────────────────────
let customPresets = JSON.parse(localStorage.getItem('cnc_presets') || 'null') || [
  { label: '1:00', min: 1, sec: 0  },
  { label: '2:30', min: 2, sec: 30 },
  { label: '3:00', min: 3, sec: 0  },
  { label: '3:20', min: 3, sec: 20 },
  { label: '3:35', min: 3, sec: 35 },
  { label: '4:00', min: 4, sec: 0  },
];

// ─── IndexedDB менеджер ───────────────────────────────────────────────────────
const dbManager = {
  db: null,

  async init() {
    return new Promise(resolve => {
      if (!window.indexedDB) {
        console.warn('IndexedDB не поддерживается браузером');
        return resolve(null);
      }
      const request = indexedDB.open('CNC_Database_v2', 3);
      request.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('history'))  db.createObjectStore('history',  { keyPath: 'id' });
        if (!db.objectStoreNames.contains('defects'))  db.createObjectStore('defects',  { keyPath: 'id' });
        if (!db.objectStoreNames.contains('calendar')) db.createObjectStore('calendar', { keyPath: 'dateStr' });
        if (!db.objectStoreNames.contains('events'))   db.createObjectStore('events',   { keyPath: 'id' });
      };
      request.onsuccess = e => { this.db = e.target.result; resolve(this.db); };
      request.onerror   = e => { console.error('IndexedDB init error:', e.target.error); resolve(null); };
    });
  },

  async addRecord(storeName, rec) {
    if (!this.db) return false;
    return new Promise(resolve => {
      try {
        const tx = this.db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror    = () => resolve(false);
      } catch (e) { console.error('DB add error:', e); resolve(false); }
    });
  },

  async getAllRecords(storeName) {
    if (!this.db) return [];
    return new Promise(resolve => {
      try {
        const tx  = this.db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror   = () => resolve([]);
      } catch (e) { console.error('DB get error:', e); resolve([]); }
    });
  },

  async deleteRecord(storeName, key) {
    if (!this.db) return false;
    return new Promise(resolve => {
      try {
        const tx = this.db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror    = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
};

'use strict';
/**
 * Движок: те же файлы js/*.js, что и в браузере, запускаются в изолированном контексте Node (vm).
 * Поэтому сервер считает таймеры, остаток прутка, отчёты, смены и CSV ровно так же, как приложение —
 * без второй копии логики. Всё, что связано с экраном, подменено пустыми функциями.
 */
const vm = require('vm'), fs = require('fs'), path = require('path');

const JS_DIR = path.join(__dirname, '..', '..', 'js');
const FILES = ['state', 'auth', 'machines', 'tabel', 'events', 'stock', 'reports', 'telegram'];
const TG_BASE = (process.env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/$/, '');

function createEngine({ cfg, tg, ls, hooks }) {
  const noop = () => {};
  const sb = {
    console, Date, Math, JSON, Promise, Set, Map, Array, Object, String, Number, Boolean, Intl, RegExp, Error, TypeError,
    parseInt, parseFloat, isFinite, isNaN, encodeURIComponent, decodeURIComponent, FormData, Blob, URL,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, confirm: () => true, alert: noop, navigator: {},
    localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } },
    document: { getElementById: id => (id === 'tg-warn' ? { value: String(sb.__tgWarn || 5) } : null), querySelectorAll: () => [], querySelector: () => null, addEventListener: noop, body: { classList: { toggle: noop, add: noop, remove: noop } } },
    fetch: (u, o) => fetch(String(u).replace('https://api.telegram.org', TG_BASE), o),
    __tgWarn: 5,
  };
  sb.window = sb;
  vm.createContext(sb);
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(JS_DIR, f + '.js'), 'utf8'), sb, { filename: f + '.js' });

  const run = code => vm.runInContext(code, sb);

  // ── что на сервере не нужно или делается иначе ──
  Object.assign(sb, {
    renderMachine: noop, render: noop, renderStats: noop, renderFloor: noop, renderTabel: noop, renderShiftBadge: noop, renderDefectsList: noop,
    renderNavBar: noop, applyRoleUI: noop, showNotif: noop, playBeep: noop, saveState: async () => {},
    tgToken: () => cfg.tgToken, tgChatId: () => cfg.tgChat,
    tgSend: async (text, pm = 'HTML', chat = '') => {
      const to = chat || cfg.tgChat;
      if (!cfg.tgToken || !to) return false;
      const ok = await tg.sendMessage(to, text, pm);
      // личное сообщение не дошло (человек не нажимал /start у бота) — дублируем в общий чат
      if (!ok && chat && String(chat) !== String(cfg.tgChat) && cfg.tgChat) return tg.sendMessage(cfg.tgChat, '⚠️ <i>личное сообщение не доставлено</i>\n' + text, pm);
      return ok;
    },
    tgSendDocument: async (filename, content, caption, mime = 'text/csv', chat = '') => {
      const to = chat || cfg.tgChat;
      return cfg.tgToken && to ? tg.sendDocument(to, filename, content, caption, mime) : false;
    },
  });
  ls.cnc_device = '-';                          // на сервере отправитель один — метка устройства не нужна
  sb.__hooks = hooks;
  run(`dbManager.addRecord = (store, rec) => { __hooks.onRecord(store, rec); return Promise.resolve(); };
       dbManager.deleteRecord = (store, id) => { __hooks.onDelete(store, id); return Promise.resolve(); };`);

  const api = {
    run,
    sandbox: sb,
    syncConfig() { ls.cnc_sheets = JSON.stringify({ url: cfg.sheetsUrl || '', secret: cfg.sheetsSecret || '' }); },
    setRecords(r) { sb.__r = r; run('events = __r.events; history = __r.history; defects = __r.defects;'); },
    addRecords(store, recs) {
      if (!recs.length) return; sb.__r = recs;
      run(store === 'events' ? 'events.push(...__r); events.sort((a, b) => a.ts - b.ts);' : `${store}.unshift(...__r);`);
    },
    removeRecords(store, ids) { sb.__ids = new Set(ids); run(`${store} = ${store}.filter(r => !__ids.has(String(r.id)));`); },
    applyState(st) {
      sb.__st = st;
      run('machines = __st.machines || []; if (__st.counter) counter = __st.counter;');
      if (st.tabel) { ls.cnc_tabel = JSON.stringify(st.tabel); run('tb = null; tbLoad();'); }
      if (st.users) ls.cnc_users = JSON.stringify(st.users);
      if (st.tgNotif) ls.cnc_tg_notif = JSON.stringify(st.tgNotif);
      if (st.tgWarn) sb.__tgWarn = parseInt(st.tgWarn, 10) || 5;
    },
    exportState() {
      return JSON.parse(run(`JSON.stringify({ machines, counter, tabel: (tbEnsure(), tb),
        users: JSON.parse(localStorage.getItem('cnc_users') || 'null'), tgNotif: getTgNotifSettings(), tgWarn: ${JSON.stringify(sb.__tgWarn)} })`));
    },
    // отпечаток состояния без remainSec (оно считается из endTime и меняется каждую секунду)
    signature() { return run(`JSON.stringify([machines.map(m => Object.assign({}, m, { remainSec: 0 })), counter])`); },
  };
  return api;
}

module.exports = { createEngine };

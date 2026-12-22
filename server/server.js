'use strict';
/**
 * CNC Plus WPA — сервер (Node.js ≥ 18, без внешних зависимостей).
 * Раздаёт приложение, синхронизирует данные между устройствами и круглосуточно делает то, что нельзя
 * доверить открытой вкладке: ведёт таймеры, шлёт сообщения и отчёты в Telegram (один отправитель),
 * предупреждает о прутке, принимает команды бота и обновляет Google-таблицу.
 */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { loadConfig, saveConfig, DATA_DIR } = require('./lib/config');

const cfg = loadConfig();
// Границы смен считаются по времени цеха. На Windows берём часовой пояс системы (он у ПК и так местный);
// на Android (Termux) системный пояс бывает UTC — поэтому задаём его из настроек.
const useSystemTz = process.platform === 'win32';
if (cfg.timezone && !useSystemTz) process.env.TZ = cfg.timezone;

const { Store, STORES } = require('./lib/store');
const { createTelegram } = require('./lib/telegram');
const { createEngine } = require('./lib/engine');
const PKG = require('./package.json');
const ROOT = path.join(__dirname, '..');

const store = new Store(DATA_DIR);
const tg = createTelegram(() => cfg.tgToken);
const engine = createEngine({
  cfg, tg, ls: store.ls,
  hooks: { onRecord: (s, r) => store.putRecords(s, [r]), onDelete: (s, id) => store.deleteRecords([{ store: s, id }]) },
});
engine.syncConfig();
engine.setRecords({
  events:  store.all('events').sort((a, b) => a.ts - b.ts),
  history: store.all('history').sort((a, b) => Date.parse(b.finishedAt || 0) - Date.parse(a.finishedAt || 0)),
  defects: store.all('defects').sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)),
});
if (store.state) engine.applyState(store.state);
let lastSig = engine.signature();

// ─── HTTP ────────────────────────────────────────────────────────────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const PUBLIC = new Set(['index.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'icons']);

const send = (res, code, body, headers = {}) => { res.writeHead(code, headers); res.end(body); };
const json = (res, obj, code = 200) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });

function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const readJson = async req => { const t = await readBody(req); return t ? JSON.parse(t) : {}; };

function authOk(req, url) {
  const k = String(req.headers['x-key'] || url.searchParams.get('key') || '');
  const a = Buffer.from(k), b = Buffer.from(cfg.key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function applyIncomingState(st) {
  engine.applyState(st);
  lastSig = engine.signature();
  return store.setState(engine.exportState());
}

// Состояние по-прежнему передаётся одним запросом, но станки в нём являются
// независимыми ресурсами. Так два устройства могут одновременно менять разные
// станки. Один и тот же станок принимается только при совпадении его версии.
function mergeIncomingState(st, bases) {
  const current = store.state || engine.exportState();
  const incoming = st || {};
  const currentMachines = new Map((current.machines || []).map(m => [String(m.id), m]));
  const conflicts = [];
  for (const patch of incoming.machinePatches || []) {
    if (!patch || patch.id == null) continue;
    const id = String(patch.id), expected = Number((bases || {})[id] || 0), actual = Number(store.machineVersions[id] || 0);
    if (expected !== actual) { conflicts.push(id); continue; }
    currentMachines.set(id, patch);
  }
  for (const rawId of incoming.machineDeletes || []) {
    const id = String(rawId), expected = Number((bases || {})[id] || 0), actual = Number(store.machineVersions[id] || 0);
    if (expected !== actual) { conflicts.push(id); continue; }
    currentMachines.delete(id);
  }
  const merged = Object.assign({}, current, { machines: [...currentMachines.values()] });
  return { state: merged, conflicts };
}

const maskCfg = () => ({ tg: !!(cfg.tgToken && cfg.tgChat), tgChat: cfg.tgChat, sheets: !!cfg.sheetsUrl, sheetsUrl: cfg.sheetsUrl ? '…' + cfg.sheetsUrl.slice(-18) : '', timezone: cfg.timezone, time: Date.now() });

async function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/ping') return json(res, { ok: true, server: 'cnc-plus-wpa', version: PKG.version, needKey: true, time: Date.now() });
  if (!authOk(req, url)) return json(res, { ok: false, error: 'unauthorized' }, 401);

  if (p === '/api/config' && req.method === 'GET') return json(res, { ok: true, ...maskCfg() });
  if (p === '/api/config' && req.method === 'POST') {
    const b = await readJson(req);
    for (const k of ['tgToken', 'tgChat', 'sheetsUrl', 'sheetsSecret']) if (typeof b[k] === 'string' && (b[k] !== '' || k !== 'tgToken')) cfg[k] = b[k].trim();
    saveConfig(cfg); engine.syncConfig();
    return json(res, { ok: true, ...maskCfg() });
  }

  if (p === '/api/changes' && req.method === 'GET') {
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0, sv = parseInt(url.searchParams.get('sv') || '0', 10) || 0;
    const d = store.changesSince(since);
    const out = { ok: true, seq: d.seq, full: d.full, records: d.records, deleted: d.deleted, stateVersion: store.stateVersion, machineVersions: store.machineVersions };
    if (store.state && store.stateVersion > sv) out.state = store.state;
    return json(res, out);
  }

  if (p === '/api/push' && req.method === 'POST') {
    const b = await readJson(req);
    let conflict = false, machineConflicts = [];
    if (b.state) {
      if (Array.isArray(b.state.machinePatches)) {
        if (store.stateVersion === 0) applyIncomingState(Object.assign({}, b.state, { machines: b.state.machines || b.state.machinePatches }));
        else {
          const operations = b.state.machinePatches.length + (b.state.machineDeletes || []).length;
          if (!operations) {
            // Табель и прочие общие настройки пока используют прежнюю защиту общей версии.
            if (b.baseVersion === store.stateVersion) applyIncomingState(b.state);
            else conflict = true;
          } else {
            const merged = mergeIncomingState(b.state, b.machineBaseVersions);
            machineConflicts = merged.conflicts;
            // Изменение другого станка не является конфликтом для этого запроса.
            conflict = machineConflicts.length > 0;
            if (machineConflicts.length < operations) applyIncomingState(merged.state);
          }
        }
      } else if (store.stateVersion === 0 || b.baseVersion === store.stateVersion) applyIncomingState(b.state);
      else conflict = true;                         // старый клиент: сохраняем прежнюю защиту целого состояния
    }
    for (const s of STORES) engine.addRecords(s, store.putRecords(s, (b.records || {})[s]));
    const dels = store.deleteRecords(b.deleted);
    for (const s of STORES) { const ids = dels.filter(d => d.store === s).map(d => String(d.id)); if (ids.length) engine.removeRecords(s, ids); }
    return json(res, { ok: true, conflict, machineConflicts, stateVersion: store.stateVersion, machineVersions: store.machineVersions, seq: store.seq });
  }

  if (p === '/api/tg/message' && req.method === 'POST') {
    const b = await readJson(req);
    return json(res, { ok: await engine.sandbox.tgSend(String(b.text || ''), b.parseMode || 'HTML', b.chatId || '') });
  }
  if (p === '/api/tg/document' && req.method === 'POST') {
    const b = await readJson(req);
    return json(res, { ok: await engine.sandbox.tgSendDocument(String(b.filename || 'file.csv'), String(b.content || ''), b.caption || '', b.mime || 'text/csv', b.chatId || '') });
  }
  if (p === '/api/sheets/push' && req.method === 'POST') {
    const ok = await engine.run("pushSheets('live', computeReport(reportWindow('shift')))");
    return json(res, { ok: !!ok });
  }
  if (p === '/api/backup' && req.method === 'GET') {
    return send(res, 200, engine.run('buildBackupJson()'), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="cnc-backup.json"' });
  }
  if (p === '/api/export/report.csv' && req.method === 'GET') {
    const preset = (url.searchParams.get('preset') || 'shift').replace(/[^\w]/g, '');
    return send(res, 200, engine.run(`buildReportCsv(computeReport(reportWindow('${preset}')), { live: ${url.searchParams.get('live') === '1'} })`),
      { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="report_${preset}.csv"` });
  }
  return json(res, { ok: false, error: 'not found' }, 404);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  if (!PUBLIC.has(rel.split('/')[0])) return send(res, 404, 'Not found');
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');
  // проверяем уже нормализованный путь: /js/..%2Fdata%2Fconfig.json не должен выйти из публичных папок
  if (!PUBLIC.has(path.relative(ROOT, file).split(path.sep)[0])) return send(res, 404, 'Not found');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(file).toLowerCase();
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' || rel === 'sw.js' ? 'no-cache' : 'public, max-age=300' });
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'x-key, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    console.error('[http]', e.message);
    if (!res.headersSent) json(res, { ok: false, error: String(e.message || e) }, 500);
  }
});

// ─── Фоновые задачи ──────────────────────────────────────────────────────────
let busy = false;
async function tick() {
  if (busy || !store.state) return;
  busy = true;
  try {
    engine.run('tickTimers()');                      // конец партий, предупреждения о прутке
    const sig = engine.signature();
    if (sig !== lastSig) { lastSig = sig; store.setState(engine.exportState()); }
    await engine.run('shiftWatcherTick()');          // смена закончилась: итоги, CSV, резервная копия, таблица
    store.touch();
  } catch (e) { console.error('[tick]', e); } finally { busy = false; }
}

let polling = false;
async function poll() {
  if (polling || !cfg.tgToken || !store.state) return;
  polling = true;
  try {
    await engine.run('pollTelegramUpdates()');       // команды бота: /status /scrap /salary /id …
    const sig = engine.signature();
    if (sig !== lastSig) { lastSig = sig; store.setState(engine.exportState()); }
    store.touch();
  } catch (e) { console.error('[poll]', e); } finally { polling = false; }
}

async function liveSheets() {
  if (!cfg.sheetsUrl || !store.state) return;
  try { await engine.run("pushSheets('live', computeReport(reportWindow('shift')))"); } catch (e) { console.error('[sheets]', e.message); }
}

async function autoStatus() {
  if (!store.state || !cfg.tgToken) return;
  try {
    const s = engine.run('getTgNotifSettings()');
    const last = parseInt(store.ls.cnc_status_last || '0', 10);
    if (s.statusAuto && Date.now() - last >= (s.statusInterval || 60) * 60000) { store.ls.cnc_status_last = String(Date.now()); await engine.run('sendStatusReport(true)'); }
  } catch (e) { console.error('[status]', e.message); }
}

const timers = [setInterval(tick, 1000), setInterval(poll, 4000), setInterval(autoStatus, 60000),
  setInterval(liveSheets, Math.max(1, cfg.liveSheetsMin) * 60000)];
setTimeout(liveSheets, 20000);

function shutdown() { timers.forEach(clearInterval); store.dirty = true; store.save(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

server.listen(cfg.port, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`\nCNC Plus WPA — сервер v${PKG.version} запущен (часовой пояс: ${useSystemTz ? 'системный (Windows)' : (process.env.TZ || 'системный')})`);
  console.log(`  Откройте на телефоне / планшете: ${ips.map(ip => `http://${ip}:${cfg.port}`).join('  ') || `http://localhost:${cfg.port}`}`);
  console.log(`  Ключ доступа (введите один раз в «Настройки → Сервер»): ${cfg.key}`);
  console.log(`  Данные: ${DATA_DIR}\n`);
});

module.exports = { server, engine, store, cfg };   // для автотестов

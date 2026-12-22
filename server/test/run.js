'use strict';
// Автотест сервера: поддельные Telegram и Google (Apps Script) на локальных портах, без интернета.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cnc-test-'));
const tgLog = [], sheetLog = []; let updates = [];

function listen(handler) { return new Promise(res => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); }); }
const body = req => new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c).toString('utf8'))); });

(async () => {
  const mockTg = await listen(async (req, res) => {
    const m = /\/bot[^/]+\/(\w+)/.exec(req.url), method = m && m[1], raw = await body(req);
    if (method === 'getUpdates') { const u = updates; updates = []; res.end(JSON.stringify({ ok: true, result: u })); return; }
    if (method === 'sendMessage') { const j = JSON.parse(raw); tgLog.push({ method, chat: String(j.chat_id), text: j.text }); }
    else if (method === 'sendDocument') tgLog.push({ method, chat: (/name="chat_id"\r\n\r\n([^\r]+)/.exec(raw) || [])[1], file: (/filename="([^"]+)"/.exec(raw) || [])[1], caption: (/name="caption"\r\n\r\n([^\r]+)/.exec(raw) || [])[1], raw });
    res.end(JSON.stringify({ ok: true, result: {} }));
  });
  const mockGs = await listen(async (req, res) => { sheetLog.push(JSON.parse(await body(req))); res.end('{"ok":true}'); });

  const port = 18000 + Math.floor(Math.random() * 1000), KEY = 'testkey123';
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ port, key: KEY, timezone: 'Europe/Kyiv', tgToken: 'TOKEN', tgChat: '-100',
    sheetsUrl: `http://127.0.0.1:${mockGs.address().port}/exec`, sheetsSecret: 'sec', liveSheetsMin: 60 }));
  process.env.CNC_DATA = tmp; process.env.PORT = String(port); process.env.TELEGRAM_API = `http://127.0.0.1:${mockTg.address().port}`;
  const { engine, store, server } = require('../server.js');
  await sleep(300);

  const api = async (p, opt = {}, key = KEY) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { ...opt, headers: { 'Content-Type': 'application/json', 'x-key': key, ...(opt.headers || {}) } }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const ok = (cond, msg) => { assert.ok(cond, msg); console.log('  ✓', msg); };

  console.log('Авторизация');
  ok((await api('/api/ping', {}, '')).json.server === 'cnc-plus-wpa', 'ping доступен без ключа');
  ok((await api('/api/config', {}, 'bad')).status === 401, 'API без верного ключа → 401');
  const page = await fetch(`http://127.0.0.1:${port}/`); ok(page.status === 200 && (await page.text()).includes('CNC Plus WPA'), 'приложение раздаётся с сервера');
  ok((await fetch(`http://127.0.0.1:${port}/data/config.json`)).status === 404, 'конфиг с ключами по HTTP недоступен');

  console.log('Синхронизация состояния');
  // собираем состояние тем же кодом, что и в приложении
  const machines = JSON.parse(engine.run(`JSON.stringify((() => {
    const a = machineFactory(1), b = machineFactory(2), c = machineFactory(3);
    a.name = 'Станок №1'; b.name = 'Станок №2'; c.name = 'Станок №3';
    const now = Date.now();
    // №1: идёт серия 3 шт., закончится через ~3 с
    Object.assign(a, { running: true, isPaused: false, qty: '3', min: '0', sec: '1', totalSec: 3, remainSec: 3, startedAt: new Date(now).toISOString(), endTime: now + 3000, status: 'В РАБОТЕ', statusClass: 'running' });
    // №2: пруток на 6 деталей, идёт серия 100 шт. с циклом 1 с — предупреждение сразу (меньше 15 мин)
    Object.assign(b, { running: true, isPaused: false, qty: '100', min: '0', sec: '1', totalSec: 100, remainSec: 100, startedAt: new Date(now).toISOString(), endTime: now + 100000, status: 'В РАБОТЕ', statusClass: 'running', operatorEmpId: 'emp3' });
    b.stock = Object.assign(stockDefault(), { enabled: true, kind: 'bar', barLen: 300, partLen: 47, cutW: 3, tail: 0, warnMin: 15, autoPause: true });
    // №3: автопауза включена, материала хватало на 3 детали, а по таймеру уже сделано 6 — должен встать на паузу сам
    Object.assign(c, { running: true, isPaused: false, qty: '100', min: '0', sec: '1', totalSec: 100, remainSec: 94, startedAt: new Date(now - 6000).toISOString(), endTime: now + 94000, status: 'В РАБОТЕ', statusClass: 'running', operatorEmpId: 'emp3' });
    c.stock = Object.assign(stockDefault(), { enabled: true, autoPause: true, kind: 'bar', barLen: 150, partLen: 47, cutW: 3, tail: 0, warnMin: 15 });
    return [a, b, c];
  })())`));
  const tabel = JSON.parse(engine.run('JSON.stringify((tbEnsure(), tb))'));
  tabel.employees.find(e => e.id === 'emp3').tgId = '555';
  const state = { machines, counter: 3, tabel, users: null, tgNotif: engine.run('getTgNotifSettings()'), tgWarn: '5' };
  let r = await api('/api/push', { method: 'POST', body: JSON.stringify({ baseVersion: 0, state, records: { events: [], history: [], defects: [] } }) });
  ok(r.json.ok && r.json.stateVersion === 1, 'состояние принято (версия 1)');
  r = await api('/api/push', { method: 'POST', body: JSON.stringify({ baseVersion: 0, state, records: {} }) });
  ok(r.json.conflict === true, 'устаревшая версия → конфликт, состояние не затирается');

  console.log('Слияние изменений по станкам');
  // Два устройства увидели один снимок и почти одновременно изменили разные станки.
  // Общая версия у второго уже устареет, но версия его станка останется актуальной.
  const beforeMerge = (await api('/api/changes?since=0&sv=0')).json;
  const baseVersion = beforeMerge.stateVersion, baseMachines = beforeMerge.state.machines;
  const a1 = Object.assign({}, baseMachines.find(m => m.id === 1), { name: 'Станок №1 — А' });
  const b2 = Object.assign({}, baseMachines.find(m => m.id === 2), { name: 'Станок №2 — Б' });
  r = await api('/api/push', { method: 'POST', body: JSON.stringify({ baseVersion, machineBaseVersions: beforeMerge.machineVersions,
    state: { machines: baseMachines, machinePatches: [a1], machineDeletes: [] }, records: {} }) });
  ok(!r.json.conflict, 'первая правка станка принята');
  r = await api('/api/push', { method: 'POST', body: JSON.stringify({ baseVersion, machineBaseVersions: beforeMerge.machineVersions,
    state: { machines: baseMachines, machinePatches: [b2], machineDeletes: [] }, records: {} }) });
  ok(!r.json.conflict, 'одновременная правка другого станка объединена без потери');
  let mergedState = (await api('/api/changes?since=0&sv=0')).json.state;
  ok(mergedState.machines.find(m => m.id === 1).name.endsWith('А') && mergedState.machines.find(m => m.id === 2).name.endsWith('Б'), 'оба изменения присутствуют в общем состоянии');
  const stale1 = Object.assign({}, a1, { name: 'Устаревшая правка' });
  r = await api('/api/push', { method: 'POST', body: JSON.stringify({ baseVersion, machineBaseVersions: beforeMerge.machineVersions,
    state: { machines: baseMachines, machinePatches: [stale1], machineDeletes: [] }, records: {} }) });
  ok(r.json.conflict && r.json.machineConflicts.includes('1'), 'конфликт того же станка не перезаписывает новое состояние молча');

  console.log('Записи без дублей');
  const ev = { id: 'x1', ts: Date.now() - 1000, machineId: 1, machineName: 'Станок №1', type: 'note', text: 'проба', op: '', opId: '', shiftKey: 'k', data: {} };
  await api('/api/push', { method: 'POST', body: JSON.stringify({ records: { events: [ev] } }) });
  await api('/api/push', { method: 'POST', body: JSON.stringify({ records: { events: [ev] } }) });
  ok(store.all('events').filter(e => e.id === 'x1').length === 1, 'то же событие, присланное дважды, хранится один раз');

  console.log('Фоновые задачи сервера (ждём ~6 с)');
  await sleep(6500);
  ok(tgLog.some(m => m.method === 'sendMessage' && m.chat === '-100' && /завершил обработку/.test(m.text)), 'конец партии: сообщение в общий чат');
  ok(store.all('history').some(h => h.id.endsWith('_1')), 'конец партии: запись в журнал');
  ok(store.all('events').some(e => e.id.startsWith('finish_1_')), 'конец партии: событие с постоянным id (устройство и сервер не создадут дубль)');
  ok(tgLog.some(m => m.method === 'sendMessage' && m.chat === '555' && /пруток закончится/.test(m.text)), 'предупреждение о прутке пришло ЛИЧНО оператору (ID 555), не в общий чат');
  ok(!tgLog.some(m => m.chat === '-100' && /пруток закончится/.test(m.text)), '…и не продублировано в общий чат');
  const ch = (await api('/api/changes?since=0&sv=0')).json;
  ok(ch.state && ch.state.machines.find(m => m.id === 1).status === 'ЗАВЕРШЕНО', 'клиенты получат обновлённое состояние: станок №1 завершён');

  console.log('Автопауза по материалу');
  const m3 = ch.state.machines.find(m => m.id === 3), m2 = ch.state.machines.find(m => m.id === 2);
  ok(m3.isPaused === true && m3.stockPaused === true && m3.status === 'ПАУЗА', 'материал закончился → станок №3 сам встал на паузу (на сервере)');
  const apEv = store.all('events').filter(e => e.type === 'pause' && e.machineId === 3);
  ok(apEv.length === 1 && apEv[0].data.auto === 'stock' && /^autopause_3_/.test(apEv[0].id) && /автопауза/i.test(apEv[0].data.reason), 'одно событие автопаузы с признаком «по материалу» и общим id (без дублей за 6 с тиков)');
  ok(tgLog.some(x => x.method === 'sendMessage' && x.chat === '555' && /поставлен на паузу автоматически/.test(x.text)), 'оператор получил личное сообщение: станок на автопаузе, замените пруток');
  ok(m2.running === true && m2.isPaused === false, 'автопауза выключена → станок №2 при исчерпании прутка продолжает идти, как раньше');
  const csvAuto = await (await fetch(`http://127.0.0.1:${port}/api/export/report.csv?preset=shift&key=${KEY}`)).text();
  ok(/Автопауз по материалу, шт\.;1/.test(csvAuto) && /ПРОСТОИ ИЗ-ЗА МАТЕРИАЛА/.test(csvAuto), 'в отчёте учтена автопауза (сводка и отдельный раздел CSV)');

  await sleep(2600);
  console.log('Автопауза при окончании прутка (приложение закрыто)');
  const st = (await api('/api/changes?since=0&sv=0')).json;
  const mb = st.state.machines.find(m => m.id === 2);
  ok(mb.isPaused === true && mb.stockPaused === true, 'станок №2 сам встал на паузу, когда пруток закончился');
  ok(store.all('events').some(e => e.machineId === 2 && e.type === 'pause' && e.data && e.data.auto === 'stock' && e.id.startsWith('autopause_2_')), 'событие автопаузы записано (с постоянным id)');
  ok(tgLog.some(m => m.chat === '555' && /пауза.*автоматически|автоматически/.test(m.text || '') && /исчерпан/.test(m.text || '')), 'оператор получил личное сообщение: пруток исчерпан, станок на паузе');
  ok(!tgLog.some(m => /на паузе\n/.test(m.text || '') && /Причина/.test(m.text || '') && /Станок №2/.test(m.text || '')), 'общее сообщение «Станок на паузе» не продублировано');

  console.log('Конец смены');
  tgLog.length = 0; sheetLog.length = 0;
  store.ls.cnc_shift_key = engine.run('prevShift(shiftInfoAt(Date.now())).key');
  await sleep(2600);
  ok(tgLog.some(m => /ИТОГИ СМЕНЫ/.test(m.text || '')), 'итоги смены — текстом');
  const csv = tgLog.find(m => m.file && /^smena_.*\.csv$/.test(m.file));
  ok(csv && !/_УСТР-/.test(csv.file), 'CSV смены — файлом, без метки устройства (отправитель один)');
  ok(tgLog.some(m => m.file && /^backup_.*\.json$/.test(m.file)), 'резервная копия JSON — вместе с CSV');
  ok(sheetLog.some(p => p.type === 'shift' && /СВОДКА/.test(p.csv) && p.secret === 'sec'), 'строка смены ушла в Google-таблицу');
  ok(tgLog.some(m => /НАЧАЛО СМЕНЫ/.test(m.text || '')), 'сообщение о начале новой смены');

  console.log('Команды бота');
  tgLog.length = 0;
  updates = [{ update_id: 1, message: { chat: { id: 777 }, text: '/id' } }, { update_id: 2, message: { chat: { id: 777 }, text: '/status' } }, { update_id: 3, message: { chat: { id: -100 }, text: '/status' } }];
  await sleep(4800);
  ok(tgLog.some(m => m.chat === '777' && /Ваш Telegram ID: <code>777/.test(m.text)), '/id отвечает любому — человек узнаёт свой ID');
  ok(!tgLog.some(m => m.chat === '777' && /СТАТУС|станк/i.test(m.text) && !/ID/.test(m.text)), 'посторонний чат не получает данные цеха (/status игнорируется)');
  ok(tgLog.some(m => m.chat === '-100' && /станк/i.test(m.text)), '/status из настроенного чата работает');

  console.log('Кнопки бота');
  const buttons = [['🌅 Начать смену', /НАЧАЛО СМЕНЫ/], ['🔄 Сдать смену', /СДАЧА СМЕНЫ/], ['⏸️ Пауза станков', /На паузе|Нет работающих/],
    ['▶️ Старт станков', /Продолжили|Не запущены|Нет станков/], ['📊 Отчёт', /станк/i], ['💵 Фин. отчёт', /ЗАРПЛАТН/], ['❌ Брак', /брак/i], ['❓ Помощь', /Доступные команды/]];
  let uid = 10;
  for (const [btn, expect] of buttons) {
    tgLog.length = 0;
    updates = [{ update_id: uid++, message: { chat: { id: -100 }, text: btn } }];
    await sleep(4800);
    ok(tgLog.some(m => m.chat === '-100' && expect.test(m.text)), 'кнопка «' + btn + '» отвечает');
  }

  console.log('Прокси и выгрузки');
  tgLog.length = 0;
  r = await api('/api/tg/message', { method: 'POST', body: JSON.stringify({ text: 'проба', chatId: '' }) });
  ok(r.json.ok && tgLog.some(m => m.text === 'проба'), 'приложение отправляет сообщения через сервер');
  const csvRes = await fetch(`http://127.0.0.1:${port}/api/export/report.csv?preset=shift&live=1&key=${KEY}`);
  ok((await csvRes.text()).includes('ТЕКУЩЕЕ СОСТОЯНИЕ СТАНКОВ'), 'CSV-отчёт по цеху доступен по ссылке с ключом');
  r = await api('/api/config'); ok(r.json.tg === true && !JSON.stringify(r.json).includes('TOKEN'), 'токен бота наружу не отдаётся');

  store.dirty = true; store.save();
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'db.json'), 'utf8'));
  ok(saved.stateVersion >= 2 && saved.records.events.length > 0, 'данные сохранены на диск');
  console.log('\nВсе проверки сервера пройдены');
  process.exit(0);
})().catch(e => { console.error('\n✗ ПРОВАЛ:', e.message); process.exit(1); });

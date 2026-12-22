/**
 * CNC Plus WPA — приёмник данных для Google-таблицы.
 *
 * Как подключить (5 минут, бесплатно):
 *  1. Создайте новую Google-таблицу → «Расширения» → «Apps Script».
 *  2. Вставьте весь этот файл вместо содержимого Code.gs и сохраните.
 *  3. Слева «Настройки проекта» → «Свойства скрипта» → добавьте свойство SECRET со своим секретным словом.
 *  4. Вверху выберите функцию setup и нажмите «Выполнить» (разрешите доступ к таблице) — создадутся листы.
 *  5. «Начать развёртывание» → «Новое развёртывание» → тип «Веб-приложение»:
 *        Выполнять от имени: Я;  Доступ: Все (у кого есть ссылка).
 *     Скопируйте адрес веб-приложения (…/exec).
 *  6. В CNC Plus WPA: «Настройки → Google-таблица цеха» — вставьте адрес и то же секретное слово.
 *
 * Данные берутся из тех же CSV-отчётов, что уходят в Telegram: приложение или сервер присылают CSV,
 * скрипт разбирает его по разделам и раскладывает по листам.
 *   «Сейчас»            — состояние цеха, обновляется каждые несколько минут (станки, операторы, простои, графики);
 *   «Смены»             — по строке на смену (выпуск, брак, работа, простои, загрузка, прутки);
 *   «По станкам (смены)»— те же показатели в разрезе станков;
 *   «Простои»           — причины простоев по сменам;
 *   «События»           — журнал событий (запуск, пауза, замена прутка…);
 *   «Дашборд»           — графики по сменам.
 */

var SHEETS = {
  now: 'Сейчас', shifts: 'Смены', byMachine: 'По станкам (смены)', downtime: 'Простои', events: 'События', dash: 'Дашборд'
};
var HEAD = {
  shifts:    ['Смена (ключ)', 'Период', 'Выпуск, шт.', 'Брак, шт.', 'Брак, %', 'Работа, мин', 'Простои, мин', 'Загрузка парка, %', 'Замен прутка', 'Расход прутка, м', 'Получено', 'Автопауз по материалу', 'Ожидание материала, мин'],
  byMachine: ['Смена (ключ)', 'Станок', 'Оператор(ы)', 'Деталей', 'Работа, мин', 'Пауза, мин', 'Загрузка, %', 'Брак, шт.', 'Замен прутка', 'Расход прутка, м'],
  downtime:  ['Смена (ключ)', 'Причина', 'Минут'],
  events:    ['Время', 'Станок', 'Тип', 'Событие', 'Оператор', 'Смена', 'ключ'],
};

// ─── Приём ──────────────────────────────────────────────────────────────────
function doGet() { return json_({ ok: true, app: 'CNC Plus WPA', hint: 'Приёмник работает. Отправляйте данные методом POST.' }); }

function doPost(e) {
  try {
    var p = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || p.secret !== secret) return json_({ ok: false, error: 'bad secret' });
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var rep = parseReport_(p.csv);
    if (p.type === 'live') writeLive_(ss, rep, p);
    else if (p.type === 'shift') { appendShift_(ss, rep, p); rebuildDashboard_(ss); }
    else return json_({ ok: false, error: 'unknown type' });
    return json_({ ok: true });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ─── Разбор CSV отчёта: блоки разделены пустой строкой, у блока — заголовок раздела и строка шапки ───
function parseCsv_(text) { return Utilities.parseCsv(String(text).replace(/^\uFEFF/, ''), ';'); }

function splitReport_(rows) {
  var blocks = [], cur = [];
  rows.forEach(function (r) {
    var empty = r.every(function (c) { return String(c).trim() === ''; });
    if (empty) { if (cur.length) { blocks.push(cur); cur = []; } } else cur.push(r);
  });
  if (cur.length) blocks.push(cur);
  var out = { meta: blocks.length ? blocks[0] : [], sections: {}, order: [] };
  blocks.slice(1).forEach(function (b) {
    var name = String(b[0][0]);
    out.sections[name] = { header: b[1] || [], rows: b.slice(2) };
    out.order.push(name);
  });
  return out;
}
function parseReport_(csv) { return splitReport_(parseCsv_(csv)); }

function num_(v) { return /^-?\d+(,\d+)?$/.test(String(v).trim()) ? parseFloat(String(v).replace(',', '.')) : v; }
function nums_(row) { return row.map(num_); }
function pad_(r, n) { r = r.slice(); while (r.length < n) r.push(''); return r.slice(0, n); }
function metaPeriod_(rep) {
  var r = rep.meta.filter(function (x) { return x[0] === 'Период'; })[0];
  return r ? r[1] + ' — ' + r[2] : '';
}
function kv_(rep, name) {
  var o = {}, s = rep.sections[name];
  if (s) s.rows.forEach(function (r) { o[r[0]] = num_(r[1]); });
  return o;
}

// ─── Лист «Сейчас» ──────────────────────────────────────────────────────────
function sheet_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name); }

function writeLive_(ss, rep, p) {
  var sh = sheet_(ss, SHEETS.now);
  sh.clear();
  sh.getCharts().forEach(function (c) { sh.removeChart(c); });
  sh.getRange(1, 1).setValue('Цех — сейчас').setFontSize(16).setFontWeight('bold');
  sh.getRange(2, 1).setValue('Обновлено: ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm:ss') + ' · ' + (p.label || '') + ' · ' + metaPeriod_(rep));
  var row = 4, pos = {};
  var names = ['СВОДКА', 'ТЕКУЩЕЕ СОСТОЯНИЕ СТАНКОВ', 'ПО СТАНКАМ', 'ПО ОПЕРАТОРАМ', 'ПРОСТОИ ПО ПРИЧИНАМ', 'БРАК ПО ПРИЧИНАМ'];
  names.forEach(function (name) {
    var s = rep.sections[name]; if (!s) return;
    sh.getRange(row, 1).setValue(name).setFontWeight('bold').setFontSize(12);
    var cols = s.header.length;
    sh.getRange(row + 1, 1, 1, cols).setValues([s.header]).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
    if (s.rows.length) sh.getRange(row + 2, 1, s.rows.length, cols).setValues(s.rows.map(function (r) { return nums_(pad_(r, cols)); }));
    pos[name] = { head: row + 1, first: row + 2, n: s.rows.length, cols: cols };
    row += s.rows.length + 4;
  });
  var st = pos['ТЕКУЩЕЕ СОСТОЯНИЕ СТАНКОВ'];            // цвет статуса станка
  if (st && st.n) {
    sh.getRange(st.first, 2, st.n, 1).getValues().forEach(function (v, i) {
      var c = String(v[0]) === 'в работе' ? '#c6efce' : String(v[0]) === 'пауза' ? '#ffeb9c' : '#e5e7eb';
      sh.getRange(st.first + i, 2).setBackground(c);
    });
  }
  sh.autoResizeColumns(1, 9);
  var ms = pos['ПО СТАНКАМ'];                          // графики справа
  if (ms && ms.n) {
    sh.insertChart(sh.newChart().asColumnChart().setTitle('Выпуск по станкам, шт.')
      .addRange(sh.getRange(ms.head, 1, ms.n + 1, 1)).addRange(sh.getRange(ms.head, 4, ms.n + 1, 1)).setNumHeaders(1).setPosition(4, 11, 0, 0).build());
    sh.insertChart(sh.newChart().asColumnChart().setStacked().setTitle('Работа и паузы, мин')
      .addRange(sh.getRange(ms.head, 1, ms.n + 1, 1)).addRange(sh.getRange(ms.head, 5, ms.n + 1, 2)).setNumHeaders(1).setPosition(22, 11, 0, 0).build());
  }
  var dt = pos['ПРОСТОИ ПО ПРИЧИНАМ'];
  if (dt && dt.n) {
    sh.insertChart(sh.newChart().asPieChart().setTitle('Причины простоев, мин')
      .addRange(sh.getRange(dt.head, 1, dt.n + 1, 2)).setNumHeaders(1).setPosition(40, 11, 0, 0).build());
  }
}

// ─── Листы «Смены», «По станкам», «Простои», «События» ───────────────────────
function upsertRows_(sh, head, key, rows) {
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');   // шапка обновляется при добавлении столбцов
  sh.setFrozenRows(1);
  var last = sh.getLastRow();
  if (last > 1) {                                       // прежние строки этой смены убираем: повторная отправка не создаёт дублей
    var keys = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = keys.length - 1; i >= 0; i--) if (String(keys[i][0]) === key) sh.deleteRow(i + 2);
  }
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, head.length).setValues(rows);
}

function appendShift_(ss, rep, p) {
  var key = p.key || ('t' + p.end);
  var sum = kv_(rep, 'СВОДКА');
  upsertRows_(sheet_(ss, SHEETS.shifts), HEAD.shifts, key, [[key, metaPeriod_(rep), sum['Выпуск, шт.'], sum['Брак, шт.'], sum['Брак, %'], sum['Время работы, мин'] || sum['Работа, мин'],
    sum['Простои, мин'], sum['Загрузка парка, %'], sum['Замен прутка'], sum['Расход прутка, м'], Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm'),
    sum['Автопауз по материалу, шт.'], sum['Ожидание материала, мин']]]);

  var m = rep.sections['ПО СТАНКАМ'];
  upsertRows_(sheet_(ss, SHEETS.byMachine), HEAD.byMachine, key, m ? m.rows.map(function (r) { return [key].concat(nums_(pad_(r, 9))); }) : []);

  var d = rep.sections['ПРОСТОИ ПО ПРИЧИНАМ'];
  upsertRows_(sheet_(ss, SHEETS.downtime), HEAD.downtime, key, d ? d.rows.map(function (r) { return [key, r[0], num_(r[1])]; }) : []);

  var ev = rep.sections['СОБЫТИЯ'], se = sheet_(ss, SHEETS.events);   // события: только новые (ключ — время|станок|тип|текст)
  if (se.getLastRow() < 1) se.getRange(1, 1, 1, HEAD.events.length).setValues([HEAD.events]).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
  se.setFrozenRows(1);
  if (ev && ev.rows.length) {
    var from = Math.max(2, se.getLastRow() - 3000), have = {};
    if (se.getLastRow() >= from) se.getRange(from, 7, se.getLastRow() - from + 1, 1).getValues().forEach(function (r) { have[r[0]] = 1; });
    var add = [];
    ev.rows.forEach(function (r) {
      var k = [r[0], r[1], r[2], r[3]].join('|');
      if (!have[k]) { add.push(pad_(r, 6).concat([k])); have[k] = 1; }
    });
    if (add.length) se.getRange(se.getLastRow() + 1, 1, add.length, 7).setValues(add);
  }
}

// ─── Дашборд по сменам (последние 30) ───────────────────────────────────────
function rebuildDashboard_(ss) {
  var sh = sheet_(ss, SHEETS.dash), src = ss.getSheetByName(SHEETS.shifts);
  if (!src || src.getLastRow() < 2) return;
  sh.getCharts().forEach(function (c) { sh.removeChart(c); });
  sh.getRange(1, 1).setValue('Цех по сменам (последние 30)').setFontSize(16).setFontWeight('bold');
  var last = src.getLastRow(), first = Math.max(2, last - 29), n = last - first + 1;
  function chart(type, title, cols, row, col, stacked) {
    var b = sh.newChart()[type]().setTitle(title).setPosition(row, col, 0, 0);
    if (stacked) b.setStacked();
    b.addRange(src.getRange(first, 1, n, 1));                         // подписи — ключ смены
    cols.forEach(function (c) { b.addRange(src.getRange(first, c, n, 1)); });
    sh.insertChart(b.build());
  }
  chart('asColumnChart', 'Выпуск и брак, шт.', [3, 4], 3, 1, false);
  chart('asLineChart', 'Загрузка парка, %', [8], 3, 9, false);
  chart('asColumnChart', 'Работа и простои, мин', [6, 7], 21, 1, true);
}

// ─── Первая настройка (запустить один раз вручную) ──────────────────────────
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [SHEETS.now, SHEETS.shifts, SHEETS.byMachine, SHEETS.downtime, SHEETS.events, SHEETS.dash].forEach(function (n) { sheet_(ss, n); });
  [['shifts', SHEETS.shifts], ['byMachine', SHEETS.byMachine], ['downtime', SHEETS.downtime], ['events', SHEETS.events]].forEach(function (x) {
    var sh = sheet_(ss, x[1]);
    if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, HEAD[x[0]].length).setValues([HEAD[x[0]]]).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  });
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  SpreadsheetApp.getUi().alert(secret ? 'Готово. Листы созданы. Теперь разверните как «Веб-приложение» и вставьте адрес в CNC Plus WPA.'
                                      : 'Листы созданы, но свойство SECRET не задано: «Настройки проекта» → «Свойства скрипта» → добавьте SECRET.');
}

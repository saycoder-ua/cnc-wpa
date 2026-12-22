/**
 * telegram.js — Система оповещения Telegram CNC Pro
 * Типы сообщений: начало смены, статус станков, зарплатный отчёт, авария, брак
 */

// ─── Конфиг ───────────────────────────────────────────────────────────────────
function tgToken()  { return (document.getElementById('tg-token')?.value || '').trim(); }
function tgChatId() { return (document.getElementById('tg-chat')?.value  || '').trim(); }
// Режим сервера (sync.js): токен хранится на сервере, время-зависимые сообщения шлёт сервер
const serverMode = () => typeof SYNC !== 'undefined' && !!SYNC.on;
function tgReady() { return serverMode() ? !!(SYNC.cfg && SYNC.cfg.tg) : !!(tgToken() && tgChatId()); }
function tgWarnMin(){ return parseInt(document.getElementById('tg-warn')?.value || '5', 10); }

let _tgCfgTimer = null;
function saveTgSettings() {
  saveState();
  saveTgBadge();
  if (serverMode()) {          // токен хранится только на сервере; в приложении поле очищается
    clearTimeout(_tgCfgTimer);
    _tgCfgTimer = setTimeout(async () => {
      const body = { tgChat: tgChatId() }, t = tgToken();
      if (t) body.tgToken = t;
      if (await syncSaveConfig(body) && t) { document.getElementById('tg-token').value = ''; document.getElementById('tg-token').placeholder = '•••••• сохранён на сервере'; showNotif('✅ Токен сохранён на сервере', 'success'); }
      saveTgBadge();
    }, 900);
  }
}

function saveTgBadge() {
  const badge = document.getElementById('tg-status-badge');
  if (!badge) return;
  const ok = tgReady();
  badge.textContent = ok ? 'НАСТРОЕН' : 'НЕ НАСТРОЕН';
  badge.className   = 'status-badge ' + (ok ? 'running' : '');
}

// ─── Базовая отправка ────────────────────────────────────────────────────────
async function tgSend(text, parseMode = 'HTML', toChat = '') {
  if (serverMode()) return syncTelegram('/api/tg/message', { text, parseMode, chatId: toChat });
  const token  = tgToken();
  const chatId = toChat || tgChatId();
  if (!token || !chatId) { showNotif('❌ Telegram не настроен', 'error'); return false; }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: parseMode, disable_web_page_preview: true })
    });
    const d = await r.json();
    if (!d.ok) {
      console.error('TG error:', d);
      if (toChat && toChat !== tgChatId() && tgChatId()) return tgSend('⚠️ <i>личное сообщение не доставлено</i>\n' + text, parseMode);
      return false;
    }
    return true;
  } catch (e) { console.error('TG send error:', e); return false; }
}

// ─── Утилиты форматирования ───────────────────────────────────────────────────
function tgProgressBar(pct, len = 10) {
  const filled = Math.round((pct / 100) * len);
  return '▓'.repeat(filled) + '░'.repeat(len - filled);
}

function tgNow() {
  const d = new Date();
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function tgDate() {
  const d = new Date();
  const months = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function tgShiftEnd(startHour, durationH) {
  const d = new Date();
  d.setHours(startHour, 0, 0, 0);
  d.setHours(d.getHours() + durationH);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ─── Получить настройки оповещений ───────────────────────────────────────────
function getTgNotifSettings() {
  return JSON.parse(localStorage.getItem('cnc_tg_notif') || 'null') || {
    shiftStart:    true,   // начало смены
    shiftEnd:      true,   // конец смены
    statusAuto:    false,  // автосводка (каждые N минут)
    statusInterval:60,     // минут
    alertWarn:     true,   // предупреждение до окончания
    alertFinish:   true,   // завершение партии
    alertPause:    true,   // пауза станка
    alertDefect:   true,   // брак
    salaryReport:  true,   // зарплатный отчёт
    shiftCsv:      true,   // CSV-отчёт в конце смены
    shiftBackup:   true,   // резервная копия (JSON) в конце смены
    alertStock:    true,   // предупреждение о замене прутка / заготовок
    shiftHour:     7,      // (устарело: границы смен берутся из Табеля)
    shiftDur:      12,
  };
}

function saveTgNotifSettings() {
  const s = {
    shiftStart:    document.getElementById('tgn-shift-start')?.checked  ?? true,
    shiftEnd:      document.getElementById('tgn-shift-end')?.checked    ?? true,
    statusAuto:    document.getElementById('tgn-status-auto')?.checked  ?? false,
    statusInterval:parseInt(document.getElementById('tgn-status-int')?.value || '60'),
    alertWarn:     document.getElementById('tgn-alert-warn')?.checked   ?? true,
    alertFinish:   document.getElementById('tgn-alert-finish')?.checked ?? true,
    alertPause:    document.getElementById('tgn-alert-pause')?.checked  ?? true,
    alertDefect:   document.getElementById('tgn-alert-defect')?.checked ?? true,
    salaryReport:  document.getElementById('tgn-salary')?.checked       ?? true,
    shiftCsv:      document.getElementById('tgn-shift-csv')?.checked    ?? true,
    shiftBackup:   document.getElementById('tgn-shift-backup')?.checked ?? true,
    alertStock:    document.getElementById('tgn-alert-stock')?.checked  ?? true,
    shiftHour:     parseInt(document.getElementById('tgn-shift-hour')?.value || '7'),
    shiftDur:      parseInt(document.getElementById('tgn-shift-dur')?.value  || '12'),
  };
  localStorage.setItem('cnc_tg_notif', JSON.stringify(s));
  if (typeof syncStateChanged === 'function') syncStateChanged();
  restartAutoStatus();
  showNotif('✅ Настройки оповещений сохранены', 'success');
}

function loadTgNotifUI() {
  const s = getTgNotifSettings();
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') el.checked = val;
    else el.value = val;
  };
  set('tgn-shift-start',  s.shiftStart);
  set('tgn-shift-end',    s.shiftEnd);
  set('tgn-status-auto',  s.statusAuto);
  set('tgn-status-int',   s.statusInterval);
  set('tgn-alert-warn',   s.alertWarn);
  set('tgn-alert-finish', s.alertFinish);
  set('tgn-alert-pause',  s.alertPause);
  set('tgn-alert-defect', s.alertDefect);
  set('tgn-salary',       s.salaryReport);
  set('tgn-shift-csv',    s.shiftCsv !== false);
  set('tgn-shift-backup', s.shiftBackup !== false);
  set('tgn-alert-stock',  s.alertStock !== false);
  set('tgn-shift-hour',   s.shiftHour);
  set('tgn-shift-dur',    s.shiftDur);
}

// ─── Автостатус таймер ────────────────────────────────────────────────────────
let _autoStatusTimer = null;

function restartAutoStatus() {
  clearInterval(_autoStatusTimer);
  if (serverMode()) return;
  const s = getTgNotifSettings();
  if (!s.statusAuto || s.statusInterval < 1) return;
  _autoStatusTimer = setInterval(() => {
    sendStatusReport(true); // silent = true
  }, s.statusInterval * 60 * 1000);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 1. НАЧАЛО СМЕНЫ ───────────────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendShiftStartMessage() {
  const sh        = currentShiftSummary();
  const running   = machines.filter(m => tgState(m) === 'running').length;
  const names     = a => a.length ? a.map(e => esc(e.name)).join(', ') : '—';
  const GREETINGS = [
    '🚀 Удачной, безопасной и безаварийной смены!',
    '💪 Хорошей смены! Пусть всё идёт по плану.',
    '⚡ Отличной смены! Ноль брака, максимум деталей.',
  ];
  const greeting = GREETINGS[new Date().getDay() % GREETINGS.length];
  const brig = sh.brigades.length ? `Смена ${sh.brigades.join(' + ')}` : 'Нет смены на линии';

  const text = [
    `🟥 <b>НАЧАЛО СМЕНЫ: ${esc(brig)} · ${sh.kind === 'day' ? 'ДЕНЬ' : 'НОЧЬ'}</b>`,
    `<b>────────────────────────</b>`,
    ``,
    `🕐 Режим смены: <b>${hhmm(sh.info.start)} – ${hhmm(sh.info.end)}</b>`,
    `⚙️ Станков в работе / всего: <b>${running} / ${machines.length}</b>`,
    `👥 На смене: <b>${names(sh.crew)}</b>`,
    ...(sh.admin.length ? [`🏢 Администрация: <b>${names(sh.admin)}</b>`] : []),
    ``,
    `👤 <b>Операторы у станков:</b>`,
    ...machines.map(m => `• ${esc(m.name)} — ${esc(operatorLabel(m))}`),
    ``,
    `<i>${greeting}</i>`,
    ``,
    `<code>${tgNow()}</code>`,
  ].join('\n');

  const ok = await tgSend(text);
  if (ok) showNotif('📤 Начало смены отправлено', 'success');
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 2. ПРОВЕРКА СВЯЗИ / ТЕСТ ──────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function testTelegram() {
  const text = [
    `🤖 <b>ПРОВЕРКА СВЯЗИ: CNC PLUS PRO</b>`,
    `<b>────────────────────────</b>`,
    ``,
    `✅ Интеграция с Telegram успешно настроена!`,
    `🕐 Время теста: <b>${tgNow()}</b>`,
    `🔔 Бот готов к отправке сводок, алертов об авариях, браке и зарплатных отчётов.`,
    ``,
    `<i>Все системы мониторинга ЧПУ активны.</i>`,
    ``,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');

  const ok = await tgSend(text);
  showNotif(ok ? '✅ Тест успешен!' : '❌ Ошибка отправки', ok ? 'success' : 'error');
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 3. СВОДКА СТАТУСА СТАНКОВ ─────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendStatusReport(silent = false) {
  const running = machines.filter(m => tgState(m) === 'running').length;
  const paused  = machines.filter(m => tgState(m) === 'paused').length;
  const idle    = machines.filter(m => tgState(m) === 'idle').length;

  const statusIcon = { running: '🟢', paused: '🟡', idle: '⚪' };
  const statusLabel = { running: 'В РАБОТЕ', paused: 'ПАУЗА', idle: 'ОЖИДАНИЕ' };

  const machineLines = machines.map((m, i) => {
    const st     = tgState(m);
    const icon   = statusIcon[st]  || '⚪';
    const label  = statusLabel[st] || 'ОЖИДАНИЕ';
    const done   = doneParts(m);
    const qty    = parseInt(m.qty   || 1);
    const pct    = Math.min(100, Math.round((done / Math.max(qty, 1)) * 100));
    const bar    = tgProgressBar(pct);
    const name   = esc(m.name || `Станок №${m.id}`);

    let lines = [
      ``,
      `${icon} <b>${i+1}. ${name} [${label}]</b>`,
    ];

    if (st !== 'idle') {
      const remainSec = m.remainSec ?? 0;
      const elapsed   = m.elapsedSec ?? 0;
      const endTime   = remainSec > 0 ? plusShort(remainSec) : '--:--';
      const totalWork = done * secPerPart(m);
      lines.push(
        `   └ Прогресс: [<code>${bar}</code>] ${pct}%`,
        `   └ Выработка: <b>${done} / ${qty} шт.</b>`,
        `   └ Осталось: <code>${formatClock(remainSec)}</code> (из ${fmtDur(totalWork + remainSec)})`,
        `   └ Окончание: <b>${endTime}</b>`,
      );
      const lastPause = (m.pauseLog || [])[(m.pauseLog || []).length - 1];
      if (st === 'paused' && lastPause) {
        lines.push(`   └ ⏸ Причина: <i>${esc(lastPause.reason)}</i>`);
      }
    }
    return lines.join('\n');
  }).join('\n');

  const text = [
    `📊 <b>СВОДКА СТАТУСА СТАНКОВ (CNC PRO)</b>`,
    `🕐 Время: <b>${tgNow()}</b>`,
    `<b>────────────────────────</b>`,
    ``,
    `🔢 В работе: <b>${running}</b>  |  Пауза: <b>${paused}</b>  |  Ожидание: <b>${idle}</b>`,
    machineLines,
    ``,
    `<b>────────────────────────</b>`,
    `<i>CNC Monitoring Pro • Уведомление системы</i>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');

  const ok = await tgSend(text);
  if (!silent) showNotif(ok ? '📊 Сводка отправлена' : '❌ Ошибка', ok ? 'success' : 'error');
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 4. ЗАРПЛАТНЫЙ РАСЧЁТНЫЙ ЛИСТОК ───────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendShiftReportToTelegram() {
  const now = new Date();
  const t = tbMonthTotals(now.getFullYear(), now.getMonth());
  // Личные суммы в чат не отправляем — только итоги по сменам
  const byShift = [1, 2, 3, 4, 5].map(id => {
    const r = t.rows.filter(x => x.emp.shiftId === id);
    return r.length ? `• Смена ${id}: ${r.length} чел., ${r.reduce((a, x) => a + x.s.totalHours, 0)} ч → <b>${tbFmt(r.reduce((a, x) => a + x.s.netPay, 0))} ₴</b>` : null;
  }).filter(Boolean);

  const text = [
    `💵 <b>ЗАРПЛАТНАЯ ВЕДОМОСТЬ (ИТОГИ)</b>`,
    `<b>────────────────────────</b>`,
    ``,
    `📅 Период: <b>${TB_MONTHS[t.m]} ${t.y}</b>`,
    `👥 Сотрудников в табеле: <b>${t.rows.length}</b>`,
    ``,
    `<b>────────────────────────</b>`,
    `🔧 <b>По сменам (к выплате):</b>`,
    ...(byShift.length ? byShift : ['• нет данных']),
    ``,
    `<b>────────────────────────</b>`,
    `⏱ Всего часов: <b>${t.hours} ч</b> (норма на человека: ${tbStandardHours(t.y, t.m)} ч)`,
    `💰 Начислено: <b>${tbFmt(t.gross)} ₴</b>`,
    `🏛 Налоги: <b>${tbFmt(t.tax)} ₴</b>`,
    ``,
    `🏆 <b>ИТОГО К ВЫПЛАТЕ: ${tbFmt(t.net)} ₴</b>`,
    ``,
    `<i>CNC Plus WPA • Табель</i>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');

  const ok = await tgSend(text);
  showNotif(ok ? '💵 Ведомость отправлена' : '❌ Ошибка', ok ? 'success' : 'error');
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 5. ОПОВЕЩЕНИЕ О ЗАВЕРШЕНИИ ПАРТИИ ────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendFinishAlert(machine) {
  const s = getTgNotifSettings();
  if (!s.alertFinish) return;
  const earn = Math.round(n(machine.qty) * (salaryRates?.piece ?? 0) +
               (secPerPart(machine) * n(machine.qty) / 3600) * (salaryRates?.hourly ?? 0));
  const text = [
    `✅ <b>ПАРТИЯ ЗАВЕРШЕНА</b>`,
    ``,
    `⚙️ Станок: <b>${machine.name || 'Станок №' + machine.id}</b>`,
    `📦 Выработка: <b>${machine.done || machine.qty} / ${machine.qty} шт.</b>`,
    `⏱ Время цикла: <b>${machine.min}м ${machine.sec}с/дет.</b>`,
    `💰 Заработано: <b>~${earn} ₴</b>`,
    ``,
    `<i>Готов к новой партии.</i>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');
  await tgSend(text);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 6. ОПОВЕЩЕНИЕ О ПАУЗЕ ─────────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendPauseAlert(machine, reason) {
  const s = getTgNotifSettings();
  if (!s.alertPause) return;
  const text = [
    `⏸ <b>СТАНОК НА ПАУЗЕ</b>`,
    ``,
    `⚙️ Станок: <b>${machine.name || 'Станок №' + machine.id}</b>`,
    `📋 Причина: <b>${reason || 'Не указана'}</b>`,
    `📦 Прогресс: <b>${machine.done || 0} / ${machine.qty} шт.</b>`,
    `🕐 Время: <b>${tgNow()}</b>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');
  await tgSend(text);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 7. ПРЕДУПРЕЖДЕНИЕ ДО ОКОНЧАНИЯ ────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendWarnAlert(machine, minsLeft) {
  const s = getTgNotifSettings();
  if (!s.alertWarn) return;
  const text = [
    `⚠️ <b>СКОРО ЗАВЕРШЕНИЕ ПАРТИИ</b>`,
    ``,
    `⚙️ Станок: <b>${machine.name || 'Станок №' + machine.id}</b>`,
    `⏱ До окончания: <b>${minsLeft} мин.</b>`,
    `📦 Осталось: <b>${(machine.qty || 0) - (machine.done || 0)} шт.</b>`,
    `🕑 Финиш в: <b>${plusShort(minsLeft * 60)}</b>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');
  await tgSend(text);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 8. ОТЧЁТ О БРАКЕ ──────────────────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
async function sendDefectsReportToTelegram() {
  const total = defects.reduce((s, d) => s + n(d.qty || 0), 0);
  const cost  = defects.reduce((s, d) => s + n(d.cost || 0) * n(d.qty || 0), 0);

  const byReason = {};
  defects.forEach(d => {
    const r = d.reason || 'Не указана';
    byReason[r] = (byReason[r] || 0) + n(d.qty || 0);
  });
  const reasonLines = Object.entries(byReason)
    .sort((a,b) => b[1]-a[1])
    .map(([r, q]) => `• ${esc(r)}: <b>${q} шт.</b>`)
    .join('\n');

  const text = [
    `🔴 <b>ОТЧЁТ О БРАКЕ И ОТБРАКОВКЕ</b>`,
    `🕐 <b>${tgDate()} ${tgNow()}</b>`,
    `<b>────────────────────────</b>`,
    ``,
    `📊 Всего брака: <b>${total} шт.</b>`,
    `💸 Убыток: <b>${Math.round(cost).toLocaleString('ru-RU')} ₴</b>`,
    ``,
    `<b>По причинам:</b>`,
    reasonLines || '• Нет данных',
    ``,
    `<i>CNC Monitoring Pro • Учёт брака</i>`,
    `                                        <code>${tgNow()}</code>`,
  ].join('\n');

  const ok = await tgSend(text);
  showNotif(ok ? '🔴 Отчёт о браке отправлен' : '❌ Ошибка', ok ? 'success' : 'error');
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 9. POLLING (входящие команды от бота) ────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
let tgLastUpdateId = parseInt(localStorage.getItem('cnc_tg_offset') || '0', 10);

// Кнопки постоянной клавиатуры бота присылают обычный текст («▶️ Старт станков») — переводим в команды
const TG_BUTTONS = {
  'начать смену': '/shiftstart', 'сдать смену': '/shiftend', 'старт станков': '/resume',
  'пауза станков': '/pauseall', 'отчет': '/status', 'фин. отчет': '/salary', 'брак': '/scrap', 'помощь': '/help',
};
function tgCommand(raw) {
  const t = String(raw || '').toLowerCase().replace(/ё/g, 'е').replace(/^[^a-zа-я\/]+/, '').trim();
  return TG_BUTTONS[t] || t.replace(/^(\/\w+)@\w+$/, '$1');
}

async function tgPauseAll() {
  const list = machines.filter(m => tgState(m) === 'running');
  list.forEach(m => pauseMachineByReason(m.id, '📱 Команда из Telegram', { quiet: true }));
  await tgSend(list.length ? `⏸ На паузе: <b>${list.map(m => esc(m.name)).join(', ')}</b>` : 'ℹ️ Нет работающих станков.');
}

// Продолжает только поставленные на паузу: новую серию с телефона не запускаем, чтобы не исказить выпуск
async function tgResumeAll() {
  const done = [], blocked = [];
  machines.filter(m => tgState(m) === 'paused').forEach(m => {
    resumeTimer(m.id);
    (m.isPaused ? blocked : done).push(esc(m.name));
  });
  const idle = machines.filter(m => tgState(m) === 'idle').map(m => esc(m.name));
  const lines = [];
  if (done.length) lines.push(`▶️ Продолжили: <b>${done.join(', ')}</b>`);
  if (blocked.length) lines.push(`🔩 Сначала отметьте замену материала в приложении: <b>${blocked.join(', ')}</b>`);
  if (idle.length) lines.push(`⚪ Не запущены (старт серии — в приложении): <b>${idle.join(', ')}</b>`);
  await tgSend(lines.join('\n') || 'ℹ️ Нет станков на паузе.');
}

async function pollTelegramUpdates() {
  if (serverMode()) return;      // команды принимает сервер
  const token = tgToken();
  if (!token) return;
  try {
    const r = await fetch(
      `https://api.telegram.org/bot${token}/getUpdates?offset=${tgLastUpdateId + 1}&timeout=2`
    );
    if (!r.ok) return;
    const d = await r.json();
    if (!d.ok || !d.result?.length) return;

    for (const upd of d.result) {
      tgLastUpdateId = upd.update_id;
      const text = tgCommand(upd.message?.text);
      const fromChat = String(upd.message?.chat?.id ?? '');
      // /id и /start отвечают любому: человек узнаёт свой Telegram ID для личных уведомлений
      if (fromChat && fromChat !== tgChatId() && ['/id', '/myid', '/start'].includes(text)) {
        await tgSend(`🆔 Ваш Telegram ID: <code>${fromChat}</code>\nПередайте его администратору — он укажет его в карточке сотрудника, и предупреждения о прутке будут приходить лично вам.`, 'HTML', fromChat);
        continue;
      }
      // Остальные команды — только из настроенного чата (иначе их мог бы отправить любой, кто нашёл бота)
      if (fromChat !== tgChatId()) continue;
      if (!text) continue;
      if (['/id', '/myid'].includes(text)) { await tgSend(`🆔 ID этого чата: <code>${fromChat}</code>`); continue; }

      if (['/status', 'статус', '/статус'].includes(text)) {
        await sendStatusReport(true);
      } else if (text === '/shiftstart') {
        await sendShiftStartMessage();
      } else if (text === '/shiftend') {
        // смены переключаются по табелю сами; кнопка присылает итоги на текущий момент, ничего не обнуляя
        const rep = computeReport(reportWindow('shift'));
        await tgSend(reportText(rep, { title: 'СДАЧА СМЕНЫ' }));
      } else if (text === '/pauseall') {
        await tgPauseAll();
      } else if (text === '/resume') {
        await tgResumeAll();
      } else if (['/pause', '/пауза'].includes(text)) {
        const m = machines.find(m => m.running && !m.isPaused);
        if (m) {
          pauseMachineByReason(m.id, '📱 Команда из Telegram');
          if (!tgAllowed('alertPause')) await tgSend(`⏸ Станок <b>${esc(m.name || 'Станок №'+m.id)}</b> поставлен на паузу.`);
        } else { await tgSend('ℹ️ Нет активных станков для постановки на паузу.'); }
      } else if (['/scrap', '/брак'].includes(text)) {
        await sendDefectsReportToTelegram();
      } else if (['/salary', '/зп', '/зарплата'].includes(text)) {
        await sendShiftReportToTelegram();
      } else if (['/start', '/help', '/помощь'].includes(text)) {
        await tgSend([
          `🤖 <b>CNC Monitoring Pro Bot</b>`,
          ``,
          `<b>Доступные команды:</b>`,
          `/status — сводка станков`,
          `/pause  — пауза активного станка`,
          `/scrap  — отчёт о браке`,
          `/salary — зарплатный отчёт`,
          `/resume — продолжить станки на паузе`,
          `/pauseall — пауза всех станков`,
          `/shiftstart — кто на смене`,
          `/shiftend — итоги смены на сейчас`,
          `/help   — эта справка`,
        ].join('\n'));
      }
    }
    localStorage.setItem('cnc_tg_offset', String(tgLastUpdateId));
  } catch (e) { /* silent */ }
}

// ─── Регистрация команд бота через setMyCommands ──────────────────────────────
async function registerTgCommands() {
  const token = tgToken();
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: [
        { command: 'status',  description: '📊 Сводка статуса станков' },
        { command: 'pause',   description: '⏸ Пауза активного станка'  },
        { command: 'scrap',   description: '🔴 Отчёт о браке'          },
        { command: 'salary',  description: '💵 Зарплатный расчёт'      },
        { command: 'help',    description: '❓ Справка'                },
      ]})
    });
  } catch(e) {}
}

// ─── Telegram-хуки для событий таймера (вызываются из machines.js) ───────────
// tickTimers живёт ТОЛЬКО в machines.js — здесь его нет.
// Эти функции — безопасные обёртки для вызова из machines.js.

// Состояние станка по реальным полям (m.status хранит русские подписи для интерфейса)
function tgState(m) { return !m.running ? 'idle' : (m.isPaused ? 'paused' : 'running'); }

// Включено ли конкретное уведомление в настройках
function tgAllowed(key) {
  // Без токена и чата уведомления молчат (иначе при каждой паузе всплывала бы ошибка)
  if (!tgReady()) return false;
  try { return getTgNotifSettings()[key] !== false; } catch (e) { return true; }
}

// Сообщение по действию пользователя (запуск, пауза, брак): отправляет то устройство, где нажали
function sendTelegramMsg(text) {
  tgSend(text).catch(() => {});
}
// Сообщение «по времени» (конец партии, предупреждения): при подключённом сервере его шлёт сервер,
// иначе при двух открытых устройствах оно пришло бы дважды
function sendTimedTelegram(text, chatId = '') {
  if (serverMode()) return;
  tgSend(text, 'HTML', chatId).catch(() => {});
}

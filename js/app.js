/**
 * app.js — Точка входа, персистентность, тики таймеров
 * CNC Мониторинг Pro
 */

// ─── Персистентность ──────────────────────────────────────────────────────────
async function saveState() {
  if (typeof syncStateChanged === 'function') syncStateChanged();
  try {
    const tgToken = document.getElementById('tg-token')?.value || '';
    const tgChat  = document.getElementById('tg-chat')?.value  || '';
    const tgWarn  = document.getElementById('tg-warn')?.value  || '5';
    localStorage.setItem('cnc_meta', JSON.stringify({
      counter, machineIds: machines.map(m => m.id), tgToken, tgChat, tgWarn
    }));
    machines.forEach(m => localStorage.setItem('cnc_m_' + m.id, JSON.stringify(m)));
  } catch (e) {}
}

async function loadState() {
  try {
    await dbManager.init();

    // Загрузка из IndexedDB
    history = await dbManager.getAllRecords('history');
    history.sort((a, b) => Date.parse(b.finishedAt || 0) - Date.parse(a.finishedAt || 0));

    defects = await dbManager.getAllRecords('defects');
    await loadEvents();
    defects.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

    const calendarList = await dbManager.getAllRecords('calendar');
    calendarList.forEach(c => { if (c.dateStr) dayMetaMap[c.dateStr] = c; });

    // Загрузка из localStorage
    const expiredWhileClosed = [];
    const meta = JSON.parse(localStorage.getItem('cnc_meta') || 'null');
    if (meta) {
      counter = meta.counter || 1;
      if (meta.tgToken) document.getElementById('tg-token').value = meta.tgToken;
      if (meta.tgChat)  document.getElementById('tg-chat').value  = meta.tgChat;
      if (meta.tgWarn)  document.getElementById('tg-warn').value  = meta.tgWarn;

      if (Array.isArray(meta.machineIds) && meta.machineIds.length > 0) {
        machines = meta.machineIds.map(id => {
          const saved = JSON.parse(localStorage.getItem('cnc_m_' + id) || 'null');
          if (!saved) return machineFactory(id);

          // Восстановление таймера после перезагрузки страницы
          if (saved.running && !saved.isPaused && saved.endTime) {
            const now = Date.now();
            const remainMs = saved.endTime - now;
            if (remainMs <= 0) {
              // Время вышло пока страница была закрыта — завершить
              saved.running    = false;
              saved.remainSec  = 0;
              saved.status     = 'ЗАВЕРШЕНО';
              saved.statusClass = 'done';
              // Записать задание в журнал (id детерминирован — повторная загрузка не создаст дубль)
              const rec = {
                id: saved.endTime + '_' + saved.id,
                machineId: saved.id, machineName: saved.name, qty: saved.qty,
                startedAt: saved.startedAt, finishedAt: new Date(saved.endTime).toISOString(),
                durationSec: saved.totalSec
              };
              if (!history.some(h => h.id === rec.id)) {
                history.unshift(rec);
                dbManager.addRecord('history', rec);
                expiredWhileClosed.push(saved);
                // Расход материала и запись в журнал — по времени, когда партия реально закончилась
                saved.stock = Object.assign(stockDefault(), saved.stock || {});
                stockCommit(saved, n(saved.qty));
                logEvent(saved, 'finish', `Завершено: ${saved.qty} шт. (пока приложение было закрыто)`, { done: n(saved.qty), qty: n(saved.qty) }, saved.endTime, 'finish_' + saved.id + '_' + saved.endTime);
              }
            } else {
              // Пересчитать remainSec по реальному времени
              saved.remainSec = Math.ceil(remainMs / 1000);
            }
          } else if (saved.running && saved.isPaused) {
            // Был на паузе — endTime нерелевантен, remainSec верный
            // оставляем как есть
          }

          return saved;
        });
      } else {
        machines = [machineFactory(1)];
      }
    } else {
      machines = [machineFactory(1)];
    }

    if (expiredWhileClosed.length) {
      saveState();
      expiredWhileClosed.forEach(m => {
        if (tgAllowed('alertFinish')) sendTimedTelegram(`✅ <b>${esc(m.name)}</b> завершил серию ${esc(m.qty)} шт. (пока приложение было закрыто)`);
      });
    }
    saveTgBadge();
    renderHeaderClock();
    loadTgNotifUI();

    // Регистрируем команды бота при старте, если токен сохранён
    if (document.getElementById('tg-token')?.value) {
      registerTgCommands();
    }
  } catch (e) {
    console.error('Error loading application state:', e);
    machines = [machineFactory(1)];
  }
}

// ─── Инициализация ────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  await loadState();
  await syncInit();
  renderShiftBadge();
  shiftWatcherTick();
  setInterval(shiftWatcherTick,    15000);
  setInterval(tickTimers,           1000);
  setInterval(pollTelegramUpdates,  4000);
  setInterval(renderHeaderClock,   60000);

  // Авторизация: восстановить сессию или показать экран входа
  if (tryRestoreSession()) {
    afterLogin();
  } else {
    showLoginScreen();
  }
});

// ─── Глобальные горячие клавиши ───────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('calc-modal')?.classList.contains('open'))          closeCalc();
  if (document.getElementById('pause-modal')?.classList.contains('open'))         cancelPause();
  if (document.getElementById('quick-defect-modal')?.classList.contains('open'))  closeQuickDefectModal();
  if (document.getElementById('module-settings-modal')?.classList.contains('open')) closeModuleSettings();
  tbCloseAllModals();
});

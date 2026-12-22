function populateDefectMachineSelect() {
  const select = document.getElementById('defect-machine-select');
  if (!select) return;
  select.innerHTML = machines.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
}

/* РЕФАКТОРИНГ: раньше запись брака была продублирована в addDefectRecord()
   и quickLogMachineDefect() (одна и та же логика формирования записи,
   сохранения в IndexedDB и отправки в Telegram, две копии кода).
   Теперь это единая функция — используется формой на вкладке "Брак",
   быстрой формой на карточке станка и новой модалкой "❌" из Таймера. */
function logDefect({ machineId, machineName, qty, reason, cost, note = '', timeLostMin = 0 }) {
  if (!requirePerm('canEdit')) return null;
  if (!(qty > 0)) {
    showNotif('Количество брака должно быть больше 0', 'error');
    return null;
  }
  const rec = {
    id: 'def_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    machineId, machineName, qty, reason,
    costPerPart: cost,
    timeLostMin,
    note,
    totalLoss: qty * cost,
    createdAt: nowISO()
  };
  defects.unshift(rec);
  dbManager.addRecord('defects', rec);
  const dm = machines.find(x => String(x.id) === String(machineId));
  if (dm) { logEvent(dm, 'defect', `Брак: ${qty} шт. — ${reason}`, { qty, reason }); if (dm.activeTab === 'history') renderMachine(dm.id); }
  renderDefectsList();
  showNotif(`❌ Брак: ${machineName} — ${qty} шт.`, 'accent');
  if (tgAllowed('alertDefect')) sendTelegramMsg(
    `❌ <b>ОТЧЁТ О БРАКЕ / ОТБРАКОВКЕ</b>\n` +
    `⚙️ Станок: <b>${esc(machineName)}</b>\n` +
    `📦 Брак: <b>${qty} шт.</b>\n` +
    `⚠️ Причина: ${esc(reason)}\n` +
    `💸 Финансовый убыток: ~${Math.round(rec.totalLoss)} ₴\n` +
    `${note ? '📝 Комментарий: ' + esc(note) : ''}`
  );
  return rec;
}

async function addDefectRecord(customMachineId = null) {
  const mId = customMachineId || parseInt(document.getElementById('defect-machine-select')?.value || '1', 10);
  const m = machines.find(x => x.id === mId) || { name: 'Станок №' + mId };

  const qty = n(document.getElementById('defect-qty-input')?.value || 1);
  const reason = document.getElementById('defect-reason-select')?.value || 'Другая причина';
  const cost = n(document.getElementById('defect-cost-input')?.value || 0);
  const time = n(document.getElementById('defect-time-input')?.value || 0);
  const note = document.getElementById('defect-note-input')?.value || '';

  const rec = logDefect({ machineId: mId, machineName: m.name, qty, reason, cost, note, timeLostMin: time });
  if (!rec) return;

  const noteInput = document.getElementById('defect-note-input');
  if (noteInput) noteInput.value = '';
}

function renderDefectsList() {
  const container = document.getElementById('defects-list-container');
  const totalPartsEl = document.getElementById('scrap-total-parts');
  const totalCostEl = document.getElementById('scrap-total-cost');
  const ratePctEl = document.getElementById('scrap-rate-pct');
  if (!container) return;

  let totalScrapQty = 0;
  let totalLoss = 0;

  defects.forEach(d => {
    totalScrapQty += n(d.qty);
    totalLoss += n(d.totalLoss || (d.qty * d.costPerPart));
  });

  let totalGoodParts = 0;
  history.forEach(h => { totalGoodParts += n(h.qty); });
  machines.forEach(m => { totalGoodParts += activeDoneParts(m); });

  const grandParts = totalGoodParts + totalScrapQty;
  const scrapRate = grandParts > 0 ? ((totalScrapQty / grandParts) * 100).toFixed(1) : '0.0';

  if (totalPartsEl) totalPartsEl.textContent = `${totalScrapQty} шт.`;
  if (totalCostEl) totalCostEl.textContent = `${Math.round(totalLoss).toLocaleString('ru-RU')} ₴`;
  if (ratePctEl) ratePctEl.textContent = `${scrapRate}%`;

  if (defects.length === 0) {
    container.innerHTML = '<div style="color:#8c8c8c;font-size:11px">Записей о браке пока нет. Все детали в норме! 👍</div>';
    return;
  }

  container.innerHTML = defects.slice(0, 30).map(d => `
    <div class="defect-item">
      <div class="defect-item-header">
        <span style="color:var(--primary);font-weight:700">${esc(d.machineName)} — ${d.qty} шт.</span>
        <span class="defect-reason-badge">${esc(d.reason)}</span>
      </div>
      <div style="color:#aaa;margin:4px 0">${d.note ? esc(d.note) : 'Без комментария'}</div>
      <div style="display:flex;justify-content:space-between;color:#8c8c8c;font-size:10px">
        <span>Время: ${new Date(d.createdAt).toLocaleString('ru-RU')}</span>
        <span style="color:var(--danger);font-weight:700">Убыток: ~${d.totalLoss || 0} ₴</span>
      </div>
    </div>
  `).join('');
}



function quickLogMachineDefect(mId) {
  const qtyInput = document.getElementById(`quick-defect-qty-${mId}`);
  const costInput = document.getElementById(`quick-defect-cost-${mId}`);
  const reasonSelect = document.getElementById(`quick-defect-reason-${mId}`);

  const m = machines.find(x => x.id === mId) || { name: 'Станок №' + mId };
  logDefect({
    machineId: mId, machineName: m.name,
    qty: n(qtyInput?.value || 1),
    cost: n(costInput?.value || 0),
    reason: reasonSelect?.value || 'Брак станка',
    timeLostMin: 10,
    note: 'Быстрая запись из карточки станка'
  });
}

/* НОВОЕ (по скриншоту): кнопка "❌" в строке ЗАПУСК/СБРОС на вкладке Таймер
   открывает модалку быстрой фиксации брака, не переключая вкладку и не
   теряя свёрнутое состояние настроек таймера. */
let quickDefectTarget = null;

function openQuickDefectModal(id) {
  const m = machines.find(x => x.id === id);
  if (!m) return;
  quickDefectTarget = id;
  document.getElementById('qd-machine-name').textContent = m.name;
  document.getElementById('qd-qty').value = 1;
  document.getElementById('qd-cost').value = 50;
  document.getElementById('qd-note').value = '';
  document.getElementById('qd-reason').selectedIndex = 0;
  document.getElementById('quick-defect-modal').classList.add('open');
}

function closeQuickDefectModal() {
  document.getElementById('quick-defect-modal').classList.remove('open');
  quickDefectTarget = null;
}

function confirmQuickDefect() {
  if (!quickDefectTarget) return;
  const m = machines.find(x => x.id === quickDefectTarget) || { name: 'Станок №' + quickDefectTarget };
  const rec = logDefect({
    machineId: quickDefectTarget,
    machineName: m.name,
    qty: n(document.getElementById('qd-qty')?.value || 1),
    cost: n(document.getElementById('qd-cost')?.value || 0),
    reason: document.getElementById('qd-reason')?.value || 'Другая причина',
    note: document.getElementById('qd-note')?.value || ''
  });
  if (rec) closeQuickDefectModal();
}



async function exportDefectsCsv() {
  const allDefects = await dbManager.getAllRecords('defects');
  const h = 'id,machineId,machineName,qty,reason,costPerPart,totalLoss,createdAt,note';
  const r = allDefects.map(d => [
    d.id,
    d.machineId,
    '"' + (d.machineName || '').replace(/"/g, '""') + '"',
    d.qty,
    '"' + (d.reason || '').replace(/"/g, '""') + '"',
    d.costPerPart || 0,
    d.totalLoss || 0,
    d.createdAt,
    '"' + (d.note || '').replace(/"/g, '""') + '"'
  ].join(','));
  downloadFile('cnc-defects-report.csv', [h, ...r].join('\n'), 'text/csv');
}


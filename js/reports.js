/**
 * reports.js — Отчёты для администрации.
 * Всё считается из журнала событий станков (events.js): интервалы «работа» и «пауза» между
 * событиями старт / пауза / продолжение / финиш / сброс режутся по границам выбранного периода.
 * Выход: экран с графиками и таблицами, текст для Telegram, подробный CSV, автоотчёт в конце смены.
 */
let repPreset = 'shift';
let _repLast = 0;

const fmtN   = v => Math.round(v).toLocaleString('ru-RU');
const fmtDec = (v, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',');
const fmtHM  = sec => { sec = Math.round(sec); if (sec < 60) return sec + 'с'; const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h}ч ${pad(m)}м` : `${m}м`; };
const shortStr = (s, k) => { s = String(s || ''); return s.length > k ? s.slice(0, k - 1) + '…' : s; };
const dtShort = ts => { const d = new Date(ts); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${hhmm(ts)}`; };

function reportWindow(preset) {
  const now = Date.now(), cur = shiftInfoAt(now), d = new Date();
  const today0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const yday0  = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime();
  switch (preset) {
    case 'prev':  { const p = prevShift(cur); return { start: p.start, end: p.end, label: `Прошлая смена (${p.label})`, id: 'prev' }; }
    case 'today': return { start: today0, end: now, label: 'Сегодня', id: 'today' };
    case 'yday':  return { start: yday0, end: today0, label: 'Вчера', id: 'yday' };
    case '7d':    return { start: now - 7 * 86400000, end: now, label: 'Последние 7 дней', id: '7d' };
    case '30d':   return { start: now - 30 * 86400000, end: now, label: 'Последние 30 дней', id: '30d' };
    default:      return { start: cur.start, end: now, label: `Текущая смена (${cur.label})`, id: 'shift' };
  }
}

// Сколько миллисекунд интервала [s, e] приходится на ночь (вне дневной смены)
function nightMs(s, e) {
  const { dayStart, dayEnd } = shiftHours();
  let day = 0;
  const d0 = new Date(s); d0.setHours(0, 0, 0, 0);
  for (let t = d0.getTime(); t < e; ) {
    const d = new Date(t), a = new Date(d.getFullYear(), d.getMonth(), d.getDate(), dayStart).getTime(), b = new Date(d.getFullYear(), d.getMonth(), d.getDate(), dayEnd).getTime();
    day += Math.max(0, Math.min(e, b) - Math.max(s, a));
    t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }
  return Math.max(0, (e - s) - day);
}

// ─── Расчёт ──────────────────────────────────────────────────────────────────
function computeReport(win) {
  const now = Date.now(), start = win.start, end = Math.min(win.end, now);
  const rep = { win: { ...win, end }, machines: {}, ops: {}, byEmp: {}, reasons: {}, scrapReasons: {}, buckets: [], list: [],
                hourly: (end - start) <= 36 * 3600000, t: {} };

  // корзины для графика «выпуск по времени»
  const cur = new Date(start); rep.hourly ? cur.setMinutes(0, 0, 0) : cur.setHours(0, 0, 0, 0);
  for (let t = cur.getTime(); t < end && rep.buckets.length < 62; ) {
    const nx = rep.hourly ? t + 3600000 : new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate() + 1).getTime();
    rep.buckets.push({ t0: t, t1: nx, parts: 0 }); t = nx;
  }
  const spread = (s, e, parts) => rep.buckets.forEach(b => { const ov = Math.min(e, b.t1) - Math.max(s, b.t0); if (ov > 0 && e > s) b.parts += parts * ov / (e - s); });

  const mget = (id, name) => rep.machines[id] || (rep.machines[id] = { id, name, parts: 0, runSec: 0, pauseSec: 0, autoSec: 0, autoCount: 0, scrap: 0, scrapLoss: 0, bars: 0, runs: 0, ops: {}, reasons: {} });
  const oget = (name) => rep.ops[name] || (rep.ops[name] = { name, parts: 0, runSec: 0, scrap: 0 });
  machines.forEach(m => mget(m.id, m.name));

  const byM = {};
  events.forEach(e => { (byM[e.machineId] = byM[e.machineId] || []).push(e); });
  Object.keys(byM).forEach(mid => {
    const list = byM[mid].sort((a, b) => a.ts - b.ts);
    const mach = machines.find(x => String(x.id) === String(mid));
    const M = mget(mach ? mach.id : mid, mach ? mach.name : list[list.length - 1].machineName);
    const add = (iv, toTs, doneEnd) => {
      const s = Math.max(iv.ts, start), e = Math.min(toTs, end);
      if (e <= s) return;
      const dur = Math.max(1, toTs - iv.ts), ov = e - s;
      if (iv.kind === 'run') {
        const parts = Math.max(0, doneEnd - iv.done) * ov / dur, o = oget(iv.op || '— (нет оператора)');
        M.parts += parts; M.runSec += ov / 1000; M.ops[iv.op || '—'] = 1;
        o.parts += parts; o.runSec += ov / 1000; spread(s, e, parts);
        if (iv.opId) { const E = rep.byEmp[iv.opId] || (rep.byEmp[iv.opId] = { runSec: 0, nightSec: 0, parts: 0 }); E.runSec += ov / 1000; E.nightSec += nightMs(s, e) / 1000; E.parts += parts; }
      } else {
        const r = iv.reason || 'Простой';
        M.pauseSec += ov / 1000; if (iv.auto) M.autoSec += ov / 1000; M.reasons[r] = (M.reasons[r] || 0) + ov / 1000; rep.reasons[r] = (rep.reasons[r] || 0) + ov / 1000;
      }
    };
    let open = null;
    list.forEach(ev => {
      const d = ev.data || {};
      if (ev.type === 'start')       { if (open) add(open, ev.ts, open.done); open = { kind: 'run', ts: ev.ts, done: 0, op: ev.op, opId: ev.opId }; if (ev.ts >= start && ev.ts <= end) M.runs++; }
      else if (ev.type === 'pause')  { if (open && open.kind === 'run') add(open, ev.ts, d.done != null ? d.done : open.done); open = { kind: 'pause', ts: ev.ts, reason: d.reason, op: ev.op, auto: d.auto }; }
      else if (ev.type === 'resume') { if (open && open.kind === 'pause') add(open, ev.ts, 0); open = { kind: 'run', ts: ev.ts, done: d.done || 0, op: ev.op, opId: ev.opId }; }
      else if (ev.type === 'finish' || ev.type === 'reset') { if (open) add(open, ev.ts, d.done != null ? d.done : open.done); open = null; }
      if (ev.ts >= start && ev.ts <= end) {
        rep.list.push(ev);
        if (ev.type === 'bar') M.bars++;
        if (ev.type === 'pause' && d.auto) M.autoCount++;
        if (ev.type === 'defect') oget(ev.op || '— (нет оператора)').scrap += n(d.qty);
      }
    });
    if (open) add(open, now, open.kind === 'run' ? (mach ? doneParts(mach) : open.done) : 0);
  });

  // брак — из журнала брака (в нём и ручные записи)
  defects.forEach(df => {
    const ts = Date.parse(df.createdAt); if (!(ts >= start && ts <= end)) return;
    const M = mget(df.machineId, df.machineName || ('Станок ' + df.machineId));
    M.scrap += n(df.qty); M.scrapLoss += n(df.totalLoss);
    rep.scrapReasons[df.reason || '—'] = (rep.scrapReasons[df.reason || '—'] || 0) + n(df.qty);
  });

  // расход прутка: детали × (длина + отрезка)
  Object.values(rep.machines).forEach(M => {
    const mach = machines.find(x => String(x.id) === String(M.id));
    M.mm = mach && mach.stock && mach.stock.enabled && mach.stock.kind === 'bar' ? M.parts * (n(mach.stock.partLen) + n(mach.stock.cutW)) : 0;
    M.opNames = Object.keys(M.ops).join(', ') || '—';
  });

  const spanSec = Math.max(1, (end - start) / 1000), ms = Object.values(rep.machines);
  rep.t = {
    parts: ms.reduce((a, M) => a + M.parts, 0), runSec: ms.reduce((a, M) => a + M.runSec, 0), pauseSec: ms.reduce((a, M) => a + M.pauseSec, 0),
    scrap: ms.reduce((a, M) => a + M.scrap, 0), loss: ms.reduce((a, M) => a + M.scrapLoss, 0), bars: ms.reduce((a, M) => a + M.bars, 0),
    mm: ms.reduce((a, M) => a + M.mm, 0), autoSec: ms.reduce((a, M) => a + M.autoSec, 0), autoCount: ms.reduce((a, M) => a + M.autoCount, 0), spanSec, machines: ms.length,
  };
  rep.t.util  = ms.length ? rep.t.runSec / (spanSec * ms.length) * 100 : 0;
  rep.t.avail = rep.t.runSec + rep.t.pauseSec > 0 ? rep.t.runSec / (rep.t.runSec + rep.t.pauseSec) * 100 : 0;
  rep.t.scrapPct = rep.t.parts > 0 ? rep.t.scrap / rep.t.parts * 100 : 0;
  rep.list.sort((a, b) => b.ts - a.ts);
  return rep;
}

// ─── Графики (SVG без библиотек; цвета — переменные темы) ─────────────────────
function svgBars(items, color, fmt, label) {
  if (!items.length || items.every(i => !i.v)) return '<div class="rep-empty">Нет данных за период</div>';
  const W = 360, L = 120, R = 58, rh = 26, H = items.length * rh + 6, max = Math.max(1, ...items.map(i => i.v));
  const g = items.map((it, i) => {
    const y = i * rh + 4, bw = it.v > 0 ? Math.max(2, (W - L - R) * it.v / max) : 0;
    return `<text x="0" y="${y + 13}" class="ct">${esc(shortStr(it.label, 18))}</text><rect x="${L}" y="${y + 2}" width="${bw}" height="14" rx="3" fill="${it.color || color}"/><text x="${L + bw + 6}" y="${y + 13}" class="cv">${fmt(it.v)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="rep-svg" role="img" aria-label="${esc(label)}">${g}</svg>`;
}

function svgStack(rows, label) {
  if (!rows.length) return '<div class="rep-empty">Нет станков</div>';
  const W = 360, L = 120, R = 40, rh = 26, H = rows.length * rh + 6, bw = W - L - R;
  const g = rows.map((r, i) => {
    const y = i * rh + 4, tot = Math.max(1, r.run + r.pause + r.idle); let x = L, s = '';
    [[r.run, 'var(--success)'], [r.pause, 'var(--accent)'], [r.idle, '#3a3a3a']].forEach(([v, c]) => { const w = bw * v / tot; if (w > 0) { s += `<rect x="${x}" y="${y + 2}" width="${w}" height="14" fill="${c}"/>`; x += w; } });
    return `<text x="0" y="${y + 13}" class="ct">${esc(shortStr(r.label, 18))}</text>${s}<text x="${L + bw + 5}" y="${y + 13}" class="cv">${Math.round(r.run / tot * 100)}%</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="rep-svg" role="img" aria-label="${esc(label)}">${g}</svg>
    <div class="rep-legend"><span><i style="background:var(--success)"></i>работа</span><span><i style="background:var(--accent)"></i>пауза</span><span><i style="background:#3a3a3a"></i>не работал</span></div>`;
}

function svgColumns(buckets, hourly, label) {
  if (!buckets.length || buckets.every(b => !b.parts)) return '<div class="rep-empty">Нет данных за период</div>';
  const W = 360, H = 150, pl = 22, pb = 22, pt = 14, cw = (W - pl) / buckets.length, max = Math.max(1, ...buckets.map(b => b.parts));
  const step = Math.ceil(buckets.length / (hourly ? 12 : 8));
  const g = buckets.map((b, i) => {
    const h = (H - pb - pt) * b.parts / max, x = pl + i * cw + 1, y = H - pb - h, d = new Date(b.t0);
    const lab = i % step === 0 ? (hourly ? pad(d.getHours()) : pad(d.getDate()) + '.' + pad(d.getMonth() + 1)) : '';
    return `<rect x="${x}" y="${y}" width="${Math.max(1, cw - 2)}" height="${Math.max(0, h)}" rx="2" fill="var(--primary)"><title>${hourly ? pad(d.getHours()) + ':00' : pad(d.getDate()) + '.' + pad(d.getMonth() + 1)}: ${Math.round(b.parts)} шт.</title></rect>`
      + (b.parts > 0 && cw > 15 ? `<text x="${x + (cw - 2) / 2}" y="${y - 3}" text-anchor="middle" class="cv">${Math.round(b.parts)}</text>` : '')
      + (lab ? `<text x="${x + (cw - 2) / 2}" y="${H - 7}" text-anchor="middle" class="ct">${lab}</text>` : '');
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="rep-svg" role="img" aria-label="${esc(label)}"><line x1="${pl}" y1="${H - pb}" x2="${W}" y2="${H - pb}" stroke="#333"/>${g}</svg>`;
}

// ─── Экран ───────────────────────────────────────────────────────────────────
const REP_PRESETS = [['shift', 'Текущая смена'], ['prev', 'Прошлая смена'], ['today', 'Сегодня'], ['yday', 'Вчера'], ['7d', '7 дней'], ['30d', '30 дней']];

function setReportPreset(p) { repPreset = p; renderReports(); }

// renderStats вызывается из machines.js при каждом действии — перерисовываем только открытую вкладку и не чаще раза в 5 с
function renderStats() {
  if (activeMainView !== 'stats') return;
  if (Date.now() - _repLast < 5000) return;
  renderReports();
}

function reportMachineRows(rep) {
  return Object.values(rep.machines).sort((a, b) => b.parts - a.parts);
}

function renderReports() {
  const el = document.getElementById('rep-body');
  if (!el) return;
  _repLast = Date.now();
  const win = reportWindow(repPreset), rep = computeReport(win), t = rep.t;
  const ms = reportMachineRows(rep);
  const spanLabel = `${dtShort(rep.win.start)} — ${dtShort(rep.win.end)}`;
  const reasons = Object.entries(rep.reasons).sort((a, b) => b[1] - a[1]);
  const scrapR  = Object.entries(rep.scrapReasons).sort((a, b) => b[1] - a[1]);
  const ops = Object.values(rep.ops).sort((a, b) => b.parts - a.parts);
  const canX = can('canExport');

  el.innerHTML = `
    <div class="rep-presets tb-noprint" role="group" aria-label="Период">
      ${REP_PRESETS.map(([k, l]) => `<button type="button" class="${repPreset === k ? 'active' : ''}" onclick="setReportPreset('${k}')">${l}</button>`).join('')}
    </div>
    <div class="rep-head"><b>${esc(win.label)}</b><span>${spanLabel}</span></div>
    <div class="rep-actions tb-noprint">
      <button class="tb-btn primary" onclick="sendReportToTelegram()">📤 В Telegram</button>
      ${canX ? '<button class="tb-btn" onclick="exportReportCsv()">⬇ CSV</button>' : ''}
      <button class="tb-btn" onclick="window.print()">🖨 Печать</button>
    </div>

    <div class="tb-kpis">
      <div class="tb-kpi"><span>Выпуск</span><b class="pri">${fmtN(t.parts)} шт.</b></div>
      <div class="tb-kpi"><span>Брак</span><b class="${t.scrap ? 'bad' : ''}">${fmtN(t.scrap)} шт. · ${fmtDec(t.scrapPct)}%</b></div>
      <div class="tb-kpi"><span>Время работы</span><b class="ok">${fmtHM(t.runSec)}</b></div>
      <div class="tb-kpi"><span>Простои (паузы)</span><b class="warn">${fmtHM(t.pauseSec)}</b></div>
      <div class="tb-kpi"><span>Загрузка парка</span><b>${fmtDec(t.util, 0)}%</b></div>
      <div class="tb-kpi"><span>Замен прутка</span><b>${t.bars}${t.mm ? ` · ${fmtDec(t.mm / 1000)} м` : ''}</b></div>
      <div class="tb-kpi"><span>Автопауз по материалу</span><b class="${t.autoCount ? 'warn' : ''}">${t.autoCount}${t.autoSec ? ` · ${fmtHM(t.autoSec)}` : ''}</b></div>
    </div>

    <div class="rep-grid">
      <section class="rep-card"><h3>Выпуск по станкам, шт.</h3>${svgBars(ms.map(M => ({ label: M.name, v: Math.round(M.parts) })), 'var(--primary)', fmtN, 'Выпуск по станкам')}</section>
      <section class="rep-card"><h3>Загрузка станков</h3>${svgStack(ms.map(M => ({ label: M.name, run: M.runSec, pause: M.pauseSec, idle: Math.max(0, t.spanSec - M.runSec - M.pauseSec) })), 'Загрузка станков')}</section>
      <section class="rep-card"><h3>Выпуск по ${rep.hourly ? 'часам' : 'дням'}, шт.</h3>${svgColumns(rep.buckets, rep.hourly, 'Выпуск по времени')}</section>
      <section class="rep-card"><h3>Причины простоев, мин</h3>${svgBars(reasons.slice(0, 8).map(([r, s]) => ({ label: r.replace(/^[^\wА-Яа-я]+\s*/, ''), v: Math.round(s / 60) })), 'var(--accent)', v => v + ' м', 'Причины простоев')}</section>
      ${scrapR.length ? `<section class="rep-card"><h3>Брак по причинам, шт.</h3>${svgBars(scrapR.slice(0, 8).map(([r, q]) => ({ label: r, v: q })), 'var(--danger)', fmtN, 'Брак по причинам')}</section>` : ''}
    </div>

    <h3 class="rep-h">По станкам</h3>
    <div class="tb-scroll"><table class="tb-table">
      <thead><tr><th>Станок</th><th>Оператор(ы)</th><th class="r">Деталей</th><th class="r">Работа</th><th class="r">Пауза</th><th class="r" title="Автопаузы: материал закончился">Из-за материала</th><th class="r">Загрузка</th><th class="r">Брак</th><th class="r">Прутков</th></tr></thead>
      <tbody>${ms.map(M => `<tr><td><b>${esc(M.name)}</b></td><td class="muted">${esc(M.opNames)}</td><td class="r">${fmtN(M.parts)}</td><td class="r">${fmtHM(M.runSec)}</td><td class="r">${fmtHM(M.pauseSec)}</td>
        <td class="r ${M.autoCount ? 'warn' : 'muted'}">${M.autoCount ? `${M.autoCount}× · ${fmtHM(M.autoSec)}` : '—'}</td><td class="r">${fmtDec(M.runSec / t.spanSec * 100, 0)}%</td><td class="r ${M.scrap ? 'bad' : ''}">${fmtN(M.scrap)}</td><td class="r">${M.bars}</td></tr>`).join('') || '<tr><td class="tb-empty" colspan="9">Нет станков</td></tr>'}</tbody>
    </table></div>

    <h3 class="rep-h">По операторам</h3>
    <div class="tb-scroll"><table class="tb-table">
      <thead><tr><th>Оператор</th><th class="r">Деталей</th><th class="r">Работа</th><th class="r">Брак</th></tr></thead>
      <tbody>${ops.map(o => `<tr><td><b>${esc(o.name)}</b></td><td class="r">${fmtN(o.parts)}</td><td class="r">${fmtHM(o.runSec)}</td><td class="r ${o.scrap ? 'bad' : ''}">${fmtN(o.scrap)}</td></tr>`).join('') || '<tr><td class="tb-empty" colspan="4">Нет данных за период</td></tr>'}</tbody>
    </table></div>

    <h3 class="rep-h">События за период <small>(${rep.list.length})</small></h3>
    <div class="tb-scroll rep-events"><table class="tb-table">
      <thead><tr><th>Время</th><th>Станок</th><th>Событие</th><th>Оператор</th></tr></thead>
      <tbody>${rep.list.slice(0, 80).map(e => `<tr><td class="muted">${dtShort(e.ts)}</td><td>${esc(e.machineName)}</td><td>${EV_ICON[e.type] || '•'} ${esc(e.text)}</td><td class="muted">${esc(e.op || '—')}</td></tr>`).join('') || '<tr><td class="tb-empty" colspan="4">Событий нет. Журнал ведётся с момента обновления приложения.</td></tr>'}</tbody>
    </table></div>
    ${rep.list.length > 80 ? `<div class="hint">Показаны последние 80. Все события — в CSV.</div>` : ''}`;
}

// ─── Telegram ────────────────────────────────────────────────────────────────
function reportText(rep, opt = {}) {
  const t = rep.t, ms = reportMachineRows(rep), max = Math.max(1, ...ms.map(M => M.parts));
  const s = currentShiftSummary();
  const reasons = Object.entries(rep.reasons).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const lines = [
    `📊 <b>${esc(opt.title || 'ОТЧЁТ ДЛЯ АДМИНИСТРАЦИИ')}</b>`,
    `<b>────────────────────────</b>`,
    `📅 ${esc(rep.win.label)}`,
    `🕐 ${dtShort(rep.win.start)} — ${dtShort(rep.win.end)}${opt.late ? ' <i>(отправлено с опозданием)</i>' : ''}`,
  ];
  if (opt.live) lines.push(`👥 Сейчас на смене: <b>${s.crew.length ? esc(s.crew.map(e => e.name).join(', ')) : 'никого'}</b>`);
  lines.push(
    ``,
    `📦 Выпуск: <b>${fmtN(t.parts)} шт.</b>   ❌ Брак: <b>${fmtN(t.scrap)} шт.</b> (${fmtDec(t.scrapPct)}%)`,
    `⏱ Работа: <b>${fmtHM(t.runSec)}</b>   ⏸ Простои: <b>${fmtHM(t.pauseSec)}</b>`,
    `📈 Загрузка парка: <b>${fmtDec(t.util, 0)}%</b>`,
    `🔩 Замен прутка: <b>${t.bars}</b>${t.mm ? ` · расход ~${fmtDec(t.mm / 1000)} м` : ''}${t.autoCount ? ` · автопауз по материалу: <b>${t.autoCount}</b> (${fmtHM(t.autoSec)})` : ''}`,
    ``,
    `⚙️ <b>По станкам:</b>`,
    ...ms.map(M => `• ${esc(M.name)}: <b>${fmtN(M.parts)}</b> шт. ${tgProgressBar(M.parts / max * 100)} ${fmtDec(M.runSec / t.spanSec * 100, 0)}%${M.scrap ? ` ❌${M.scrap}` : ''}`),
  );
  if (opt.live) {
    lines.push(``, `🔴 <b>Сейчас:</b>`);
    machines.forEach(m => {
      const st = !m.running ? 'простой' : (m.isPaused ? 'пауза' : 'в работе');
      const c = m.stock && m.stock.enabled ? stockCalc(m) : null;
      lines.push(`• ${esc(m.name)}: ${st} · ${esc(operatorLabel(m))}${m.running ? ` · ${doneParts(m)}/${esc(m.qty)} шт.` : ''}${c && c.cap > 0 ? ` · 🔩 ${Math.max(0, c.remParts)} дет.` : ''}`);
    });
  }
  if (reasons.length) lines.push(``, `⏸ <b>Причины простоев:</b>`, ...reasons.map(([r, sec]) => `• ${esc(r)} — ${fmtHM(sec)}`));
  lines.push(``, `<code>${tgNow()}</code>`);
  return lines.join('\n');
}

async function sendReportToTelegram(preset = repPreset, opt = {}) {
  if (!requirePerm('canExport')) return;
  const rep = computeReport(reportWindow(preset));
  const ok = await tgSend(reportText(rep, opt));
  showNotif(ok ? '📤 Отчёт отправлен в Telegram' : '❌ Не удалось отправить отчёт', ok ? 'success' : 'error');
}

async function tgSendDocument(filename, content, caption, mime = 'text/csv', toChat = '') {
  if (serverMode()) return syncTelegram('/api/tg/document', { filename, content, caption, mime, chatId: toChat });
  const token = tgToken(), chatId = toChat || tgChatId();
  if (!token || !chatId) return false;
  try {
    const fd = new FormData();
    fd.append('chat_id', chatId);
    fd.append('document', new Blob([content], { type: mime }), filename);
    if (caption) { fd.append('caption', caption); fd.append('parse_mode', 'HTML'); }
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
    const d = await r.json();
    if (!d.ok) console.error('TG doc error:', d);
    return !!d.ok;
  } catch (e) { console.error('TG doc error:', e); return false; }
}

// ─── Устройство: метка в именах файлов и подписях, если отчёт шлёт не сервер ───
function deviceTag() {
  let t = localStorage.getItem('cnc_device');
  if (t === null) { t = 'УСТР-' + Math.random().toString(36).slice(2, 6).toUpperCase(); localStorage.setItem('cnc_device', t); }
  return t === '-' ? '' : t;
}

// ─── Резервная копия (уходит в Telegram вместе с CSV). Без PIN-кодов и токенов. ───
function buildBackupJson() {
  tbEnsure();
  const since = Date.now() - 90 * 86400000;
  return JSON.stringify({
    app: 'cnc-plus-wpa', exportedAt: nowISO(), device: deviceTag(),
    history, defects, events: events.filter(e => e.ts >= since), machines, counter, tabel: tb,
  }, null, 1);
}

// ─── Google-таблица (Apps Script) ─────────────────────────────────────────────
function sheetsCfg() { try { return JSON.parse(localStorage.getItem('cnc_sheets') || 'null') || {}; } catch (e) { return {}; } }

async function pushSheets(type, rep, opt = {}) {
  const c = sheetsCfg();
  if (serverMode()) return syncTelegram('/api/sheets/push', { type });
  if (!c.url) return false;
  const payload = JSON.stringify({ secret: c.secret || '', type, key: opt.key || '', label: rep.win.label,
    start: rep.win.start, end: rep.win.end, csv: buildReportCsv(rep, { live: type === 'live' }), sentAt: nowISO() });
  const init = { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: payload };
  if (typeof window !== 'undefined' && window.location) init.mode = 'no-cors';   // в браузере ответ Apps Script недоступен из-за CORS
  try { const r = await fetch(c.url, init); return r.type === 'opaque' || r.ok || (r.status >= 300 && r.status < 400); }
  catch (e) { console.error('Sheets error:', e); return false; }
}

async function updateSheetsNow() {
  if (!requirePerm('canExport')) return;
  const ok = await pushSheets('live', computeReport(reportWindow('shift')));
  showNotif(ok ? '📗 Таблица обновлена' : '❌ Не удалось обновить таблицу (проверьте адрес и ключ)', ok ? 'success' : 'error');
}

// ─── CSV ─────────────────────────────────────────────────────────────────────
function buildReportCsv(rep, opt = {}) {
  const q = v => { v = String(v ?? ''); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const row = a => a.map(q).join(';');
  const t = rep.t, ms = reportMachineRows(rep), out = [];
  out.push(row(['Отчёт для администрации', rep.win.label]));
  out.push(row(['Период', new Date(rep.win.start).toLocaleString('ru-RU'), new Date(rep.win.end).toLocaleString('ru-RU')]));
  out.push(row(['Сформирован', new Date().toLocaleString('ru-RU')]), '');
  out.push('СВОДКА', row(['Показатель', 'Значение']));
  [['Выпуск, шт.', Math.round(t.parts)], ['Брак, шт.', t.scrap], ['Брак, %', fmtDec(t.scrapPct)], ['Убыток от брака, ₴', Math.round(t.loss)],
   ['Время работы, мин', Math.round(t.runSec / 60)], ['Простои, мин', Math.round(t.pauseSec / 60)], ['Загрузка парка, %', fmtDec(t.util, 0)],
   ['Замен прутка', t.bars], ['Расход прутка, м', fmtDec(t.mm / 1000)], ['Автопауз по материалу, шт.', t.autoCount], ['Ожидание материала, мин', Math.round(t.autoSec / 60)]].forEach(r => out.push(row(r)));
  out.push('', 'ПО СТАНКАМ', row(['Станок', 'Оператор(ы)', 'Деталей', 'Работа, мин', 'Пауза, мин', 'Загрузка, %', 'Брак, шт.', 'Замен прутка', 'Расход прутка, м']));
  ms.forEach(M => out.push(row([M.name, M.opNames, Math.round(M.parts), Math.round(M.runSec / 60), Math.round(M.pauseSec / 60), fmtDec(M.runSec / t.spanSec * 100, 0), M.scrap, M.bars, fmtDec(M.mm / 1000)])));
  out.push('', 'ПО ОПЕРАТОРАМ', row(['Оператор', 'Деталей', 'Работа, мин', 'Брак, шт.']));
  Object.values(rep.ops).sort((a, b) => b.parts - a.parts).forEach(o => out.push(row([o.name, Math.round(o.parts), Math.round(o.runSec / 60), o.scrap])));
  out.push('', 'ПРОСТОИ ПО ПРИЧИНАМ', row(['Причина', 'Минут']));
  Object.entries(rep.reasons).sort((a, b) => b[1] - a[1]).forEach(([r, s]) => out.push(row([r, Math.round(s / 60)])));
  out.push('', 'ПРОСТОИ ИЗ-ЗА МАТЕРИАЛА (АВТОПАУЗЫ)', row(['Станок', 'Автопауз', 'Минут']));
  ms.filter(M => M.autoCount || M.autoSec).forEach(M => out.push(row([M.name, M.autoCount, Math.round(M.autoSec / 60)])));
  out.push('', 'БРАК ПО ПРИЧИНАМ', row(['Причина', 'Штук']));
  Object.entries(rep.scrapReasons).sort((a, b) => b[1] - a[1]).forEach(([r, c]) => out.push(row([r, c])));
  out.push('', 'ВЫПУСК ПО ' + (rep.hourly ? 'ЧАСАМ' : 'ДНЯМ'), row([rep.hourly ? 'Час' : 'День', 'Деталей']));
  rep.buckets.forEach(b => out.push(row([new Date(b.t0).toLocaleString('ru-RU', rep.hourly ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' }), Math.round(b.parts)])));
  if (opt.live) {
    out.push('', 'ТЕКУЩЕЕ СОСТОЯНИЕ СТАНКОВ', row(['Станок', 'Статус', 'Оператор', 'Осталось', 'Сделано', 'Задание', 'Материал', 'Остаток деталей', 'Хватит на']));
    machines.forEach(m => {
      const c = m.stock && m.stock.enabled ? stockCalc(m) : null;
      out.push(row([m.name, !m.running ? 'простой' : (m.isPaused ? 'пауза' : 'в работе'), operatorLabel(m), m.running ? formatClock(m.remainSec) : '',
        doneParts(m), m.qty, c ? (m.stock.kind === 'bar' ? 'пруток ' : 'заготовки ') + (m.stock.material || '') : '', c ? Math.max(0, c.remParts) : '', c && c.etaSec ? fmtHM(c.etaSec) : '']));
    });
  }
  out.push('', 'СОБЫТИЯ', row(['Время', 'Станок', 'Тип', 'Событие', 'Оператор', 'Смена']));
  [...rep.list].reverse().forEach(e => out.push(row([new Date(e.ts).toLocaleString('ru-RU'), e.machineName, e.type, e.text, e.op, e.shiftKey])));
  return '\uFEFF' + out.join('\n');
}

function exportReportCsv(preset = repPreset, opt = {}) {
  if (!requirePerm('canExport')) return;
  const rep = computeReport(reportWindow(preset));
  downloadFile(`otchet_${localDateStr(new Date())}_${preset}.csv`, buildReportCsv(rep, opt), 'text/csv;charset=utf-8;');
  showNotif('⬇ Отчёт выгружен в CSV', 'success');
}

// ─── Смена закончилась: итоги, CSV и резервная копия в Telegram, строка в Google-таблицу ──────
async function sendShiftEndReport(endedWin, late) {
  const s = getTgNotifSettings(), tag = deviceTag(), sfx = tag ? '_' + tag.replace(/[^\wА-Яа-яЁё-]+/g, '-') : '';
  const rep = computeReport({ start: endedWin.start, end: endedWin.end, label: `Смена: ${endedWin.label}`, id: 'ended' });
  const who = tag ? `\n📟 Отправлено с устройства: <b>${esc(tag)}</b>` : '';
  if (tgReady()) {
    if (s.shiftEnd) await tgSend(reportText(rep, { title: 'ИТОГИ СМЕНЫ', late }) + who);
    if (s.shiftCsv) {
      const ok = await tgSendDocument(`smena_${endedWin.key}${sfx}.csv`, buildReportCsv(rep), `📎 Подробный отчёт за смену: ${esc(endedWin.label)}${who}`);
      if (ok) showNotif('📎 CSV смены отправлен в Telegram', 'success');
    }
    if (s.shiftBackup !== false) {
      await tgSendDocument(`backup_${endedWin.key}${sfx}.json`, buildBackupJson(), `💾 Резервная копия данных на конец смены: ${esc(endedWin.label)}${who}`, 'application/json');
    }
  }
  if (sheetsCfg().url || serverMode()) await pushSheets('shift', rep, { key: endedWin.key });
}

async function shiftWatcherTick() {
  const cur = shiftInfoAt(Date.now());
  const last = localStorage.getItem('cnc_shift_key');
  renderShiftBadge();
  if (serverMode()) return;                            // при подключённом сервере смену отрабатывает он (один отправитель)
  if (last === cur.key) return;
  localStorage.setItem('cnc_shift_key', cur.key);
  if (!last) return;                                   // первый запуск: только запоминаем смену

  const ended = prevShift(cur);                        // при долгом простое приложения отчёт — за последнюю закончившуюся смену
  const late = Date.now() - ended.end > 15 * 60000;
  machines.forEach(m => logEvent(m, 'shift', `Начало смены ${cur.label}: оператор — ${operatorLabel(m)}`, {}, Date.now(), `shift_${m.id}_${cur.key}`));
  saveState();
  if (activeMainView === 'floor' && typeof renderFloor === 'function') renderFloor();
  const hasTg = tgReady(), hasSheets = !!sheetsCfg().url;
  if (!hasTg && !hasSheets) return;
  const s = getTgNotifSettings();
  try {
    await sendShiftEndReport(ended, late);
    if (s.shiftStart && hasTg) await sendShiftStartMessage();
  } catch (e) { console.error('shift watcher', e); }
}

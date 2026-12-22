'use strict';
// Хранилище сервера: один JSON-файл (data/db.json). Записи (события, журнал, брак) — по id, изменения — по порядковому номеру seq.
const fs = require('fs'), path = require('path');

const STORES = ['events', 'history', 'defects'];
const KEEP_EVENTS_MS = 400 * 86400000;

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'db.json');
    this.stateVersion = 0; this.seq = 0; this.state = null; this.ls = {}; this.machineVersions = {};
    this.maps = { events: new Map(), history: new Map(), defects: new Map() };
    this.log = []; this.logFirst = 1; this.dirty = false; this.timer = null;
    this.load();
  }

  load() {
    let d = null;
    try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return; }
    this.stateVersion = d.stateVersion || 0; this.seq = d.seq || 0; this.state = d.state || null; this.ls = d.ls || {}; this.machineVersions = d.machineVersions || {};
    const cutoff = Date.now() - KEEP_EVENTS_MS;
    for (const s of STORES) for (const r of (d.records && d.records[s]) || []) {
      if (s === 'events' && r.ts < cutoff) continue;
      this.maps[s].set(r.id, r);
    }
    this.logFirst = this.seq + 1;     // журнал изменений в памяти; после перезапуска клиенты делают полную синхронизацию
  }

  all(store) { return [...this.maps[store].values()]; }

  // Возвращает только НОВЫЕ записи (уже известные id обновляются, но не считаются новыми)
  putRecords(store, recs) {
    if (!this.maps[store]) return [];
    const added = [];
    for (const r of recs || []) {
      if (!r || r.id == null) continue;
      const id = String(r.id), had = this.maps[store].has(id);
      this.maps[store].set(id, r);
      if (!had) added.push(r);
      this.log.push({ seq: ++this.seq, store, id });
    }
    if (recs && recs.length) this.touch();
    this.trimLog();
    return added;
  }

  deleteRecords(items) {
    const out = [];
    for (const it of items || []) {
      if (this.maps[it.store] && this.maps[it.store].delete(String(it.id))) { this.log.push({ seq: ++this.seq, store: it.store, id: String(it.id), del: true }); out.push(it); }
    }
    if (out.length) this.touch();
    return out;
  }

  // Версия хранится отдельно для каждого станка: устаревшая правка одного станка
  // не должна блокировать или затирать правку другого.
  setState(state) {
    const before = new Map(((this.state && this.state.machines) || []).map(m => [String(m.id), JSON.stringify(m)]));
    const after = new Map(((state && state.machines) || []).map(m => [String(m.id), JSON.stringify(m)]));
    const ids = new Set([...before.keys(), ...after.keys()]);
    for (const id of ids) if (before.get(id) !== after.get(id)) this.machineVersions[id] = (this.machineVersions[id] || 0) + 1;
    this.state = state; this.stateVersion++; this.touch(); return this.stateVersion;
  }

  changesSince(since) {
    const out = { seq: this.seq, records: { events: [], history: [], defects: [] }, deleted: [], full: false };
    if (since < this.logFirst - 1) {
      out.full = true;
      for (const s of STORES) out.records[s] = this.all(s);
      return out;
    }
    const seen = new Set();
    for (let i = this.log.length - 1; i >= 0 && this.log[i].seq > since; i--) {
      const e = this.log[i], k = e.store + '|' + e.id;
      if (seen.has(k)) continue; seen.add(k);
      if (e.del) out.deleted.push({ store: e.store, id: e.id });
      else { const r = this.maps[e.store].get(e.id); if (r) out.records[e.store].push(r); }
    }
    return out;
  }

  trimLog() {
    if (this.log.length > 60000) { this.log.splice(0, 30000); this.logFirst = this.log[0].seq; }
  }

  touch() { this.dirty = true; if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.save(); }, 1500); }

  save() {
    if (!this.dirty) return;
    this.dirty = false;
    const data = { stateVersion: this.stateVersion, machineVersions: this.machineVersions, seq: this.seq, state: this.state, ls: this.ls,
      records: { events: this.all('events'), history: this.all('history'), defects: this.all('defects') } };
    const tmp = this.file + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, this.file); }
    catch (e) { console.error('[store] save failed:', e.message); this.dirty = true; }
  }
}

module.exports = { Store, STORES };

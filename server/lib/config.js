'use strict';
// Настройки сервера: data/config.json (создаётся при первом запуске; в Git не попадает)
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const DATA_DIR = process.env.CNC_DATA || path.join(__dirname, '..', '..', 'data');

function loadConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'config.json');
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* первый запуск */ }
  const cfg = Object.assign({
    port: 8080,
    key: '',                       // ключ доступа к API (вводится один раз в приложении)
    timezone: 'Europe/Kyiv',       // часовой пояс цеха: от него зависят границы смен
    tgToken: '', tgChat: '',       // Telegram: токен бота и общий чат
    sheetsUrl: '', sheetsSecret: '',   // Google Apps Script (необязательно)
    liveSheetsMin: 5,              // как часто обновлять лист «Сейчас», минут
  }, saved);
  if (!cfg.key) cfg.key = crypto.randomBytes(5).toString('hex');
  if (process.env.PORT) cfg.port = +process.env.PORT;
  if (process.env.CNC_KEY) cfg.key = process.env.CNC_KEY;
  saveConfig(cfg);
  return cfg;
}

function saveConfig(cfg) {
  const file = path.join(DATA_DIR, 'config.json');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

module.exports = { loadConfig, saveConfig, DATA_DIR };

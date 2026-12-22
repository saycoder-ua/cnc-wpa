#!/usr/bin/env node
'use strict';
// Вспомогательная утилита для установщиков и скриптов запуска (Windows, Android, Linux).
//   node info.js            — адреса и ключ доступа в понятном виде
//   node info.js --port     — только номер порта
//   node info.js --key      — только ключ
//   node info.js --ping     — код выхода 0, если сервер отвечает, иначе 1
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');

const DATA = process.env.CNC_DATA || path.join(__dirname, '..', '..', 'data');
let cfg = null;
try { cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8')); } catch (e) { /* сервер ещё не запускался */ }
const port = +process.env.PORT || (cfg && cfg.port) || 8080;
const arg = process.argv[2];

if (arg === '--port') { console.log(port); process.exit(0); }
if (arg === '--key')  { console.log(cfg ? cfg.key : ''); process.exit(cfg ? 0 : 1); }
if (arg === '--ping') {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: 2000 }, res => {
    let body = ''; res.on('data', d => { body += d; });
    res.on('end', () => process.exit(/cnc-plus-wpa/.test(body) ? 0 : 1));
  });
  req.on('timeout', () => { req.destroy(); process.exit(1); });
  req.on('error', () => process.exit(1));
  return;
}

const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
console.log('');
console.log('  Адрес на ЭТОМ устройстве:                 http://localhost:' + port);
if (ips.length) {
  console.log('  Адрес для телефонов и планшетов (Wi-Fi):  ' + ips.map(ip => 'http://' + ip + ':' + port).join('   '));
}
console.log('  Ключ доступа (вводится один раз:\n  «Настройки → Сервер → Ключ доступа»):      ' + (cfg ? cfg.key : '(появится после первого запуска сервера)'));
console.log('');

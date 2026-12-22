'use strict';
// Минимальная обёртка Bot API (без зависимостей). Для тестов адрес API можно подменить: TELEGRAM_API.
const BASE = (process.env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/$/, '');

function createTelegram(getToken) {
  async function call(method, body, isForm) {
    const token = getToken();
    if (!token) return { ok: false, error: 'no token' };
    try {
      const r = await fetch(`${BASE}/bot${token}/${method}`, isForm
        ? { method: 'POST', body }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await r.json();
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  return {
    async sendMessage(chat, text, parseMode = 'HTML') {
      const d = await call('sendMessage', { chat_id: chat, text, parse_mode: parseMode, disable_web_page_preview: true });
      if (!d.ok) console.error('[telegram] sendMessage:', d.description || d.error);
      return !!d.ok;
    },
    async sendDocument(chat, filename, content, caption, mime = 'text/csv') {
      const fd = new FormData();
      fd.append('chat_id', String(chat));
      fd.append('document', new Blob([content], { type: mime }), filename);
      if (caption) { fd.append('caption', caption); fd.append('parse_mode', 'HTML'); }
      const d = await call('sendDocument', fd, true);
      if (!d.ok) console.error('[telegram] sendDocument:', d.description || d.error);
      return !!d.ok;
    },
  };
}

module.exports = { createTelegram, BASE };

import * as config from './config.js';

export async function tgText(chat, text, html = false, markup = null) {
  try {
    return await (await fetch(`https://api.telegram.org/bot${config.BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...(html ? { parse_mode: 'HTML' } : {}), ...(markup ? { reply_markup: markup } : {}) }) })).json();
  } catch { return null; }
}

/** Send a file to a Telegram chat through the main bot. kind: photo | video | audio | voice | document */
export async function tgSendFile(chat, kind, buffer, filename, caption = '') {
  const field = { photo: 'photo', video: 'video', audio: 'audio', voice: 'voice', document: 'document' }[kind] || 'document';
  const fd = new FormData();
  fd.append('chat_id', String(chat));
  if (caption) fd.append('caption', caption.slice(0, 1000));
  fd.append(field, new Blob([buffer]), filename);
  const r = await (await fetch(`https://api.telegram.org/bot${config.BOT_TOKEN}/send${field[0].toUpperCase()}${field.slice(1)}`, { method: 'POST', body: fd })).json();
  if (!r.ok && kind !== 'document') return tgSendFile(chat, 'document', buffer, filename, caption);   // e.g. photo too large: send as file
  if (!r.ok) throw new Error(r.description);
}

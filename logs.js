import * as config from './config.js';
import { store } from './store.js';
import { sleep } from './util.js';

const queue = [];
let running = false;
export const hasAccess = (id) => {
  if (id === config.OWNER_ID) return true;
  const exp = store.get('access')[id];
  return exp !== undefined && (exp === 0 || exp > Date.now());
};

async function pump() {
  if (running) return; running = true;
  while (queue.length) {
    const [chat, text] = queue.shift();
    try {
      const r = await fetch(`https://api.telegram.org/bot${config.LOG_BOT_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: text.slice(0, 3900) }),
      });
      if (r.status === 429) { const j = await r.json().catch(() => ({})); queue.unshift([chat, text]); await sleep(((j.parameters?.retry_after) || 3) * 1000); }
    } catch { /* logging must never break the bot */ }
    await sleep(60);
  }
  running = false;
}

/** Queue a log line for the owner (always) and the Telegram user who hosts the account (if they have access). */
export function log(text, tgOwner, icon = 'ℹ️') {
  const line = `${icon} ${new Date().toISOString().slice(11, 19)} UTC\n${text}`;
  console.log(line.replace(/\n/g, ' | '));
  const to = new Set([config.OWNER_ID]);
  if (tgOwner && hasAccess(tgOwner)) to.add(tgOwner);
  for (const c of to) { if (queue.length < 500) queue.push([c, line]); }
  pump();
}

let uname = null;
export async function link() {
  if (uname === null) {
    try { const j = await (await fetch(`https://api.telegram.org/bot${config.LOG_BOT_TOKEN}/getMe`)).json(); uname = j.result?.username || ''; } catch { return null; }
  }
  return uname ? `https://t.me/${uname}` : null;
}

import * as config from './config.js';
import { store } from './store.js';
import { Account, ALL } from './account.js';
import { TG_MENU } from './menu.js';
import { hasAccess, link, log } from './logs.js';
import { tgText } from './tgapi.js';
import { WA_MENU, menuHtml, KEYBOARD, BUTTONS } from './menu.js';
import { sleep, digits, parseDuration, fmtDuration } from './util.js';

const API = `https://api.telegram.org/bot${config.BOT_TOKEN}`;
const call = async (method, body) => {
  const r = await fetch(`${API}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
};
const say = (chat, text, html = false, markup = null) => tgText(chat, text, html, markup);
async function sendMenus(chat) {          // Telegram commands, then WhatsApp commands; the button keyboard comes with the last piece
  const pieces = [...menuHtml(TG_MENU), ...menuHtml(WA_MENU)];
  for (let i = 0; i < pieces.length; i++) await say(chat, pieces[i], true, i === pieces.length - 1 ? KEYBOARD : null);
}

const waiting = new Map();                       // telegram id -> 'login' | 'attacklist'
const mine = (id) => [...ALL.values()].filter((a) => id === config.OWNER_ID || a.tgOwner === id);
const isOwner = (id) => id === config.OWNER_ID;

async function login(chat, id, raw, codeArg) {
  const num = digits(raw);
  let code = codeArg ? codeArg.toUpperCase() : config.PAIR_CODE;
  if (code === 'RANDOM') code = null;
  if (code && !/^[A-Z0-9]{8}$/.test(code)) return say(chat, 'The code must be exactly 8 letters/digits, e.g. /login 919876543210 HE11V10N  (or `random`)');
  if (num.length < 8 || num.length > 15) return say(chat, 'Send the number with country code, digits only, e.g. /login 919876543210');
  if (ALL.has(num)) return say(chat, `+${num} is already hosted`);
  const acc = new Account(num, id); acc.pairCode = code; ALL.set(num, acc);
  let done = false;
  const fail = (why) => { if (done) return; done = true; ALL.delete(num); say(chat, `❌ +${num}: ${why}`); };
  acc.onCode = (code) => say(chat, `🔗 Pairing code for +${num} (tap it to copy):\n\n<code>${code.replace('-', '')}</code>\n\nOn that phone: WhatsApp > Settings > Linked devices > Link a device > "Link with phone number instead", then type the code (1 and 0 are the digits one and zero, they stand for I, L and O). It expires in about a minute.`, true);
  acc.onOpen = () => { done = true; say(chat, `✅ +${num} is linked and hosted. Use !menu in any chat from that account.`); };
  acc.onFail = fail;
  setTimeout(() => { if (!acc.ready && !done && !acc.pairAsked) { fail('no pairing code received, try again'); acc.remove(); } }, 40000);
  await say(chat, `Requesting a pairing code for +${num} ...`);
  try { await acc.start(); } catch (e) { fail(e.message); acc.remove(); }
}

async function handle(msg) {
  const chat = msg.chat.id, id = msg.from?.id, text = (msg.text || '').trim();
  if (!id || !text) return;
  if (!hasAccess(id)) return say(chat, "⚠️ Access denied. You can't use this bot, you're not superior enough to vion.");
  const wait = waiting.get(id);
  if (wait && !text.startsWith('/')) {
    waiting.delete(id);
    if (wait === 'login') return login(chat, id, text.split(/\s+/)[0], text.split(/\s+/)[1]);
    if (wait === 'attacklist') return addAttackLines(chat, text);
  }
  const btn = BUTTONS[text.toLowerCase()]; if (btn) return handle({ ...msg, text: btn });
  const [head, ...argv] = text.split(/\s+/);
  const cmd = head.slice(1).split('@')[0].toLowerCase();
  const rest = text.slice(head.length).trim();
  if (!head.startsWith('/')) return;

  switch (cmd) {
    case 'start': case 'menu': case 'help': return sendMenus(chat);
    case 'wamenu': { const p = menuHtml(WA_MENU); for (let i = 0; i < p.length; i++) await say(chat, p[i], true, i === p.length - 1 ? KEYBOARD : null); return; }
    case 'login': return rest ? login(chat, id, argv[0], argv[1]) : (waiting.set(id, 'login'), say(chat, 'Send the WhatsApp number with country code (digits only).'));
    case 'accounts': {
      const l = mine(id); return say(chat, l.length ? l.map((a) => `${a.ready ? '🟢' : '🔴'} +${a.num}${a.paused ? ' (paused)' : ''}${isOwner(id) ? `  (tg ${a.tgOwner})` : ''}`).join('\n') : 'No hosted numbers. Use /login <number>');
    }
    case 'logout': {
      const a = mine(id).find((x) => x.num === digits(rest)); if (!a) return say(chat, 'usage: /logout <number> (see /accounts)');
      try { await a.sock?.logout(); } catch { /* already gone */ } a.remove(); return say(chat, `+${a.num} removed`);
    }
    case 'status': case 'ping': {
      const t0 = Date.now(); const l = mine(id);
      return say(chat, `${cmd === 'ping' ? '🏓 pong!' : '📊 STATUS'}  bot up ${fmtDuration(process.uptime() * 1000)}  tg ${Date.now() - t0} ms\n` +
        (l.length ? l.map((a) => a.statusText(null).replace(/\n━+\n/, '\n')).join('\n\n') : 'no hosted numbers'));
    }
    case 'setdelay': { const d = Number(argv[0]); if (!(d >= 0)) return say(chat, 'usage: /setdelay <seconds> e.g. 0.3'); store.set('delay', d); return say(chat, `delay set to ${d}s`); }
    case 'setworkers': { const n = Number(argv[0]); if (!(n >= 1 && n <= 30)) return say(chat, 'usage: /setworkers <1-30>'); store.set('workers', Math.floor(n)); return say(chat, `workers set to ${Math.floor(n)}`); }
    case 'add': case 'dis': {
      if (argv[0]?.toLowerCase() === 'attack' && cmd === 'add') {
        if (argv[1]?.toLowerCase() === 'list' && !text.includes('\n')) { waiting.set(id, 'attacklist'); return say(chat, 'Send the attack texts as lines (1. text, 2. text, ...).'); }
        if (argv[1]?.toLowerCase() === 'list') return addAttackLines(chat, text.split('\n').slice(1).join('\n'));
        const t = text.replace(/^\S+\s+attack\s*/i, '').trim(); if (!t) return say(chat, 'usage: /add attack <text>');
        store.set('attacks', [...store.get('attacks'), t]); return say(chat, `saved attack text #${store.get('attacks').length}`);
      }
      const n = digits(rest); if (n.length < 7) return say(chat, `usage: /${cmd} <whatsapp number>   or  /add attack <text>`);
      if (cmd === 'add') store.addTo('tg_admins', id, n); else store.removeFrom('tg_admins', id, n);
      return say(chat, `+${n} is ${cmd === 'add' ? 'now a FULL admin' : 'no longer an admin'} on your accounts`);
    }
    case 'admins': { const l = store.list('tg_admins', id); return say(chat, l.length ? l.map((x) => `+${x}`).join('\n') : 'no admins added from Telegram'); }
    case 'attacks': { const l = store.get('attacks'); return say(chat, l.length ? l.map((t, i) => `${i + 1}. ${t}`).join('\n') : 'no saved attack texts'); }
    case 'delattack': {
      if (argv[0] === 'all') { store.set('attacks', []); return say(chat, 'all attack texts deleted'); }
      const n = Number(argv[0]); const l = store.get('attacks'); if (!(n >= 1 && n <= l.length)) return say(chat, 'usage: /delattack <number | all>');
      l.splice(n - 1, 1); store.set('attacks', l); return say(chat, `deleted #${n}`);
    }
    case 'clear': if (argv[0] === 'attacks') { store.set('attacks', []); return say(chat, 'all attack texts deleted'); } return;
    case 'stopall': { let n = 0; for (const a of mine(id)) { n += a.counts(null) && Object.values(a.counts(null)).reduce((x, y) => x + y, 0); a.stopEverything(); } return say(chat, `stopped everything (${n})`); }
    case 'stopbot': case 'startbot': {
      const a = mine(id).find((x) => x.num === digits(rest)); if (!a) return say(chat, `usage: /${cmd} <number>`);
      a.paused = cmd === 'stopbot'; return say(chat, `+${a.num} ${a.paused ? 'paused' : 'resumed'}`);
    }
    case 'logs': { const l = await link(); return say(chat, l ? `Log bot: ${l}\nOpen it and press Start once.` : 'log bot unavailable'); }
    case 'access': case 'daccess': {
      if (!isOwner(id)) return say(chat, 'owner only');
      const uid = Number(argv[0]); if (!uid) return say(chat, `usage: /${cmd} <userid>${cmd === 'access' ? ' [30m|2h|7d]' : ''}`);
      if (cmd === 'daccess') { const a = store.get('access'); delete a[uid]; store.set('access', a); for (const x of mine(uid)) x.remove(); return say(chat, `access and accounts of ${uid} removed`); }
      const ms = argv[1] ? parseDuration(argv[1]) : 0; if (argv[1] && !ms) return say(chat, 'time like 30m, 2h, 7d, 1d12h');
      store.set('access', { ...store.get('access'), [uid]: ms ? Date.now() + ms : 0 });
      say(uid, ms ? `✅ You have access to vion's bot for ${fmtDuration(ms)}. Send /menu` : "✅ You have access to vion's bot. Send /menu");
      return say(chat, `${uid} has access ${ms ? `for ${fmtDuration(ms)}` : 'permanently'}`);
    }
    case 'restart': if (!isOwner(id)) return say(chat, 'owner only'); await say(chat, 'restarting ...'); setTimeout(() => process.exit(0), 500); return;
    default: return say(chat, 'unknown command. Try /menu');
  }
}

function addAttackLines(chat, text) {
  const lines = text.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
  if (!lines.length) return say(chat, 'no lines found');
  store.set('attacks', [...store.get('attacks'), ...lines]); return say(chat, `saved ${lines.length} attack text(s), total ${store.get('attacks').length}`);
}

export async function startTelegram() {
  await call('deleteWebhook', {}).catch(() => {});
  await call('setMyCommands', { commands: [['menu', 'Command list'], ['login', 'Host a WhatsApp number'], ['accounts', 'Your numbers'], ['logout', 'Remove a number'], ['status', 'Status'], ['ping', 'Ping'],
    ['add', 'Add attack text / admin'], ['dis', 'Remove admin'], ['attacks', 'Saved attack texts'], ['stopall', 'Stop everything'], ['logs', 'Log bot link']].map(([command, description]) => ({ command, description })) }).catch(() => {});
  // time-limited access: pause the accounts of users whose time ran out, resume on renewal
  setInterval(() => {
    for (const a of ALL.values()) {
      if (a.tgOwner === config.OWNER_ID) continue;
      if (!hasAccess(a.tgOwner) && !a.expired) { a.expired = true; a.paused = true; say(a.tgOwner, `⌛ Your access ended. +${a.num} is paused. Contact @${config.OWNER_USERNAME} to renew.`); }
      else if (hasAccess(a.tgOwner) && a.expired) { a.expired = false; a.paused = false; }
    }
  }, 60000).unref();
  let offset = 0;
  for (;;) {
    try {
      const r = await (await fetch(`${API}/getUpdates?timeout=30&offset=${offset}&allowed_updates=%5B%22message%22%5D`)).json();
      if (!r.ok) { console.error('telegram:', r.description); await sleep(3000); continue; }
      for (const u of r.result) { offset = u.update_id + 1; if (u.message) handle(u.message).catch((e) => { log(`telegram handler: ${e.message}`, config.OWNER_ID, '❌'); }); }
    } catch (e) { await sleep(2000); }
  }
}

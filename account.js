import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import makeWASocket, {
  useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage, DisconnectReason, Browsers, jidNormalizedUser, proto,
} from '@whiskeysockets/baileys';
import * as config from './config.js';
import { store } from './store.js';
import { log } from './logs.js';
import { sleep, digits } from './util.js';
import { WA_MENU, DENIED, STOP_KINDS, WA_COMMANDS } from './menu.js';
import * as media from './media.js';
import { tgSendFile, tgText } from './tgapi.js';

export const ALL = new Map();            // number -> Account (every hosted account, any Telegram user)
const MEDIA_KINDS = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker' };
const mediaOf = (message) => { const c = unwrap(message); const k = Object.keys(MEDIA_KINDS).find((x) => c[x]); return k ? { key: k, kind: MEDIA_KINDS[k], inner: c[k] } : null; };
const isViewOnce = (message) => !!(message?.viewOnceMessage || message?.viewOnceMessageV2 || message?.viewOnceMessageV2Extension || mediaOf(message)?.inner?.viewOnce);
const NC_HEARTS = ['🤍', '🩷', '🩶', '🖤'];
const ZWSP = '\u200b';                   // the bot's own messages start with it, so they are never read as commands
const Stub = proto.WebMessageInfo.StubType;

// ---------------------------------------------------------------- message helpers
const unwrap = (msg) => {
  let x = msg;
  for (let i = 0; i < 4 && x; i++) {
    const n = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x.viewOnceMessageV2?.message || x.viewOnceMessageV2Extension?.message || x.documentWithCaptionMessage?.message;
    if (!n) break; x = n;
  }
  return x || {};
};
const bodyOf = (m) => {
  const c = unwrap(m.message);
  return c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || '';
};
const ctxOf = (m) => {
  const c = unwrap(m.message);
  for (const k of Object.keys(c)) if (c[k] && typeof c[k] === 'object' && c[k].contextInfo) return c[k].contextInfo;
  return null;
};

export class Account {
  constructor(num, tgOwner) {
    this.num = digits(num); this.tgOwner = Number(tgOwner);
    this.dir = path.join(config.ACCOUNTS_DIR, this.num);
    this.sock = null; this.ready = false; this.paused = false; this.removed = false;
    this.startTs = Date.now();
    this.tasks = new Map();              // "kind|chat|num" -> {stop}
    this.swipe1 = new Map(); this.swipe2 = new Map(); this.sreact = new Map(); this.react = new Map();
    this.nclocks = new Map(); this.pfplocks = new Set();
    this.viewOnce = new Map();            // message id -> {buffer, kind, mimetype, from}: view-once media saved the moment it arrives
    this.latest = new Map();             // "chat|num" -> last message of that person
    this.seen = new Set(); this.denied = new Map(); this.lastErr = 0; this.pairAsked = false;
    this.onCode = null; this.onFail = null; this.onOpen = null;
    this.pairCode = null;                // custom 8-character pairing code (null = random)
  }

  // ------------------------------------------------------------ logging
  log(text, icon) { log(`📱 +${this.num}\n${text}`, this.tgOwner, icon); }
  errLog(what, e) {                      // errors are logged at most every 15 s: a loop that keeps failing must not flood
    if (Date.now() - this.lastErr < 15000) return;
    this.lastErr = Date.now();
    this.log(`${what}: ${e?.message || e}`, '⚠️');
  }
  setMeta() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, 'meta.json'), JSON.stringify({ num: this.num, tg_owner: this.tgOwner })); }

  // ------------------------------------------------------------ connection
  async start() {
    if (this.removed) return;
    this.setMeta();
    const { state, saveCreds } = await useMultiFileAuthState(path.join(this.dir, 'auth'));
    let version; try { version = (await fetchLatestBaileysVersion()).version; } catch { /* library default */ }
    const sock = makeWASocket({
      auth: state, version, logger: pino({ level: 'silent' }), browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false, syncFullHistory: false, getMessage: async () => undefined,
    });
    this.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (u) => this.onConn(u, state).catch((e) => this.errLog('connection', e)));
    sock.ev.on('messages.upsert', ({ messages }) => { for (const m of messages) this.onMessage(m).catch((e) => this.errLog('message', e)); });
    sock.ev.on('groups.update', (ups) => { for (const g of ups) if (g.subject !== undefined) this.checkLock(g.id, g.subject); });
  }

  async onConn(u, state) {
    const { connection, lastDisconnect, qr } = u;
    if (qr && !state.creds.registered && !this.pairAsked) {          // first link: ask WhatsApp for the 8-character code
      this.pairAsked = true;
      try {
        const code = await this.sock.requestPairingCode(this.num, this.pairCode || undefined);
        this.onCode?.(code.match(/.{1,4}/g).join('-'));
      } catch (e) { this.pairAsked = false; this.onFail?.(`could not get a pairing code: ${e.message}`); }
    }
    if (connection === 'open') {
      this.ready = true; this.pairAsked = true; this.jid = jidNormalizedUser(this.sock.user.id);
      this.log('✅ connected', '✅');
      if (this.wasOffline !== false) tgText(this.tgOwner, `🟢 +${this.num} is ONLINE`);
      this.wasOffline = false; this.onOpen?.(); this.onOpen = null; this.onCode = null;
    }
    if (connection === 'close') {
      const wasReady = this.ready; this.ready = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (this.removed) return;
      if (code === DisconnectReason.loggedOut) { this.log('logged out from WhatsApp, account removed', '🚪'); this.onFail?.('logged out'); return this.remove(); }
      if (!state.creds.registered && code !== DisconnectReason.restartRequired) {
        this.onFail?.('the pairing code expired or was not entered. Send /login again'); return this.remove();
      }
      if (wasReady) { this.wasOffline = true; tgText(this.tgOwner, `🔴 +${this.num} is OFFLINE (reconnecting)`); }
      setTimeout(() => this.start().catch((e) => this.errLog('reconnect', e)), code === DisconnectReason.restartRequired ? 500 : 3000);
    }
  }

  stopEverything() { for (const t of this.tasks.values()) t.stop = true; this.tasks.clear();
    this.swipe1.clear(); this.swipe2.clear(); this.sreact.clear(); this.react.clear(); this.nclocks.clear(); this.pfplocks.clear(); }

  remove(purge = true) {
    this.removed = true; this.stopEverything(); ALL.delete(this.num);
    try { this.sock?.end(undefined); } catch { /* already closed */ }
    if (purge) fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // ------------------------------------------------------------ settings
  delay(chat) { const d = store.get('chat_delays')[`${this.num}:${chat}`]; return Number(d ?? store.get('delay')); }
  workers() { return Math.max(1, Math.min(30, Number(store.get('workers')))); }
  isTgAdmin(n) { return store.list('tg_admins', this.tgOwner).includes(n); }
  isAdmin(n) { return this.isTgAdmin(n) || store.list('wa_admins', this.num).includes(n); }

  // ------------------------------------------------------------ identity
  async toNum(jid) {                     // any jid (phone or lid) -> phone number digits
    if (!jid) return '';
    if (jid.endsWith('@lid')) {
      try { const pn = await this.sock.signalRepository.lidMapping.getPNForLID(jid); if (pn) return digits(pn); } catch { /* not mapped */ }
    }
    return digits(jid);
  }
  async senderNum(m) {
    const k = m.key;
    if (k.fromMe) return this.num;
    const j = k.participantPn || k.participantAlt || k.senderPn || k.participant || k.remoteJidAlt || k.remoteJid;
    return this.toNum(j);
  }
  /** Who a command points at: mention, then number in the text, then the person being replied to. */
  async target(m, arg) {
    const ctx = ctxOf(m);
    let jid = ctx?.mentionedJid?.[0];
    if (!jid && arg && digits(arg).length >= 7) jid = `${digits(arg)}@s.whatsapp.net`;
    if (!jid && ctx?.participant) jid = ctx.participant;
    if (!jid) return null;
    return { jid, num: await this.toNum(jid) };
  }

  // ------------------------------------------------------------ sending
  async send(chat, content, quoted) {
    if (content.text && /^[!-]/.test(content.text)) content = { ...content, text: ZWSP + content.text };
    return this.sock.sendMessage(chat, content, quoted ? { quoted } : undefined);
  }

  // ------------------------------------------------------------ task runner
  startTask(key, fn, workers = this.workers(), chat = '') {
    this.stopTask(key);
    const t = { stop: false };
    this.tasks.set(key, t);
    const gap = () => Math.max(0, this.delay(chat) * 1000);
    for (let i = 0; i < workers; i++) {
      (async () => {
        await this.nap(t, i * Math.max(config.WORKER_GAP * 1000, gap() / workers));
        while (!t.stop) {
          if (this.paused || !this.ready) { await this.nap(t, 500); continue; }
          try { await fn(t); } catch (e) { this.errLog(`${key.split('|')[0]} failed, still trying`, e); }   // never stops on an error
          await this.nap(t, gap());
        }
      })();
    }
    return t;
  }
  stopTask(key) { const t = this.tasks.get(key); if (t) { t.stop = true; this.tasks.delete(key); return true; } return false; }
  async nap(t, ms) { const end = Date.now() + ms; while (!t.stop && Date.now() < end) await sleep(Math.min(100, end - Date.now())); }

  /** Stop things of one kind in one chat. Everything is a flag/map change, so it takes effect at once. */
  stopChat(chat, kind = null, num = null) {
    let n = 0;
    for (const key of [...this.tasks.keys()]) {
      const [k, c, u] = key.split('|');
      if (c !== chat || (kind && kind !== k) || (num && u !== num)) continue;
      this.stopTask(key); n++;
    }
    const sweep = (map, k, byUser) => {
      if (kind && kind !== k) return;
      for (const key of [...map.keys()]) {
        if (byUser ? (!key.startsWith(chat + '|') || (num && key.split('|')[1] !== num)) : (key !== chat || num)) continue;
        map.delete(key); n++;
      }
    };
    sweep(this.swipe1, 'swipe1', true); sweep(this.react, 'react', true);
    sweep(this.swipe2, 'swipe2', false); sweep(this.sreact, 'sreact', false); sweep(this.nclocks, 'nclock', false);
    if ((!kind || kind === 'nopfp') && !num && this.pfplocks.delete(chat)) n++;
    return n;
  }

  // ------------------------------------------------------------ name lock / photo lock
  checkLock(chat, subject) {
    const lock = this.nclocks.get(chat);
    if (!lock || subject === lock.title || lock.fixing) return;
    this.fixLock(chat).catch(() => {});
  }
  async fixLock(chat) {
    const lock = this.nclocks.get(chat); if (!lock) return;
    lock.fixing = true;
    try {
      while (this.nclocks.get(chat) === lock) {            // retries until it sticks or you stop it; a failure never ends it
        try { await this.sock.groupUpdateSubject(chat, lock.title); lock.fails = 0; return; }
        catch (e) { lock.fails = (lock.fails || 0) + 1; this.errLog(`!nclock rename failed (${lock.fails} in a row), retrying`, e); }
        await sleep(config.NC_GAP * 1000);
      }
    } finally { lock.fixing = false; }
  }
  async removePhoto(chat) {
    if (Date.now() - (this.pfpAt || 0) < 1000) return; this.pfpAt = Date.now();
    try { await this.sock.removeProfilePicture(chat); } catch (e) { this.errLog('!nopfp could not remove the photo', e); }
  }

  // ------------------------------------------------------------ incoming
  async onMessage(m) {
    if (!m.message && !m.messageStubType) return;
    const id = m.key.id; if (this.seen.has(id)) return;
    this.seen.add(id); if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value);
    const ts = Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0) * 1000;
    if (ts && ts < this.startTs - 5000) return;                      // history, not new
    const chat = m.key.remoteJid;
    if (!chat || chat === 'status@broadcast') return;
    const isGroup = chat.endsWith('@g.us');

    if (m.messageStubType) {                                           // system events: name / photo changes
      if (m.messageStubType === Stub.GROUP_CHANGE_ICON && this.pfplocks.has(chat) && !m.key.fromMe) this.removePhoto(chat);
      if (m.messageStubType === Stub.GROUP_CHANGE_SUBJECT && this.nclocks.has(chat)) this.checkLock(chat, m.messageStubParameters?.[0]);
      return;
    }
    if (!m.key.fromMe && isViewOnce(m.message)) this.saveViewOnce(m).catch((e) => this.errLog('could not save a view-once message', e));
    const text = bodyOf(m).trim();
    if (text.startsWith(ZWSP)) return;                                 // our own bot messages
    const num = await this.senderNum(m);
    if (num) this.latest.set(`${chat}|${num}`, m);
    const owner = !!m.key.fromMe;
    const admin = owner || this.isAdmin(num);
    const first = text.split(/\s+/)[0].toLowerCase();

    // ---- stop commands: handled first, with nothing awaited before the stop itself
    const stopKind = first === '!stopall' ? 'all' : (first.startsWith('-') && STOP_KINDS.includes(first.slice(1)) ? first.slice(1) : null);
    if (stopKind) {
      if (!admin) return this.deny(chat, num, m, 'stop');
      let who = null;
      if (['swipe1', 'attack', 'react'].includes(stopKind)) { const t = await this.target(m, text.split(/\s+/)[1]); who = t?.num || null; }
      const n = this.stopChat(chat, stopKind === 'all' ? null : stopKind, who);
      this.log(`${text.slice(0, 100)}\nby +${num} in ${chat}: stopped ${n}`, '⏹');
      return this.send(chat, { text: n ? `stopped ${stopKind === 'all' ? 'everything' : stopKind} in this chat (${n})` : `no ${stopKind} running in this chat` }, m);
    }

    if (text.startsWith('!')) {
      const cmd = first.slice(1);
      if (!admin) return this.deny(chat, num, m, cmd);
      if (this.paused && !['startbot', 'status', 'ping', 'menu'].includes(cmd)) return;
      this.log(`${text.slice(0, 200)}\nby +${num} in ${chat}`, '▶️');
      try { await this.command(m, chat, isGroup, text, cmd, owner, num); }
      catch (e) { this.log(`command failed: ${text.slice(0, 100)}\n${e?.message || e}`, '❌'); await this.send(chat, { text: `error: ${String(e?.message || e).slice(0, 80)}` }, m).catch(() => {}); }
      return;
    }

    // ---- passive features (never on bot messages)
    if (owner && this.sreact.has(chat)) this.reactTo(m, this.sreact.get(chat), () => this.sreact.has(chat));
    else if (!owner && this.react.has(`${chat}|${num}`)) this.reactTo(m, this.react.get(`${chat}|${num}`), () => this.react.has(`${chat}|${num}`));
    if (!owner && !ALL.has(num)) {                                      // never answer our own other accounts: no loops
      if (this.swipe2.has(chat)) this.replyBurst(chat, m, this.swipe2.get(chat), () => this.swipe2.has(chat), []);
      const t1 = this.swipe1.get(`${chat}|${num}`);
      if (t1 !== undefined) this.replyBurst(chat, m, t1, () => this.swipe1.has(`${chat}|${num}`), [`${num}@s.whatsapp.net`], true);
    }
  }

  async saveViewOnce(m) {                 // downloaded right away: a view-once file is only fetchable for a short time
    const mo = mediaOf(m.message); if (!mo) return;
    const buffer = await downloadMediaMessage(m, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: this.sock.updateMediaMessage });
    if (buffer.length > 60e6) return;
    this.viewOnce.set(m.key.id, { buffer, kind: mo.kind, mimetype: mo.inner.mimetype, from: await this.senderNum(m) });
    if (this.viewOnce.size > 20) this.viewOnce.delete(this.viewOnce.keys().next().value);
  }

  /** Send a downloaded media file to you: the hosted account's own chat on WhatsApp and your Telegram. */
  async deliver(media, caption) {
    const { buffer, kind, mimetype } = media;
    const ext = (mimetype || '').split('/')[1]?.split(';')[0] || 'bin';
    const content = kind === 'image' ? { image: buffer, caption } : kind === 'video' ? { video: buffer, caption }
      : kind === 'audio' ? { audio: buffer, mimetype: mimetype || 'audio/ogg' } : { document: buffer, mimetype: mimetype || 'application/octet-stream', fileName: `file.${ext}` };
    const out = [];
    try { await this.send(this.jid, content); out.push('WhatsApp (your own chat)'); } catch (e) { this.errLog('!download to WhatsApp failed', e); }
    try { await tgSendFile(this.tgOwner, { image: 'photo', video: 'video', audio: 'audio' }[kind] || 'document', buffer, `file.${ext}`, caption); out.push('Telegram'); }
    catch (e) { this.errLog('!download to Telegram failed (open the main bot and press Start)', e); }
    return out;
  }

  reactTo(m, emoji, alive) {
    if (!alive()) return;
    this.sock.sendMessage(m.key.remoteJid, { react: { text: emoji, key: m.key } }).catch((e) => this.errLog('react failed', e));
  }
  replyBurst(chat, m, text, alive, mentions, mention = false) {
    const n = ALL.size ? [...ALL.keys()].indexOf(this.num) : 0;
    (async () => {
      await sleep(Math.max(0, n) * config.WORKER_GAP * 1000);
      if (!alive() || this.paused) return;
      const body = mention ? `@${mentions[0].split('@')[0]} ${text}` : text;
      await this.send(chat, { text: body, mentions }, m);
    })().catch((e) => this.errLog('reply failed', e));
  }

  deny(chat, num, m, word) {
    if (word !== 'stop' && !WA_COMMANDS.includes(word)) return;
    const k = `${chat}|${num}`; if (Date.now() - (this.denied.get(k) || 0) < 15000) return;
    this.denied.set(k, Date.now());
    this.log(`blocked !${word} from non-admin +${num} in ${chat}`, '🚫');
    this.send(chat, { text: DENIED }, m).catch(() => {});
  }

  // ------------------------------------------------------------ commands
  async command(m, chat, isGroup, text, cmd, owner, num) {
    const parts = text.split(/\s+/); const args = parts.slice(1);
    const rest = text.slice(parts[0].length).trim();
    const say = (t) => this.send(chat, { text: t }, m);
    const needGroup = () => { if (!isGroup) { say('this works in group chats'); return false; } return true; };
    const fullAdmin = owner || this.isTgAdmin(num);     // only the hosted account and admins added from Telegram
    const ctx = ctxOf(m);
    const quoted = () => ctx?.stanzaId ? { key: { remoteJid: chat, id: ctx.stanzaId, participant: ctx.participant, fromMe: digits(ctx.participant) === this.num }, message: ctx.quotedMessage || {} } : null;

    switch (cmd) {
      case 'menu': return say(WA_MENU);
      case 'ping': return say(`🏓 pong! ${this.ready ? '🟢' : '🔴'} ${Math.max(0, Date.now() - Number(m.messageTimestamp || 0) * 1000)} ms`);
      case 'status': return say(this.statusText(chat));
      case 'stopbot': case 'startbot': {
        if (!fullAdmin) return say('only the hosted account or an admin added from Telegram can do this');
        if (args[0] && digits(args[0]) !== this.num) return;                       // addressed to another hosted account
        this.paused = cmd === 'stopbot';
        return say(this.paused ? `⏸ +${this.num} paused. !startbot resumes` : `▶️ +${this.num} resumed`);
      }
      case 'setworkers': { const n = Number(args[0]); if (!(n >= 1 && n <= 30)) return say('usage: !setworkers <1-30>'); store.set('workers', Math.floor(n)); return say(`workers set to ${Math.floor(n)}`); }
      case 'setdelay': {
        const cd = { ...store.get('chat_delays') }; const key = `${this.num}:${chat}`;
        if (['reset', 'default'].includes((args[0] || '').toLowerCase())) { delete cd[key]; store.set('chat_delays', cd); return say(`this chat now uses the default delay (${store.get('delay')}s)`); }
        const d = Number(args[0]); if (!(d >= 0)) return say('usage: !setdelay <seconds> e.g. 0.3');
        cd[key] = d; store.set('chat_delays', cd); return say(`delay for this chat set to ${d}s`);
      }
      case 'add': case 'dis': case 'admin': {
        if (!fullAdmin) return say('only the hosted account or an admin added from Telegram can use this');
        const t = await this.target(m, args[0]); if (!t) return say(`usage: !${cmd} @user`);
        if (cmd === 'admin') {
          if (!needGroup()) return;
          await this.sock.groupParticipantsUpdate(chat, [t.jid], 'promote');
          return say(`+${t.num} is now a group admin`);
        }
        if (cmd === 'add') store.addTo('wa_admins', this.num, t.num); else store.removeFrom('wa_admins', this.num, t.num);
        return say(`+${t.num} is ${cmd === 'add' ? 'now' : 'no longer'} an admin`);
      }
      case 'download': case 'dl': {
        if (!ctx?.stanzaId) return say('reply to a view-once (or any photo / video / voice) message with !download');
        let med = this.viewOnce.get(ctx.stanzaId);
        if (!med && ctx.quotedMessage && mediaOf(ctx.quotedMessage)) {         // not saved on arrival: try the quoted copy
          try {
            const mo = mediaOf(ctx.quotedMessage);
            const buffer = await downloadMediaMessage({ key: { remoteJid: chat, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage }, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: this.sock.updateMediaMessage });
            med = { buffer, kind: mo.kind, mimetype: mo.inner.mimetype };
          } catch { /* handled below */ }
        }
        if (!med) return say("can't get that one: view-once media is only saved if it arrived while the bot was online and connected");
        const where = await this.deliver(med, 'downloaded');
        return say(where.length ? `sent to your ${where.join(' and ')}` : 'downloaded, but sending failed (see the log bot)');
      }
      case 'song': {
        if (!rest) return say('usage: !song <name>');
        await say(`🔎 searching: ${rest}`);
        const { buffer, title } = await media.song(rest);
        return this.send(chat, { audio: buffer, mimetype: 'audio/mpeg', fileName: `${title}.mp3` }, m);
      }
      case 'tts': {
        let lang = 'en', t = rest; const lm = args[0]?.match(/^-([a-z]{2}(?:-[A-Z]{2})?)$/);
        if (lm) { lang = lm[1]; t = rest.slice(args[0].length).trim(); }
        if (!t) return say('usage: !tts <text>   (language: !tts -hi namaste)');
        const audio = await media.tts(t, lang);
        return this.send(chat, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, m);
      }
      case 'pfp': {
        const t = (await this.target(m, args[0])) || { jid: isGroup ? chat : m.key.remoteJid, num: '' };
        let url; try { url = await this.sock.profilePictureUrl(t.jid, 'image'); } catch { /* none / hidden */ }
        if (!url) return say('no profile picture (none set, or hidden from this account)');
        const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
        return this.send(chat, { image: buf, caption: t.num ? `+${t.num}` : '' }, m);
      }
      case 'swipe': {
        const q = quoted(); if (!q) return say('reply to the target message with !swipe <text>');
        if (!rest) return say('usage: !swipe <text> (as a reply)');
        this.startTask(`swipe|${chat}|`, () => this.send(chat, { text: rest }, q), this.workers(), chat);
        return say('swiping. Stop with -swipe or !stopall');
      }
      case 'swipe1': {
        const t = await this.target(m, args[0]); const msg = parts.slice(2).join(' ');
        if (!t || !msg) return say('usage: !swipe1 @username <text>');
        this.swipe1.set(`${chat}|${t.num}`, msg); return say(`replying to every new message from +${t.num}. Stop with -swipe1`);
      }
      case 'swipe2': if (!rest) return say('usage: !swipe2 <text>'); this.swipe2.set(chat, rest); return say('replying to every new message in this chat. Stop with -swipe2');
      case 'sreact': if (!rest) return say('usage: !sreact <emoji>'); this.sreact.set(chat, args[0]); return say(`reacting ${args[0]} to every message you send here. Stop with -sreact`);
      case 'react': {
        if (!args[0]) return say('usage: !react <emoji> (as a reply to the person\'s message)');
        const t = await this.target(m, null); if (!t) return say("reply to that person's message with !react <emoji>");
        this.react.set(`${chat}|${t.num}`, args[0]); return say(`reacting ${args[0]} to every new message from +${t.num}. Stop with -react`);
      }
      case 'attack': {
        const t = await this.target(m, args[0]); if (!t) return say('usage: !attack @username');
        const texts = store.get('attacks'); if (!texts.length) return say('no attack texts saved. Use /add attack <text> in Telegram');
        let i = 0;
        this.startTask(`attack|${chat}|${t.num}`, async () => {
          const tx = store.get('attacks'); const last = this.latest.get(`${chat}|${t.num}`);
          if (!tx.length || !last) return;
          await this.send(chat, { text: `@${t.num} ${tx[i++ % tx.length]}`, mentions: [t.jid] }, last);
        }, this.workers(), chat);
        return say(`attacking +${t.num}. Stop with -attack or !stopall`);
      }
      case 'nc': {
        if (!rest) return say('usage: !nc <text>'); if (!needGroup()) return;
        this.nclocks.delete(chat);
        let hi = 0, nextAt = 0;
        this.startTask(`nc|${chat}|`, async (t) => {                       // one rename per NC_GAP for the whole chat, whatever the workers
          const slot = Math.max(Date.now(), nextAt); nextAt = slot + Math.max(config.NC_GAP * 1000, this.delay(chat) * 1000);
          await this.nap(t, slot - Date.now()); if (t.stop) return;
          await this.sock.groupUpdateSubject(chat, `${rest} ${NC_HEARTS[hi++ % NC_HEARTS.length]}`);
        }, this.workers(), chat);
        return say('changing the group name in a loop. Stop with -nc or !stopall');
      }
      case 'nclock': {
        if (!rest) return say('usage: !nclock <text>'); if (!needGroup()) return;
        this.stopTask(`nc|${chat}|`);
        this.nclocks.set(chat, { title: rest }); this.fixLock(chat).catch(() => {});
        return say(`name locked to: ${rest}. Stop with -nclock`);
      }
      case 'nopfp': {
        if (!needGroup()) return; this.pfplocks.add(chat); this.pfpAt = 0;
        await this.removePhoto(chat);
        return say('nopfp on: the group photo is removed every time someone changes it. Stop with -nopfp');
      }
      case 'kick': {
        if (!needGroup()) return; const t = await this.target(m, args[0]); if (!t) return say('usage: !kick @username');
        if (ALL.has(t.num)) return say("can't kick a hosted account");
        await this.sock.groupParticipantsUpdate(chat, [t.jid], 'remove'); return say(`kicked +${t.num}`);
      }
      case 'addmem': {
        if (!needGroup()) return; const n = digits(args[0]); if (n.length < 7) return say('usage: !addmem <number with country code>');
        const r = await this.sock.groupParticipantsUpdate(chat, [`${n}@s.whatsapp.net`], 'add');
        return say(r?.[0]?.status && String(r[0].status) !== '200' ? `could not add +${n} (status ${r[0].status})` : `added +${n}`);
      }
      case 'addbots': {
        if (!needGroup()) return;
        const bots = [...ALL.values()].filter((a) => a !== this && a.tgOwner === this.tgOwner && a.ready).map((a) => `${a.num}@s.whatsapp.net`);
        if (!bots.length) return say('no other hosted accounts of yours to add');
        await this.sock.groupParticipantsUpdate(chat, bots, 'add'); return say(`added ${bots.length} hosted account(s)`);
      }
      case 'approve': {
        if (!needGroup()) return;
        const list = await this.sock.groupRequestParticipantsList(chat);
        const jids = list.map((x) => x.jid || x.phone_number).filter(Boolean);
        if (!jids.length) return say('no pending requests in this chat');
        await this.sock.groupRequestParticipantsUpdate(chat, jids, 'approve'); return say(`approved ${jids.length} pending member(s)`);
      }
      default: return say('unknown command. Try !menu');
    }
  }

  counts(chat) {
    const here = (k) => (chat ? k.startsWith(chat) || k === chat : true);
    const c = { swipe: 0, attack: 0, nc: 0 };
    for (const k of this.tasks.keys()) { const [kind, ch] = k.split('|'); if (!chat || ch === chat) c[kind] = (c[kind] || 0) + 1; }
    return { ...c, swipe1: [...this.swipe1.keys()].filter(here).length, swipe2: [...this.swipe2.keys()].filter(here).length,
      sreact: [...this.sreact.keys()].filter(here).length, react: [...this.react.keys()].filter(here).length,
      nclock: [...this.nclocks.keys()].filter(here).length, nopfp: [...this.pfplocks].filter(here).length };
  }
  statusText(chat) {
    const c = this.counts(chat); const run = Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    return `📊 STATUS +${this.num}\n━━━━━━━━━━━━\n${this.ready ? '🟢 connected' : '🔴 not connected'}${this.paused ? ' (paused)' : ''}\n` +
      `workers: ${this.workers()}   delay: ${this.delay(chat)}s\n${run.length ? run.join('\n') : 'nothing running in this chat'}`;
  }
}

/** Load every saved account from disk (after a restart). */
export async function loadAll() {
  for (const d of fs.existsSync(config.ACCOUNTS_DIR) ? fs.readdirSync(config.ACCOUNTS_DIR) : []) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(config.ACCOUNTS_DIR, d, 'meta.json'), 'utf8'));
      if (!fs.existsSync(path.join(config.ACCOUNTS_DIR, d, 'auth', 'creds.json'))) continue;
      const a = new Account(meta.num, meta.tg_owner); ALL.set(a.num, a);
      await a.start();
    } catch (e) { console.error('could not load account', d, e.message); }
  }
}

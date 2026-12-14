import * as config from './config.js';
import { loadAll } from './account.js';
import { startTelegram } from './tg.js';
import { log } from './logs.js';
import { tgText } from './tgapi.js';
import { ALL } from './account.js';

// One bad WhatsApp event must never take the whole bot down: log it and keep running.
process.on('uncaughtException', (e) => { console.error('uncaught', e); log(`uncaught: ${e?.message || e}`, null, '❌'); });
process.on('unhandledRejection', (e) => { console.error('unhandled', e); log(`unhandled: ${e?.message || e}`, null, '❌'); });


await loadAll();
const hosts = () => new Set([config.OWNER_ID, ...[...ALL.values()].map((a) => a.tgOwner)]);
const announce = (t) => Promise.all([...hosts()].map((c) => tgText(c, t)));
log('ONLINE', null, '✅'); announce('🟢 Bot is ONLINE');
let bye = false;                         // OFFLINE is sent when the bot is stopped normally (stop button, restart, Ctrl+C)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, async () => {
  if (bye) return; bye = true;
  await Promise.race([announce('🔴 Bot is OFFLINE'), new Promise((r) => setTimeout(r, 3000))]);
  log('OFFLINE', null, '🔴'); setTimeout(() => process.exit(0), 500);
});
await startTelegram();

const L = '──────────────';
const row = (c, d) => `${c}\n${d}\n${L}\n`;

export const WA_MENU = `vion's bot command list\n${L}\n` +
  row('!menu', 'Show this list.') +
  row('!ping', 'Reply with pong and the response time.') +
  row('!status', 'Show what is running in this chat.') +
  row('!song <name>', 'Search a song and send it as audio.') +
  row('!tts <text>', 'Send your text as a voice note. Add a language first: !tts -hi namaste') +
  row('!download', 'Reply to a view-once (or any photo / video / voice) message: sends the file to your own chat and your Telegram.') +
  row('!pfp [@user | number]', "Send that person's profile picture (reply to them, mention them, or give a number).") +
  row('!swipe <text>', 'Reply to a message; keeps replying to it with the text until stopped.') +
  row('!swipe1 @user <text>', 'Reply once to every new message that person sends, until stopped.') +
  row('!swipe2 <text>', 'Reply once to every new message anyone sends in this chat, until stopped.') +
  row('!attack @user', 'Reply-swipe that person with the saved attack texts.') +
  row('!sreact <emoji>', 'React to every new message sent from this account in this chat.') +
  row('!react <emoji>', "Reply to someone's message: reacts to all their new messages.") +
  row('!nc <text>', "Change this group's name in a loop: your text plus 🤍 🩷 🩶 🖤.") +
  row('!nclock <text>', "Lock this group's name; renamed back whenever changed.") +
  row('!nopfp', "Remove this group's photo every time someone changes it.") +
  row('!kick @user', 'Remove that person from this group (account must be group admin).') +
  row('!addmem <number>', 'Add that number to this group.') +
  row('!addbots', 'Add every hosted account of yours to this group.') +
  row('!approve', 'Approve every pending join request in this group.') +
  row('!admin @user', 'Make that person a group admin (hosted account / Telegram-added admins only).') +
  row('!add @user', 'Give bot admin access (hosted account / Telegram-added admins only).') +
  row('!dis @user', 'Remove bot admin access (hosted account / Telegram-added admins only).') +
  row('!setdelay <seconds>', 'Reply speed for THIS chat (!setdelay reset = default).') +
  row('!setworkers <1-30>', 'Parallel senders per loop.') +
  row('!stopbot [number]', 'Pause this account (remembers running tasks).') +
  row('!startbot [number]', 'Resume it.') +
  row('-swipe  -swipe1  -swipe2  -attack  -sreact  -react  -nc  -nclock  -nopfp', 'Stop that command in this chat.') +
  row('!stopall', 'Stop everything in this chat.') +
  "vion's bot";

export const TG_MENU = `vion's bot - Telegram commands\n${L}\n` +
  row('/login <number> [code]', 'Host a WhatsApp number (country code, digits only). The pairing code is HE11V10N (reads HEILVION), or give your own 8 letters/digits, or `random`. Then: WhatsApp > Linked devices > Link a device > Link with phone number instead, type the code.') +
  row('/wamenu', 'Show the WhatsApp (!) command list.') +
  row('/accounts', 'List your hosted numbers.') +
  row('/logout <number>', 'Stop hosting that number and remove it.') +
  row('/status  /ping', 'State of the bot and every hosted number.') +
  row('/setdelay <seconds>', 'Default reply speed.') +
  row('/setworkers <1-30>', 'Parallel senders per loop.') +
  row('/add attack <text>', 'Save an attack text (repeat to build the list).') +
  row('/add attack list', 'Send the texts as lines in the same message (1. text, 2. text ...).') +
  row('/attacks', 'Show saved attack texts.') +
  row('/delattack <n | all>   /clear attacks', 'Delete attack texts.') +
  row('/add <number>', 'Make that WhatsApp number a FULL admin on all your hosted accounts (may use !add, !dis, !admin, !stopbot).') +
  row('/dis <number>', 'Remove that admin.') +
  row('/admins', 'List your Telegram-added admins.') +
  row('/stopall', 'Stop everything on your accounts.') +
  row('/stopbot <number>  /startbot <number>', 'Pause / resume one account.') +
  row('/logs', 'Link to the log bot.') +
  row('/access <userid> [30m|2h|7d]', 'Owner only: let a Telegram user host numbers (optionally time limited).') +
  row('/daccess <userid>', 'Owner only: remove their access and accounts.') +
  row('/restart', 'Owner only: restart the bot.') +
  "vion's bot";

const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Menu text -> Telegram HTML pieces (each under the 4096 limit): command plain, description bold, like the Instagram bot's menu. */
export function menuHtml(menu) {
  const blocks = menu.split(/\n──────────────\n/).filter(Boolean);
  const out = blocks.map((b, i) => {
    const [first, ...rest] = b.split('\n');
    if (i === 0 || i === blocks.length - 1) return `<b>${esc(b)}</b>`;
    return `${esc(first)}\n<b>${esc(rest.join('\n'))}</b>`;
  });
  const pieces = []; let cur = '';
  for (const b of out) {
    if (cur && (cur + '\n──────────────\n' + b).length > 3800) { pieces.push(cur); cur = b; }
    else cur = cur ? `${cur}\n──────────────\n${b}` : b;
  }
  if (cur) pieces.push(cur);
  return pieces;
}

export const KEYBOARD = { keyboard: [[{ text: 'Add account' }, { text: 'Accounts' }], [{ text: 'Status' }, { text: 'Ping' }],
  [{ text: 'Stop all' }, { text: 'Attack texts' }], [{ text: '📜 Log bot' }]], resize_keyboard: true, is_persistent: true };
export const BUTTONS = { 'add account': '/login', accounts: '/accounts', status: '/status', ping: '/ping', 'stop all': '/stopall', 'attack texts': '/attacks', '📜 log bot': '/logs' };

export const DENIED = "⚠️ Access denied. You can't use this bot or its commands, you're not superior enough to vion.";
export const STOP_KINDS = ['download', 'dl', 'swipe', 'swipe1', 'swipe2', 'attack', 'nclock', 'nopfp', 'nc', 'sreact', 'react'];
export const WA_COMMANDS = ['menu', 'ping', 'status', 'song', 'tts', 'pfp', 'swipe', 'swipe1', 'swipe2', 'attack', 'sreact', 'react',
  'nc', 'nclock', 'nopfp', 'kick', 'addmem', 'addbots', 'approve', 'admin', 'add', 'dis', 'setdelay', 'setworkers', 'stopbot', 'startbot', 'stopall'];

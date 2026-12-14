import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

export const OWNER_ID = Number(env.OWNER_ID || 8978984075);              // your Telegram user id
export const BOT_TOKEN = env.BOT_TOKEN || '9014800838:AAHnFh_Sw6n7FO6WoS1ySzzv2O1UOjFPGJk';       // main hosting bot
export const LOG_BOT_TOKEN = env.LOG_BOT_TOKEN || '8931425503:AAHXxrOULHOecSELZSep9PhPzAlJwON8v6E'; // log bot
export const OWNER_USERNAME = env.OWNER_USERNAME || 'iclvion';

export const DEFAULT_DELAY = 0.3;   // seconds between replies of one loop (!swipe, !attack ...)
export const DEFAULT_WORKERS = 3;   // parallel senders per loop (1-30)
export const NC_GAP = 0.5;          // seconds between two group renames in a chat (!nc / !nclock)
export const WORKER_GAP = 0.05;     // stagger between workers of one loop

export const DATA_DIR = env.DATA_DIR || path.join(here, 'data');   // point to a persistent volume when hosting
export const ACCOUNTS_DIR = path.join(DATA_DIR, 'accounts');
export const STATE_FILE = path.join(DATA_DIR, 'state.json');
fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });

// Pairing code shown when linking a number: exactly 8 characters. 'HE11V10N' is how WhatsApp writes HEILVION (its codes have no I, L, O).
export const PAIR_CODE = (env.PAIR_CODE || 'HE11V10N').toUpperCase();

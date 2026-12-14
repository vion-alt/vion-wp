import fs from 'node:fs';
import * as config from './config.js';

const DEFAULTS = {
  delay: config.DEFAULT_DELAY, workers: config.DEFAULT_WORKERS, attacks: [],
  tg_admins: {},   // telegram user id -> [whatsapp numbers]  (added with /add in Telegram: FULL admin)
  wa_admins: {},   // hosted number -> [whatsapp numbers]     (added with !add in WhatsApp: limited admin)
  chat_delays: {}, access: {},   // access: telegram id -> expiry ms (0 = forever)
};

class Store {
  constructor() {
    this.data = { ...DEFAULTS };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(config.STATE_FILE, 'utf8'))); } catch { /* first run */ }
  }
  save() {
    const tmp = config.STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, config.STATE_FILE);
  }
  get(k) { return this.data[k]; }
  set(k, v) { this.data[k] = v; this.save(); }
  list(group, key) { return (this.data[group] ||= {})[key] || []; }
  addTo(group, key, num) {
    const g = (this.data[group] ||= {}); g[key] = [...new Set([...(g[key] || []), num])]; this.save();
  }
  removeFrom(group, key, num) {
    const g = (this.data[group] ||= {}); g[key] = (g[key] || []).filter((x) => x !== num); this.save();
  }
}
export const store = new Store();

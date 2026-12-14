export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const digits = (j) => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '');
export const norm = (u) => digits(u);

export function parseDuration(s) {           // 30m, 2h, 7d, 1d12h -> ms (null if invalid)
  const re = /(\d+)\s*([smhd])/gi; let m, ms = 0, any = false;
  while ((m = re.exec(s || ''))) { any = true; ms += Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2].toLowerCase()]; }
  return any ? ms : null;
}
export const fmtDuration = (ms) => {
  const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ') || '<1m';
};

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import googleTTS from 'google-tts-api';

const FFMPEG = process.env.FFMPEG || ffmpegPath || 'ffmpeg';
import * as config from './config.js';

// yt-dlp: use YTDLP / the one on PATH if it runs, otherwise download the standalone binary once (no Python needed).
let ytdlpPath = null;
async function ytdlp() {
  if (ytdlpPath) return ytdlpPath;
  const local = path.join(config.DATA_DIR, 'bin', 'yt-dlp');
  for (const c of [process.env.YTDLP, local, 'yt-dlp'].filter(Boolean)) {
    try { await run(c, ['--version'], 20000); return (ytdlpPath = c); } catch { /* try the next */ }
  }
  const asset = os.arch() === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  if (process.platform === 'win32') throw new Error('yt-dlp is not installed (download yt-dlp.exe and set YTDLP)');
  const url = process.platform === 'darwin' ? 'yt-dlp_macos' : asset;
  const r = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${url}`);
  if (!r.ok) throw new Error(`could not download yt-dlp (${r.status})`);
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()), { mode: 0o755 });
  await run(local, ['--version'], 20000);
  return (ytdlpPath = local);
}

function run(cmd, args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${path.basename(cmd)} timed out`)); }, timeout);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(t); reject(new Error(e.code === 'ENOENT' ? `${cmd} is not installed` : e.message)); });
    p.on('close', (code) => { clearTimeout(t); code === 0 || (code === 101 && out) ? resolve(out) : reject(new Error((err.trim().split('\n').pop() || `exit ${code}`).slice(0, 200))); });
  });
}

/** Search YouTube for `query`, download the first result as mp3. Returns { buffer, title }. */
export async function song(query) {
  const bin = await ytdlp();
  const cookies = path.join(config.DATA_DIR, 'cookies.txt');          // optional: YouTube cookies if YouTube asks to sign in
  let lastErr;
  for (const src of [`ytsearch1:${query}`, `scsearch6:${query}`]) {  // YouTube first, SoundCloud as a fallback
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'song-'));
    try {
      const out = await run(bin, [
        src, '--ignore-errors', '-x', '--audio-format', 'mp3', '--audio-quality', '5',
        '--ffmpeg-location', FFMPEG, '--match-filter', 'duration<1200', '--max-filesize', '60M', '--max-downloads', '1',
        ...(fs.existsSync(cookies) ? ['--cookies', cookies] : []),
        '--no-simulate', '--print', '%(title)s', '--print', 'after_move:filepath',
        '-o', path.join(dir, '%(id)s.%(ext)s'),
      ]);
      const lines = out.trim().split('\n').filter(Boolean);
      const file = lines[lines.length - 1];
      if (file && fs.existsSync(file)) return { buffer: fs.readFileSync(file), title: lines[0] || query };
      lastErr = new Error('no result (or longer than 20 minutes)');
    } catch (e) { lastErr = e; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const msg = String(lastErr?.message || lastErr);
  throw new Error(/sign in|not a bot/i.test(msg) ? 'YouTube blocked this server (ask the owner to add data/cookies.txt)' : msg);
}

/** Text to a WhatsApp voice note (ogg/opus). */
export async function tts(text, lang = 'en') {
  const parts = await googleTTS.getAllAudioBase64(text.slice(0, 1000), { lang, slow: false, splitPunct: ',.?!;:' });
  const mp3 = Buffer.concat(parts.map((p) => Buffer.from(p.base64, 'base64')));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-'));
  try {
    const inp = path.join(dir, 'in.mp3'), outp = path.join(dir, 'out.ogg');
    fs.writeFileSync(inp, mp3);
    await run(FFMPEG, ['-y', '-i', inp, '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', '-f', 'ogg', outp], 60000);
    return fs.readFileSync(outp);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

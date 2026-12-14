// Launcher: installs the dependencies by itself on first start, then runs the bot. Just upload the files and run `node index.js`.
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
if (!existsSync(path.join(here, 'node_modules', '@whiskeysockets'))) {
  console.log('First start: installing dependencies (takes a minute) ...');
  execSync('npm install --omit=dev --no-audit --no-fund', { cwd: here, stdio: 'inherit' });
}
await import(pathToFileURL(path.join(here, 'main.js')).href);

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npx = isWin ? 'npx.cmd' : 'npx';
const electronBin = path.join(root, 'node_modules', '.bin', isWin ? 'electron.cmd' : 'electron');

function run(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { cwd: root, stdio: 'inherit', shell: isWin && cmd.endsWith('.cmd'), ...opts });
  return p;
}

const vite = run(npx, ['vite', '--port', '5173', '--strictPort']);
await run(process.execPath, ['scripts/build-main.mjs']).exitCode;

for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch('http://localhost:5173/');
    if (r.ok) break;
  } catch { /* retry */ }
  await new Promise((r) => setTimeout(r, 500));
}

const electron = run(electronBin, ['.'], {
  env: { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5173' },
});

electron.on('exit', (code) => {
  vite.kill();
  process.exit(code ?? 0);
});
process.on('SIGINT', () => { vite.kill(); electron.kill(); process.exit(0); });

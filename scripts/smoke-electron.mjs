import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const pkgBin = path.join(root, 'release', 'win-unpacked', 'FlareDeck.exe');
const exe = process.argv[2]
  ? path.resolve(process.argv[2])
  : (fs.existsSync(pkgBin) ? pkgBin : path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'));
const args = exe.includes('node_modules') ? ['.', '--remote-debugging-port=9333', '--no-sandbox', '--disable-gpu'] : ['--remote-debugging-port=9333', '--no-sandbox', '--disable-gpu'];
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'flaredeck-smoke-'));

console.log('Launching:', exe);
const child = spawn(exe, args, {
  cwd: root,
  env: { ...process.env, FLAREDECK_SMOKE: '1', FLAREDECK_DEMO: '1', FLAREDECK_DATA_DIR: userData },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += d.toString(); });

let ws;
let seq = 0;
const pending = new Map();
const exceptions = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('Page eval exception: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}

try {
  let target = null;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9333/json');
      const list = await res.json();
      target = list.find((t) => t.type === 'page' && !t.url.startsWith('devtools://'));
      if (target?.webSocketDebuggerUrl) break;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!target) throw new Error('Electron debug target not found. stderr: ' + stderr.slice(-1500));

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  let ready = false;
  for (let i = 0; i < 40; i++) {
    const state = await evaluate(`Boolean(window.flaredeck) && (document.getElementById('root')?.children.length || 0) > 0 && document.body.innerText.length > 50`).catch(() => false);
    if (state) { ready = true; break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready) throw new Error('Renderer did not render root UI. body=' + (await evaluate('document.body.innerText.slice(0,300)')));

  const apiChecks = await evaluate(`(async () => {
    const inv = (a, i) => window.flaredeck.invoke(a, i);
    const out = {};
    const state = await inv('app:state');
    out.demo = state.demo;
    const zones = await inv('zone:list', {});
    out.zones = zones.rows?.length || 0;
    const zid = zones.rows[0].id;
    const dns = await inv('dns:list', { zoneId: zid });
    out.dns = dns.rows?.length || 0;
    const workers = await inv('resource:list', { kind: 'workers' });
    out.workers = workers.rows?.length || 0;
    const pages = await inv('resource:list', { kind: 'pages' });
    out.pages = pages.rows?.length || 0;
    const tunnels = await inv('resource:list', { kind: 'tunnels' });
    out.tunnels = tunnels.rows?.length || 0;
    const ov = await inv('overview:get', {});
    out.overviewZones = ov.zones?.length || 0;
    const s3 = await inv('s3:list', { bucket: 'flaredeck-assets' });
    out.s3Objects = s3.objects?.length || 0;
    const groups = await inv('token:permissionGroups', { owner: 'account' });
    out.permissionGroups = groups.length;
    return out;
  })()`);

  for (const [k, min] of [['zones', 1], ['dns', 1], ['workers', 1], ['pages', 1], ['tunnels', 1], ['overviewZones', 1], ['s3Objects', 1], ['permissionGroups', 5]]) {
    if (!(apiChecks[k] >= min)) throw new Error(`IPC check failed for ${k}: ${JSON.stringify(apiChecks)}`);
  }

  const encCheck = await evaluate(`(async () => {
    const saved = await window.flaredeck.invoke('account:save', { account: {
      label: 'SmokeLocalAccount', accountID: 'abcdef0123456789abcdef0123456789',
      tokens: [{ id: 'smoke-tok-1', label: 'SmokeToken', secret: 'smoke-secret-value-0123456789', writes: false, isDefault: true, allFeatures: true, products: [] }],
      connections: {},
    }});
    const view = saved.accounts.find((a) => a.label === 'SmokeLocalAccount');
    const masked = view && view.tokens[0] && !('secret' in view.tokens[0]) && view.tokens[0].hasSecret;
    await window.flaredeck.invoke('account:delete', { id: view.id });
    await window.flaredeck.invoke('app:demo', { enabled: true });
    return { masked };
  })()`);
  const encFile = path.join(userData, 'workspace.enc');
  const diskText = fs.existsSync(encFile) ? fs.readFileSync(encFile, 'latin1') : '';
  if (!encCheck.masked || diskText.includes('smoke-secret-value')) {
    throw new Error('safeStorage encryption or secret masking failed: ' + JSON.stringify(encCheck));
  }
  console.log('safeStorage encryption + renderer secret masking verified on disk');

  const navButtons = await evaluate(`Array.from(document.querySelectorAll('aside button, nav button, aside a, [role="navigation"] button')).filter((el) => el.offsetParent !== null).map((el) => (el.innerText || '').trim()).filter(Boolean)`);
  console.log('Sidebar entries found:', navButtons.length);
  const clicked = await evaluate(`(async () => {
    const els = Array.from(document.querySelectorAll('aside button, nav button, aside a, [role="navigation"] button')).filter((el) => el.offsetParent !== null);
    const results = [];
    for (const el of els.slice(0, 24)) {
      const label = (el.innerText || '').trim().slice(0, 40);
      el.click();
      await new Promise((r) => setTimeout(r, 450));
      results.push({ label, textLen: document.body.innerText.length });
    }
    return results;
  })()`);
  const emptyPages = clicked.filter((c) => c.textLen < 80);

  // Navigate to Overview so cards exist for style assertions
  await evaluate(`(async () => {
    const first = Array.from(document.querySelectorAll('aside button, nav button, .nav-item')).find((el) => (el.innerText || '').length > 0);
    first?.click();
    await new Promise((r) => setTimeout(r, 500));
    return true;
  })()`);

  const argus = await evaluate(`(async () => {
    const out = {};
    const bodyStyle = getComputedStyle(document.body);
    out.fontSize = bodyStyle.fontSize;
    out.lineHeight = bodyStyle.lineHeight;
    out.topbarHeight = document.querySelector('.topbar') ? getComputedStyle(document.querySelector('.topbar')).height : null;
    out.hasStatusbar = Boolean(document.querySelector('.statusbar'));
    const card = document.querySelector('.card');
    out.cardRadius = card ? getComputedStyle(card).borderRadius : null;
    out.cardShadow = card ? getComputedStyle(card).boxShadow : null;
    const btn = document.querySelector('.btn');
    out.btnRadius = btn ? getComputedStyle(btn).borderRadius : null;
    const activeNav = document.querySelector('.nav-item.active');
    const before = activeNav ? getComputedStyle(activeNav, '::before') : null;
    out.navBar = before ? { w: before.width, h: before.height } : null;
    out.accentDark = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    const prevTheme = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = 'light';
    await new Promise((r) => requestAnimationFrame(r));
    out.accentLight = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    document.documentElement.dataset.theme = prevTheme || 'dark';
    out.durationBtn = btn ? getComputedStyle(btn).transitionDuration : null;
    document.documentElement.dataset.anim = 'off';
    out.durationNoAnim = btn ? getComputedStyle(btn).transitionDuration : null;
    document.documentElement.dataset.anim = 'on';
    const trigger = document.querySelector('.search-trigger');
    trigger?.click();
    await new Promise((r) => setTimeout(r, 400));
    const modal = document.querySelector('.modal');
    const backdrop = document.querySelector('.modal-backdrop');
    out.modalOpen = Boolean(modal);
    out.modalShadow = modal ? getComputedStyle(modal).boxShadow : 'none';
    out.scrimBg = backdrop ? getComputedStyle(backdrop).backgroundColor : null;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.querySelector('.modal-head button')?.click();
    await new Promise((r) => setTimeout(r, 150));
    return out;
  })()`);

  const styleFailures = [];
  if (argus.fontSize !== '13px') styleFailures.push('fontSize=' + argus.fontSize);
  if (argus.topbarHeight !== '48px') styleFailures.push('topbarHeight=' + argus.topbarHeight);
  if (!argus.hasStatusbar) styleFailures.push('missing statusbar');
  if (argus.cardRadius && argus.cardRadius !== '8px') styleFailures.push('cardRadius=' + argus.cardRadius);
  if (argus.cardShadow !== null && argus.cardShadow !== 'none') styleFailures.push('cardShadow=' + argus.cardShadow);
  if (argus.btnRadius && argus.btnRadius !== '4px') styleFailures.push('btnRadius=' + argus.btnRadius);
  if (!argus.navBar || argus.navBar.w !== '3px' || argus.navBar.h !== '16px') styleFailures.push('navBar=' + JSON.stringify(argus.navBar));
  if (argus.accentDark !== '#4cc2ff' || argus.accentLight !== '#0067c0') styleFailures.push('accents=' + argus.accentDark + '/' + argus.accentLight);
  if (argus.durationNoAnim !== '0s') styleFailures.push('durationNoAnim=' + argus.durationNoAnim);
  if (!argus.modalOpen || argus.modalShadow === 'none') styleFailures.push('modal shadow missing');
  console.log('Argus computed-style checks:', JSON.stringify(argus));
  if (styleFailures.length) throw new Error('Argus style assertions failed: ' + styleFailures.join(', '));

  if (exceptions.length) throw new Error('Renderer uncaught exceptions: ' + exceptions.slice(0, 3).join('\n'));
  console.log('SMOKE PASS', JSON.stringify({ apiChecks, navCount: navButtons.length, clickedCount: clicked.length, emptyPages: emptyPages.length }));
  if (!clicked.length || emptyPages.length === clicked.length) throw new Error('Navigation clicks produced no content');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  child.kill('SIGKILL');
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}

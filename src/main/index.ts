import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch, ProxyAgent } from 'undici';
import { CloudflareClient, isValidProxy } from './api';
import { DemoS3Client, createDemoClient } from './demo';
import { R2S3Client } from './s3';
import { AesFileCipher, WorkspaceStore, type Cipher } from './store';
import { handleServiceAction } from './services/index';
import type { ServiceContext } from './services/types';
import { DeckError, type ApiClient } from '../shared/client';
import type { ActionMap } from '../shared/actions';

const VALID_ACTIONS = new Set<string>([
  'app:state', 'app:settings', 'app:demo', 'account:save', 'account:delete', 'account:select', 'account:verify',
  'overview:get', 'zone:list', 'zone:create', 'zone:update', 'zone:delete', 'zone:ssl', 'zone:setSsl',
  'dns:list', 'dns:search', 'dns:save', 'dns:delete', 'dns:bulkProxy', 'dns:import', 'dns:export', 'dns:publicCheck',
  'resource:list', 'resource:save', 'resource:delete',
  'worker:code', 'worker:upload', 'worker:controls', 'worker:setSchedules', 'worker:setSubdomain', 'worker:traffic',
  'pages:patch', 'pages:deploy', 'pages:deploymentAction', 'pages:logs', 'pages:purgeCache',
  'tunnel:token', 'tunnel:config', 'tunnel:saveConfig', 'tunnel:connections',
  'email:overview', 'email:saveRule',
  's3:list', 's3:upload', 's3:download', 's3:delete', 's3:presign',
  'ai:models', 'ai:run',
  'token:permissionGroups', 'token:list', 'token:save', 'token:delete', 'token:roll',
  'dialog:pickFile', 'dialog:saveText',
]);

app.setName('FlareDeck');
if (process.env.FLAREDECK_DATA_DIR) app.setPath('userData', process.env.FLAREDECK_DATA_DIR);
if (process.env.FLAREDECK_SMOKE === '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu');
}

let store: WorkspaceStore;
let mainWindow: BrowserWindow | null = null;
const demoS3 = new DemoS3Client();

function makeCipher(dir: string): Cipher {
  if (safeStorage.isEncryptionAvailable()) {
    const tag = Buffer.from('ss1:');
    let fallback: AesFileCipher | null = null;
    return {
      encrypt: (data) => Buffer.concat([tag, safeStorage.encryptString(data.toString('utf8'))]),
      decrypt: (data) => {
        if (data.subarray(0, 4).toString() === 'ss1:') {
          return Buffer.from(safeStorage.decryptString(data.subarray(4)), 'utf8');
        }
        fallback ??= new AesFileCipher(dir);
        return fallback.decrypt(data);
      },
    };
  }
  return new AesFileCipher(dir);
}

async function saveTextFile(defaultName: string, content: string) {
  const win = mainWindow ?? undefined;
  const res = await dialog.showSaveDialog(win!, { defaultPath: defaultName, title: '保存文件' });
  if (res.canceled || !res.filePath) return { saved: false };
  fs.writeFileSync(res.filePath, content, 'utf8');
  return { saved: true, filePath: res.filePath };
}

async function saveBinaryFile(defaultName: string, data: Uint8Array) {
  const res = await dialog.showSaveDialog(mainWindow!, { defaultPath: defaultName, title: '下载文件' });
  if (res.canceled || !res.filePath) return { saved: false };
  fs.writeFileSync(res.filePath, Buffer.from(data));
  return { saved: true, filePath: res.filePath };
}

function buildServiceContext(): ServiceContext {
  return {
    accounts: () => store.internalAccounts(),
    appProxy: () => store.settings().appProxy,
    selectedAccountId: () => store.selectedAccountId(),
    getApi: (product, accountId) => store.getApi(product, accountId, (acc) => createDemoClient(acc.accountID)),
    getExternalApi: () => null,
    getS3: (accountId) => store.view().demo ? demoS3 : new R2S3Client(store.getS3Credentials(accountId)),
    fetchDoH: async (name, type) => {
      if (!name || /[\s\r\n]/.test(name)) throw new DeckError('请填写有效的查询域名');
      const proxy = store.settings().appProxy;
      const dispatcher = proxy && isValidProxy(proxy) ? new ProxyAgent(proxy) : undefined;
      const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type || 'A')}`, {
        headers: { accept: 'application/dns-json' },
        dispatcher,
        signal: AbortSignal.timeout(15_000),
      });
      return (await res.json()) as Record<string, unknown>;
    },
    saveBinary: saveBinaryFile,
    saveText: saveTextFile,
    verifyApi: async (product, accountId) => {
      if (store.view().demo) return { tokenId: 'demo-token', status: 'active' };
      const client = store.getApi(product, accountId) as CloudflareClient;
      return client.verify();
    },
  };
}

function redactSecrets(message: string): string {
  let out = message;
  for (const a of store?.internalAccounts() || []) {
    for (const t of a.tokens) if (t.secret && t.secret.length >= 8) out = out.split(t.secret).join('•••');
    for (const c of Object.values(a.connections)) {
      if (c?.secret && c.secret.length >= 8) out = out.split(c.secret).join('•••');
    }
  }
  return out.slice(0, 600);
}

async function dispatch(action: string, input: unknown): Promise<unknown> {
  if (!VALID_ACTIONS.has(action)) throw new DeckError('不支持的操作: ' + action);
  const key = action as keyof ActionMap;
  const a = input as any;
  switch (action) {
    case 'app:state': return store.view();
    case 'app:settings': return store.updateSettings(input as Partial<import('../shared/types').AppSettings>);
    case 'app:demo': return store.setDemo(Boolean(a?.enabled));
    case 'account:save': return store.saveAccount(a.account);
    case 'account:delete': return store.deleteAccount(String(a?.id || ''));
    case 'account:select': return store.selectAccount(String(a?.id || ''));
    case 'account:verify': {
      const ctx = buildServiceContext();
      return ctx.verifyApi(a?.product, a?.accountId);
    }
    case 'dialog:pickFile': {
      const res = await dialog.showOpenDialog(mainWindow!, { title: a?.title || '选择文件', properties: ['openFile'] });
      return { filePath: res.canceled ? null : (res.filePaths[0] ?? null) };
    }
    case 'dialog:saveText': return saveTextFile(String(a?.defaultName || 'export.txt'), String(a?.content ?? ''));
    default: return handleServiceAction(key, input, buildServiceContext());
  }
}

function createWindow() {
  const winBuild = process.platform === 'win32' ? Number(os.release().split('.')[2]) || 0 : 0;
  const useMica = winBuild >= 22000;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1060,
    minHeight: 680,
    title: 'FlareDeck',
    backgroundColor: useMica ? '#00000000' : '#202020',
    ...(useMica ? { backgroundMaterial: 'mica' as const } : {}),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: ['--flaredeck-version=' + app.getVersion(), '--flaredeck-mica=' + (useMica ? '1' : '0')],
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.env.VITE_DEV_SERVER_URL) void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  else void mainWindow.loadFile(path.join(__dirname, '../dist-renderer/index.html'));
}

const template: Electron.MenuItemConstructorOptions[] = [];
if (process.platform === 'darwin') template.push({ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] });
template.push(
  { label: '编辑 Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  { label: '视图 View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, ...(process.env.VITE_DEV_SERVER_URL ? [{ role: 'toggleDevTools' as const }] : [])] },
);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  void app.whenReady().then(() => {
    store = new WorkspaceStore({
      dir: app.getPath('userData'),
      cipher: makeCipher(path.join(app.getPath('userData'), 'secure')),
    });
    if (process.env.FLAREDECK_DEMO === '1' && !store.view().accounts.length) store.setDemo(true);
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));

    ipcMain.handle('flaredeck:invoke', async (event, payload: { action?: unknown; input?: unknown }) => {
      const senderUrl = event.senderFrame?.url || '';
      const allowed = senderUrl.startsWith('file://') || Boolean(process.env.VITE_DEV_SERVER_URL && senderUrl.startsWith(process.env.VITE_DEV_SERVER_URL));
      if (!allowed) return { ok: false, error: '非法调用来源' };
      try {
        if (typeof payload?.action !== 'string') return { ok: false, error: '无效的操作名称' };
        const value = await dispatch(payload.action, payload.input);
        return { ok: true, value };
      } catch (err: any) {
        return { ok: false, error: redactSecrets(err?.message || String(err)), status: err?.status };
      }
    });

    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

export type { ApiClient };

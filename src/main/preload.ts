import { contextBridge, ipcRenderer } from 'electron';

const versionArg = process.argv.find((a) => a.startsWith('--flaredeck-version='));
const version = versionArg ? versionArg.slice('--flaredeck-version='.length) : '0.1.0';
const micaEnabled = process.argv.includes('--flaredeck-mica=1');

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.mica = micaEnabled ? '1' : '0';
});

contextBridge.exposeInMainWorld('flaredeck', {
  platform: process.platform,
  version,
  invoke: (action: string, input?: unknown) =>
    ipcRenderer.invoke('flaredeck:invoke', { action, input }).then((res: { ok?: boolean; value?: unknown; error?: string; status?: number }) => {
      if (!res || res.ok !== true) {
        const err = new Error(res?.error || '请求失败');
        (err as Error & { status?: number }).status = res?.status;
        throw err;
      }
      return res.value;
    }),
});

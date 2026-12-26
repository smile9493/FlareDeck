import type { Row, WorkspaceView } from '../shared/types';

export const invoke = window.flaredeck.invoke.bind(window.flaredeck);

export function errText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error || '操作失败');
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('en-US', { notation: value >= 1_000_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value);
}

export function formatTime(value: unknown): string {
  if (!value) return '-';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as Row)[key] : undefined), obj);
}

export function statusTone(status: unknown): 'green' | 'red' | 'amber' | 'blue' | 'muted' {
  const s = String(status ?? '').toLowerCase();
  if (['active', 'healthy', 'success', 'ok', 'ready', 'enabled', 'complete'].some((k) => s.includes(k))) return 'green';
  if (['down', 'error', 'failed', 'deleted', 'disabled', 'inactive'].some((k) => s.includes(k))) return 'red';
  if (['pending', 'degraded', 'warn', 'building', 'initializing', 'paused'].some((k) => s.includes(k))) return 'amber';
  return 'blue';
}

export function currentAccount(ws: WorkspaceView) {
  return ws.accounts.find((a) => a.id === ws.selected) ?? ws.accounts[0];
}

export function shortId(value: unknown, n = 10): string {
  const s = String(value ?? '');
  return s.length > n ? `${s.slice(0, n)}…` : s || '-';
}

export function copyText(text: string, done: () => void) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}

function fallbackCopy(text: string, done: () => void) {
  const el = document.createElement('textarea');
  el.value = text;
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
  done();
}

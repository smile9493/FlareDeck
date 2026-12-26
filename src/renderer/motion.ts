const KEY = 'flaredeck-motion-enabled';

export function motionEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}

export function applyMotionPref(enabled: boolean): void {
  document.documentElement.dataset.anim = enabled ? 'on' : 'off';
  try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch { /* storage unavailable */ }
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AesFileCipher, WorkspaceStore } from '../src/main/store';
import type { AccountInput } from '../src/shared/types';

const dirs: string[] = [];
function tmpDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'flaredeck-store-')); dirs.push(d); return d; }
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const sampleInput = (): AccountInput => ({
  label: '生产账户',
  accountID: 'A'.repeat(32),
  proxy: '',
  tokens: [
    { id: 'tok-default', label: '默认', secret: 'default-secret-token-123456', writes: false, isDefault: true, allFeatures: true, products: [] },
    { id: 'tok-workers', label: 'Workers专用', secret: 'worker-secret-token-abcdef', writes: true, isDefault: false, allFeatures: false, products: ['workers'] },
  ],
});

describe('Encrypted local store', () => {
  it('encrypts and decrypts workspace with AES-256-GCM and masks secrets in view', () => {
    const dir = tmpDir();
    const cipher = new AesFileCipher(path.join(dir, 'secure'));
    const store = new WorkspaceStore({ dir, cipher, env: {} });
    const view = store.saveAccount(sampleInput());
    expect(view.accounts[0].accountID).toBe('a'.repeat(32));
    expect(view.accounts[0].tokens[0]).not.toHaveProperty('secret');
    expect(view.accounts[0].tokens[0].hasSecret).toBe(true);

    const raw = fs.readFileSync(path.join(dir, 'workspace.enc'));
    expect(raw.toString('utf8')).not.toContain('default-secret-token');
    expect(raw.toString('utf8')).not.toContain('生产账户');

    const reloaded = new WorkspaceStore({ dir, cipher: new AesFileCipher(path.join(dir, 'secure')), env: {} });
    const api = reloaded.getApi('workers', reloaded.view().accounts[0].id) as any;
    expect(api.secret).toBe('worker-secret-token-abcdef');
    expect(api.allowWrites).toBe(true);
    const defaultApi = reloaded.getApi('domains') as any;
    expect(defaultApi.allowWrites).toBe(false);
  });

  it('preserves existing secret on empty secret edit and enforces duplicate product guard', () => {
    const dir = tmpDir();
    const store = new WorkspaceStore({ dir, cipher: new AesFileCipher(dir), env: {} });
    const first = store.saveAccount(sampleInput());
    const acc = store.view().accounts[0];
    const edit: AccountInput = {
      id: acc.id, label: '改名账户', accountID: acc.accountID, proxy: '',
      tokens: acc.tokens.map((t, i) => ({ ...t, secret: '', products: i === 1 ? ['workers'] : t.products })),
    };
    store.saveAccount(edit);
    expect((store.getApi('workers') as any).secret).toBe('worker-secret-token-abcdef');
    expect(store.view().accounts[0].label).toBe('改名账户');
    void first;

    const bad: AccountInput = { ...sampleInput(), tokens: [...sampleInput().tokens, { id: 't3', secret: 'another-secret-999999', label: 'dup', writes: false, isDefault: false, allFeatures: false, products: ['workers'] }] };
    expect(() => store.saveAccount(bad)).toThrow();
  });

  it('imports environment seed once via fingerprint without clobbering later edits', () => {
    const dir = tmpDir();
    const env = { CF_ACCOUNT_ID: 'c'.repeat(32), CF_API_TOKEN: 'env-seed-secret-token-abcdef', CF_ACCOUNT_NAME: 'Env账户' };
    const s1 = new WorkspaceStore({ dir, cipher: new AesFileCipher(dir), env });
    expect(s1.view().accounts.length).toBe(1);
    expect(s1.view().accounts[0].label).toBe('Env账户');

    const acc = s1.view().accounts[0];
    s1.saveAccount({ id: acc.id, label: '手动改名', accountID: acc.accountID, tokens: [{ ...acc.tokens[0], secret: '' }] });
    const s2 = new WorkspaceStore({ dir, cipher: new AesFileCipher(dir), env });
    expect(s2.view().accounts[0].label).toBe('手动改名');
  });

  it('demo mode does not overwrite real saved accounts', () => {
    const dir = tmpDir();
    const store = new WorkspaceStore({ dir, cipher: new AesFileCipher(dir), env: {} });
    store.saveAccount(sampleInput());
    store.setDemo(true);
    expect(store.view().demo).toBe(true);
    expect(store.view().accounts.length).toBe(1);
    expect(store.view().accounts[0].id).not.toBe('demo');
    store.setDemo(false);
    expect(store.view().accounts[0].label).toBe('生产账户');
  });
});

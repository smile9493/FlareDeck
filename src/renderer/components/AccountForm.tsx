import React, { useState } from 'react';
import type { AccountInput, AccountView, Product, TokenInput, WorkspaceView } from '../../shared/types';
import { PRODUCTS } from '../../shared/types';
import { errText, invoke } from '../utils';
import { Icon } from './Icon';
import { Field, useToast } from './ui';

function makeToken(isDefault: boolean, label = '默认令牌'): TokenInput {
  return { id: crypto.randomUUID(), label, secret: '', writes: false, isDefault, allFeatures: isDefault, products: [] };
}

export function AccountForm({ existing, onSaved, onCancel, embedded }: {
  existing?: AccountView; onSaved: (ws: WorkspaceView, savedLabel: string) => void; onCancel?: () => void; embedded?: boolean;
}) {
  const { toast } = useToast();
  const r2 = existing?.connections.r2;
  const [label, setLabel] = useState(existing?.label ?? '');
  const [accountID, setAccountID] = useState(existing?.accountID ?? '');
  const [proxy, setProxy] = useState(existing?.proxy ?? '');
  const [tokens, setTokens] = useState<TokenInput[]>(
    existing?.tokens.map((t) => ({
      id: t.id, label: t.label, secret: '', writes: t.writes, isDefault: t.isDefault,
      allFeatures: t.allFeatures, products: [...t.products],
    })) ?? [makeToken(true)],
  );
  const [enableR2, setEnableR2] = useState(Boolean(r2 && (r2.accessKey || r2.hasSecret)));
  const [r2Form, setR2Form] = useState({
    accessKey: r2?.accessKey ?? '',
    secret: '',
    origin: r2?.origin ?? '',
    writes: r2?.writes ?? false,
  });
  const [busy, setBusy] = useState(false);

  const updateToken = (index: number, patch: Partial<TokenInput>) => {
    setTokens((prev) => prev.map((t, i) => i === index ? { ...t, ...patch } : t));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const normalized = tokens.map((t) => ({ ...t, isDefault: t.isDefault, allFeatures: t.isDefault ? t.allFeatures : false }));
    const input: AccountInput = {
      id: existing?.id,
      label: label.trim(),
      accountID: accountID.trim(),
      proxy: proxy.trim() || undefined,
      tokens: normalized,
    };
    if (enableR2) {
      input.connections = {
        r2: {
          accessKey: r2Form.accessKey.trim(),
          secret: r2Form.secret,
          origin: r2Form.origin.trim() || (accountID.trim() ? `https://${accountID.trim()}.r2.cloudflarestorage.com` : ''),
          resource: r2?.resource ?? '',
          observe: r2?.observe ?? '',
          schedule: r2?.schedule ?? '',
          writes: r2Form.writes,
        },
      };
    }
    setBusy(true);
    try {
      const ws = await invoke('account:save', { account: input });
      toast(existing ? '账户已更新' : 'Cloudflare 账户已添加');
      onSaved(ws, input.label);
    } catch (err) {
      toast(errText(err), 'error');
    } finally { setBusy(false); }
  };

  const form = (
    <form onSubmit={submit} className="account-form">
      <div className="form-grid">
        <Field label="账户显示名称" full={false}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例如：主账户 / 生产环境" required />
        </Field>
        <Field label="Cloudflare Account ID" hint="32 位十六进制字符串">
          <input className="mono" value={accountID} onChange={(e) => setAccountID(e.target.value)} placeholder="0123456789abcdef0123456789abcdef" required />
        </Field>
        <Field label="账户专属代理（可选）" full={false}>
          <input className="mono" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="http://127.0.0.1:7890 或 socks5://..." />
        </Field>
      </div>

      <div className="section-divider row-between">
        <div>
          <h4 className="mb-4">API 令牌配置</h4>
          <p className="muted small mb-0">默认令牌覆盖通用功能；也可添加只读或写入型专用令牌。已有密钥留空即保留。</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setTokens((p) => [...p, makeToken(false, `专用令牌 ${p.length}`)])}>
          <Icon name="plus" size={14} /> 添加令牌
        </button>
      </div>

      <div className="stack-12">
        {tokens.map((t, i) => {
          const existingToken = existing?.tokens.find((x) => x.id === t.id);
          return (
            <div key={t.id} className="token-edit-card">
              <div className="token-edit-head">
                <div className="btn-group">
                  <span className="badge badge-blue">令牌 {i + 1}</span>
                  <label className="inline-check">
                    <input type="radio" name="default-token" checked={t.isDefault} onChange={() => {
                      setTokens((prev) => prev.map((item, idx) => ({ ...item, isDefault: idx === i, allFeatures: idx === i ? item.allFeatures || true : false })));
                    }} /> 默认令牌
                  </label>
                </div>
                {tokens.length > 1 && (
                  <button type="button" className="btn btn-sm btn-ghost-danger" onClick={() => setTokens((prev) => prev.filter((_, idx) => idx !== i))}>
                    <Icon name="trash" size={13} /> 移除
                  </button>
                )}
              </div>
              <div className="form-grid mt-8">
                <Field label="备注名称">
                  <input value={t.label} onChange={(e) => updateToken(i, { label: e.target.value })} />
                </Field>
                <Field label={existingToken?.hasSecret ? `API Token（已保存，留空保留）` : 'API Token 密钥'}>
                  <input type="password" className="mono" value={t.secret} onChange={(e) => updateToken(i, { secret: e.target.value })} placeholder={existingToken?.hasSecret ? '••••••••（留空保持不变）' : '粘贴 Cloudflare API Token'} autoComplete="off" />
                </Field>
                <Field label="权限模式">
                  <label className="switch-line">
                    <input type="checkbox" checked={t.writes} onChange={(e) => updateToken(i, { writes: e.target.checked })} />
                    允许写入操作（关闭则为只读模式）
                  </label>
                </Field>
              </div>
              {t.isDefault ? (
                <label className="inline-check mt-8">
                  <input type="checkbox" checked={t.allFeatures} onChange={(e) => updateToken(i, { allFeatures: e.target.checked })} /> 覆盖全部未单独指定令牌的产品
                </label>
              ) : null}
              {(!t.isDefault || !t.allFeatures) && (
                <div className="chip-checkboxes mt-8">
                  {PRODUCTS.map((p: { id: Product; label: string }) => {
                    const checked = t.products.includes(p.id);
                    return (
                      <label key={p.id} className={`chip-check ${checked ? 'checked' : ''}`}>
                        <input type="checkbox" checked={checked} onChange={(e) => {
                          const next = e.target.checked ? [...t.products, p.id] : t.products.filter((x) => x !== p.id);
                          updateToken(i, { products: next });
                        }} /> {p.label}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="section-divider">
        <label className="row-between pointer">
          <div>
            <strong>R2 S3 兼容连接（可选）</strong>
            <p className="muted small mb-0">用于浏览和上传/下载 R2 对象；不配置时桶与自定义域仍可通过 API 管理。</p>
          </div>
          <input type="checkbox" checked={enableR2} onChange={(e) => setEnableR2(e.target.checked)} />
        </label>
        {enableR2 && (
          <div className="form-grid mt-12">
            <Field label="R2 Access Key ID">
              <input className="mono" value={r2Form.accessKey} onChange={(e) => setR2Form({ ...r2Form, accessKey: e.target.value })} />
            </Field>
            <Field label={r2?.hasSecret ? 'Secret Access Key（留空保留）' : 'Secret Access Key'}>
              <input type="password" className="mono" value={r2Form.secret} onChange={(e) => setR2Form({ ...r2Form, secret: e.target.value })} autoComplete="off" />
            </Field>
            <Field label="S3 Endpoint (Origin)" full>
              <div className="input-with-btn">
                <input className="mono" value={r2Form.origin} onChange={(e) => setR2Form({ ...r2Form, origin: e.target.value })} placeholder={accountID ? `https://${accountID}.r2.cloudflarestorage.com` : 'https://<accountID>.r2.cloudflarestorage.com'} />
                <button type="button" className="btn btn-sm" onClick={() => setR2Form({ ...r2Form, origin: `https://${accountID.trim()}.r2.cloudflarestorage.com` })}>填入默认</button>
              </div>
            </Field>
            <label className="inline-check">
              <input type="checkbox" checked={r2Form.writes} onChange={(e) => setR2Form({ ...r2Form, writes: e.target.checked })} /> 允许 S3 上传与删除（写操作）
            </label>
          </div>
        )}
      </div>

      <div className="form-actions">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>取消</button>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? '保存中…' : (existing ? '保存修改' : '添加并保存账户')}</button>
      </div>
    </form>
  );
  return embedded ? form : <div>{form}</div>;
}

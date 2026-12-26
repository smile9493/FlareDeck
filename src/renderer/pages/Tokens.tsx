import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SCOPE_VALUES, decodePolicy } from '../../shared/tokenRules';
import type { OwnerKind, PermissionGroup, Row, TokenDraftInput, TokenPolicyInput } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, formatTime, invoke } from '../utils';
import { Icon } from '../components/Icon';
import { Badge, ConfirmDialog, Field, Modal, SecretOnceModal, StateBox, StatusBadge, useToast } from '../components/ui';

const SCOPE_LABELS: Record<string, string> = {
  'com.cloudflare.api.account': '账户级 (Account)',
  'com.cloudflare.api.account.zone': '站点级 (Zone)',
  'com.cloudflare.api.user': '用户级 (User)',
};

interface EditState {
  id?: string;
  snapshot?: Row;
  name: string;
  policies: TokenPolicyInput[];
  starts: string;
  expires: string;
  includeIPs: string;
  excludeIPs: string;
  jsonMode: boolean;
  policiesJson: string;
}

export function TokensPage({ workspace }: AppPageProps) {
  const { toast } = useToast();
  const [owner, setOwner] = useState<OwnerKind>('account');
  const [groups, setGroups] = useState<PermissionGroup[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [secretModal, setSecretModal] = useState<{ title: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const accountId = currentAccount(workspace)?.accountID ?? '';
  const seq = useRef(0);

  const loadGroups = useCallback(async () => {
    setGroupsError(null);
    try { setGroups(await invoke('token:permissionGroups', { owner })); }
    catch (e) { setGroupsError(errText(e)); }
  }, [owner]);

  const loadTokens = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setListError(null);
    try {
      const res = await invoke('token:list', { owner, page: 1, perPage: 50 });
      if (id === seq.current) setRows(res.rows ?? []);
    } catch (e) { if (id === seq.current) setListError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [owner]);

  useEffect(() => { void loadGroups(); void loadTokens(); }, [loadGroups, loadTokens]);

  const defaultPolicy = (scope: TokenPolicyInput['scope'] = owner === 'user' ? 'com.cloudflare.api.user' : 'com.cloudflare.api.account'): TokenPolicyInput => ({
    id: crypto.randomUUID(),
    scope,
    target: scope === 'com.cloudflare.api.account' ? 'selected' : scope === 'com.cloudflare.api.account.zone' ? 'accountZones' : 'selected',
    resources: scope === 'com.cloudflare.api.account' && accountId ? [accountId] : [],
    permissions: [],
    deny: false,
  });

  const openCreate = () => {
    const p = defaultPolicy();
    setEditing({
      name: '', policies: [p], starts: '', expires: '', includeIPs: '', excludeIPs: '',
      jsonMode: false, policiesJson: JSON.stringify([p], null, 2),
    });
  };

  const openEdit = (row: Row) => {
    const rawPolicies = Array.isArray(row.policies) ? row.policies : [];
    let policies: TokenPolicyInput[] = [];
    let jsonMode = false;
    try {
      policies = rawPolicies.map((p: Row) => decodePolicy(p, accountId));
      if (!policies.length) policies = [defaultPolicy()];
    } catch {
      const fallback: TokenPolicyInput = defaultPolicy('com.cloudflare.api.account');
      policies = [fallback];
      jsonMode = true;
      toast('部分策略无法自动解码为可视化范围，请在 JSON 中调整或重置策略', 'info');
    }
    setEditing({
      id: String(row.id ?? ''),
      snapshot: row,
      name: String(row.name ?? ''),
      policies,
      starts: row.not_before ? String(row.not_before).slice(0, 16) : '',
      expires: row.expires_on ? String(row.expires_on).slice(0, 16) : '',
      includeIPs: (row.condition?.['request.ip']?.in ?? []).join(', '),
      excludeIPs: (row.condition?.['request.ip']?.not_in ?? []).join(', '),
      jsonMode,
      policiesJson: JSON.stringify(policies, null, 2),
    });
  };

  const save = async () => {
    if (!editing) return;
    let policies = editing.policies;
    if (editing.jsonMode) {
      try {
        const parsed = JSON.parse(editing.policiesJson);
        if (!Array.isArray(parsed)) throw new Error('策略 JSON 必须为数组');
        policies = parsed as TokenPolicyInput[];
      } catch (e) { toast('策略 JSON 无效：' + errText(e), 'error'); return; }
    }
    const draft: TokenDraftInput = {
      name: editing.name, policies,
      starts: editing.starts || undefined, expires: editing.expires || undefined,
      includeIPs: editing.includeIPs, excludeIPs: editing.excludeIPs,
    };
    setBusy(true);
    try {
      const res = await invoke('token:save', { owner, draft, id: editing.id, snapshot: editing.snapshot });
      toast(editing.id ? 'API 令牌已更新' : 'API 令牌已创建');
      setEditing(null); void loadTokens();
      if (res.secret) setSecretModal({ title: '新令牌密钥（仅显示一次）', secret: res.secret });
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  const roll = async (row: Row) => {
    try {
      const res = await invoke('token:roll', { owner, id: String(row.id) });
      void loadTokens();
      setSecretModal({ title: `令牌已轮换 · ${String(row.name ?? '')}`, secret: res.secret });
    } catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>API 令牌</h2><p className="muted">管理 Cloudflare 账户级或用户级 API 令牌、权限策略与 IP 限制。</p></div>
        <div className="btn-group">
          <div className="segmented">
            <button className={owner === 'account' ? 'active' : ''} onClick={() => setOwner('account')}>账户令牌</button>
            <button className={owner === 'user' ? 'active' : ''} onClick={() => setOwner('user')}>用户令牌</button>
          </div>
          <button className="btn btn-sm" onClick={() => { void loadTokens(); void loadGroups(); }}><Icon name="refresh" size={14} /> 刷新</button>
          <button className="btn btn-primary" onClick={openCreate}><Icon name="plus" size={14} /> 创建令牌</button>
        </div>
      </div>

      {groupsError && <div className="banner-warn"><Icon name="alert" size={16} /> 权限组加载失败：{groupsError}（保存前请重试）<button className="btn btn-sm ml-8" onClick={() => void loadGroups()}>重试</button></div>}

      <div className="card">
        <StateBox loading={loading} error={listError} onRetry={() => void loadTokens()} empty={rows.length === 0} emptyText="暂无 API 令牌">
          <div className="table-wrap">
            <table>
              <thead><tr><th>名称</th><th>状态</th><th>生效时间</th><th>到期时间</th><th>最近使用</th><th>操作</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={String(r.id ?? i)}>
                    <td><div className="strong-text">{String(r.name ?? '')}</div><div className="muted tiny mono">{String(r.id ?? '')}</div></td>
                    <td><StatusBadge value={r.status ?? 'active'} /></td>
                    <td className="small muted">{formatTime(r.not_before || r.issued_on)}</td>
                    <td className="small muted">{formatTime(r.expires_on) || '-'}</td>
                    <td className="small muted">{formatTime(r.last_used_on)}</td>
                    <td>
                      <div className="btn-group">
                        <button className="btn btn-sm" onClick={() => openEdit(r)}>编辑</button>
                        <button className="btn btn-sm" onClick={() => void roll(r)}>轮换</button>
                        <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleting(r)}><Icon name="trash" size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </StateBox>
      </div>

      {editing && <TokenEditorModal state={editing} groups={groups} accountId={accountId} busy={busy} onChange={setEditing} onClose={() => setEditing(null)} onSave={() => void save()} />}

      {deleting && (
        <ConfirmDialog title="删除 API 令牌" expected={String(deleting.name ?? '')} onCancel={() => setDeleting(null)} description={<>确认永久删除令牌 <strong>{String(deleting.name ?? '')}</strong>？使用此令牌的客户端将立即失效。</>} onConfirm={() => {
          invoke('token:delete', { owner, id: String(deleting.id), confirmation: String(deleting.name ?? '') })
            .then(() => { toast('令牌已删除'); setDeleting(null); void loadTokens(); })
            .catch((e) => toast(errText(e), 'error'));
        }} />
      )}

      {secretModal && <SecretOnceModal title={secretModal.title} secret={secretModal.secret} onClose={() => setSecretModal(null)} />}
    </div>
  );
}

function TokenEditorModal({ state, groups, accountId, busy, onChange, onClose, onSave }: {
  state: EditState; groups: PermissionGroup[]; accountId: string; busy: boolean;
  onChange: (s: EditState) => void; onClose: () => void; onSave: () => void;
}) {
  const [groupFilter, setGroupFilter] = useState('');
  const visibleGroupCount = useMemo(() => groups.filter((g) => g.selectable && g.scopes.includes('com.cloudflare.api.account')).length, [groups]);
  void visibleGroupCount;

  const syncPolicies = (policies: TokenPolicyInput[]) => {
    onChange({ ...state, policies, policiesJson: JSON.stringify(policies, null, 2) });
  };
  const updatePolicy = (idx: number, patch: Partial<TokenPolicyInput>) => {
    syncPolicies(state.policies.map((p, i) => i === idx ? { ...p, ...patch } : p));
  };

  return (
    <Modal title={state.id ? '编辑 API 令牌' : '创建 API 令牌'} xwide onClose={onClose} footer={<><button className="btn" onClick={onClose}>取消</button><button className="btn btn-primary" disabled={busy} onClick={onSave}>{busy ? '保存中…' : '保存令牌'}</button></>}>
      <div className="form-grid mb-16">
        <Field label="令牌名称"><input value={state.name} onChange={(e) => onChange({ ...state, name: e.target.value })} placeholder="例如：CI-Deploy-Token" /></Field>
        <div className="row-between align-end">
          <button className={`btn btn-sm ${state.jsonMode ? 'btn-primary-soft' : ''}`} onClick={() => {
            if (!state.jsonMode) onChange({ ...state, jsonMode: true, policiesJson: JSON.stringify(state.policies, null, 2) });
            else {
              try { const p = JSON.parse(state.policiesJson); if (Array.isArray(p)) onChange({ ...state, jsonMode: false, policies: p }); }
              catch { /* keep json mode */ }
            }
          }}>{state.jsonMode ? '切换到可视化策略编辑' : '使用 JSON 编辑策略'}</button>
        </div>
      </div>

      {state.jsonMode ? (
        <div className="mb-16">
          <div className="muted small mb-8">编辑 TokenPolicyInput[] 数组（字段：scope, target, resources, permissions, deny）。</div>
          <textarea className="code-area mono" rows={12} value={state.policiesJson} onChange={(e) => onChange({ ...state, policiesJson: e.target.value })} />
          <button className="btn btn-sm mt-8" onClick={() => {
            try { const p = JSON.parse(state.policiesJson); if (Array.isArray(p)) onChange({ ...state, jsonMode: false, policies: p }); }
            catch { /* ignore */ }
          }}>校验并应用 JSON</button>
        </div>
      ) : (
        <div className="stack-12 mb-16">
          {state.policies.map((p, idx) => {
            const scopedGroups = groups.filter((g) => g.scopes.includes(p.scope) && g.selectable && (!groupFilter || g.name.toLowerCase().includes(groupFilter.toLowerCase())));
            return (
              <div key={p.id || idx} className="token-edit-card">
                <div className="row-between">
                  <strong>策略 {idx + 1}</strong>
                  <div className="btn-group">
                    <label className="inline-check"><input type="checkbox" checked={p.deny} onChange={(e) => updatePolicy(idx, { deny: e.target.checked })} /> Deny (拒绝)</label>
                    {state.policies.length > 1 && <button className="btn btn-sm btn-ghost-danger" onClick={() => syncPolicies(state.policies.filter((_, i) => i !== idx))}>移除</button>}
                  </div>
                </div>
                <div className="form-grid mt-8">
                  <Field label="Scope 范围">
                    <select value={p.scope} onChange={(e) => {
                      const scope = e.target.value as TokenPolicyInput['scope'];
                      const target: TokenPolicyInput['target'] = scope === 'com.cloudflare.api.account' ? 'selected' : p.target === 'everywhere' && scope === 'com.cloudflare.api.user' ? 'selected' : p.target;
                      const validIds = new Set(groups.filter((g) => g.scopes.includes(scope)).map((g) => g.id));
                      updatePolicy(idx, { scope, target, permissions: p.permissions.filter((id) => validIds.has(id)), resources: scope === 'com.cloudflare.api.account' && accountId ? [accountId] : p.resources });
                    }}>
                      {SCOPE_VALUES.map((s) => <option key={s} value={s}>{SCOPE_LABELS[s] || s}</option>)}
                    </select>
                  </Field>
                  <Field label="Target 目标范围">
                    <select value={p.target} onChange={(e) => updatePolicy(idx, { target: e.target.value as TokenPolicyInput['target'] })}>
                      <option value="selected">selected · 指定资源 ID</option>
                      {p.scope === 'com.cloudflare.api.account.zone' && <option value="accountZones">accountZones · 当前账户下所有站点</option>}
                      {p.scope !== 'com.cloudflare.api.user' && <option value="everywhere">everywhere · 全部资源</option>}
                    </select>
                  </Field>
                  {p.target === 'selected' && (
                    <Field label={p.scope === 'com.cloudflare.api.user' ? '用户资源 ID' : p.scope === 'com.cloudflare.api.account' ? 'Account ID (32 hex)' : 'Zone ID（逗号分隔 32 hex）'} full>
                      <div className="input-with-btn">
                        <input className="mono" value={p.resources.join(', ')} onChange={(e) => updatePolicy(idx, { resources: e.target.value.split(/[\s,]+/).filter(Boolean) })} placeholder="32 位十六进制 ID" />
                        {accountId && <button className="btn btn-sm" onClick={() => updatePolicy(idx, { resources: [accountId] })}>填入当前账户</button>}
                      </div>
                    </Field>
                  )}
                </div>
                <div className="mt-8">
                  <div className="row-between mb-8">
                    <span className="field-label">权限组（已选 {p.permissions.length} 项）</span>
                    <input className="w-220 sm-input" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} placeholder="搜索权限名称…" />
                  </div>
                  <div className="perm-box">
                    {scopedGroups.length === 0 ? <span className="muted small">无匹配权限组</span> : scopedGroups.map((g) => {
                      const checked = p.permissions.includes(g.id);
                      return (
                        <label key={g.id} className={`perm-item ${checked ? 'checked' : ''}`} title={`${g.name} (${g.category})`}>
                          <input type="checkbox" checked={checked} onChange={(e) => {
                            const next = e.target.checked ? [...p.permissions, g.id] : p.permissions.filter((id) => id !== g.id);
                            updatePolicy(idx, { permissions: next });
                          }} />
                          <span>{g.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
          <button className="btn btn-sm align-self-start" onClick={() => {
            const scope = state.policies[0]?.scope ?? 'com.cloudflare.api.account';
            syncPolicies([...state.policies, { id: crypto.randomUUID(), scope, target: scope === 'com.cloudflare.api.account' ? 'selected' : 'accountZones', resources: scope === 'com.cloudflare.api.account' && accountId ? [accountId] : [], permissions: [], deny: false }]);
          }}><Icon name="plus" size={13} /> 添加策略</button>
        </div>
      )}

      <div className="section-divider">
        <h4 className="mb-8">时间与客户端 IP 限制（可选）</h4>
        <div className="form-grid">
          <Field label="生效时间 (starts)"><input type="datetime-local" value={state.starts} onChange={(e) => onChange({ ...state, starts: e.target.value })} /></Field>
          <Field label="到期时间 (expires)"><input type="datetime-local" value={state.expires} onChange={(e) => onChange({ ...state, expires: e.target.value })} /></Field>
          <Field label="允许的 IP 网段 (includeIPs)"><input className="mono" value={state.includeIPs} onChange={(e) => onChange({ ...state, includeIPs: e.target.value })} placeholder="203.0.113.0/24, 2001:db8::/32" /></Field>
          <Field label="排除的 IP 网段 (excludeIPs)"><input className="mono" value={state.excludeIPs} onChange={(e) => onChange({ ...state, excludeIPs: e.target.value })} placeholder="198.51.100.1/32" /></Field>
        </div>
      </div>
      {SCOPE_VALUES.length === 0 && <Badge>-</Badge>}
    </Modal>
  );
}

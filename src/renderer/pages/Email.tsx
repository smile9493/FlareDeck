import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row, Zone } from '../../shared/types';
import type { AppPageProps, NavTarget } from '../types';
import { errText, invoke } from '../utils';
import { Icon } from '../components/Icon';
import { Badge, Field, Modal, StateBox, StatusBadge, useToast } from '../components/ui';

type Overview = Awaited<ReturnType<typeof invoke<'email:overview'>>>;
interface RuleForm {
  name: string; alias: string; action: string; destination: string; worker: string; enabled: boolean;
}

export function EmailPage({ workspace, navTarget }: AppPageProps & { navTarget?: NavTarget }) {
  const { toast } = useToast();
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneId, setZoneId] = useState(navTarget?.zoneId ?? '');
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<{ catchAll: boolean; original?: Row; draft: RuleForm } | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    invoke('zone:list', { perPage: 100 }).then((res) => {
      setZones(res.rows);
      setZoneId((prev) => prev || res.rows[0]?.id || '');
    }).catch((e) => toast(errText(e), 'error'));
  }, [toast]);

  const load = useCallback(async () => {
    if (!zoneId) { setData(null); return; }
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('email:overview', { zoneId });
      if (id === seq.current) setData(res);
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [zoneId]);
  useEffect(() => { void load(); }, [load]);

  const zoneName = zones.find((z) => z.id === zoneId)?.name ?? data?.status?.zone_name ?? '';
  const statusVal = data?.status?.status ?? data?.status?.enabled;

  const openNew = (catchAll = false) => {
    const domain = zoneName || 'example.com';
    const orig = catchAll ? data?.catchAll : undefined;
    const to = Array.isArray(orig?.actions) ? orig?.actions.find((a: Row) => a.type === 'forward')?.value : '';
    setModal({
      catchAll,
      original: catchAll ? (data?.catchAll ?? {}) : undefined,
      draft: {
        name: catchAll ? 'Catch-all' : '',
        alias: catchAll ? `*@${domain}` : '',
        action: 'forward',
        destination: Array.isArray(to) ? String(to[0] ?? '') : String(to ?? ''),
        worker: '',
        enabled: catchAll ? (orig?.enabled ?? true) : true,
      },
    });
  };

  const openEdit = (r: Row) => {
    const actions: Row[] = Array.isArray(r.actions) ? r.actions : [];
    const act = actions[0];
    const matchers: Row[] = Array.isArray(r.matchers) ? r.matchers : [];
    const literal = matchers.find((m) => m.field === 'to')?.value ?? '';
    setModal({
      catchAll: false,
      original: r,
      draft: {
        name: String(r.name ?? ''),
        alias: String(literal || ''),
        action: String(act?.type ?? 'forward'),
        destination: Array.isArray(act?.value) ? String(act?.value[0] ?? '') : String(act?.value ?? ''),
        worker: String(act?.worker ?? (Array.isArray(act?.value) ? act.value[0] : '')),
        enabled: Boolean(r.enabled),
      },
    });
  };

  const saveRule = async () => {
    if (!modal) return;
    setBusy(true);
    try {
      let alias = modal.draft.alias.trim();
      if (modal.catchAll && alias.startsWith('@')) alias = '*' + alias;
      await invoke('email:saveRule', {
        zoneId, zoneName: String(zoneName), catchAll: modal.catchAll, original: modal.original,
        draft: { ...modal.draft, alias },
      });
      toast(modal.catchAll ? 'Catch-all 规则已保存' : '邮件路由规则已保存');
      setModal(null); void load();
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>Email Routing</h2><p className="muted">配置域名邮件转发、目标邮箱地址与 Catch-all 策略。</p></div>
        <div className="btn-group">
          <select className="min-w-220" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">选择域名…</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
          <button className="btn" onClick={() => void load()} disabled={!zoneId}><Icon name="refresh" size={15} /> 刷新</button>
        </div>
      </div>

      {!zoneId ? <div className="card state-box muted">请选择上方站点以加载 Email Routing 配置</div> : (
        <StateBox loading={loading && !data} error={error} onRetry={() => void load()}>
          {data && (
            <>
              <div className="grid-3">
                <div className="card kpi-card">
                  <span className="muted small">路由状态 Status</span>
                  <div className="mt-8"><StatusBadge value={statusVal === true ? 'enabled' : (statusVal ?? 'unknown')} /></div>
                </div>
                <div className="card kpi-card">
                  <span className="muted small">目标邮箱地址 Destinations</span>
                  <div className="kpi-value">{data.addresses.length}</div>
                </div>
                <div className="card kpi-card">
                  <span className="muted small">自定义规则 Custom Rules</span>
                  <div className="kpi-value">{data.rules.length}</div>
                </div>
              </div>

              <div className="card">
                <div className="card-title-row">
                  <h4>邮件路由规则</h4>
                  <div className="btn-group">
                    <button className="btn btn-sm" onClick={() => openNew(true)}>配置 Catch-all</button>
                    <button className="btn btn-sm btn-primary" onClick={() => openNew(false)}><Icon name="plus" size={14} /> 新建规则</button>
                  </div>
                </div>
                {data.rules.length === 0 ? <p className="muted small">暂无自定义规则</p> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>名称 / 别名</th><th>匹配器</th><th>动作</th><th>状态</th><th>操作</th></tr></thead>
                      <tbody>
                        {data.rules.map((r, i) => (
                          <tr key={String(r.id ?? i)}>
                            <td><div className="strong-text">{String(r.name ?? '-')}</div></td>
                            <td className="mono small">{JSON.stringify(r.matchers ?? [])}</td>
                            <td className="mono small">{JSON.stringify(r.actions ?? [])}</td>
                            <td><Badge tone={r.enabled ? 'green' : 'muted'}>{r.enabled ? '启用' : '停用'}</Badge></td>
                            <td><button className="btn btn-sm" onClick={() => openEdit(r)}>编辑</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-12 muted small">Catch-all 当前配置：<code>{JSON.stringify(data.catchAll ?? {})}</code></div>
              </div>

              <div className="grid-2">
                <div className="card">
                  <h4>目标邮箱地址</h4>
                  {data.addresses.length === 0 ? <p className="muted small">尚未添加目标地址</p> : (
                    <div className="stack-8">
                      {data.addresses.map((a, i) => <div key={i} className="row-between mono small border-bottom pb-8"><span>{String(a.email ?? a.address ?? JSON.stringify(a))}</span><Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? '已验证' : String(a.status ?? '待验证')}</Badge></div>)}
                    </div>
                  )}
                </div>
                <div className="card">
                  <h4>DNS 邮件记录</h4>
                  {data.dns.length === 0 ? <p className="muted small">未返回 DNS 记录信息</p> : (
                    <div className="table-wrap"><table><thead><tr><th>类型</th><th>名称</th><th>内容</th></tr></thead>
                      <tbody>{data.dns.map((d, i) => <tr key={i}><td><Badge>{String(d.type ?? '')}</Badge></td><td className="mono small">{String(d.name ?? '')}</td><td className="mono small">{String(d.content ?? '')}</td></tr>)}</tbody>
                    </table></div>
                  )}
                </div>
              </div>
            </>
          )}
        </StateBox>
      )}

      {modal && (
        <Modal title={modal.catchAll ? '配置 Catch-all 规则' : (modal.original ? '编辑路由规则' : '新建邮件路由规则')} onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>取消</button><button className="btn btn-primary" disabled={busy} onClick={() => void saveRule()}>保存规则</button></>}>
          <div className="form-grid">
            <Field label="规则名称" full><input value={modal.draft.name} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, name: e.target.value } })} placeholder="支持团队邮箱" disabled={modal.catchAll} /></Field>
            <Field label="目标别名 (Alias)" hint="完整地址如 dev@example.com；Catch-all 可填 *@domain 或 @domain">
              <input className="mono" value={modal.draft.alias} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, alias: e.target.value } })} placeholder={`name@${zoneName || 'example.com'}`} disabled={modal.catchAll} />
            </Field>
            <Field label="动作 (Action)">
              <select value={modal.draft.action} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, action: e.target.value } })}>
                <option value="forward">forward · 转发</option><option value="drop">drop · 丢弃</option><option value="worker">worker · 交给 Worker</option>
              </select>
            </Field>
            {modal.draft.action === 'forward' && (
              <Field label="转发目标邮箱 (Destination)" full><input className="mono" value={modal.draft.destination} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, destination: e.target.value } })} placeholder="me@example.com" /></Field>
            )}
            {modal.draft.action === 'worker' && (
              <Field label="Worker 名称" full><input className="mono" value={modal.draft.worker} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, worker: e.target.value } })} placeholder="email-handler-worker" /></Field>
            )}
            <Field label="启用状态">
              <label className="switch-line"><input type="checkbox" checked={modal.draft.enabled} onChange={(e) => setModal({ ...modal, draft: { ...modal.draft, enabled: e.target.checked } })} /> 启用此规则</label>
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row, Zone } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, formatTime, invoke, shortId } from '../utils';
import { Icon } from '../components/Icon';
import { ResourceTable } from '../components/ResourceTable';
import { Badge, Field, Modal, StateBox, StatusBadge, useToast } from '../components/ui';

const workerKey = (r: Row) => String(r.id ?? r.name ?? '');

export function WorkersPage({ workspace }: AppPageProps) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      let res = await invoke('resource:list', { kind: 'workers', page });
      if (!res.rows.length && page === 1) res = await invoke('resource:list', { kind: 'scripts', page });
      if (id !== seq.current) return;
      setRows(res.rows ?? []); setMore(Boolean(res.more));
    } catch (e) {
      if (id === seq.current) setError(errText(e));
    } finally { if (id === seq.current) setLoading(false); }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  const filtered = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.trim().toLowerCase()));

  const createWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await invoke('worker:upload', { name: newName.trim(), code: `export default {\n  async fetch(request, env, ctx) {\n    return new Response("Hello from ${newName.trim()}!");\n  }\n};\n` });
      toast(`Worker ${newName.trim()} 已创建并部署`);
      setCreateOpen(false); setNewName(''); void load();
    } catch (err) { toast(errText(err), 'error'); }
    finally { setBusy(false); }
  };

  if (selected) return <WorkerDetail name={selected} workspace={workspace} onBack={() => { setSelected(null); void load(); }} />;

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>Workers</h2><p className="muted">部署无服务器脚本、管理环境变量、路由与灰度流量。</p></div>
        <div className="btn-group">
          <button className="btn" onClick={() => void load()}><Icon name="refresh" size={15} /> 刷新</button>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" size={15} /> 新建 Worker</button>
        </div>
      </div>
      <div className="card">
        <div className="toolbar">
          <div className="search-input"><Icon name="search" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索 Worker…" /></div>
          <span className="muted small">{rows.length} 个脚本</span>
        </div>
        <StateBox loading={loading} error={error} onRetry={() => void load()} empty={filtered.length === 0} emptyText="暂无 Workers 脚本">
          <div className="card-grid">
            {filtered.map((r) => {
              const name = workerKey(r);
              const usage = r.usage_model ? `模型: ${String(r.usage_model)}` : '';
              return (
                <button key={name} className="worker-card" onClick={() => setSelected(name)}>
                  <div className="row-between"><span className="strong-text mono">{name}</span><Badge tone="orange">Worker</Badge></div>
                  <p className="muted small mono mt-8">{r.subdomain || usage || shortId(r.id, 20)}</p>
                  <div className="row-between muted small"><span>{formatTime(r.modified_on || r.updated_on || r.created_on)}</span><span>查看详情 →</span></div>
                </button>
              );
            })}
          </div>
        </StateBox>
        {(page > 1 || more) && (
          <div className="pagination">
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</button>
            <span className="muted small">第 {page} 页</span>
            <button className="btn btn-sm" disabled={!more} onClick={() => setPage((p) => p + 1)}>下一页</button>
          </div>
        )}
      </div>
      {createOpen && (
        <Modal title="新建并部署 Worker" onClose={() => setCreateOpen(false)} footer={<><button className="btn" onClick={() => setCreateOpen(false)}>取消</button><button className="btn btn-primary" form="worker-create" type="submit" disabled={busy || !newName.trim()}>{busy ? '部署中…' : '创建并部署'}</button></>}>
          <form id="worker-create" onSubmit={(e) => void createWorker(e)}>
            <Field label="脚本名称" hint="将使用默认 Hello World 脚本完成首次部署，随后可在代码标签页编辑">
              <input autoFocus className="mono" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="my-worker" required />
            </Field>
          </form>
        </Modal>
      )}
    </div>
  );
}

type WTab = 'code' | 'secrets' | 'routes' | 'triggers';

function WorkerDetail({ name, workspace, onBack }: { name: string; workspace: AppPageProps['workspace']; onBack: () => void }) {
  const [tab, setTab] = useState<WTab>('code');
  const account = currentAccount(workspace);
  return (
    <div className="page-stack">
      <div className="page-head">
        <div className="btn-group">
          <button className="btn btn-sm" onClick={onBack}><Icon name="chevronLeft" size={15} /> 返回</button>
          <h2 className="mono mb-0">{name}</h2>
        </div>
      </div>
      <div className="tabs">
        {([['code', '代码 Code'], ['secrets', '变量与密钥'], ['routes', '路由与域名'], ['triggers', '触发器与流量']] as [WTab, string][]).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'code' && <CodeTab name={name} />}
      {tab === 'secrets' && (
        <ResourceTable
          kind="secrets"
          parent={`/accounts/${account?.accountID ?? ''}/workers/scripts/${name}`}
          defaultPayload={{ name: '', type: 'plain_text', text: '' }}
          columns={[
            { label: '变量名', render: (r) => <span className="mono strong-text">{String(r.name ?? '')}</span> },
            { label: '类型', render: (r) => <Badge tone={r.type === 'secret_text' ? 'amber' : 'blue'}>{String(r.type ?? 'plain_text')}</Badge> },
            { label: '说明', render: (r) => <span className="muted small">{r.type === 'secret_text' ? '加密密钥（值不可读取）' : String(r.text ?? '')}</span> },
          ]}
        />
      )}
      {tab === 'routes' && <RoutesTab name={name} />}
      {tab === 'triggers' && <TriggersTab name={name} />}
    </div>
  );
}

function CodeTab({ name }: { name: string }) {
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [compat, setCompat] = useState('');
  const [mainModule, setMainModule] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('worker:code', { name });
      if (id !== seq.current) return;
      setCode(res.code ?? '');
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [name]);
  useEffect(() => { void load(); }, [load]);

  const deploy = async () => {
    setSaving(true);
    try {
      await invoke('worker:upload', { name, code, compatibilityDate: compat || undefined, mainModule: mainModule || undefined });
      toast('代码已上传并部署');
    } catch (e) { toast(errText(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div className="card">
      <div className="toolbar wrap-gap">
        <div className="btn-group wrap-gap">
          <label className="inline-muted">兼容性日期 <input type="date" value={compat} onChange={(e) => setCompat(e.target.value)} /></label>
          <input className="w-160" value={mainModule} onChange={(e) => setMainModule(e.target.value)} placeholder="mainModule (默认)" />
        </div>
        <div className="btn-group">
          <button className="btn btn-sm" onClick={() => void load()}>重新加载</button>
          <button className="btn btn-primary" disabled={saving || loading} onClick={() => void deploy()}><Icon name="upload" size={14} /> {saving ? '部署中…' : '保存并部署'}</button>
        </div>
      </div>
      <StateBox loading={loading} error={error} onRetry={() => void load()}>
        <textarea className="code-area code-editor mono" rows={30} value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
      </StateBox>
    </div>
  );
}

function RoutesTab({ name }: { name: string }) {
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneId, setZoneId] = useState('');
  useEffect(() => {
    invoke('zone:list', { perPage: 50 }).then((r) => {
      setZones(r.rows);
      if (r.rows[0]) setZoneId((prev) => prev || r.rows[0].id);
    }).catch(() => undefined);
  }, []);
  return (
    <div className="page-stack">
      <div className="card filter-card">
        <Field label="选择站点（用于 Worker 路由 zoneId）">
          <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">请选择站点</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.name} ({z.id.slice(0, 8)}…)</option>)}
          </select>
        </Field>
      </div>
      <h4 className="mb-0">Worker 路由 (workerRoutes)</h4>
      {zoneId ? <ResourceTable kind="workerRoutes" zoneId={zoneId} defaultPayload={{ pattern: '', script: name }} /> : <div className="card state-box muted">请先选择一个站点</div>}
      <h4 className="mb-0">自定义域 (workerDomains)</h4>
      <ResourceTable key={zoneId || 'no-zone'} kind="workerDomains" listQuery={{ service: name }} defaultPayload={{ hostname: '', zone_id: zoneId, service: name }} />
    </div>
  );
}

function TriggersTab({ name }: { name: string }) {
  const { toast } = useToast();
  const [data, setData] = useState<Awaited<ReturnType<typeof invoke<'worker:controls'>>> | null>(null);
  const [crons, setCrons] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [percentage, setPercentage] = useState(50);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await invoke('worker:controls', { name });
      setData(res);
      setCrons((res.schedules ?? []).map((s) => String(s.cron ?? '')).filter(Boolean).join('\n'));
      const ids = (res.versions ?? []).map((v) => String(v.id ?? v.version_id ?? '')).filter(Boolean);
      if (ids.length >= 2) { setFirst((p) => p || ids[0]); setSecond((p) => p || ids[1]); }
    } catch (e) { setError(errText(e)); }
    finally { setLoading(false); }
  }, [name]);
  useEffect(() => { void load(); }, [load]);

  const subdomainEnabled = Boolean(data?.subdomain?.enabled);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast(ok); await load(); }
    catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  const versionOptions = (data?.versions ?? []).map((v) => ({ id: String(v.id ?? v.version_id ?? ''), label: `${String(v.id ?? v.version_id ?? '').slice(0, 12)}… ${formatTime(v.created_on || v.timestamp)}` })).filter((v) => v.id);

  return (
    <StateBox loading={loading} error={error} onRetry={() => void load()}>
      {data && (
        <div className="grid-2">
          <div className="card">
            <h4>Cron 定时触发器</h4>
            <p className="muted small">每行一个五段 Cron 表达式，例如 <code>*/5 * * * *</code></p>
            <textarea className="code-area mono" rows={6} value={crons} onChange={(e) => setCrons(e.target.value)} placeholder="0 * * * *" />
            <button className="btn btn-primary mt-12" disabled={busy} onClick={() => void run(() => invoke('worker:setSchedules', { name, crons: crons.split('\n').map((s) => s.trim()).filter(Boolean) }), 'Cron 计划已保存')}>保存定时计划</button>

            <div className="section-divider row-between">
              <div><strong>workers.dev 子域</strong><p className="muted small mb-0">当前状态：{subdomainEnabled ? '已启用' : '未启用'}</p></div>
              <button className={`btn ${subdomainEnabled ? '' : 'btn-primary'}`} disabled={busy} onClick={() => void run(() => invoke('worker:setSubdomain', { name, enabled: !subdomainEnabled }), 'workers.dev 设置已更新')}>
                {subdomainEnabled ? '停用子域' : '启用子域'}
              </button>
            </div>
          </div>

          <div className="card">
            <h4>版本列表与流量分配</h4>
            {versionOptions.length === 0 ? <p className="muted small">未获取到可用版本。可直接输入版本 UUID 进行分流。</p> : (
              <div className="mb-12 max-h-160">
                {versionOptions.slice(0, 8).map((v) => <div key={v.id} className="mono small row-between py-4"><span>{v.id.slice(0, 16)}…</span><span className="muted">{v.label.split('… ')[1]}</span></div>)}
              </div>
            )}
            <div className="form-grid">
              <Field label="第一版本 (First)">
                {versionOptions.length ? <select value={first} onChange={(e) => setFirst(e.target.value)}><option value="">选择版本</option>{versionOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select> : <input className="mono" value={first} onChange={(e) => setFirst(e.target.value)} placeholder="版本 UUID" />}
              </Field>
              <Field label="第二版本 (Second)">
                {versionOptions.length ? <select value={second} onChange={(e) => setSecond(e.target.value)}><option value="">选择版本</option>{versionOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select> : <input className="mono" value={second} onChange={(e) => setSecond(e.target.value)} placeholder="版本 UUID" />}
              </Field>
              <Field label={`第一版本流量占比：${percentage}%`} full>
                <input type="range" min={1} max={99} value={percentage} onChange={(e) => setPercentage(Number(e.target.value))} />
              </Field>
              <Field label="发布备注 (可选)" full>
                <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="灰度发布说明" />
              </Field>
            </div>
            <button className="btn btn-primary" disabled={busy || !first || !second} onClick={() => void run(() => invoke('worker:traffic', { name, first, second, percentage, message: message || undefined }), '流量分配已提交')}>应用流量分配</button>
            <div className="mt-16">
              <StatusBadge value={Object.keys(data.settings ?? {}).length ? 'settings loaded' : 'no settings'} />
            </div>
          </div>
        </div>
      )}
    </StateBox>
  );
}

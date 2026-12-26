import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, formatTime, invoke, shortId } from '../utils';
import { Icon } from '../components/Icon';
import { ResourceTable } from '../components/ResourceTable';
import { Badge, ConfirmDialog, Field, JsonEditor, Modal, StateBox, StatusBadge, useToast } from '../components/ui';

export function PagesPage({ workspace }: AppPageProps) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('resource:list', { kind: 'pages', page });
      if (id !== seq.current) return;
      setRows(res.rows ?? []); setMore(Boolean(res.more));
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [page]);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await invoke('resource:save', { kind: 'pages', payload: { name: name.trim(), production_branch: branch.trim() || 'main' } });
      toast('Pages 项目已创建');
      if (res.notice) toast(res.notice, 'info');
      setCreateOpen(false); setName('');
      void load();
      if (res.row) setSelected(res.row);
    } catch (err) { toast(errText(err), 'error'); }
    finally { setBusy(false); }
  };

  if (selected) {
    return <PagesDetail project={selected} workspace={workspace} onBack={() => { setSelected(null); void load(); }} onUpdated={(row) => setSelected(row)} />;
  }

  const filtered = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>Pages</h2><p className="muted">管理静态与全栈 Pages 项目、部署分支、构建日志与环境变量。</p></div>
        <div className="btn-group">
          <button className="btn" onClick={() => void load()}><Icon name="refresh" size={15} /> 刷新</button>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" size={15} /> 创建项目</button>
        </div>
      </div>
      <div className="card">
        <div className="toolbar">
          <div className="search-input"><Icon name="search" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索项目…" /></div>
          <span className="muted small">{rows.length} 个项目</span>
        </div>
        <StateBox loading={loading} error={error} onRetry={() => void load()} empty={filtered.length === 0} emptyText="暂无 Pages 项目">
          <div className="table-wrap">
            <table>
              <thead><tr><th>项目</th><th>生产分支</th><th>生产域名</th><th>最近部署</th><th>操作</th></tr></thead>
              <tbody>
                {filtered.map((p, i) => {
                  const pname = String(p.name ?? p.id ?? '');
                  const latest = p.latest_deployment ?? {};
                  const url = latest.url || (Array.isArray(p.domains) ? `https://${p.domains[0]}` : '');
                  return (
                    <tr key={pname + i}>
                      <td><button className="link-btn strong mono" onClick={() => setSelected(p)}>{pname}</button></td>
                      <td className="mono small">{String(p.production_branch ?? 'main')}</td>
                      <td className="mono small">{url ? <a href={url.startsWith('http') ? url : `https://${url}`} target="_blank" rel="noreferrer">{String(url).replace(/^https?:\/\//, '')}</a> : '-'}</td>
                      <td><StatusBadge value={latest.latest_stage?.status ?? p.status ?? 'ready'} /></td>
                      <td><button className="btn btn-sm btn-primary-soft" onClick={() => setSelected(p)}>管理项目</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
        <Modal title="创建 Pages 项目" onClose={() => setCreateOpen(false)} footer={<><button className="btn" onClick={() => setCreateOpen(false)}>取消</button><button type="submit" form="pages-create" className="btn btn-primary" disabled={busy}>{busy ? '创建中…' : '创建'}</button></>}>
          <form id="pages-create" onSubmit={(e) => void create(e)}>
            <div className="form-grid">
              <Field label="项目名称" hint="将作为 <project>.pages.dev 子域"><input className="mono" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
              <Field label="生产分支"><input className="mono" value={branch} onChange={(e) => setBranch(e.target.value)} /></Field>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

type PTab = 'deployments' | 'branch' | 'env' | 'domains' | 'cache';

function PagesDetail({ project, workspace, onBack, onUpdated }: { project: Row; workspace: AppPageProps['workspace']; onBack: () => void; onUpdated: (r: Row) => void }) {
  const [tab, setTab] = useState<PTab>('deployments');
  const name = String(project.name ?? project.id ?? '');
  const parent = `/accounts/${currentAccount(workspace)?.accountID ?? ''}/pages/projects/${name}`;
  return (
    <div className="page-stack">
      <div className="page-head">
        <div className="btn-group">
          <button className="btn btn-sm" onClick={onBack}><Icon name="chevronLeft" size={15} /> 返回项目列表</button>
          <h2 className="mono mb-0">{name}</h2>
          <Badge tone="blue">{String(project.production_branch ?? 'main')}</Badge>
        </div>
      </div>
      <div className="tabs">
        {([['deployments', '部署列表'], ['branch', '部署分支'], ['env', '环境变量与配置'], ['domains', '自定义域名'], ['cache', '缓存管理']] as [PTab, string][]).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'deployments' && <DeploymentsTab name={name} parent={parent} />}
      {tab === 'branch' && <BranchTab name={name} initial={String(project.production_branch ?? 'main')} onUpdated={onUpdated} />}
      {tab === 'env' && <EnvTab name={name} project={project} onUpdated={onUpdated} />}
      {tab === 'domains' && <ResourceTable kind="pageDomains" parent={parent} />}
      {tab === 'cache' && <CacheTab name={name} />}
    </div>
  );
}

function DeploymentsTab({ name, parent }: { name: string; parent: string }) {
  const { toast } = useToast();
  const [logs, setLogs] = useState<{ title: string; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRb, setConfirmRb] = useState<Row | null>(null);

  const action = async (r: Row, act: 'retry' | 'rollback') => {
    const id = String(r.id ?? '');
    setBusyId(id);
    try {
      await invoke('pages:deploymentAction', { name, deploymentId: id, action: act });
      toast(act === 'retry' ? '已触发重新部署' : '已执行回滚');
      setConfirmRb(null);
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusyId(null); }
  };

  return (
    <>
      <ResourceTable
        kind="pageBuilds"
        parent={parent}
        readOnly
        columns={[
          { label: '部署 ID', render: (r) => <span className="mono small">{shortId(r.id, 12)}</span> },
          { label: '预览 URL', render: (r) => <a href={String(r.url ?? '#')} target="_blank" rel="noreferrer" className="mono small">{String(r.url ?? '-')}</a> },
          { label: '环境', render: (r) => <Badge>{String(r.environment ?? '-')}</Badge> },
          { label: '状态', render: (r) => <StatusBadge value={r.latest_stage?.status ?? r.latest_stage ?? '-'} /> },
          { label: '创建时间', render: (r) => <span className="small muted">{formatTime(r.created_on)}</span> },
        ]}
        extraActions={(r, refresh) => {
          const id = String(r.id ?? '');
          return (
            <>
              <button className="btn btn-sm" disabled={busyId === id} onClick={() => { void action(r, 'retry').then(refresh); }}>重试</button>
              <button className="btn btn-sm" disabled={busyId === id} onClick={() => setConfirmRb(r)}>回滚</button>
              <button className="btn btn-sm" onClick={() => {
                invoke('pages:logs', { name, deploymentId: id })
                  .then((res) => setLogs({ title: `构建日志 · ${shortId(id, 12)}`, text: JSON.stringify(res, null, 2) }))
                  .catch((e) => toast(errText(e), 'error'));
              }}>查看日志</button>
            </>
          );
        }}
      />
      {logs && <Modal title={logs.title} xwide onClose={() => setLogs(null)}><pre className="json-view tall">{logs.text}</pre></Modal>}
      {confirmRb && <ConfirmDialog title="确认回滚部署" requireType={false} danger={false} confirmText="执行回滚" description={<>将项目流量回滚到部署 <code>{String(confirmRb.id)}</code>？</>} onCancel={() => setConfirmRb(null)} onConfirm={() => void action(confirmRb, 'rollback')} />}
    </>
  );
}

function BranchTab({ name, initial, onUpdated }: { name: string; initial: string; onUpdated: (r: Row) => void }) {
  const { toast } = useToast();
  const [branch, setBranch] = useState(initial);
  const [deployBranch, setDeployBranch] = useState(initial);
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid-2">
      <div className="card">
        <h4>生产分支配置</h4>
        <Field label="production_branch">
          <input className="mono" value={branch} onChange={(e) => setBranch(e.target.value)} />
        </Field>
        <button className="btn btn-primary mt-12" disabled={busy} onClick={() => {
          setBusy(true);
          invoke('pages:patch', { name, body: { production_branch: branch } })
            .then((r) => { toast('生产分支已更新'); onUpdated(r); })
            .catch((e) => toast(errText(e), 'error')).finally(() => setBusy(false));
        }}>保存生产分支</button>
      </div>
      <div className="card">
        <h4>按分支触发部署</h4>
        <p className="muted small">为指定分支立即发起一次新的部署构建。</p>
        <Field label="部署分支名">
          <input className="mono" value={deployBranch} onChange={(e) => setDeployBranch(e.target.value)} placeholder="main" />
        </Field>
        <button className="btn btn-primary mt-12" disabled={busy || !deployBranch.trim()} onClick={() => {
          setBusy(true);
          invoke('pages:deploy', { name, branch: deployBranch.trim() })
            .then(() => toast(`已触发分支 ${deployBranch} 部署`))
            .catch((e) => toast(errText(e), 'error')).finally(() => setBusy(false));
        }}><Icon name="play" size={14} /> 开始部署</button>
      </div>
    </div>
  );
}

function EnvTab({ name, project, onUpdated }: { name: string; project: Row; onUpdated: (r: Row) => void }) {
  const { toast } = useToast();
  const prodEnv = project.deployment_configs?.production?.env_vars ?? {};
  const [prodBranch, setProdBranch] = useState(String(project.production_branch ?? 'main'));
  const [compat, setCompat] = useState(String(project.compatibility_date ?? project.deployment_configs?.production?.compatibility_date ?? ''));
  const [bodyText, setBodyText] = useState(JSON.stringify({ deployment_configs: { production: { env_vars: prodEnv } } }, null, 2));
  const [busy, setBusy] = useState(false);

  const applyPreset = (preset: 'node20' | 'emptyVar' | 'compatToday') => {
    try {
      const obj = JSON.parse(bodyText);
      obj.deployment_configs ??= {};
      obj.deployment_configs.production ??= {};
      obj.deployment_configs.production.env_vars ??= {};
      if (preset === 'node20') obj.deployment_configs.production.env_vars.NODE_VERSION = { value: '20' };
      if (preset === 'emptyVar') obj.deployment_configs.production.env_vars.EXAMPLE_VAR = { value: '' };
      if (preset === 'compatToday') obj.deployment_configs.production.compatibility_date = new Date().toISOString().slice(0, 10);
      setBodyText(JSON.stringify(obj, null, 2));
    } catch (e) { toast('请先修正 JSON：' + errText(e), 'error'); }
  };

  const save = async () => {
    setBusy(true);
    try {
      const extra = JSON.parse(bodyText || '{}');
      const body: Row = { ...extra, production_branch: prodBranch };
      if (compat) body.compatibility_date = compat;
      const res = await invoke('pages:patch', { name, body });
      toast('Pages 配置与环境变量已更新');
      onUpdated(res);
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className="card">
      <h4>项目环境变量与构建配置</h4>
      <p className="muted small">环境变量值采用 Cloudflare API 格式 <code>{`{"KEY": {"value": "..."}}`}</code>。也可在下方 JSON 中添加 preview 环境配置。</p>
      <div className="form-grid mb-12">
        <Field label="production_branch"><input className="mono" value={prodBranch} onChange={(e) => setProdBranch(e.target.value)} /></Field>
        <Field label="compatibility_date"><input type="date" className="mono" value={compat} onChange={(e) => setCompat(e.target.value)} /></Field>
      </div>
      <div className="btn-group mb-12 wrap-gap">
        <span className="muted small">快捷预设：</span>
        <button className="btn btn-sm" onClick={() => applyPreset('node20')}>NODE_VERSION = 20</button>
        <button className="btn btn-sm" onClick={() => applyPreset('emptyVar')}>新增示例变量</button>
        <button className="btn btn-sm" onClick={() => applyPreset('compatToday')}>设为今日兼容日期</button>
      </div>
      <JsonEditor value={bodyText} onChange={setBodyText} rows={18} label="PATCH 请求体预览 (env_vars / deployment_configs)" />
      <div className="form-actions"><button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存配置 (pages:patch)'}</button></div>
    </div>
  );
}

function CacheTab({ name }: { name: string }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card narrow-card">
      <h4>清理构建缓存</h4>
      <p className="muted small">清除 Pages 项目的构建缓存，下一次部署将执行全量重新构建。此操作不会中断当前线上访问。</p>
      <button className="btn btn-danger" onClick={() => setOpen(true)}>清理构建缓存</button>
      {open && <ConfirmDialog title="清理构建缓存" requireType={false} danger={false} confirmText="立即清理" busy={busy} description={<>确认清理项目 <strong>{name}</strong> 的构建缓存？</>} onCancel={() => setOpen(false)} onConfirm={() => {
        setBusy(true);
        invoke('pages:purgeCache', { name }).then(() => { toast('构建缓存已清理'); setOpen(false); }).catch((e) => toast(errText(e), 'error')).finally(() => setBusy(false));
      }} />}
    </div>
  );
}

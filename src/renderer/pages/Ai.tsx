import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, invoke, shortId } from '../utils';
import { Icon } from '../components/Icon';
import { ResourceTable } from '../components/ResourceTable';
import { Badge, JsonEditor, Modal, StateBox, StatusBadge, useToast } from '../components/ui';

export function AiPage({ workspace }: AppPageProps) {
  const [tab, setTab] = useState<'gateways' | 'models'>('gateways');
  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>AI Gateway / Workers AI</h2><p className="muted">管理 AI 网关、动态路由、日志与模型推理调试。</p></div>
      </div>
      <div className="tabs">
        <button className={`tab ${tab === 'gateways' ? 'active' : ''}`} onClick={() => setTab('gateways')}>AI 网关 Gateways</button>
        <button className={`tab ${tab === 'models' ? 'active' : ''}`} onClick={() => setTab('models')}>模型与推理 Workers AI</button>
      </div>
      {tab === 'gateways' ? <GatewaysPanel workspace={workspace} /> : <ModelsPanel />}
    </div>
  );
}

function GatewaysPanel({ workspace }: { workspace: AppPageProps['workspace'] }) {
  const accountId = currentAccount(workspace)?.accountID ?? '';
  const [selected, setSelected] = useState<Row | null>(null);
  const [sub, setSub] = useState<'routes' | 'gatewayDomains' | 'aliases' | 'logs'>('routes');
  const [routeDetail, setRouteDetail] = useState<Row | null>(null);

  if (selected) {
    const gid = String(selected.id ?? selected.gateway_id ?? '');
    const baseParent = `/accounts/${accountId}/ai-gateway/gateways/${gid}`;
    return (
      <div className="page-stack">
        <div className="page-head">
          <div className="btn-group">
            <button className="btn btn-sm" onClick={() => setSelected(null)}><Icon name="chevronLeft" size={14} /> 返回网关</button>
            <h3 className="mono mb-0">{gid}</h3>
          </div>
        </div>
        <div className="tabs">
          {([['routes', '动态路由'], ['gatewayDomains', '自定义域名'], ['aliases', '模型别名'], ['logs', '请求日志']] as const).map(([id, label]) => (
            <button key={id} className={`tab ${sub === id ? 'active' : ''}`} onClick={() => { setSub(id); setRouteDetail(null); }}>{label}</button>
          ))}
        </div>
        <ResourceTable
          kind={sub}
          parent={baseParent}
          readOnly={sub === 'logs'}
          defaultPayload={sub === 'gatewayDomains' ? { hostname: '' } : sub === 'routes' ? { id: '' } : undefined}
          extraActions={sub === 'routes' ? (r) => <button className="btn btn-sm" onClick={() => setRouteDetail(r)}>版本与部署</button> : undefined}
        />
        {routeDetail && sub === 'routes' && (
          <div className="card route-subpanel">
            <div className="card-title-row"><h4>路由版本 · {String(routeDetail.name ?? routeDetail.id)}</h4><button className="btn btn-sm" onClick={() => setRouteDetail(null)}>收起</button></div>
            <ResourceTable kind="routeVersions" parent={`${baseParent}/routes/${String(routeDetail.id ?? '')}`} compactHeader="路由版本" />
            <div className="mt-12"><ResourceTable kind="routeDeployments" parent={`${baseParent}/routes/${String(routeDetail.id ?? '')}`} compactHeader="路由部署" /></div>
          </div>
        )}
      </div>
    );
  }

  return <ResourceTable kind="gateways" onOpen={setSelected} />;
}

function ModelsPanel() {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [models, setModels] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [bodyText, setBodyText] = useState(JSON.stringify({ messages: [{ role: 'user', content: '' }], max_tokens: 256 }, null, 2));
  const [result, setResult] = useState<string>('');
  const [running, setRunning] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('ai:models', { search: applied || undefined, page: 1, perPage: 50 });
      if (id === seq.current) setModels(res.rows ?? []);
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [applied]);
  useEffect(() => { void load(); }, [load]);

  const pickModel = (r: Row) => {
    const id = String(r.name ?? r.id ?? '');
    setSelected(id);
    setResult('');
    const task = JSON.stringify(r.task ?? r.tasks ?? '').toLowerCase();
    if (id.includes('bge-') || task.includes('embedding')) {
      setBodyText(JSON.stringify({ text: 'Hello FlareDeck!' }, null, 2));
    } else if (task.includes('image') && !task.includes('text-to-image')) {
      setBodyText(JSON.stringify({ image: [] }, null, 2));
    } else {
      setBodyText(JSON.stringify({ messages: [{ role: 'user', content: '你好，请用一句话介绍你自己。' }], max_tokens: 256 }, null, 2));
    }
  };

  const run = async () => {
    setRunning(true); setResult('');
    try {
      const body = JSON.parse(bodyText || '{}');
      const res = await invoke('ai:run', { model: selected, body });
      setResult(JSON.stringify(res, null, 2));
    } catch (e) {
      const msg = errText(e);
      setResult(msg);
      toast(msg, 'error');
    } finally { setRunning(false); }
  };

  return (
    <div className="grid-ai">
      <div className="card">
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setApplied(search); }}>
          <div className="search-input"><Icon name="search" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索模型，如 llama、bge…" /></div>
          <button className="btn btn-sm" type="submit">搜索</button>
        </form>
        <StateBox loading={loading} error={error} onRetry={() => void load()} empty={models.length === 0} emptyText="未找到模型">
          <div className="model-list">
            {models.map((m, i) => {
              const name = String(m.name ?? m.id ?? '');
              const task = typeof m.task === 'object' && m.task !== null ? String((m.task as Row).name ?? '') : String(m.task ?? '');
              return (
                <button key={name + i} className={`model-item ${selected === name ? 'selected' : ''}`} onClick={() => pickModel(m)}>
                  <div className="mono strong-text small">{name}</div>
                  <div className="row-between mt-4"><Badge>{task || 'AI'}</Badge><span className="muted tiny">{shortId(m.id, 12)}</span></div>
                </button>
              );
            })}
          </div>
        </StateBox>
      </div>
      <div className="card">
        <h4 className="mb-8">推理调试台</h4>
        <p className="muted small">当前模型：<code>{selected || '请从左侧选择模型'}</code></p>
        <JsonEditor label="请求 Body (JSON)" rows={12} value={bodyText} onChange={setBodyText} />
        <div className="form-actions"><button className="btn btn-primary" disabled={!selected || running} onClick={() => void run()}>{running ? '推理中…' : '运行推理'}</button></div>
        {result && <div className="mt-12"><StatusBadge value={result.startsWith('{') || result.startsWith('[') ? 'response ok' : 'error'} /><pre className="json-view tall mt-8">{result}</pre></div>}
      </div>
    </div>
  );
}

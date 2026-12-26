import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DNS_TYPES, PROXIABLE_TYPES, STRUCTURED_TYPES, dataTemplate, draftFromRecord } from '../../shared/dns';
import type { DNSDraft, DNSRecord, Zone } from '../../shared/types';
import type { AppPageProps, NavTarget } from '../types';
import { errText, formatTime, invoke } from '../utils';
import { Icon } from '../components/Icon';
import { ResourceTable } from '../components/ResourceTable';
import { Badge, ConfirmDialog, Field, Modal, StateBox, StatusBadge, useToast } from '../components/ui';
import { copyText } from '../utils';

export function ZonesPage({ navigate, navTarget }: AppPageProps & { navTarget?: NavTarget }) {
  const { toast } = useToast();
  const [selected, setSelected] = useState<Zone | null>(navTarget?.zone ?? null);
  const [dnsSeed, setDnsSeed] = useState(navTarget?.dnsQuery ?? '');
  const [rows, setRows] = useState<Zone[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteZone, setDeleteZone] = useState<Zone | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('zone:list', { query: appliedQuery || undefined, status: status || undefined, page, perPage: 20 });
      if (id !== seq.current) return;
      setRows(res.rows ?? []); setMore(Boolean(res.more));
    } catch (e) {
      if (id === seq.current) setError(errText(e));
    } finally { if (id === seq.current) setLoading(false); }
  }, [appliedQuery, status, page]);

  useEffect(() => { void load(); }, [load]);

  const togglePause = async (z: Zone, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(z.id);
    try {
      const next = await invoke('zone:update', { zoneId: z.id, paused: !z.paused });
      toast(next.paused ? '站点已暂停' : '站点已恢复');
      void load();
    } catch (err) { toast(errText(err), 'error'); }
    finally { setBusyId(null); }
  };

  const createZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const z = await invoke('zone:create', { name: newName.trim() });
      toast(`站点 ${z.name} 已添加，请按提示配置名称服务器`);
      setCreateOpen(false); setNewName('');
      void load();
    } catch (err) { toast(errText(err), 'error'); }
    finally { setCreating(false); }
  };

  if (selected) {
    return <ZoneDetail key={selected.id} zone={selected} initialDnsQuery={dnsSeed} onBack={() => { setSelected(null); setDnsSeed(''); }} navigate={navigate} />;
  }

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>站点与 DNS</h2><p className="muted">管理域名站点状态、DNS 解析记录、SSL/TLS 与证书。</p></div>
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" size={15} /> 添加站点</button>
      </div>
      <div className="card">
        <div className="toolbar">
          <form className="toolbar-left" onSubmit={(e) => { e.preventDefault(); setPage(1); setAppliedQuery(query); }}>
            <div className="search-input"><Icon name="search" size={15} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索域名…" /></div>
            <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
              <option value="">全部状态</option><option value="active">Active</option><option value="pending">Pending</option><option value="paused">Paused</option><option value="moved">Moved</option>
            </select>
            <button className="btn" type="submit">查询</button>
          </form>
          <button className="btn btn-sm" onClick={() => void load()}><Icon name="refresh" size={14} /> 刷新</button>
        </div>
        <StateBox loading={loading} error={error} onRetry={() => void load()} empty={rows.length === 0} emptyText="暂无站点">
          <div className="table-wrap">
            <table>
              <thead><tr><th>域名</th><th>状态</th><th>套餐</th><th>名称服务器</th><th>操作</th></tr></thead>
              <tbody>
                {rows.map((z) => (
                  <tr key={z.id} className="clickable-row" onClick={() => setSelected(z)}>
                    <td><span className="strong-text mono link-color">{z.name}</span><div className="muted tiny mono">{z.id}</div></td>
                    <td><StatusBadge value={z.paused ? 'paused' : (z.status || 'active')} /></td>
                    <td className="muted small">{typeof z.plan === 'string' ? z.plan : ((z.plan as { name?: string } | undefined)?.name || '-')}</td>
                    <td className="mono small muted">{(z.name_servers ?? []).slice(0, 2).join(', ') || '-'}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="btn-group">
                        <button className="btn btn-sm btn-primary-soft" onClick={() => setSelected(z)}>管理</button>
                        <button className="btn btn-sm" disabled={busyId === z.id} onClick={(e) => void togglePause(z, e)}>{z.paused ? '恢复' : '暂停'}</button>
                        <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleteZone(z)}><Icon name="trash" size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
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
        <Modal title="添加站点 (Zone)" onClose={() => setCreateOpen(false)} footer={<><button className="btn" onClick={() => setCreateOpen(false)}>取消</button><button className="btn btn-primary" form="zone-create-form" type="submit" disabled={creating}>{creating ? '创建中…' : '创建'}</button></>}>
          <form id="zone-create-form" onSubmit={(e) => void createZone(e)}>
            <Field label="根域名" hint="输入根域名，例如 example.com（不含 https://）">
              <input autoFocus className="mono" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="example.com" required />
            </Field>
          </form>
        </Modal>
      )}

      {deleteZone && (
        <DeleteZoneModal zone={deleteZone} onClose={() => setDeleteZone(null)} onDone={() => { setDeleteZone(null); void load(); }} />
      )}
    </div>
  );
}

function DeleteZoneModal({ zone, onClose, onDone }: { zone: Zone; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      title="删除站点"
      expected={zone.name}
      busy={busy}
      onCancel={onClose}
      description={<>删除站点 <strong className="mono">{zone.name}</strong> 将移除其全部 DNS 记录与配置。请谨慎操作。</>}
      onConfirm={() => {
        setBusy(true);
        invoke('zone:delete', { zoneId: zone.id, confirmation: zone.name })
          .then(() => { toast('站点已删除'); onDone(); })
          .catch((e) => toast(errText(e), 'error'))
          .finally(() => setBusy(false));
      }}
    />
  );
}

type ZoneTab = 'dns' | 'ssl' | 'certificates' | 'origins';

function ZoneDetail({ zone, initialDnsQuery, onBack, navigate }: { zone: Zone; initialDnsQuery: string; onBack: () => void; navigate: AppPageProps['navigate'] }) {
  const [tab, setTab] = useState<ZoneTab>('dns');
  return (
    <div className="page-stack">
      <div className="page-head">
        <div className="btn-group">
          <button className="btn btn-sm" onClick={onBack}><Icon name="chevronLeft" size={15} /> 返回站点列表</button>
          <div>
            <h2 className="mono">{zone.name}</h2>
            <span className="muted small mono">Zone ID: {zone.id}</span>
          </div>
          <StatusBadge value={zone.paused ? 'paused' : (zone.status || 'active')} />
        </div>
        <button className="btn" onClick={() => navigate('email', { zoneId: zone.id })}><Icon name="mail" size={15} /> Email Routing</button>
      </div>
      <div className="tabs">
        {([['dns', 'DNS 记录'], ['ssl', 'SSL/TLS'], ['certificates', '边缘证书'], ['origins', '源站证书']] as [ZoneTab, string][]).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'dns' && <DnsPanel zone={zone} initialQuery={initialDnsQuery} />}
      {tab === 'ssl' && <SslPanel zone={zone} />}
      {tab === 'certificates' && (
        <ResourceTable kind="certificates" zoneId={zone.id} readOnly emptyText="暂无边缘证书" />
      )}
      {tab === 'origins' && (
        <ResourceTable kind="origins" zoneId={zone.id} listQuery={{ zone_id: zone.id }} readOnly emptyText="暂无缘站证书" />
      )}
    </div>
  );
}

function SslPanel({ zone }: { zone: Zone }) {
  const { toast } = useToast();
  const [data, setData] = useState<{ ssl: Record<string, any>; universal: Record<string, any> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await invoke('zone:ssl', { zoneId: zone.id })); }
    catch (e) { setError(errText(e)); }
    finally { setLoading(false); }
  }, [zone.id]);
  useEffect(() => { void load(); }, [load]);

  const current = String(data?.ssl?.value ?? data?.ssl?.setting?.value ?? '').toLowerCase();
  const setMode = async (value: string) => {
    setBusy(true);
    try {
      await invoke('zone:setSsl', { zoneId: zone.id, value });
      toast(`SSL/TLS 模式已设为 ${value}`);
      void load();
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <StateBox loading={loading} error={error} onRetry={() => void load()}>
      <div className="grid-2">
        <div className="card">
          <h4>SSL/TLS 加密模式</h4>
          <p className="muted small">当前模式：<strong className="text-accent">{current || '-'}</strong></p>
          <div className="ssl-options">
            {[
              ['off', 'Off · 不加密', 'Cloudflare 与源站均不加密'],
              ['flexible', 'Flexible · 灵活', '用户到 Cloudflare 加密，源站走 HTTP'],
              ['full', 'Full · 完全', '端到端加密，允许自签名源站证书'],
              ['strict', 'Full (Strict) · 完全严格', '端到端加密并严格验证源站证书（推荐）'],
            ].map(([val, label, desc]) => (
              <button key={val} className={`ssl-card ${current === val ? 'selected' : ''}`} disabled={busy} onClick={() => void setMode(val)}>
                <strong>{label}</strong><span className="muted small">{desc}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="card">
          <h4>Universal SSL / 通用设置</h4>
          <pre className="json-view">{JSON.stringify(data?.universal ?? {}, null, 2)}</pre>
          <h4 className="mt-16">原始 SSL 设置</h4>
          <pre className="json-view">{JSON.stringify(data?.ssl ?? {}, null, 2)}</pre>
        </div>
      </div>
    </StateBox>
  );
}

function DnsPanel({ zone, initialQuery }: { zone: Zone; initialQuery: string }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<DNSRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState('');
  const [nameInput, setNameInput] = useState(initialQuery || '');
  const [nameFilter, setNameFilter] = useState(initialQuery || '');
  const [proxiedFilter, setProxiedFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ record?: DNSRecord; draft: DNSDraft } | null>(null);
  const [deleting, setDeleting] = useState<DNSRecord | null>(null);
  const [bindMode, setBindMode] = useState<'import' | 'export' | null>(null);
  const [bindText, setBindText] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('dns:list', {
        zoneId: zone.id,
        type: typeFilter || undefined,
        name: nameFilter || undefined,
        proxied: proxiedFilter === 'all' ? undefined : proxiedFilter === 'true',
        page, perPage: 50,
      });
      if (id !== seq.current) return;
      setRows(res.rows ?? []); setMore(Boolean(res.more)); setChecked(new Set());
    } catch (e) {
      if (id === seq.current) setError(errText(e));
    } finally { if (id === seq.current) setLoading(false); }
  }, [zone.id, typeFilter, nameFilter, proxiedFilter, page]);

  useEffect(() => { void load(); }, [load]);

  const quickProxy = async (r: DNSRecord) => {
    try {
      const draft = { ...draftFromRecord(r, zone.name), proxied: !r.proxied };
      await invoke('dns:save', { zoneId: zone.id, zoneName: zone.name, recordId: r.id, draft, original: r });
      toast(`${r.name} 代理已${draft.proxied ? '开启' : '关闭'}`);
      void load();
    } catch (e) { toast(errText(e), 'error'); }
  };

  const bulkProxy = async (proxied: boolean) => {
    const ids = rows.filter((r) => checked.has(r.id) && PROXIABLE_TYPES.has(r.type)).map((r) => r.id);
    if (!ids.length) { toast('请勾选支持代理的记录（A / AAAA / CNAME）', 'info'); return; }
    setBusy(true);
    try {
      const res = await invoke('dns:bulkProxy', { zoneId: zone.id, recordIds: ids, proxied });
      toast(`批量代理完成：成功 ${res.updated} 条${res.failed.length ? `，失败 ${res.failed.length} 条` : ''}`, res.failed.length ? 'info' : 'success');
      void load();
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  const openAdd = () => setEditing({ draft: draftFromRecord(undefined, zone.name) });
  const openEdit = (r: DNSRecord) => setEditing({ record: r, draft: draftFromRecord(r, zone.name) });

  const saveDns = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await invoke('dns:save', { zoneId: zone.id, zoneName: zone.name, recordId: editing.record?.id, draft: editing.draft, original: editing.record });
      toast(editing.record ? 'DNS 记录已更新' : 'DNS 记录已添加');
      setEditing(null); void load();
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.id));

  return (
    <div className="card">
      <div className="toolbar wrap-gap">
        <div className="toolbar-left wrap-gap">
          <select value={typeFilter} onChange={(e) => { setPage(1); setTypeFilter(e.target.value); }}>
            <option value="">全部类型</option>
            {DNS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <form onSubmit={(e) => { e.preventDefault(); setPage(1); setNameFilter(nameInput.trim()); }}>
            <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} placeholder="按名称过滤…" className="w-180" />
          </form>
          <select value={proxiedFilter} onChange={(e) => { setPage(1); setProxiedFilter(e.target.value); }}>
            <option value="all">代理状态：全部</option><option value="true">仅已代理</option><option value="false">仅仅 DNS</option>
          </select>
        </div>
        <div className="btn-group wrap-gap">
          {checked.size > 0 && <>
            <button className="btn btn-sm" disabled={busy} onClick={() => void bulkProxy(true)}>批量代理 ({checked.size})</button>
            <button className="btn btn-sm" disabled={busy} onClick={() => void bulkProxy(false)}>批量仅 DNS</button>
          </>}
          <button className="btn btn-sm" onClick={() => { setBindText(''); setBindMode('import'); }}>BIND 导入</button>
          <button className="btn btn-sm" disabled={busy} onClick={() => {
            setBusy(true);
            invoke('dns:export', { zoneId: zone.id, zoneName: zone.name })
              .then((r) => { setBindText(r.bind); setBindMode('export'); })
              .catch((e) => toast(errText(e), 'error'))
              .finally(() => setBusy(false));
          }}>导出 BIND</button>
          <button className="btn btn-sm btn-primary" onClick={openAdd}><Icon name="plus" size={14} /> 添加记录</button>
        </div>
      </div>
      <StateBox loading={loading} error={error} onRetry={() => void load()} empty={rows.length === 0} emptyText="没有匹配的 DNS 记录">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="w-32"><input type="checkbox" checked={allChecked} onChange={(e) => setChecked(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
                <th>类型</th><th>名称</th><th>内容 / 目标</th><th>代理状态</th><th>TTL</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><input type="checkbox" checked={checked.has(r.id)} onChange={(e) => {
                    const next = new Set(checked);
                    if (e.target.checked) next.add(r.id); else next.delete(r.id);
                    setChecked(next);
                  }} /></td>
                  <td><Badge tone={PROXIABLE_TYPES.has(r.type) ? 'orange' : 'blue'}>{r.type}</Badge></td>
                  <td className="mono strong-text">{r.name}</td>
                  <td className="mono small dns-content" title={r.content || JSON.stringify(r.data)}>{r.content || (r.data ? JSON.stringify(r.data) : '-')}</td>
                  <td>
                    {PROXIABLE_TYPES.has(r.type) ? (
                      <button className={`proxy-pill ${r.proxied ? 'on' : ''}`} onClick={() => void quickProxy(r)} title="点击切换代理">
                        <span className="dot" /> {r.proxied ? '已代理' : '仅 DNS'}
                      </button>
                    ) : <span className="muted small">仅 DNS</span>}
                  </td>
                  <td className="small muted">{r.ttl === 1 ? '自动' : r.ttl}</td>
                  <td>
                    <div className="btn-group">
                      <button className="btn btn-sm" onClick={() => openEdit(r)}>编辑</button>
                      <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleting(r)}><Icon name="trash" size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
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

      {editing && <DnsRecordModal draft={editing.draft} isEdit={Boolean(editing.record)} busy={busy} onChange={(draft) => setEditing({ ...editing, draft })} onClose={() => setEditing(null)} onSave={() => void saveDns()} />}

      {deleting && (
        <ConfirmDialog
          title="删除 DNS 记录"
          expected={deleting.name}
          busy={busy}
          description={<>删除 <Badge>{deleting.type}</Badge> 记录 <code>{deleting.name}</code> → <code>{deleting.content}</code></>}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setBusy(true);
            invoke('dns:delete', { zoneId: zone.id, recordId: deleting.id, name: deleting.name, confirmation: deleting.name })
              .then(() => { toast('记录已删除'); setDeleting(null); void load(); })
              .catch((e) => toast(errText(e), 'error'))
              .finally(() => setBusy(false));
          }}
        />
      )}

      {bindMode === 'import' && (
        <Modal title={`BIND 导入 · ${zone.name}`} wide onClose={() => setBindMode(null)} footer={<><button className="btn" onClick={() => setBindMode(null)}>取消</button><button className="btn btn-primary" disabled={busy || !bindText.trim()} onClick={() => {
          setBusy(true);
          invoke('dns:import', { zoneId: zone.id, zoneName: zone.name, bind: bindText })
            .then((res) => { toast(`成功导入 ${res.created} 条记录${res.failed.length ? `，${res.failed.length} 条失败` : ''}`); if (res.failed.length) toast(res.failed.slice(0, 5).join('; '), 'info'); setBindMode(null); void load(); })
            .catch((e) => toast(errText(e), 'error'))
            .finally(() => setBusy(false));
        }}>导入 DNS</button></>}>
          <div className="mb-12">
            <input type="file" accept=".txt,.bind,.zone,text/plain" onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => setBindText(String(reader.result ?? ''));
              reader.readAsText(file);
            }} />
          </div>
          <Field label="或粘贴 BIND 区域文件内容" full>
            <textarea className="code-area mono" rows={14} value={bindText} onChange={(e) => setBindText(e.target.value)} placeholder={'$ORIGIN example.com.\n@ 300 IN A 192.0.2.1 ; proxied\nwww 300 IN CNAME example.com.'} />
          </Field>
        </Modal>
      )}

      {bindMode === 'export' && (
        <Modal title={`BIND 导出 · ${zone.name}`} wide onClose={() => setBindMode(null)} footer={
          <>
            <button className="btn" onClick={() => copyText(bindText, () => toast('BIND 配置已复制'))}>复制文本</button>
            <button className="btn btn-primary" disabled={!bindText} onClick={() => {
              invoke('dialog:saveText', { defaultName: `${zone.name}.bind.txt`, content: bindText })
                .then((res) => { if (res.saved) { toast(`已保存至 ${res.filePath || '本地文件'}`); setBindMode(null); } })
                .catch((e) => toast(errText(e), 'error'));
            }}>保存文件</button>
          </>
        }>
          {!bindText ? <StateBox loading={true} /> : <textarea className="code-area mono" rows={18} value={bindText} onChange={(e) => setBindText(e.target.value)} />}
          {bindMode === 'export' && !bindText && null}
        </Modal>
      )}
    </div>
  );
}

function DnsRecordModal({ draft, isEdit, busy, onChange, onClose, onSave }: {
  draft: DNSDraft; isEdit: boolean; busy: boolean; onChange: (d: DNSDraft) => void; onClose: () => void; onSave: () => void;
}) {
  const structured = STRUCTURED_TYPES.has(draft.type);
  const proxiable = PROXIABLE_TYPES.has(draft.type);
  const patch = (p: Partial<DNSDraft>) => onChange({ ...draft, ...p });
  const changeType = (type: string) => {
    const next = { ...draft, type, proxied: PROXIABLE_TYPES.has(type) ? draft.proxied : false };
    if (STRUCTURED_TYPES.has(type) && !next.dataText.trim()) next.dataText = JSON.stringify(dataTemplate(type), null, 2);
    onChange(next);
  };
  return (
    <Modal title={isEdit ? '编辑 DNS 记录' : '添加 DNS 记录'} wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>取消</button><button className="btn btn-primary" disabled={busy} onClick={onSave}>{busy ? '保存中…' : '保存记录'}</button></>}>
      <div className="form-grid">
        <Field label="记录类型">
          <select value={draft.type} onChange={(e) => changeType(e.target.value)}>
            {DNS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="名称 (Name)" hint="支持 @、www 或完整子域名">
          <input className="mono" value={draft.name} onChange={(e) => patch({ name: e.target.value })} placeholder="@" />
        </Field>
        {structured ? (
          <div className="field-full">
            <div className="row-between mb-8">
              <span className="field-label">结构化数据 (JSON data)</span>
              <button type="button" className="btn btn-sm" onClick={() => patch({ dataText: JSON.stringify(dataTemplate(draft.type), null, 2) })}>填充 {draft.type} 模板</button>
            </div>
            <textarea className="code-area mono" rows={7} value={draft.dataText} onChange={(e) => patch({ dataText: e.target.value })} spellCheck={false} />
          </div>
        ) : (
          <Field label="记录内容 (Content)" full>
            <textarea rows={2} className="mono" value={draft.content} onChange={(e) => patch({ content: e.target.value })} placeholder={draft.type === 'A' ? '192.0.2.1' : draft.type === 'CNAME' ? 'target.example.com' : '记录内容'} />
          </Field>
        )}
        {(draft.type === 'MX' || draft.type === 'URI') && (
          <Field label="优先级 (Priority)">
            <input type="number" min={0} max={65535} value={draft.priority} onChange={(e) => patch({ priority: Number(e.target.value) })} />
          </Field>
        )}
        <Field label="TTL (秒)" hint="1 表示自动 (Auto)；未代理时范围 30–86400">
          <input type="number" value={draft.ttl} onChange={(e) => patch({ ttl: Number(e.target.value) })} disabled={proxiable && draft.proxied} />
        </Field>
        {proxiable && (
          <Field label="Cloudflare 代理">
            <label className="switch-line"><input type="checkbox" checked={draft.proxied} onChange={(e) => patch({ proxied: e.target.checked })} /> 开启橙色云代理（CDN / WAF）</label>
          </Field>
        )}
        <Field label="备注 (Comment)" full>
          <input value={draft.comment} onChange={(e) => patch({ comment: e.target.value })} placeholder="可选备注" />
        </Field>
        <Field label="标签 (Tags，每行一个)" full>
          <textarea rows={2} className="mono" value={draft.tags} onChange={(e) => patch({ tags: e.target.value })} placeholder="env:prod&#10;owner:web" />
        </Field>
      </div>
    </Modal>
  );
}

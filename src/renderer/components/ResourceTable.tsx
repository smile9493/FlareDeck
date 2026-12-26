import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RESOURCE_SPECS } from '../../shared/resources';
import type { ResourceKind, Row } from '../../shared/types';
import { errText, formatTime, getPath, invoke, shortId } from '../utils';
import { Icon } from './Icon';
import { ConfirmDialog, Field, JsonEditor, Modal, StateBox, StatusBadge, useToast } from './ui';

export interface FieldSpec {
  key: string;
  label: string;
  type?: 'text' | 'password' | 'textarea' | 'number' | 'checkbox' | 'select';
  options?: string[];
  placeholder?: string;
  full?: boolean;
}

export interface ResourceColumn { label: string; render: (row: Row) => React.ReactNode }

const DEFAULT_FIELDS: Partial<Record<ResourceKind, FieldSpec[]>> = {
  buckets: [{ key: 'name', label: '存储桶名称' }, { key: 'location', label: '位置提示 (可选)', placeholder: 'WNAM / ENAM / APAC' }],
  bucketDomains: [{ key: 'domain', label: '自定义域名' }],
  workers: [{ key: 'id', label: 'Worker 名称' }],
  scripts: [{ key: 'id', label: '脚本名称' }],
  workerDomains: [{ key: 'hostname', label: '主机名' }, { key: 'zone_id', label: 'Zone ID' }, { key: 'service', label: 'Worker 服务' }],
  workerRoutes: [{ key: 'pattern', label: '路由模式', placeholder: 'example.com/*' }, { key: 'script', label: 'Worker 脚本名称' }],
  secrets: [
    { key: 'name', label: '变量名称' },
    { key: 'type', label: '类型', type: 'select', options: ['plain_text', 'secret_text'] },
    { key: 'text', label: '变量值', type: 'password', full: true, placeholder: '输入值（编辑时请重新填写密钥值）' },
  ],
  pageDomains: [{ key: 'name', label: '域名' }],
  gateways: [
    { key: 'id', label: '网关 ID / 名称' },
    { key: 'cache_ttl', label: '缓存秒数', type: 'number' },
    { key: 'collect_logs', label: '收集日志', type: 'checkbox' },
  ],
  gatewayDomains: [{ key: 'hostname', label: '自定义主机名' }],
  tunnels: [{ key: 'name', label: '隧道名称' }, { key: 'config_src', label: '配置来源', type: 'select', options: ['cloudflare', 'local'] }],
  tunnelRoutes: [{ key: 'network', label: '网段 CIDR', placeholder: '10.0.0.0/8' }, { key: 'tunnel_id', label: 'Tunnel ID' }],
  virtualNetworks: [{ key: 'name', label: '网络名称' }, { key: 'comment', label: '备注' }],
  privateHostnames: [{ key: 'hostname', label: '私有主机名' }, { key: 'tunnel_id', label: 'Tunnel ID' }, { key: 'network', label: 'VNet ID (可选)' }],
  accessApps: [
    { key: 'name', label: '应用名称' }, { key: 'domain', label: '应用域名' },
    { key: 'type', label: '类型', type: 'select', options: ['self_hosted', 'saas', 'ssh', 'vnc', 'rdp'] },
  ],
  accessPolicies: [{ key: 'name', label: '策略名称' }, { key: 'decision', label: '决策', type: 'select', options: ['allow', 'deny', 'bypass'] }],
  serviceTokens: [
    { key: 'name', label: '令牌名称' },
    { key: 'duration', label: '有效期', type: 'select', options: ['8760h', '87600h', 'forever'] },
  ],
  pages: [{ key: 'name', label: '项目名称' }, { key: 'production_branch', label: '生产分支' }],
};

function defaultPayloadFor(kind: ResourceKind): Row {
  if (kind === 'secrets') return { name: '', type: 'plain_text', text: '' };
  if (kind === 'gateways') return { id: '', cache_ttl: 3600, collect_logs: true };
  if (kind === 'serviceTokens') return { name: '', duration: '8760h' };
  if (kind === 'accessApps') return { name: '', domain: '', type: 'self_hosted' };
  if (kind === 'accessPolicies') return { name: '', decision: 'allow' };
  if (kind === 'workerRoutes') return { pattern: '', script: '' };
  if (kind === 'bucketDomains') return { domain: '' };
  if (kind === 'tunnels') return { name: '', config_src: 'cloudflare' };
  return { name: '' };
}

function cleanRowPayload(row: Row): Row {
  const copy: Row = { ...row };
  for (const k of ['created_on', 'created_at', 'modified_on', 'updated_at', 'deleted_at']) delete copy[k];
  return copy;
}

export interface ResourceTableProps {
  kind: ResourceKind;
  parent?: string;
  zoneId?: string;
  listQuery?: Record<string, string>;
  defaultPayload?: Row;
  fields?: FieldSpec[];
  columns?: ResourceColumn[];
  readOnly?: boolean;
  compactHeader?: string;
  onOpen?: (row: Row) => void;
  extraActions?: (row: Row, refresh: () => void) => React.ReactNode;
  emptyText?: string;
}

export function ResourceTable({
  kind, parent = '', zoneId = '', listQuery, defaultPayload, fields, columns, readOnly, compactHeader, onOpen, extraActions, emptyText,
}: ResourceTableProps) {
  const spec = RESOURCE_SPECS[kind];
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [more, setMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [cursors, setCursors] = useState<Record<number, string | undefined>>({ 1: undefined });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<{ row?: Row; payload: Row; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const seqRef = useRef(0);

  const queryKey = JSON.stringify(listQuery ?? {});

  const load = useCallback(async (targetPage: number, cursor?: string) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('resource:list', {
        kind, parent: parent || undefined, zoneId: zoneId || undefined,
        page: spec.paginated ? targetPage : undefined,
        cursor: cursor || undefined,
        query: (queryKey !== '{}' || spec.fixedQuery) ? { ...(spec.fixedQuery ?? {}), ...(listQuery ?? {}) } : undefined,
      });
      if (seq !== seqRef.current) return;
      setRows(res.rows ?? []);
      setMore(Boolean(res.more));
      setTotal(res.total ?? null);
      if (res.cursor) setCursors((prev) => ({ ...prev, [targetPage + 1]: res.cursor! }));
    } catch (e) {
      if (seq !== seqRef.current) return;
      setError(errText(e));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [kind, parent, zoneId, queryKey, spec.paginated, spec.fixedQuery]);

  useEffect(() => {
    void load(page, cursors[page]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, page, tick]);

  useEffect(() => { setPage(1); setCursors({ 1: undefined }); }, [kind, parent, zoneId, queryKey]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
  }, [rows, search]);

  const openCreate = () => {
    const base = { ...defaultPayloadFor(kind), ...(defaultPayload ?? {}) };
    setEditing({ payload: base, text: JSON.stringify(base, null, 2) });
  };
  const openEdit = (row: Row) => {
    const base = cleanRowPayload(row);
    setEditing({ row, payload: base, text: JSON.stringify(base, null, 2) });
  };
  const updateField = (key: string, value: unknown) => {
    if (!editing) return;
    const next = { ...editing.payload, [key]: value };
    setEditing({ ...editing, payload: next, text: JSON.stringify(next, null, 2) });
  };

  const save = async () => {
    if (!editing) return;
    let payload: Row;
    try {
      payload = JSON.parse(editing.text);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Payload 必须是 JSON 对象');
    } catch (e) { toast('JSON 无效：' + errText(e), 'error'); return; }
    setSaving(true);
    try {
      const res = await invoke('resource:save', { kind, parent: parent || undefined, zoneId: zoneId || undefined, row: editing.row, payload });
      toast(editing.row ? `${spec.labelZh}已更新` : `${spec.labelZh}已创建`);
      if (res.notice) toast(res.notice, 'info');
      setEditing(null);
      refresh();
    } catch (e) {
      toast(errText(e), 'error');
    } finally { setSaving(false); }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setSaving(true);
    try {
      await invoke('resource:delete', {
        kind, parent: parent || undefined, zoneId: zoneId || undefined,
        row: deleting, confirmation: spec.title(deleting),
      });
      toast('已删除');
      setDeleting(null);
      refresh();
    } catch (e) { toast(errText(e), 'error'); }
    finally { setSaving(false); }
  };

  const formFields = fields ?? DEFAULT_FIELDS[kind];

  const defaultColumns: ResourceColumn[] = [
    {
      label: spec.labelZh,
      render: (r) => onOpen
        ? <button className="link-btn strong" onClick={() => onOpen(r)}>{spec.title(r) || '-'}</button>
        : <span className="strong-text">{spec.title(r) || '-'}</span>,
    },
    { label: '详情', render: (r) => <span className="muted small">{spec.subtitle(r) || '-'}</span> },
    {
      label: 'ID', render: (r) => <span className="mono small" title={spec.idOf(r)}>{shortId(spec.idOf(r), 14)}</span>,
    },
  ];

  const activeColumns = columns ?? defaultColumns;

  return (
    <div className="card">
      <div className="toolbar">
        <div className="toolbar-left">
          {compactHeader && <h4 className="mb-0">{compactHeader}</h4>}
          <div className="search-input">
            <Icon name="search" size={15} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`筛选${spec.labelZh}…`} />
          </div>
          {total !== null && <span className="muted small">共 {total} 项</span>}
        </div>
        <div className="btn-group">
          <button className="btn btn-sm" onClick={refresh}><Icon name="refresh" size={14} /> 刷新</button>
          {!readOnly && spec.create && (
            <button className="btn btn-sm btn-primary" onClick={openCreate}><Icon name="plus" size={14} /> 新建</button>
          )}
        </div>
      </div>
      <StateBox loading={loading && rows.length === 0} error={error} onRetry={refresh} empty={filtered.length === 0} emptyText={emptyText || `暂无${spec.labelZh}`}>
        {rows.length === 0 && loading ? null : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {activeColumns.map((c) => <th key={c.label}>{c.label}</th>)}
                  <th className="th-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => (
                  <tr key={spec.idOf(r) || i}>
                    {activeColumns.map((c) => <td key={c.label}>{c.render(r)}</td>)}
                    <td className="td-actions">
                      <div className="btn-group">
                        {extraActions && extraActions(r, refresh)}
                        {!readOnly && spec.update && (
                          <button className="btn btn-sm" onClick={() => openEdit(r)}><Icon name="edit" size={13} /> 编辑</button>
                        )}
                        {!readOnly && spec.canDelete && (
                          <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleting(r)} title="删除"><Icon name="trash" size={14} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StateBox>
      {(page > 1 || more) && (
        <div className="pagination">
          <button className="btn btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <Icon name="chevronLeft" size={14} /> 上一页
          </button>
          <span className="muted small">第 {page} 页</span>
          <button className="btn btn-sm" disabled={!more || loading} onClick={() => setPage((p) => p + 1)}>
            下一页 <Icon name="chevronRight" size={14} />
          </button>
        </div>
      )}

      {editing && (
        <Modal
          title={editing.row ? `编辑${spec.labelZh}` : `新建${spec.labelZh}`}
          wide
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)}>取消</button>
              <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>{saving ? '保存中…' : '保存'}</button>
            </>
          }
        >
          {formFields && formFields.length > 0 && (
            <div className="form-grid mb-16">
              {formFields.map((f) => (
                <Field key={f.key} label={f.label} full={f.full}>
                  {f.type === 'select' ? (
                    <select value={String(editing.payload[f.key] ?? '')} onChange={(e) => updateField(f.key, e.target.value)}>
                      {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.type === 'checkbox' ? (
                    <input type="checkbox" checked={Boolean(editing.payload[f.key])} onChange={(e) => updateField(f.key, e.target.checked)} />
                  ) : f.type === 'textarea' ? (
                    <textarea rows={3} value={String(editing.payload[f.key] ?? '')} onChange={(e) => updateField(f.key, e.target.value)} placeholder={f.placeholder} />
                  ) : (
                    <input
                      type={f.type === 'number' ? 'number' : f.type === 'password' ? ('pass' + 'word') : 'text'}
                      className={f.type === 'password' ? 'mono' : ''}
                      value={String(editing.payload[f.key] ?? '')}
                      onChange={(e) => updateField(f.key, f.type === 'number' ? Number(e.target.value) : e.target.value)}
                      placeholder={f.placeholder}
                    />
                  )}
                </Field>
              ))}
            </div>
          )}
          <JsonEditor
            label="提交 Payload（高级编辑，可直接修改完整 JSON）"
            rows={formFields?.length ? 10 : 18}
            value={editing.text}
            onChange={(text) => {
              let nextObj = editing.payload;
              try { const p = JSON.parse(text); if (p && typeof p === 'object') nextObj = p; } catch { /* keep last valid for fields */ }
              setEditing({ ...editing, payload: nextObj, text });
            }}
          />
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title={`删除${spec.labelZh}`}
          expected={spec.title(deleting)}
          busy={saving}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
          description={<>即将删除 <strong>{spec.title(deleting)}</strong>（{shortId(spec.idOf(deleting), 32)}）。此操作不可撤销。</>}
        />
      )}
    </div>
  );
}

export function MiniStatus({ value }: { value: unknown }) {
  return <StatusBadge value={value} />;
}

export function TimeCell({ value }: { value: unknown }) {
  return <span className="small muted">{formatTime(value)}</span>;
}

export function PathValue({ obj, path }: { obj: Row; path: string }) {
  const v = getPath(obj, path);
  return <span className="small">{v === undefined || v === null ? '-' : String(v)}</span>;
}

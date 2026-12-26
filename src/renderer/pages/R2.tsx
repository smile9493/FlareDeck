import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row, S3Object } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, formatBytes, formatTime, invoke, shortId } from '../utils';
import { Icon } from '../components/Icon';
import { ResourceTable } from '../components/ResourceTable';
import { CopyButton, Field, Modal, StateBox, useToast } from '../components/ui';
import { ConfirmDialog } from '../components/ui';

export function R2Page({ workspace }: AppPageProps) {
  const { toast } = useToast();
  const accountId = currentAccount(workspace)?.accountID ?? '';
  const [buckets, setBuckets] = useState<Row[]>([]);
  const cursorsRef = useRef<Record<number, string | undefined>>({ 1: undefined });
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeBucket, setActiveBucket] = useState<string | null>(null);
  const [domainBucket, setDomainBucket] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [bucketName, setBucketName] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('resource:list', { kind: 'buckets', page, cursor: cursorsRef.current[page] });
      if (id !== seq.current) return;
      setBuckets(res.rows ?? []); setMore(Boolean(res.more));
      if (res.cursor) cursorsRef.current[page + 1] = res.cursor;
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) setLoading(false); }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  const createBucket = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await invoke('resource:save', { kind: 'buckets', payload: { name: bucketName.trim(), ...(location ? { location } : {}) } });
      toast(`存储桶 ${bucketName} 已创建`);
      setCreateOpen(false); setBucketName(''); setLocation(''); void load();
    } catch (err) { toast(errText(err), 'error'); }
    finally { setBusy(false); }
  };

  const filtered = buckets.filter((b) => JSON.stringify(b).toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>R2 对象存储</h2><p className="muted">管理 R2 存储桶、自定义域名，并通过 S3 接口浏览和传输对象。</p></div>
        {!activeBucket && <div className="btn-group"><button className="btn" onClick={() => void load()}><Icon name="refresh" size={15} /> 刷新</button><button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" size={15} /> 新建存储桶</button></div>}
      </div>

      {activeBucket ? (
        <BucketBrowser bucket={activeBucket} onBack={() => setActiveBucket(null)} onDomains={() => setDomainBucket(activeBucket)} />
      ) : (
        <div className="card">
          <div className="toolbar">
            <div className="search-input"><Icon name="search" size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="筛选存储桶…" /></div>
            <span className="muted small">S3 对象浏览需要已配置 R2 Access Key 连接</span>
          </div>
          <StateBox loading={loading} error={error} onRetry={() => void load()} empty={filtered.length === 0} emptyText="暂无 R2 存储桶">
            <div className="table-wrap">
              <table>
                <thead><tr><th>存储桶名称</th><th>位置</th><th>存储类别</th><th>创建时间</th><th>操作</th></tr></thead>
                <tbody>
                  {filtered.map((b) => {
                    const name = String(b.name ?? '');
                    return (
                      <tr key={name}>
                        <td><button className="link-btn strong mono" onClick={() => setActiveBucket(name)}>{name}</button></td>
                        <td className="small">{String(b.location ?? '-')}</td>
                        <td className="small muted">{String(b.storage_class ?? 'Standard')}</td>
                        <td className="small muted">{formatTime(b.creation_date || b.created_on)}</td>
                        <td>
                          <div className="btn-group">
                            <button className="btn btn-sm btn-primary-soft" onClick={() => setActiveBucket(name)}>浏览对象</button>
                            <button className="btn btn-sm" onClick={() => setDomainBucket(name)}>自定义域</button>
                          </div>
                        </td>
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
      )}

      {createOpen && (
        <Modal title="新建 R2 存储桶" onClose={() => setCreateOpen(false)} footer={<><button className="btn" onClick={() => setCreateOpen(false)}>取消</button><button type="submit" form="bucket-create" className="btn btn-primary" disabled={busy}>{busy ? '创建中…' : '创建'}</button></>}>
          <form id="bucket-create" onSubmit={(e) => void createBucket(e)}>
            <div className="form-grid">
              <Field label="存储桶名称"><input className="mono" value={bucketName} onChange={(e) => setBucketName(e.target.value)} required placeholder="my-bucket" /></Field>
              <Field label="位置提示（可选）"><input className="mono" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="APAC / WNAM / ENAM" /></Field>
            </div>
          </form>
        </Modal>
      )}

      {domainBucket && (
        <Modal title={`自定义域名 · ${domainBucket}`} xwide onClose={() => setDomainBucket(null)}>
          <ResourceTable kind="bucketDomains" parent={`/accounts/${accountId}/r2/buckets/${domainBucket}`} />
        </Modal>
      )}
    </div>
  );
}

function BucketBrowser({ bucket, onBack, onDomains }: { bucket: string; onBack: () => void; onDomains: () => void }) {
  const { toast } = useToast();
  const [prefix, setPrefix] = useState('');
  const [objects, setObjects] = useState<S3Object[]>([]);
  const [prefixes, setPrefixes] = useState<string[]>([]);
  const [nextToken, setNextToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadItem, setUploadItem] = useState<{ filePath: string; key: string } | null>(null);
  const [deleteItem, setDeleteItem] = useState<S3Object | null>(null);
  const [presignItem, setPresignItem] = useState<{ key: string; expires: number; method: 'GET' | 'PUT'; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const loadList = useCallback(async (targetPrefix: string, append = false, continuation?: string) => {
    const id = ++seq.current;
    if (append) setLoadingMore(true); else setLoading(true);
    setError(null);
    try {
      const res = await invoke('s3:list', { bucket, prefix: targetPrefix || undefined, continuation });
      if (id !== seq.current) return;
      setObjects((prev) => append ? [...prev, ...res.objects] : res.objects);
      setPrefixes(res.prefixes ?? []);
      setNextToken(res.nextContinuation);
    } catch (e) { if (id === seq.current) setError(errText(e)); }
    finally { if (id === seq.current) { setLoading(false); setLoadingMore(false); } }
  }, [bucket]);

  useEffect(() => { void loadList(prefix); }, [prefix, loadList]);

  const segments = prefix.split('/').filter(Boolean);

  const pickUpload = async () => {
    try {
      const res = await invoke('dialog:pickFile', { title: '选择要上传的文件' });
      if (!res.filePath) return;
      const base = res.filePath.split(/[\\/]/).pop() || 'file';
      setUploadItem({ filePath: res.filePath, key: `${prefix}${base}` });
    } catch (e) { toast(errText(e), 'error'); }
  };

  const doUpload = async () => {
    if (!uploadItem) return;
    setBusy(true);
    try {
      await invoke('s3:upload', { bucket, key: uploadItem.key.trim(), filePath: uploadItem.filePath });
      toast('文件上传完成');
      setUploadItem(null); void loadList(prefix);
    } catch (e) { toast(errText(e), 'error'); }
    finally { setBusy(false); }
  };

  const download = async (o: S3Object) => {
    try {
      const res = await invoke('s3:download', { bucket, key: o.key });
      if (res.saved) toast(`已下载保存至：${res.filePath || '本地目录'}`, 'info');
      else toast('已取消保存');
    } catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <div className="card">
      <div className="toolbar wrap-gap">
        <div className="btn-group wrap-gap">
          <button className="btn btn-sm" onClick={onBack}><Icon name="chevronLeft" size={14} /> 存储桶</button>
          <h4 className="mb-0 mono">{bucket}</h4>
        </div>
        <div className="btn-group wrap-gap">
          <button className="btn btn-sm" onClick={onDomains}>自定义域名</button>
          <button className="btn btn-sm" onClick={() => void loadList(prefix)}><Icon name="refresh" size={14} /> 刷新</button>
          <button className="btn btn-sm btn-primary" onClick={() => void pickUpload()}><Icon name="upload" size={14} /> 上传文件</button>
        </div>
      </div>

      <div className="breadcrumb mono">
        <button className="link-btn" onClick={() => setPrefix('')}>{bucket}</button>
        {segments.map((seg, i) => (
          <span key={i}> / <button className="link-btn" onClick={() => setPrefix(segments.slice(0, i + 1).join('/') + '/')}>{seg}</button></span>
        ))}
      </div>

      <StateBox loading={loading} error={error} onRetry={() => void loadList(prefix)} empty={!objects.length && !prefixes.length} emptyText="此目录为空">
        <div className="table-wrap">
          <table>
            <thead><tr><th>名称 / Key</th><th>大小</th><th>最后修改时间</th><th>操作</th></tr></thead>
            <tbody>
              {prefix && (
                <tr className="clickable-row" onClick={() => setPrefix(segments.slice(0, -1).join('/') + (segments.length > 1 ? '/' : ''))}>
                  <td colSpan={4} className="mono text-accent">.. （返回上级目录）</td>
                </tr>
              )}
              {prefixes.map((p) => {
                const label = p.startsWith(prefix) ? p.slice(prefix.length) : p;
                return (
                  <tr key={p} className="clickable-row" onClick={() => setPrefix(p.endsWith('/') ? p : p + '/')}>
                    <td className="mono text-accent"><Icon name="folder" size={15} /> {label || p}</td>
                    <td className="muted small">目录</td><td></td><td></td>
                  </tr>
                );
              })}
              {objects.map((o) => (
                <tr key={o.key}>
                  <td className="mono small"><Icon name="file" size={14} /> {o.key.slice(prefix.length) || o.key}</td>
                  <td className="small">{formatBytes(o.size)}</td>
                  <td className="small muted">{formatTime(o.lastModified)}</td>
                  <td>
                    <div className="btn-group">
                      <button className="btn btn-sm" onClick={() => void download(o)} title="下载"><Icon name="download" size={14} /></button>
                      <button className="btn btn-sm" onClick={() => setPresignItem({ key: o.key, expires: 3600, method: 'GET' })}>生成直链</button>
                      <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleteItem(o)}><Icon name="trash" size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StateBox>
      {nextToken && (
        <div className="pagination">
          <button className="btn btn-sm" disabled={loadingMore} onClick={() => void loadList(prefix, true, nextToken)}>{loadingMore ? '加载中…' : '加载更多'}</button>
        </div>
      )}

      {uploadItem && (
        <Modal title="上传对象到 R2" onClose={() => setUploadItem(null)} footer={<><button className="btn" onClick={() => setUploadItem(null)}>取消</button><button className="btn btn-primary" disabled={busy || !uploadItem.key.trim()} onClick={() => void doUpload()}>{busy ? '上传中…' : '开始上传'}</button></>}>
          <p className="muted small mono">本地文件：{uploadItem.filePath}</p>
          <Field label="对象 Key（含目录前缀）"><input className="mono" value={uploadItem.key} onChange={(e) => setUploadItem({ ...uploadItem, key: e.target.value })} /></Field>
        </Modal>
      )}

      {deleteItem && (
        <ConfirmDialog title="删除 R2 对象" expected={deleteItem.key} busy={busy} description={<>确认从 <strong>{bucket}</strong> 删除对象 <code>{deleteItem.key}</code>？</>} onCancel={() => setDeleteItem(null)} onConfirm={() => {
          setBusy(true);
          invoke('s3:delete', { bucket, key: deleteItem.key, etag: deleteItem.etag })
            .then(() => { toast('对象已删除'); setDeleteItem(null); void loadList(prefix); })
            .catch((e) => toast(errText(e), 'error')).finally(() => setBusy(false));
        }} />
      )}

      {presignItem && (
        <Modal title="生成预签名直链" wide onClose={() => setPresignItem(null)} footer={!presignItem.url ? <><button className="btn" onClick={() => setPresignItem(null)}>取消</button><button className="btn btn-primary" disabled={busy} onClick={() => {
          setBusy(true);
          invoke('s3:presign', { bucket, key: presignItem.key, method: presignItem.method, expires: presignItem.expires })
            .then((r) => setPresignItem({ ...presignItem, url: r.url }))
            .catch((e) => toast(errText(e), 'error')).finally(() => setBusy(false));
        }}>生成链接</button></> : <button className="btn btn-primary" onClick={() => setPresignItem(null)}>完成</button>}>
          {presignItem.url ? (
            <div>
              <p className="muted small">链接有效期 {presignItem.expires} 秒，请直接复制使用：</p>
              <div className="secret-box mono"><span>{presignItem.url}</span><CopyButton text={presignItem.url} /></div>
            </div>
          ) : (
            <div className="form-grid">
              <Field label="对象"><span className="mono small">{shortId(presignItem.key, 60)}</span></Field>
              <Field label="HTTP 方法"><select value={presignItem.method} onChange={(e) => setPresignItem({ ...presignItem, method: e.target.value as 'GET' | 'PUT' })}><option value="GET">GET (下载)</option><option value="PUT">PUT (上传)</option></select></Field>
              <Field label="有效期"><select value={presignItem.expires} onChange={(e) => setPresignItem({ ...presignItem, expires: Number(e.target.value) })}><option value={300}>5 分钟</option><option value={900}>15 分钟</option><option value={3600}>1 小时</option><option value={86400}>24 小时</option></select></Field>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import type { DNSRecord, Zone } from '../../shared/types';
import { errText, invoke } from '../utils';
import { Icon } from './Icon';
import { Modal, StateBox } from './ui';

export function SearchModal({ onClose, onJump }: {
  onClose: () => void; onJump: (zone: Zone, record: DNSRecord) => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<{ zone: Zone; record: DNSRecord }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const seq = useRef(0);

  const run = async () => {
    const q = query.trim();
    if (!q) return;
    const id = ++seq.current;
    setLoading(true); setError(null); setSearched(true);
    try {
      const res = await invoke('dns:search', { query: q });
      if (id !== seq.current) return;
      setRows(res);
    } catch (e) {
      if (id === seq.current) setError(errText(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  };

  useEffect(() => {
    const fn = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [onClose]);

  return (
    <Modal title="跨站点 DNS 搜索" subtitle="搜索名称、内容或记录类型，点击结果直接跳转到对应站点" onClose={onClose} wide>
      <form className="input-with-btn mb-16" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input autoFocus className="mono" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入域名、IP 或记录名，例如 app.example.com" />
        <button type="submit" className="btn btn-primary" disabled={loading}>搜索</button>
      </form>
      {!searched ? (
        <div className="state-box muted">支持按域名、主机记录或解析内容检索全部站点。</div>
      ) : (
        <StateBox loading={loading} error={error} onRetry={() => void run()} empty={rows.length === 0} emptyText="未找到匹配的 DNS 记录">
          <div className="search-results">
            {rows.map(({ zone, record }) => (
              <button key={`${zone.id}-${record.id}`} className="search-result-item" onClick={() => { onJump(zone, record); onClose(); }}>
                <span className="badge badge-blue">{record.type}</span>
                <div className="grow">
                  <div className="strong-text mono">{record.name}</div>
                  <div className="muted small mono ellipsis">{record.content || (record.data ? JSON.stringify(record.data) : '-')}</div>
                </div>
                <div className="muted small">{zone.name} →</div>
              </button>
            ))}
          </div>
        </StateBox>
      )}
    </Modal>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OverviewData } from '../../shared/types';
import type { AppPageProps } from '../types';
import { errText, formatBytes, formatNum, formatTime, invoke, statusTone } from '../utils';
import { Icon } from '../components/Icon';
import { Badge, StateBox, StatusBadge } from '../components/ui';

export function OverviewPage({ workspace, navigate }: AppPageProps) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoneIdx, setZoneIdx] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setError(null);
    try {
      const res = await invoke('overview:get', { accountId: workspace.selected || undefined });
      if (id !== seq.current) return;
      setData(res);
      setZoneIdx(0);
    } catch (e) {
      if (id === seq.current) setError(errText(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [workspace.selected]);

  useEffect(() => { void load(); }, [load]);

  const badTunnels = data?.tunnels.filter((t) => !['healthy', 'active', 'ok'].includes(t.status.toLowerCase())).length ?? 0;
  const expiring = data?.expiringDomains ?? [];
  const expSoon = expiring.filter((d) => d.daysLeft <= 30).length;
  const totalReq = data?.zones.reduce((sum, z) => sum + z.series.reduce((a, p) => a + p.requests, 0), 0) ?? 0;
  const activeSeries = data?.zones[zoneIdx]?.series ?? [];
  const maxReq = Math.max(1, ...activeSeries.map((p) => p.requests));

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h2>概览 Overview</h2>
          <p className="muted">账户全局运行状态、流量趋势、隧道与域名健康摘要。</p>
        </div>
        <button className="btn" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={15} /> 刷新概览</button>
      </div>
      <StateBox loading={loading && !data} error={error} onRetry={() => void load()}>
        {data && (
          <>
            {data.warnings.length > 0 && (
              <div className="banner-warn">
                <Icon name="alert" size={17} />
                <div><strong>注意提醒 ({data.warnings.length})</strong><ul className="mb-0 mt-4">{data.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
              </div>
            )}
            <div className="kpi-grid">
              <div className="card kpi-card">
                <span className="muted small">站点数 Sites</span>
                <div className="kpi-value">{data.zones.length}</div>
                <button className="link-btn small" onClick={() => navigate('zones')}>管理站点与 DNS →</button>
              </div>
              <div className="card kpi-card">
                <span className="muted small">总请求量 Requests</span>
                <div className="kpi-value">{formatNum(totalReq)}</div>
                <span className="muted small">所选统计窗口累计</span>
              </div>
              <div className="card kpi-card">
                <span className="muted small">异常隧道数 Unhealthy Tunnels</span>
                <div className={`kpi-value ${badTunnels ? 'text-danger' : ''}`}>{badTunnels}</div>
                <span className="muted small">共 {data.tunnels.length} 条隧道</span>
              </div>
              <div className="card kpi-card">
                <span className="muted small">即将到期域名 Expiring Domains</span>
                <div className={`kpi-value ${expSoon ? 'text-warn' : ''}`}>{expSoon || expiring.length}</div>
                <span className="muted small">30 天内到期 / 监控列表</span>
              </div>
            </div>

            <div className="card">
              <div className="toolbar">
                <div className="btn-group">
                  <h4 className="mb-0">站点流量趋势</h4>
                  {data.zones.length > 1 && (
                    <select value={zoneIdx} onChange={(e) => setZoneIdx(Number(e.target.value))}>
                      {data.zones.map((z, i) => <option key={z.zone.id} value={i}>{z.zone.name}</option>)}
                    </select>
                  )}
                </div>
                <div className="muted small">
                  {data.zones[zoneIdx] && `带宽累计 ${formatBytes(data.zones[zoneIdx].series.reduce((a, p) => a + p.bytes, 0))}`}
                </div>
              </div>
              {activeSeries.length === 0 ? <div className="state-box muted">暂无流量时序数据</div> : (
                <div className="chart-wrap">
                  <svg viewBox={`0 0 ${Math.max(600, activeSeries.length * 14)} 210`} className="bar-chart" role="img" aria-label="请求量柱状图">
                    {[0, 0.5, 1].map((ratio) => {
                      const y = 175 - ratio * 145;
                      return <g key={ratio}><line x1="40" x2={Math.max(600, activeSeries.length * 14) - 10} y1={y} y2={y} className="chart-grid" /><text x="4" y={y + 4} className="chart-label">{formatNum(maxReq * ratio)}</text></g>;
                    })}
                    {activeSeries.map((p, i) => {
                      const h = Math.max(2, (p.requests / maxReq) * 145);
                      const x = 48 + i * (activeSeries.length > 40 ? 12 : 16);
                      const w = activeSeries.length > 40 ? 7 : 10;
                      return (
                        <g key={p.date + i}>
                          <rect x={x} y={175 - h} width={w} height={h} rx="2" className="chart-bar"><title>{`${p.date}: ${p.requests} 请求`}</title></rect>
                        </g>
                      );
                    })}
                  </svg>
                  <div className="row-between muted small">
                    <span>{activeSeries[0]?.date.slice(0, 16).replace('T', ' ')}</span>
                    <span>{activeSeries[activeSeries.length - 1]?.date.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="grid-2">
              <div className="card">
                <div className="card-title-row"><h4>Tunnel 状态</h4><button className="link-btn small" onClick={() => navigate('tunnel')}>全部 →</button></div>
                {data.tunnels.length === 0 ? <p className="muted small">暂无隧道</p> : (
                  <div className="table-wrap">
                    <table><thead><tr><th>名称</th><th>状态</th><th>连接数</th></tr></thead>
                      <tbody>{data.tunnels.map((t) => <tr key={t.id}><td className="strong-text">{t.name}</td><td><Badge tone={statusTone(t.status)}>{t.status}</Badge></td><td className="mono">{t.connections}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="card">
                <div className="card-title-row"><h4>域名到期提醒</h4><span className="muted small">{expiring.length} 条记录</span></div>
                {expiring.length === 0 ? <p className="muted small">暂无到期提醒</p> : (
                  <div className="table-wrap">
                    <table><thead><tr><th>域名</th><th>到期时间</th><th>剩余</th></tr></thead>
                      <tbody>{expiring.map((d) => <tr key={d.name}><td className="mono">{d.name}</td><td className="small">{formatTime(d.expiresAt).slice(0, 10)}</td><td><Badge tone={d.daysLeft <= 30 ? 'amber' : 'muted'}>{d.daysLeft} 天</Badge></td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-title-row"><h4>最近 Pages 部署</h4><button className="link-btn small" onClick={() => navigate('pages')}>Pages 项目 →</button></div>
              {data.pagesDeployments.length === 0 ? <p className="muted small">暂无部署记录</p> : (
                <div className="table-wrap">
                  <table><thead><tr><th>项目</th><th>预览 URL</th><th>环境</th><th>状态</th><th>时间</th></tr></thead>
                    <tbody>{data.pagesDeployments.map((d, i) => (
                      <tr key={d.url + i}>
                        <td className="strong-text">{d.project}</td>
                        <td className="mono small"><a href={d.url} target="_blank" rel="noreferrer">{d.url}</a></td>
                        <td><Badge>{d.environment}</Badge></td>
                        <td><StatusBadge value={d.status} /></td>
                        <td className="small muted">{formatTime(d.createdOn)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </StateBox>
    </div>
  );
}

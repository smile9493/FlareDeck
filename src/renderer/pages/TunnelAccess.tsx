import { useState } from 'react';
import type { ResourceKind, Row } from '../../shared/types';
import type { AppPageProps } from '../types';
import { errText, invoke, shortId } from '../utils';
import { ResourceTable } from '../components/ResourceTable';
import { CopyButton, JsonEditor, Modal, useToast } from '../components/ui';

type TTab = 'tunnels' | 'tunnelRoutes' | 'virtualNetworks' | 'privateHostnames' | 'accessApps' | 'accessPolicies' | 'serviceTokens';

const TABS: [TTab, string][] = [
  ['tunnels', 'Tunnels 隧道'], ['tunnelRoutes', '私网路由'], ['virtualNetworks', '虚拟网络'], ['privateHostnames', '私有主机名'],
  ['accessApps', 'Access 应用'], ['accessPolicies', 'Access 策略'], ['serviceTokens', '服务令牌'],
];

export function TunnelAccessPage(_props: AppPageProps) {
  const [tab, setTab] = useState<TTab>('tunnels');
  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>Tunnel 与 Access</h2><p className="muted">管理 Cloudflare Tunnel 连接器、内网路由与 Zero Trust Access 访问控制。</p></div>
      </div>
      <div className="tabs wrap-tabs">
        {TABS.map(([id, label]) => <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab !== 'tunnels'
        ? <ResourceTable key={tab} kind={tab} />
        : <TunnelsPanel />}
    </div>
  );
}

function TunnelsPanel() {
  const { toast } = useToast();
  const [tokenModal, setTokenModal] = useState<{ name: string; token: string } | null>(null);
  const [connModal, setConnModal] = useState<{ title: string; text: string } | null>(null);
  const [cfgModal, setCfgModal] = useState<{ id: string; name: string; text: string; original: Row } | null>(null);
  const [busy, setBusy] = useState(false);

  const showToken = async (r: Row) => {
    try {
      const res = await invoke('tunnel:token', { id: String(r.id) });
      setTokenModal({ name: String(r.name ?? r.id), token: res.token });
    } catch (e) { toast(errText(e), 'error'); }
  };

  const showConfig = async (r: Row) => {
    try {
      const cfg = await invoke('tunnel:config', { id: String(r.id) });
      const conf = cfg.config && typeof cfg.config === 'object' ? cfg.config : cfg;
      setCfgModal({ id: String(r.id), name: String(r.name ?? r.id), text: JSON.stringify(conf, null, 2), original: conf as Row });
    } catch (e) { toast(errText(e), 'error'); }
  };

  const showConnections = async (r: Row) => {
    try {
      const res = await invoke('tunnel:connections', { id: String(r.id) });
      setConnModal({ title: `连接器状态 · ${String(r.name ?? '')}`, text: JSON.stringify(res, null, 2) });
    } catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <>
      <ResourceTable
        kind="tunnels"
        columns={[
          { label: '隧道名称', render: (r) => <span className="strong-text">{String(r.name ?? '')}</span> },
          { label: 'ID', render: (r) => <span className="mono small">{shortId(r.id, 16)}</span> },
          { label: '状态', render: (r) => <span className={`badge badge-${r.status === 'healthy' ? 'green' : r.status === 'down' ? 'red' : 'amber'}`}>{String(r.status ?? 'unknown')}</span> },
          { label: '连接来源', render: (r) => <span className="muted small">{String(r.config_src ?? '-')}</span> },
        ]}
        extraActions={(r) => (
          <>
            <button className="btn btn-sm" onClick={() => void showToken(r)}>Token</button>
            <button className="btn btn-sm" onClick={() => void showConfig(r)}>隧道配置</button>
            <button className="btn btn-sm" onClick={() => void showConnections(r)}>连接器</button>
          </>
        )}
      />

      {tokenModal && (
        <Modal title={`隧道 Token · ${tokenModal.name}`} onClose={() => setTokenModal(null)} footer={<button className="btn btn-primary" onClick={() => setTokenModal(null)}>关闭</button>}>
          <p className="muted small">可用于运行 cloudflared 连接器，请妥善保管。</p>
          <div className="secret-box mono"><span>{tokenModal.token}</span><CopyButton text={tokenModal.token} /></div>
        </Modal>
      )}

      {connModal && (
        <Modal title={connModal.title} wide onClose={() => setConnModal(null)}><pre className="json-view tall">{connModal.text}</pre></Modal>
      )}

      {cfgModal && (
        <Modal title={`隧道配置 · ${cfgModal.name}`} wide onClose={() => setCfgModal(null)} footer={<><button className="btn" onClick={() => setCfgModal(null)}>取消</button><button className="btn btn-primary" disabled={busy} onClick={() => {
          setBusy(true);
          try {
            const config = JSON.parse(cfgModal.text);
            invoke('tunnel:saveConfig', { id: cfgModal.id, config, expected: cfgModal.original })
              .then(() => { toast('隧道配置已保存'); setCfgModal(null); })
              .catch((e) => toast(errText(e), 'error'))
              .finally(() => setBusy(false));
          } catch (e) { toast('JSON 无效：' + errText(e), 'error'); setBusy(false); }
        }}>保存配置</button></>}>
          <JsonEditor value={cfgModal.text} onChange={(text) => setCfgModal({ ...cfgModal, text })} rows={18} label="ingress 与配置 JSON" />
        </Modal>
      )}
    </>
  );
}

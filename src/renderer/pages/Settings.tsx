import { useState } from 'react';
import type { AccountView, Language, ThemeMode } from '../../shared/types';
import type { AppPageProps } from '../types';
import { currentAccount, errText, invoke } from '../utils';
import { Icon } from '../components/Icon';
import { AccountForm } from '../components/AccountForm';
import { Badge, ConfirmDialog, Field, Modal, useToast } from '../components/ui';
import { applyMotionPref, motionEnabled } from '../motion';

export function SettingsPage({ workspace, onWorkspace, navigate, openAddAccount }: AppPageProps) {
  const { toast } = useToast();
  const [editing, setEditing] = useState<AccountView | null>(null);
  const [deleting, setDeleting] = useState<AccountView | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [appProxy, setAppProxy] = useState(workspace.settings.appProxy ?? '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [animOn, setAnimOn] = useState(motionEnabled());
  const selected = currentAccount(workspace);

  const updateSetting = async (patch: Partial<{ language: Language; theme: ThemeMode; appProxy: string; showApiTokens: boolean }>) => {
    setSavingSettings(true);
    try {
      const ws = await invoke('app:settings', patch);
      onWorkspace(ws);
      toast('设置已保存');
    } catch (e) { toast(errText(e), 'error'); }
    finally { setSavingSettings(false); }
  };

  const switchAccount = async (id: string) => {
    try { onWorkspace(await invoke('account:select', { id })); toast('已切换当前账户'); }
    catch (e) { toast(errText(e), 'error'); }
  };

  const verify = async (a: AccountView) => {
    setVerifying(a.id);
    try {
      const res = await invoke('account:verify', { accountId: a.id });
      toast(`连接验证成功（${res.status || 'OK'}）`);
    } catch (e) { toast('验证失败：' + errText(e), 'error'); }
    finally { setVerifying(null); }
  };

  const toggleDemo = async (enabled: boolean) => {
    try {
      onWorkspace(await invoke('app:demo', { enabled }));
      toast(enabled ? '已进入演示模式' : '已退出演示模式');
    } catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <div className="page-stack">
      <div className="page-head">
        <div><h2>账户与设置</h2><p className="muted">管理已保存的 Cloudflare 账户、Token 权限与应用程序偏好。</p></div>
        <button className="btn btn-primary" onClick={openAddAccount}><Icon name="plus" size={15} /> 添加 Cloudflare 账户</button>
      </div>

      <div className="card">
        <div className="card-title-row"><h4>已保存的账户 ({workspace.accounts.length})</h4><span className="muted small">当前选中：{selected?.label || '-'}</span></div>
        {workspace.accounts.length === 0 ? <p className="muted small">尚未添加账户。你可以添加真实账户，或开启下方的演示模式体验完整界面。</p> : (
          <div className="account-grid">
            {workspace.accounts.map((a) => {
              const def = a.tokens.find((t) => t.isDefault) ?? a.tokens[0];
              const active = a.id === workspace.selected;
              return (
                <div key={a.id} className={`account-card ${active ? 'active' : ''}`}>
                  <div className="row-between">
                    <strong className="lg-text">{a.label}</strong>
                    <div className="btn-group">{active && <Badge tone="green">当前</Badge>}<Badge tone={def?.writes ? 'orange' : 'blue'}>{def?.writes ? '可写' : '只读'}</Badge></div>
                  </div>
                  <div className="mono small muted mt-8">Account ID: {a.accountID}</div>
                  <div className="muted small mt-4">令牌数：{a.tokens.length} · R2 连接：{a.connections.r2?.accessKey ? '已配置' : '未配置'}</div>
                  {a.proxy && <div className="muted tiny mono mt-4">代理：{a.proxy}</div>}
                  <div className="btn-group mt-12 wrap-gap">
                    {!active && <button className="btn btn-sm btn-primary-soft" onClick={() => void switchAccount(a.id)}>切换</button>}
                    <button className="btn btn-sm" onClick={() => setEditing(a)}>编辑</button>
                    <button className="btn btn-sm" disabled={verifying === a.id} onClick={() => void verify(a)}>{verifying === a.id ? '验证中…' : '验证连接'}</button>
                    <button className="btn btn-sm btn-ghost-danger" onClick={() => setDeleting(a)}><Icon name="trash" size={14} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <h4>应用偏好设置</h4>
          <div className="stack-12">
            <Field label="界面语言 (Language)">
              <select value={workspace.settings.language} onChange={(e) => void updateSetting({ language: e.target.value as Language })}>
                <option value="zh">简体中文</option><option value="en">English (主要界面双语)</option>
              </select>
            </Field>
            <Field label="主题外观 (Theme)">
              <select value={workspace.settings.theme} onChange={(e) => void updateSetting({ theme: e.target.value as ThemeMode })}>
                <option value="dark">深色 Dark</option><option value="light">浅色 Light</option>
              </select>
            </Field>
            <label className="row-between pointer py-4">
              <div><strong>界面动画 (Fluent Motion)</strong><p className="muted small mb-0">仅使用 83 / 167 / 250ms 过渡；关闭后立即到位</p></div>
              <input type="checkbox" checked={animOn} onChange={(e) => { setAnimOn(e.target.checked); applyMotionPref(e.target.checked); }} />
            </label>
            <Field label="全局网络代理 (appProxy)" hint="支持 http://主机:端口 或 socks5://主机:端口；留空直连">
              <div className="input-with-btn">
                <input className="mono" value={appProxy} onChange={(e) => setAppProxy(e.target.value)} placeholder="http://127.0.0.1:7890" />
                <button className="btn btn-sm" disabled={savingSettings} onClick={() => void updateSetting({ appProxy })}>保存代理</button>
              </div>
            </Field>
            <label className="row-between pointer py-8">
              <div><strong>在侧边栏显示 API 令牌入口</strong><p className="muted small mb-0">关闭后仍可从本页下方按钮访问。</p></div>
              <input type="checkbox" checked={workspace.settings.showApiTokens} onChange={(e) => void updateSetting({ showApiTokens: e.target.checked })} />
            </label>
            <div><button className="btn btn-sm" onClick={() => navigate('tokens')}>打开 API 令牌管理 →</button></div>
          </div>
        </div>

        <div className="card">
          <h4>演示模式与运行信息</h4>
          <p className="muted small">演示模式使用内置模拟 Cloudflare 工作区（包含示例站点、DNS、Workers、Pages、Tunnel 与 R2），不会向 Cloudflare 发起请求，适合零凭据体验。</p>
          <div className="row-between card-inset mb-16">
            <div><strong>演示模式 (Demo Workspace)</strong><p className="muted small mb-0">{workspace.demo ? '当前处于演示模式' : '当前使用本地配置账户'}</p></div>
            <button className={`btn ${workspace.demo ? 'btn-danger' : 'btn-primary'}`} onClick={() => void toggleDemo(!workspace.demo)}>{workspace.demo ? '退出演示' : '进入演示模式'}</button>
          </div>
          <div className="kv-list small">
            <div className="row-between"><span className="muted">客户端版本</span><span className="mono">v{window.flaredeck.version}</span></div>
            <div className="row-between"><span className="muted">运行平台</span><span className="mono">{window.flaredeck.platform}</span></div>
          </div>
        </div>
      </div>

      {editing && (
        <Modal title={`编辑账户 · ${editing.label}`} xwide onClose={() => setEditing(null)}>
          <AccountForm existing={editing} onSaved={(ws) => { onWorkspace(ws); setEditing(null); }} onCancel={() => setEditing(null)} embedded />
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog title="移除本地账户配置" expected={deleting.label} onCancel={() => setDeleting(null)} description={<>将从本机移除账户 <strong>{deleting.label}</strong> 及其保存的 Token（不会删除 Cloudflare 远端令牌）。</>} onConfirm={() => {
          invoke('account:delete', { id: deleting.id }).then((ws) => { onWorkspace(ws); toast('账户已移除'); setDeleting(null); }).catch((e) => toast(errText(e), 'error'));
        }} />
      )}
    </div>
  );
}

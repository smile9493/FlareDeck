import { useCallback, useEffect, useState } from 'react';
import type { WorkspaceView, Zone } from '../shared/types';
import type { DNSRecord } from '../shared/types';
import type { NavTarget, PageId } from './types';
import { currentAccount, errText, invoke } from './utils';
import { Icon, type IconName } from './components/Icon';
import { Modal, ToastProvider, useToast } from './components/ui';
import { AccountForm } from './components/AccountForm';
import { SearchModal } from './components/SearchModal';
import { OverviewPage } from './pages/Overview';
import { ZonesPage } from './pages/ZonesDns';
import { WorkersPage } from './pages/Workers';
import { PagesPage } from './pages/Pages';
import { TunnelAccessPage } from './pages/TunnelAccess';
import { R2Page } from './pages/R2';
import { EmailPage } from './pages/Email';
import { AiPage } from './pages/Ai';
import { TokensPage } from './pages/Tokens';
import { SettingsPage } from './pages/Settings';

interface NavItem { id: PageId; icon: IconName; zh: string; en: string }
const NAV_SECTIONS: { titleZh: string; titleEn: string; items: NavItem[] }[] = [
  { titleZh: '工作台', titleEn: 'WORKSPACE', items: [{ id: 'overview', icon: 'overview', zh: '概览 Overview', en: 'Overview' }] },
  {
    titleZh: '网络与边缘', titleEn: 'NETWORK',
    items: [
      { id: 'zones', icon: 'globe', zh: '站点与 DNS', en: 'Sites & DNS' },
      { id: 'tunnel', icon: 'tunnel', zh: 'Tunnel 与 Access', en: 'Tunnel & Access' },
      { id: 'email', icon: 'mail', zh: 'Email Routing', en: 'Email Routing' },
    ],
  },
  {
    titleZh: '计算与存储', titleEn: 'COMPUTE & STORAGE',
    items: [
      { id: 'workers', icon: 'workers', zh: 'Workers', en: 'Workers' },
      { id: 'pages', icon: 'pages', zh: 'Pages', en: 'Pages' },
      { id: 'r2', icon: 'r2', zh: 'R2 对象存储', en: 'R2 Storage' },
    ],
  },
  { titleZh: '人工智能', titleEn: 'AI', items: [{ id: 'ai', icon: 'ai', zh: 'AI Gateway / AI', en: 'AI Gateway & AI' }] },
  {
    titleZh: '安全与管理', titleEn: 'ADMINISTRATION',
    items: [
      { id: 'tokens', icon: 'key', zh: 'API 令牌', en: 'API Tokens' },
      { id: 'settings', icon: 'settings', zh: '账户与设置', en: 'Accounts & Settings' },
    ],
  },
];

function Shell() {
  const { toast } = useToast();
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [page, setPage] = useState<PageId>('overview');
  const [navTarget, setNavTarget] = useState<NavTarget | undefined>(undefined);
  const [viewNonce, setViewNonce] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [demoBannerHidden, setDemoBannerHidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const boot = useCallback(async () => {
    setBootLoading(true); setBootError(null);
    try { setWorkspace(await invoke('app:state')); }
    catch (e) { setBootError(errText(e)); }
    finally { setBootLoading(false); }
  }, []);
  useEffect(() => { void boot(); }, [boot]);

  useEffect(() => {
    if (workspace?.settings.theme) document.documentElement.dataset.theme = workspace.settings.theme;
  }, [workspace?.settings.theme]);

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen((v) => !v); }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, []);

  const navigate = useCallback((next: PageId, target?: NavTarget) => {
    setPage(next);
    setNavTarget(target);
    setViewNonce((n) => n + 1);
    setSidebarOpen(false);
    if (target?.openAddAccount) setAddOpen(true);
  }, []);

  const onWorkspace = useCallback((ws: WorkspaceView) => setWorkspace(ws), []);
  const openAddAccount = useCallback(() => setAddOpen(true), []);

  if (bootLoading) return <div className="full-center"><div className="spinner" /><span>正在连接 FlareDeck 核心…</span></div>;
  if (bootError || !workspace) {
    return <div className="full-center"><div className="card narrow-card"><h3>启动失败</h3><p className="muted">{bootError || '无法加载工作区'}</p><button className="btn btn-primary" onClick={() => void boot()}>重试</button></div></div>;
  }

  const lang = workspace.settings.language;
  const account = currentAccount(workspace);
  const defToken = account?.tokens.find((t) => t.isDefault) ?? account?.tokens[0];

  const startDemo = async () => {
    try {
      setWorkspace(await invoke('app:demo', { enabled: true }));
      setPage('overview');
      toast('已进入演示模式，欢迎体验 FlareDeck');
    } catch (e) { toast(errText(e), 'error'); }
  };

  const toggleTheme = async () => {
    const theme = workspace.settings.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { setWorkspace(await invoke('app:settings', { theme })); }
    catch (e) { toast(errText(e), 'error'); }
  };

  if (workspace.accounts.length === 0 && !workspace.demo) {
    return (
      <div className="welcome-screen">
        <div className="welcome-top">
          <div className="brand-lockup"><div className="brand-mark">F</div><div><strong>FlareDeck</strong><span className="muted small">Cloudflare Desktop Console</span></div></div>
          <div className="btn-group"><button className="icon-btn" onClick={() => void toggleTheme()}><Icon name={workspace.settings.theme === 'dark' ? 'sun' : 'moon'} /></button><span className="muted small mono">v{window.flaredeck.version}</span></div>
        </div>
        <div className="welcome-body">
          <div className="welcome-intro">
            <span className="badge badge-orange mb-12">跨平台 Cloudflare 客户端</span>
            <h1>连接你的 Cloudflare 账户，<br />从一块干净的面板开始。</h1>
            <p className="muted">管理 DNS、Workers、Pages、Tunnel、R2 与 AI Gateway。所有 API 请求均由本地主进程安全代理发出，密钥加密保存在本机。</p>
            <div className="demo-cta card">
              <h4>不想先配置凭据？</h4>
              <p className="muted small">演示模式内置完整的模拟工作区，零配置即可浏览所有功能模块。</p>
              <button className="btn btn-primary btn-lg w-full" onClick={() => void startDemo()}><Icon name="play" size={16} /> 先体验演示模式</button>
            </div>
          </div>
          <div className="card welcome-form-card">
            <h3 className="mb-4">添加 Cloudflare 账户</h3>
            <p className="muted small mb-16">准备一个 32 位 Account ID 与具备所需权限的 API Token。</p>
            <AccountForm embedded onSaved={(ws) => { setWorkspace(ws); toast('欢迎回来，账户已连接'); }} />
          </div>
        </div>
      </div>
    );
  }

  const activeItem = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.id === page);
  const title = activeItem ? (lang === 'en' ? activeItem.en : activeItem.zh) : 'FlareDeck';
  const pageProps = { workspace, onWorkspace, navigate, openAddAccount };
  const pageKey = `${page}-${viewNonce}-${workspace.selected ?? ''}`;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">F</div>
          <div className="grow"><strong>FlareDeck</strong><span className="muted tiny block">Cloudflare Console</span></div>
          <button className="icon-btn mobile-only" onClick={() => setSidebarOpen(false)}><Icon name="close" size={16} /></button>
        </div>
        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((sec) => {
            const items = sec.items.filter((it) => it.id !== 'tokens' || workspace.settings.showApiTokens);
            return (
              <div key={sec.titleZh} className="nav-section">
                <div className="nav-section-title">{lang === 'en' ? sec.titleEn : sec.titleZh}</div>
                {items.map((item) => (
                  <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}>
                    <Icon name={item.icon} size={17} /><span>{lang === 'en' ? item.en : item.zh}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="muted tiny">{account?.label || 'Demo Workspace'}</div>
          {defToken && <div className="row-between mt-4"><span className="tiny muted">当前令牌权限</span><span className={`badge badge-${defToken.writes ? 'orange' : 'blue'}`}>{defToken.writes ? '可写 Write' : '只读 Read'}</span></div>}
          <div className="muted tiny mt-8 mono">FlareDeck v{window.flaredeck.version}</div>
        </div>
      </aside>

      {sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} />}

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn mobile-only" onClick={() => setSidebarOpen(true)}><Icon name="overview" size={18} /></button>
            <h3 className="topbar-title">{title}</h3>
          </div>
          <div className="topbar-actions">
            {workspace.accounts.length > 0 && (
              <select className="account-select" value={account?.id ?? ''} onChange={(e) => {
                invoke('account:select', { id: e.target.value }).then(setWorkspace).catch((err) => toast(errText(err), 'error'));
              }} title="切换账户">
                {workspace.accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            )}
            {workspace.demo && <span className="badge badge-orange">演示模式</span>}
            <button className="search-trigger" onClick={() => setSearchOpen(true)}><Icon name="search" size={15} /><span>全局 DNS 搜索</span><kbd>{window.flaredeck.platform === 'darwin' ? '⌘K' : 'Ctrl K'}</kbd></button>
            <button className="icon-btn" title="刷新当前页面" onClick={() => setViewNonce((n) => n + 1)}><Icon name="refresh" /></button>
            <button className="icon-btn" title="切换深浅色主题" onClick={() => void toggleTheme()}><Icon name={workspace.settings.theme === 'dark' ? 'sun' : 'moon'} /></button>
          </div>
        </header>

        {workspace.demo && !demoBannerHidden && (
          <div className="demo-banner">
            <div className="demo-banner-left"><Icon name="alert" size={16} /><span>你正在浏览<strong>内置演示工作区</strong>，所有数据均为模拟样本，修改不会写入真实 Cloudflare 账户。</span></div>
            <div className="btn-group">
              <button className="btn btn-sm btn-primary" onClick={() => {
                invoke('app:demo', { enabled: false }).then((ws) => { setWorkspace(ws); setPage('settings'); setAddOpen(true); }).catch((e) => toast(errText(e), 'error'));
              }}>退出演示 / 连接真实账户</button>
              <button className="icon-btn ghost" onClick={() => setDemoBannerHidden(true)} aria-label="关闭提示"><Icon name="close" size={14} /></button>
            </div>
          </div>
        )}

        <main className="content">
          {page === 'overview' && <OverviewPage key={pageKey} {...pageProps} />}
          {page === 'zones' && <ZonesPage key={pageKey} {...pageProps} navTarget={navTarget} />}
          {page === 'workers' && <WorkersPage key={pageKey} {...pageProps} />}
          {page === 'pages' && <PagesPage key={pageKey} {...pageProps} />}
          {page === 'tunnel' && <TunnelAccessPage key={pageKey} {...pageProps} />}
          {page === 'r2' && <R2Page key={pageKey} {...pageProps} />}
          {page === 'email' && <EmailPage key={pageKey} {...pageProps} navTarget={navTarget} />}
          {page === 'ai' && <AiPage key={pageKey} {...pageProps} />}
          {page === 'tokens' && <TokensPage key={pageKey} {...pageProps} />}
          {page === 'settings' && <SettingsPage key={pageKey} {...pageProps} />}
        </main>

        <footer className="statusbar">
          <div className="statusbar-left">
            <span className="status-dot" aria-hidden="true" />
            <span>{account?.label || '本地工作区'}</span>
            <span className="muted">·</span>
            <span className="status-extra">{defToken ? (defToken.writes ? '写权限已启用' : '只读保护中') : 'Demo'}</span>
          </div>
          <div className="statusbar-right">
            <span className="muted status-extra">{window.flaredeck.platform === 'darwin' ? '⌘K 搜索 DNS' : 'Ctrl + K 搜索 DNS'}</span>
            <span className="mono">{window.flaredeck.platform} · v{window.flaredeck.version}</span>
          </div>
        </footer>
      </div>

      {searchOpen && (
        <SearchModal
          onClose={() => setSearchOpen(false)}
          onJump={(z: Zone, r: DNSRecord) => { navigate('zones', { zone: z, dnsQuery: r.name }); }}
        />
      )}

      {addOpen && (
        <Modal title="添加 Cloudflare 账户" xwide onClose={() => setAddOpen(false)}>
          <AccountForm embedded onSaved={(ws) => { setWorkspace(ws); setAddOpen(false); }} onCancel={() => setAddOpen(false)} />
        </Modal>
      )}
    </div>
  );
}

export default function App() {
  return <ToastProvider><Shell /></ToastProvider>;
}

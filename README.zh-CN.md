# FlareDeck

**用 TypeScript 编写的跨平台 Cloudflare 桌面客户端 —— 支持 Windows 与 macOS。**

FlareDeck 是使用 **Electron + React + TypeScript** 编写的跨平台 Cloudflare 管理客户端，直接连接你配置的服务，无遥测、无后台轮询。仓库只包含桌面客户端代码与规划文档；旧上游代码已移到主仓外部归档并忽略追踪（取回方法见 [归档说明](./docs/legacy-archive.md)）。

**文档索引**：
- [官方接口补齐路线图（8 个模块详细设计）](./docs/roadmap/README.md)
- [Token 权限配置参考](./docs/legacy-permissions-reference.md)
- [旧上游代码归档与取回说明](./docs/legacy-archive.md)

## 功能

| 模块 | 支持操作 |
| --- | --- |
| 账户与凭证 | 多账户切换；单账户多 API Token（默认 Token + 按产品专用 Token 优先）；只读/可写隔离；R2 S3 凭证；全局或账户级 HTTP / SOCKS5 代理；本地加密存储 |
| 概览 | 站点流量 7 天趋势（GraphQL）、即将到期域名、隧道健康状态、Pages 部署状态；部分接口无权限时降级展示而非整页失败 |
| 站点与 DNS | 站点增删/暂停、跨域名全局搜索（<kbd>Ctrl/Cmd</kbd>+<kbd>K</kbd>）、21 种 DNS 记录类型编辑、代理开关与批量代理、BIND 导入导出、公共 DoH 查询、SSL/TLS 模式、边缘/源站证书 |
| Workers | 列表、在线代码编辑与模块上传、Cron 触发器、workers.dev 子域、加密变量 Secrets、自定义域与路由、版本列表与百分比流量分流 |
| Pages | 项目管理、构建部署列表、分支触发部署、重试与回滚、部署日志、生产/预览环境变量与构建配置、自定义域名、清理构建缓存 |
| Tunnel 与 Access | 隧道 CRUD、Token 查看、云端 Ingress 配置编辑、连接器状态；私网路由、虚拟网络、私有主机名；Access 应用、策略与服务令牌 |
| R2 对象存储 | 存储桶与自定义域名管理；配置 S3 凭证后支持对象目录浏览、上传、下载、删除、预签名 URL（纯 Node SigV4，无重型 SDK） |
| Email Routing | 路由状态、收信 DNS、目的地址、别名转发/Worker/丢弃规则、Catch-all |
| AI | AI Gateway 与路由/域名/模型别名/日志；Workers AI 模型搜索与在线推理调试 |
| API 令牌 | 权限组查询、策略（Scope / 资源范围 / Allow-Deny）与 CIDR IP 限制编辑器、创建/轮换/删除，新 Token 值仅在创建后展示一次 |

## 安全设计

- **密钥不出主进程**：渲染进程只拿到脱敏后的账户视图（`hasSecret`），不接触 Token 明文；空密钥保存表示沿用原密钥。
- **本地加密**：优先使用 Electron `safeStorage`（Windows DPAPI / macOS Keychain），不可用时回退到本机 `device.key`（0600）+ AES-256-GCM，密文原子写入 `workspace.enc`。
- **只读护栏**：网络层强制拦截非 GET 请求（分析用 GraphQL POST 除外）；写操作前校验资源版本/冲突，删除需输入对象名称确认。
- **传输约束**：强制 HTTPS、禁止重定向跟随、禁止路径穿越（含 `%2e` 编码段）、错误消息自动抹除 Token；Chromium 开启 `contextIsolation` 与 `sandbox`、禁用 `nodeIntegration`。
- 支持通过环境变量 `FLAREDECK_ACCOUNT_ID` / `FLAREDECK_API_TOKEN` 或 `~/.config/flaredeck/config.json` 无交互注入初始账户。

## 演示模式

首次启动（未添加账户）可直接点击 **「体验演示模式」**，或在「账户与设置」中切换。演示模式使用内置内存数据集，所有页面的查询和修改都真实走 IPC 与业务层代码，但**只改内存、不访问 Cloudflare、不产生费用**，可随时一键退出并恢复真实账户列表。

## 从源码运行

要求 Node.js 22+。

```bash
npm install
npm run dev        # Vite 热更新 + Electron 窗口
npm run typecheck  # 主进程与渲染层严格类型检查
npm test           # Vitest 离线单元测试
npm run build      # 类型检查 + esbuild 主进程/preload + Vite 渲染层
npm run smoke      # Electron 无头冒烟：DOM 导航点击 + 各模块 IPC 断言
```

### 打包安装包

```bash
npm run pack:win   # 生成 NSIS 安装程序与便携版 EXE（输出到 release/）
npm run pack:mac   # 在 macOS 上生成 DMG 与 ZIP（默认未签名，右键打开即可）
```

### 免输入启动配置

复制 `config.json` 到应用数据目录或 `~/.config/flaredeck/config.json`：

```json
{
  "accountID": "你的32位账户ID",
  "token": "你的Cloudflare API Token",
  "name": "我的账户",
  "allowWrites": false,
  "proxy": ""
}
```

## 目录结构

- `src/shared/`：类型、ActionMap IPC 契约、DNS/BIND 与 Token 策略纯函数规则（主进程、渲染进程、测试共用）
- `src/main/`：Electron 主进程、Cloudflare HTTP 客户端（`api.ts`）、加密存储（`store.ts`）、R2 SigV4（`s3.ts`）、演示传输（`demo.ts`）与各产品服务处理（`services/`）
- `src/renderer/`：React 界面（侧栏、各产品页面、通用 CRUD 表格与弹窗）
- `tests/`：Vitest 离线单元测试
- `.github/workflows/`：`ci.yml`（Windows + macOS 检查）与 `release.yml`（推送 `v*` 标签自动构建 Win/macOS 安装包与 SHA256 校验文件并发布 GitHub Release）
- `docs/roadmap/`：对照官方 v4 接口的后续能力路线图与详细设计文档（8 个模块 + 总纲）
- `docs/legacy-archive.md` / `docs/legacy-permissions-reference.md`：外部归档取回说明与现行 Token 权限参考

## 发布

推送形如 `v0.1.1` 的标签到 `https://github.com/smile9493/FlareDeck` 即触发 Release 流水线。macOS 包由 `macos-15-intel` 构建 x64 架构（Apple Silicon 可通过 Rosetta 运行），默认 `identity: null`（未签名、未公证），首次打开需在 Finder 右键「打开」或在「系统设置 → 隐私与安全性」中允许。

## 界面设计说明

桌面 UI 采用 Windows 11 Fluent 克制风格（Argus 设计语言）：Mica 半透明材质（Windows 11）与 `layer` 叠层、`stroke` 描边分层，单一强调色（浅 `#0067c0` / 深 `#4cc2ff`）、等宽数字、3×16px 选中竖条、83/167/250ms 动效，并在设置中提供「界面动画」开关。

> 出处说明：UI token 与规则提取自 Argus 0.9.2（经 `uiskill` 的 `argus-ui` 技能整理，原始 theme.json / 主题数据遵循 AGPL-3.0），已按要求保留本出处说明。FlareDeck 业务代码本身以 MIT 许可发布。

FlareDeck 是独立开源项目（MIT License），与 Cloudflare 没有隶属关系。

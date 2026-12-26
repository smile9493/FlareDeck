# Changelog

## Unreleased — 仓库整理与路线图文档（不发版）

- 将后续对照 Cloudflare 官方公开接口的全部待补齐能力落成详细设计文档：`docs/roadmap/`（总纲 + 01–08 共 8 个模块文档，覆盖接口契约、字段校验、交互与安全红线、Product 权限映射与测试验收标准），并补充现行权限配置参考 `docs/legacy-permissions-reference.md`。
- 把旧 Swift/Xcode 源码从主仓目录树和 Git 索引中移除，移至主仓外部归档目录并加入 `.gitignore`；保留完整 Git bundle、源目录副本与 zip 供随时取回（说明见 `docs/legacy-archive.md`）。
- 更新 README、Issue 模板与执行规范中的旧归档路径描述；保留 `LICENSE` 中上游 MIT 版权行与 Argus 出处说明。未改应用运行代码与版本号（仍为 0.1.2）。

## 0.1.2 — 2026-12-26

- 界面整体升级为 Argus / Windows 11 Fluent 克制风（风格规范来自 `uiskill` 的 `argus-ui` 技能，色板 token 出自 Argus 0.9.2，原 token 数据 AGPL-3.0，已在源码注释与 README 中保留出处）：
  - 语义色板：浅 `#0067c0` / 深 `#4cc2ff` 单一强调色，浅 `#f3f3f3` / 深 `#202020` 窗口底，`layer` 半透明叠层与 `stroke` 1px 描边替代阴影分层。
  - 排版：13px / 1.4 基准行高，`Segoe UI Variable` + `Cascadia Mono` 字体族，标题与名称 500 字重，数字全等宽（tabular-nums），概览大数字 34px Display。
  - 圆角收敛为 2 / 4 / 8 / 全圆角四档；卡片、下拉、菜单、Tooltip、Toast 一律无投影，仅对话框保留遮罩（无模糊变暗）与投影。
  - 选中态统一为 15% accent 淡底 + 行首 3×16px 圆角竖条（侧栏导航、模型列表、权限项等）；表格行高 32px；选项卡改为 `control-checked` 底。
  - 动效收敛到 83 / 167 / 250ms 与 Fluent 曲线，弹窗起始缩放 0.96；在「账户与设置 → 应用偏好设置」新增「界面动画」开关（关闭后过渡立即生效）并支持系统减少动态效果。
  - 顶栏收敛为 48px，底部新增 28px 状态栏（账户与读写状态、全局搜索快捷键、平台与版本）；Windows 11 构建自动启用原生 Mica 材质，其余平台回退纯 `window-bg`。

## 0.1.1 — 2026-12-26

- 修复 GitHub 托管 `macos-latest`（macOS 26 arm64）运行池容量不足导致 macOS CI 与 Release 排队超时取消的问题，改用标准 x64 标签 `macos-15-intel` 构建 macOS DMG/ZIP（Apple Silicon 可经 Rosetta 运行）。
- 包含 0.1.0 全部功能（0.1.0 的 Release 发布任务因 macOS 构建取消而跳过，未发布任何安装包）。

## 0.1.0 — 2026-12-26

首个 TypeScript 跨平台版本（FlareDeck，基于 Electron + React + TypeScript），面向 Windows 与 macOS。

- 将原 CFDeck SwiftUI 客户端核心能力迁移到 TypeScript；原 Swift 源码保留在 `legacy-swift/` 供参考。
- 新增 Electron 主进程安全网络层：多 Token 按产品选择、只读写入拦截、HTTPS 与路径穿越（含 `%2e`）防护、禁止重定向、错误信息密钥脱敏、HTTP/SOCKS5 代理支持。
- 本地账户使用 Electron `safeStorage` 加密持久化（带 AES-256-GCM 回退），密钥不进入渲染进程。
- 覆盖概览、站点与 DNS（含 BIND 导入导出与跨域搜索）、SSL/证书、Workers（代码上传、Cron、Secrets、流量分流）、Pages（部署/重试/回滚/日志）、Tunnel 与 Access、R2（含纯 Node SigV4 对象浏览与预签名直链）、Email Routing、AI Gateway / Workers AI 与 API 令牌策略管理。
- 内置完整内存演示模式，无 Token 即可试用全部界面与交互。
- 提供 Windows NSIS/便携版与 macOS DMG/ZIP 打包配置，以及 Windows + macOS CI 和标签触发的 GitHub Release 流水线。

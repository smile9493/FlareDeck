# Changelog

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

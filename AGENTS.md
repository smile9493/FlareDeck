# FlareDeck 执行规范

- 本仓库是 FlareDeck（`https://github.com/smile9493/FlareDeck`），由 CFDeck Swift 原生版重构为 TypeScript + Electron + React 桌面客户端，目标平台 Windows 与 macOS。旧 Swift/Xcode 代码归档在 `legacy-swift/` 仅作对照，不要对它做 Xcode/iOS 打包或 Apple IPA 发布。
- 用户要求修改 FlareDeck 时，默认直接开发、验证；涉及发布时推送到 `origin`（`smile9493/FlareDeck`），只问问题或查状态不触发发布。
- 代码分层约束：
  - `src/shared/` 为纯 TypeScript 契约与规则，禁止 import Electron 或 Node 专有模块（渲染进程也要打包引用）。
  - `src/main/api.ts` 统一负责网络请求、只读拦截、HTTPS/路径校验与密钥脱敏；业务服务放 `src/main/services/`，只依赖 `ApiClient` / `ServiceContext` 接口，不直接 import Electron，方便离线测试与演示模式复用。
  - 凭证秘密不得返回给渲染进程（视图层用 `hasSecret` 表示已有密钥，空 secret 保存表示保留旧值）。写操作需 `allowWrites` 且做读回/冲突校验。
- 改动后必跑：`npm run typecheck`、`npm test`、`npm run build`。涉及 UI 或主进程桥接改动时，额外运行 `npm run smoke`（演示数据 + Electron DOM/IPC 断言）确认无渲染异常。
- 打包：`npm run pack:win`（NSIS + 便携版），macOS 包通过 `.github/workflows/release.yml` 在 `macos-latest` 构建（`identity: null` 未签名）。
- 正式发版：更新 `package.json` version 与 `CHANGELOG.md`，提交后打 `vX.Y.Z` 标签并推送 `main` 与标签，确认 GitHub Release 中 Windows EXE、macOS DMG/ZIP 和 SHA256SUMS 均可下载且校验一致。不覆盖已发布的历史安装包。
- 提交前检查不要把真实 Token、`.env`、`workspace.enc`、`device.key` 提交进 Git。

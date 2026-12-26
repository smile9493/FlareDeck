# FlareDeck 执行规范

- 本仓库是 FlareDeck（`https://github.com/smile9493/FlareDeck`），为 TypeScript + Electron + React 桌面客户端，目标平台 Windows 与 macOS。主仓目录树与打包产物中不包含旧 Apple / Swift 工程；旧源码已移到外部归档（默认工作区同级 `../CFDeck-archive/`），并已加入 `.gitignore`。需要对照旧实现时查阅 `docs/legacy-archive.md`，不要把它恢复进主仓提交或打包。
- 用户要求修改 FlareDeck 时，默认直接开发、验证；涉及发布时推送到 `origin`（`smile9493/FlareDeck`），只问问题、只写规划文档或查状态不触发版本发布。
- 代码分层约束：
  - `src/shared/` 为纯 TypeScript 契约与规则，禁止 import Electron 或 Node 专有模块（渲染进程也要打包引用）。
  - `src/main/api.ts` 统一负责网络请求、只读拦截、HTTPS/路径校验与密钥脱敏；业务服务放 `src/main/services/`，只依赖 `ApiClient` / `ServiceContext` 接口，不直接 import Electron，方便离线测试与演示模式复用。
  - 凭证秘密不得返回给渲染进程（视图层用 `hasSecret` 表示已有密钥，空 secret 保存表示保留旧值）。写操作需 `allowWrites` 且做读回/冲突校验。
- 后续接口补齐范围与排期见 `docs/roadmap/`（共 8 个模块设计文档 + 总纲），现行 Token 权限配置说明见 `docs/legacy-permissions-reference.md`。新增接口能力前对照 `docs/roadmap/` 检查通用组件与安全红线。
- UI 风格遵循 Argus Fluent 克制风：语义 token 在 `src/renderer/tokens.css`，样式在 `src/renderer/styles.css`，只使用 2/4/8/全圆角、83/167/250ms 动效、单一 accent、选中竖条，保持 `tokens.css` 与 README 中的上游出处说明。
- 改动后必跑：`npm run typecheck`、`npm test`、`npm run build`。涉及 UI 或主进程桥接改动时，额外运行 `npm run smoke`（演示数据 + Electron DOM/IPC/Argus 样式断言）确认无渲染异常。
- 打包：`npm run pack:win`（NSIS + 便携版），macOS 包通过 `.github/workflows/release.yml` 在 `macos-15-intel` 构建（`identity: null` 未签名）。
- 正式发版：更新 `package.json` version 与 `CHANGELOG.md`，提交后打 `vX.Y.Z` 标签并推送 `main` 与新标签（只推当前新标签，不批量推送本地继承的旧标签），确认 GitHub Release 中 Windows EXE、macOS DMG/ZIP 和 SHA256SUMS 均可下载且校验一致。不覆盖已发布的历史安装包或已推送标签。
- 提交前检查不要把真实 Token、`.env`、`workspace.enc`、`device.key` 或外部归档文件提交进 Git。

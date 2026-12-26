# 旧版 Apple 源码归档与取回说明

FlareDeck 主仓只保留 TypeScript + Electron + React 桌面客户端代码与文档，不再在主仓目录树或打包内容中包含旧 Swift / Xcode 工程。归档不参与构建、CI 与发版，也已加入 `.gitignore`（`/legacy-swift/`、`/cfdeck-archive/`）。

> 注意：GitHub 上已发布的 `v0.1.2` 标签指向打标签时的提交快照，其快照内仍带有旧归档目录（但不影响安装包，因为 `electron-builder.yml` 只打包 `dist-main`、`dist-renderer` 与 `package.json`）。`main` 分支本次清理提交之后已不再包含旧目录，历史提交 `87e0e23` 在远端历史中仍可追溯。

## 归档存放位置（主仓外部）

在本地工作区旁边（默认 `C:\githubprogram\CFDeck-archive\`，对应仓库的 `../CFDeck-archive/`）：

| 文件 / 目录 | 内容 | 用途 |
| --- | --- | --- |
| `cfdeck-original.bundle` | 完整 Git 历史 bundle（`refs/heads/archive/cfdeck-swift` → `87e0e23`），已通过 `git bundle verify` | **最推荐**：离线自包含，含全部历史与测试 |
| `src-tree/` | 旧 Swift / Xcode / 站点 / 权限文档原样目录树（146 个文件） | 直接打开单个 Swift 文件对照逻辑 |
| `repo-copy/legacy-swift/` | 从主仓移出的原始目录副本 | 兜底副本 |
| `cfdeck-src-tree.zip` | `src-tree` 的压缩包 | 拷贝到别处或一次性解压查阅 |

## 需要对照时怎么“拿出来”（不会污染主仓）

**方式 A：在临时目录克隆归档 bundle（推荐，主仓完全干净）**

```bash
git clone "C:/githubprogram/CFDeck-archive/cfdeck-original.bundle" "$TEMP/cfdeck-legacy"
# 归档 bundle 已带 HEAD 指针，克隆即自动检出源码；如需指定分支可加：-b archive/cfdeck-swift
# 查看后删除 $TEMP/cfdeck-legacy 即可
```

**方式 B：直接在主仓只读查看历史提交（文件已包含在 Git 历史中）**

```bash
git show 87e0e23:legacy-swift/Apple/CFDeck/Core/Resources.swift
# 或只检出单个文件到临时目录查看
git archive 87e0e23 | tar -x -C "$TEMP/cfdeck-legacy-snapshot"
```

> 若只想把旧代码临时放回当前目录查看而不提交，可将 `src-tree` 拷回根目录并命名为 `legacy-swift/`：该目录已写入 `.gitignore`，`git status` 不会追踪或误提交。用完后移回 `../CFDeck-archive/` 即可。

## 法律与许可说明

- 本仓库业务代码以 MIT 发布，`LICENSE` 中仍保留上游原始版权声明（`Copyright (c) 2026 Bevelic`），这是 MIT 许可证对保留版权行与许可文本的要求，不属于残留功能耦合。
- UI 风格 token 提取自 Argus 0.9.2（`argus-ui` 技能整理），相关出处说明已按要求保留在 `src/renderer/tokens.css`、`src/renderer/styles.css` 与 README 中。

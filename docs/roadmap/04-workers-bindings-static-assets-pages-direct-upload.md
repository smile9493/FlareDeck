# 04 · Workers Bindings、多模块上传、Static Assets 与 Pages Direct Upload

目标版本：**v0.3.0**。本章补齐「不写代码就能在桌面端修改 Worker 绑定、上传多文件工程、发布纯静态站点」和「Pages 不连 Git 直接上传构建产物」的能力。所有上传前强制先做「预览差异与确认」弹窗。

## 4.1 Worker Bindings 完整数据模型

`PUT /accounts/{account_id}/workers/scripts/{script_name}` 的 `metadata` 部件里 `bindings` 是一个按 `name` 合并的数组，每项必有 `type` 与 `name`（JS 内 `env.<name>` 访问名，`^[A-Za-z_$][A-Za-z0-9_$]*$` 且避开保留属性名）。下表列全首期支持类型：

| `type` | 附加必填/可选字段 | 说明与编辑控件 |
| --- | --- | --- |
| `plain_text` | `text: string` | 普通环境变量；UI 文本框，支持多行 |
| `secret_text` | `text: string` | 加密变量；创建/修改时输入密钥，已存在项只显示名称（API 不返回 text），留空=保留原值（不上传该条 secret 覆盖，见 4.1.1） |
| `kv_namespace` | `namespace_id: string` | 下拉选择当前账号 KV namespaces（复用 `03` KV 列表接口）+ 手填 ID |
| `d1` | `id: string`（D1 database UUID） | 下拉选择 D1 databases；字段名为 `id` 不是 `database_id`（以官方 `d1` binding schema 复核） |
| `r2_bucket` | `bucket_name: string` | 下拉选择 R2 buckets |
| `durable_object_namespace` | `namespace_id: string`, `class_name: string`, `script_name?: string`（绑定其他脚本类时必填 script_name） | 选择 namespace 后自动带 `class_name`，跨脚本绑定高级字段 |
| `ai` | （无额外字段，`{ type: 'ai', name }`） | Workers AI 绑定 |
| `vectorize` | `index_name: string` | 下拉 Vectorize 索引 |
| `hyperdrive` | `id: string`（Hyperdrive config UUID） | 下拉 Hyperdrive configs |
| `queue` | `queue_name: string`, `delivery_delay?: number` | 生产者队列绑定 |
| `service` | `service: string`, `environment?: string`, `entrypoint?: string` | Service Binding 调用另一个 Worker；下拉选择已部署脚本 |
| `analytics_engine` | `dataset: string` | Analytics Engine 数据集名称输入 |
| `dispatch_namespace` | `namespace_name` / `namespace`（字段名以官方 dispatch binding schema 复核） | Workers for Platforms Dispatch 绑定，高级模式 |
| `send_email` | `name`, `destination_address?` / 允许列表参数（以官方复核） | Email Sending 绑定；涉及发信配额，标注提示 |
| `assets` | `assets: { directory: string, binding?: string, ... }`（部署静态资产元数据结构以官方复核） | Static Assets 上传流程自动管理，不在普通手填列表随意删改 |
| `tail` / `tracing` / `mtls_certificate` / `vpc_service` 等 | 按官方 bindings 联合类型 | 放入「其他绑定（JSON）」面板，保留原样并防误删 |

### 4.1.1 修改脚本时保留已有绑定与密钥的安全合并策略（防清空线上配置核心）

`PUT /workers/scripts/{name}` 上传脚本是**替换式上传**：metadata 里没写的绑定会被删掉，`secret_text` 若误传空 `text` 会把线上密钥清成空。必须严格按以下流程：

1. 打开 Worker 代码/绑定页时先读线上状态：调用 `/workers/scripts/{name}/script-settings` 与版本元数据（`/workers/workers/{name}/versions/latest?include=modules` 或 scripts/{name}/settings、secrets 列表 —— 复用 `WorkerVersions.swift` 思路，先拉 latest version 完整 metadata 中的 `bindings`、`compatibility_date`、`compatibility_flags`、`tags`、`placement`、`limits`、`observability` 等）。若线上绑定接口与 script-settings 字段不同，做一层 `normalizeWorkerMetadata` 把两边字段合并归一。
2. 同时拉取现有 `GET /workers/scripts/{name}/secrets`（只有 `name`、`type`）和当前模块 `bindings` 列表。
3. 用户在界面看到的是合并后的绑定草稿：
   - 对已有 `secret_text` 项：若用户未重新输入新密钥，UI 显示「保留现有密钥」开关为开；提交上传时 Cloudflare 支持 `inherit` 类型（`{ type: 'inherit', name }` —— 官方支持在 metadata bindings 中用 `type: 'inherit'` 继承上一版本同名绑定/secret！**实现前必须用官方 OpenAPI `workers` multipart metadata 文档核对 `inherit` 枚举是否适用于所有目标类型**；若某类型不支持 `inherit`，则回退：secret_text 仅能通过独立 `/secrets` PUT 接口修改、不在全量上传中覆盖，或强制用户输入新值并二次确认）。**绝不把空字符串 `text: ''` 作为默认 secret 上传。**
4. 保存流程拆为两种模式并让用户清楚选择：
   - **仅更新绑定/环境变量（不改代码）**：官方支持通过 PUT `/workers/scripts/{name}/secrets` 管理 secret；改普通绑定或设置优先用 Settings 接口或「下载当前线上模块源码 → 原样回传 + 新 metadata」的安全路径（下载 `/workers/scripts/{name}/content` 解析出所有模块与 base64 编码模块，原封不动打包回 multipart，避免代码意外被编辑器里的旧缓存覆盖）。若编辑器内容未修改（dirty=false）则自动走「原源码 + 新 metadata」，dirty=true 时明示「将同时发布当前编辑器中的代码」。
5. 上传后写后回读 `latest` 版本/绑定列表与 `/secrets` 列表核对绑定名集合一致（允许 CF 服务端补充默认项，用子集匹配）。

## 4.2 多模块 ES 模块上传与 multipart 构造

### 4.2.1 multipart 精确结构

目标 `PUT /accounts/{account_id}/workers/scripts/{script_name}`，Content-Type 为 `multipart/form-data; boundary=<boundary>`，手工构造二进制体（放在 `src/main/multipart.ts` 可单测纯函数）：
1. 第一个部件：`Content-Disposition: form-data; name="metadata"`，`Content-Type: application/json\r\n\r\n` + JSON：
   ```json
   {
     "main_module": "src/index.ts 编译后的入口相对路径，例如 index.js",
     "compatibility_date": "2025-01-01",
     "compatibility_flags": ["nodejs_compat"],
     "bindings": [ ... ],
     "placement": { "mode": "smart" },
     "limits": { "cpu_ms": 50 },
     "tags": ["production"],
     "observability": { "enabled": true }
   }
   ```
   只包含已确认字段；`compatibility_flags`、`placement`、`limits`、`observability` 未配置时不发送，避免把默认值意外写进去。
2. 代码模块部件（1 到 N 个）：每个 ES Module 一个部件：
   `Content-Disposition: form-data; name="src/math.js"; filename="src/math.js"`，`Content-Type: application/javascript+module`。
   - 部件名 `name` 必须与 Worker 运行时内部 import specifier 对应（官方模块打包模型中 part name 是模块名）。界面上传本地多文件时提供「模块路径前缀」映射（例如选中本地 `dist/` 目录后剥掉根目录得到 `index.js`、`utils/math.js`）；模块名禁止以 `/` 开头或含 `..` 段。
   - 支持 Non-module 额外资源模块类型（如 `text`、`application/wasm`、JSON `application/json` —— CF Workers metadata 或规则匹配模块类型），首期代码编辑器页只提供 ES Module + 纯文本/wasm 文件上传扩展入口，类型下拉明确。
3. Source Maps：可选部件 `Content-Type: application/sourcemap+json` 且在 metadata 声明 sourcemap 关联（官方字段名按 schema 复核）。首期提供「源码映射内联剥离提示」：若用户粘贴代码里含 `//# sourceMappingURL=...` 而没带 map 文件，提示是否移除该行（避免线上报错）。

### 4.2.2 本地文件选择桥接（安全边界）

- 当前 `dialog:pickFile` 单选文件路径回传主进程读取（`fs.readFileSync` 必须限制文件大小 ≤10 MiB 防止误选 GB 级文件撑爆内存）。
- 新增 `dialog:pickFiles`（`properties: ['openFile', 'multiSelections']`）返回多文件路径数组与每个文件相对模块名编辑表；选择目录用 `dialog:pickDirectory`（`properties: ['openDirectory']`），主进程递归收集目录下文件（跳过 `node_modules`、`.git`、`.map` 默认勾选排除、隐藏目录），限制总文件数 ≤500、单文件 ≤10 MiB、总大小 ≤50 MiB，超限时列出被跳过文件清单让用户确认，不把任意目录树无上限读入内存。
- **扩展名过滤与编译提示**：Cloudflare 运行时只执行 JS/WASM，不上传 TypeScript 源码直接跑。若用户选择 `.ts`/`.tsx` 文件，弹提示「检测到 TypeScript 文件，FlareDeck 不做打包编译，请选择构建后的 dist/ 产物目录（或先本地运行 wrangler/vite build）」，允许仅上传 `.js`/`.mjs` 或明确确认继续。
- 更新版本 vs 直接部署：
  - `worker:upload` 当前是 PUT 直接替换线上脚本（同时创建新版本并全量部署）。
  - 新增「仅上传新版本不切换流量」：走 Workers Builds/版本 API `POST /accounts/{account_id}/workers/workers/{worker_name}/versions?deploy=false`（multipart 同构，与 `WorkerVersions.swift` 一致），上传后跳转版本列表显示新版本 UUID，可接 `worker:traffic` 灰度分流 —— 默认按钮文案明确区分「上传新版本（不切流量）」与「保存并立即全量发布」。

## 4.3 Workers Static Assets 静态站上传

### 4.3.1 官方流程

Workers 静态资产接口（字段名实现前对照官方 Static Assets Direct Upload 文档逐项核对，代码独立放 `src/main/services/workerAssets.ts`）：

1. 扫描本地静态目录生成资产清单：对每个文件计算内容哈希（Cloudflare 资产哈希算法通常是文件内容 base64 编码后再取 SHA-256 的前 32 位十六进制 —— **官方约定哈希算法必须严格按官方文档实现并写测试向量对拍，不能用普通 sha256 hex 冒替**，否则 manifest 校验不通过）。
2. `POST /accounts/{account_id}/workers/scripts/{script_name}/assets-upload-session`：body `{ manifest: { "/index.html": "<hash1>", "/assets/app.js": "<hash2>" } }`（manifest key 为以 `/` 开头的 URL 路径）。响应返回 `jwt`（有时效，过期需重开会话）以及 `buckets`（云端提示还需要上传的 hash 分组 —— 若响应返回 `buckets`，只上传缺失桶，实现秒级增量发布！）。
3. 分批上传文件内容到官方资产上传端点 `POST /accounts/{account_id}/workers/assets/upload?base64=true`（或 JWT 专用域端点，以官方流程复核）：
   - **鉴权特殊**：这一组请求用第 2 步返回的 session JWT 作为 `Authorization: Bearer <jwt>`，而不是账户 API Token！因此 `api.ts` 需支持 `credentialOverride`（仅允许内部 `workerAssets` 服务传入短期 session JWT，且仍强制 HTTPS 与官方 origin，防止 JWT 外泄到第三方域名；错误信息脱敏列表同时加入 session JWT）。
   - body：官方约定格式为二维数组（同组多个 base64 文件内容数组）或对象映射（**严格按官方 `workers/assets/upload` OpenAPI schema 复核请求体格式与 `base64=true` 查询参数**），响应返回 `jwt`（若续传还有下一批，用返回的新 JWT 继续）或最终 `completion_token`。文件大小超单批限制时按桶大小拆分并记录进度。
4. 完成部署：把 `completion_token` 和最终 `manifest` 合并进 Worker 上传 metadata（如 `assets` 配置与 `assets.upload_token` / `completion_token` 字段 —— 以官方 `metadata` 资产字段 schema 复核），然后走 4.1 的「原 Worker 代码模块或静态站 Worker 脚本 + metadata」PUT 发布（`main_module` 对纯静态站可不需要，或带默认 assets-only 配置按官方契约处理）。
5. 断点续传容错：上传会话 JWT 过期（401/403 且响应提示 token expired）时，自动重新获取一次 upload session 并利用云端 manifest 跳过已存在 hash 继续传一次；仍失败则把已完成桶和失败文件列表报告给用户，不自动死循环重试。

### 4.3.2 UI 流程（向导式 4 步弹窗）

- 第 1 步：选择本地构建目录（如 `dist`）→ 主进程扫描生成文件清单，展示总文件数、总大小、入口 `/index.html` 是否存在（缺失则警告并禁止下一步）。
- 第 2 步：绑定与 SPA 回退配置：是否开启 SPA fallback（404 回退到 `/index.html`，字段按官方 assets config 复核 `not_found_handling: 'single-page-application' | '404-page' | 'none'`）、绑定 `binding` 名称（默认可空）。
- 第 3 步：上传进度面板：逐文件状态表（路径、大小、哈希前 8 位、状态 pending/uploading/skipped/done/error），顶部总进度条（字节进度）+ 当前阶段文案（「请求上传会话」「上传资产批次 3/8」「提交 Worker 版本」）。「取消」按钮通知主进程中止当前循环（`AbortController`），已上传的未引用资产由云端 GC 自动回收，不会产生半成品线上站点（在提交最后一步前取消绝不触碰线上版本）。
- 第 4 步：结果页：部署后的 `workers.dev` URL 与自定义域链接、新版本号，支持「打开 URL」调系统浏览器（走 `shell.openExternal` 仅放行 https 域名校验后的 URL）。

## 4.4 Pages Direct Upload（不连 Git 上传构建产物）

### 4.4.1 流程与接口

1. 创建 Direct Upload 项目：`POST /accounts/{account_id}/pages/projects` body `{ name, production_branch: 'main', production_deployment_branch?: 'main' }`（Direct Upload 项目可不传 `source`，或传官方要求的构建配置为空；UI 创建项目时让用户选「连接 Git 仓库」或「Direct Upload 直接上传」，选 Direct Upload 时隐藏 Git 参数）。
2. 计算静态目录 manifest：递归收集文件（排除规则与 4.2 相同），每个文件计算内容哈希（Pages 的 manifest 哈希规则通常是文件内容 SHA-256 的特定截断 hex —— **以官方 Pages Direct Upload 文档哈希函数为准**，写测试向量）。生成映射 `{ "<hash>": "/相对路径" }`（**注意 Pages 官方 manifest 是 hash→路径 的反向映射，和 Workers Assets 的 路径→hash 映射相反，极易写反，必须写成两个明确命名的纯函数并在注释中标明方向**）。
3. 创建部署：
   - 方式一（官方 Direct Upload multipart）：`POST /accounts/{account_id}/pages/projects/{project_name}/deployments`，multipart 部件：每个文件一个部件（`name` 为文件哈希值，`filename` 可同名，二进制体）+ `manifest` 文本部件（JSON 字符串，`name: 'manifest'`）+ 可选 `branch`（生产分支名触发生产部署，非生产分支触发 preview）。文件很多时分批：若官方要求「先 POST 带 manifest 创建 deployment 返回 `upload_token`，再分批补传缺失文件」的两段式流程（Pages Direct Upload JWT 补传模型：`POST .../deployments` 带 manifest 创建 → `POST /pages/assets/upload` 用 upload_token 上传缺失 hash 文件 → `POST .../deployments/{id}` 完成补全 / 或官方当前单请求模型），**必须以官方最新文档选定一种主流程并封装单一状态机，不在 UI 混用两套**。实现前用官方文档核对以下三点：manifest 是 key=hash value=path 还是反向；是否需要 JWT upload_token 补传；完成补传如何触发打包。
   - 通用建议：先实现官方文档最简洁且长期支持的「manifest 预检 + 补传缺失 hash 文件」流程，因为只上传云端不存在的文件更快。
4. 状态轮询：部署创建后循环 `GET .../pages/projects/{name}/deployments/{deployment_id}`（间隔 1.5s → 3s，最多 5 分钟超时但可继续手动点刷新），展示 `latest_stage.name` 和 `latest_stage.status`（queued/initialize/clone/build/deploy/success/failure 等），失败时高亮失败 stage 并一键拉取 `/history/logs` 显示最后 100 行。

### 4.4.2 Pages 设置与 Secrets 细化

- 环境变量与 Secrets 合并保护：当前 `pages:patch` 接受裸 JSON，用户容易漏掉其他已有变量。改进 `pages:patch` handler：如果 payload 包含 `deployment_configs.<env>.env_vars`，先 GET 当前项目读取现有 `deployment_configs` 该环境快照，将用户提交的 env_vars 与现有合并（用户显式设为 `null` 才删除变量），校验 `compatibility_date` 为合法 `YYYY-MM-DD` 且不在未来（CF 允许合理日期范围内）。
- Secret 添加/删除（官方 Pages deployment_configs secrets 字段或专用 secret 端点，字段名 `type: 'secret_text'`, `value`）走独立表单；已有 secret 不回显值，界面只显示「已设置」，编辑新值时才带 `value`。
- Pages 域名验证重试：自定义域名列表行显示 `status` / `validation_data.status` / `verification_data.status`，按钮「重试验证」调用 `PATCH /accounts/{id}/pages/projects/{name}/domains/{domain}`（或官方 retry 路径，以 schema 复核）并提示需要配置的 DNS CNAME 目标值（项目 `subdomain`）。

## 4.5 测试与 Demo 要求

- multipart 构造器测试：二进制 boundary 包含 CRLF 分隔精确字节数、文件名/模块名含中文时 `filename*` 或编码处理、metadata JSON 在 rawBody 中可精确回解。
- `inherit` / 空 secret 防清空测试：mock 线上有 `API_KEY` secret，用户只改普通变量保存后，断言请求体里没有把 `API_KEY` 写成 `text: ''`。
- 哈希算法测试：使用官方文档示例文件内容与已知哈希向量对拍（Workers Assets 与 Pages 两个算法各一组向量，不相同处显式测试区分）。
- 权限与鉴权隔离测试：`workerAssets` session JWT 只发给官方资产上传 origin，绝不覆盖常规脚本上传 Token；用户主 API Token 绝不发给 assets 补传接口之外的路径。
- Demo：多文件目录模拟上传（本地内存 Map 存模拟文件与哈希）、Static Assets 4 步弹窗在演示环境跑通（模拟缺失 hash 批次、进度推进和最终生成 `https://<project>.pages.dev` 演示链接）、Pages Direct Upload 模拟失败/重试状态机可演示切换。

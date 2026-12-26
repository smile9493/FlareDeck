# 03 · 开发者数据面：KV、D1、Queues、Hyperdrive、Vectorize、Workflows

目标版本：**v0.3.0**。侧栏在「计算与存储」分组下新增独立导航页：KV、D1、Queues（Hyperdrive / Vectorize / Workflows 可作为该页 Tab 或单独入口）。`Product` 枚举新增：`kv`、`d1`、`queues`、`hyperdrive`、`vectorize`、`workflows`。所有专用 Token 通过 `ctx.getApi(product)` 选择。

## 3.1 Workers KV 浏览器

### 3.1.1 接口与契约

- 命名空间：`GET/POST /accounts/{account_id}/storage/kv/namespaces`（创建 body `{ title }`）、`PUT/PATCH/DELETE .../kv/namespaces/{namespace_id}`（重命名 `{ title }`；删除强确认输入 `title`）。分页用 cursor（`result_info.cursor`）或 page —— KV 接口支持 cursor 分页，适配器兼容 `cursor` 和 page 两种模式。
- 键列表：`GET .../kv/namespaces/{namespace_id}/keys?prefix={prefix}&limit=1000&cursor={cursor}`（返回 `{ name, expiration?, metadata? }`）。
- 键值读写：
  - 读取：`GET .../kv/namespaces/{namespace_id}/values/{key_name}`（**响应不是 JSON 包络，可能是任意文本/二进制字节**！必须走 `api.request` 拿原始 `Uint8Array`，根据 Content-Type 或 UTF-8 可解码性判断按文本还是 Base64/十六进制预览，不能直接用 `api.json`）。
  - 写入：`PUT .../kv/namespaces/{namespace_id}/values/{key_name}`，query 支持 `expiration`（Unix 秒绝对时间）与 `expiration_ttl`（相对秒数，二选一互斥；`expiration_ttl` 最小值通常 60 秒，UI 校验整数且 ≥60），body 为原始 `text/plain` 或 `application/json` 字节（`api.request` 的 `rawBody` + `contentType` 支持非 JSON 包络响应体）。
  - 元数据：`PUT` 时可通过 query `metadata` JSON 字符串（以官方 KV values 接口参数为准）或专用 metadata 端点写入；写后 `GET` 值和 keys 条目核对。
  - 删除：`DELETE .../kv/namespaces/{namespace_id}/values/{key_name}`；批量删除 `POST .../kv/namespaces/{namespace_id}/bulk`（官方支持批量写与批量删，一次批量上限通常 10,000 keys / 25 MiB 等以官方复核为准 —— 客户端保守分批每批 ≤100 个 key，逐批报告进度）。

### 3.1.2 UI 设计

- 左侧栏（或顶部卡片列表）：namespace 下拉/侧列表，支持新建（输入 title 校验 1–512 字符合法字符集）、重命名、删除。
- 键浏览区：面包屑前缀导航（KV 无真实目录，用分隔符 `/` 自定义分隔符输入框模拟前缀树，默认分隔符 `/`：解析当前 prefix 下返回 key 的首段作为「文件夹」按钮点击追加到 prefix，同时提供「扁平列表」切换开关）。
- 右侧键值详情面板：编辑区支持文本（自动缩进 JSON 格式化按钮）与 Base64 模式切换；显示字节大小与 `expiration`（换算本地时间显示倒计时）；保存 TTL 输入（留空=永不过期或保留已有 TTL，选择框明确区分「不过期」「指定过期时间」「修改 TTL」三种模式）。
- 批量导入导出：JSONL 文件导入（每行 `{"key":"...","value":"...","expiration_ttl":...}`，文件用 `dialog:pickFile` 或拖拽后在主进程流式读取，避免大 JSON 跨 IPC 卡顿）；导出选中/当前前缀键值到本地文件（JSONL 流式写盘）。

## 3.2 D1 数据库 SQL 控制台

### 3.2.1 接口

- 数据库管理：`GET/POST /accounts/{account_id}/d1/database`（创建 body `{ name, primary_location_hint?: 'wnam'|'enam'|'weur'|'eeur'|'apac' }`，名称校验 `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` 以官方规则复核）；`GET/DELETE /accounts/{account_id}/d1/database/{database_id}`。
- SQL 执行：
  - 查询：`POST /accounts/{account_id}/d1/database/{database_id}/query` body `{ sql: string, params?: (string|number|boolean|null)[] }`（参数按位置 `?1` 或 `?` 绑定，优先 `params` 数组参数化，**禁止把用户输入字符串拼进 SQL 文本做界面占位符替换**）。
  - 原始多语句：`POST .../d1/database/{database_id}/raw`（SQL 文本直接执行多个分号分隔语句用于建表/迁移 —— 用单独的「运行迁移 SQL（支持多语句）」模式，默认主输入框是单条参数化查询）。
  - 响应解析：REST 返回 `result` 数组，每项含 `results`（对象行数组）、`meta`（`changes`、`last_row_id`、`rows_read`、`rows_written`、`duration`）与成功标志。多语句返回多个结果块，UI 底部 Tab 切换多结果集，显示行数与耗时（`duration` ms，tabular-nums）。
- 元信息与指标：详情展示 UUID、`name`、`version`、`file_size` / `num_tables`（字段以返回为准）、可选 GraphQL D1 读取/写入行数指标（接入 [05 文档](./05-analytics-logs-observability.md)）。
- Time Travel（时间点恢复）：
  - 获取当前 bookmark：`GET .../d1/database/{database_id}/time_travel`（或 bookmark 端点，以官方 OpenAPI D1 time_travel 路径复核；返回 `bookmark`）。
  - 恢复到指定时间或 bookmark：官方通常通过 `POST .../d1/database/{database_id}/time_travel` 或查询参数带 timestamp 恢复（**高度敏感写操作，必须二次输入数据库名确认**），恢复前保存当前 bookmark 展示在弹窗中作为「后悔药回滚书签」，允许复制保存。路径/参数实现前必须按官方文档核对。

### 3.2.2 SQL 控制台 UI

- 顶部工具栏：数据库选择器（创建/删除数据库入口）、「刷新表结构」按钮。
- 左侧 Schema 树：执行内置查询 `SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view','index') ORDER BY type, name` 拉取表与索引列表（只读查询默认 Token 即可）；点击表名自动填入 `SELECT * FROM "table" LIMIT 100;`（双引号包裹表名并替换内部双引号防注入）。点列结构执行 `PRAGMA table_info("table")` 弹抽屉展示字段名/类型/是否主键。
- 编辑器：textarea（等宽字体、行号可选、Tab 键插入 2 空格、`Ctrl/⌘ + Enter` 快捷键执行当前选中 SQL 或全部）。下方参数行：当 SQL 含 `?` 或 `?N` 时显示 params 输入框（逗号分隔或每行一个，支持显式 JSON 类型解析：数字/null/布尔否则字符串，预览实际绑定类型）。
- 安全护栏：执行非 SELECT/PRAGMA 语句（INSERT/UPDATE/DELETE/DROP/ALTER 等正则识别）时，弹确认条「这是修改数据库的数据操作，确认执行？」并显示受影响语句首行摘要；`allowWrites` 为 false 时所有 SQL 统一走客户端只读预检直接拒绝非只读语句（注意：D1 `/query` 是 POST HTTP 方法，会被底层 `allowWrites=false` 拦截 —— 需在 `ApiClient` 增加显式声明的只读 POST 白名单机制：仅对路径 `/d1/database/{id}/query` 或 `/raw` 且 SQL 严格只读（首关键字 SELECT/PRAGMA/EXPLAIN/WITH 且无写副作用关键字）的 POST 放行，机制设计见 3.2.3）。
- 查询历史：仅保存在内存或 localStorage（不含敏感绑定参数值，最多 50 条 SQL 文本与耗时），可一键重填编辑器。

### 3.2.3 只读 SQL 查询与 HTTP POST 只读拦截冲突的解法

现状 `CloudflareClient.request` 除 `/graphql` POST 外，所有非 GET 在 `allowWrites=false` 下直接拒绝。D1 `/query`、Vectorize `/query`、AutoRAG `/search`、Load Balancer 预览等官方查询接口也用 HTTP POST。统一在 `ApiClient` 增加显式参数 `readOnlyPost?: boolean`（默认 false）：
- 只有服务层内部调用传入 `readOnlyPost: true`，并且 `api.ts` 内部二次校验 path 正则白名单（`/^\/accounts\/[a-f0-9]{32}\/(d1\/database\/[0-9a-f-]+\/(query|raw)|vectorize\/v2\/indexes\/[^/]+\/(query|vectors))/`）+ 对 SQL 类接口做只读词法预检。
- 绝不对渲染进程暴露任意关闭只读拦截的参数。UI 只调用专用 action（如 `d1:query`），action 层自己做语句分类。

## 3.3 Queues 队列管理

- 队列：`GET/POST /accounts/{account_id}/queues`（创建 `{ name, settings?: { delivery_delay?, message_retention_period? } }`，具体配置字段名以官方 queues schema 复核），`GET/PUT/PATCH/DELETE .../queues/{queue_id}`。
- 消费者：`GET/POST/PUT/DELETE .../queues/{queue_id}/consumers` 与 `/consumers/{consumer_id}`：
  - Worker 消费者：`{ type: 'worker', script: string, settings?: { batch_size?: number, max_retries?: number, retry_delay?: number, max_wait_time_ms?: number, dead_letter_queue?: string } }`（`settings` 内字段名以官方 consumer schema 复核）。
  - HTTP 拉取消费者（pull consumer）：`{ type: 'pull' }` 或 type 枚举值 —— 创建后展示说明，拉取消息需要队列的拉取权限 Token 走 `/messages/pull` 接口（若官方公开 REST pull 接口可用，则提供「手动拉取消息预览 + Ack 确认」面板；拉取是改变队列状态的操作，界面必须弹窗确认「拉取并确认将从队列移除消息」，默认不自动 ack）。
- 消息推入测试台：`POST .../queues/{queue_id}/messages`（body 官方支持 `{ body: any }` 单条或批量数组包装，按官方 schema 核对），提供 JSON 模板输入、单条/批量发送（≤100 条/批），显示发送成功响应与 message ID。
- UI：左队列列表 + 创建/删除，右侧 Tabs：概览（积压指标提示或链接到 Analytics）、Consumers 表格与配置表单、测试发送消息面板。

## 3.4 Hyperdrive 连接池

- 接口：`GET/POST/PUT/PATCH/DELETE /accounts/{account_id}/hyperdrive/configs` 与 `/{config_id}`。
- 字段模型：`{ name, origin: { host, port, database, scheme: 'postgres'|'mysql', user, password? }, caching?: { disabled?: boolean, max_age?: number, stale_while_revalidate?: number } }`（密码字段写入用 `origin.password`，API 回读不返回密码明文 —— 编辑表单密码框留空表示不修改原密码，**PUT 前先 GET 旧配置，若官方 PUT 不允许省略 password 则指引用户显式重填密码并提示确认，禁止把空字符串当密码提交**）。
- UI：Hyperdrive 列表/编辑表单、复制 Worker 绑定片段 JSON（`{ binding: "HYPERDRIVE", id: config_id }`）一键复制到剪贴板供 Workers 绑定页使用。

## 3.5 Vectorize 向量索引

- 索引管理：`GET/POST /accounts/{account_id}/vectorize/v2/indexes`，`GET/DELETE .../vectorize/v2/indexes/{index_name}`。创建参数 `{ name, description?, config: { dimensions: number, metric: 'cosine'|'euclidean'|'dot-product' } }`（创建后维度不可改，删除索引输入名称确认）。
- 元数据索引（用于过滤）：`POST .../indexes/{name}/metadata_index/create` 与 `/delete`（body `{ propertyName, indexType: 'string'|'number'|'boolean' }` 以官方复核）。
- 向量数据（注意：部分向量数据面 REST 端点也在 `/accounts/{id}/vectorize/v2/indexes/{name}/...` 下）：
  - Upsert：`POST .../vectors/upsert`（body 为向量对象数组 `[{ id, values: number[], namespace?, metadata? }]`，注意官方 Vectorize REST upsert 可能要求 NDJSON 或特定 content-type —— 以官方 schema 确认 Content-Type 与 body 结构，UI 支持粘贴 JSON 数组或每行一个向量的 NDJSON）。
  - Query：`POST .../query`（body `{ vector: number[], topK?: number, namespace?, returnValues?: boolean, returnMetadata?: boolean|'all'|'none', filter?: Record<string, unknown> }`）。查询是 POST 但只读，通过 3.2.3 的受限 `readOnlyPost` 放行，只读 Token 也可体验。
  - 删除向量：`POST .../vectors/delete`（向量删除请求结构按官方 schema 复核；属于破坏性操作要求输入 index 名确认）。
- UI：索引列表 + 创建（维度 32–1536 常见值预设下拉 + 自定义整数）、向量查询表单（textarea 粘贴逗号分隔浮点向量自动转 `number[]` 并校验与索引维度一致、topK 1–100、metadata 过滤 JSON 输入）、结果表格展示相似度 score（保留 4 位小数）、id 和 metadata。写操作展示配额/计费提示。

## 3.6 Workflows 与 Durable Objects 基础

### 3.6.1 Workflows 调试台

- 接口：`GET /accounts/{account_id}/workflows`（列出 workflow 定义）、`GET .../workflows/{workflow_name}/instances`（分页实例列表，含 `id`、`status`、`created_on`/`queued` 时间）、`POST .../workflows/{workflow_name}/instances`（触发新实例，body 参数对象 `{ params?: any }` 或官方触发体 `{ id?, params }` 以 schema 复核）、`GET .../instances/{instance_id}`（实例详情与状态）、`GET .../instances/{instance_id}/logs`（步骤执行日志，若端点路径不同按官方 schema）。
- 实例控制：终止 `POST .../instances/{instance_id}/terminate`、暂停/恢复/重启（`/pause`、`/resume`、`/restart` 若官方提供，按钮按接口可用性显示并二次确认）。
- UI：Workflows 下拉 → 实例状态筛选 Tab（Running / Complete / Errored / Terminated）→ 实例详情步骤时间线表格（步骤名、状态、起止时间、耗时 ms、输出 JSON 折叠展开）。触发实例弹窗允许输入自定义实例 ID（UUID 或自定义字符串，留空自动）与 params JSON。

### 3.6.2 Durable Objects Namespaces

- 接口：`GET /accounts/{account_id}/workers/durable_objects/namespaces`（列出 namespace：`id`、`name`、`class`、`script`、存储后端标志 `use_sqlite` 等），删除 namespace 官方受严格条件限制（需先解绑且无数据），首期**只做只读列表 + 一键复制 namespace ID / 绑定信息**，写操作引导跳转 Workers 脚本详情。完整 DO 存储数据浏览官方 REST 接口有限，明确列为非目标避免过度承诺。

## 3.7 测试与 Demo 要求

- 单测：`values` 非 JSON 字节处理（UTF-8 文本、含 0x00 二进制回退 Base64）、TTL 互斥与最小 60s 校验、只读 SQL 词法检测（`SELECT` 放行；`DELETE`/`DROP`/`WITH x AS (DELETE ...)` 拒绝；注释 `--` 与字符串字面量中包含 `DROP` 不误判 —— 写一个小型 SQL tokenizer 忽略注释与引号内文本再取首个语句关键字）、S3/Vectorize/Queue 参数类型校验。
- 服务测试：`readOnlyPost` 白名单 path 拒绝普通 PUT/POST 绕过、绑定参数数组透传不拼接、Hyperdrive 空密码不误覆盖。
- Demo：预置 1 个 KV namespace（30 个模拟键含 TTL 与 metadata，支持内存增删改查与前缀筛选）、2 个 D1 数据库（内置一个微型内存关系结果模拟器支持 `SELECT` 固定演示表、`sqlite_master` 与 `PRAGMA`，以及可创建临时表写操作内存模拟）、2 个 Queue、2 个 Hyperdrive、1 个 Vectorize 索引（用简单余弦相似度在 20 条 8 维演示向量上真实计算 topK 结果！），保证离线演示体验真实可用。

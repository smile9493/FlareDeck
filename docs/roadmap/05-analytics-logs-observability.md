# 05 · 可观测性：GraphQL 多维分析、WAF 事件、Workers Tail、Logpush 与审计日志

目标版本：**v0.3.5**。本章补齐从「只看 7 天总柱图」到「按维度下钻、查拦截原因、实时看函数日志、审计配置变更」的完整链路。核心原则：**GraphQL 查询集中封装在主进程**，Token 不进渲染进程；WebSocket Tail 会话也在主进程建立并做凭证鉴权。

## 5.1 GraphQL Analytics 统一客户端层

### 5.1.1 请求与限流保护

- 统一入口 `src/main/analytics.ts`：`queryGraphQL(api: ApiClient, query: string, variables: Record<string, unknown>, cacheKey?: string)`。通过现有 `api.request('POST', '/graphql', { body: { query, variables } })`（GraphQL POST 在只读 Token 下本就放行，且 `api.ts` 对 `errors` 非空已抛错；GraphQL partial errors 需要提取 `errors[0].message` 并保留 `data` 中非空部分供降级展示，不能因某一个 dataset 报错丢掉整页其它卡片）。
- 账户级 Token 查询账户数据（`viewer.accounts(filter:{accountTag:$accountId})`），站点级指标统一用 `viewer.zones(filter:{zoneTag_in: $zoneTags})` —— **注意 Cloudflare 站点 zoneTag 就等于 zone id**。URL 不走 API，GraphQL 只 POST 到 `/graphql`（`api.ts` 校验固定白名单 path `/graphql`）。
- 限流与并发保护：GraphQL 接口有每分钟查询成本限制，客户端实现：
  - 同一查询键（`sha256(query+variables)`）30 秒内共享在途 Promise（deduplication）与结果缓存（手动「刷新」跳过缓存）。
  - 同账户并发 GraphQL 请求最多 3 个，其余排队；遇到 HTTP 429 或错误码 `1015`/限流文案时遵循 `Retry-After` 头或指数退避（2s、5s、15s，最多重试 2 次，**重试仅针对只读 GraphQL**）。
  - 大数据集时间跨度限制：Adaptive 采样数据集默认只允许最近 30 天内窗口（超过时 UI 时间选择器禁用并提示），小时级 `httpRequests1hGroups` 可查询更长历史窗口。
- Adaptive 采样提示：当响应 `avg.sampleInterval` > 1 时在图表右上角标注「抽样分析（采样间隔 N）」，绝对计数用 GraphQL 返回的已放大估计值展示并附说明，不误导为精确日志计数。

### 5.1.2 首期数据集矩阵

| 功能页 | GraphQL dataset | 常用维度 `dimensions` | 核心指标字段（示例，以官方 schema 为准） |
| --- | --- | --- | --- |
| 域名流量趋势（替代/扩充现有 1dGroups） | `httpRequests1hGroups`（长窗口）/ `httpRequests1mGroups`（最近 24h 实时） | `datetime` / `datetimeMinute` | `requests`、`bytes`、`cachedRequests`、`cachedBytes`、`threats`、`pageViews`、`ips`（edge response status 在 sum 里按 status 字段过滤） |
| 域名多维拆分 | `httpRequestsAdaptiveGroups`（明细自适应）与 `httpRequests1dGroups` 已聚合维度 | `country`、`clientCountryName`（具体字段名以官方 schema 为准，如 `clientCountryName` 或 `country` 需在测试环境对拍）、`edgeResponseStatus`、`cacheStatus`、`httpProtocol`、`contentType`、`botManagementScore`（Enterprise） | `count`、`sum { requests bytes cachedRequests }` 或 Adaptive `count` —— **实现前用一次真实只读 GraphQL schema introspection（`{ __type(name:"Zone") { fields { name } } }` 仅离线/开发期执行）核对准确字段名**，本客户端不在运行时自动做 introspection 重负载 |
| DNS 查询分析 | `dnsAnalyticsAdaptiveGroups`（或 zone `dnsAnalyticsAdaptive`） | `queryName`、`queryType`、`responseCode`、`coloCode` | `count` —— 字段名同样上线前对拍 |
| 防火墙 / WAF 拦截事件 | `firewallEventsAdaptiveGroups` 与明细 `firewallEventsAdaptive` | `action`、`ruleId`、`clientCountryName`、`clientIP`、`userAgent`、`host`、`path`、`source`（如 `firewallCustom`、`rateLimit`、`wafManaged`） | 分组 `count`；明细行返回 `rayId`（Ray ID）、`action`、`source`、`ruleId`、`clientIP`（默认部分隐藏 IP 尾段可选）、时间 `datetime` |
| Workers 调用分析 | `workersInvocationsAdaptiveGroups` | `scriptName`、`status`（ok/exception/canceled 等）、`scriptVersionId` | `count`、`sum { requests errors subrequests }` / CPU 时间 P50/P99 分位字段（`quantiles { cpuTimeP50 cpuTimeP99 wallTimeP50 }` 或 `avg { ... }`，按官方 `workersInvocationsAdaptive` schema 对拍） |
| R2 存储分析 | R2 存储容量 GraphQL 或 REST `/r2/metrics`（官方提供 R2 metrics GraphQL `r2StorageAdaptiveGroups` / REST 指标端点） | `bucketName`、`datetime` | 存储字节数与对象数 —— 若无权限显示降级卡 |
| AI Gateway 用量分析 | GraphQL `aiGatewayRequestsAdaptiveGroups`（或 `aiGatewayRequests`） | `model`、`provider`（或 `providerName`）、`status`（缓存命中 `cached`） | `count`、`avg { duration }`、`sum { tokens inputTokens outputTokens }`、成本估算字段（以官方字段为准） |
| D1 指标 | D1 analytics dataset | `databaseId`、`datetime` | 读写行数、查询延迟 —— 找不到对应 dataset 时只做 REST 数据库详情展示不硬报错 |

> **防字段名臆造硬约束**：实现每个数据集前，先在开发分支用一次官方 GraphQL Schema introspection 查该 dataset 的 `dimensions` 与 `sum/avg/count` 类型字段，并把字段名冻结进 `src/shared/analyticsDatasets.ts` 的常量映射与 snapshot 测试。文档表格中的候选字段名只是查找方向。

### 5.1.3 UI 页面：分析（Analytics）与「站点详情 → 分析」

- 全局「分析」页（顶栏时间选择器：最近 1 小时 / 24 小时 / 7 天 / 30 天，自定义起止时间含时区转换显示本地时间；自动刷新间隔下拉：关 / 60s / 300s，切后台或窗口隐藏时暂停定时刷新节省配额）：
  1. 顶部 KPI 带：总请求、缓存命中率（cachedRequests / requests，保留 1 位小数 %）、带宽 GB（自动换算 KiB/MiB/GiB 进制并注明二进制/十进制口径统一用 1024 进制 B/MiB/GiB）、错误率（5xx 占比）。
  2. 时序图：SVG 折线/面积图（遵循 Argus 图表规范：描边 1.5px、顶部 30%→0 渐变填充、语义色 `--net`/`--cpu`/`--io`/`--danger` 分配固定指标，不重分配）。提供「叠加缓存命中率」次轴开关（简单双折线不用复杂双轴组件）。
  3. 多维下钻 Tab：按国家 / 状态码 / 缓存状态 / 路径（前 20 TopN 横向条形图，纯 CSS/SVG 条形 + 表格数值列），点击某一行可加过滤条件回顶部时序图（filter chip 可移除）。
- 站点详情「WAF 事件」Tab：时间范围 + 动作筛选（block/challenge/log/skip 等）+ 规则 ID 搜索；表格行展示时间、Ray ID（可复制）、Action Badge（用 Argus 语义色 badge）、规则来源与 Rule ID、路径、国家。点击行打开详情抽屉，若支持明细字段则显示完整 userAgent、ASN、请求方法、匹配字段元数据（敏感字段脱敏开关默认隐藏 cookie/authorization 类字段）。支持「查看该 Ray ID 对应规则」一键跳到 Rulesets 对应规则编辑器。
- Workers 详情新增「监控」Tab：调用次数、错误数、错误率、CPU 时长分布（P50/P99）时序图 + 版本列表对应 `scriptVersionId` 筛选下拉（能回答「刚发的灰度版本是不是在报错」）。失败部署/高错误率卡片复用到 Overview 的注意面板（Overview 现有 warnings 列表增加 `workersErrors` 条目）。

## 5.2 Workers Tail 实时日志（WebSocket）

### 5.2.1 架构：WebSocket 必须在主进程

不在渲染进程直接 `new WebSocket(url + '?token=...')`，原因：避免把凭证/带 token 的 URL 暴露给渲染进程与 DevTools 网络面板；主进程使用 `undici` 导出的 `WebSocket`（Node 22+ 与 Electron 主进程内可用）或 Node 原生 WebSocket，支持代理场景后续扩展 `ProxyAgent` 的 WebSocket 支持。

### 5.2.2 Tail 会话生命周期接口

- 创建 Tail：`POST /accounts/{account_id}/workers/scripts/{script_name}/tails` body `{ expires_at: <ISO 时间，例如当前时间 + 30 分钟> }`（最大有效期以官方限制为准，默认 30 分钟）。响应 result 包含 `id`（tail ID）与 `url`（形如 `wss://tail.developers.workers.dev/...` 的 WebSocket 地址）。
- 连接：主进程创建 `WebSocket` 时携带请求头鉴权（若官方 URL 自含一次性签名则无需额外头，但若有需要 Authorization 用 `ApiClient` 同源 Bearer 凭证 —— **严格检查 `url` 的协议为 `wss:` 且 hostname 属于官方尾域名后缀 `*.workers.dev` 或官方文档指定域名白名单后才连接，绝不向任意返回域名发送 Authorization 头**）。
- 消息解析：服务端推送 JSON 帧，典型结构包含 `outcome`（`ok` / `exception` / `canceled` / `exceededCpu` 等）、`scriptName`、`exceptions`（`[{ name, message, stack, timestamp }]`）、`logs`（`[{ message: [...], level, timestamp }]`）、`event`（如 `{ request: { method, url, headers }, response: { status } }`）、`eventTimestamp`。在 `src/shared/tail.ts` 写防御性解析函数 `parseTailMessage(json): TailEvent`（字段缺失时给安全默认值，单个坏消息不导致流中断，记录 raw 长度上限防止超大消息撑爆内存 —— 单帧超过 1MB 截断并提示）。
- 清理：关闭弹窗、切换 Worker、退出页面或手动点停止时，主进程关闭 WebSocket 并调用 `DELETE /accounts/{account_id}/workers/scripts/{script_name}/tails/{tail_id}` 主动删除云端会话（失败也保证本地 socket 已 close，5 秒后自动兜底重试一次清理）。同时只维持**每个 Worker 一个活跃 Tail 会话**（重复开启先关旧会话）。

### 5.2.3 IPC 推送与前端控制台

- 不复用一问一答的 `invoke` 承载持续流：主进程通过 `mainWindow.webContents.send('flaredeck:tail-event', { sessionId, type: 'status'|'event'|'error'|'closed', payload })` 推送；`preload.ts` 在 `window.flaredeck` 增加 `onTailEvent(callback)` 订阅方法（内部 `ipcRenderer.on` 注册，返回解绑函数，组件卸载调用解绑避免监听器泄漏）。`index.ts` 校验 senderFrame 同源。
- 前端「实时日志」Tab：连接状态点（未连接灰、连接中琥珀 `--io`、已连接绿 `--net`）、开始/停止按钮、过滤工具栏（级别 `log`/`info`/`warn`/`error`/`debug`、仅看异常开关、URL 包含子串过滤、最多保留条数上限 500/2000 条环形缓冲 —— 超出丢弃最旧行并显示「已丢弃 N 条旧日志」计数）。
- 性能保护：日志写入队列按 **16ms 批次**合并 setState（而不是每条 WS 消息触发一次 React 渲染），日志行虚拟化或限制 DOM 渲染最近 500 行。展开行显示请求方法/URL/状态码、console.log 参数 pretty JSON、异常堆栈 monospace 块。

## 5.3 Logpush Jobs（日志投递到 R2 / HTTP 目的地）

### 5.3.1 接口与枚举发现

- 可用数据集：`GET /zones/{zone_id}/logpush/datasets` 或 `/accounts/{account_id}/logpush/datasets`（返回数据集 ID 如 `http_requests`、`dns_logs`、`firewall_events`、`workers_trace_events`、`audit_logs` 等，具体命名以返回为准，不写死列表）。
- 每个数据集的字段定义：`GET .../logpush/datasets/{dataset_name}` 与 `.../logpush/datasets/{dataset_name}/fields`（返回 `{ id, type }` 字段列表，UI 用多选框展示字段并带中文说明）。
- 任务 CRUD：`GET/POST .../logpush/jobs`、`GET/PUT/DELETE .../logpush/jobs/{job_id}`。body 核心字段：`{ name, dataset, enabled, destination_conf: "<目标 URL 字符串，如 r2://<bucket>/path/{DATE}>", output_options?: { field_names, timestamp_format: 'rfc3339'|'unix'|'unixnano', csv_delimiter?, format: 'json'|'csv', sample_rate? }, max_upload_bytes?, max_upload_interval?, max_upload_records? }`（`destination_conf` 和 `output_options` 精确结构按官方 `logpush` job schema 复核）。
- **Ownership Challenge 验证**（R2/S3/HTTP 目的地必须验证桶或端点归属）：
  - 接口通常提供 `POST .../logpush/ownership/validate`（或 `destination_conf` 校验端点，返回 challenge 文件 ID），随后用户按提示在目标桶放入 challenge 文件，再调用验证接口完成 `ownership_challenge` ID 回传 —— **完整流程与参数名在实现前对照官方 Logpush API 文档复核，UI 做成清晰的 3 步向导弹窗**：
    1. 填目标桶名/路径前缀并点击「生成验证挑战」→ 界面显示需要上传到桶根目录的文件名与内容（以及「用已配置的 R2 S3 凭证一键上传该挑战文件」便捷按钮，免去用户手动上传）。
    2. 点击「验证归属」按钮轮询验证状态直至通过。
    3. 获得验证后的 `ownership_challenge` 参数填入 job payload 创建任务。
- R2 目的地参数组装器：不让用户裸写 `r2://` URL，提供桶下拉 + 路径前缀模板（默认 `<dataset>/{DATE}`）+ 格式下拉（JSON / CSV），自动拼成官方 destination_conf 字符串，高级模式可切换查看字符串。

## 5.4 Audit Logs（账户审计日志）

- 接口：`GET /accounts/{account_id}/audit_logs`（账户级审计日志；用户级审计 `/user/audit_logs` 可作为「我的令牌足迹」Tab 选做）。支持 query 过滤参数（如 `page`、`per_page`、`since`、`before` 时间参数、`actor.email`、`action.type`、`resource.type` 等 —— query 参数名以官方 OpenAPI audit_logs 参数定义复核，避免拼错参数被 CF 忽略导致展示未过滤数据）。**实现测试时断言服务层把筛选条件映射为官方参数名，若官方不支持某过滤字段则改为拉取一页后明确标注「本地筛选当前页」。**
- 返回行字段：`id`、`action: { type, result?, time, ip? }`（具体嵌套结构以官方 `audit_logs` 模型复核）、`actor: { id, email, type }`、`resource: { id, type, ... }`、`oldValue` / `newValue` 或 `diff` 字段。
- UI：表格展示时间、操作者邮箱/类型（Token 操作显示 token 类型徽标）、动作类型（create/update/delete 彩色徽标）、资源类型与资源 ID、结果状态。点击行弹出详情抽屉：显示来源 IP、Action ID、以及新旧值 JSON **并排 diff 视图**（纯 JS 递归比较两个对象生成变更路径列表，如 `settings.min_tls_version: "1.0" → "1.2"`，比展示两坨 JSON 实用得多）。页脚分页或按时间加载下一页。

## 5.5 测试与验收要求

- GraphQL 层测试：partial errors 提取返回部分数据且带 warning；429 只读重试最多 2 次并尊重退避；相同 cacheKey 3 秒内并发去重只发 1 个 HTTP 请求；字段映射常量快照测试。
- Tail 测试：用注入的假 WebSocket 工厂测试 URL 白名单（`wss://evil.example.com` 拒绝连接）、超大帧截断、关闭时发送 DELETE 清理、UI 组件卸载解绑 `ipcRenderer` 监听器不泄漏、环形缓冲超上限丢弃计数正确。
- Logpush 测试：ownership challenge 一键上传只把 challenge 文件写到用户指定桶，不误传别的 key；轮询失败/超时停止定时器。
- Audit diff 测试：嵌套对象/数组增删改的变更路径扁平化算法对拍。
- Demo：模拟 24h HTTP 趋势与 4 个维度 TopN 分布数据；WAF 事件 20 条可筛选；开启演示 Tail 时每 800ms 推送一条模拟请求日志（5 条后推 1 条异常）且点停止立刻清理；Audit Logs 带可读 before/after diff 样本。

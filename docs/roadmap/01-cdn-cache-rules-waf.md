# 01 · CDN 缓存、Rulesets 规则引擎与 WAF / IP 防护

目标版本：**v0.2.0**。对应 `Product` 扩展：`rulesets`、`waf`、`firewallRules`、`redirects`（已有枚举值但缺实现）、`cache`（或并入 `domains` / `zoneSettings` 映射到 `Zone Settings` / `Zone WAF` 权限产品，UI 侧独立产品便于多 Token 指派）。具体权限组通过 `token:permissionGroups` 动态筛选，ID 不写死。

## 1.1 CDN Purge Cache 与缓存设置

| 动作 | 方法与路径 | 请求体 / 说明 |
| --- | --- | --- |
| 按类型清缓存 | `POST /zones/{zone_id}/purge_cache` | 互斥五选一：`{ purge_everything: true }`、`{ files: string[] }`（完整 URL 列表，单批上限以官方为准，客户端分批每批 ≤100 条并提示）、`{ prefixes: string[] }`、`{ tags: string[] }`、`{ hosts: string[] }`。Enterprise 的 tags/prefixes/hosts 需套餐支持，403/4xx 时展示官方错误文案 |
| 清缓存记录查询 | 客户端本地操作记录（最近 20 次提交结果与响应体） | CF 同步返回 `{ id: zone_id }` 代表已受理；写入后 toast 显示受理 ID，不伪造“已全网生效”文案 |
| 读取/修改 Tiered Cache | `GET/PATCH /zones/{zone_id}/cache/tiered_cache_smart_topology_enable` | `{ value: boolean }`（部分套餐可用，404 隐藏该项） |
| Cache Reserve | `/zones/{zone_id}/cache/cache_reserve` 与缓存标签状态 | 开关读取与 PATCH；开启前提示可能产生额外存储费用（提示性确认） |

UI：站点详情新增「缓存」Tab：顶部一键清全站（输入站点名确认）、清 URL / 前缀 / Host / Tag 多行输入框（自动 trim、去空行、URL 合法性校验、实时统计条数）、缓存模式 `cache_level`（`off`/`basic`/`simplified`/`aggressive`）与浏览器 TTL（`browser_cache_ttl`）读取与保存。

## 1.2 Rulesets 规则引擎（核心）

### 1.2.1 接口契约

- 站点级列表：`GET /zones/{zone_id}/rulesets`（列出所有 ruleset，含 `phase`、`kind`、`version`、`rules` 摘要）。
- 按阶段取入口规则集（不存在时 CF 返回 404，创建走 `POST /zones/{zone_id}/rulesets` body `{ name, kind: 'zone', phase }`）：
  `GET /zones/{zone_id}/rulesets/phases/{phase}/entrypoint`（部分版本可用；通用回退为列出 rulesets 按 `phase` + `kind` 过滤再 `GET /zones/{zone_id}/rulesets/{ruleset_id}`）。
- 账户级规则集路径前缀 `/accounts/{account_id}/rulesets`（Bulk Redirects 与账户级 Lists/自定义规则入口在这里）。
- **整表规则写入**：`PUT /zones/{zone_id}/rulesets/{ruleset_id}`（body `{ name, description, rules: [...] }`，全量替换 `rules`）。
- **单条规则原子操作**（优先使用，避免整表并发覆盖）：
  - 新增/更新：`POST` 或 `PATCH /zones/{zone_id}/rulesets/{ruleset_id}/rules`（body 单条 rule；数组批量规则用 PUT rules 列表接口，以官方 OpenAPI 路径核对后封装一个 `mutateRulesetRules` 适配器）。
  - 调整顺序：接口支持 `?before={rule_id}` 查询参数插入到指定位置之前；不传则追加末尾。界面「上移/下移」计算目标前一条 rule ID 传入 `before`。
  - 删除单条：`DELETE /zones/{zone_id}/rulesets/{ruleset_id}/rules/{rule_id}`。
- 每次修改前先 GET 当前 ruleset，比较 `version` 与本地快照，不一致抛 `DeckError.conflict()`（提示「规则已被他人修改，请刷新」）；写后 GET 回读并返回最新 ruleset。

### 1.2.2 首期覆盖的 phase 与字段

| 功能 | `phase` | `action` | 关键参数结构与约束 |
| --- | --- | --- | --- |
| Single Redirects | `http_request_redirect` | `redirect` | `action_parameters`: `{ from_value: { status_code: 301\|302\|307\|308, target_url: { value?: string, expression?: string }, preserve_query_string?: boolean } }`（`target_url.value` 与 `expression` 二选一） |
| Transform Rules（修改请求头） | `http_request_late_transform` | `rewrite`（改 URI）或 `set_header`/`remove_header` | 请求头：`action_parameters.headers` 对象，key 为小写 header 名，value `{ operation: 'set'\|'add'\|'remove', value?: string, expression?: string }`；URI 重写用 `action: 'rewrite'`，`action_parameters.uri.path/value`、`query` 按官方 Transform 参数模型核对后实现 |
| Cache Rules | `http_request_cache_settings` | `set_cache_settings` | `action_parameters`: `{ cache: boolean, edge_ttl?: { mode: 'respect_origin'\|'override_origin'\|'bypass_cache', default?: number, status_code_ttl?: [{status_code, value}] }, browser_ttl?: { mode, default? }, cache_key?: { custom_key?, headers?, cookie?, query_string? }, serve_stale?: { disable_stale_while_updating? } }` —— 字段多，采用「常用字段表单 + JSON 合并编辑器」双层 |
| Origin Rules | `http_request_origin` | `route` | `action_parameters`: `{ overrides: { origin?: { host?: string, port?: number, resolved_ip?: string }, host_header?: string, sni?: { value?: string, mode?: string } } }`（`origin` 和 `overrides.origin` 结构以官方 OpenAPI `origin_rule` schema 复核） |
| Configuration Rules | `http_config_settings` | `set_config` | `action_parameters`: `{ ssl?: string, security_level?: string, min_tls_version?: string, opportunistic_encryption?: string, automatic_https_rewrites?: string, brotli?: string }` |
| Compression Rules | `http_response_compression` | `compress_response` | `action_parameters`: `{ algorithms: [{ name: 'brotli'\|'zstd'\|'gzip'\|'default' }] }`（非支持套餐降级只读） |

### 1.2.3 规则列表编辑器通用交互

- 统一 `RuleRow`：启用开关（`enabled`）、名称（`description` 或 `ref`）、优先级（列表顺序，拖拽或上移/下移按钮触发 `before` 重排）、匹配摘要（Expression 原文 + 悬停 Tooltip 完整显示）、动作摘要（如「301 → https://...」）、编辑/复制（生成新 `ref`）/删除按钮。
- 高级批量编辑：JSON 编辑器视图与表单视图共享同一份规范化状态；JSON 解析失败仅标红不丢失原文；保存前用 `buildRulesetPayload(rules)` 剥离只读字段（`id`、`version`、`last_updated`）但保留用户自定义 `ref`（若用户填了 `ref` 则校验唯一且 `^[A-Za-z0-9_]{1,64}$`）。

## 1.3 WAF：自定义规则、速率限制与托管规则集

### 1.3.1 WAF 自定义规则（`http_request_firewall_custom`）

`action` 取值与参数映射：
- `block`：`action_parameters: { response: { status_code: number, content_type?: 'text/plain'\|'application/json'\|'text/html', content?: string } }`（可选自定义拦截响应，默认不填让 CF 用默认页）。
- `challenge`、`js_challenge`、`managed_challenge`：交互挑战类型；Enterprise 且开了 Bot Management 的账号支持更多动作，未支持动作置灰并提示套餐/权限原因。
- `skip`：`action_parameters: { phases?: string[], products?: string[], rules?: Record<string, string[]>, rulesets?: string[] }`（跳过指定 phase、产品如 rateLimit / waf / securityLevel / bic / hot / ubi / zscaler / av / ahma 等枚举来自官方 schema；子规则跳过选择器嵌套深，UI 做已选跳过项 tag 列表 + 高级 JSON 入口，提供常用模板「跳过自家 API 静态白名单路径」）。
- `log`（仅 Enterprise 特定能力）及其他新动作：允许 JSON 编辑但不放在默认快捷下拉中。

### 1.3.2 Rate Limiting Rules（`http_ratelimit`）

`action`: `block` | `managed_challenge` | `challenge` | `js_challenge` | `log`（部分）或 `redirect`（视版本）。`action_parameters` 包含 `ratelimit` 对象：
- `characteristics`: 计数维度数组（`["cf.colo.id", "ip.src"]` 默认，或 `ip.src`、`http.request.headers["..."]`、`cf.unique_visitor_id`、`cookie` 等 —— 常用下拉给 `IP`、`IP + Colo`、自定义 header/cookie 高级 JSON）。
- `period`: 统计窗口秒数（如 10/60/300，下拉常用值 + 自定义整数）。
- `requests` / `requests_per_period`（按官方当前 schema 字段名复核）：窗口内最大请求数。
- `mitigation_timeout`: 处罚持续秒数（0 表示按 period）。
- `counting_expression`（可选独立计数表达式）与 `mitigation_expression`（可选独立触发表达式）若支持则放高级折叠区。
- 校验：`characteristics` 非空、`period > 0`、`requests >= 1`、`mitigation_timeout >= period` 或 0（按官方约束测试）。

### 1.3.3 托管 WAF 规则集（`http_request_firewall_managed`）

- 接口辅助：除 phase entrypoint 外，读取 `GET /zones/{zone_id}/rulesets` 中 `kind === 'managed'` 的可部署规则集；官方亦提供托管规则集详情列表接口用于展示规则总数与分类（Cloudflare Managed Ruleset、Cloudflare OWASP Core Ruleset 等）。
- 部署规则：`action: 'execute'`，`action_parameters`：
  - `id`: 托管 ruleset ID。
  - `version`: 可选固定版本（默认 latest）。
  - `ruleset_override` / `rules_override`：按 tag 或 rule ID 覆盖动作为 `enabled`/`disabled`/`block`/`challenge`/`log` 等；常用模板为「仅拦截高危规则（Severity: critical/high）」「全部先 Log 观察再切换 Block」。
  - 例外：`action_parameters.overrides` 结构以官方 `execute` 参数 schema 复核。
- 界面不做手写 ID 魔法：托管规则集和 tag 下拉从官方返回列表生成；提供「全部 Log 观察」和「一键部署默认拦截」预设按钮，部署前确认弹窗展示影响范围。

## 1.4 旧版 Page Rules 与 IP Access Rules

### 1.4.1 Page Rules（兼容老站）

- 接口：`GET/POST /zones/{zone_id}/pagerules`、`GET/PUT/PATCH/DELETE /zones/{zone_id}/pagerules/{id}`。
- 字段：`targets: [{ target: 'url', constraint: { operator: 'matches', value } }]`、`priority`（整数优先级，低数字优先）、`status`（`active`/`disabled`）、`actions: [{ id: 'cache_level'|'forwarding_url'|'ssl'|'cache_ttl'|..., value }]`。
- UI 优先推荐新 Rulesets 页面，在 Page Rules 顶部提示「旧版兼容入口，新项目建议用 Rulesets」；动作编辑提供 `forwarding_url`（URL + status_code 301/302）和常用字符串动作下拉 + 其他动作 JSON。

### 1.4.2 IP Access Rules（IP / CIDR / ASN / 国家封禁放行）

- 站点级：`GET/POST /zones/{zone_id}/firewall/access_rules/rules`、`DELETE/PATCH /zones/{zone_id}/firewall/access_rules/rules/{rule_id}`。
- 账户级：`GET/POST /accounts/{account_id}/firewall/access_rules/rules` 同构。
- body：`{ mode: 'block'|'challenge'|'whitelist'|'js_challenge'|'managed_challenge' (按支持枚举), configuration: { target: 'ip'|'ip_range'|'asn'|'country', value: string }, notes?: string, paused?: boolean }`（`target` 的精确枚举按官方 API 复核，`asn` 值常为 `AS13335` 或数字，统一规范化并校验格式）。
- 批量导入：文本框粘贴 IP/CIDR/国家码/ASN 每行一个，并发限制 5 批量创建，汇总成功/失败列表，失败项可一键重试。
- 列表过滤 `mode` / `notes` / 关键字，分页使用 `result_info`；删除只需点击确认（规则 ID 不直观，确认弹窗展示目标值和 notes，而非要求输入哈希 ID —— 高危项仍可要求输入目标 IP）。

## 1.5 Bulk Redirects 与 Lists（补回原 Swift 版能力）

### 1.5.1 列表 CRUD 与异步批量操作

- 列表：`GET/POST /accounts/{account_id}/rules/lists`，`PUT/PATCH/DELETE /accounts/{account_id}/rules/lists/{list_id}`。字段 `{ name, kind: 'redirect'|'ip'|'asn'|'hostname', description }`。`kind` 创建后不可改。
- 条目：简单替换用 `POST /accounts/{account_id}/rules/lists/{list_id}/items`（追加/覆盖冲突）与 `PUT .../items`（替换整表，返回异步 job `operation_id`）。
- **异步批量操作**（大批量 CSV 导入关键）：
  - 官方返回 `{ operation_id }`（或 `id`，适配器统一提取）后轮询 `GET /accounts/{account_id}/rules/lists/bulk_operations/{operation_id}` 直至 `status` 为 `completed` / `success` 或 `failed`（状态枚举按官方复核）。
  - 前端轮询间隔从 500ms 指数退避到 3000ms，总超时 3 分钟，超时提示「任务可能仍在云端执行，可稍后刷新列表核对」，禁止重复提交。
- CSV 导入格式：redirect 列表支持 `source,target[,status]`（导出 URL 支持 301/302/307/308）；ip 列表支持 `ip_range[,comment]`。解析器放 `src/shared/lists.ts`，单测覆盖引号转义、CRLF、空行、BOM 头、错误行定位行号。

### 1.5.2 Bulk Redirect Rules（账户级 phase `http_request_redirect`）

- 列表内容通过规则参数引用：读取某 redirect 列表条目并生成重定向规则（Bulk Redirect 在 CF 的规则形态为引用列表 key 的条目或账户 ruleset 中的动态重定向，字段如 `redirect_name`、`entry_value`、`inclusion`、`redirect_url`、`redirect_status_code`、`preserve_query_string`、`include_subdomains`、`subpath_matching`、`preserve_path_suffix` —— **实现前必须用官方 Bulk Redirect API schema 核对真实 payload**，早期 Bulk Redirect 接口与新版 rulesets 接口存在演进差异，两种形态若并存则优先官方现行推荐入口并在代码注释写明 schema 版本）。
- 界面提供「单条快速重定向（跳去 Single Redirects 规则表单）」和「批量列表重定向」两个入口，避免用户混淆普通 301 与列表匹配重定向。

## 1.6 Expression 条件构造器接入点（本模块强依赖）

- 本模块所有规则都引用 `expression: string`。详细 AST 规范见 [08 文档](./08-ux-components-permissions-and-non-goals.md)，01 落地时 Expression Builder 必须先交付最小可用版（支持 `eq`、`ne`、`contains`、`starts_with`、`ends_with`、`matches`、`in`、`wildcard`、IP 范围、括号、and/or 组合）。
- 提供「表达式语法」只读参考抽屉（常用字段：`http.host`、`http.request.uri`、`http.request.uri.path`、`http.request.method`、`http.request.uri.query`、`ip.src`、`http.user_agent`、`http.cookie`、国家 `ip.geoip.country`），表达式非法或未闭合括号禁止保存并精确报列号。

## 1.7 测试与 Demo 验收用例

- `src/shared/rulesets.test.ts` 对应 Vitest 单测（文件放 `tests/rulesets.test.ts`）：规则 `ref` 唯一性、301/302/307/308 枚举校验、静态 URL 与动态表达式互斥、rate limit 参数边界、重定向 status 限制、列表 CSV BOM/CRLF 解析与错误行报告。
- 服务层测试：PUT 整表前检测 `version` 冲突抛 conflict；单条上移传正确 `before`；Bulk 操作轮询遇到 `failed` 终止且不重复 POST。
- Demo 模式：`demo.ts` 预置 2 条 Redirect Rules、2 条 WAF Custom（block 与 skip）、1 个 redirect List（8 个条目）和模拟异步 bulk job（轮询 3 次后完成）。冒烟脚本新增 `rulesets` 页面渲染断言。

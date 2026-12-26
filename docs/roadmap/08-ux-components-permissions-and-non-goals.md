# 08 · 共享组件规范、权限模型扩展、ActionMap 蓝图与非目标红线

目标版本：**贯穿 v0.2.0–v0.4.5 全部里程碑**。本文档定义跨模块复用的底层组件与规则，避免每个业务模块各自发明一套表单导致不一致和覆盖事故。

## 8.1 可视化 Expression 条件构造器（Rulesets/WAF/Gateway 共用）

### 8.1.1 AST 结构（`src/shared/expression.ts`，纯 TS 无 Node/Electron 依赖）

```ts
export type ExprNode =
  | { kind: 'and' | 'or'; children: ExprNode[] }
  | { kind: 'not'; child: ExprNode }
  | { kind: 'comparison'; field: string; op: OperatorId; value: string | string[] | number | boolean; negated?: boolean };

export interface FieldDef {
  id: string;                // 例如 'http.request.uri.path'
  labelZh: string;
  valueType: 'string' | 'ip' | 'int' | 'bool' | 'list';
  operators: OperatorId[];   // 该字段允许的操作符子集
  group: string;             // '请求' | '来源与地理' | 'HTTP 头' | 'SSL/TLS' | 'Cloudflare 属性'
}
```

`OperatorId` 枚举：`eq` (`eq` / `!=` 由 `negated` 或独立 op 表达)、`ne`、`contains`、`starts_with`、`ends_with`、`wildcard`、`strict_wildcard`、`matches`（正则）、`in`（列表成员）。序列化符号映射统一放在常量表：
- `eq → 'eq'`、`ne → 'ne'`、`contains → 'contains'`、`starts_with → 'starts_with'`、`ends_with → 'ends_with'`、`wildcard → 'wildcard'`、`strict_wildcard → 'strict wildcard'`（语法空格关键字以官方 Rules Language 文档为准，测试断言字符串一致）、`matches → 'matches'`、`in → 'in'`。

### 8.1.2 序列化规则（AST → `expression` 字符串）

- 叶子节点：`` `${negated ? 'not ' : ''}${field} ${opSymbol} ${literal}` ``。
  - 字符串字面量：双引号包裹，内部 `\` 转义为 `\\`，`"` 转义为 `\"`，**拒绝包含换行符 `\r\n` 或 NUL 字符**（抛 DeckError，防止破坏规则表达式语法）。
  - 数字：有限非负整数或小数直接 `String(v)`（禁止 `NaN`/`Infinity`）。
  - IP 字面量：校验合法 IPv4/CIDR 或 IPv6，不加引号（如 `ip.src in { 192.0.2.0/24 203.0.113.5 }` —— `in` 集合用大括号 `{ a b }` 包裹空格分隔的字面量列表，字符串列表项各自带双引号，如 `http.host in {"a.com" "b.com"}`；以官方规则语言集合语法复核）。
  - bool：直接 `true` / `false`（无比较值操作如 `ssl` 字段支持 `{ field: 'ssl', op: 'eq', value: true }` 或特殊裸布尔字段序列化 —— 以官方字段是否支持裸布尔为准）。
- 组合节点：
  - `and` / `or` 子节点 ≥1，子项非空；长度 >1 时用 `and`/`or` 小写关键字连接。
  - 嵌套优先级：严格在**逻辑运算符不同的子节点外层**包圆括号（子节点包含不同逻辑运算符或 `not` 时加括号，如 `(a or b) and c`；`not` 节点包 `not (child)`），宁可多包一层正确括号也不要少包括号改变求值优先级。空 `children` 数组禁止序列化（校验报错）。

### 8.1.3 反向解析器（`parseExpression(source: string): ExprNode`，保证 round-trip）

- 手写递归下降解析器（tokenizer + Pratt/优先级下降解析），不用正则替换粗暴拆字符串（带引号字符串里含 `and`/`or` 会拆错！Tokenizer 规则：跳过空白，识别双引号字符串含 `\"` 转义、花括号 `{...}` 集合块、括号、`!`、`&&`、`||`、`and`、`or`、`not` 关键字、标识符（含 `.`、`[`、`]`、`"` 索引路径）以及运算符词）。
- 优先级：`or`（1）< `and`（2）< `not`（3）< 比较运算。支持 `!` 前缀、逻辑关键字大小写混合时统一规范化为小写输出。
- 容错策略：遇到解析器**无法识别的高级语法**（如 `any(http.request.headers.values[*] contains "...")` 数组推导或函数调用 `lower(...)`），返回 `{ fallbackRaw: source }` 标记并在 UI 显示「高级原始表达式」模式：完整保留原文不被修改，只有当用户手动在简单模式下修改时才提示「切换到表单编辑会将复杂表达式转换为结构化条件，未识别的子句会丢失，请先确认」，默认**不丢子句**（这是铁律）。
- 必备测试向量（round-trip 字符串相等或 AST 深度相等）：
  - `http.host eq "example.com" and (http.request.uri.path starts_with "/api" or ip.src in {192.0.2.0/24 198.51.100.0/24})`
  - 字符串内嵌 `and`：`http.request.uri.path eq "/and/or"` 不能被拆成逻辑符。
  - 转义引号与反斜杠：`http.user_agent contains "a\"b\\c"`。
  - 未闭合引号、空括号 `()`、`and and` 连续运算符、超出 64 层嵌套括号（防栈溢出 DoS，tokenizer/parser 设置最大嵌套深度 64）全部抛出带 position 偏移的错误。

### 8.1.4 三套字段目录（Field Catalog）

1. `ZONE_FIELDS`（Rulesets / WAF / Redirect / Cache / Transform 用）：分组包含
   - 请求 URI/方法/协议：`http.request.uri`、`http.request.uri.path`、`http.request.uri.path.extension`（如有）、`http.request.uri.query`、`http.request.method`、`http.request.uri.scheme`、`http.request.full_uri`
   - 主机与客户端：`http.host`、`ip.src`、`ip.src.asnum`（ASN 整数）、`ip.src.continent`、`ip.geoip.country`（ISO 国家码下拉选项带中文国家名表 —— 纯静态常量表 ISO 3166-1 alpha-2 常用 249 个国家码）、`http.request.headers`（动态输入 header 名生成 `http.request.headers["x-..."]` 的字段模板）
   - 客户端特征：`http.user_agent`、`http.cookie` / 指定 cookie `http.request.cookies["name"]`（若官方支持该索引语法）、`http.referer`
   - SSL/TLS：`ssl`（bool）、`http.protocol`（如 HTTP/2、HTTP/3）
2. `ZERO_TRUST_FIELDS`（Gateway traffic 用）：`any.dns.query`、`dns.query.type`（如 A/AAAA/MX，以官方 Gateway 字段目录复核）、`http.request.host`、`http.request.uri`、`net.src.ip`、`identity` 属性（`identity.email`、`identity.groups` 等以官方 Identity 字段 schema 为准）等独立命名空间，**不与 ZONE_FIELDS 混表**。
3. `ACCESS` 不用 expression 字符串而用 Access Condition 对象数组（见 8.2）。

UI 布局：行式条件卡片（左 `[字段 Select]` `[操作符 Select]` `[值输入/集合多值 chip 输入/正则输入]` 右删除按钮），卡片下方「+ 添加 AND 条件」「+ 添加 OR 组（展开二级缩进容器代表括号组）」，顶部实时展示等宽字体的表达式预览字符串（只读，可复制）与「原始文本编辑」切换按钮。值输入支持国家码下拉（带搜索）和常见状态码/方法下拉。

## 8.2 Access 条件树与 Tunnel Ingress 表格编辑器

### 8.2.1 Access Matcher Builder（复用于 Apps / Policies / Groups）

- 输入输出：三列表 `{ include: Condition[], exclude: Condition[], require: Condition[] }`（增删按钮和「全选 (everyone)」「空」快捷模板）。
- 渲染：三列并排（宽屏）或纵向分块（窄屏自动 1 列）：「包含 (任一匹配 Include)」「排除 (Exclude)」「要求 (必须同时满足 Require)」，列底部提示 OR/AND 逻辑说明（Include 项之间为 OR、Require 为 AND 强制条件，以 CF Access 官方逻辑说明文案复核）。
- 每个 Condition 卡片顶部是类型 Select（email / email_domain / ip / country / group / everyone / service_token / any_valid_service_token / authentication_method / device_posture 等），下方是对应值输入控件，底部折叠「编辑原始 JSON 条件对象」保证未知字段不丢（同 Expression fallbackRaw 策略）。

### 8.2.2 Tunnel Ingress 结构化表格

- 数据模型：`config.ingress` 数组，每项 `{ hostname?: string, path?: string, service: string, originRequest?: Record<string, unknown> }`，**最后一项必须是 catch-all（无 `hostname` 且 `service` 为 `http_status:404` 等兜底服务）**。
- 表格行：拖拽或上下移动按钮调整 ingress 顺序（顺序即优先级！重排前禁止把无 hostname 的非末行提前而不警告 —— 若用户把 catch-all 移到中间弹警告「后续规则将不再被匹配」）、hostname 输入（域名正则校验支持通配 `*.example.com`）、path 过滤输入（可选，必须以 `/` 开头）、service 下拉快捷（`http://`、`https://`、`ssh://`、`rdp://`、`smb://`、`http_status:404` 前缀辅助）+ 端口/地址文本框。
- `originRequest` 常用开关在展开面板提供（不影响未展开的未知键）：`noTLSVerify`（跳过源站证书校验，显示风险警告）、`connectTimeout`（秒）、`noHappyEyeballs`、`keepAliveTimeout`（秒）、`httpHostHeader`、`originServerName`（SNI）、`proxyType`、`disableChunkedEncoding`。修改逻辑为 `{ ...row, originRequest: { ...oldOriginRequest, ...formValues } }`，值为空/默认时删除对应键而不是写 `""`。
- 保存流程（`tunnel:saveConfig` 增强）：先 GET 当前 configurations，比对传入 `expected`（若提供且与当前 `version` 或 config JSON 不一致抛 conflict），保留旧 `config` 里除 `ingress` 外的其它顶层配置（如 `warp-routing`），合并后 PUT `{ config: mergedConfig }`，写后 GET 回读核对 ingress 数组长度与每条 service。

## 8.3 通用防覆盖合并与 `ApiRequestOptions` 扩展

### 8.3.1 `ApiRequestOptions.headers` 白名单

为满足 R2 `cf-r2-storage-class`、S3 `x-amz-copy-source` / `if-match` 等 header 需求，在 `src/shared/client.ts` 给 `ApiRequestOptions` 增加 `headers?: Record<string, string>`。`api.ts` 中采用**严格键白名单**（大小写不敏感比对，值必须是可打印 ASCII 且不含 `\r\n`）：
允许：`cf-r2-storage-class`、`if-match`、`if-none-match`、`x-amz-copy-source`、`x-amz-metadata-directive`、`content-type`（仍默认走 `contentType` 参数）、`cache-control`、`content-disposition`（内容含中文时 encode 处理或 RFC 5987）。
拒绝一切不在白名单的键，尤其是 `authorization`、`cookie`、`host`、`origin`、`referer`。错误信息脱敏逻辑除了密钥还要把 `x-amz-copy-source` 中的敏感路径信息长度截断。

### 8.3.2 `readOnlyPost` 与 `credentialOverride` 安全边界汇总

- `readOnlyPost`：默认 false；`api.ts` 仅接受内置正则白名单 path 且 body 校验函数通过时放行，不暴露给 IPC。
- `credentialOverride`：仅内部专用短期令牌服务（如 Workers Static Assets session JWT）使用；`api.ts` 检查目标 URL origin 精确等于官方指定 origin（如 `https://api.cloudflare.com`），且把 override token 加入 `extraSecrets` 脱敏列表，绝不写入错误堆栈或返回给渲染进程。

### 8.3.3 通用 PUT 合并工具（防局部表单清空配置）

在 `src/main/services/mergeUpdate.ts` 实现 `safePutMerge(api, path, patch, buildMerged)` 纯函数/助手：
1. 先 `GET path` 拿 `current`；若调用方带 `expected` 快照，对比关键字段（`version`、`modified_at`、`updated_at` 或 JSON 规范化哈希）不一致抛 `DeckError.conflict()`。
2. 计算 `merged = mergeDefined(current, patch)`：深合并普通对象、数组默认整体替换（除非调用方自定义合并函数，如 `env_vars` 按键合并、`null` 表示删除）、**绝不合并 `undefined`**（JS 的 undefined 键在 JSON.stringify 会丢，深合并时跳过 undefined 键而保留 null 的显式删除语义）。
3. `PUT path` body 为 `merged`（去除已知只读键列表由调用方传入，如 `id`、`created_on`、`account`、`zone_id` —— 注意有些 API PUT 要求保留 `id` 则保留 id，调用方指定剔除清单，默认剔除 `created_on`/`updated_on`/`modified_on`）。
4. 写后 GET 回读，对 `patch` 提交的键逐个做子集匹配校验（与现有 `Resources.swift` 的 `matches` 逻辑一致），返回 `{ row, notice? }`。`resource:save` 中 `update: 'PUT'` 且用户编辑的是部分预设字段表单（如 `accessApps`、`accessPolicies`、Tunnel `accessApps`）默认改走此合并助手；明确勾选「全量替换 JSON」高级模式的请求则直接 PUT 并弹「将用此 JSON 完全替换原对象全部字段」警告。现有 `resource:save` 的 PUT 行为升级后写单元测试覆盖「编辑名称不丢失策略和回调地址配置」。

## 8.4 跨产品多 Token 局部 403 的可视化引导

- 多产品聚合响应统一附带可选字段 `partialErrors?: { product: Product, message: string, status?: number, endpointHint: string }[]`。`overview:get`、后续 `analytics:overview`、跨 zone 搜索 `dns:search`（记录未授权被跳过的 zone 数量）、`email:overview`（`addressError`）统一改用此结构（向后兼容原有 `warnings: string[]` 字段同时填充）。
- 前端全局封装一个 `<PartialErrorsPanel errors={partialErrors} onFix={(product) => ...} />`：列出每个失败的模块图标、产品名、错误原因（401=Token 无效/过期、403=Token 权限组或资源范围不足）、建议动作按钮「为 <产品> 配置专用 Token」—— 点击直接跳转 `settings` 并预打开当前账户编辑弹窗定位到 Token 列表区（通过 App 传 `navTarget` 已有的机制扩展 `navTarget: { openAccountEditor?: boolean }`）。
- 只读 Token 上隐藏写按钮还是禁用并提示？沿用「禁用 + 鼠标悬停 title 显示原因」，同时在页面右上角显示全局「只读模式」小徽标（当 `defToken.writes === false` 时显示），让用户一眼明白为何不能点保存。

## 8.5 `Product` 枚举扩展与映射总表

在 `src/shared/types.ts` 的 `Product` 联合类型和 `PRODUCTS` 数组中扩充下列项（`Token` 的 `products` 数组自动支持）。权限组下拉始终走 `token:permissionGroups` 动态接口筛选。

| 新 `Product` key | 显示 Label | 对应官方 API 范围 | 权限组参考名称（动态下拉筛选关键字） |
| --- | --- | --- | --- |
| `cache` | `Cache Purge`（或并入 `domains`，单独拆更便于最小授权） | `/zones/{id}/purge_cache`、缓存设置 | `Cache Purge`、`Zone Settings` |
| `rulesets` | `Rulesets & Redirects` | zone/account rulesets 与 phase 入口 | `Rulesets`、`Zone WAF`、`Account Rulesets`（动态筛选） |
| `waf` | `WAF & Rate Limit` | 自定义 WAF、限速、Managed WAF、Page Rules | `WAF`、`Firewall`、`Zone WAF` |
| `firewallRules` | `IP Access Rules` | `/firewall/access_rules/rules` | `Firewall` / `Access Rules` |
| `redirects` | `Bulk Redirects & Lists`（已有 key 补实现） | `/rules/lists`、账户 redirect ruleset | `Filter Lists`、`List`、`Redirect` |
| `sslCerts` | `Origin CA / Custom SSL`（可并入 `domains`，独立便于单 Token 签发源站证书） | `/certificates` Origin CA、`/custom_certificates`、`/ssl/certificate_packs` | `SSL and Certificates` |
| `kv` | `Workers KV` | `/storage/kv/namespaces` | `Workers KV Storage` |
| `d1` | `D1 Database` | `/d1/database` | `D1` |
| `queues` | `Queues` | `/queues` | `Queues` |
| `hyperdrive` | `Hyperdrive` | `/hyperdrive/configs` | `Hyperdrive` |
| `vectorize` | `Vectorize` | `/vectorize/v2/indexes` | `Vectorize` |
| `workflows` | `Workflows` | `/workflows` | `Workflows` |
| `analytics` | `Analytics & Logs` | `/graphql`、`/logpush`、`/audit_logs` | `Account Analytics`、`Zone Analytics`、`Logs`、`Logpush`、`Audit Logs` |
| `loadBalancing` | `Load Balancing` | `/load_balancers` | `Load Balancing` |
| `healthChecks` | `Health Checks` | `/healthchecks` | `Health Checks` |
| `zeroTrust` | `Zero Trust Gateway` | `/gateway/rules`、`/gateway/locations`、`/devices` | `Zero Trust`、`Gateway`、`Devices` |
| `accessGroups` | `Access Groups & IdP`（或并入 `access`） | `/access/groups`、`/access/identity_providers`、`/access/certificates` | `Access:` 前缀 |
| `members` | `Account Members` | `/members`、`/roles` | `Membership`、`Account Settings`、`Members` |
| `alerts` | `Notifications` | `/alerting/v3` | `Notifications` / `Alerting` |
| `urlScanner` | `URL Scanner` | `/urlscanner/v2/scan` | `URL Scanner` |
| `stream` | `Stream Video` | `/stream` | `Stream` |
| `images` | `Images` | `/images/v1` | `Images` |
| `autorag` | `AutoRAG / AI Search`（推理部分可共用 `inference`） | `/autorag/...` | `AutoRAG` / `AI Search` |

实现规范：`services` 中通过产品路径映射表 `PRODUCT_BY_RESOURCE` 和 helper `apiForProductPath` 找到对应产品，避免手写 URL 时拿错 Token 产品（例如 `/access/service_tokens` 要继续用 `access`；`/members` 用 `members`）。所有新 Product 必须在 `demoAccountView` 的默认 `allFeatures: true` 下自动覆盖。

## 8.6 IPC ActionMap 命名蓝图（后续各版本添加时照此命名，避免歧义）

| 模块 | 计划新增 Action 键（输入→输出按 `src/shared/actions.ts` 的 `Pair<I, O>` 扩展） |
| --- | --- |
| Purge / Cache | `cache:purge`（`{ zoneId, mode: 'everything'\|'urls'\|'prefixes'\|'tags'\|'hosts', values?: string[] }` → `{ result: Row, batches: number }`）、`cache:settings`（GET 缓存相关设置）、`cache:saveSetting`（PATCH） |
| Rulesets | `ruleset:list`（`{ zoneId?: string, accountLevel?: boolean, phase?: string }`）、`ruleset:get`（`{ scope: 'zone'\|'account', zoneId?, rulesetId }`）、`ruleset:saveEntrypoint`（整表替换带 expectedVersion）、`ruleset:ruleMutate`（`{ op: 'add'\|'update'\|'delete'\|'move', scope, zoneId?, rulesetId, rule?, ruleId?, beforeRuleId? }`）、`pageRules:list/save/delete`（旧版）、`ipRules:list/save/delete`（zone/account 作用域）、`lists:list/save/delete`、`lists:itemsList/replace`、`lists:bulkStatus`（轮询由主进程或前端轮询 action 执行） |
| SSL / Cert / DNSSEC / Email | `ssl:settingsList`（一次拉 `/settings` 过滤常用项）、`ssl:updateSettings`（批量 items 或单键，做白名单校验）、`ssl:universalSet`、origin CA 专用 `originCa:create`（`{ zoneId, hostnames, requestType, validity }` 或在主进程生成 CSR 的选项）、`originCa:revoke`（带 cert PEM 与确认）、`dnssec:get/set`、`r2:corsGet/save`、`r2:lifecycleGet/save`、`r2:managedGet/set`、`s3:copy`、`s3:headMeta`、`s3:abortMultipart`、`s3:listMultipart`、`s3:uploadLarge`（主进程内部多步骤分片上传 action，带任务进度推送或单 invoke 完成后返回 + 支持取消 ID —— 大文件上传推荐 task ID + 状态轮询 action 避免长 invoke 无法取消：`s3:multipartStart/status/cancel`）、`email:addressesSave/delete` |
| 数据面 KV/D1/Queue 等 | `kv:namespaces/save/delete/keys/valuesGet/valuesPut/valuesDelete/bulkDelete`、`d1:list/save/delete/query/raw`（query 与 raw 分离使权限语义清晰）、`queue:list/save/delete/consumersSave/consumersDelete/push/pull`、`hd:list/save/delete`、`vz:list/save/delete/query/upsert/deleteVectors/metaIndex`、`wf:list/instances/trigger/action/logs`、`do:listNamespaces` |
| Workers / Pages 发布 | `worker:uploadV2`（支持 `modules: { name, content, contentType }[]`、`bindings`、`options: { compatibilityDate, flags, placement, limits, observability, deploy: boolean }` —— 内部封装本文档及 [04 文档 4.1 节](./04-workers-bindings-static-assets-pages-direct-upload.md) 的安全合并规则）、`dialog:pickFiles`、`dialog:pickDirectory`、`worker:assetsScan`（扫描目录生成文件清单摘要）、`worker:assetsPublish`（taskId 状态查询 `worker:taskStatus` 与取消 `worker:taskCancel`）、`pages:directUpload`（`{ projectName, branch, directoryPath }` 走后台任务 + `pages:taskStatus`/`cancel`）、`pages:secretsSave/delete` |
| 分析 / Tail / Logpush / Audit | `analytics:query`（`{ datasetKey, zoneIds?, from, to, filters?, groupBy? }` —— 服务端根据 datasetKey 从冻结查询模板拼 GraphQL，**不接受前端传任意 GraphQL query 字符串**，防止把 `api:request` 变成任意查询后门）、`tail:start`（`{ scriptName }` → `{ sessionId }`）、`tail:stop`（`{ sessionId }`）、`logpush:datasets/fields/jobs/save/delete`、`logpush:challengeStart/complete`、`audit:list` |
| LB / ZT / 治理 | `lb:pools/monitors/instances`（走通用 resource 扩展 ResourceKind 或专用 action 二选一，复杂校验用专用 action）、`gw:rulesList/save/delete/reorder`、`gw:locationsList/save`、`devices:list/policyGet/policySave`、`access:groupsList/save/delete`、`access:authLogs/accessLogs`、`members:list/roles/invite/update/delete`、`alerts:types/policies/save/delete`、`urlscan:submit/status` |

## 8.7 安全红线与明确非目标（永不或慎重开启写入口）

1. **永不提供扣费购买/自动续费/订阅升降级写按钮**：
   - 不实现 `POST /accounts/{id}/subscriptions`、套餐变更 `PATCH subscriptions/{id}`、域名注册下单 `POST .../registrar/registrations`（购买域名扣费）或域名转移 `PUT .../transfer`（转移锁/授权码泄露风险）、取消订阅/删除账户等接口。
   - Registrar 页只展示域名列表、到期倒计时与 `auto_renew` 查看（修改 `auto_renew` 开关属于影响未来扣费的写操作：若要开放，必须单独弹红色确认「开启/关闭自动续费可能产生扣费或域名过期丢失」并要求输入完整域名；默认建议首期只读或单独开关确认，绝不批量自动开启）。
   - Billing 相关跳转只通过 `shell.openExternal` 打开 `https://dash.cloudflare.com/<32hex accountID>` 官方固定域链接（不做任意 URL 拼接跳转）。
2. **凭证与隐私保护底线**：
   - 不实现「导出全部账户 Token 明文 JSON 文件」功能。导出/导入工作区配置时默认**不导出 Token 密钥明文**（仅导出 label、accountID、产品配置与代理配置，接收方导入后补填密钥），若未来用户明确要求加密备份完整工作区，需独立强密码二次加密 ZIP 且默认关闭。
   - 私钥、Origin CA 私钥、IdP client_secret、R2 S3 secret、Gateway BYOK key 绝不写入 console.log、错误 toast 原文、崩溃报告或测试 fixture 快照。
   - 剪贴板敏感内容（Token 密钥、streamKey）保持现有复制体验，不在后台自动读取剪贴板。
3. **SSRF 与协议白名单底线**：
   - 主进程外部 HTTP/WebSocket 请求严格走 `ApiClient`（固定官方 origin）或经过公网 IP 校验与禁止重定向的外部 URL 下载器（[07 文档 7.6 节](./07-ai-gateway-stream-images.md)）。绝不提供「自定义任意 base URL + 自动附带当前 Token」的接口，防止 Token 被重定向/劫持到第三方服务器。现有的自定义第三方 base（Headscale/Pangolin 等集成）不附加 Cloudflare API Token，只发该集成自己的 secret。
   - 渲染层 Markdown/模型输出/HTML 预览一律走 React 文本节点，严禁 `dangerouslySetInnerHTML` 渲染外部或模型返回内容；外链一律 `shell.openExternal` 且只允许 `https:`（`mailto:` 按需白名单）。
4. **网络与 VPN 接管边界**：
   - FlareDeck 只做 Cloudflare 配置面管理，**不接管用户操作系统 VPN/TUN 网络接口**，不自动配置系统代理（账户 appProxy 只作用于 FlareDeck 自身发出的 API 请求，不修改系统全局代理设置）。
5. **破坏性批量操作限制**：
   - 全账户删除 Worker/Pages 项目、批量删除 R2 对象（超过 100 个时）必须显示精确数量、总字节或名称预览列表，并输入确认短语。不提供「清空整个账户资源」一键按钮。

## 8.8 自动化测试与回归矩阵（每个里程碑必须跑）

| 层级 | 工具与位置 | 必测内容 |
| --- | --- | --- |
| 纯规则单测 | Vitest `tests/*.test.ts`（`src/shared` 与 `src/main/s3.ts`、`multipart.ts`、`expression.ts`） | 所有表单 payload 构建器、Expression AST 双向 round-trip、CSV/BOM 解析、CIDR 与 PEM 校验、SQL 只读 tokenizer、manifest 哈希官方测试向量、合并函数不丢键 |
| API 传输护栏 | `tests/api.test.ts` 扩展 | 新增 `headers` 白名单、`readOnlyPost` 白名单与只读 SQL 二次校验、`credentialOverride` 域名校验与脱敏、GraphQL partial error 与 429 退避 |
| 业务服务契约 | `tests/services-*.test.ts`（Fake `ApiClient` 内存路由） | 每个新 action 的成功路径、只读 `allowWrites=false` 拒绝写、409 版本冲突、分页游标、PUT 先 GET 合并不丢字段、写后回读不一致提示、异步 job 轮询终止条件 |
| 加密存储回归 | `tests/store.test.ts` | 新增 Product 枚举持久化往返、掩码脱敏、外部 seed 指纹幂等不受新 Product 影响 |
| Electron E2E 冒烟 | `scripts/smoke-electron.mjs` | 每新增一个导航页面就自动被 `aside button` 点击遍历覆盖（0 渲染异常、非空内容）；为每个新核心模块加 1–2 个 IPC 数据断言（如 KV 列表非空、`d1:query` 演示表返回行、Rulesets 列表返回规则）；Argus 样式规格断言（`styles.css` 圆角/字号/accent 变量）持续保持全绿 |
| 发版验收 | `.github/workflows/release.yml` 产出后手工/脚本验收 | 推送 `vX.Y.Z` 前确认本地 `npm run pack:win` 或 GitHub 构建成功；Release 非 draft；下载 Windows EXE（安装版+便携版）与 macOS DMG/ZIP 以及 SHA256SUMS；全部 SHA256 核对 OK；用官方发布的便携版 exe 运行 `scripts/smoke-electron.mjs <path>` 全绿。不覆盖已发布版本，发版流水线修复一律升级 patch 版本号发新标签。 |

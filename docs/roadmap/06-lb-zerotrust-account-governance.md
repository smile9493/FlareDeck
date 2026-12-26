# 06 · 负载均衡、Zero Trust Gateway、Access 高级与账户治理

目标版本：**v0.4.0**。`Product` 新增建议值：`loadBalancing`、`healthChecks`、`gateway`、`warp`（设备设置，可并入 `access` 或单独 `zeroTrust` 大产品下加二级权限映射）、`accessGroups`、`casbDlp`、`members`、`alerts`。多产品页（如成员页只调 1 个产品 API，LB 详情混合 Pools+Monitors 同属 `loadBalancing`）按页面归属产品取 Token。

## 6.1 负载均衡（Load Balancing）

路径前缀：账户级 `/accounts/{account_id}/load_balancers/...`。注意 Load Balancer 实例本身挂在 zone 下还是账户下需区分：Pools 和 Monitors 在账户级 `/accounts/{id}/load_balancers/pools` 与 `/monitors`；Load Balancer 配置实例在站点级 `/zones/{zone_id}/load_balancers`（这一点在 Cloudflare API 里是经典区别 —— Pools/Monitors 属于 account，LB 属于 zone；实现时 `product` 同属 `loadBalancing` 但 URL 前缀分别取 `api.root` 和 `/zones/{zoneId}`）。

| 子资源 | 接口 | 关键字段与编辑规则 |
| --- | --- | --- |
| Origin Pools（源站池） | `GET/POST /accounts/{id}/load_balancers/pools`，`PUT/PATCH/DELETE .../pools/{pool_id}`（建议用 PATCH 局部更新避免覆盖） | `{ name, origins: [{ name, address (IP 或域名), weight (0–1), enabled }], minimum_origins, enabled, notification_email?, monitor?: '<monitor_id>', virtual_network_id?, check_regions?: string[] }`。PUT 更新前先 GET 合并；`minimum_origins` 必须 ≤ origins.length；权重统一 UI 输入 0–100 百分比再转成 0–1 或按 API 期望范围复核（CF pool origin weight 常为 0–1 浮点） |
| Monitors（监控器） | `GET/POST /accounts/{id}/load_balancers/monitors`，`PUT/PATCH/DELETE .../monitors/{monitor_id}` | `{ type: 'http'\|'https'\|'tcp'\|'icmp'\|'http2'（按支持枚举）, description, method?: 'GET'\|'POST'\|'HEAD'..., path?: string, header?: Record<string, string[]>, port?: number, timeout: 秒, retries: 整数, interval: 秒, expected_body?, expected_codes?: string（如 '200-299'）, probe_zone?, follow_redirects? }`。校验 `interval` 必须是 `timeout` 的整数倍（CF 强约束 interval % timeout == 0，常见错误！客户端前置校验拦截 400），interval/timeout 最小值按官方约束复核 |
| Health Checks 执行状态 | `GET /accounts/{id}/load_balancers/healthchecks` 或 pool 健康摘要接口（以官方复核） | 只读展示各 origin 在各 region 的健康状态 `healthy`/`unhealthy`/`down` 与最近变更时间；有 403 权限时仅展示 pool 的 `enabled` 标志 |
| Load Balancer 实例 | `GET/POST /zones/{zone_id}/load_balancers`，`PUT/PATCH/DELETE .../load_balancers/{lb_id}` | `{ name (主机名), default_pools: [pool_id...] (非空), fallback_pool?: pool_id, steering_policy?: 'off'\|'geo'\|'random'\|'dynamic_latency'\|'proximity' (按官方枚举复核), session_affinity?: 'none'\|'ip_cookie'\|'cookie'\|'header'..., session_affinity_ttl?: number, proxied: boolean, ttl?: number (proxied=false 灰云时可调 TTL), country_pools? / region_pools? / pop_pools? (地理分流映射 JSON 高级模式), adaptive_routing?: { failover_across_pools? } }` |
| 地理/ Pop 分流映射 | LB 编辑弹窗折叠高级区 | `country_pools`（ISO 国家码下拉 → pool 多选）和 `region_pools`（区域枚举下拉），提供普通表单校验 pool_id 必须来自已选 Pools 列表，删除被引用 Pool 前先提示「该 Pool 正被 N 个负载均衡器引用」并阻止直接删除 |

UI：独立「负载均衡」页三 Tab：Load Balancers（需要选择 zone 过滤展示本 zone LB）、Pools（展示 origins 数量、启停状态与健康状态列）、Monitors（展示 `type`、`interval`/`timeout`、`expected_codes`）。新增「快速部署主备负载均衡」向导：选一个 zone 域名 → 配主池和备池 origin 地址 → 配 Monitor（默认 HTTPS `/` 200-399 interval=60 timeout=5 retries=2）→ 预览生成的 4 个 API 请求清单（创建 monitor、创建主池、创建备池、创建 LB）→ 分步执行并展示每步进度（中途失败展示已成功创建的资源 ID 清单和一键回滚删除刚创建资源的按钮 —— 回滚只删本次向导创建且 ID 匹配的对象，绝不删除先前存在的对象）。

## 6.2 独立 Health Checks

- 接口：`GET/POST /accounts/{account_id}/healthchecks`、`GET/PUT/PATCH/DELETE .../healthchecks/{healthcheck_id}`（结构类似 Monitors 但属于独立产品 `healthChecks`：地址、interval、retries、timeout、type、expected_codes，通知邮箱 `notification_email_addresses` 或告警关联字段以官方 schema 复核）。
- UI：表单比 LB Monitor 更简洁，列出目标 `address`、状态（healthy/unhealthy 若 API 返回）、开关、编辑；与 LB Monitors 页面互设跳转链接避免用户混淆两者（一个是 LB 内部池探针，一个是独立外部 URL 健康巡检）。

## 6.3 Zero Trust Gateway 策略与位置

接口前缀 `/accounts/{account_id}/gateway/`（用 `ctx.getApi('access')` 或新增 `gateway` Product 对应 Access / Zero Trust Write 权限）：

| 子模块 | 接口 | 实现要点 |
| --- | --- | --- |
| Gateway 规则（DNS / HTTP / Network 防火墙策略） | `GET/POST .../gateway/rules`，`GET/PUT/PATCH/DELETE .../gateway/rules/{rule_id}`；重置默认规则用 POST 官方重置端点（若提供） | 核心字段：`{ name, description, precedence: number, enabled: boolean, action: string, filters: string[]（如 ['dns'] / ['http'] / ['l4'] / ['ssh'] 等）, traffic: '<expression>', identity?: '<expression>', device_posture?: '<expression>', rule_settings?: Record<string, any> }`。action 枚举按 filters 类型联动下拉（如 DNS filter 支持 `block`/`allow`/`dns_resolved`/`safe_search`/`on` 等，HTTP filter 支持 `block`/`allow`/`http_egress`/`isolate` 等 —— 用官方枚举常量表驱动 action 下拉，禁止跨 filter 乱选）。排序通过 `precedence` 交换（交换两条规则的 precedence 时先 PUT 大数临时值再写目标值避免唯一冲突，或走官方批量排序接口） |
| 表达式输入 | 复用 08 文档 Expression Builder | Gateway `traffic` 字段语法与 Zone Rulesets 字段命名空间不同（Gateway 用 `any.dns.query` 或 `http.request.host` 等 Zero Trust 字段集）！Expression Builder 组件接收 `fieldCatalog` 参数，Gateway 模式加载独立的 Zero Trust 字段目录常量表，不在默认 Zone 目录混用字段 |
| `rule_settings` | 各 action 附属设置 | 提供常用开关表单：`block_page_enabled`/`block_page`（自定义拦截页）、`biso_admin_controls`、`audit_ssh`、`insecure_disable_dlp` 等仅对识别出的已知键做表单，其余保留原 JSON 合并编辑器 |
| Gateway 位置 | `GET/POST .../gateway/locations`，`PUT/PATCH/DELETE .../locations/{location_id}` | 字段 `{ name, networks: [{ network: '1.2.3.0/24', comment }], client_default, ecs_support, tls_decrypt, whitelist_unknown_cas, per_client_settings? }`（以官方复核）。编辑 networks CIDR 数组，客户端 CIDR 格式校验复用 `tokenRules.ts` 的 CIDR 逻辑升级支持无 `/` 的裸 IPv4（部分网络字段接受 IP 或 CIDR，校验器按字段区分） |
| DNS 解析器策略（备选） | `/accounts/{id}/dns_resolver/...`（若官方公开 REST） | 有官方公开端点则只读展示 DNS 解析器 IP 信息，无则不放入导航 |

## 6.4 WARP 设备设置与配置文件

- 设备级总开关与设置：`GET/PUT/PATCH /accounts/{account_id}/devices/settings`（总策略）和账户设备列表 `GET /accounts/{account_id}/devices`（分页设备列表：`id`、`name`、`user.email`、`os_version`、`version`（客户端版本）、`last_seen`、`status`（connected/disconnected）、`model`）。
- 策略配置文件（Profiles）：`/accounts/{account_id}/devices/policy`（默认 profile）与 `/devices/policy/{policy_id}`（自定义 profile）。字段含 `enabled`、`default`（动作）、`exclude`/`include`/`always_include`/`always_exclude`（Split Tunnel 分流网段或域名数组）、`tunnel_protocol`（`wireguard`/`masque`）、`warp_connector` 等（以官方字段复核）。
- UI：
  - Devices 页：设备表格（搜索设备名/用户邮箱、OS 筛选、状态 badge），每台设备行提供「Disconnect / 强制断开连接」操作（官方 `POST .../devices/{id}/disconnect` 若存在 —— 这会踢下线用户 WARP，必须弹窗确认显示用户和设备名）。设备详情只读展示序列号（默认部分掩码）。
  - Split Tunnel 分流编辑器：Include/Exclude 模式互斥提示（二者不能同时启用，切换时弹确认「清空另一种列表或先备份」）、网段/域名行编辑表格与批量粘贴解析器（复用 CIDR 校验，域名用域名正则校验，错误行标红行号）。

## 6.5 Access 进阶：Groups、IdP、mTLS、审计日志

### 6.5.1 Access Groups（可复用人员组）

- 接口：`GET/POST /accounts/{account_id}/access/groups`、`PUT/DELETE .../access/groups/{group_id}`（更新 PUT 前 GET 全量合并）。
- 模型：`{ name, include: [Condition], exclude: [Condition], require?: [Condition], session_duration?: string, is_default?: boolean }`。
- **Access 条件构造器（独立组件，规则比 JSON 更直观）**：
  - 每个条件是一个对象，常见键代表 OR 语义的关系（例如 `[{ email: { email: 'a@b.com' } }, { email_domain: { domain: 'b.com' } }]` 在 `include` 数组里是 OR 关系）。
  - 条件键下拉目录（首期）：`email`（完整邮箱）、`email_domain`（邮箱域名）、`email_list`（已保存 Email List ID）、`group`（Access Group ID）、`ip`（IP/CIDR 列表）、`country`（国家码）、`any_valid_service_token`（布尔 true，引用服务令牌）、`service_token`（指定 service token UUID）、`everyone`（`everyone: {}` 所有人，UI 强警告「所有人可访问，确认是否有身份验证保障」）、`authentication_method`（认证方式枚举）、`identity_provider`（IdP ID）、`device_posture`（设备状态检查 ID）等（键名以官方 Access rule 模型复核）。
  - 生成 JSON 片段按钮：显示当前 Condition 数组生成的 JSON 代码预览，高级用户可切换纯 JSON 编辑，但切换前做 round-trip 校验，无法解析为已知结构的条件保留原始 JSON 项原样显示不丢弃。

### 6.5.2 身份提供商（IdP）与 mTLS 证书

- IdP：`GET/POST/PUT/DELETE /accounts/{account_id}/access/identity_providers` 与 `/{idp_id}`，测试 `GET .../identity_providers/{idp_id}/test` 或官方测试预览端点（以 schema 复核）。
  - 首期建议：**列表 + 详情只读为主**，创建/编辑支持最通用安全的类型：`onetimepin`（`{ type: 'onetimepin', config: {} }` 一键添加 OTP 登录方式）、`google`/`github`/`azureAD`/`okta` 等 OAuth/OIDC 类型给结构化字段表单（client_id、client_secret 留空保留逻辑 —— 注意 IdP config 里 `client_secret` 在 GET 时可能被掩码成占位星号，PUT 回传掩码字符串前**必须先清洗掉掩码值或省略该字段**（依据官方行为核对：若 CF 接受 `****` 保留则安全，否则禁止提交掩码字符串并把字段留空给「未修改」标记），这是防止把 Secret 改成一串 `****` 的关键坑，写专门单测覆盖）。SAML 自定义 IdP XML 元数据大文本放 JSON/高级编辑器。
- mTLS 证书：`/accounts/{account_id}/access/certificates`（与 Access 主机名绑定 mTLS 校验），上传 CA 证书 PEM + 关联 hostname（列表展示 CA 指纹/到期时间，吊销/删除确认）。
- Access 审计日志：
  - 认证日志：`GET /accounts/{account_id}/access/logs/authentication_requests`（或 `access/authentication` 端点以官方复核）和访问请求日志 `/access/logs/access_requests`（支持按 app/用户邮箱/时间/IP 过滤参数 —— 按官方 query 参数名封装，分页游标 cursor）。
  - UI 只读表格：时间、用户邮箱、应用名称、Action（Allow/Block）、客户端 IP、国家、认证方式、Ray ID；点击行展开完整 JSON。

## 6.6 CASB 与 DLP（安全治理，先只读与轻量编辑）

- CASB 云访问安全代理（接口前缀 `/accounts/{account_id}/casb/...` 以官方为准）：
  - 集成 `integrations`（列表连接的云应用扫描源，如 Google Workspace、Microsoft 365、Slack、GitHub、Salesforce 等，只读展示 `type`、`name`、上次扫描状态）、扫描结果 `scans` / `findings`（风险发现列表：`severity` critical/high/medium/low 筛选、对象名称、类型、详情 URL）。首期只做只读 + 重试/手动触发重新扫描（若官方有 `POST .../scans` 端点且为只触发扫描不修改线上配置的写操作，允许在可写 Token 下触发并提示「会消耗扫描配额」）。
- DLP 数据防泄漏（前缀 `/accounts/{account_id}/dlp/...`）：
  - 自定义 DLP Profiles：`GET/POST/PUT/DELETE .../dlp/profiles/custom`（若路径为 `/dlp/profiles` 按官方 OpenAPI 核对），规则条目含名称、正则 `pattern`（或表达式）、`validation`（如关键字权重/阈值/ proximity 检测配置）。正则长度与特殊嵌套量词预检（禁止 `(a+)+` 类明显灾难回溯模式或给出警告提示 DLP 匹配性能），编辑保留高级 JSON 模式。
  - 内置 Profiles 只读展示名称与启用方式；DLP Payload Logs 查询（如提供日志端点则只读，默认隐藏 payload 原文，只显示匹配的规则和摘要，保护员工隐私 —— 遵循最小暴露原则）。

## 6.7 账户成员、角色与订阅只读

- 成员：`GET/POST /accounts/{account_id}/members`、`GET/PUT/DELETE .../members/{member_id}`；角色定义：`GET /accounts/{account_id}/roles`。
  - 字段：`{ email, roles: [role_id...], status: 'accepted'|'pending'（以官方返回）, policies? }`（新版本账户成员角色可能用 `policies` 权限策略对象替代单纯 roles 数组 —— 用接口 GET 返回结构自适应展示：有 `policies` 显示策略只读详情，经典 `roles` 数组用角色多选下拉编辑）。
  - 邀请成员弹窗：输入邮箱（严格格式）、角色多选（下拉选项来自 `/roles` 接口的 `name` 与 `description` 展示可读说明，不用硬编码角色名）。保存前确认权限级别警告（如果角色描述包含 Super Administrator / Billing 等敏感权限，用醒目琥珀色横幅提示高权限）。
  - 移除成员 `DELETE` 必须输入成员邮箱确认（或确认弹窗显示完整邮箱 + 角色列表）；修改成员角色用 `PUT` 并校验改后的角色非空（Cloudflare 要求成员至少保留一个角色）。
- 订阅只读：`GET /accounts/{account_id}/subscriptions` 与 `GET /zones/{zone_id}/subscription`（若有权限）。仅展示当前套餐名称、状态、到期/续费日期、启用产品明细（Stream/Load Balancing/Workers 等）。**不提供购买、升级、降级、取消订阅按钮**（只显示「前往 Cloudflare 控制台管理账单」按钮用 `shell.openExternal` 打开固定官方 `https://dash.cloudflare.com/<account_id>` 链接 —— 链接拼接只拼经过 32 位 hex 校验的 `accountID`）。

## 6.8 告警通知、URL Scanner 与 Snippets

### 6.8.1 Cloudflare 告警通知（Alerting v3）

- 可用告警类型：`GET /accounts/{account_id}/alerting/v3/available_alerts`（返回类型枚举如 `origin_error_rate`、`tunnel_state`、`health_check_status_notification`、`ssl_expiring`、`r2_usage` 等 —— 以返回列表驱动下拉）。
- 通知目的地：`GET/POST/PUT/DELETE .../alerting/v3/destinations/webhooks`（Webhook URL 输入，保存前脱敏预览）与邮件目的地（邮件目标 `GET/PUT` 对应 destinations/email 或 policies 内 `mechanisms: { email: [{ id: email }], webhooks: [...] }`）。
- 策略 CRUD：`GET/POST/PUT/DELETE .../alerting/v3/policies` 与 `/{policy_id}`。body 含 `name`、`alert_type`、`enabled`、`mechanisms`（email/webhook 目标数组）、`threshold` / `filters`（每类 alert_type 对应不同的 filter 参数，UI 提供常见 `origin_error_rate` 的百分比阈值和主机名过滤表单 + 其它类型通用 JSON 参数编辑器）。
- 测试通知：若官方提供 test webhook 端点则做「发送测试告警」按钮（明确提示会真实发送 webhook/email 到已配置地址）。

### 6.8.2 URL Scanner（安全检测小工具，高性价比）

- 接口：`POST /urlscanner/v2/scan`（提交 `{ url, visibility: 'public'|'unlisted'|'private' }`，默认 `unlisted` 不公开索引用户扫描的内部 URL！），返回扫描 `uuid`；查询结果 `GET /urlscanner/v2/result/{uuid}`（404 代表仍在扫描，按轮询处理）。
- UI：独立小卡片放在「安全工具」或概览快捷入口，输入 URL（强制 http/https 协议、警告不要提交含敏感 query token 的内网/登录态链接并提示公网扫描会真实访问目标 URL）→ 提交后轮询最多 2 分钟 → 展示判定信息（`verdicts.overall.malicious`、分类、截图 URL 若接口直接给图片链接则展示缩略图 —— 渲染图片直接 `<img>` 加载 `https://` 官方图片域，不暴露凭证）、HTTP 事务摘要、域名/IP 解析列表、链接 URL 列表。

### 6.8.3 Cloudflare Snippets（轻量边缘代码，按支持情况接入）

- 接口：`GET/PUT/DELETE /zones/{zone_id}/snippets/{snippet_name}`（创建/更新用 PUT 到具体名字路径）与列表 `GET /zones/{zone_id}/snippets`，绑定到请求流通过 `http_request_snippets` phase 的 Rulesets（action `execute` 引用 snippet 名称 —— 以官方 Snippets API schema 复核）。
- UI：Snippets 列表与编辑器（比完整 Workers 简洁：无 bindings，只有 JS 代码与名称）+ 关联规则 Tab（复用 Rulesets 规则列表组件过滤 `phase === 'http_request_snippets'`）。若目标账户 API 返回 403/404 不支持 Snippets，导航中仍保留入口但展示「当前套餐/Token 未开放 Snippets」空态，不隐藏错误信息。

## 6.9 Spectrum 与 Magic WAN 边界

- Spectrum：`GET /accounts/{account_id}/spectrum/applications`（列表 + 只读详情展示 DNS 记录、协议 tcp/udp、源端口范围、 TLS 模式 `off`/`flexible`/`full`/`strict`、边缘 IP 提示）。首期只读展示，创建 TCP/UDP 代理应用因涉及计费且参数易错（客户端 IP 校验、argo/smart 开关）后续评估再做写表单；链接到控制台。
- Magic WAN / Magic Transit / Network Interconnect / IPsec / GRE 隧道：企业合同专线下属对象，官方虽有 `/accounts/{id}/magictunnel/...` 或新版 Magic 网络接口，但参数与路由宣告涉及生产骨干网影响。本路线图仅保留「只读清单查看（若 Token 有权限）」的可选次级卡片，不提供路由宣告/GRE 隧道创建写操作（列为明确非目标）。

## 6.10 测试与验收要求

- 单测：Monitor `interval % timeout === 0` 强校验（不满足直接本地拦截）；origin weight 范围与 `minimum_origins` 校验；Access Condition 构造器 round-trip（含未知键原样保留不丢）；IdP `client_secret` 掩码字符串剥离测试（断言提交体不含 `'********'`）；CIDR/IP 列表解析报错行号；URL Scanner URL 协议与 hostname 合法性校验。
- 服务测试：LB 向导回滚只删除本次响应返回的 4 个 ID 且逐个核对响应名称；删除被引用 Pool 前查重拦截；Gateway precedence 交换逻辑无碰撞。
- Demo：2 个 LB + 3 个 Pool（含不同健康状态）+ 3 个 Monitor 可交互 CRUD；Gateway 示例 DNS/HTTP 规则 4 条；Access Groups 3 个；设备列表 8 台与 Split Tunnel 编辑；成员列表与角色下拉；审计/URL Scanner 模拟扫描轮询完成。

# 02 · SSL/TLS、源站证书与 DNSSEC、R2 策略/对象进阶、Email 闭环

目标版本：**v0.2.5**。对应 `Product`：`domains`（DNS·SSL/TLS 与站点设置）、`r2`、`email`、`certificates`（可并入 `domains` 或新增 `sslCerts` 映射权限组 `SSL and Certificates`）。所有写操作沿用 `allowWrites` 拦截、写后回读和显式名称确认。

## 2.1 SSL/TLS 站点设置全项（超越当前单一 `ssl` 模式）

接口统一模式：`GET /zones/{zone_id}/settings/{setting_id}`、`PATCH /zones/{zone_id}/settings/{setting_id}`（`value` 字符串或数值；批量可用 `PATCH /zones/{zone_id}/settings` body `{ items: [{ id, value }] }`，批量支持以官方复核）。

| 设置项 `setting_id` | 可选值（以接口返回 allowed/editable 或官方枚举复核） | UI 控件 |
| --- | --- | --- |
| `ssl` | `off` / `flexible` / `full` / `strict` | 已有单选卡片（补充风险提示：flexible 明文回源警告） |
| `min_tls_version` | `1.0` / `1.1` / `1.2` / `1.3` | Select |
| `tls_1_3` | `on` / `off` / `zrt`（0-RTT 与 Early Data 分开提示风险） | Select / 开关 |
| `always_use_https` | `on` / `off` | 开关（开启前确认证书已覆盖域名） |
| `automatic_https_rewrites` | `on` / `off` | 开关 |
| `opportunistic_encryption` | `on` / `off` | 开关 |
| `http2` / `http3` | `on` / `off` | 开关（`http3` 路径以 `/settings/http3` 复核） |
| `0rtt` | `on` / `off` | 开关 + 重放风险提示 |
| `brotli` | `on` / `off` | 开关 |
| `early_hints` | `on` / `off` | 开关 |
| `security_level` / `challenge_ttl` | `off`/`essentially_off`/`low`/`medium`/`high`/`under_attack`；challenge TTL 秒数 | Select（WAF 页联动展示） |
| `browser_check` / `hotlink_protection` / `email_obfuscation` | `on` / `off` | 开关 |

实现注意：
- 页面加载时批量读取 `/zones/{id}/settings`（单接口返回全量设置数组，减少 20 次并发请求！按 id 索引取所需项，未包含的项再单独 GET 容错）。
- 用单项 PATCH 保存并提供「保存全部改动」批量按钮；保存后重读整个 settings 数组比对修改过的键。
- 服务端未返回或返回 403 的设置项显示「当前套餐/Token 不支持此设置」，不显示成关闭状态误导用户。

## 2.2 Universal SSL、自定义证书与证书包生命周期

- Universal SSL：`GET/PATCH /zones/{zone_id}/ssl/universal/settings`（`{ enabled: boolean }`）。关闭前强提示「关闭后未单独配置证书的域名将失去 HTTPS 边缘证书」，要求输入域名确认。
- 证书包（已有只读列表，补全动作）：
  - 列表与详情：`GET /zones/{zone_id}/ssl/certificate_packs`、`GET .../ssl/certificate_packs/{id}`（返回 `status`、各 `certificates[]` 状态与到期日、hosts、type）。
  - 订购/重订高级或 ACM 证书包：`POST /zones/{zone_id}/ssl/certificate_packs/order`（body `{ type: 'advanced'|'multi_custom'|'advanced_keyless'..., hosts, validity_days?, cloudflare_branding?, certificate_authority? }` —— **涉及套餐附加费用，必须弹窗显示计费风险确认，默认不开启快捷下单，仅展示表单并二次确认**）。
  - 删除/重排/吊销：`PATCH/DELETE /zones/{zone_id}/ssl/certificate_packs/{id}`（吊销 `DELETE` body 需证书信息或按官方接口说明实现；删除前检查是否还有其他活跃证书兜底边缘 HTTPS）。
- 自定义边缘证书上传：`POST /zones/{zone_id}/custom_certificates` multipart 字段 `certificate`（PEM 文本或 PEM 文件内容）、`private_key`（PEM，仅内存传输给 Cloudflare，本机不留存）、可选 `bundle_method`（`ubiquitous`/`optimal`/`force`）。列表 `GET .../custom_certificates`、删除 `DELETE .../custom_certificates/{id}`（关联证书包确认）。前端校验 PEM 头尾标记匹配、不在本地持久化私钥、不打印到日志与错误详情。

## 2.3 Origin CA 源站证书：CSR 签发与吊销

当前 TS 版 `origins` 仅列表，本版本补齐写闭环：

- 接口：
  - 申请：`POST /certificates`（账户/用户根路径，不是 zone 子路径），body `{ csr: string, hostnames: string[], request_type: 'origin-rsa'|'origin-ecc', requested_validity: 7|30|90|365|730|1095|5475 }`（枚举以官方 Origin CA 文档复核）。返回 `certificate`（PEM 字符串）、`id`、`expires_on`。
  - 列表：`GET /certificates?zone_id={zoneId}`（当前已有）。
  - 详情：`GET /certificates/{cert_id}`。
  - 吊销：官方 Origin CA 吊销使用 `DELETE /certificates` body `{ certificate: '<证书 PEM 文本>' }`（不是 `/certificates/{id}` DELETE —— 这是 CF 特殊设计，实现前用官方文档二次核对，封装独立 `revokeOriginCertificate` 函数不复用通用 resource:delete）。吊销需重读详情确认状态已变为 `revoked` 或再次列表核验。
- **私钥安全处理流程（核心设计）**：
  1. 优先让用户粘贴自己的 CSR（`-----BEGIN CERTIFICATE REQUEST-----`）。
  2. 可选「本机生成私钥 + CSR」：用 Node `crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })` 或 EC P-256，通过轻量纯 JS ASN.1/DER 编码器生成 PKCS#10 CSR（或引入成熟小型 CSR 库并审计许可证）。**私钥绝不发往 FlareDeck 服务端以外的地方**，只用于本地 PEM 输出保存（调用 `saveText` 对话框，保存到用户选定位置，默认文件名 `<domain>-origin.key.pem`，权限尽量设 0600），界面显著提示「CF 不保管私钥，丢失只能重签」。
  3. 签发成功后证书 PEM 同样通过保存对话框下载（`<domain>-origin.pem`），提供一键复制 PEM 与下载；同时生成 nginx SSL 配置片段说明（注释仅本地展示，不自动写系统配置）。

## 2.4 DNSSEC 管理

- 接口：`GET /zones/{zone_id}/dnssec`、`PATCH /zones/{zone_id}/dnssec` body `{ status: 'active'|'disabled' }`（状态值以官方 `dnssec` 对象枚举复核）。
- 读取展示字段：`status`、`algorithm`（如 13 ECDSAP256SHA256）、`key_tag`、`ds`（完整 DS 记录字符串）、`digest` / `digest_algorithm` / `digest_type`（若有）、`public_key`、`flags`、`created_on`。
- 交互：开启 `active` 后展示醒目的「请立即到注册商处添加以下 DS 记录，否则解析会失败」横幅，提供一键复制 `ds` 字符串和复制为 DS 记录字段按钮；关闭前警告「需先在注册商处移除 DS，否则全网解析中断」，输入域名确认。

## 2.5 R2 桶策略与存储类别修正

### 2.5.1 CORS 规则

- 两种读取来源需兼容：
  1. Cloudflare REST 桶 CORS 接口（`GET/PUT/PATCH /accounts/{account_id}/r2/buckets/{bucket_name}/cors`，封装在 `services/r2.ts` 专用 handler `r2:cors:get` / `r2:cors:put`）。
  2. 若桶通过 S3 权限直接管理，则用已配置的 R2 S3 客户端发送带 SigV4 签名的 `PutBucketCors` / `GetBucketCors`（REST API 路径失败时提示用户改走 S3 凭证，而不是悄悄降级覆盖未读到的规则）。
- 规则模型：`[{ AllowedOrigins: string[], AllowedMethods: ('GET'|'PUT'|'POST'|'DELETE'|'HEAD')[], AllowedHeaders?: string[], ExposeHeaders?: string[], MaxAgeSeconds?: number }]`。
- UI：多条规则卡片编辑，预设模板「Web 前端直传（只允许指定域名 PUT/GET + 暴露 ETag）」「本地开发 localhost」，预校验 `AllowedOrigins` 非通配与凭据混用提醒。

### 2.5.2 生命周期规则（Lifecycle）

- 接口：CF REST `/accounts/{id}/r2/buckets/{bucket}/lifecycle`（若提供）或 S3 `GetBucketLifecycleConfiguration` / `PutBucketLifecycleConfiguration`（`POST ?lifecycle` / XML body —— S3 用 XML 而非 JSON，需要独立 XML 序列化器，不能复用 JSON body）。
- 规则字段：每条 `{ id, enabled, prefix, expiration?: { days } | { date }, noncurrentVersionExpiration?: { noncurrentDays }, abortIncompleteMultipartUpload?: { daysAfterInitiation } }`。
- UI 模板：「30 天前日志清理」「7 天未完成分片清理（强烈推荐默认勾选清理孤儿分片）」「N 天后转 Infrequent Access 存储层（需套餐/桶支持）」。

### 2.5.3 r2.dev 公开托管域名

- 接口：`GET/POST/PUT/PATCH/DELETE /accounts/{account_id}/r2/buckets/{bucket}/domains/managed`（返回 `domain`、`enabled`、`bucketId` 等，以官方 `managed domain` schema 复核）。
- 启用/禁用开关与直接访问 URL 复制按钮；开启前弹窗警告「启用 r2.dev 后桶内对象可被公网匿名读取（受 CORS 与对象 key 约束）」，关闭需确认。

### 2.5.4 存储类别 `cf-r2-storage-class` Header 修正

- 当前 `resource:save` 简化把 `storage_class` 放进 JSON PATCH body，官方改桶默认存储类别需要请求头 `cf-r2-storage-class`（值为 `Standard` 或 `InfrequentAccess`）。
- 给 `ApiRequestOptions` 新增受限 `headers?: Record<string, string>` 字段（`api.ts` 白名单仅放行 `cf-r2-storage-class` 与 `x-amz-*` / `if-match` 等白名单头，禁止通过该字段覆盖 `Authorization`、`Host`、`Content-Length`），`buckets` 更新走该 header，写后 `GET` 核对 `storage_class`。

## 2.6 R2 S3 对象高级操作

扩展 `src/main/s3.ts`（纯 Node SigV4，新增方法单测用固定时间向量断言签名头与 payload hash）：

| 功能 | SigV4 请求 | 设计与边界 |
| --- | --- | --- |
| 服务端复制 / 重命名 | `PUT /{bucket}/{destKey}` + header `x-amz-copy-source: /{bucket}/{encode(sourceKey)}` | `copyObject(bucket, srcKey, dstKey)`；批量「移动前缀」= 逐对象 Copy 成功后再 Delete 原对象，失败时立即停止并列出已复制未删除清单，绝不先删后复制。支持 dry-run 预览数量与总字节 |
| 自定义元数据与 Header 上传 | `PUT` + `Content-Type`、`Cache-Control`、`Content-Disposition`、`x-amz-meta-<key>`（签名必须包含全部发送的 header） | 上传弹窗增加「高级属性」：MIME 类型（默认按扩展名推断表：png/jpg/webp/svg/mp4/json/pdf/css/js/wasm/zip 等）、Cache-Control 下拉/手填、自定义 meta 键值表（key 只允许 ASCII token） |
| HeadObject 元数据查看 | `HEAD /{bucket}/{key}`（无响应 body 时检查 `res.ok` 并读取 headers） | 对象列表点击「详情」抽屉显示大小、ETag、Last-Modified、Content-Type、Cache-Control、自定义 `x-amz-meta-*` 元数据 |
| 分片上传 Multipart | `POST ?uploads`（Init 返回 `<UploadId>`）→ 循环 `PUT ?partNumber=N&uploadId=...`（收集 ETag）→ `POST ?uploadId=...`（XML `<CompleteMultipartUpload><Part>...</Part></CompleteMultipartUpload>`）；失败/取消 `DELETE ?uploadId=...` 终止 | 阈值：文件 > 32 MiB 或用户手动开启分片；part 大小默认 8 MiB，最大 10,000 片（自动按文件大小放大 part 大小保证不超 10,000）。用有界并发池（默认 4 并发）+ 单分片失败重试 3 次；UI 显示总进度条、已上传字节/速度、取消按钮（取消必须发 AbortMultipartUpload 并提示是否残留孤儿分片）。同时实现「清理未完成分片」入口（S3 `GET ?uploads` 列出残留 multipart uploads，用户确认后批量 Abort） |

## 2.7 Email Routing 目的地址与规则增强

- 目的地址接口（账户级，用 `Product.email` 对应专用 Token）：
  - 列表：`GET /accounts/{account_id}/email/routing/addresses`（当前已有，带 `verified` 时间戳、`email`）。
  - 新增：`POST /accounts/{account_id}/email/routing/addresses` body `{ email: string }`（严格 email 正则、长度限制、去重检查）。返回后展示「验证邮件已发送至该邮箱，点击邮件链接后才可用于转发」，提供 10 秒后手动刷新按钮（不无限自动轮询打扰）。
  - 重发验证 / 删除：`GET` 详情核对后 `DELETE /accounts/{account_id}/email/routing/addresses/{address_id}`；重发验证接口若官方有专用路径则用官方路径，否则提示「可删除后重新添加触发验证邮件」并二次确认。
  - 权限：`email:overview` 的 addresses 部分用独立 Token 失败时把 `addressError` 字段返回 UI，在地址卡片单独显示权限提示与重试按钮，而不是静默显示空数组。
- 规则多条件与多动作：
  - 数据模型由固定 1 个 matcher / 1 个 action 扩展为数组编辑，但保存前过 `validateMailRuleStrict(original, draft)`：
    - 非 catch-all 仍默认提供单个 `to` literal matcher 简化模式；开启「高级多条件模式」才允许 `type`（`literal` / `all`）与多 matcher（API 是否允许多个非 all matcher 需核对官方 Email rule schema，若 API 限制 matcher 结构则明确报错提示用户，不做静默丢弃）。
    - actions 数组支持多个 `forward`（目标必须在已验证地址列表中或给出未验证警告）、`worker`（指定 Worker 名称）、`drop`（互斥提示：有 `drop` 时不建议再加 forward）。
  - 写后 GET 回读规则比对规范化后的 matchers/actions JSON，不一致时提示「规则已提交但回读结构不同，请刷新核对」（继承原 Swift 非致命核对提示思路）。
  - DMARC 自动管理：`GET/PATCH /zones/{zone_id}/email/routing/dmarc`（若官方端点存在，读取/修改自动 DMARC 记录模式）；不存在或 404 时优雅隐藏该卡片。

## 2.8 测试验收清单

- 单元测试：Origin CSR hostnames 与有效期白名单校验；吊销走 `/certificates` + body 而非 `/{id}`；PEM 头尾校验；S3 CORS JSON↔规则表、Lifecycle XML 序列化与实体转义；multipart 10001 分片边界拒绝与 part size 放大计算。
- Fake API 服务测试：PUT 前 GET 合并已有 CORS/生命周期规则；Email 多 forward 去重与未验证地址警告；批量移动前缀 copy 失败中止且不删除未复制原对象。
- Demo：`demo.ts` 支持证书签发（返回演示 PEM 文本，明确标注非真实证书）、DNSSEC 开关、R2 CORS 与 r2.dev 开关、Email 新增地址（状态先为未验证，点「模拟完成邮件验证」演示按钮把状态变 verified）。

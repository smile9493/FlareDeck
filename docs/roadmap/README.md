# FlareDeck 官方接口补齐路线图（总纲）

本目录把对照 Cloudflare 官方公开接口（REST `https://api.cloudflare.com/client/v4` 与 GraphQL Analytics）盘点出的后续能力**全部落成可执行文档**。所有文档仅定义后续开发目标、接口契约、交互与验收标准；当前版本（0.1.x）尚未实现这些条目，不在文档中混写为已上线。

## 里程碑规划

| 里程碑 | 主题 | 包含文档 | 目标范围摘要 |
| --- | --- | --- | --- |
| **v0.2.0** | CDN、规则引擎与站点安全 | [01-cdn-cache-rules-waf.md](./01-cdn-cache-rules-waf.md) | Purge Cache 与缓存开关、Rulesets（Redirect / Transform / Cache / Origin / Config / Compression）、WAF Custom / Rate Limit / Managed WAF、IP Access Rules、Page Rules、Bulk Redirects & Lists |
| **v0.2.5** | SSL/TLS、源站证书、R2 与邮件闭环 | [02-ssl-r2-email-origin-cert.md](./02-ssl-r2-email-origin-cert.md) | SSL/TLS 全量设置、自定义证书上传、Universal SSL、Origin CA CSR 签发与吊销、DNSSEC、R2 CORS/生命周期/r2.dev/分片上传与元数据/CopyObject、Email 目的地址与多条件规则 |
| **v0.3.0** | 开发者数据面与 Workers/Pages 完整发布 | [03-workers-kv-d1-queues-platform.md](./03-workers-kv-d1-queues-platform.md)、[04-workers-bindings-static-assets-pages-direct-upload.md](./04-workers-bindings-static-assets-pages-direct-upload.md) | Workers KV 浏览器、D1 SQL 控制台、Queues、Hyperdrive、Vectorize、Workflows；Worker 完整 Bindings 与多模块上传、Workers Static Assets 上传会话、Pages Direct Upload 与 Secrets |
| **v0.3.5** | 可观测性、日志与审计 | [05-analytics-logs-observability.md](./05-analytics-logs-observability.md) | GraphQL 多维 HTTP/WAF/Workers/DNS/R2/AI 分析、WAF 拦截事件、Workers Tail WebSocket 实时日志、Logpush Jobs、Audit Logs |
| **v0.4.0** | 负载均衡、Zero Trust 与账户治理 | [06-lb-zerotrust-account-governance.md](./06-lb-zerotrust-account-governance.md) | LB Pools/Monitors/Load Balancers、Health Checks、Gateway 策略/位置/WARP 策略、Access Groups/IdP/mTLS/审计日志、CASB/DLP 只读与配置、成员与角色、告警策略、URL Scanner、Snippets |
| **v0.4.5** | AI 进阶、视频与图片媒体 | [07-ai-gateway-stream-images.md](./07-ai-gateway-stream-images.md) | AI Gateway BYOK / 花费上限 / 用量成本分析 / 缓存清除、AutoRAG 与模型多模态调试、Stream 上传/Live/字幕/水印、Images 上传与 Variants |
| **贯穿各版本** | 共享组件、权限模型与安全红线 | [08-ux-components-permissions-and-non-goals.md](./08-ux-components-permissions-and-non-goals.md) | 可视化 Expression AST 构造器、Access 条件树、Tunnel Ingress 表格、通用 PUT 防覆盖合并、跨产品局部 403 降级面板、Product/权限模型扩展、扣费与高危红线清单、测试矩阵 |

## 与官方契约对齐的原则

1. **不写死权限组 ID**：权限组名称和 ID 一律通过现有 `token:permissionGroups`（内部拉取 `/accounts/{id}/tokens/permission_groups` 或 `/user/tokens/permission_groups`）动态获取。文档中列出的权限名（如 `Zone Read`、`DNS Edit`）用于说明 Token 要求与错误提示文案。
2. **上线前核对官方 OpenAPI**：接口字段、枚举和路径以 Cloudflare 官方 [api-schemas](https://github.com/cloudflare/api-schemas) 与开发者文档为最终准。文档中标注「需按官方最新 schema 复核」的字段，实现时必须先用契约测试或官方文档核实，不得凭猜测写入生产请求。
3. **凭证最小权限 + 失败不换权**：专用 Token 失败时只报原始权限错误并给出缺失权限提示，绝不自动换用更宽的默认 Token 重试写操作（只读概览聚合除外，且必须标注降级）。
4. **扣费与交易默认只读**：域名购买/续费、套餐升降级、付费订阅变更不在写操作范围内（详见 [08 文档红线章节](./08-ux-components-permissions-and-non-goals.md)）。Workers AI / AI Gateway / AutoRAG / Stream / Images 的写操作或推理请求可能在用户账户产生计费，界面必须在执行前显示计费提示并明确确认。

## 每个新模块落地时的通用验收门槛

- 共享层：新增 `Product` 项写入 `src/shared/types.ts` 的 `PRODUCTS`；纯校验规则（记录、规则、绑定、Cron、TTL 等）放 `src/shared/` 且不依赖 Node/Electron。
- 主进程：网络请求统一走 `ApiClient`（自动只读拦截、HTTPS、路径穿越校验与密钥脱敏）；业务逻辑放 `src/main/services/`，不 import Electron。
- 多 Token：通过 `ctx.getApi(product)` 按产品获取凭证；一个页面混用多个产品时分别调用 `ctx.getApi(productA)` 与 `ctx.getApi(productB)`，局部 403 使用 `Promise.allSettled` 聚合到 `partialErrors` 展示。
- 写操作：`ctx.getApi` 对应 Token 的 `allowWrites` 必须为 true；删除必须校验精确名称确认；PUT 整对象更新前必须先 GET 最新对象合并再写回，写后回读校验关键字段。
- 异步任务：凡返回 job ID 的接口（如 Lists bulk operations、AutoRAG sync、Assets 上传、证书签发）必须有轮询进度 UI、超时提示与取消入口。
- 演示模式：`src/main/demo.ts` 为每个新页面补齐可交互的内存数据与写后读回行为。
- 测试：离线 Vitest 契约测试（Fake `ApiClient`）覆盖成功、401/403、空列表分页、只读拒绝、字段校验与冲突；`npm run typecheck`、`npm test`、`npm run build`、`npm run smoke` 全绿后才允许发版。

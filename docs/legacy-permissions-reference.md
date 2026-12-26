# 账户与 Token 权限配置参考（现行说明）

本文件是 FlareDeck 的现行权限配置说明（从原项目权限文档中提炼并移除旧平台描述后独立保留）。Cloudflare 权限组名称以官方 [Permissions 文档](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) 和接口实时返回的 `permission_groups` 为准。

## 各工作流所需的最小权限

| 工作流 | 建议授予的 Token 权限 |
| --- | --- |
| 概览 | 各站点 `Zone Analytics Read`（HTTP 流量）；Workers 指标需 `Account Analytics Read`；各摘要资源用对应产品 Read |
| 站点与 DNS | `Zone Read`、`DNS Read`；修改记录加 `DNS Edit`；创建/暂停/删除站点加 `Zone Edit` |
| SSL / 证书 | `Zone Settings Read/Edit`（SSL 模式与 TLS 设置）和 `SSL and Certificates Read/Edit`（证书包、自定义证书、Origin CA）；Origin CA 写入前仍用 `Zone Read` 核对站点归属 |
| Registrar | Registrar Read（域名列表与到期信息） |
| Bulk Redirects 与 Lists | `List Write` / `Filter Lists`（Lists 与条目）和 `Bulk Redirects` / `Account Rulesets`（重定向规则集，以动态权限组列表中的名称筛选） |
| Rulesets / WAF / IP 规则 | `Zone WAF` / `Firewall Services` / `Account Rulesets` 等对应产品读写权限组；通过 `token:permissionGroups` 动态勾选，不在代码里写死名称 |
| Tunnel 与私网路由 | `Cloudflare Tunnel Read/Edit`，私网路由和虚拟网络需要对应 Cloudflare One Networks / Tunnel 网络权限；绑定公开主机名还需 `DNS Edit` |
| Access | `Access: Apps and Policies Read/Edit`；服务令牌单独需要 `Access: Service Tokens Read/Edit`；Access Groups / IdP 使用对应 Access 权限组 |
| R2 桶管理 | API Token 的 `Workers R2 Storage Read/Edit`；桶内对象上传下载另配独立的 R2 S3 Access Key ID / Secret（与 API Token 分离） |
| Email Routing | `Email Routing Rules Read/Edit`、`Email Routing Addresses Read/Edit`，站点归属校验用 `Zone Read`，邮件 DNS 用 `DNS Read/Edit` |
| Workers / Pages | `Workers Scripts Read/Edit`（脚本、版本、Bindings、流量）；路由用 `Workers Routes Edit`；KV / D1 / Queues 等存储分别使用其独立产品权限组；Pages 用 `Cloudflare Pages Read/Edit` |
| AI | `AI Gateway Read/Edit`、`Workers AI Read`（推理调用可能产生按量计费）；用量统计需要 `Account Analytics Read` |

## 凭证安全与多 Token 规则

- 默认 Token 可覆盖多个产品；专用 Token 优先于默认 Token。权限报错时不自动换用其他 Token 重试写操作。
- 应用内「允许修改资源」开关只限制本机行为，不会扩大 Token 在 Cloudflare 云端的权限；Token 本身的 `writes` 与本机开关同时满足才能写入。
- `account:verify` 验证 Token 是否激活（`/user/tokens/verify`，失败回退 `/accounts/{id}/tokens/verify`），不代表每个产品都有权限；界面用分产品健康检查展示具体缺口。
- 删除本地账户配置只删除本机加密文件中的记录；在「API 令牌」页删除云端 Token 才会真正吊销远端凭证，删除前必须明确区分这两个动作。

## 自定义 Token 策略注意点

1. 账户令牌（Account API Tokens）与用户令牌（User API Tokens）库存不同，权限范围也不同，403 互不影响。
2. User 作用域策略（`com.cloudflare.api.user`）只能指向当前用户 ID；界面「用户 ID」通过 `/user` 自动带出，避免手填他人 ID。
3. 新建令牌建议默认有效期 30 天，到期时间必须晚于当前和生效时间；IP 白名单使用严格 CIDR 校验。
4. 含专用资源对象或未知 scope 结构的云端 Token 在策略页回退只读/JSON 视图，绝不强行简化转换以免扩大授权范围。
5. 新建或轮换 Token 返回的明文密钥只显示一次，应用不自动保存；如需轮换当前正在连接自身的 Token，必须用另一个管理 Token 操作。

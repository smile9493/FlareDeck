# 07 · AI Gateway 进阶、AutoRAG、多模态 Workers AI、Stream 与 Images

目标版本：**v0.4.5**。计费前置说明：AI Gateway 部分路由/评测、Workers AI 推理与微调、AutoRAG 向量索引构建与检索、Stream 存储编码与播放分钟数、Images 存储与分发都可能在用户 Cloudflare 账单中产生费用。涉及以下动作前 UI 统一展示琥珀色 `billing-hint` 提示并弹确认（或在页面顶部常驻「本操作可能产生云端按量费用」徽标），绝不在后台自动轮询触发计费推理。

## 7.1 AI Gateway 完整管理

当前已有 gateways CRUD 列表、`routes`、`gatewayDomains`、`aliases` 通用 JSON 表与 `logs` 列表；本阶段补齐专用表单和进阶功能（接口前缀 `api.root + '/ai-gateway/gateways'`）：

### 7.1.1 网关参数表单（替代纯 JSON）

- 读取/编辑主配置：`GET/POST/PATCH/DELETE /ai-gateway/gateways` 与 `/{gateway_id}`。常用字段：
  - `cache_ttl`（秒，0 表示不缓存；上限常见 2,592,000 = 30 天以官方约束校验）。
  - `cache_invalidate_on_update`（布尔，以官方字段名为准）。
  - `collect_logs`（布尔，关闭则日志列表不再记录新请求，切换时说明不影响既有历史日志）。
  - `rate_limiting_interval`（秒）、`rate_limiting_limit`（请求数）、`rate_limiting_technique`（`fixed` / `sliding` 滑动窗口枚举以官方复核）。
  - `retry` 配置（重试次数/延迟策略对象，若官方字段是嵌套对象提供「重试策略」小型表单：最大重试次数 0–5、退避基数毫秒）。
  - `authentication`（是否开启网关鉴权，开启后调用网关需 CF 网关 Token —— 开启后界面展示「网关鉴权已开启」警告，要求调用方携带 `cf-aig-authorization` 头）。
  - 自定义 Provider Keys / BYOK（自带密钥）与密钥保管：官方 AI Gateway BYOK 接口路径（常见在 `/ai-gateway/gateways/{id}/keys` 或 `/ai-gateway/keys` —— **实现前用官方 OpenAPI 搜 `ai-gateway` 的 key/provider-key 资源核对准确路径与字段，绝不猜测直接写**）。设计规则：列表只显示 provider 类型（`openai` / `anthropic` / `google` / `workers-ai` / 自定义 provider 名）、名称与创建时间；新增时输入 provider 下拉 + secret key（前端 `password` 输入框，发送后在主进程请求体中传输，成功后立即清空表单 state，不回显明文）。删除 key 输入 key 名称确认。BYOK 密钥绝不写入本地 `workspace.enc`（那是给 CF 账户主 Token 用的）。
  - Spend Limit / 花费上限：若网关或规则支持预算上限参数（以官方 schema 为准），表单数值输入 + 周期选择（daily/monthly）+ 达到上限动作（block/alert），单位明确标 USD。

### 7.1.2 网关 URL 复制、日志详情与评分

- 网关统一接入 URL：详情顶部只读代码框展示官方网关端点 `https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_id}`（以及带 `/openai` 等 provider 兼容后缀的子路径下拉复制按钮，后缀列表来自官方文档固定常量）。旁边的「Universal Endpoint」复制格式说明（若用户模型 `model` 填 `provider/model` 可统一走 universal endpoint，附 curl 示例复制按钮 —— 示例中的 Token 永远用 `<YOUR_API_TOKEN>` 占位符，绝不把真实 Token 填进示例代码或剪贴板）。
- 日志列表增强：当前通用表格只显示少量文本，新增专用表格列：时间 `created_at`、Provider、Model、状态码（200 绿、4xx 琥珀、5xx 红）、耗时 ms、Token 数（若日志对象含 tokens 信息）、是否命中缓存 `cached`。行点击打开日志详情抽屉展示输入/输出摘要（若接口返回日志内容字段 `request`/`response` 对象或内容字符串，提供「格式化 JSON / 纯文本」切换；对超大响应体截断显示前 50KB 并提示完整内容请到控制台查看）。
- 日志评分：当前 `logs` 支持 PATCH 更新，新增详情页内「👍 / 👎 / 自定义分数（0–1 浮点或整数 1–5 按官方 rating 类型复核）」按钮，提交前检查 API 字段名（CF AI Gateway 日志评分字段名可能是 `rating` 数字或 `rating` 对象 —— 以 schema 为准），提交后用现有逻辑重新 GET 日志核对值，接口不返回评分时按已有提示告知用户「已提交但接口未回显」。
- 网关缓存清除：提供「清除网关缓存」按钮（调用官方 cache purge 端点如 `DELETE .../cache` 或指定 path —— 以官方 API 文档确认端点与方法后接入；非官方确认端点前不接入，改为在配置里临时切换缓存设置）。清除缓存不影响模型权重只清响应缓存。

### 7.1.3 网关用量图表

- 接入 [05 文档](./05-analytics-logs-observability.md) 的 GraphQL AI Gateway 数据集：按 Model 与 Provider 两个 Tab 展示请求量、平均延迟、Token 消耗趋势；命中缓存率 KPI。无 `Account Analytics Read` 权限时显示权限卡片并给出权限名称，不显示空 0 图冒充无请求。

## 7.2 AutoRAG / AI Search（检索增强知识库）

Cloudflare AutoRAG（品牌也称 AI Search）官方 REST 接口前缀 `/accounts/{account_id}/autorag/rags`（实现前用官方 OpenAPI 核对准确版本前缀，可能是 `/ai-search` 或 `/autorag/rags` —— 代码内把 base 常量集中定义在一个常量里便于切换）。

- RAG 实例管理：
  - `GET/POST .../autorag/rags`（创建字段：名称 `name`、数据源配置 `source`（R2 桶名与 prefix 过滤）、向量化模型 `embedding_model`（Workers AI BGE 模型下拉）、AI 生成模型 `llm_model`、 chunk 配置（分块大小 `chunk_size` / 重叠 `chunk_overlap` 若官方支持配置）等字段按官方 schema 映射）、`GET/PATCH/DELETE .../autorag/rags/{rag_id}`（删除 RAG 会清理其向量索引引用 —— 输入 RAG 名确认并提示底层 R2 源文件不会被删除）。
- 同步索引任务：
  - 触发同步/索引构建：`POST .../rags/{rag_id}/sync` 或 `jobs` 端点（以官方 schema 为准）。
  - 任务列表与详情：`GET .../rags/{rag_id}/jobs`（展示 job ID、状态 `queued`/`running`/`completed`/`error`、起止时间、处理文件数/错误数）。
  - UI 触发「同步索引」后打开进度面板轮询（3s 间隔，最长 15 分钟，可关闭窗口后台继续并在下次进入时自动查找最近 running job 恢复轮询 —— 绝不因关闭弹窗重复触发新的同步任务）。
- 检索测试台（**明确计费提示，绝不自动触发**）：
  - 接口：`POST .../rags/{rag_id}/ai-search` 或 `/search`（纯向量检索）/ `/search` 带 LLM 生成（官方区分 AI Search 检索与生成的参数，如 `rewrite_query`、`max_num_results`、`ranking_options` / 模型参数等，按官方 schema 复核）。
  - 参数表单：用户问题输入、返回片段数 TopK（1–50）、相似度阈值、是否启用 LLM 生成答案开关（开启时旁边橙色/琥珀计费提示「将调用 LLM 生成回答，消耗 Neurons」）、高级 metadata 过滤 JSON 输入。
  - 结果展示：顶部若返回生成的回答则渲染 Markdown 段落（用纯 React 文本/换行分段渲染或轻量安全 Markdown 渲染器 —— 禁止 `dangerouslySetInnerHTML` 渲染模型输出，防止 XSS！代码块用等宽 `<pre>` 纯文本渲染）；下方列出检索命中的 chunks 卡片（来源 R2 文件路径 `key`、文件名、score、片段文本、metadata 折叠）。这是强制安全要求：模型输出属于不可信内容，必须走纯文本 React 节点渲染。

## 7.3 Workers AI 多模态调试台

当前 `ai:models` 只有文本搜索和通用 JSON body 输入，升级为按任务类型定制的表单（后端 `POST /accounts/{id}/ai/run/{model}` 原样透传 body 已通用，主要是前端表单与响应渲染）：

- 任务分类：从模型对象 `task.name`（如 `Text Generation`、`Text Embeddings`、`Text-to-Image`、`Automatic Speech Recognition`、`Text-to-Speech`、`Image Classification`、`Object Detection`、`Translation`、`Summarization`）归类展示过滤 Tab，优先推荐常用内置模型卡（模型 ID 从 `ai:models` 动态列表匹配，不写死唯一模型）。
- 各类型表单与结果渲染：
  - **文本对话 Text Generation**：messages 多行编辑器（role 下拉 system/user/assistant + content 文本框，可增删行）、`max_tokens`（默认 512）、`temperature`（滑块 0–2 步长 0.1）、`top_p`、`stream` 开关（若开启流式 SSE，官方 `/ai/run/` 流式返回非 JSON 包络或流式 SSE 分块 —— 首期**流式标记为二期**，提供「非流式响应」确保 `api.json` 解析稳定；二期流式在主进程用 ReadableStream 逐行转发 IPC 事件复用 Tail 订阅通道模式）。结果渲染 Markdown 纯文本 + 显示 `usage`（neurons 用量字段）。
  - **向量嵌入 Text Embeddings**：多行文本输入（每行一段或数组模式，建议上限 100 段分批），结果显示向量维度、前 8 维预览与「导出向量 JSON 文件」按钮（`dialog:saveText`），提供「下载全部 N 维向量」。
  - **文生图 Text-to-Image**：正向 prompt、negative_prompt、`num_steps`、`width`/`height`（常见预设下拉 512/768/1024 注意部分模型固定 1024 尺寸限制）、`seed`、guidance 缩放（仅对模型元数据声明支持的参数展示字段 —— 模型描述里 `properties` 字段可能列出输入参数，优先用 `model.properties` 渲染动态表单）。**响应处理关键**：部分文生图模型直接返回图片二进制流（`image/png` 或 base64 字符串或 multipart），`ai:run` 当前返回解析后的 JSON —— 需为 `ai:run` 增加二进制分支：检查响应字节或 content-type，若返回图片二进制则在主进程转 Base64 通过 IPC 返回 `{ kind: 'image', base64, mime }`，前端 `<img src="data:image/...">` 预览并提供「保存 PNG 到本地」按钮（用 `saveBinary` 原生保存对话框写回原始字节，不让渲染进程拼文件系统路径）。base64 体积较大（1–5MB PNG base64 约 5–7MB）IPC 单次可承载但需限制预览大小 ≤15MB，更大直接写临时文件或用缩略图 + 保存按钮。
  - **语音识别 ASR / 语音合成 TTS / 音频**：ASR 允许选择本地音频文件（`dialog:pickFile`，限制 ≤25MB、扩展名 mp3/wav/m4a/ogg/flac/webm），主进程读取字节转 Base64 按官方模型输入字段（部分模型要求 `{ audio: [...] }` 或 base64 字符串，按模型 schema 处理）发送，结果显示转写文本与分段词级时间戳（若有）；TTS 输入文本与 speaker 参数，响应音频二进制用 `<audio controls src="data:audio/...">` 播放并提供下载保存。
- 用量展示：页面顶部固定显示「Workers AI 按 Neurons 计费」提示和当前会话手动累计的估算消耗（每次响应 `usage.neurons` 累加，明确标注为「本次会话响应累计返回值」非账户账单总账）。

## 7.4 Stream 视频与直播（`Product` 新增 `stream`）

接口前缀：`/accounts/{account_id}/stream`（视频管理）与 `/stream/live_inputs`、`/stream/watermarks` 等。

### 7.4.1 视频管理

- 列表：`GET .../stream`（query 分页 `page`/`per_page` 或 cursor，`creator`、`search` 过滤以官方参数为准）。列表行展示缩略图（接口 `thumbnail` URL，`https://` 官方域才加载，懒加载图片）、标题/name（`meta.name`）、时长（秒转 `mm:ss`）、大小、`status.state`（`ready`/`inprogress`/`error`/`queued`）、是否直播录制、`created` 时间。状态非 ready 时显示处理进度百分比（`status.pctComplete`）。
- 上传视频三种方式（提供 Tab）：
  1. **本地上传（Direct Creator Upload + tus 或直传）**：
     - 调 `POST .../stream/direct_upload` body `{ maxDurationSeconds?: number, expiry?: ISO时间, requireSignedURLs?: boolean, allowedOrigins?: string[], thumbnailTimestampPct?: number }` 创建直传地址，返回 `{ uploadURL, uid }`。
     - 大文件推荐 tus 协议（桌面客户端体验最好）：实现轻量 tus 客户端（`POST <uploadURL>` headers `Tus-Resumable: 1.0.0`、`Upload-Length` 或 deferred length、`Upload-Metadata`（含 filename/name 的 base64）、再 `PATCH <uploadURL>` headers `Upload-Offset`、`Content-Type: application/offset+octet-stream` 分块发送文件切片，每块 8–32MB 且建议取 256KiB 的倍数，响应读取 `Upload-Offset` 续传偏移）。从主进程 `fs` 文件描述符按偏移读取切片（**不要用 `fs.readFileSync` 把 2GB 视频整个读进内存**！用 `fs.openSync` + `fs.readSync` 缓冲分块读取），上传失败断网后根据响应头 `Upload-Offset` 继续重试当前块，最多重试 5 次。界面显示 MB/s 速度与剩余时间估算、取消按钮（发 `HEAD` 获取 offset 或关闭取消标志后不再发新块，已上传临时视频让云端自动过期清理）。若官方 `uploadURL` 本身支持简单 multipart POST 直传，则对小文件（≤50MB）提供简单直传分支（一次 POST multipart `file` 字段）。
     - 鉴权隔离：tus PATCH/POST 发往返回的 `uploadURL`（官方 `upload.cloudflare.com` 域或临时签名上传域，用**域名白名单 `upload.cloudflare.com` 后缀校验**），携带的是 URL 自带签名，**不要把 CF API Token Bearer 头发到视频上传主机**。
  2. **URL 拉取上传（Copy URL / Link）**：`POST /stream/copy` body `{ url: string, meta?: { name } }` —— 提供「从公网 URL 导入视频」表单（强制 https/http URL 校验）。
  3. **粘贴已有 video UID 绑定**：仅用于本机外部关联展示（不触发上传）。
- 详情抽屉：
  - 播放预览：播放器 `<video controls>` 直接加载接口返回的 `playback.hls`（m3u8）在 Chromium 原生支持有限，而 `playback.mp4` 或 iframe 嵌入官方播放器 `https://watch.videodelivery.net/{uid}`（需在 CSP `frame-src` 白名单放行 `https://customer-*.cloudflarestream.com` 与 `https://watch.videodelivery.net` —— 修改 `src/renderer/index.html` CSP 时只精确放行这两个官方视频域与 `https://iframe.cloudflarestream.com`，**不能用 `*` 通配 frame-src**）。简单做法：详情里提供 `<video controls src={playback.mp4}>`（若接口返回 mp4 地址）+ 「在系统浏览器打开官方播放器」按钮（`shell.openExternal` 打开官方 iframe 播放 URL，只放行固定官方域名白名单）。
  - 设置编辑：`PATCH .../stream/{uid}`（修改 `meta.name`、`requireSignedURLs` 开关、`allowedOrigins` 域名白名单、`watermark.id` 绑定水印、`thumbnailTimestampPct` 封面时间点、`allowedOrigins` 清空风险说明）。开启 `requireSignedURLs` 前弹窗警告「开启后未签名的公开播放 URL 将不可播放」，输入视频标题确认。写后 GET 核对 `requireSignedURLs`。
  - 下载/剪辑：生成下载链接接口（官方 `/stream/{uid}/downloads` 启用 MP4 下载，`GET/POST` 下载配置接口）展示 mp4 下载地址供复制或下载；剪辑（clip）创建新片段 `POST .../stream/clip` 若官方有接口则做时间段选择器（秒），以官方文档为准。
  - 字幕 Tracks：上传字幕文件（VTT）：官方上传字幕接口（`POST` multipart `file` 到 `/stream/{uid}/captions` 或 `/tracks/captions` 路径以官方 OpenAPI 为准）列表与删除；自动字幕生成 `POST` AI 生成字幕（**标注触发模型处理可能有费用**）。
  - 删除视频：`DELETE .../stream/{uid}` 输入视频名称确认。

### 7.4.2 Live Inputs 直播源

- 接口：`GET/POST .../stream/live_inputs`、`GET/PUT/DELETE .../stream/live_inputs/{live_input_id}`。
- 创建表单：`{ meta?: { name }, recording: { mode: 'automatic'|'off'|'record-without-audio' (枚举以官方复核), timeoutSeconds?: number }, allowedOrigins?: string[], useOriginal? }`。
- 详情显示 RTMPS 推流地址（`rtmps://live.cloudflare.com:443/live/`）与推流密钥 `streamKey` —— **streamKey 属于敏感凭证**：默认掩码显示 `••••••••` 配「显示/隐藏」切换按钮和复制按钮，不打印到日志；HLS/WebRTC 播放地址只读展示与复制。直播状态查询 `GET .../live_inputs/{id}/videos` 列出该源历史录制回放列表。

### 7.4.3 水印 Watermarks

- 列表与 CRUD：`GET/POST .../stream/watermarks`、`DELETE .../stream/watermarks/{watermark_id}`。
- 创建需图片 URL 或文件上传（官方上传 multipart 支持 `file` 或 `url` 参数），参数 `position`（`upperRight`/`upperLeft`/`lowerLeft`/`lowerRight`）、`scale`（0–1 小数）、`padding`/`margin`、`opacity`（0–1）、`transparency`/`rotate` 等以 schema 复核。预览叠加水印位置示意图（纯 CSS 小盒子展示 position 位置）。

## 7.5 Images 图片管理（`Product` 新增 `images`）

接口前缀：`/accounts/{account_id}/images/v1`。

- 图片列表：`GET /images/v1`（分页 page/per_page，或游标 cursor，按官方 `result_info` 字段兼容），展示 `id`（图片 ID）、文件名 `filename`、上传时间、`variants` 各尺寸 URL（缩略图 `<img>` 懒加载第一张）、是否要求签名 `requireSignedURLs`。支持按 `id` 或上传自定义 ID/元数据查询参数过滤（官方支持的 query 参数名）。
- 上传图片：
  1. **直接 multipart 上传**：`POST /images/v1` multipart `file` 部件（支持本地选择 `.jpg/.png/.webp/.gif/.svg/.avif` 图片文件，客户端校验文件大小 ≤20MB —— Cloudflare Images 上传上限以官方当前限制为准并在 UI 标注；读文件用主进程 Buffer，MIME 传真实 image type）+ 可选字段 `id`（自定义图片 ID）、`metadata`（JSON 字符串）、`requireSignedURLs`（`'true'/'false'` 字符串表单字段）。写后 GET `/images/v1/{image_id}` 核对。
  2. **URL 导入**：`POST /images/v1` body `{ url: string, requireSignedURLs?, id?, metadata? }`（JSON 或官方要求的格式按 schema 复核）。
  3. **Direct Creator Upload 预签名直传**：`POST /images/v1/direct_upload` body `{ requireSignedURLs?, id? }` 返回 `{ uploadURL, id }` —— 小图直接上传一步到位，首期实现方式 1 + 2 即可满足 95% 场景，方式 3 列为后续增强。
- Variants（图片尺寸变体）：
  - 列表与 CRUD：`GET/POST /accounts/{account_id}/images/v1/variants`、`PUT/DELETE .../variants/{variant_id}`。
  - body：`{ id (变体名称，如 thumbnail/medium/public，校验 `^[a-z0-9_-]{1,32}$`), options: { width: number, height: number, fit: 'scale-down'|'contain'|'cover'|'crop'|'pad', gravity?, metadata: 'none'|'keep'|'copyright' } }`（枚举以官方 Images variant options schema 复核，宽高各 ≤ 官方最大像素上限如 12000）。删除变体提示「绑定此变体的 URL 访问将失效」，输入变体名确认。
- 图片详情：显示各 variant 完整 URL（主图直链预览 + 复制单条/全部 URL 按钮，若自定义域名已绑定到 Images 提示当前 URL 域名），支持下载图片文件到本地（主进程 https 拉取 URL 后走 `saveBinary`，URL 必须严格来自接口返回的官方 HTTPS 域或用户预览域名白名单防 SSRF —— **防 SSRF 硬约束：主进程下载任意远程 URL 时必须做 DNS/IP 检查或只允许官方返回域，禁止把用户传入的内网 IP URL 交给无校验下载器读取云元数据 169.254.169.254**！详见 7.6）。
- 图片删除：`DELETE /images/v1/{image_id}` 输入图片文件名或 ID 确认。
- 账户级变换配置（Images / Transformations 全局设置）：Images 图片设置接口 `/images/v1/stats`（显示图片张数与存储占用，只读统计）与域名限制设置（若有公开 REST 则做开关，否则只读展示配置链接）。

## 7.6 远程 URL 下载与媒体加载的安全规则（新增主进程红线）

7.4 和 7.5 的「URL 下载到本地」涉及主进程发起出站 HTTP GET，必须防止成为 SSRF 代理：
- 只允许 `https:` 协议；URL 解析后 hostname 不得是裸 IP 字面量（拒绝 IPv4/IPv6 数字地址）；禁止 `localhost`、`.local`、`.internal` 或解析到私有 IP（10/8、172.16/12、192.168/16、127/8、169.254/16、fc00::/7、fe80::/10、::1）的域名（`dns.promises.lookup(hostname, { all: true })` 全部 IP 都必须是公网地址才放行，重定向 `redirect: 'error'` 绝不跟随到内网）。
- 响应大小上限 50MB（流式统计字节超限立即中止连接删除半成品临时文件）。
- 凭证隔离：主进程外部 URL 下载器**绝不自动附加 Cloudflare API Token 或 Cookie**。

## 7.7 测试与 Demo 要求

- 安全测试：模型输出含 `<script>alert(1)</script>` 在详情渲染后 DOM 中不出现可执行 script（用 React 渲染测试或断言组件无 `dangerouslySetInnerHTML`）；CSP meta 检查 `frame-src` 仅官方域名无 `*`；URL 下载器 SSRF 测试（`http://169.254.169.254/`、IPv6 `::1`、`http://localhost` 均被拒）。
- 媒体测试：multipart 图片上传 MIME 正确；tus 客户端在模拟服务器偏移校验错误时正确重发未确认字节；音频/图片 base64 IPC 超限拒绝。
- Demo：AI Gateway 网关配置表单、模拟 BYOK key 列表与创建后掩码、用量柱图与日志详情评分回读模拟、AutoRAG 模拟 3 篇文档检索命中（本地关键词打分）、多模态 Workers AI 演示响应（对话文本、向量数组、生成一张主进程动态生成的纯色渐变 PNG 图片字节、一段演示 WAV 音频头）；Stream 预置 4 个视频（1 个处理中进度 45%）与 2 个 Live Inputs（模拟 streamKey 掩码展示）；Images 预置 3 个变体与 6 张演示 SVG 图（本地生成 SVG Data URL 预览，零外网图片加载）。

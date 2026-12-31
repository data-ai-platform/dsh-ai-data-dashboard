# AI 数据看板（dsh-ai-data-dashboard）

基于 `dsh-ai-html-dashboard` 改造的 DeepSeek Harness 插件：在保留「分析结论 → 动态 HTML 看板」能力的同时，接入Axirow开放接口，支持管理**语义库**、**知识项**与**数据连接**。

## 功能概览

左侧保留两个入口：

- **数据语义库**：管理语义库、数据连接与知识项（内部页签：语义库 / 数据连接 / 知识项）。
- **看板**：内部按产物类型切换「HTML / PPT / 插画报告」，自动聚合本插件、`dsh-ai-visual-data-report` 与 `dsh-ai-html-report` 已生成并定位的产物，不再按插件来源分 tab；HTML 类型汇总动态看板、HTML 报告和各来源的 HTML 产物，PPT / 插画报告来自 visual-report。对应插件未启用时，只是少了该来源的产物，不显示安装提示。两个独立插件单独安装时仍保留自己的左侧入口，与 dashboard 同时启用时不会多出第三、第四个左侧边栏入口。

数据语义库内部页签：

- **语义库**：列表（支持 `repoType` 筛选与分页，类型只保留全部 / 我的 / 数据广场）、详情、新建、编辑名称/描述、删除（软删）。其中**数据广场语义库为只读**，不显示编辑/删除/添加知识项，只支持查看详情与知识项；我的语义库支持完整 CRUD。对应 OpenAPI action：`semantic_repo_list` / `semantic_repo_detail` / `semantic_repo_create` / `semantic_repo_update` / `semantic_repo_delete`。
- **数据连接**：列表（名称关键字）、详情、新建、编辑、删除、测试连通性。新建/编辑表单会读取 `data_connection_engines` 返回的引擎与字段描述，动态渲染连接参数；引擎列表不可用时支持手动填写 `engineCode` 和 JSON 参数。编辑时默认不修改 `params`，避免误覆盖已保存的密钥；可显式勾选「修改连接参数」。对应 action：`data_connection_engines` / `data_connection_list` / `data_connection_detail` / `data_connection_create` / `data_connection_update` / `data_connection_delete` / `data_connection_verify`。
  - **展开连接查看表并一键创建**：点击连接名称或「查看表」展开数据库/表列表，可搜索表、勾选多张表、选择「我的」语义库后一键创建知识项（`datasource_register`）。每张表提供「字段」入口：Axirow表节点带 `fields` / `columns` 时会展示字段名、类型和描述；当前开放接口的 `data_table_list` 不返回列信息，因此通常无法获取字段，界面会给出明确提示。
- **知识项**：**以语义库为维度管理**。选择语义库后查看其知识项（名称、itemId、描述），支持关键字过滤与「详情」弹窗；详情中展示字段名称、类型和描述。知识项不按数据连接分组。语义库列表中的每个库也提供「知识项」快捷入口。
  - **创建知识项**：仅我的语义库（非数据广场）支持创建。两种方式——「从数据连接添加」选择已有连接、数据库和表，调用 `datasource_register` 批量创建知识项；「上传文件」调用 multipart `file_upload` 上传文件创建非结构化知识项（单次 ≤ 25MB，支持 md/csv/txt/docx/pdf/ppt/pptx/图片/代码等）。数据广场语义库不显示添加入口，路由与 `knowledge_item_create` 工具也会拒绝（403 READ_ONLY）。
  - **读取**：使用 `repo_list` 并传 `need_item_detail=true` 返回各语义库的 `items` / `fields`；开放文档没有通用知识项更新/删除 action。
- **动态 HTML 看板**：支持两种生成入口：
  - 已有结论：`html_dashboard_generate` 传 `conclusion`，结论后自动拼接「请使用这个结论生成动态HTML看板，并将产物的详细路径写到结论中」。
  - 只有问题/需求：传 `question` 与 `repo_ids`，自动拼接「请使用所选知识库分析并生成动态HTML看板，并将产物的详细路径写到结论中」，由Axirow基于所选知识库分析并生成看板。
  - 两种方式都会传 `tool_info`：`{ tool_name: 'html-dashboard', html_style_name?, tool_code: 3 }`（仅在选择了报告样式时传 `html_style_name`），并支持轮询、产物定位与侧边栏预览、报告样式选择器、OAuth 登录/个人 Token。
  - **DSH 预览的数据查询**：每次读取 HTML 产物后，插件自动把旧的Axirow查询 `fetch('/external/knowledge-workshop/query/execute_dashboard_sql', ...)` 替换为同源路由 `/api/ai-dashboard/dashboard-sql`，并将请求包成 `{ action: 'execute_dashboard_sql', params: {...} }`。Host 侧使用插件 token 调用开放接口的 `execute_dashboard_sql` action；沙箱 iframe 通过注入的 `postMessage` 桥完成查询，无需Axirow浏览器的登录 Cookie。
- **聊天框上方的「看板」配置入口**：知识库与报告样式合并为聊天框上方的单个「看板」按钮，单独占一行、与输入框左边缘对齐，位于输入框卡片正上方；点开后参考会话框模型选择的浮层菜单，在菜单内分别进入「数据语义库」（多选，按会话保存）和「报告样式」进行配置。与 `dsh-ai-html-report` 同时启用时，聊天框里只保留这一个样式入口：`dsh-ai-html-report` 不再显示自己的「报告样式」下拉，在「看板」菜单里选择样式会同时同步给两个插件的生成工具；共存时样式范围沿用本菜单现有的 6 种（不含「科技蓝风」），`dsh-ai-html-report` 独立安装时仍保留自己的 7 种样式选择器。会话滚离底部查看历史输出时入口自动隐藏，回到底部后恢复，避免遮挡会话内容；入口所在区域还会在会话滚动区底部预留空白，避免固定在底部的输入区向上覆盖最后一条消息。新会话的 hero 布局同样会渲染 `conversation.input.dock`。`html_dashboard_generate` 会自动把选中的全部语义库作为 `repo_info: [{ type: 'table_repo', values: [repoId, ...] }]` 传给Axirow；也可通过工具参数 `repo_ids` / `repo_id` 显式指定。Agent 在用户未选知识库时会先调用 `semantic_repo_list` 拉取列表、推荐相关语义库并等待确认。未登录或登录失效时显示「请前往插件页面登录」，点击可直接打开插件详情页完成登录。
- **语义库「去对话」快捷入口**：语义库列表、语义库详情和知识项页中选中的语义库都提供「去对话」按钮；点击后跳回会话页，并自动把该语义库选中为看板的知识库。
- **语义库推荐问题**：仅为数据广场语义库（`repoType === "install"`）的卡片提供「推荐问题」展开区，调用 `repo_recommend_queries`（`repoIds`、`agentIds`、`pageNo`、`pageSize=3`），从响应 `data.list` 最多展示 3 条问题名称与描述，支持刷新。点击某个问题会创建新会话，自动选中该语义库作为知识库，并以 `/ai-data-dashboard` 技能前缀、附带「直接使用当前已选知识库生成看板，不再确认」的指令把问题预填到聊天框；用户发送时 DSH 会注入看板技能并直接调用 `html_dashboard_generate`，不再先推荐知识库或询问确认。
- **接口重试与错误提示**：客户端到 Host、Host 到Axirow（包括 OAuth token 换取、产物文件读取）的请求遇到网络异常或 408/425/429/5xx 等临时性错误时，最多自动重试 3 次（指数退避）；401 与业务错误不重试。重试耗尽后的错误提示会标明重试信息；推荐问题区和各列表页提供刷新按钮。
- **语义库列表缓存与预加载**：插件加载后立即预加载，之后每 10 分钟刷新我的语义库；**数据广场缓存 2 小时**，10 分钟预加载时仅在数据广场缓存过期或不存在时请求。数据广场只有返回非空列表时才写入缓存，空结果不缓存并清除旧的数据广场缓存，下次会重新请求。语义库页的「全部 / 我的 / 数据广场」和聊天框「数据语义库」选择器共用缓存，过期时先渲染旧列表再后台刷新；点击刷新或执行语义库写操作会失效缓存并重新加载。
- **会话内产物链接**：只识别 `https://axirow.ai/ai-chat?conversation=<id>` 这一种链接（必须是 `https`、域名 `axirow.ai`、路径 `/ai-chat`，并带 `conversation` 参数）。在 DSH 会话内左键点击时，客户端捕获点击、切到左侧「看板」面板，聚合产物中按 `conversationId` 匹配后自动选中对应产物类型并打开预览；不再拦截 `dsh://`、面板参数或其他域名/路径的 http(s) 链接。`html_dashboard_fetch_artifact` 返回的产物链接就是该格式，工具结果会提示助手把它放进回复；在外部浏览器点击则进入Axirow会话页。
- **界面入口可配置**：插件详情页的「界面入口」可分别关闭左侧边栏的「数据语义库」「看板」入口，以及聊天框上方的「看板」入口；关闭后对应插槽会注销，不再占位。设置立即生效并保存在当前浏览器。
- **未登录态统一的「去登录」入口**：数据语义库 / 数据连接 / 知识项页面的加载错误与弹窗错误、对话中的工具结果卡片，以及侧边栏产物预览的未登录状态，都提供「去登录」按钮；点击后会直接启动 OAuth 并在新窗口/标签页打开登录地址，不离开当前侧边栏，也不跳转插件详情页。登录完成后侧边栏会通过登录成功事件自动重新拉取数据。主页面账号栏和插件账号设置只在未登录、授权过期或等待授权时显示登录按钮；已登录后只显示「已登录」状态，不再显示「重新登录」按钮。

> 补充：`data_database_list` / `data_table_list` 仍作为 Agent 工具保留，用于查询数据连接下的数据库与表元数据；它们不属于知识项，也不在主面板的「知识项」页中按连接维度管理。开放接口不支持建库/删库/改表等 DDL。

## Agent 工具

所有工具与页面共用同一份 token 配置，不会在回复或日志中回显密钥。

### 语义库 / 知识项 / 数据连接

| 工具 | 用途 |
| --- | --- |
| `semantic_repo_list` | 查询语义库列表（`repoType`、`pageNo`、`pageSize`） |
| `semantic_repo_detail` | 查询语义库详情 |
| `semantic_repo_create` | 创建语义库（`name`、可选 `desc`） |
| `semantic_repo_update` | 更新语义库名称/描述（至少传一个） |
| `semantic_repo_delete` | 软删语义库（删除前向用户确认） |
| `knowledge_item_list` | 按 `repoId` 查询语义库下的知识项（只读，可选 `keyword`） |
| `knowledge_item_create` | 从已有数据连接把指定 `tableIds` 导入语义库创建知识项（`datasource_register`） |
| `data_connection_engines` | 查询可用引擎与连接参数字段描述 |
| `data_connection_list` | 查询自己的数据连接（可选 `keyword`） |
| `data_connection_detail` | 查询数据连接详情（不回传密钥） |
| `data_connection_create` | 创建数据连接（可自动生成 `requestId` 幂等键） |
| `data_connection_update` | 更新数据连接（可传 `confirm`） |
| `data_connection_delete` | 删除数据连接 |
| `data_connection_verify` | 测试已保存连接（`connectionId`）或未保存连接（`name` + `engineCode` + `params`） |
| `data_database_list` | 查询连接下的数据库节点（只读元数据） |
| `data_table_list` | 按 `parentPath` 查询数据库下的表（只读元数据） |

### HTML 看板（继承自 dsh-ai-html-dashboard）

| 工具 | 用途 |
| --- | --- |
| `html_dashboard_set_token` | 保存用户提供的个人 Token |
| `html_dashboard_oauth_login` / `html_dashboard_oauth_login_wait` | 发起并检查 OAuth2 授权 |
| `html_dashboard_generate` | 根据结论或问题 + 所选知识库发起动态 HTML 看板生成（`conclusion` / `question`、`repo_ids`，附带 `repo_info` 与 `tool_info`） |
| `html_dashboard_poll` | 等待生成完成取回结论 |
| `html_dashboard_fetch_artifact` | 定位 HTML 产物并返回Axirow链接 |

## OpenAPI 接入说明

- 单 endpoint 的 `POST { action, params }` 格式，鉴权使用 `Authorization: Bearer <token>`。
- `action=new` 固定附带调用方信息：`caller_type: "dsh"`、`caller: "dsh-ai-data-dashboard"`（插件包名）。
- 默认 `apiUrl` 为 `https://axirow.ai/external/abi_shakespeare/openapi/open/skills`（与基础插件及网关路径一致）。如直连文档中的 Dola 环境，可通过插件配置覆盖 `apiUrl`，例如 `https://dola.woa.com/abi_shakespeare/openapi/open/skills`。
- `connectionId` 在归一化层保存为字符串，调用Axirow action 前会转回文档要求的整数。
- Axirow `semantic_repo_list` 在部分环境对 `repoType=all` 会误返回空列表或响应较慢；查询「全部」时插件直接并行查询 `user`（我的）与 `install`（数据广场）两个分组并合并去重，避免等待 all 请求；当前页签再次点击会重新加载。
- 知识项列表使用Axirow只读 `repo_list`（`need_item_detail: true`），按语义库 `repo_id` 聚合 `items` 及其 `fields`；页面「详情」与 `knowledge_item_list` 均按语义库维度展示。
- 知识项创建：`knowledge-item-register` 路由调用 `datasource_register`（`repoId` + `datasourceConnectionId` + `tables`，可能耗时到分钟级，非幂等）；`knowledge-item-upload` 路由转发 multipart 到 `open/file_upload`（单次 ≤ 25MB）；两者均拒绝数据广场语义库（`market-` 开头，返回 403 READ_ONLY），`knowledge_item_create` 同样拒绝。
- 请求超时：普通平台接口默认 **30 秒**（配置项 `requestTimeoutMs`）；`datasource_register` 默认 180 秒，文件上传默认 120 秒；客户端遇到临时性 HTTP/网络错误最多重试 3 次，因此最长耗时还会叠加客户端重试。
- 看板查询：`POST /api/ai-dashboard/dashboard-sql` 校验 `queryId`、`sql` / `sqlTemplate`、`dashboardId`、`assetId`、`params`、`forceRefresh` 后转发为Axirow `execute_dashboard_sql` action；HTML 预览每次读取时自动完成地址与请求信封改写。
- `params` 中命中 `password` / `secret` / `token` / `credential` / `privateKey` / `accessKey` / `apiKey` 等字段会在返回浏览器和 Agent 前剔除；详情仅显示 `hasPassword`/`passwordSet` 状态。
- 浏览器侧路由位于 `/api/ai-dashboard/skills/*`，注册在 DSH 的 `connection.fetch` 上，仅本机会话所有者可访问；写请求会校验同源与 `application/json`。
- token 只保存在 Host 端 `tokenFile`（默认 `~/.dsh/ai-dashboard/token`），并同步到三个 AI 报告插件共用的 `sharedTokenFile`（默认 `~/.dsh/ai-shared/token`）及互为兜底的 `tokenFallbackFiles`；不会下发给浏览器。任一插件完成 Axirow OAuth 或保存个人 Token 后，其余插件会自动共用，旧版本遗留的三个 token 文件也会按最近写入时间参与迁移。

## 安装

在 DSH 的 **插件 → 添加插件** 中安装打包后的 `.tgz`，或指向本项目目录。安装后启用，并在插件页完成Axirow登录（OAuth 或个人 Token）。

> 独立的 `dsh-ai-html-report`（原 `dsh-ai-html-dashboard`）已使用自己的 `html_report_*` 工具和 `data-report-html-standalone` 技能，可以与本插件同时启用；本插件仍使用 `html_dashboard_*` 工具和 `ai-data-dashboard` 技能。两者同时启用时，左侧边栏保留本插件的「数据语义库」「看板」两个入口，`dsh-ai-html-report` 的 HTML 产物会汇总到「看板」的「HTML」类型页签，不再额外注册自己的左侧入口；它单独安装时仍保留独立的「数据看板」入口。
> `dsh-ai-visual-data-report` 同时启用时，它的 HTML / PPT / 插画报告产物会汇总到「看板」的对应类型页签，且不再单独注册自己的「报告产物」或「数据语义库」入口；`dsh-ai-html-report`、`dsh-ai-visual-data-report` 的聊天框报告样式都由本插件的「看板」菜单统一控制和同步。

## 开发与测试

```sh
npm install
npm run build      # 生成 lib/index.js 与 lib/client.js
npm test           # node --test
npm run typecheck  # 需要完整宿主类型声明
```

测试覆盖：响应归一化、知识项按语义库聚合、密钥剔除、OpenAPI action/参数映射、`repoType=all` 分组回退、路由校验与错误映射、Agent 工具输出、OAuth/HTML 原有流程、插件元数据与双语文案。

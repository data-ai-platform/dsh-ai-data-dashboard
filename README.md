# AI 数据看板（dsh-ai-dashboard）

基于 `dsh-ai-html-dashboard` 改造的 DeepSeek Harness 插件：在保留「分析结论 → HTML 看板」能力的同时，接入数据平台开放接口，支持管理**语义库**、**数据连接**，并浏览连接下的**数据项（数据库 / 表元数据）**。

## 功能概览

左侧新增「AI 数据看板」入口，主面板包含四个页签：

- **语义库**：列表（支持 `repoType` 筛选与分页）、详情、新建、编辑名称/描述、删除（软删）。对应 OpenAPI action：`semantic_repo_list` / `semantic_repo_detail` / `semantic_repo_create` / `semantic_repo_update` / `semantic_repo_delete`。
- **数据连接**：列表（名称关键字）、详情、新建、编辑、删除、测试连通性。新建/编辑表单会读取 `data_connection_engines` 返回的引擎与字段描述，动态渲染连接参数；引擎列表不可用时支持手动填写 `engineCode` 和 JSON 参数。编辑时默认不修改 `params`，避免误覆盖已保存的密钥；可显式勾选「修改连接参数」。对应 action：`data_connection_engines` / `data_connection_list` / `data_connection_detail` / `data_connection_create` / `data_connection_update` / `data_connection_delete` / `data_connection_verify`。
- **数据项**：选择数据连接，只读浏览数据库节点与表列表（`data_database_list` / `data_table_list`），支持关键字搜索、分页、按数据库 `path` 查询表。**平台开放接口中数据库与表是只读元数据节点，不支持建库/删库/改表等 DDL**，因此「数据项」页只提供查看，不提供写入。
- **HTML 看板**：保留原有分析结论生成 HTML、轮询、产物定位与侧边栏预览、产物列表、报告样式选择器、OAuth 登录/个人 Token。

> 说明：所给接口文档没有知识项（knowledge item）CRUD action；`数据项` 按文档中的「数据库与表」元数据节点实现为只读浏览，不编造不存在的写接口。

## Agent 工具

所有工具与页面共用同一份 token 配置，不会在回复或日志中回显密钥。

### 语义库 / 数据连接 / 数据项（新增）

| 工具 | 用途 |
| --- | --- |
| `semantic_repo_list` | 查询语义库列表（`repoType`、`pageNo`、`pageSize`） |
| `semantic_repo_detail` | 查询语义库详情 |
| `semantic_repo_create` | 创建语义库（`name`、可选 `desc`） |
| `semantic_repo_update` | 更新语义库名称/描述（至少传一个） |
| `semantic_repo_delete` | 软删语义库（删除前向用户确认） |
| `data_connection_engines` | 查询可用引擎与连接参数字段描述 |
| `data_connection_list` | 查询自己的数据连接（可选 `keyword`） |
| `data_connection_detail` | 查询数据连接详情（不回传密钥） |
| `data_connection_create` | 创建数据连接（可自动生成 `requestId` 幂等键） |
| `data_connection_update` | 更新数据连接（可传 `confirm`） |
| `data_connection_delete` | 删除数据连接 |
| `data_connection_verify` | 测试已保存连接（`connectionId`）或未保存连接（`name` + `engineCode` + `params`） |
| `data_database_list` | 查询连接下的数据库节点（只读） |
| `data_table_list` | 按 `parentPath` 查询数据库下的表（只读） |

### HTML 看板（继承自 dsh-ai-html-dashboard）

| 工具 | 用途 |
| --- | --- |
| `html_dashboard_set_token` | 保存用户提供的个人 Token |
| `html_dashboard_oauth_login` / `html_dashboard_oauth_login_wait` | 发起并检查 OAuth2 授权 |
| `html_dashboard_generate` | 根据结论发起 HTML 生成 |
| `html_dashboard_poll` | 等待生成完成取回结论 |
| `html_dashboard_fetch_artifact` | 定位 HTML 产物并返回数据平台链接 |

## OpenAPI 接入说明

- 单 endpoint 的 `POST { action, params }` 格式，鉴权使用 `Authorization: Bearer <token>`。
- 默认 `apiUrl` 为 `https://domery.ai/external/abi_shakespeare/openapi/open/skills`（与基础插件及网关路径一致）。如直连文档中的 Dola 环境，可通过插件配置覆盖 `apiUrl`，例如 `https://dola.woa.com/abi_shakespeare/openapi/open/skills`。
- `connectionId` 在归一化层保存为字符串，调用平台 action 前会转回文档要求的整数。
- 平台 `semantic_repo_list` 在部分环境对 `repoType=all` 误返回空列表；插件检测到后会改为查询 `user` / `install` / `biz` / `org` 分组并合并去重，因此「全部」也能看到自建与已安装语义库。
- `params` 中命中 `password` / `secret` / `token` / `credential` / `privateKey` / `accessKey` / `apiKey` 等字段会在返回浏览器和 Agent 前剔除；详情仅显示 `hasPassword`/`passwordSet` 状态。
- 浏览器侧路由位于 `/api/ai-dashboard/skills/*`，注册在 DSH 的 `connection.fetch` 上，仅本机会话所有者可访问；写请求会校验同源与 `application/json`。
- token 只保存在 Host 端 `tokenFile`（默认 `~/.dsh/ai-dashboard/token`），不会下发给浏览器。

## 安装

在 DSH 的 **插件 → 添加插件** 中安装打包后的 `.tgz`，或指向本项目目录。安装后启用，并在插件页完成数据平台登录（OAuth 或个人 Token）。

> 如果同时启用旧的 `dsh-ai-html-dashboard`，两者都会注册 HTML 工具与面板，建议只启用本插件以避免重复。

## 开发与测试

```sh
npm install
npm run build      # 生成 lib/index.js 与 lib/client.js
npm test           # node --test
npm run typecheck  # 需要完整宿主类型声明
```

测试覆盖：响应归一化、密钥剔除、OpenAPI action/参数映射、路由校验与错误映射、Agent 工具输出、OAuth/HTML 原有流程、插件元数据与双语文案。

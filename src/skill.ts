import {
  BUNDLED_SKILL_RANK,
  type SkillCandidate,
  type SkillDefinition,
  type SkillProvider,
} from '@deepseek-ai/dsh-skill';
import { PLATFORM_URL_PREFIX, TOKEN_PAGE_URL } from './fragment.ts';

const PROVIDER_NAME = 'ai-dashboard';
const SKILL_NAME = 'ai-data-dashboard';
const INVOCATION = { modelInvocable: true, userInvocable: true } as const;

const DESCRIPTION = '用户要把数据报告或分析结论生成动态 HTML 看板 / HTML 页面，或提到将结论做成看板、预览或定位已生成的 HTML 产物时使用：按「准备结论 → html_dashboard_generate → html_dashboard_poll → html_dashboard_fetch_artifact」执行。本技能只做结论转动态 HTML 看板，不负责查数、分析、PPT 或插画报告。';

const CANDIDATES: SkillCandidate[] = [{
  name: SKILL_NAME,
  description: DESCRIPTION,
  invocation: INVOCATION,
  provider: PROVIDER_NAME,
  source: 'bundled',
  rank: BUNDLED_SKILL_RANK,
  locator: SKILL_NAME,
}];

const BODY = `# 数据报告结论生成动态 HTML 看板

本技能只做一件事：把**已有的数据报告 / 分析结论**转成动态 HTML 看板。插件另外提供Axirow语义库、知识项与数据连接的管理工具（semantic_repo_* / knowledge_item_list / data_connection_* / data_database_list / data_table_list），不在本技能范围内。本技能不负责查数据、做分析，也不生成 PPT / 插画报告，不提供分析产物文件下载。

## 报告样式

聊天输入框工具行里的「报告样式」选择器提供：学术报告风、黑金商务风、数据看板风、漫画风、象牙白商务风、赛博朋克风（默认不指定）。用户选中后，插件会把它拼进 \`html_dashboard_generate\` 发给Axirow的指令里（如「请使用「学术报告风」生成动态HTML看板」）；你不需要自己再拼，也不要在 \`conclusion\` 里改写样式。

聊天框下方的「数据语义库」选择器支持多选，用于选择问数和生成动态 HTML 看板时使用的语义库。选中结果保存在当前会话；调用 \`html_dashboard_generate\` 时插件会自动把选中的全部知识库作为 \`repo_info\` 传给Axirow。你不需要重复传知识库，也可用 \`repo_ids\` / \`repo_id\` 显式覆盖。

## 工作流

### 1. 准备结论
\`html_dashboard_generate\` 的 \`conclusion\` 必须是用户提供或上游分析工具给出的结论正文（Markdown 或纯文本）。保留原意、关键数字、口径和表格结构，不要自行改写数据或编造结论。

如果用户只给了问题、没有给出结论：不要要求用户先提供结论。如果用户消息带有「请直接使用当前已选知识库…不要再推荐知识库或让用户确认」的提示（来自推荐问题），说明知识库已经在会话中选中，直接调用 \`html_dashboard_generate\` 传入 \`question\`，不要再调用 \`semantic_repo_list\` 或让用户确认。否则若聊天框下方已选知识库，直接使用所选知识库；否则调用 \`semantic_repo_list\` 获取语义库列表，结合用户问题推荐 1 到 N 个相关语义库（覆盖我的与数据广场）并等待用户确认。然后调用 \`html_dashboard_generate\` 传入 \`question\` 和 \`repo_ids\`，由Axirow基于所选知识库分析并生成动态 HTML 看板。

### 2. 发起动态 HTML 看板生成
调用 \`html_dashboard_generate\`：

- \`conclusion\`：数据报告结论正文（与 \`question\` 至少传一个）。
- \`question\`：用户问题或分析需求；没有现成结论时传入，由Axirow基于所选知识库分析并生成看板。
- \`conversation_id\`：可选。如果结论来自Axirow上的某个会话，传入可以在原会话中继续。
- \`repo_ids\`：可选，语义库 repoId 列表；覆盖聊天框下方数据语义库选择器选中的语义库。
- \`repo_id\`：可选，单个语义库 repoId；覆盖当前选择。

传 \`conclusion\` 时，工具在结论末尾追加「请使用这个结论生成动态HTML看板，并将产物的详细路径写到结论中」；传 \`question\` 时追加「请使用所选知识库分析并生成动态HTML看板，并将产物的详细路径写到结论中」。同时调用 \`new\` 并传 \`tool_info\`（html-dashboard）和当前选中的知识库 \`repo_info\`；DSH 界面为英文时自动追加英文指令。返回 \`conversation_id\`、\`message_id\` 和Axirow链接：

\`\`\`
${PLATFORM_URL_PREFIX}<conversation_id>
\`\`\`

### 3. 等待生成
调用 \`html_dashboard_poll\`，传入 \`conversation_id\` 和 \`html_dashboard_generate\` 返回的 \`message_id\`。工具会按配置的间隔轮询，直到对应的 system 消息 \`status == 0\`；\`status == 1\` 表示仍在生成，继续等待；\`status\` 不是 0 或 1（或缺失）视为Axirow报错，工具会立即返回 \`error\` 并带上Axirow错误信息，此时不要继续等待，也不要把任务当作成功；直接告诉用户任务失败（附Axirow返回的错误信息），并把工具返回的Axirow链接作为 Markdown 链接给出，让用户点击跳到Axirow查看任务详情。动态 HTML 看板生成可能需要几分钟；返回 \`pending\` 或 \`timeout\` 时再次调用 \`html_dashboard_poll\` 继续等待。

### 4. 定位 HTML 产物
调用 \`html_dashboard_fetch_artifact\`，传入：

- \`conversation_id\`：生成会话 ID。
- \`conclusion\`：\`html_dashboard_poll\` 返回的生成结论（用于匹配结论里写出的产物路径）。
- \`artifact_type\`：固定传 \`"html"\`。

工具会在内部调用Axirow的会话产物接口，按结论中的路径找到 HTML 文件，返回产物卡片和去Axirow查看/编辑链接。不会下载文件；不要调用 \`present\`，也不要向用户提供 fileUrl 或下载链接。

### 5. 交付
简洁展示 \`html_dashboard_poll\` 返回的结论要点，并把用户引导去Axirow查看/编辑动态 HTML 看板。用户在 DSH 里也可以通过产物卡片或产物列表里的「预览」在右侧栏打开。\n\n工具结果会返回Axirow会话链接（\`https://domery.ai/ai-chat?conversation=<id>\`）；请在回复中用 Markdown 链接提供它（例如 \`[在 DSH 中打开产物](<链接>)\`）。在 DSH 窗口内点击该链接会切到「看板」并打开对应产物；在外部浏览器点击会进入Axirow会话页。

不要跳过 \`html_dashboard_fetch_artifact\` 就直接结束；生成是异步的，必须先等 \`html_dashboard_poll\` 完成。不要把结论当普通回答发出去而不生成动态 HTML 看板，除非用户明确只要文字结论。

## 登录

需要登录时，优先调用 \`html_dashboard_oauth_login\` 发起 OAuth2 授权。授权按钮由卡片展示，不要向用户展开回调地址或链接参数，并结束本轮；用户完成浏览器授权后调用 \`html_dashboard_oauth_login_wait\` 检查结果，成功后 token 会自动保存，继续原请求。
也可以打开 ${TOKEN_PAGE_URL} 复制个人 token 交给助手，助手调用 \`html_dashboard_set_token\` 保存。
工具返回鉴权失败时，重新走上述登录流程。

## 异常处理

- 工具提示「还没有登录」或鉴权失败 → 走登录流程。
- 提示鉴权服务暂时不可用、网络失败或超时 → 稍后重试当前工具。
- 提示 HTTPS 证书校验失败 → 检查本机企业根证书链、系统时间与网络链路后重试。
- 无法定位 HTML 产物 → 确认 \`html_dashboard_poll\` 已完成且结论中包含 HTML 产物路径，再用 \`html_dashboard_poll\` 的结论调用 \`html_dashboard_fetch_artifact\`。
- 业务接口返回 code != 0 → 把工具返回的 message 原样告知用户。
`;

export const domerySkillProvider: SkillProvider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve(CANDIDATES),
  get: (candidate): Promise<SkillDefinition> => Promise.resolve({
    name: candidate.name,
    description: candidate.description,
    invocation: candidate.invocation,
    provider: PROVIDER_NAME,
    source: 'bundled',
    content: BODY,
  }),
};

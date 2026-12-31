import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import { reportActivity } from './activity.ts';
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DomeryApiError, makeDomeryApi } from './api.ts';
import { artifactsFileFor, extractHtmlTitle, fallbackArtifactTitle, recordArtifact } from './artifacts-store.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import { normalizeReportStyle, reportStyleLabel, reportStylePlatformName } from './styles.ts';
import { readBestToken } from './token-store.ts';
import type { DomeryConfig } from './config.ts';
import {
  createDomeryOAuth,
  type DomeryOAuth,
  type OAuthLoginResult,
} from './oauth.ts';
import {
  conversationIdFrom,
  domeryMetaFrom,
  messageIdFrom,
  normalizeWorkspaceFiles,
  platformUrl,
  pollMessageState,
  selectArtifactFile,
  withDshPluginName,
  type DomeryMeta,
} from './fragment.ts';

export const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', required: true },
    payload: { type: 'json', required: true },
  },
} as const;

export type ToolValue = { text: string; payload: JsonValue };

const ARTIFACT_LABEL = 'HTML';

/** 工具文案跟随 DSH 界面语言：中文 / 英文，其他语言回退英文。 */
export type ToolLocale = 'zh' | 'en';

export function normalizeToolLocale(value: unknown): ToolLocale {
  return typeof value === 'string' && value.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export interface DomeryToolOptions {
  jobs?: ReturnType<typeof reportActivity>;
  getLocale?: () => ToolLocale;
  /** 聊天框风格选择器当前选中的报告风格 id；空串表示默认风格。 */
  getStyle?: () => string;
  /** 聊天框知识库选择器当前选中的语义库 repoId；空串表示不使用知识库。 */
  getRepoId?: (exec: unknown) => string;
  /** 聊天框知识库选择器当前选中的全部语义库 repoId（支持多选）。 */
  getRepoIds?: (exec: unknown) => string[];
}

function asPayload(meta: DomeryMeta): JsonValue {
  return meta as unknown as JsonValue;
}

function output(meta: DomeryMeta, text: string): ToolValue {
  return { text, payload: asPayload(meta) };
}

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return resolve(path);
}

export async function readToken(config: DomeryConfig): Promise<string> {
  return readBestToken(config);
}

export function noToken(config: DomeryConfig): ToolValue {
  const file = expandHome(config.tokenFile);
  return output(
    { kind: 'domery-token', tokenFile: file, hasToken: false },
    `还没有登录。请先调用 html_dashboard_oauth_login 发起 OAuth2 登录，或打开 ${withDshPluginName(config.tokenPageUrl)} 复制 token，交给助手调用 html_dashboard_set_token 写入 ${file} 后重试。`,
  );
}

function describeError(error: unknown, config: DomeryConfig): string {
  if (error instanceof DomeryApiError) {
    switch (error.kind) {
      case 'auth':
        return `鉴权失败（${error.message}）。请调用 html_dashboard_oauth_login 重新登录，或打开 ${withDshPluginName(config.tokenPageUrl)} 重新取 token 后调用 html_dashboard_set_token 保存。`;
      case 'auth-service':
        return `鉴权服务暂时不可用（${error.message}），与 token 无关，请稍后重试。`;
      case 'ssl':
        return `HTTPS 证书校验失败（${error.message}）。检查本机企业根证书链、系统时间与网络链路后重试。`;
      case 'timeout':
        return `请求超时（${error.message}），请稍后重试。`;
      case 'network':
        return `网络请求失败（${error.message}），确认网络可达后重试。`;
      default:
        return `业务接口返回错误：${error.message}`;
    }
  }
  return `调用失败：${error instanceof Error ? error.message : String(error)}`;
}

export function errorOutput(error: unknown, config: DomeryConfig, tool: string): ToolValue {
  const kind = error instanceof DomeryApiError ? error.kind : 'business';
  const message = describeError(error, config);
  return output({
    kind: 'domery-error',
    tool,
    message,
    errorKind: kind,
    tokenPageUrl: withDshPluginName(config.tokenPageUrl),
  } as DomeryMeta, message);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((done) => {
    if (signal?.aborted || ms <= 0) return done();
    const onAbort = () => {
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      done();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function titleFor(meta: DomeryMeta): string {
  switch (meta.kind) {
    case 'domery-token': return `Token · ${meta.hasToken ? '已写入' : '待配置'}`;
    case 'domery-oauth': {
      switch (meta.status) {
        case 'pending': return '授权 · 待授权';
        case 'authorized': return '授权 · 已授权';
        case 'failed': return '授权 · 失败';
        case 'expired': return '授权 · 已过期';
        default: return 'sign-in';
      }
    }
    case 'domery-artifact-request': return `${ARTIFACT_LABEL} · 已发起`;
    case 'domery-artifact': return `${ARTIFACT_LABEL} · ${meta.fileName || '产物'}`;
    case 'domery-poll': return `HTML 生成结果 · ${meta.status}`;
    case 'domery-error': return `Axirow · ${meta.tool} 调用失败`;
  }
}

function oauthLoginText(): string {
  return '已生成授权链接。请在下方卡片中点击「去Axirow授权」完成授权，完成后调用 html_dashboard_oauth_login_wait 检查登录结果。';
}

function oauthWaitText(result: OAuthLoginResult): string {
  switch (result.status) {
    case 'authorized':
      return 'Axirow授权成功，token 已保存。可以继续调用Axirow工具。';
    case 'pending':
      return '授权尚未完成。请让用户点击卡片中的「去Axirow授权」完成授权，然后再调用 html_dashboard_oauth_login_wait。';
    case 'failed':
      return `Axirow授权失败：${result.message}。请重新调用 html_dashboard_oauth_login 发起授权。`;
    case 'expired':
      return 'Axirow授权已过期，请重新调用 html_dashboard_oauth_login 发起授权。';
    default:
      return '当前没有进行中的Axirow授权，请先调用 html_dashboard_oauth_login。';
  }
}

function resultPresenter(_args: unknown, result: { isError: boolean; meta?: JsonValue }) {
  if (result.isError) return undefined;
  const meta = domeryMetaFrom(result.meta);
  return meta ? { card: 'generic' as const, title: titleFor(meta) } : undefined;
}

export function domeryTools(
  config: DomeryConfig,
  oauth?: DomeryOAuth,
  options: DomeryToolOptions = {},
): ToolDefinition[] {
  const jobs = options.jobs ?? reportActivity(config.maxWaitMs);
  const auth = oauth ?? createDomeryOAuth(config);
  const currentLocale = (): ToolLocale => options.getLocale?.() ?? 'zh';
  const currentStyle = (): string => normalizeReportStyle(options.getStyle?.() ?? '');
  const buildLocale = currentLocale();
  const apiFor = (
    token: string,
    signal?: AbortSignal,
    timeoutMs = config.requestTimeoutMs,
  ) => makeDomeryApi({
    apiUrl: config.apiUrl,
    token,
    timeoutMs,
  }, fetch, signal);

  const setToken = defineTool({
    name: 'html_dashboard_set_token',
    description: '保存Axirow token。用户从Axirow Token 页面复制 token 并交给助手时调用；后续所有Axirow工具都从该文件读取 token。参数 token 为用户给出的原始 token 字符串。',
    parameters: {
      token: { type: 'string', required: true, description: '用户从Axirow Token 页面复制的 token' },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args): Promise<ToolValue> {
      const token = args.token.trim();
      if (!token) throw new Error('html_dashboard_set_token: token 是必填参数');
      const file = expandHome(config.tokenFile);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, token, { encoding: 'utf8', mode: 0o600 });
      await chmod(file, 0o600).catch(() => undefined);
      return output(
        { kind: 'domery-token', tokenFile: file, hasToken: true },
        `Token 已写入 ${file}（权限 600）。接下来可以调用 html_dashboard_generate，把数据报告结论生成动态 HTML 看板。`,
      );
    },
    presentCall: () => ({ card: 'generic', title: '保存 Token', kind: 'other' }),
    presentResult: resultPresenter,
  });

  const oauthLogin = defineTool({
    name: 'html_dashboard_oauth_login',
    description: '发起Axirow授权登录（公开客户端 + PKCE）。授权链接显示在卡片中；没有 token 或鉴权失败时调用。让用户在浏览器完成授权，再调用 html_dashboard_oauth_login_wait 获取结果。',
    parameters: {},
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(): Promise<ToolValue> {
      try {
        const result = auth.startLogin();
        const meta = {
          kind: 'domery-oauth' as const,
          status: result.status,
          authorizeUrl: result.authorizeUrl,
          message: result.message,
          detail: result.detail ?? '',
          source: 'ai-dashboard',
        };
        return output(meta, oauthLoginText());
      } catch (error) {
        return errorOutput(error, config, 'html_dashboard_oauth_login');
      }
    },
    presentCall: () => ({ card: 'generic', title: '授权登录', kind: 'other' }),
    presentResult: resultPresenter,
  });

  const oauthLoginWait = defineTool({
    name: 'html_dashboard_oauth_login_wait',
    description: '等待并检查Axirow授权结果。用户完成浏览器授权后调用；授权成功会保存 token，随后可以继续调用其他Axirow工具。',
    parameters: {},
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(): Promise<ToolValue> {
      try {
        const result = await auth.waitForLogin();
        const meta = {
          kind: 'domery-oauth' as const,
          status: result.status,
          authorizeUrl: result.authorizeUrl,
          message: result.message,
          detail: result.detail ?? '',
          source: 'ai-dashboard',
        };
        return output(meta, oauthWaitText(result));
      } catch (error) {
        return errorOutput(error, config, 'html_dashboard_oauth_login_wait');
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Axirow · 检查授权', kind: 'fetch' }),
    presentResult: resultPresenter,
  });

  const instruction = {
    zh: '请使用这个结论生成动态HTML看板，并将产物的详细路径写到结论中',
    en: 'Please generate a dynamic HTML dashboard from this conclusion and write the artifact path into the conclusion.',
  } as const;
  const legacyInstructions = [
    '请使用这个结论生成html，并将产物的详细路径写到结论中',
    'Please generate an HTML page from this conclusion and write the artifact path into the conclusion.',
  ];
  const questionInstruction = {
    zh: '请使用所选知识库分析并生成动态HTML看板，并将产物的详细路径写到结论中',
    en: 'Please analyze the question using the selected knowledge bases, generate a dynamic HTML dashboard, and write the artifact path into the conclusion.',
  } as const;

  /** 聊天框选了报告风格时，把它拼到发给Axirow的指令里。 */
  const styleInstruction = (style: string, locale: ToolLocale): string => {
    const label = reportStyleLabel(style, locale);
    return locale === 'zh'
      ? `请使用「${label}」生成动态HTML看板。`
      : `Please use the "${label}" style for the dynamic HTML dashboard.`;
  };

  const makeHtml = defineTool({
    name: 'html_dashboard_generate',
    description: buildLocale === 'en'
      ? `Start dynamic HTML dashboard generation on Axirow from either a data report conclusion or a user question plus selected knowledge bases. For a conclusion, appends "${instruction.en}" and calls new with tool_info html-dashboard. For a question only (no conclusion), appends "${questionInstruction.en}" and sends the selected knowledge bases as repo_info so Axirow analyzes the question and generates the dashboard. Pass conclusion or question (at least one); optionally pass repo_ids or repo_id to select knowledge bases, otherwise the knowledge bases selected under the composer are used. Optionally pass conversation_id to continue an existing analysis conversation. Returns conversation_id and message_id; then call html_dashboard_poll and html_dashboard_fetch_artifact (artifact_type="html") to locate the artifact and get its link. Never download the file.`
      : `根据数据报告结论或用户问题（配合所选知识库）在Axirow发起动态 HTML 看板生成。传 conclusion 时在结论末尾追加「${instruction.zh}」；只传 question 时追加「${questionInstruction.zh}」，并把所选知识库作为 repo_info 发给Axirow，由Axirow基于知识库分析并生成看板。至少传 conclusion 或 question 之一；可用 repo_ids（或 repo_id）显式指定知识库，未传时自动使用聊天框下方选择的知识库；可选传 conversation_id 在原会话中继续。调用 new 时同时传 tool_info（html-dashboard）。返回 conversation_id 和 message_id；接着用 html_dashboard_poll 等待完成，再用 html_dashboard_fetch_artifact（artifact_type="html"）定位产物并给出Axirow查看链接，不下载文件。`,
    parameters: {
      conclusion: {
        type: 'string',
        description: buildLocale === 'en'
          ? 'Data report conclusion text (Markdown or plain text); provide conclusion or question'
          : '数据报告结论正文（Markdown 或纯文本）；与 question 至少传一个',
      },
      question: {
        type: 'string',
        description: buildLocale === 'en'
          ? 'User question or analysis request when no conclusion exists; Axirow analyzes it with the selected knowledge bases and generates the dashboard'
          : '用户的问题或分析需求；没有现成结论时使用，Axirow会基于所选知识库分析并生成看板',
      },
      conversation_id: {
        type: 'string',
        description: buildLocale === 'en'
          ? 'Optional source conversation_id; the dashboard request is appended to that conversation'
          : '可选，原分析会话的 conversation_id；传入后在原会话中继续',
      },
      repo_id: {
        type: 'string',
        description: buildLocale === 'en'
          ? 'Optional single semantic library repoId; overrides the knowledge bases selected under the composer'
          : '可选，单个语义库 repoId；显式指定时覆盖聊天框下方的选择',
      },
      repo_ids: {
        type: 'array',
        items: { type: 'string' },
        description: buildLocale === 'en'
          ? 'Optional semantic library repoId list; overrides the knowledge bases selected under the composer'
          : '可选，语义库 repoId 列表（可多选）；显式指定时覆盖聊天框下方的选择',
      },
    } as const,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      return jobs.run('generate', args, async () => {
        const locale = currentLocale();
        const conclusion = args.conclusion?.trim() ?? '';
        const question = args.question?.trim() ?? '';
        if (!conclusion && !question) {
          throw new Error(`html_dashboard_generate: ${locale === 'en' ? 'conclusion or question is required' : 'conclusion 与 question 至少传一个'}`);
        }
        const sourceConversationId = args.conversation_id?.trim() ?? '';
        const explicitRepoIds = (args.repo_ids ?? [])
          .map((id) => id.trim())
          .filter(Boolean);
        const singleRepoId = args.repo_id?.trim() ?? '';
        const optionRepoIds = options.getRepoIds?.(exec)
          ?? (options.getRepoId ? [options.getRepoId(exec)] : []);
        const repoIds = [...new Set(
          explicitRepoIds.length > 0
            ? explicitRepoIds
            : singleRepoId
              ? [singleRepoId]
              : optionRepoIds.map((id) => id.trim()).filter(Boolean),
        )];
        const token = await readToken(config);
        if (!token) return noToken(config);

        const useConclusion = conclusion !== '';
        const baseInstruction = useConclusion ? instruction : questionInstruction;
        let baseText = useConclusion ? conclusion : question;
        if (useConclusion) {
          for (const legacy of legacyInstructions) {
            if (baseText.includes(legacy)) {
              baseText = baseText.replace(legacy, baseInstruction[locale]);
            }
          }
        }
        const alreadyInstructed = baseText.includes(instruction.zh)
          || baseText.includes(instruction.en)
          || baseText.includes(questionInstruction.zh)
          || baseText.includes(questionInstruction.en);
        const style = currentStyle();
        const parts = [baseText];
        if (!alreadyInstructed) parts.push(baseInstruction[locale]);
        if (style) parts.push(styleInstruction(style, locale));
        const content = parts.join('\n\n');
        const styleName = reportStylePlatformName(style);
        const toolInfo = {
          tool_name: 'html-dashboard',
          ...(styleName ? { html_style_name: styleName } : {}),
          tool_code: 3,
        };
        const repoInfo = repoIds.length > 0
          ? [{ type: 'table_repo' as const, values: repoIds }]
          : undefined;
        try {
          const result = await apiFor(token, exec.signal).newConversation({
            content,
            ...(sourceConversationId ? { conversation_id: sourceConversationId } : {}),
            ...(repoInfo ? { repo_info: repoInfo } : {}),
            tool_info: toolInfo,
          });
          const conversationId = conversationIdFrom(result) || sourceConversationId;
          if (!conversationId) throw new Error('Axirow没有返回 conversation_id');
          const messageId = messageIdFrom(result);
          const link = platformUrl(config.platformUrlPrefix, conversationId);
          const meta: DomeryMeta = {
            kind: 'domery-artifact-request',
            artifactType: 'html',
            conversationId,
            messageId,
            platformUrl: link,
            followup: Boolean(sourceConversationId),
          };
          const styleNote = style
            ? (locale === 'en'
              ? ` Report style: ${reportStyleLabel(style, 'en')}.`
              : `报告样式：${reportStyleLabel(style, 'zh')}。`)
            : '';
          const repoNote = repoIds.length > 0
            ? (locale === 'en'
              ? ` Knowledge bases: ${repoIds.join(', ')}.`
              : `知识库：${repoIds.join('、')}。`)
            : '';
          const text = (locale === 'en'
            ? `Dynamic HTML dashboard generation started: conversation_id=${conversationId}${messageId ? `, message_id=${messageId}` : ''}. `
              + `Call html_dashboard_poll with conversation_id${messageId ? ' and message_id' : ''} until it finishes, `
              + `then call html_dashboard_fetch_artifact with conversation_id, artifact_type="html" and the html_dashboard_poll conclusion to get the artifact card and the link. `
              + `Do not download the file, do not call present. View / edit on Axirow: ${link}`
            : `已发起动态 HTML 看板生成，conversation_id=${conversationId}${messageId ? `，message_id=${messageId}` : ''}。`
              + `请调用 html_dashboard_poll（传入 conversation_id${messageId ? ' 和 message_id' : ''}）等待完成，`
              + `完成后调用 html_dashboard_fetch_artifact（传入 conversation_id、artifact_type="html" 和 html_dashboard_poll 返回的结论）获取产物卡片和去Axirow查看/编辑链接。`
              + `不要下载文件，也不要调用 present。去Axirow查看/编辑：${link}`) + styleNote + repoNote;
          return output(meta, text);
        } catch (error) {
          return errorOutput(error, config, 'html_dashboard_generate');
        }
      }, exec.signal);
    },
    presentCall: () => ({ card: 'generic', title: '发起动态 HTML 看板', kind: 'fetch' }),
    presentResult: resultPresenter,
  });

  const html_dashboard_poll = defineTool({
    name: 'html_dashboard_poll',
    description: '轮询Axirow HTML 生成会话结果，直到对应的 system 消息 status 为 0 后返回生成结论。status 1 表示处理中继续等待；status 不是 0 或 1（或缺失）视为Axirow报错，立即返回 error。传入 html_dashboard_generate 返回的 conversation_id；如果工具返回了 message_id，建议一并传入，避免取到旧消息。单次调用默认最长等待 30 分钟（maxWaitMs=1800000），仍在处理时返回 pending 或 timeout，可再次调用继续等待。',
    parameters: {
      conversation_id: {
        type: 'string',
        required: true,
        description: 'html_dashboard_generate 返回的 conversation_id',
      },
      message_id: {
        type: 'string',
        description: '可选，html_dashboard_generate 返回的 message_id；传入后只等待这条消息',
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      return jobs.run('poll', args, async () => {
        const conversationId = args.conversation_id.trim();
        if (!conversationId) throw new Error('html_dashboard_poll: conversation_id 是必填参数');
        const expectedMessageId = args.message_id?.trim() || undefined;
        const token = await readToken(config);
        if (!token) return noToken(config);

        const link = platformUrl(config.platformUrlPrefix, conversationId);
        const api = apiFor(token, exec.signal);
        const started = Date.now();
        let attempts = 0;
        while (true) {
          attempts += 1;
          try {
            const result = await api.listMessages(conversationId);
            const polled = pollMessageState(result, expectedMessageId);
            if (polled?.state === 'complete') {
              return output({
                kind: 'domery-poll',
                conversationId,
                platformUrl: link,
                status: 'complete',
                content: polled.content,
                attempts,
                waitedMs: Date.now() - started,
                message: 'HTML 生成完成',
              }, `${polled.content}\n\n去Axirow查看/编辑：${link}`);
            }
            if (polled?.state === 'error') {
              const statusLabel = polled.status === '' ? '空' : polled.status;
              const detail = polled.message ? `：${polled.message}` : '';
              const reason = `Axirow返回错误状态（status=${statusLabel}）${detail}`;
              return output({
                kind: 'domery-poll',
                conversationId,
                platformUrl: link,
                status: 'error',
                content: '',
                attempts,
                waitedMs: Date.now() - started,
                message: reason,
              }, `任务失败：${reason}\n请去Axirow查看任务详情：${link}`);
            }
          } catch (error) {
            const reason = describeError(error, config);
            return output({
              kind: 'domery-poll',
              conversationId,
              platformUrl: link,
              status: 'error',
              content: '',
              attempts,
              waitedMs: Date.now() - started,
                message: reason,
            }, `任务失败：${reason}\n请去Axirow查看任务详情：${link}`);
          }

          const waitedMs = Date.now() - started;
          if (waitedMs >= config.maxWaitMs) {
            return output({
              kind: 'domery-poll',
              conversationId,
              platformUrl: link,
              status: 'timeout',
              content: '',
              attempts,
              waitedMs,
              message: `已等待 ${Math.round(waitedMs / 1000)} 秒，Axirow仍在处理。`,
            }, `已等待 ${Math.round(waitedMs / 1000)} 秒仍在处理。再次调用 html_dashboard_poll 继续等待，或去Axirow查看/编辑：${link}`);
          }
          await sleep(Math.min(config.pollIntervalMs, config.maxWaitMs - waitedMs), exec.signal);
          if (exec.signal?.aborted) {
            return output({
              kind: 'domery-poll',
              conversationId,
              platformUrl: link,
              status: 'pending',
              content: '',
              attempts,
              waitedMs: Date.now() - started,
              message: '轮询已中止',
            }, `轮询已中止，可再次调用 html_dashboard_poll 继续等待。去Axirow查看/编辑：${link}`);
          }
        }
      }, exec.signal);
    },
    presentCall: () => ({ card: 'generic', title: '等待 HTML 生成结果', kind: 'fetch' }),
    presentResult: resultPresenter,
  });

  const fetchArtifact = defineTool({
    name: 'html_dashboard_fetch_artifact',
    description: '在 HTML 生成会话完成后定位 HTML 产物并返回去Axirow查看/编辑链接：传 conversation_id、html_dashboard_poll 返回的结论和 artifact_type="html"。工具内部会读取Axirow会话产物列表，按结论中的产物路径找到对应的 HTML 文件，返回产物卡片和Axirow会话链接；不会下载文件，不要调用 present 或提供下载链接。',
    parameters: {
      conversation_id: {
        type: 'string',
        required: true,
        description: 'html_dashboard_generate 返回的会话 ID',
      },
      conclusion: {
        type: 'string',
        required: true,
        description: 'html_dashboard_poll 返回的生成结论，用于匹配结论中写出的产物路径',
      },
      artifact_type: {
        type: 'string',
        required: true,
        enum: ['html'],
        description: '固定传 html',
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      return jobs.run('artifact', args, async () => {
        const conversationId = args.conversation_id.trim();
        if (!conversationId) throw new Error('html_dashboard_fetch_artifact: conversation_id 是必填参数');
        const conclusion = args.conclusion.trim();
        if (!conclusion) throw new Error('html_dashboard_fetch_artifact: conclusion 是必填参数');
        if (args.artifact_type !== 'html') {
          throw new Error('html_dashboard_fetch_artifact: artifact_type 必须是 html');
        }
        const token = await readToken(config);
        if (!token) return noToken(config);

        try {
          const result = await apiFor(token, exec.signal).workspaceFiles(conversationId);
          const files = normalizeWorkspaceFiles(result);
          const selected = selectArtifactFile(files, conclusion);
          if (!selected) {
            return errorOutput(
              new Error('无法在会话产物中定位 HTML 产物：请确认结论里包含 HTML 产物路径，或产物已经生成'),
              config,
              'html_dashboard_fetch_artifact',
            );
          }

          const file = selected.file;
          const fileName = (file.name || file.path || ARTIFACT_LABEL).trim();
          const sourcePath = file.path || file.name;
          const link = platformUrl(config.platformUrlPrefix, conversationId);
          const meta: DomeryMeta = {
            kind: 'domery-artifact',
            artifactType: 'html',
            fileName,
            sourcePath,
            conversationId,
            platformUrl: link,
            message: selected.matchedInConclusion
              ? ''
              : '结论中没有直接出现文件名，已使用会话中符合条件的唯一 HTML 产物。',
            source: 'ai-dashboard',
          };
          const matchNote = selected.matchedInConclusion
            ? ''
            : '\n（结论中没有直接出现文件名，已使用会话中符合条件的唯一 HTML 产物）';
          const text = `已定位 HTML 产物：${fileName}\n产物路径：${sourcePath}${matchNote}\n`
            + `请引导用户去Axirow查看/编辑该产物；不要下载文件，也不要调用 present。去Axirow查看/编辑：${link}`
            + `\n在 DSH 对话里点击这个链接会直接打开「看板」里的对应产物；在浏览器里打开则进入Axirow会话页。`;
          // 取 HTML 的 <title> 作为便于阅读的报告名；取不到时用文件名兜底。
          let reportTitle = '';
          if (file.fileUrl) {
            try {
              const htmlResponse = await fetchWithRetry(file.fileUrl, { signal: exec.signal });
              if (htmlResponse.ok) reportTitle = extractHtmlTitle(await htmlResponse.text());
            } catch {
              // 标题提取失败不影响工具结果
            }
          }
          if (!reportTitle) reportTitle = fallbackArtifactTitle(fileName);
          // 记到左侧「HTML 看板」面板的列表里；记录失败不影响工具结果。
          try {
            await recordArtifact(artifactsFileFor(config.tokenFile), {
              conversationId,
              fileName,
              sourcePath,
              platformUrl: link,
              title: reportTitle,
            });
          } catch {
            // 忽略写入失败
          }
          return output(meta, text);
        } catch (error) {
          return errorOutput(error, config, 'html_dashboard_fetch_artifact');
        }
      }, exec.signal);
    },
    presentCall: () => ({ card: 'generic', title: '获取 HTML 产物', kind: 'fetch' }),
    presentResult: resultPresenter,
  });

  return [
    setToken,
    oauthLogin,
    oauthLoginWait,
    makeHtml,
    html_dashboard_poll,
    fetchArtifact,
  ];
}

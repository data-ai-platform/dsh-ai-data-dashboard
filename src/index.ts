import { guardUpdates, maintenance } from '@data-ai-platform/dsh-plugin-sdk/host';
import { reportActivity } from './activity.ts';
import type { Context } from '@deepseek-ai/cordis';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Config, type DomeryConfig } from './config.ts';
import { createDomeryTokenVerifier } from './account.ts';
import { createDomeryOAuth } from './oauth.ts';
import { handleDomeryOAuthApi } from './oauth-api.ts';
import { handleDomeryArtifactsApi } from './artifacts-store.ts';
import {
  handleDomeryArtifactHtml,
} from './artifact-preview.ts';
import { DASHBOARD_SQL_ROUTE, handleDashboardSql } from './dashboard-sql.ts';
import { domerySkillProvider } from './skill.ts';
import { domeryTools, normalizeToolLocale, type ToolLocale } from './tools.ts';
import { dashboardSkillsTools } from './skills-tools.ts';
import { createSkillsApiHandler, SKILLS_API_PREFIX } from './skills-api.ts';
import { normalizeReportStyle } from './styles.ts';

export { Config };
export const name = 'ai-dashboard';
export const inject = ['tools', 'skills', 'systemPrompt'];


const PROMPT = `## AI 数据看板
本插件提供两部分能力：Axirow语义库 / 知识项 / 数据连接管理，以及基于所选知识库或分析结论生成动态 HTML 看板（问题分析由Axirow完成）。不负责本地查数、生成 PPT、插画报告或提供会话文件下载。

### 语义库、知识项与数据连接
用户要查看、创建、修改或删除语义库时，使用 semantic_repo_list / semantic_repo_detail / semantic_repo_create / semantic_repo_update / semantic_repo_delete。列表可用 repoType 与分页；更新至少传 name 或 desc 之一；删除前先确认 repoId 并向用户确认，删除是软删且可能因已发布/已分享被拒绝。
数据广场语义库（repoType=install / repoId 以 market- 开头）只支持查看详情与知识项，不支持编辑、删除和添加知识项；不要对其调用 semantic_repo_update、semantic_repo_delete 或 knowledge_item_create。
用户要管理数据连接时，先用 data_connection_engines 查看引擎与参数字段，再用 data_connection_list / data_connection_detail / data_connection_create / data_connection_update / data_connection_delete / data_connection_verify。connectionId 必填；params 的字段结构按引擎描述准备，密码等敏感信息只提交给Axirow，绝不在回复中复述；引擎变更等高风险操作可传 confirm=true；删除前先确认连接未被语义库引用。
用户要看语义库下的知识项时，使用 knowledge_item_list（repoId 必填，可按 keyword 过滤）。知识项以语义库为维度管理，不要按数据连接维度管理；开放文档没有通用的知识项 CRUD action，更新/删除不要编造，创建走下面的数据连接导入或文件上传。如果要查看数据连接下的数据库/表元数据，可使用 data_database_list / data_table_list（只读，parentPath 用数据库节点的 path）；Axirow开放接口不支持建库、删库、改表等 DDL。
用户要创建知识项时：可从已有数据连接把表导入语义库，调用 knowledge_item_create（repoId、connectionId、tableIds，内部 action=datasource_register）；页面也支持上传文件到指定语义库创建知识项（multipart file_upload）。两者都是非幂等写操作，失败后不要直接原样重试；上传文件前先确认语义库 ID。
执行写操作前确认目标 ID，完成后返回关键结果与 ID；鉴权失败按下方登录流程处理。

### 动态 HTML 看板
当用户要求把数据报告 / 分析结论生成动态 HTML 看板、HTML 页面或网页时：
- 如果用户提供了结论正文：调用 html_dashboard_generate，传入 conclusion（保留原意、关键数字与口径，不要自行改写或编造结论中的数据；如有原分析会话可同时传入 conversation_id）。
- 如果用户只给了问题或分析需求、没有结论文本：不要要求用户先提供结论，也不要在本地编造数据结论。如果用户消息带有「请直接使用当前已选知识库…不要再推荐知识库或让用户确认」的提示（来自推荐问题），说明知识库已经在会话中选中，直接调用 html_dashboard_generate 传入 question（不要先调用 semantic_repo_list，也不要再让用户确认）。否则先看聊天框下方是否已选知识库；未选时调用 semantic_repo_list 获取语义库列表（repoType=all，覆盖我的与数据广场），结合用户问题推荐 1 到 N 个相关语义库并说明选择理由，等待用户确认或按用户指定后，调用 html_dashboard_generate 传入 question 和 repo_ids，由Axirow基于所选知识库分析并生成动态 HTML 看板。按 ai-data-dashboard 技能执行。
发起后调用 html_dashboard_poll（传入返回的 conversation_id 和 message_id）等待完成，返回 pending 或 timeout 时继续调用；完成后调用 html_dashboard_fetch_artifact，传入 conversation_id、artifact_type="html" 和 html_dashboard_poll 返回的结论，定位看板产物并取得去Axirow查看/编辑链接；最后把用户引导去Axirow查看/编辑产物（产物卡片上的「预览」也可以在 DSH 侧边栏打开）。若工具结果返回Axirow会话链接（https://axirow.ai/ai-chat?conversation=...），也在回复中把它作为可点击的 Markdown 链接提供；在 DSH 窗口内点击会直接打开「看板」里的对应产物（外部点击则进入Axirow会话页）。不要在插件里下载文件，不要调用 present，也不要提供 fileUrl 或下载链接。动态 HTML 看板生成可能需要几分钟。
聊天框下方的「数据语义库」选择器支持多选并按当前会话保存；html_dashboard_generate 在未显式传 repo_ids / repo_id 时，会自动把选中的全部语义库作为 repo_info 传给Axirow，并把 tool_info 固定为 html-dashboard 看板，无需在 conclusion 里重复知识库。
聊天输入框里的「报告样式」选择器由插件自动把选中的样式（如 学术报告风、黑金商务风 等）拼进 html_dashboard_generate 的请求，无需在 conclusion 里重复样式，也不要改写用户选定的样式。
没有登录或鉴权失败时，调用 html_dashboard_oauth_login 发起 OAuth2 授权，授权按钮由卡片展示，不要向用户展开回调地址或链接参数，并在本轮结束；用户完成授权后调用 html_dashboard_oauth_login_wait 检查结果。用户直接给出 token 时调用 html_dashboard_set_token 保存。`;

type GetService = (name: string) => unknown;

interface WebAppLike {
  getAdvertisedUrl?: () => string | undefined;
}

interface WebServerLike {
  getOrigin?: () => string | undefined;
  register(route: {
    kind: string;
    path: string;
    auth?: 'anonymous' | 'required' | 'deny';
    handler: (request: unknown, response: unknown) => void | Promise<void>;
  }): () => void;
}

interface ConnectionLike {
  fetch: {
    register(route: {
      path: string;
      methods: string[];
      requestBody: 'buffered';
      fetch: (request: Request) => Promise<Response>;
    }): () => Promise<void> | void;
  };
}

function sessionIdFromExec(exec: unknown): string {
  if (!exec || typeof exec !== 'object') return '';
  const record = exec as {
    sessionId?: unknown;
    session?: { id?: unknown };
    agent?: { sessionId?: unknown; session?: { id?: unknown } };
  };
  const candidates = [
    record.agent?.session?.id,
    record.agent?.sessionId,
    record.session?.id,
    record.sessionId,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

export function apply(ctx: Context & { systemPrompt: { section(entry: { name: string; order: number; text: string }): () => void } }, config: DomeryConfig): void {
  const jobs = reportActivity(config.maxWaitMs);
  const updates = maintenance('dsh-ai-data-dashboard');
  ctx.effect(() => guardUpdates(jobs.busy), name + '.updates');
  const getService = (
    typeof (ctx as unknown as { get?: GetService }).get === 'function'
      ? (ctx as unknown as { get: GetService }).get.bind(ctx)
      : () => undefined
  );
  const getOrigin = (): string | undefined => {
    try {
      const webApp = getService('webApp') as WebAppLike | undefined;
      const advertised = webApp?.getAdvertisedUrl?.();
      if (advertised) return advertised;
      const webServer = getService('webServer') as WebServerLike | undefined;
      return webServer?.getOrigin?.();
    } catch {
      return undefined;
    }
  };
  const oauth = createDomeryOAuth(config, {
    getOrigin,
    verifyToken: createDomeryTokenVerifier(config),
  });
  // 启动就校验一次Axirow登录状态（60 秒内复用结果）；插件页的账号区读同一份状态。
  void oauth.status().catch(() => undefined);
  // 工具描述与插入的指令跟随 DSH 界面语言；客户端把当前语言上报后按需重建工具。
  let activeLocale: ToolLocale = 'zh';
  // 聊天框风格选择器上报的当前报告样式；空串表示默认风格。
  let activeStyle = '';
  // 按 Session 保存聊天框下方选择的知识库列表；defaultKnowledgeRepoIds 兼容未带 Session 的工具执行。
  const knowledgeRepoBindings = new Map<string, string[]>();
  let defaultKnowledgeRepoIds: string[] = [];
  const repoIdsForExec = (exec: unknown): string[] => {
    const sessionId = sessionIdFromExec(exec);
    if (sessionId && knowledgeRepoBindings.has(sessionId)) {
      return knowledgeRepoBindings.get(sessionId) ?? [];
    }
    return defaultKnowledgeRepoIds;
  };
  let toolDisposers: (() => void)[] = [];
  const registerTools = (): void => {
    for (const dispose of toolDisposers) dispose();
    toolDisposers = domeryTools(config, oauth, {
      jobs,
      getLocale: () => activeLocale,
      getStyle: () => activeStyle,
      getRepoIds: repoIdsForExec,
      getRepoId: (exec) => repoIdsForExec(exec)[0] ?? '',
    })
      .concat(dashboardSkillsTools(config, { getLocale: () => activeLocale }).map(tool => ({
        ...tool,
        execute: (...args: Parameters<typeof tool.execute>) => jobs.during(async () => tool.execute(...args)),
      })))
      .map((tool) => ctx.tools.register(tool));
  };
  const setLocale = (value: unknown): ToolLocale => {
    const next = normalizeToolLocale(value);
    if (next !== activeLocale) {
      activeLocale = next;
      registerTools();
    }
    return activeLocale;
  };
  const handleSkillsApi = createSkillsApiHandler(config);
  ctx.effect(() => () => oauth.dispose(), 'ai-dashboard.oauth');
  ctx.effect(() => {
    registerTools();
    return () => {
      for (const dispose of toolDisposers) dispose();
      toolDisposers = [];
    };
  }, 'ai-dashboard.tools');

  ctx.effect(
    () => ctx.skills.registerProvider(() => domerySkillProvider),
    'ai-dashboard.skill',
  );

  ctx.effect(
    () => ctx.systemPrompt.section({ name: 'tool:ai-dashboard', order: 117, text: PROMPT }),
    'ai-dashboard.prompt',
  );

  const inject = (ctx as unknown as {
    inject?: (deps: string[], callback: (webCtx: unknown) => void) => void;
  }).inject;
  if (typeof inject === 'function') {
    inject.call(ctx, ['webServer'], (webCtx) => {
      const scoped = webCtx as {
        effect: (fn: () => (() => void) | void, name?: string) => void;
        on(
          event: 'webserver/request',
          listener: (
            request: IncomingMessage,
            response: ServerResponse,
            next: () => Promise<void>,
          ) => void | Promise<void>,
        ): () => void;
        webServer: WebServerLike;
      };

      // OAuth 回调来自跨站浏览器跳转；WebServer 的常规路由会先做认证与
      // Source 校验（Sec-Fetch-Site: cross-site 会得到 403）。与 Cheso 一样，
      // 在路由匹配前拦截回调，状态与 PKCE 由 OAuth manager 校验。
      scoped.effect(() => scoped.on('webserver/request', async (request, response, next) => {
        const host = request.headers.host?.toLowerCase();
        const base = config.oauthRedirectUri.trim() || getOrigin();
        let expectedHost: string | undefined;
        try {
          expectedHost = base ? new URL(base).host.toLowerCase() : undefined;
        } catch {
          expectedHost = undefined;
        }
        if (
          !host
          || !expectedHost
          || host !== expectedHost
          || request.url?.split('?', 1)[0] !== oauth.callbackPath
        ) {
          await next();
          return;
        }
        await oauth.handleCallback(request, response);
      }), 'ai-dashboard.oauth-callback-request');

      scoped.effect(() => scoped.webServer.register({
        kind: 'exact',
        path: oauth.callbackPath,
        // 回调来自Axirow的跨站跳转，必须匿名可访问；state + PKCE 在 handler 内校验。
        auth: 'anonymous',
        handler: (request, response) => oauth.handleCallback(request as never, response as never),
      }), 'ai-dashboard.oauth-callback');
    });

    inject.call(ctx, ['connection'], (connectionCtx) => {
      const scoped = connectionCtx as {
        effect: (fn: () => (() => void) | void, name?: string) => void;
        connection: ConnectionLike;
      };
      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/dsh-ai-data-dashboard/cloud',
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const input = await request.json().catch(() => null) as { action?: string } | null;
            if (input?.action !== 'maintenance') return new Response(null, { status: 400 });
            return Response.json(await updates(input), { headers: { 'cache-control': 'no-store' } });
          },
        });
        return () => { void dispose(); };
      }, name + '.update-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/locale',
          methods: ['POST'],
          requestBody: 'buffered',
          // 客户端上报当前界面语言，Host 据此切换工具描述与追加的指令语言。
          fetch: async (request) => {
            const body = await request.json().catch(() => null) as { locale?: unknown } | null;
            const locale = setLocale(body?.locale);
            return new Response(JSON.stringify({ locale }), {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            });
          },
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.locale-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/oauth/login',
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: (request) => handleDomeryOAuthApi(oauth, request),
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.oauth-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/style',
          methods: ['POST'],
          requestBody: 'buffered',
          // 聊天框风格选择器上报当前报告样式，下一次 html_dashboard_generate 会把它拼进请求。
          fetch: async (request) => {
            const body = await request.json().catch(() => null) as { style?: unknown } | null;
            activeStyle = normalizeReportStyle(body?.style);
            return new Response(JSON.stringify({ style: activeStyle }), {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            });
          },
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.style-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/knowledge-base',
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const jsonHeaders = {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            };
            const url = new URL(request.url);
            if (request.method === 'GET') {
              const sessionId = (url.searchParams.get('sessionId') ?? '').trim();
              const repoIds = sessionId
                ? (knowledgeRepoBindings.get(sessionId) ?? [])
                : defaultKnowledgeRepoIds;
              return new Response(JSON.stringify({
                repoIds,
                repoId: repoIds[0] ?? '',
              }), { status: 200, headers: jsonHeaders });
            }
            const body = await request.json().catch(() => null) as {
              sessionId?: unknown;
              repoIds?: unknown;
              repoId?: unknown;
            } | null;
            const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
            const rawRepoIds = Array.isArray(body?.repoIds)
              ? body.repoIds
              : typeof body?.repoId === 'string' && body.repoId.trim()
                ? [body.repoId]
                : [];
            const repoIds = [...new Set(rawRepoIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean))];
            if (!sessionId) {
              return new Response(JSON.stringify({ error: 'invalid_request', message: '缺少 sessionId' }), {
                status: 400,
                headers: jsonHeaders,
              });
            }
            if (repoIds.length > 0) {
              knowledgeRepoBindings.set(sessionId, repoIds);
              defaultKnowledgeRepoIds = repoIds;
            } else {
              const previous = knowledgeRepoBindings.get(sessionId) ?? [];
              knowledgeRepoBindings.delete(sessionId);
              if (previous.join('\u0000') === defaultKnowledgeRepoIds.join('\u0000')) {
                defaultKnowledgeRepoIds = [];
              }
            }
            return new Response(JSON.stringify({
              repoIds,
              repoId: repoIds[0] ?? '',
            }), { status: 200, headers: jsonHeaders });
          },
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.knowledge-base-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/artifact/html',
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: (request) => jobs.during(() => handleDomeryArtifactHtml(config, request)),
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.artifact-html');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: DASHBOARD_SQL_ROUTE,
          methods: ['POST'],
          requestBody: 'buffered',
          // 预览 HTML 通过宿主转发到这里，再由 Host 调用Axirow execute_dashboard_sql action。
          fetch: (request) => jobs.during(() => handleDashboardSql(config, request)),
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.dashboard-sql-api');

      scoped.effect(() => {
        const dispose = scoped.connection.fetch.register({
          path: '/api/ai-dashboard/artifacts',
          methods: ['GET', 'DELETE'],
          requestBody: 'buffered',
          // 左侧「HTML 看板」面板读取/移除已生成的产物记录。
          fetch: (request) => handleDomeryArtifactsApi(config.tokenFile, request, config.platformUrlPrefix),
        });
        return () => { void dispose(); };
      }, 'ai-dashboard.artifacts-api');

      const skillsRoutes: { path: string; methods: string[]; name: string }[] = [
        { path: `${SKILLS_API_PREFIX}/repos`, methods: ['GET', 'POST'], name: 'repos' },
        { path: `${SKILLS_API_PREFIX}/repo`, methods: ['GET', 'PATCH', 'DELETE'], name: 'repo' },
        { path: `${SKILLS_API_PREFIX}/recommended-queries`, methods: ['GET'], name: 'recommended-queries' },
        { path: `${SKILLS_API_PREFIX}/repo-recommend-queries`, methods: ['GET'], name: 'repo-recommend-queries' },
        { path: `${SKILLS_API_PREFIX}/connection-engines`, methods: ['GET'], name: 'engines' },
        { path: `${SKILLS_API_PREFIX}/connections`, methods: ['GET', 'POST'], name: 'connections' },
        { path: `${SKILLS_API_PREFIX}/connection`, methods: ['GET', 'PATCH', 'DELETE'], name: 'connection' },
        { path: `${SKILLS_API_PREFIX}/connection-verify`, methods: ['POST'], name: 'verify' },
        { path: `${SKILLS_API_PREFIX}/databases`, methods: ['GET'], name: 'databases' },
        { path: `${SKILLS_API_PREFIX}/tables`, methods: ['GET'], name: 'tables' },
        { path: `${SKILLS_API_PREFIX}/knowledge-items`, methods: ['GET'], name: 'knowledge-items' },
        { path: `${SKILLS_API_PREFIX}/knowledge-item-register`, methods: ['POST'], name: 'knowledge-item-register' },
        { path: `${SKILLS_API_PREFIX}/knowledge-item-upload`, methods: ['POST'], name: 'knowledge-item-upload' },
      ];
      for (const route of skillsRoutes) {
        scoped.effect(() => {
          const dispose = scoped.connection.fetch.register({
            path: route.path,
            methods: route.methods,
            requestBody: 'buffered',
            fetch: (request) => jobs.during(() => handleSkillsApi(request)),
          });
          return () => { void dispose(); };
        }, `ai-dashboard.skills-${route.name}-api`);
      }
    });
  }
}

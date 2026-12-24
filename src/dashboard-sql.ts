/**
 * 动态看板 SQL 查询桥接。
 *
 * 数据平台生成的 HTML 原先直接 POST 到数据平台的
 * `/external/knowledge-workshop/query/execute_dashboard_sql`，这依赖数据平台站点的
 * 浏览器登录态，在 DSH 预览 iframe 中无法使用。这里：
 * 1. 读取 HTML 后，把该 fetch 地址替换为 DSH 同源路由，并把请求体包成
 *    `{ action: 'execute_dashboard_sql', params: { ... } }`；
 * 2. 在预览 iframe 中注入一个 postMessage 桥，由宿主页面调用同源路由；
 * 3. 同源路由在 Host 侧用插件 token 调用数据平台的 `execute_dashboard_sql` action。
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DomeryApiError, makeDomeryApi, type DomeryResult } from './api.ts';
import type { DomeryConfig } from './config.ts';

export const DASHBOARD_SQL_ROUTE = '/api/ai-dashboard/dashboard-sql';
export const DASHBOARD_SQL_ACTION = 'execute_dashboard_sql';
export const LEGACY_DASHBOARD_SQL_ENDPOINT = '/external/knowledge-workshop/query/execute_dashboard_sql';

const BRIDGE_MARKER = 'data-dsh-dashboard-sql-bridge';
const LEGACY_ENDPOINT_PATTERN = /(['"`])(?:https?:\/\/[^'"`\s]+)?\/external\/knowledge-workshop\/query\/execute_dashboard_sql\1/g;
const LEGACY_ENDPOINT_ESCAPED_PATTERN = /\\\/external\\\/knowledge-workshop\\\/query\\\/execute_dashboard_sql/g;
const LEGACY_DASHBOARD_SQL_ESCAPED_ENDPOINT = '\\/external\\/knowledge-workshop\\/query\\/execute_dashboard_sql';

const BRIDGE_SCRIPT = [
  `<script ${BRIDGE_MARKER}>`,
  '(function () {',
  '  var originalFetch = window.fetch;',
  '  if (typeof originalFetch !== "function") return;',
  '  var pending = {};',
  '  var seq = 0;',
  `  var route = ${JSON.stringify(DASHBOARD_SQL_ROUTE)};`,
  '  function pathOf(input) {',
  '    var raw = typeof input === "string" ? input : (input && input.url) || "";',
  '    try { return new URL(raw, window.location.href).pathname; } catch (error) { return raw; }',
  '  }',
  '  window.addEventListener("message", function (event) {',
  '    if (event.source !== window.parent) return;',
  '    var data = event.data;',
  '    if (!data || data.source !== "ai-dashboard-host" || data.type !== "execute-dashboard-sql:result") return;',
  '    var job = pending[data.id];',
  '    if (!job) return;',
  '    delete pending[data.id];',
  '    job.resolve(new Response(data.body, {',
  '      status: data.status || 200,',
  '      headers: { "Content-Type": "application/json" }',
  '    }));',
  '  });',
  '  window.fetch = function (input, init) {',
  '    var isTarget = false;',
  '    try { isTarget = pathOf(input) === route; } catch (error) {}',
  '    var method = (init && init.method) || (input && input.method) || "GET";',
  '    if (!isTarget || String(method).toUpperCase() !== "POST" || window.parent === window) {',
  '      return originalFetch.apply(this, arguments);',
  '    }',
  '    return new Promise(function (resolve, reject) {',
  '      var id = "dsh-sql-" + (++seq) + "-" + Date.now();',
  '      pending[id] = { resolve: resolve, reject: reject };',
  '      try {',
  '        window.parent.postMessage({',
  '          source: "ai-dashboard-preview",',
  '          type: "execute-dashboard-sql",',
  '          id: id,',
  '          body: init.body',
  '        }, "*");',
  '      } catch (error) {',
  '        delete pending[id];',
  '        reject(error);',
  '      }',
  '    });',
  '  };',
  '})();',
  '</script>',
].join('\n');

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return resolve(path);
}

async function readToken(config: DomeryConfig): Promise<string> {
  try {
    return (await readFile(expandHome(config.tokenFile), 'utf8')).trim();
  } catch {
    return '';
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function errorResponse(status: number, message: string): Response {
  return jsonResponse(status, {
    code: status,
    message,
    data: { success: false, errorMsg: message },
  });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const contentType = (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw Object.assign(new Error('请求体必须是 application/json'), { status: 415 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw Object.assign(new Error('请求体不是有效的 JSON'), { status: 400 });
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 });
  }
  return body as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 将客户端请求归一化为 execute_dashboard_sql action 的 params。 */
export function normalizeDashboardSqlRequest(body: Record<string, unknown>): {
  params?: Record<string, unknown>;
  error?: string;
} {
  let raw: Record<string, unknown> = body;
  if (body.action !== undefined) {
    if (body.action !== DASHBOARD_SQL_ACTION) {
      return { error: `不支持的 action: ${String(body.action)}` };
    }
    if (!isPlainObject(body.params)) {
      return { error: 'params 必须是 JSON 对象' };
    }
    raw = body.params;
  }

  const queryId = nonEmptyString(raw.queryId);
  if (!queryId) return { error: 'queryId 不能为空' };

  const params: Record<string, unknown> = { queryId };

  if (raw.dashboardId !== undefined) {
    if (typeof raw.dashboardId !== 'string') return { error: 'dashboardId 必须是字符串' };
    if (raw.dashboardId.trim()) params.dashboardId = raw.dashboardId.trim();
  }
  if (raw.assetId !== undefined) {
    if (!Array.isArray(raw.assetId) || raw.assetId.some((item) => typeof item !== 'string')) {
      return { error: 'assetId 必须是字符串数组' };
    }
    const assetId = raw.assetId.map((item) => (item as string).trim()).filter(Boolean);
    if (assetId.length > 0) params.assetId = assetId;
  }
  if (raw.sqlTemplate !== undefined) {
    if (typeof raw.sqlTemplate !== 'string') return { error: 'sqlTemplate 必须是字符串' };
    if (raw.sqlTemplate.trim()) params.sqlTemplate = raw.sqlTemplate;
  }
  if (raw.sql !== undefined) {
    if (typeof raw.sql !== 'string') return { error: 'sql 必须是字符串' };
    if (raw.sql.trim()) params.sql = raw.sql;
  }
  if (params.sql === undefined && params.sqlTemplate === undefined) {
    return { error: 'sql 与 sqlTemplate 至少传一个' };
  }
  if (raw.params !== undefined) {
    if (!isPlainObject(raw.params)) return { error: 'params 必须是 JSON 对象' };
    params.params = raw.params;
  }
  if (raw.forceRefresh !== undefined) {
    if (typeof raw.forceRefresh !== 'boolean') return { error: 'forceRefresh 必须是布尔值' };
    params.forceRefresh = raw.forceRefresh;
  }
  return { params };
}

function apiErrorStatus(error: DomeryApiError): number {
  switch (error.kind) {
    case 'auth': return 401;
    case 'auth-service': return 503;
    case 'timeout': return 504;
    case 'network':
    case 'ssl': return 502;
    default: return 400;
  }
}

/** POST /api/ai-dashboard/dashboard-sql：同源预览调用数据平台 execute_dashboard_sql。 */
export async function handleDashboardSql(
  config: DomeryConfig,
  request: Request,
): Promise<Response> {
  if (request.method !== 'POST') {
    return errorResponse(405, '仅支持 POST');
  }
  if (!sameOrigin(request)) {
    return errorResponse(403, '拒绝跨站执行看板查询');
  }
  try {
    const body = await readJsonObject(request);
    const normalized = normalizeDashboardSqlRequest(body);
    if (!normalized.params) {
      return errorResponse(400, normalized.error ?? '参数无效');
    }
    const token = await readToken(config);
    if (!token) {
      return errorResponse(401, '还没有登录数据平台。请先在插件页登录，或保存个人 Token 后重试。');
    }
    const api = makeDomeryApi({
      apiUrl: config.apiUrl,
      token,
      timeoutMs: config.requestTimeoutMs,
    }, fetch, request.signal);
    const result = await api.executeDashboardSql(normalized.params);
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof DomeryApiError) {
      return errorResponse(apiErrorStatus(error), error.message);
    }
    const status = typeof (error as { status?: unknown })?.status === 'number'
      ? (error as { status: number }).status
      : 500;
    return errorResponse(status, error instanceof Error ? error.message : String(error));
  }
}

/** 找到 JS 对象字面量对应的右花括号；跳过字符串中的括号。 */
function findObjectLiteralEnd(text: string, openIndex: number): number {
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** 把 fetch 的 JSON.stringify({...}) 请求体包成新的 action 请求信封。 */
function wrapDashboardSqlRequestBodies(html: string): string {
  let result = html;
  let searchFrom = 0;
  while (searchFrom < result.length) {
    const routeIndex = result.indexOf(DASHBOARD_SQL_ROUTE, searchFrom);
    if (routeIndex < 0) break;
    const tailStart = routeIndex + DASHBOARD_SQL_ROUTE.length;
    const tail = result.slice(tailStart, tailStart + 5000);
    const match = /\bbody\s*:\s*JSON\.stringify\s*\(\s*\{/.exec(tail);
    if (!match) {
      searchFrom = tailStart;
      continue;
    }
    const openBrace = tailStart + match.index + match[0].lastIndexOf('{');
    const closeBrace = findObjectLiteralEnd(result, openBrace);
    if (closeBrace < 0) {
      searchFrom = tailStart;
      continue;
    }
    const objectLiteral = result.slice(openBrace, closeBrace + 1);
    if (new RegExp(`\\baction\\s*:\\s*['"]${DASHBOARD_SQL_ACTION}['"]`).test(objectLiteral)) {
      searchFrom = closeBrace + 1;
      continue;
    }
    const replacement = `{ action: '${DASHBOARD_SQL_ACTION}', params: ${objectLiteral} }`;
    result = result.slice(0, openBrace) + replacement + result.slice(closeBrace + 1);
    searchFrom = openBrace + replacement.length;
  }
  return result;
}

function injectBridgeScript(html: string): string {
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return `${html.slice(0, at)}\n${BRIDGE_SCRIPT}${html.slice(at)}`;
  }
  const root = /<html\b[^>]*>/i.exec(html);
  if (root) {
    const at = root.index + root[0].length;
    return `${html.slice(0, at)}\n${BRIDGE_SCRIPT}${html.slice(at)}`;
  }
  return `${BRIDGE_SCRIPT}\n${html}`;
}

/**
 * 每次从数据平台读取 HTML 后调用：
 * - 替换旧的 execute_dashboard_sql fetch 地址；
 * - 把其请求体改为 `{ action, params }` 信封；
 * - 注入 iframe postMessage 桥，让沙箱预览也能通过宿主执行查询。
 */
export function rewriteDashboardSqlHtml(html: string): string {
  if (!html.includes(LEGACY_DASHBOARD_SQL_ENDPOINT)
    && !html.includes(LEGACY_DASHBOARD_SQL_ESCAPED_ENDPOINT)) {
    return html;
  }
  let result = html.replace(
    LEGACY_ENDPOINT_PATTERN,
    (_match, quote: string) => `${quote}${DASHBOARD_SQL_ROUTE}${quote}`,
  );
  result = result.replace(LEGACY_ENDPOINT_ESCAPED_PATTERN, DASHBOARD_SQL_ROUTE.replaceAll('/', '\\/'));
  result = wrapDashboardSqlRequestBodies(result);
  if (!result.includes(BRIDGE_MARKER)) {
    result = injectBridgeScript(result);
  }
  return result;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DASHBOARD_SQL_ACTION,
  DASHBOARD_SQL_ROUTE,
  LEGACY_DASHBOARD_SQL_ENDPOINT,
  handleDashboardSql,
  normalizeDashboardSqlRequest,
  rewriteDashboardSqlHtml,
} from '../src/dashboard-sql.ts';

const dir = await mkdtemp(join(tmpdir(), 'dashboard-sql-test-'));
const tokenFile = join(dir, 'token');
await writeFile(tokenFile, 'test-token');

const config = {
  apiUrl: 'https://example.test/api',
  oauthAuthorizeUrl: 'https://example.test/connect/authorize',
  oauthTokenUrl: 'https://example.test/oauth/token',
  oauthClientId: 'deepseek-harness',
  oauthScope: 'skills',
  oauthRedirectUri: '',
  tokenPageUrl: 'https://axirow.ai/skills-token',
  platformUrlPrefix: 'https://axirow.ai/ai-chat?conversation=',
  tokenFile,
  pollIntervalMs: 5,
  maxWaitMs: 500,
  requestTimeoutMs: 1000,
};

function sqlRequest(body, { origin = 'http://127.0.0.1:63164', contentType = 'application/json' } = {}) {
  return new Request(`http://127.0.0.1:63164${DASHBOARD_SQL_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': contentType, origin },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('HTML 改写：旧 execute_dashboard_sql fetch 替换为同源路由和 action 请求信封', async () => {
  const source = `<!doctype html><html><head><title>报告</title></head><body>
<script>
const DataService = {
  async fetch(req, forceRefresh) {
    const response = await fetch('${LEGACY_DASHBOARD_SQL_ENDPOINT}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sql: req.sql,
        queryId: req.queryId,
        sqlTemplate: req.sqlTemplate,
        params: req.params,
        assetId: Array.isArray(req.assetId) ? req.assetId : [req.assetId],
        forceRefresh: forceRefresh === true
      }),
      credentials: 'include'
    });
  }
};
</script></body></html>`;

  const rewritten = rewriteDashboardSqlHtml(source);
  assert.equal(rewritten.includes(LEGACY_DASHBOARD_SQL_ENDPOINT), false);
  assert.match(rewritten, new RegExp(`fetch\\('${DASHBOARD_SQL_ROUTE}'`));
  assert.match(rewritten, new RegExp(`action:\\s*'${DASHBOARD_SQL_ACTION}'`));
  assert.match(rewritten, /params:\s*\{\s*sql:\s*req\.sql/);
  assert.match(rewritten, /data-dsh-dashboard-sql-bridge/);
  assert.match(rewritten, /window\.parent\.postMessage/);
  assert.equal(rewriteDashboardSqlHtml(rewritten), rewritten, '二次改写应保持幂等');
});

test('HTML 改写：支持绝对地址、双引号与紧凑写法，且不误伤普通 HTML', () => {
  const absolute = `<html><head></head><body><script>
fetch("https://axirow.ai${LEGACY_DASHBOARD_SQL_ENDPOINT}",{method:"POST",body:JSON.stringify({sql:req.sql,queryId:req.queryId})})
</script></body></html>`;
  const rewritten = rewriteDashboardSqlHtml(absolute);
  assert.equal(rewritten.includes('https://axirow.ai'), false);
  assert.match(rewritten, new RegExp(`fetch\\("${DASHBOARD_SQL_ROUTE}"`));
  assert.match(rewritten, /action:\s*'execute_dashboard_sql',\s*params:\s*\{sql:req\.sql,queryId:req\.queryId\}/);

  const plain = '<html><body>no dashboard queries here</body></html>';
  assert.equal(rewriteDashboardSqlHtml(plain), plain);
});

test('normalizeDashboardSqlRequest：支持 action 信封与旧扁平请求，校验必填项', () => {
  const params = {
    queryId: 'q1',
    dashboardId: 'd1',
    assetId: ['market-1'],
    sqlTemplate: "SELECT * FROM t WHERE dt = '{{start}}'",
    params: { start: '20260622' },
    sql: "SELECT * FROM t WHERE dt = '20260622'",
    forceRefresh: true,
    ignored: 'not forwarded',
  };
  assert.deepEqual(normalizeDashboardSqlRequest({
    action: DASHBOARD_SQL_ACTION,
    params,
  }), { params: {
    queryId: 'q1',
    dashboardId: 'd1',
    assetId: ['market-1'],
    sqlTemplate: params.sqlTemplate,
    sql: params.sql,
    params: { start: '20260622' },
    forceRefresh: true,
  } });
  assert.deepEqual(normalizeDashboardSqlRequest({
    queryId: 'q2',
    sql: 'SELECT 1',
  }).params, { queryId: 'q2', sql: 'SELECT 1' });

  assert.match(normalizeDashboardSqlRequest({ action: 'other', params: {} }).error ?? '', /不支持的 action/);
  assert.match(normalizeDashboardSqlRequest({ params: { sql: 'SELECT 1' } }).error ?? '', /queryId/);
  assert.match(normalizeDashboardSqlRequest({ queryId: 'q3' }).error ?? '', /至少传一个/);
  assert.match(normalizeDashboardSqlRequest({
    queryId: 'q4', sql: 'SELECT 1', assetId: 'not-array',
  }).error ?? '', /assetId/);
  assert.match(normalizeDashboardSqlRequest({
    queryId: 'q5', sql: 'SELECT 1', params: [],
  }).error ?? '', /params/);
});

test('handleDashboardSql：POST 同源转发 execute_dashboard_sql action，并保留Axirow响应', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({
      code: 0,
      data: {
        success: true,
        result: { resultMeta: [{ fname: 'day_count' }], resultData: [[30]] },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const payload = {
    action: DASHBOARD_SQL_ACTION,
    params: {
      queryId: 'summary_metrics',
      assetId: ['market-1'],
      sqlTemplate: "SELECT COUNT(*) AS day_count FROM t WHERE date >= '{{start_date}}'",
      params: { start_date: '2026-11-24' },
      sql: "SELECT COUNT(*) AS day_count FROM t WHERE date >= '2026-11-24'",
      forceRefresh: true,
    },
  };
  const response = await handleDashboardSql(config, sqlRequest(payload));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.code, 0);
  assert.deepEqual(body.data.result.resultData, [[30]]);
  assert.equal(calls[0].url, 'https://example.test/api');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token');
  assert.deepEqual(calls[0].body, payload);
});

test('handleDashboardSql：兼容扁平 body，拒绝跨站、缺参数、错误 Content-Type 与未登录', async () => {
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled += 1;
    return new Response(JSON.stringify({ code: 0, data: { success: true, result: {} } }), { status: 200 });
  };

  const legacy = await handleDashboardSql(config, sqlRequest({
    queryId: 'q1',
    sql: 'SELECT 1',
  }));
  assert.equal(legacy.status, 200);
  assert.equal(fetchCalled, 1);

  const crossSite = await handleDashboardSql(config, sqlRequest({
    queryId: 'q1', sql: 'SELECT 1',
  }, { origin: 'https://evil.test' }));
  assert.equal(crossSite.status, 403);

  const invalid = await handleDashboardSql(config, sqlRequest({
    queryId: 'q1',
  }));
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).data.errorMsg, /至少传一个/);

  const wrongType = await handleDashboardSql(config, sqlRequest('queryId=q1', {
    contentType: 'application/x-www-form-urlencoded',
  }));
  assert.equal(wrongType.status, 415);

  const noToken = await handleDashboardSql(
    { ...config, tokenFile: join(dir, 'missing-token') },
    sqlRequest({ queryId: 'q1', sql: 'SELECT 1' }),
  );
  assert.equal(noToken.status, 401);
  assert.equal((await noToken.json()).message, '请点击下方按钮登录');
  assert.equal(fetchCalled, 1, '校验失败的请求不应调用Axirow');
});

test('handleDashboardSql：Axirow错误映射为 HTTP 状态并返回页面可读的 errorMsg', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    code: 40001,
    message: 'token expired',
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const response = await handleDashboardSql(config, sqlRequest({
    action: DASHBOARD_SQL_ACTION,
    params: { queryId: 'q1', sql: 'SELECT 1' },
  }));
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.data.success, false);
  assert.match(body.data.errorMsg, /token expired/);
});

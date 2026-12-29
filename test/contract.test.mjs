import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMessage,
  conversationIdFrom,
  domeryMetaFrom,
  lastCompletedMessage,
  messageIdFrom,
  normalizeWorkspaceFiles,
  platformUrl,
  pollMessageState,
  selectArtifactFile,
  sslFromReason,
} from '../src/fragment.ts';
import { makeDomeryApi } from '../src/api.ts';

const jsonFetch = (handler) => async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : undefined;
  const result = handler(body, init, String(url));
  return new Response(JSON.stringify(result.body), {
    status: result.status ?? 200,
    headers: { 'content-type': 'application/json' },
  });
};

test('conversationIdFrom: 兼容常见返回形态', () => {
  assert.equal(conversationIdFrom({ data: { conversation_id: 'c-1' } }), 'c-1');
  assert.equal(conversationIdFrom({ data: { conversationId: 'c-2' } }), 'c-2');
  assert.equal(conversationIdFrom({ conversation_id: 'c-3' }), 'c-3');
  assert.equal(conversationIdFrom({ data: { conversation: { id: 'c-4' } } }), 'c-4');
  assert.equal(conversationIdFrom({ data: {} }), '');
});

test('normalizeWorkspaceFiles: 嵌套目录扁平化与字段别名', () => {
  const files = normalizeWorkspaceFiles({
    code: 0,
    data: [
      {
        name: 'output',
        type: 'folder',
        children: [
          { name: 'result.html', type: 'file', fileUrl: 'https://f/result.html' },
          { name: 'sub', type: 'directory', children: [{ title: 'report.htm', file_url: 'https://f/report.htm' }] },
        ],
      },
      { fileName: 'notes.md', url: 'https://f/notes.md' },
      { name: 'no-url.html' },
    ],
  });
  assert.deepEqual(files.map((f) => f.path), [
    'output/result.html',
    'output/sub/report.htm',
    'notes.md',
    'no-url.html',
  ]);
  assert.equal(files[0].fileUrl, 'https://f/result.html');
  assert.equal(files[1].fileUrl, 'https://f/report.htm');
  assert.equal(files[3].fileUrl, '');
  assert.deepEqual(normalizeWorkspaceFiles({ code: 0, data: [] }), []);
});

test('lastCompletedMessage: status=0 才取最后一条 content', () => {
  assert.equal(lastCompletedMessage({ data: [{ status: 1 }] }), undefined);
  assert.deepEqual(
    lastCompletedMessage({ data: [{ status: 1 }, { status: 0, content: '# 结论\n| 指标 | 值 |', message_id: 'm-1' }] }),
    { content: '# 结论\n| 指标 | 值 |', messageId: 'm-1' },
  );
});

test('pollMessageState: 0 完成、1 处理中、其他或缺失 status 视为平台报错', () => {
  assert.deepEqual(
    pollMessageState({ data: [{ status: 0, content: '完成结论', message_id: 'm-0' }] }),
    { state: 'complete', content: '完成结论', messageId: 'm-0' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: '0', content: '字符串零', message_id: 'm-0s' }] }),
    { state: 'complete', content: '字符串零', messageId: 'm-0s' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: 1, content: '生成中' }] }),
    { state: 'pending', status: '1', content: '生成中', messageId: '' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: '1', content: '生成中' }] }),
    { state: 'pending', status: '1', content: '生成中', messageId: '' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: 2, content: '模型配额不足', message_id: 'm-2' }] }),
    { state: 'error', status: '2', message: '模型配额不足', messageId: 'm-2' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: -1, error_msg: '模型服务异常' }] }),
    { state: 'error', status: '-1', message: '模型服务异常', messageId: '' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: 'failed', message: '任务失败' }] }),
    { state: 'error', status: 'failed', message: '任务失败', messageId: '' },
  );
  assert.deepEqual(
    pollMessageState({ data: [{ status: 2, error_msg: '优先错误信息', content: '附带内容' }] }),
    { state: 'error', status: '2', message: '优先错误信息', messageId: '' },
  );

  // 缺失 status（含没有 status 字段）也属于非 0/1，按平台报错处理。
  assert.deepEqual(
    pollMessageState({ data: [{ message_id: 's-missing', message_type: 'system', content: '没有 status' }] }),
    { state: 'error', status: '', message: '没有 status', messageId: 's-missing' },
  );
  // 指定 message_id 时只检查该消息（按 ID 精确匹配）；找不到仍视为未完成。
  assert.deepEqual(
    pollMessageState({
      data: [
        { message_id: 'u-1', message_type: 'user', status: 2 },
        { message_id: 's-ok', message_type: 'system', status: 0 },
      ],
    }, 'u-1'),
    { state: 'error', status: '2', message: '', messageId: 'u-1' },
  );
  assert.equal(pollMessageState({ data: [] }, 'missing-id'), undefined);
});

test('lastCompletedMessage: 忽略 user 消息，支持 message_id 与追问系统消息', () => {
  const messages = [
    { message_id: 'u-1', message_type: 'user', status: 0, content: '原问题' },
    { message_id: 's-1', message_type: 'system', status: 0, content: '旧结论' },
    { message_id: 'u-2', message_type: 'user', status: 0, content: '请生成 HTML' },
    { message_id: 's-2', message_type: 'system', status: 1, content: '消息执行中' },
  ];
  assert.equal(lastCompletedMessage({ data: messages }), undefined);
  assert.equal(lastCompletedMessage({ data: messages }, 's-2'), undefined);
  const done = messages.map((message) => message.message_id === 's-2'
    ? { ...message, status: 0, content: 'HTML 生成完成' }
    : message);
  assert.deepEqual(lastCompletedMessage({ data: done }), { content: 'HTML 生成完成', messageId: 's-2' });
  assert.deepEqual(lastCompletedMessage({ data: done }, 's-2'), { content: 'HTML 生成完成', messageId: 's-2' });
  assert.equal(lastCompletedMessage({ data: done }, 'not-found'), undefined);
  assert.deepEqual(lastCompletedMessage({ data: [
    { message_id: 'u-1', message_type: 'user', status: 0, content: '原问题' },
    { message_id: 's-1', message_type: 'system', status: 0, content: '旧结论' },
    { message_id: 'u-2', message_type: 'user', status: 0, content: '请生成 HTML' },
  ] }), undefined);
});

test('messageIdFrom 与 HTML 产物选择', () => {
  assert.equal(messageIdFrom({ data: { conversation_id: 'c', message_id: 'm-1' } }), 'm-1');

  const htmlFiles = [
    { path: 'report.html', name: 'report.html', fileUrl: 'h1' },
    { path: 'old.htm', name: 'old.htm', fileUrl: 'h2' },
    { path: 'illustrated_report.html', name: 'illustrated_report.html', fileUrl: 'h3' },
    { path: 'screenshot.png', name: 'screenshot.png', fileUrl: 'p1' },
    { path: 'deck.pptx', name: 'deck.pptx', fileUrl: 'p2' },
  ];
  assert.equal(
    selectArtifactFile(htmlFiles, '产物路径：`/mnt/workspace/report.html`')?.file.name,
    'report.html',
  );
  assert.equal(
    selectArtifactFile(htmlFiles, '产物路径：`/mnt/workspace/old.htm`')?.file.name,
    'old.htm',
  );
  // 长文件名优先，避免 report.html 命中 illustrated_report.html 的子串。
  assert.equal(
    selectArtifactFile(
      htmlFiles,
      '主产物：`/mnt/workspace/illustrated_report.html`\n截图：`/mnt/workspace/screenshot.png`',
    )?.file.name,
    'illustrated_report.html',
  );
  // 多个 HTML 都在结论里出现时，取最后提到的那个。
  assert.equal(
    selectArtifactFile(
      htmlFiles,
      '先看 report.html，最终产物：/mnt/workspace/old.htm',
    )?.file.name,
    'old.htm',
  );
  assert.equal(selectArtifactFile(htmlFiles, '没有任何路径'), undefined);
  assert.equal(
    selectArtifactFile([htmlFiles[0]], '没有路径')?.file.name,
    'report.html',
  );
  assert.equal(
    selectArtifactFile([htmlFiles[0]], '没有路径')?.matchedInConclusion,
    false,
  );
  assert.equal(
    selectArtifactFile([
      { path: 'one.html', name: 'one.html', fileUrl: 'h1' },
      { path: 'two.html', name: 'two.html', fileUrl: 'h2' },
    ], '没有路径'),
    undefined,
  );
  assert.equal(
    selectArtifactFile([
      { path: 'deck.pptx', name: 'deck.pptx', fileUrl: 'p' },
      { path: 'screenshot.png', name: 'screenshot.png', fileUrl: 'p' },
    ], '没有 HTML'),
    undefined,
  );
});

test('错误分类与平台链接', () => {
  assert.equal(classifyMessage('token expired'), 'auth');
  assert.equal(classifyMessage('鉴权服务暂时不可用'), 'auth-service');
  assert.equal(classifyMessage('参数错误'), 'business');
  assert.equal(sslFromReason('unable to get local issuer certificate'), true);
  assert.equal(sslFromReason('ECONNRESET'), false);
  assert.equal(platformUrl('https://x/?conversation=', 'c 1'), 'https://x/?conversation=c%201');
});

test('domeryMetaFrom: 只解析 HTML 相关的 meta kind', () => {
  assert.equal(domeryMetaFrom({ kind: 'domery-token', tokenFile: '/tmp/t', hasToken: true })?.hasToken, true);

  const oauth = domeryMetaFrom({
    kind: 'domery-oauth',
    status: 'pending',
    authorizeUrl: 'https://auth.test/authorize',
    message: '请授权',
    detail: 'server detail',
  });
  assert.equal(oauth?.kind, 'domery-oauth');
  assert.equal(oauth?.status, 'pending');
  assert.equal(oauth?.detail, 'server detail');

  const request = domeryMetaFrom({
    kind: 'domery-artifact-request',
    artifactType: 'html',
    conversationId: 'c-html',
    messageId: 'm-html',
    platformUrl: 'https://platform.test/c-html',
    followup: true,
  });
  assert.equal(request?.kind, 'domery-artifact-request');
  assert.equal(request?.artifactType, 'html');
  assert.equal(request?.messageId, 'm-html');
  assert.equal(request?.followup, true);

  const html = domeryMetaFrom({
    kind: 'domery-artifact',
    artifactType: 'html',
    fileName: 'report.html',
    sourcePath: 'report.html',
    conversationId: 'c-html',
    platformUrl: 'https://platform.test/c-html',
    message: '',
  });
  assert.equal(html?.kind, 'domery-artifact');
  assert.equal(html?.artifactType, 'html');
  assert.equal(html?.fileName, 'report.html');

  assert.equal(
    domeryMetaFrom({ kind: 'domery-artifact', artifactType: 'ppt', fileName: 'deck.pptx' }),
    undefined,
  );
  assert.equal(
    domeryMetaFrom({ kind: 'domery-artifact-request', artifactType: 'illustration' }),
    undefined,
  );
  assert.equal(domeryMetaFrom({ kind: 'domery-ppt-request', conversationId: 'c' }), undefined);
  assert.equal(domeryMetaFrom({ kind: 'domery-repos', total: 2 }), undefined);
  assert.equal(domeryMetaFrom({ kind: 'domery-ask', conversationId: 'c' }), undefined);
  assert.equal(domeryMetaFrom({ kind: 'domery-files', files: [] }), undefined);
  assert.equal(domeryMetaFrom({ kind: 'domery-upload', fileName: 'f' }), undefined);
  assert.equal(domeryMetaFrom({ kind: 'domery-datasource', repoId: 'r' }), undefined);

  assert.equal(domeryMetaFrom({ kind: 'domery-poll', status: 'complete', content: '# A' })?.content, '# A');
  assert.equal(domeryMetaFrom({ kind: 'domery-error', tool: 'html_dashboard_generate', message: 'm', errorKind: 'auth' })?.errorKind, 'auth');
  assert.equal(domeryMetaFrom(null), undefined);
});

test('makeDomeryApi: action/params 请求格式与 Bearer 头', async () => {
  const calls = [];
  const fetchImpl = jsonFetch((body, init) => {
    calls.push({ body, headers: init.headers, method: init.method });
    return { body: { code: 0, data: { conversation_id: 'c-9' } } };
  });
  const api = makeDomeryApi({ apiUrl: 'https://example.test/api', token: 'T-123', timeoutMs: 1000 }, fetchImpl);
  await api.newConversation({
    content: '请把结论生成 HTML',
    conversation_id: 'c-src',
    model_id: '13',
    thinking_enabled: true,
    repo_info: [{ type: 'table_repo', values: ['repo-kb'] }],
    tool_info: { tool_name: 'html-dashboard', html_style_name: '腾讯蓝平台风', tool_code: 3 },
  });
  assert.deepEqual(calls[0].body, {
    action: 'new',
    params: {
      content: '请把结论生成 HTML',
      conversation_id: 'c-src',
      repo_info: [{ type: 'table_repo', values: ['repo-kb'] }],
      tool_info: { tool_name: 'html-dashboard', html_style_name: '腾讯蓝平台风', tool_code: 3 },
      model_id: '20210',
      thinking_enabled: false,
      caller_type: 'dsh',
      caller: 'dsh-ai-data-dashboard',
    },
  });
  assert.equal(calls[0].headers.Authorization, 'Bearer T-123');
  assert.equal(calls[0].method, 'POST');

  await api.listMessages('c-9');
  assert.deepEqual(calls[1].body, { action: 'list', params: { conversation_id: 'c-9', only_summary: true } });

  await api.workspaceFiles('c-9');
  assert.deepEqual(calls[2].body, {
    action: 'workspace_files',
    params: { conversation_id: 'c-9' },
  });

  const sqlParams = {
    queryId: 'summary_metrics',
    assetId: ['market-1'],
    sqlTemplate: "SELECT COUNT(*) FROM t WHERE date >= '{{start_date}}'",
    params: { start_date: '2026-11-24' },
    sql: "SELECT COUNT(*) FROM t WHERE date >= '2026-11-24'",
    forceRefresh: true,
  };
  await api.executeDashboardSql(sqlParams);
  assert.deepEqual(calls[3].body, {
    action: 'execute_dashboard_sql',
    params: sqlParams,
  });

  // token 校验使用新开放接口的轻量只读列表。
  await api.verifyToken();
  assert.deepEqual(calls[4].body, {
    action: 'semantic_repo_list',
    params: { pageNo: 1, pageSize: 1 },
  });

  for (const removed of ['repoList']) {
    assert.equal(removed in api, false, `${removed} 不应出现在公开 API 中`);
  }
});

test('makeDomeryApi: 临时性 5xx 自动重试三次后成功', async () => {
  let calls = 0;
  const api = makeDomeryApi(
    { apiUrl: 'https://example.test/api', token: 'T', timeoutMs: 1000 },
    async () => {
      calls += 1;
      if (calls < 3) return new Response('busy', { status: 503 });
      return new Response(JSON.stringify({ code: 0, data: { files: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );
  const result = await api.workspaceFiles('conv-retry');
  assert.equal(calls, 3);
  assert.equal(result.code, 0);
});

test('semanticRepoList: repoType=all 平台返回空列表时按分组回退并去重', async () => {
  const calls = [];
  const api = makeDomeryApi({ apiUrl: 'https://example.test/api', token: 'T', timeoutMs: 1000 }, async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const repoType = body.params.repoType;
    if (repoType === 'all') {
      return new Response(JSON.stringify({ code: 0, data: { list: [], total: 0 } }), { status: 200 });
    }
    if (repoType === 'user') {
      return new Response(JSON.stringify({ code: 0, data: { list: [
        { id: 'r-1', name: '销售库', repo_type: 'user' },
      ], total: 1 } }), { status: 200 });
    }
    if (repoType === 'install') {
      return new Response(JSON.stringify({ code: 0, data: { list: [
        { id: 'market-1', name: '美股库', repo_type: 'user' },
        // 同一库在多个分组出现时应去重
        { id: 'r-1', name: '销售库', repo_type: 'user' },
      ], total: 2 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: -1, message: 'Downstream service error, HTTP 400' }), { status: 200 });
  });

  const result = await api.semanticRepoList({ repoType: 'all', pageNo: 1, pageSize: 20 });
  assert.equal(result.code, 0);
  assert.equal(result.data.total, 2);
  assert.equal(result.data.page, 1);
  assert.equal(result.data.page_size, 20);
  assert.deepEqual(result.data.list.map((repo) => repo.id), ['r-1', 'market-1']);
  assert.equal(result.data.list[0].repoGroup, 'user');
  assert.equal(result.data.list[1].repoGroup, 'install');
  assert.equal(result.data.mergedFrom.includes('user'), true);
  assert.equal(result.data.mergedFrom.includes('install'), true);
  assert.equal(calls[0].params.repoType, 'all');
  assert.deepEqual(calls.slice(1).map((call) => call.params.repoType), ['user', 'install']);

  calls.length = 0;
  const userOnly = await makeDomeryApi({ apiUrl: 'https://example.test/api', token: 'T', timeoutMs: 1000 }, async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return new Response(JSON.stringify({ code: 0, data: { list: [{ repo_id: 'r-2' }], total: 1 } }), { status: 200 });
  }).semanticRepoList({ repoType: 'user', pageNo: 1, pageSize: 20 });
  assert.deepEqual(calls, [{ action: 'semantic_repo_list', params: { repoType: 'user', pageNo: 1, pageSize: 20 } }]);
  assert.equal(userOnly.data.list[0].repo_id, 'r-2');
  assert.equal(userOnly.data.list[0].repoGroup, 'user');
});

test('datasourceRegister / uploadFile：action 与 multipart 上传', async () => {
  const calls = [];
  const api = makeDomeryApi({
    apiUrl: 'https://example.test/openapi/open/skills',
    token: 'T',
    timeoutMs: 1000,
    datasourceRegisterTimeoutMs: 1000,
    uploadTimeoutMs: 1000,
  }, async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ code: 0, data: { ok: true } }), { status: 200 });
  });

  await api.datasourceRegister({
    repoId: 'r-1',
    datasourceConnectionId: 1001,
    tables: [{ tableId: 'orders', name: '订单表' }],
  });
  assert.equal(calls[0].url, 'https://example.test/openapi/open/skills');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    action: 'datasource_register',
    params: {
      repoId: 'r-1',
      datasourceConnectionId: 1001,
      tables: [{ tableId: 'orders', name: '订单表' }],
    },
  });

  await api.uploadFile(
    { fileName: 'notes.md', bytes: new TextEncoder().encode('# hello'), contentType: 'text/markdown' },
    { repoId: 'r-1', name: '笔记', description: '上传测试' },
  );
  assert.equal(calls[1].url, 'https://example.test/openapi/open/file_upload');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer T');
  assert.equal(calls[1].init.body instanceof FormData, true);
  assert.equal(calls[1].init.body.get('repoId'), 'r-1');
  assert.equal(calls[1].init.body.get('name'), '笔记');
  assert.equal(calls[1].init.body.get('description'), '上传测试');
  const file = calls[1].init.body.get('file');
  assert.equal(file.name, 'notes.md');
  assert.equal(await file.text(), '# hello');
});

test('makeDomeryApi: 401 / 业务 code / 鉴权服务 / SSL / 超时 的结构化错误', async () => {
  const errorOf = async (fetchImpl, timeoutMs = 1000) => {
    try {
      await makeDomeryApi({ apiUrl: 'https://example.test/api', token: 'T', timeoutMs }, fetchImpl)
        .workspaceFiles('c-1');
      return undefined;
    } catch (error) {
      return error;
    }
  };

  assert.equal((await errorOf(jsonFetch(() => ({ body: { message: 'unauthorized' }, status: 401 }))))?.kind, 'auth');
  assert.equal((await errorOf(jsonFetch(() => ({ body: { code: 40001, message: 'token expired' } }))))?.kind, 'auth');
  assert.equal((await errorOf(jsonFetch(() => ({ body: { code: 50001, message: '鉴权服务暂时不可用' } }))))?.kind, 'auth-service');
  assert.equal((await errorOf(jsonFetch(() => ({ body: { code: 40002, message: '参数错误' } }))))?.kind, 'business');
  const traced = await errorOf(jsonFetch(() => ({
    body: { code: 40002, message: '参数错误', traceId: 'trace-123' },
  })));
  assert.equal(traced?.traceId, 'trace-123');
  assert.match(traced.message, /traceId=trace-123/);
  assert.equal((await errorOf(async () => { throw new Error('self signed certificate'); }))?.kind, 'ssl');

  const slowFetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  assert.equal((await errorOf(slowFetch, 15))?.kind, 'timeout');
});

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dashboardSkillsTools } from '../src/skills-tools.ts';

const dir = await mkdtemp(join(tmpdir(), 'dsh-ai-data-dashboard-tools-'));
const tokenFile = join(dir, 'token');
const config = {
  apiUrl: 'https://example.test/skills',
  oauthAuthorizeUrl: 'https://example.test/connect/authorize',
  oauthTokenUrl: 'https://example.test/oauth/token',
  oauthClientId: 'deepseek-harness',
  oauthScope: 'skills',
  oauthRedirectUri: '',
  tokenPageUrl: 'https://example.test/skills-token',
  platformUrlPrefix: 'https://example.test/ai-chat?conversation=',
  tokenFile,
  pollIntervalMs: 5,
  maxWaitMs: 500,
  requestTimeoutMs: 1000,
};
const tools = Object.fromEntries(dashboardSkillsTools(config).map((tool) => [tool.name, tool]));
const exec = () => ({ signal: new AbortController().signal });

let requestLog = [];
let responseData = {};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_url, init) => {
  requestLog.push(init?.body ? JSON.parse(init.body) : undefined);
  return new Response(JSON.stringify({ code: 0, message: 'success', data: responseData }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
after(async () => {
  globalThis.fetch = originalFetch;
  await rm(dir, { recursive: true, force: true });
});

function metaOf(tool, args, value) {
  return tool.output.presentationMeta(args, value);
}

test('工具清单：16 个语义库 / 知识项 / 数据连接与元数据工具，且都声明输出契约与卡片', () => {
  assert.deepEqual(Object.keys(tools).sort(), [
    'data_connection_create',
    'data_connection_delete',
    'data_connection_detail',
    'data_connection_engines',
    'data_connection_list',
    'data_connection_update',
    'data_connection_verify',
    'data_database_list',
    'data_table_list',
    'knowledge_item_create',
    'knowledge_item_list',
    'semantic_repo_create',
    'semantic_repo_delete',
    'semantic_repo_detail',
    'semantic_repo_list',
    'semantic_repo_update',
  ]);
  const sampleArgs = {
    repoId: 'r-1', name: '示例', desc: '描述', connectionId: '1001',
    engineCode: 'MYSQL', authType: 'PASSWORD', params: {}, requestId: 'req-1',
    repoType: 'all', pageNo: 1, pageSize: 20, keyword: 'k', parentPath: ['db'],
    tableIds: ['orders'],
  };
  for (const tool of Object.values(tools)) {
    assert.equal(tool.output.schema.properties.text.type, 'string');
    assert.ok(tool.output.schema.properties.payload);
    assert.equal(tool.presentCall(sampleArgs).card, 'generic');
  }
  assert.equal(tools.data_connection_create.parameters.properties.params.additionalProperties, true);
  assert.equal(tools.data_connection_update.parameters.properties.params.additionalProperties, true);
  assert.equal(tools.data_connection_verify.parameters.properties.params.additionalProperties, true);
});

test('无 token 时返回 domery-token 提示，不调用Axirow', async () => {
  await rm(tokenFile, { force: true });
  requestLog = [];
  const args = { repoType: 'all' };
  const value = await tools.semantic_repo_list.execute(args, exec());
  const meta = metaOf(tools.semantic_repo_list, args, value);
  assert.equal(meta.kind, 'domery-token');
  assert.equal(meta.hasToken, false);
  assert.match(value.text, /html_dashboard_oauth_login/);
  assert.equal(requestLog.length, 0);
});

test('semantic_repo_list / detail / create / update / delete 的 action 与参数', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    total: 2,
    list: [
      { repoId: 'r-1', name: '销售语义库', desc: '销售口径', repoType: 'user' },
      { repoId: 'r-2', name: '库存语义库' },
    ],
  };
  let value = await tools.semantic_repo_list.execute({
    repoType: 'user', pageNo: 2, pageSize: 20,
  }, exec());
  assert.deepEqual(requestLog[0], {
    action: 'semantic_repo_list',
    params: { repoType: 'user', pageNo: 2, pageSize: 20 },
  });
  assert.match(value.text, /销售语义库/);
  assert.equal(metaOf(tools.semantic_repo_list, {}, value).kind, 'domery-crud');
  assert.equal(metaOf(tools.semantic_repo_list, {}, value).data.items.length, 2);

  responseData = { repoId: 'r-1', name: '销售语义库', desc: '详情描述' };
  value = await tools.semantic_repo_detail.execute({ repoId: 'r-1' }, exec());
  assert.deepEqual(requestLog[1], {
    action: 'semantic_repo_detail',
    params: { repoId: 'r-1' },
  });
  assert.match(value.text, /销售语义库/);
  assert.match(value.text, /详情描述/);

  responseData = { repoId: 'r-new' };
  value = await tools.semantic_repo_create.execute({ name: '新语义库', desc: '新描述' }, exec());
  assert.deepEqual(requestLog[2], {
    action: 'semantic_repo_create',
    params: { name: '新语义库', desc: '新描述' },
  });
  assert.equal(metaOf(tools.semantic_repo_create, {}, value).data.repoId, 'r-new');
  assert.equal(metaOf(tools.semantic_repo_create, {}, value).data.name, '新语义库');
  assert.match(value.text, /repoId=r-new/);

  responseData = { repoId: 'r-new', name: '新语义库V2', desc: '改描述' };
  value = await tools.semantic_repo_update.execute({
    repoId: 'r-new', name: '新语义库V2', desc: '改描述',
  }, exec());
  assert.deepEqual(requestLog[3], {
    action: 'semantic_repo_update',
    params: { repoId: 'r-new', name: '新语义库V2', desc: '改描述' },
  });
  assert.match(value.text, /新语义库V2/);

  responseData = { repoId: 'r-new' };
  value = await tools.semantic_repo_delete.execute({ repoId: 'r-new' }, exec());
  assert.deepEqual(requestLog[4], {
    action: 'semantic_repo_delete',
    params: { repoId: 'r-new' },
  });
  assert.match(value.text, /已删除语义库/);

  await assert.rejects(
    tools.semantic_repo_update.execute({ repoId: 'r-new' }, exec()),
    /至少传一个/,
  );
  await assert.rejects(
    tools.semantic_repo_create.execute({ name: '   ' }, exec()),
    /name 是必填参数/,
  );

  requestLog = [];
  const marketId = 'market-384b5ed5-f335-c9ce-379f-f2eb4669a191';
  const blockedUpdate = await tools.semantic_repo_update.execute({
    repoId: marketId, name: '不能改',
  }, exec());
  assert.match(blockedUpdate.text, /数据广场语义库不支持编辑/);
  assert.equal(metaOf(tools.semantic_repo_update, {}, blockedUpdate).kind, 'domery-error');
  const blockedDelete = await tools.semantic_repo_delete.execute({ repoId: marketId }, exec());
  assert.match(blockedDelete.text, /数据广场语义库不支持删除/);
  assert.equal(metaOf(tools.semantic_repo_delete, {}, blockedDelete).kind, 'domery-error');
  assert.equal(requestLog.length, 0);
});

test('data_connection_engines / list / detail：返回引擎字段，详情不回显密钥', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    engines: [
      { code: 'MYSQL', displayName: 'MySQL', authTypes: ['PASSWORD'], fields: [{ key: 'host', required: true }] },
      { code: 'HIVE', displayName: 'Hive' },
    ],
  };
  let value = await tools.data_connection_engines.execute({}, exec());
  assert.deepEqual(requestLog[0], { action: 'data_connection_engines', params: {} });
  assert.match(value.text, /MySQL/);
  assert.match(value.text, /HIVE/);
  assert.equal(metaOf(tools.data_connection_engines, {}, value).data.count, 2);

  responseData = { list: [{ id: 1001, name: '销售库', engineCode: 'MYSQL', passwordSet: true }] };
  value = await tools.data_connection_list.execute({ keyword: '销售' }, exec());
  assert.deepEqual(requestLog[1], {
    action: 'data_connection_list',
    params: { keyword: '销售' },
  });
  assert.match(value.text, /销售库/);
  assert.equal(metaOf(tools.data_connection_list, {}, value).data.items[0].connectionId, '1001');

  responseData = {
    connectionId: 1001,
    name: '销售库',
    engineCode: 'MYSQL',
    params: { host: '10.0.0.1', username: 'readonly', password: 'top-secret' },
  };
  value = await tools.data_connection_detail.execute({ connectionId: '1001' }, exec());
  assert.deepEqual(requestLog[2], {
    action: 'data_connection_detail',
    params: { connectionId: 1001 },
  });
  assert.equal(JSON.stringify(value).includes('top-secret'), false);
  assert.match(value.text, /已配置密钥/);
  assert.deepEqual(metaOf(tools.data_connection_detail, {}, value).data.params, {
    host: '10.0.0.1',
    username: 'readonly',
  });
});

test('data_connection_create / update / delete / verify：幂等键、confirm 与连接测试', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    connectionId: 1002,
    name: '销售库MySQL',
    engineCode: 'MYSQL',
    authType: 'PASSWORD',
    params: { host: '10.0.0.1', port: 3306, username: 'readonly', password: 'secret-password' },
  };
  let value = await tools.data_connection_create.execute({
    name: '销售库MySQL',
    description: '生产只读',
    engineCode: 'MYSQL',
    authType: 'PASSWORD',
    params: { host: '10.0.0.1', port: 3306, username: 'readonly', password: 'secret-password' },
  }, exec());
  const createCall = requestLog[0];
  assert.equal(createCall.action, 'data_connection_create');
  assert.equal(createCall.params.name, '销售库MySQL');
  assert.equal(createCall.params.engineCode, 'MYSQL');
  assert.match(createCall.params.requestId, /^dashboard-/);
  assert.equal(createCall.params.params.password, 'secret-password');
  assert.equal(JSON.stringify(value).includes('secret-password'), false);
  assert.equal(metaOf(tools.data_connection_create, {}, value).data.connectionId, '1002');
  assert.match(value.text, /connectionId=1002/);

  responseData = { connectionId: 1002, name: '销售库MySQL-新' };
  value = await tools.data_connection_update.execute({
    connectionId: '1002',
    name: '销售库MySQL-新',
    description: '新描述',
    engineCode: 'MYSQL',
    authType: 'PASSWORD',
    params: { host: '10.0.0.2', password: 'new-secret' },
    confirm: true,
  }, exec());
  assert.deepEqual(requestLog[1], {
    action: 'data_connection_update',
    params: {
      connectionId: 1002,
      name: '销售库MySQL-新',
      description: '新描述',
      engineCode: 'MYSQL',
      authType: 'PASSWORD',
      params: { host: '10.0.0.2', password: 'new-secret' },
      confirm: true,
    },
  });
  assert.equal(JSON.stringify(value).includes('new-secret'), false);
  assert.match(value.text, /修改字段/);

  responseData = { success: false, message: '密码错误' };
  value = await tools.data_connection_verify.execute({ connectionId: '1002' }, exec());
  assert.deepEqual(requestLog[2], {
    action: 'data_connection_verify',
    params: { connectionId: 1002 },
  });
  assert.match(value.text, /连接测试失败/);
  assert.match(value.text, /密码错误/);
  assert.equal(metaOf(tools.data_connection_verify, {}, value).data.result.ok, false);

  responseData = { success: true, latencyMs: 42 };
  value = await tools.data_connection_verify.execute({
    name: '临时连接', engineCode: 'MYSQL', authType: 'PASSWORD',
    params: { host: '10.0.0.1', port: 3306 },
  }, exec());
  assert.deepEqual(requestLog[3], {
    action: 'data_connection_verify',
    params: {
      name: '临时连接',
      engineCode: 'MYSQL',
      authType: 'PASSWORD',
      params: { host: '10.0.0.1', port: 3306 },
    },
  });
  assert.match(value.text, /连接测试成功/);
  assert.match(value.text, /42 ms/);

  responseData = { connectionId: 1002 };
  value = await tools.data_connection_delete.execute({ connectionId: '1002' }, exec());
  assert.deepEqual(requestLog[4], {
    action: 'data_connection_delete',
    params: { connectionId: 1002 },
  });
  assert.match(value.text, /已删除数据连接/);
});

test('data_database_list / data_table_list：只读结构化返回与 parentPath', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    total: 1,
    list: [{ name: 'sales_db', path: ['sales_db'], nodeType: 'DATABASE', comment: '销售库' }],
  };
  let value = await tools.data_database_list.execute({
    connectionId: '1001', keyword: 'sales', pageNo: 1, pageSize: 50,
  }, exec());
  assert.deepEqual(requestLog[0], {
    action: 'data_database_list',
    params: { connectionId: 1001, keyword: 'sales', pageNo: 1, pageSize: 50 },
  });
  assert.match(value.text, /sales_db/);
  assert.equal(metaOf(tools.data_database_list, {}, value).data.items[0].path[0], 'sales_db');

  responseData = {
    total: 1,
    list: [{ tableName: 'orders', tableType: 'TABLE', tableComment: '订单表', path: ['sales_db'] }],
  };
  value = await tools.data_table_list.execute({
    connectionId: '1001', parentPath: ['sales_db'], keyword: 'order', pageNo: 1, pageSize: 50,
  }, exec());
  assert.deepEqual(requestLog[1], {
    action: 'data_table_list',
    params: {
      connectionId: 1001,
      parentPath: ['sales_db'],
      keyword: 'order',
      pageNo: 1,
      pageSize: 50,
    },
  });
  assert.match(value.text, /orders/);
  assert.match(value.text, /只读/);

  await assert.rejects(
    tools.data_table_list.execute({ connectionId: '' }, exec()),
    /connectionId 是必填参数/,
  );
});

test('knowledge_item_list：按 repoId 返回语义库的知识项，支持关键字过滤', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    user: [{
      repo_id: 'r-1',
      name: '销售语义库',
      items: [
        { item_id: 'i-1', name: '订单表', description: '订单明细', fields: [
          { name: 'order_id', type: 'BIGINT', comment: '订单 ID' },
          { fieldName: 'amount', dataType: 'DECIMAL', description: '金额' },
        ] },
        { item_id: 'i-2', name: '客户表', description: '客户信息' },
      ],
    }],
    market: [{ repo_id: 'market-1', name: '美股', items: [{ item_id: 'i-m', name: 'EOD 行情' }] }],
  };
  let value = await tools.knowledge_item_list.execute({ repoId: 'r-1' }, exec());
  assert.deepEqual(requestLog[0], { action: 'repo_list', params: { need_item_detail: true } });
  assert.match(value.text, /订单表/);
  assert.match(value.text, /客户表/);
  assert.doesNotMatch(value.text, /EOD 行情/);
  let meta = metaOf(tools.knowledge_item_list, {}, value);
  assert.equal(meta.data.repoId, 'r-1');
  assert.equal(meta.data.items.length, 2);
  assert.deepEqual(meta.data.items[0].fields, [
    { name: 'order_id', type: 'BIGINT', description: '订单 ID' },
    { name: 'amount', type: 'DECIMAL', description: '金额' },
  ]);

  value = await tools.knowledge_item_list.execute({ repoId: 'r-1', keyword: '订单' }, exec());
  meta = metaOf(tools.knowledge_item_list, {}, value);
  assert.equal(meta.data.items.length, 1);
  assert.equal(meta.data.items[0].name, '订单表');

  value = await tools.knowledge_item_list.execute({ repoId: 'missing' }, exec());
  assert.match(value.text, /没有知识项/);

  await assert.rejects(
    tools.knowledge_item_list.execute({ repoId: '' }, exec()),
    /repoId 是必填参数/,
  );
});

test('knowledge_item_create：从数据连接注册表创建知识项并返回逐表结果', async () => {
  await writeFile(tokenFile, 'domery_sk_test');
  requestLog = [];
  responseData = {
    success_list: [{ tableId: 'orders', itemId: 'i-orders' }],
    fail_list: [{ tableId: 'users', errorMsg: '表不存在' }],
    success_count: 1,
    fail_count: 1,
  };
  const value = await tools.knowledge_item_create.execute({
    repoId: 'r-1',
    connectionId: '1001',
    tableIds: ['orders', 'users'],
  }, exec());
  assert.deepEqual(requestLog[0], {
    action: 'datasource_register',
    params: {
      repoId: 'r-1',
      datasourceConnectionId: 1001,
      tables: [{ tableId: 'orders' }, { tableId: 'users' }],
    },
  });
  assert.match(value.text, /成功 1 张表，失败 1 张表/);
  assert.match(value.text, /i-orders/);
  assert.match(value.text, /表不存在/);
  const meta = metaOf(tools.knowledge_item_create, {}, value);
  assert.equal(meta.kind, 'domery-crud');
  assert.equal(meta.data.failCount, 1);

  const blocked = await tools.knowledge_item_create.execute({
    repoId: 'market-3e99134e-0abb-4da7-94fc-5d44a82dd19d',
    connectionId: '1001',
    tableIds: ['orders'],
  }, exec());
  assert.match(blocked.text, /数据广场语义库不支持添加知识项/);
  assert.equal(metaOf(tools.knowledge_item_create, {}, blocked).kind, 'domery-error');
  assert.equal(requestLog.length, 1, '数据广场不应调用 datasource_register');

  await assert.rejects(
    tools.knowledge_item_create.execute({ repoId: 'r-1', connectionId: '1001', tableIds: [] }, exec()),
    /tableIds 至少包含一个表名/,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, name, inject, Config } from '../lib/index.js';

const config = {
  apiUrl: 'https://example.test/api',
  oauthAuthorizeUrl: 'https://example.test/connect/authorize',
  oauthTokenUrl: 'https://example.test/oauth/token',
  oauthClientId: 'deepseek-harness',
  oauthScope: 'skills',
  oauthRedirectUri: 'http://127.0.0.1:63164/ai-dashboard/oauth/callback',
  tokenPageUrl: 'https://axirow.ai/skills-token',
  platformUrlPrefix: 'https://axirow.ai/ai-chat?conversation=',
  tokenFile: '/tmp/domery-integration/token',
  pollIntervalMs: 5,
  maxWaitMs: 500,
  requestTimeoutMs: 1000,
};

function fakeContext() {
  const state = { tools: [], providers: [], sections: [] };
  const ctx = {
    effect: (fn) => fn(),
    tools: {
      register: (def) => {
        state.tools.push(def);
        return () => undefined;
      },
    },
    skills: {
      registerProvider: (factory) => {
        state.providers.push(factory());
        return () => undefined;
      },
    },
    systemPrompt: {
      section: (section) => {
        state.sections.push(section);
        return () => undefined;
      },
    },
  };
  return { ctx, state };
}

test('Config schema 解析默认值，只保留 HTML 生成流程需要的配置', () => {
  const parsed = Config({});
  assert.equal(parsed.apiUrl, 'https://axirow.ai/external/abi_shakespeare/openapi/open/skills');
  assert.equal(parsed.tokenFile, '~/.dsh/ai-dashboard/token');
  assert.equal(parsed.pollIntervalMs, 5000);
  assert.equal(parsed.maxWaitMs, 1800000);
  assert.equal(parsed.requestTimeoutMs, 30000);
  assert.equal(parsed.fileUploadUrl, 'https://axirow.ai/external/abi_shakespeare/openapi/open/file_upload');
  assert.equal(parsed.datasourceRegisterTimeoutMs, 180000);
  assert.equal(parsed.uploadTimeoutMs, 120000);
  assert.equal(parsed.oauthAuthorizeUrl, 'https://axirow.ai/connect/authorize');
  assert.equal(
    new URL(parsed.tokenPageUrl).searchParams.get('dsh-plugin-name'),
    'dsh-ai-data-dashboard',
  );
  assert.equal(
    parsed.oauthTokenUrl,
    'https://axirow.ai/external/abi_shakespeare/oauth/token',
  );
  assert.equal(parsed.oauthClientId, 'deepseek-harness');
  assert.equal(parsed.oauthScope, 'skills');
  assert.equal(parsed.oauthRedirectUri, '');
  for (const removed of [
    'knowledgeUrl',
    'repoPreviewLimit',
    'workspaceFilePreviewLimit',
  ]) {
    assert.equal(removed in parsed, false, `${removed} 不应再出现在配置里`);
  }
});

test('apply: 22 工具 + 1 SkillProvider + 1 系统提示段落，覆盖资产管理与 HTML 生成', async () => {
  assert.equal(name, 'ai-dashboard');
  assert.deepEqual(inject, ['tools', 'skills', 'systemPrompt']);
  const { ctx, state } = fakeContext();
  apply(ctx, config);

  assert.deepEqual(state.tools.map((t) => t.name).sort(), [
    'data_connection_create',
    'data_connection_delete',
    'data_connection_detail',
    'data_connection_engines',
    'data_connection_list',
    'data_connection_update',
    'data_connection_verify',
    'data_database_list',
    'data_table_list',
    'html_dashboard_fetch_artifact', 'html_dashboard_generate', 'html_dashboard_oauth_login', 'html_dashboard_oauth_login_wait', 'html_dashboard_poll', 'html_dashboard_set_token',
    'knowledge_item_create',
    'knowledge_item_list',
    'semantic_repo_create',
    'semantic_repo_delete',
    'semantic_repo_detail',
    'semantic_repo_list',
    'semantic_repo_update',
  ]);
  for (const tool of state.tools) {
    assert.equal(typeof tool.execute, 'function');
    assert.equal(typeof tool.output.presentationMeta, 'function');
    assert.equal(tool.output.schema.properties.text.type, 'string');
  }

  assert.equal(state.sections.length, 1);
  assert.equal(state.sections[0].name, 'tool:ai-dashboard');
  assert.equal(state.sections[0].order, 117);
  const prompt = state.sections[0].text;
  assert.match(prompt, /^## AI 数据看板\n/);
  assert.doesNotMatch(prompt, /HTML 看板（Axirow）/);
  assert.match(prompt, /html_dashboard_generate/);
  assert.match(prompt, /html_dashboard_poll/);
  assert.match(prompt, /html_dashboard_fetch_artifact/);
  assert.match(prompt, /artifact_type="html"/);
  assert.match(prompt, /html_dashboard_oauth_login/);
  assert.match(prompt, /ai-data-dashboard/);
  assert.match(prompt, /semantic_repo_list/);
  assert.match(prompt, /semantic_repo_create/);
  assert.match(prompt, /data_connection_engines/);
  assert.match(prompt, /data_database_list/);
  assert.match(prompt, /data_table_list/);
  assert.match(prompt, /只读/);
  assert.match(prompt, /knowledge_item_list/);
  assert.match(prompt, /knowledge_item_create/);
  assert.match(prompt, /知识项以语义库为维度管理/);
  assert.match(prompt, /动态 HTML 看板/);
  assert.match(prompt, /tool_info/);
  assert.match(prompt, /知识库/);
  for (const removed of [
    'list_repos', 'make_ppt', 'make_illustration_report', 'workspace_files', 'US Equity', 'data-analysis',
  ]) {
    assert.doesNotMatch(prompt, new RegExp(removed), `提示词不应再包含 ${removed}`);
  }

  assert.equal(state.providers.length, 1);
  const provider = state.providers[0];
  assert.equal(provider.name, 'ai-dashboard');
  const candidates = await provider.list({});
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, 'ai-data-dashboard');
  assert.equal(candidates[0].source, 'bundled');
  const skill = await provider.get(candidates[0], {});
  assert.match(skill.content, /html_dashboard_set_token/);
  assert.match(skill.content, /html_dashboard_poll/);
  assert.match(skill.content, /html_dashboard_oauth_login/);
  assert.match(skill.content, /html_dashboard_generate/);
  assert.match(skill.content, /html_dashboard_fetch_artifact/);
  assert.match(skill.content, /skills-token/);
  for (const removed of [
    'list_repos', 'make_ppt', 'make_illustration_report', 'workspace_files',
  ]) {
    assert.doesNotMatch(skill.content, new RegExp(removed), `技能说明不应再指导 ${removed}`);
  }
});

function fakeContextWithWebServices() {
  const state = {
    tools: [],
    providers: [],
    sections: [],
    requestListeners: [],
    routes: [],
    fetchRoutes: [],
  };
  const webServer = {
    register: (route) => {
      state.routes.push(route);
      return () => undefined;
    },
    getOrigin: () => 'http://127.0.0.1:63164',
  };
  const webContext = {
    effect: (fn) => { fn(); },
    on: (_event, listener) => {
      state.requestListeners.push(listener);
      return () => undefined;
    },
    webServer,
  };
  const connectionContext = {
    effect: (fn) => { fn(); },
    connection: {
      fetch: {
        register: (route) => {
          state.fetchRoutes.push(route);
          return async () => undefined;
        },
      },
    },
  };
  const ctx = {
    effect: (fn) => { fn(); },
    get: (name) => {
      if (name === 'webApp') return { getAdvertisedUrl: () => 'http://127.0.0.1:63164' };
      if (name === 'webServer') return webServer;
      return undefined;
    },
    inject: (deps, callback) => {
      if (deps.includes('webServer')) callback(webContext);
      if (deps.includes('connection')) callback(connectionContext);
    },
    tools: {
      register: (def) => {
        state.tools.push(def);
        return () => undefined;
      },
    },
    skills: {
      registerProvider: (factory) => {
        state.providers.push(factory());
        return () => undefined;
      },
    },
    systemPrompt: {
      section: (section) => {
        state.sections.push(section);
        return () => undefined;
      },
    },
  };
  return { ctx, state };
}

test('OAuth 回调在 WebServer 路由认证前被拦截；注册 HTML 与数据资产管理路由', async () => {
  const { ctx, state } = fakeContextWithWebServices();
  apply(ctx, config);

  assert.ok(state.routes.some((route) => route.path === '/ai-dashboard/oauth/callback'));
  const callbackRoute = state.routes.find((route) => route.path === '/ai-dashboard/oauth/callback');
  assert.equal(callbackRoute.auth, 'anonymous');
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/oauth/login'));
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/locale'));
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/artifact/html'));
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/dashboard-sql'));
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/artifacts'));
  assert.ok(state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/knowledge-base'));
  for (const path of [
    '/api/ai-dashboard/skills/repos',
    '/api/ai-dashboard/skills/repo',
    '/api/ai-dashboard/skills/recommended-queries',
    '/api/ai-dashboard/skills/connection-engines',
    '/api/ai-dashboard/skills/connections',
    '/api/ai-dashboard/skills/connection',
    '/api/ai-dashboard/skills/connection-verify',
    '/api/ai-dashboard/skills/databases',
    '/api/ai-dashboard/skills/tables',
    '/api/ai-dashboard/skills/knowledge-items',
    '/api/ai-dashboard/skills/knowledge-item-register',
    '/api/ai-dashboard/skills/knowledge-item-upload',
  ]) {
    assert.ok(state.fetchRoutes.some((route) => route.path === path), `应注册 ${path}`);
  }
  assert.equal(
    state.fetchRoutes.some((route) => route.path === '/api/ai-dashboard/artifact/preview'),
    false,
    'PPT 预览接口不应再注册',
  );
  assert.equal(state.requestListeners.length > 0, true);
  const listener = state.requestListeners[0];

  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(body = '') {
      this.body = body;
    },
  };
  let nextCalled = false;
  await listener({
    headers: { host: '127.0.0.1:63164', 'sec-fetch-site': 'cross-site' },
    url: '/ai-dashboard/oauth/callback?code=probe&state=probe',
    method: 'GET',
  }, response, async () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 400);
  assert.match(response.body, /授权请求已失效/);

  nextCalled = false;
  await listener({
    headers: { host: '127.0.0.1:63164', 'sec-fetch-site': 'cross-site' },
    url: '/other/path',
    method: 'GET',
  }, {
    writeHead() {},
    end() {},
  }, async () => { nextCalled = true; });
  assert.equal(nextCalled, true);

  nextCalled = false;
  await listener({
    headers: { host: 'evil.test' },
    url: '/ai-dashboard/oauth/callback?code=probe&state=probe',
    method: 'GET',
  }, {
    writeHead() {},
    end() {},
  }, async () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test('风格路由：POST /api/ai-dashboard/style 校验并保存当前报告风格', async () => {
  const { ctx, state } = fakeContextWithWebServices();
  apply(ctx, config);
  const styleRoute = state.fetchRoutes.find((route) => route.path === '/api/ai-dashboard/style');
  assert.ok(styleRoute);
  assert.deepEqual(styleRoute.methods, ['POST']);

  const post = (body) => styleRoute.fetch(new Request('http://127.0.0.1:63164/api/ai-dashboard/style', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));

  const ok = await post({ style: 'styleCyberpunk' });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { style: 'styleCyberpunk' });

  const cleared = await post({ style: '' });
  assert.deepEqual(await cleared.json(), { style: '' });

  const invalid = await post({ style: 'style-unknown' });
  assert.deepEqual(await invalid.json(), { style: '' });
});

test('知识库路由：按 sessionId 保存和读取当前会话选择的知识库', async () => {
  const { ctx, state } = fakeContextWithWebServices();
  apply(ctx, config);
  const route = state.fetchRoutes.find((item) => item.path === '/api/ai-dashboard/knowledge-base');
  assert.ok(route);
  assert.deepEqual(route.methods, ['GET', 'POST']);

  const get = (sessionId) => route.fetch(new Request(
    `http://127.0.0.1:63164/api/ai-dashboard/knowledge-base?sessionId=${encodeURIComponent(sessionId)}`,
  ));
  const post = (body) => route.fetch(new Request('http://127.0.0.1:63164/api/ai-dashboard/knowledge-base', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));

  assert.deepEqual(await (await get('s-1')).json(), { repoIds: [], repoId: '' });
  let response = await post({ sessionId: 's-1', repoIds: ['repo-1', 'repo-2'] });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { repoIds: ['repo-1', 'repo-2'], repoId: 'repo-1' });
  assert.deepEqual(await (await get('s-1')).json(), { repoIds: ['repo-1', 'repo-2'], repoId: 'repo-1' });
  assert.deepEqual(await (await get('s-2')).json(), { repoIds: [], repoId: '' });

  response = await post({ sessionId: 's-1', repoIds: [] });
  assert.deepEqual(await response.json(), { repoIds: [], repoId: '' });
  assert.deepEqual(await (await get('s-1')).json(), { repoIds: [], repoId: '' });

  response = await post({ sessionId: 's-2', repoId: 'repo-legacy' });
  assert.deepEqual(await response.json(), { repoIds: ['repo-legacy'], repoId: 'repo-legacy' });

  response = await post({ repoId: 'repo-1' });
  assert.equal(response.status, 400);
});

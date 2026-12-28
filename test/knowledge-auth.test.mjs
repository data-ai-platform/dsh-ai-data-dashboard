import test from 'node:test';
import assert from 'node:assert/strict';
import { isKnowledgeAuthFailure, knowledgeErrorCode } from '../src/knowledge-auth.ts';

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('知识库鉴权识别：无 token 与登录失效都提示前往插件页登录', async () => {
  const missing = jsonResponse(401, { error: { code: 'NO_TOKEN', message: '请先登录' } });
  assert.equal(await knowledgeErrorCode(missing), 'NO_TOKEN');
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 401 }), 'NO_TOKEN'), true);

  const expired = jsonResponse(401, { error: { code: 'DOMERY_AUTH', message: '鉴权失败' } });
  assert.equal(await knowledgeErrorCode(expired), 'DOMERY_AUTH');
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 401 }), 'DOMERY_AUTH'), true);

  // 某些旧接口可能只在业务 code 中标记未登录。
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 400 }), 'NO_TOKEN'), true);
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 400 }), 'DOMERY_AUTH'), true);
});

test('知识库鉴权识别：普通加载失败不误判为未登录', async () => {
  const server = jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } });
  assert.equal(await knowledgeErrorCode(server), 'INTERNAL');
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 500 }), 'INTERNAL'), false);
  assert.equal(isKnowledgeAuthFailure(new Response(null, { status: 502 }), 'DOMERY_NETWORK'), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearKnowledgeEntryRequest,
  getKnowledgeEntryRequest,
  requestKnowledgeEntry,
  subscribeKnowledgeEntryRequests,
} from '../src/knowledge-entry.ts';

test('去对话请求：记录目标语义库、通知订阅方并按令牌清理', () => {
  clearKnowledgeEntryRequest();
  let calls = 0;
  const unsubscribe = subscribeKnowledgeEntryRequests(() => { calls += 1; });
  try {
    assert.equal(getKnowledgeEntryRequest(), undefined);
    assert.equal(requestKnowledgeEntry('   '), undefined);

    const first = requestKnowledgeEntry('repo-1');
    assert.deepEqual(first, { repoId: 'repo-1', token: 1 });
    assert.deepEqual(getKnowledgeEntryRequest(), first);
    assert.equal(calls, 1);

    const second = requestKnowledgeEntry('repo-2');
    assert.deepEqual(second, { repoId: 'repo-2', token: 2 });
    assert.equal(calls, 2);

    // 消费旧请求时不能清掉后来提交的新请求。
    clearKnowledgeEntryRequest(first.token);
    assert.deepEqual(getKnowledgeEntryRequest(), second);
    clearKnowledgeEntryRequest(second.token);
    assert.equal(getKnowledgeEntryRequest(), undefined);
    assert.equal(calls, 3);
  } finally {
    unsubscribe();
    clearKnowledgeEntryRequest();
  }
});

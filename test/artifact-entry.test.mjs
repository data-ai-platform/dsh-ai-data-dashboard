import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearArtifactEntryRequest,
  getArtifactEntryRequest,
  requestArtifactEntry,
  subscribeArtifactEntryRequests,
} from '../src/artifact-entry.ts';

test('产物深链请求：记录会话/文件、通知订阅方并按令牌清理', () => {
  clearArtifactEntryRequest();
  let calls = 0;
  const unsubscribe = subscribeArtifactEntryRequests(() => { calls += 1; });
  try {
    assert.equal(getArtifactEntryRequest(), undefined);
    assert.equal(requestArtifactEntry({ conversationId: '   ' }), undefined);

    const first = requestArtifactEntry({ conversationId: 'conv-1', fileName: 'report.html' });
    assert.deepEqual(first, { conversationId: 'conv-1', fileName: 'report.html', token: 1 });
    assert.deepEqual(getArtifactEntryRequest(), first);
    assert.equal(calls, 1);

    const second = requestArtifactEntry({ conversationId: ' conv-2 ' });
    assert.deepEqual(second, { conversationId: 'conv-2', token: 2 });
    assert.equal(calls, 2);

    clearArtifactEntryRequest(first.token);
    assert.deepEqual(getArtifactEntryRequest(), second);
    clearArtifactEntryRequest(second.token);
    assert.equal(getArtifactEntryRequest(), undefined);
    assert.equal(calls, 3);
  } finally {
    unsubscribe();
    clearArtifactEntryRequest();
  }
});

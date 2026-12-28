import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDashboardDeepLinkTarget } from '../src/deep-link.ts';

test('会话内产物链接：只接受 https://domery.ai/ai-chat?conversation=<id>', () => {
  assert.deepEqual(
    parseDashboardDeepLinkTarget('https://domery.ai/ai-chat?conversation=conv-1'),
    { kind: 'artifact', artifact: { conversationId: 'conv-1', artifactType: 'html' } },
  );
  for (const url of [
    'http://domery.ai/ai-chat?conversation=conv-1',
    'https://www.domery.ai/ai-chat?conversation=conv-1',
    'https://domery.ai.evil.test/ai-chat?conversation=conv-1',
    'https://example.com/ai-chat?conversation=conv-1',
    'https://domery.ai/other?conversation=conv-1',
    'https://domery.ai/ai-chat/?conversation=conv-1',
    'https://domery.ai/ai-chat',
    'https://domery.ai/ai-chat?conversation=%20%20',
    'https://domery.ai/ai-chat?conversation=conv-1&from=reply',
    'https://domery.ai/ai-chat?conversation=conv-1&conversation=conv-2',
    'https://domery.ai/ai-chat?conversation=conv-1#section',
    'https://domery.ai:8443/ai-chat?conversation=conv-1',
    'https://user@domery.ai/ai-chat?conversation=conv-1',
    'https://domery.ai/ai-chat?ai-dashboard=artifact&conversationId=conv-1',
    'https://domery.ai/ai-chat?conversationId=conv-1',
    'https://domery.ai/ai-chat?conversation=conv-1&ai-dashboard=semantic',
    'https://domery.ai/ai-chat?conversation=conv-1&ai-dashboard=dynamic',
    'dsh://open?ai-dashboard=artifact&conversationId=conv-1&fileName=report.html',
    'dsh://open?ai-dashboard=dynamic',
    'not a url',
  ]) {
    assert.equal(parseDashboardDeepLinkTarget(url), undefined, url);
  }
});

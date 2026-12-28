import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cacheSemanticRepos,
  getCachedSemanticRepos,
  invalidateSemanticRepoCache,
  isSemanticRepoCacheFresh,
  SEMANTIC_REPO_CACHE_TTL_MS,
} from '../src/repo-cache.ts';

test('语义库列表缓存：TTL 内视为新鲜，失效后保留旧列表供先渲染', () => {
  const repo = {
    repoId: 'repo-1',
    name: 'Repo 1',
    description: '',
    repoType: 'user',
    owner: '',
    createdAt: '',
    updatedAt: '',
    raw: {},
  };
  cacheSemanticRepos([repo]);
  assert.deepEqual(getCachedSemanticRepos(), [repo]);
  assert.equal(isSemanticRepoCacheFresh(Date.now() + SEMANTIC_REPO_CACHE_TTL_MS - 1000), true);
  assert.equal(isSemanticRepoCacheFresh(Date.now() + SEMANTIC_REPO_CACHE_TTL_MS + 1000), false);

  invalidateSemanticRepoCache();
  assert.deepEqual(getCachedSemanticRepos(), [repo]);
});

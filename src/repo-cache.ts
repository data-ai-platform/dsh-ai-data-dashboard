/** 聊天框动态报告的语义库列表缓存：避免每次挂载输入框都等待Axirow列表接口。 */
import type { SemanticRepo } from './skills.ts';

export const SEMANTIC_REPO_CACHE_TTL_MS = 60_000;

let cache: { items: SemanticRepo[]; fetchedAt: number } | undefined;

export function getCachedSemanticRepos(): SemanticRepo[] | undefined {
  return cache?.items;
}

export function isSemanticRepoCacheFresh(now = Date.now()): boolean {
  return cache !== undefined && now - cache.fetchedAt < SEMANTIC_REPO_CACHE_TTL_MS;
}

export function cacheSemanticRepos(items: SemanticRepo[]): void {
  cache = { items, fetchedAt: Date.now() };
}

export function invalidateSemanticRepoCache(): void {
  // 保留旧列表供下一次打开聊天框时先渲染，同时把 fresh 标记清掉触发后台刷新。
  if (cache) cache = { ...cache, fetchedAt: 0 };
}

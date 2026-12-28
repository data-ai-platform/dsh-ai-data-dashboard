/** 语义库「去对话」快捷入口：把待选知识库交给会话输入框消费。 */
export interface KnowledgeEntryRequest {
  /** 目标语义库 ID。 */
  repoId: string;
  /** 请求令牌，避免旧的一次性清理误清新请求。 */
  token: number;
}

let pending: KnowledgeEntryRequest | undefined;
let nextToken = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function requestKnowledgeEntry(repoId: string): KnowledgeEntryRequest | undefined {
  const value = repoId.trim();
  if (!value) return undefined;
  nextToken += 1;
  pending = { repoId: value, token: nextToken };
  notify();
  return pending;
}

export function getKnowledgeEntryRequest(): KnowledgeEntryRequest | undefined {
  return pending;
}

export function subscribeKnowledgeEntryRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function clearKnowledgeEntryRequest(token?: number): void {
  if (!pending) return;
  if (token !== undefined && pending.token !== token) return;
  pending = undefined;
  notify();
}

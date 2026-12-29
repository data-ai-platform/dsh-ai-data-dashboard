/** Axirow知识库接口的鉴权失败识别。 */

/** 读取接口失败时返回的 error.code，用于区分未登录与普通加载失败。 */
export async function knowledgeErrorCode(response: Response): Promise<string> {
  const payload = await response.json().catch(() => null) as {
    error?: unknown;
    code?: unknown;
  } | null;
  const nested = payload?.error;
  if (nested !== null && typeof nested === 'object') {
    const code = (nested as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  if (typeof nested === 'string') return nested;
  return typeof payload?.code === 'string' ? payload.code : '';
}

export function isKnowledgeAuthFailure(response: Response, code: string): boolean {
  return response.status === 401 || code === 'NO_TOKEN' || code === 'DOMERY_AUTH';
}

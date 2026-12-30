/**
 * Axirow语义库 / 知识项 / 数据连接 / 数据库与表元数据 Agent 工具。
 *
 * 工具名与Axirow OpenAPI action 同名，参数遵循接口文档（camelCase）。
 * 所有写操作都要求显式 id，列表、详情、引擎和元数据读取为并发安全。
 */
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools';
import { makeDomeryApi, type DomeryResult } from './api.ts';
import type { DomeryConfig } from './config.ts';
import {
  asString,
  cleanRepoType,
  connectionIdParam,
  isDataPlazaRepoId,
  normalizeConnection,
  normalizeConnectionList,
  normalizeDatasourceRegisterResult,
  normalizeDatabaseList,
  normalizeEngines,
  normalizeKnowledgeItemsByRepo,
  normalizeRepo,
  normalizeRepoList,
  normalizeTableList,
  normalizeVerifyResult,
  positiveInt,
  REPO_TYPES,
  type ConnectionEngine,
  type DataConnection,
  type SemanticRepo,
} from './skills.ts';
import {
  OUTPUT_SCHEMA,
  errorOutput,
  noToken,
  readToken,
  type ToolLocale,
  type ToolValue,
} from './tools.ts';

export interface SkillsToolOptions {
  getLocale?: () => ToolLocale;
}

const MAX_LIST_ITEMS = 50;

function jsonOf(value: unknown): JsonValue {
  return value as JsonValue;
}

function randomRequestId(): string {
  const crypto = globalThis.crypto as { randomUUID?: () => string } | undefined;
  const uuid = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : '';
  return uuid ? `dashboard-${uuid}` : `dashboard-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function presentResultMeta(_args: unknown, result: { isError: boolean; meta?: JsonValue }) {
  if (result.isError) return undefined;
  const meta = result.meta !== null && typeof result.meta === 'object' && !Array.isArray(result.meta)
    ? result.meta as Record<string, unknown>
    : undefined;
  if (!meta) return undefined;
  if (meta.kind === 'domery-token') return { card: 'generic' as const, title: 'Token' };
  if (meta.kind === 'domery-error') return { card: 'generic' as const, title: 'Axirow · 调用失败' };
  if (meta.kind === 'domery-crud') {
    return { card: 'generic' as const, title: `Axirow · ${String(meta.action ?? '操作')}` };
  }
  return undefined;
}

function short(value: string, max = 160): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function repoLine(repo: SemanticRepo): string {
  const type = repo.repoType ? ` · ${repo.repoType}` : '';
  const desc = repo.description ? ` — ${short(repo.description, 100)}` : '';
  return `- ${repo.name}（repoId=${repo.repoId}${type}）${desc}`;
}

function connectionLine(connection: DataConnection): string {
  const engine = connection.engineCode || '未知引擎';
  const desc = connection.description ? ` — ${short(connection.description, 100)}` : '';
  return `- ${connection.name}（connectionId=${connection.connectionId} · ${engine}${connection.authType ? ` · ${connection.authType}` : ''}）${desc}`;
}

function enginesDigest(engines: ConnectionEngine[]): string {
  if (engines.length === 0) return 'Axirow没有返回可用的数据连接引擎。';
  return engines.map((engine) => {
    const auth = engine.authTypes.length > 0 ? `，鉴权方式：${engine.authTypes.join('、')}` : '';
    const fields = engine.fields.length > 0
      ? `，字段：${engine.fields.map((field) => `${field.key}${field.required ? '*' : ''}`).join('、')}`
      : '';
    return `- ${engine.name}（engineCode=${engine.code}${engine.category ? `，分类：${engine.category}` : ''}${auth}${fields}）`;
  }).join('\n');
}

function meta(action: string, summary: string, data: unknown): JsonValue {
  return jsonOf({ kind: 'domery-crud', action, ok: true, summary, data });
}

export function dashboardSkillsTools(
  config: DomeryConfig,
  options: SkillsToolOptions = {},
): ToolDefinition[] {
  const locale = (): ToolLocale => options.getLocale?.() ?? 'zh';
  const copy = (zh: string, en: string): string => (locale() === 'en' ? en : zh);
  const apiFor = (token: string, signal?: AbortSignal) => makeDomeryApi({
    apiUrl: config.apiUrl,
    token,
    timeoutMs: config.requestTimeoutMs,
  }, fetch, signal);

  function resultOutput(action: string, summary: string, data: unknown, text: string): ToolValue {
    return { text, payload: meta(action, summary, data) };
  }

  const listRepos = defineTool({
    name: 'semantic_repo_list',
    description: copy(
      '查询Axirow语义库列表（action=semantic_repo_list）。返回 repoId、名称、描述、类型等；用于管理语义库前先查看现有库。可选 repoType=all/user/install（全部 / 我的 / 数据广场），pageNo 从 1 开始，pageSize 默认 100。',
      'List semantic libraries on Axirow (action=semantic_repo_list), including repoId, name, description and type. Optional repoType=all/user/install (all / my libraries / Data Plaza), pageNo starts at 1, pageSize defaults to 100.',
    ),
    parameters: {
      repoType: {
        type: 'string',
        enum: [...REPO_TYPES],
        description: copy('库类型：all 全部、user 我的、install 数据广场', 'Library type filter: all, user (my libraries), install (Data Plaza)'),
      },
      pageNo: { type: 'integer', description: copy('页码，从 1 开始，默认 1', 'Page number starting at 1') },
      pageSize: { type: 'integer', description: copy('每页条数，默认 100', 'Page size, default 100') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).semanticRepoList({
          repoType: cleanRepoType(args.repoType),
          pageNo: positiveInt(args.pageNo, 1, 10000),
          pageSize: positiveInt(args.pageSize, 100, 500),
        });
        const list = normalizeRepoList(result);
        const shown = list.items.slice(0, MAX_LIST_ITEMS);
        const total = list.total ?? list.items.length;
        const head = list.items.length === 0
          ? 'Axirow没有返回语义库。'
          : `共 ${total} 个语义库${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ''}：`;
        const text = list.items.length === 0
          ? head
          : `${head}\n${shown.map(repoLine).join('\n')}`;
        return resultOutput(
          'semantic_repo_list',
          `返回 ${list.items.length} 个语义库`,
          { ...list, items: shown, truncated: list.items.length > shown.length },
          text,
        );
      } catch (error) {
        return errorOutput(error, config, 'semantic_repo_list');
      }
    },
    presentCall: () => ({ card: 'generic', title: copy('查询语义库列表', 'List semantic libraries'), kind: 'fetch' }),
    presentResult: presentResultMeta,
  });

  const repoDetail = defineTool({
    name: 'semantic_repo_detail',
    description: copy(
      '查询单个语义库详情（action=semantic_repo_detail）。需要 repoId；删除、更新前建议先用详情确认目标。',
      'Get one semantic library detail (action=semantic_repo_detail). Requires repoId.',
    ),
    parameters: {
      repoId: { type: 'string', required: true, description: copy('语义库 ID', 'Semantic library repoId') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const repoId = args.repoId.trim();
      if (!repoId) throw new Error('semantic_repo_detail: repoId 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).semanticRepoDetail(repoId);
        const repo = normalizeRepo(result);
        const payload = { ...repo, repoId: repo.repoId || repoId };
        return resultOutput(
          'semantic_repo_detail',
          `语义库详情：${payload.name}`,
          payload,
          `${repoLine(payload)}${payload.owner ? `\n所有者：${payload.owner}` : ''}`
            + `${payload.description ? `\n描述：${payload.description}` : ''}`
            + `${payload.createdAt ? `\n创建时间：${payload.createdAt}` : ''}`
            + `${payload.updatedAt ? `\n更新时间：${payload.updatedAt}` : ''}`,
        );
      } catch (error) {
        return errorOutput(error, config, 'semantic_repo_detail');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('查看语义库详情', 'Semantic library detail'), kind: 'fetch', rawInput: args.repoId }),
    presentResult: presentResultMeta,
  });

  const createRepo = defineTool({
    name: 'semantic_repo_create',
    description: copy(
      '创建语义库（action=semantic_repo_create）。name 必填，desc 可选；同一用户下重名会被Axirow拒绝。',
      'Create a semantic library (action=semantic_repo_create). name is required and desc is optional.',
    ),
    parameters: {
      name: { type: 'string', required: true, description: copy('语义库名称', 'Semantic library name') },
      desc: { type: 'string', description: copy('语义库描述', 'Semantic library description') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const name = args.name.trim();
      if (!name) throw new Error('semantic_repo_create: name 是必填参数');
      const desc = args.desc?.trim() ?? '';
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).semanticRepoCreate({
          name,
          ...(desc ? { desc } : {}),
        });
        const repo = normalizeRepo(result);
        const createdId = repo.repoId || asRawId(result, 'repoId', 'repo_id', 'id');
        return resultOutput(
          'semantic_repo_create',
          `已创建语义库「${name}」`,
          { ...repo, repoId: createdId, name, description: repo.description || desc },
          `已创建语义库「${name}」（repoId=${createdId || '未返回'}）。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'semantic_repo_create');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('创建语义库', 'Create semantic library'), kind: 'edit', rawInput: args.name }),
    presentResult: presentResultMeta,
  });

  const updateRepo = defineTool({
    name: 'semantic_repo_update',
    description: copy(
      '更新语义库（action=semantic_repo_update）。repoId 必填，name 与 desc 至少传一个；不传的字段保持原值。数据广场语义库（market- 开头）不支持编辑。',
      'Update a semantic library (action=semantic_repo_update). repoId is required; provide at least one of name or desc. Data Plaza libraries (market- prefix) cannot be edited.',
    ),
    parameters: {
      repoId: { type: 'string', required: true, description: copy('语义库 ID', 'Semantic library repoId') },
      name: { type: 'string', description: copy('新名称，不传不改', 'New name; omit to keep unchanged') },
      desc: { type: 'string', description: copy('新描述，不传不改', 'New description; omit to keep unchanged') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const repoId = args.repoId.trim();
      if (!repoId) throw new Error('semantic_repo_update: repoId 是必填参数');
      if (isDataPlazaRepoId(repoId)) {
        return errorOutput(new Error('数据广场语义库不支持编辑'), config, 'semantic_repo_update');
      }
      const patch: Record<string, unknown> = { repoId };
      if (args.name !== undefined) {
        const name = args.name.trim();
        if (!name) throw new Error('semantic_repo_update: name 不能为空');
        patch.name = name;
      }
      if (args.desc !== undefined) patch.desc = args.desc.trim();
      if (patch.name === undefined && patch.desc === undefined) {
        throw new Error('semantic_repo_update: name 与 desc 至少传一个');
      }
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).semanticRepoUpdate(patch);
        const repo = normalizeRepo(result);
        const payload = { ...repo, repoId: repo.repoId || repoId };
        return resultOutput(
          'semantic_repo_update',
          `已更新语义库 ${repoId}`,
          payload,
          `已更新语义库（repoId=${repoId}）${args.name !== undefined ? `，新名称：${args.name.trim()}` : ''}${args.desc !== undefined ? `，新描述：${args.desc.trim() || '（空）'}` : ''}。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'semantic_repo_update');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('更新语义库', 'Update semantic library'), kind: 'edit', rawInput: args.repoId }),
    presentResult: presentResultMeta,
  });

  const deleteRepo = defineTool({
    name: 'semantic_repo_delete',
    description: copy(
      '删除语义库（action=semantic_repo_delete，软删，库下知识项一并软删，不可恢复）。repoId 必填；已发布或已分享的库Axirow会拒绝；数据广场语义库（market- 开头）不支持删除。执行前先向用户确认目标库。',
      'Delete a semantic library (action=semantic_repo_delete; soft delete, also soft-deletes its items). Published or shared libraries may be rejected; Data Plaza libraries (market- prefix) cannot be deleted. Confirm with the user first.',
    ),
    parameters: {
      repoId: { type: 'string', required: true, description: copy('要删除的语义库 ID', 'Semantic library repoId to delete') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const repoId = args.repoId.trim();
      if (!repoId) throw new Error('semantic_repo_delete: repoId 是必填参数');
      if (isDataPlazaRepoId(repoId)) {
        return errorOutput(new Error('数据广场语义库不支持删除'), config, 'semantic_repo_delete');
      }
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).semanticRepoDelete(repoId);
        return resultOutput(
          'semantic_repo_delete',
          `已删除语义库 ${repoId}`,
          result.data ?? { repoId },
          `已删除语义库（repoId=${repoId}）。该操作是软删，Axirow接口不提供回收站恢复。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'semantic_repo_delete');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('删除语义库', 'Delete semantic library'), kind: 'execute', rawInput: args.repoId }),
    presentResult: presentResultMeta,
  });

  const listEngines = defineTool({
    name: 'data_connection_engines',
    description: copy(
      '查询Axirow启用的数据连接引擎及其连接参数表单描述（action=data_connection_engines）。创建或更新数据连接前先调用，按返回的 engineCode / authType / 字段准备 params。',
      'List enabled connection engines and their parameter field descriptions (action=data_connection_engines). Call before creating or updating a connection.',
    ),
    parameters: {},
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(_args, exec): Promise<ToolValue> {
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionEngines();
        const engines = normalizeEngines(result);
        return resultOutput(
          'data_connection_engines',
          `返回 ${engines.length} 个引擎`,
          { engines, count: engines.length },
          enginesDigest(engines),
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_engines');
      }
    },
    presentCall: () => ({ card: 'generic', title: copy('查询数据连接引擎', 'List connection engines'), kind: 'fetch' }),
    presentResult: presentResultMeta,
  });

  const listConnections = defineTool({
    name: 'data_connection_list',
    description: copy(
      '查询调用人自己的数据连接列表（action=data_connection_list），支持 keyword 按名称模糊匹配。返回 connectionId、名称、引擎、描述等；不会返回密码。',
      'List the caller\'s data connections (action=data_connection_list), with optional keyword name filter. Secrets are never returned.',
    ),
    parameters: {
      keyword: { type: 'string', description: copy('数据连接名称关键字，模糊匹配', 'Optional connection name keyword') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionList(args.keyword?.trim() ?? '');
        const list = normalizeConnectionList(result);
        const shown = list.items.slice(0, MAX_LIST_ITEMS);
        const total = list.total ?? list.items.length;
        const head = list.items.length === 0
          ? 'Axirow没有返回数据连接。'
          : `共 ${total} 个数据连接${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ''}：`;
        const text = list.items.length === 0 ? head : `${head}\n${shown.map(connectionLine).join('\n')}`;
        return resultOutput(
          'data_connection_list',
          `返回 ${list.items.length} 个数据连接`,
          { ...list, items: shown, truncated: list.items.length > shown.length },
          text,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_list');
      }
    },
    presentCall: () => ({ card: 'generic', title: copy('查询数据连接列表', 'List data connections'), kind: 'fetch' }),
    presentResult: presentResultMeta,
  });

  const connectionDetail = defineTool({
    name: 'data_connection_detail',
    description: copy(
      '查询单个数据连接详情（action=data_connection_detail）。connectionId 必填。详情不会回传密码等密钥字段。',
      'Get one data connection detail (action=data_connection_detail). Secrets are not returned.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('数据连接 ID，可传字符串或数字', 'Data connection connectionId (string or integer)'),
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const connectionId = asString(args.connectionId);
      if (!connectionId) throw new Error('data_connection_detail: connectionId 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionDetail(connectionIdParam(connectionId));
        const connection = normalizeConnection(result);
        const payload = { ...connection, connectionId: connection.connectionId || connectionId };
        return resultOutput(
          'data_connection_detail',
          `数据连接详情：${payload.name}`,
          payload,
          `${connectionLine(payload)}${payload.hasPassword ? '\n已配置密钥（详情不回传密钥值）。' : ''}`
            + `\n非密钥参数：${JSON.stringify(payload.params)}`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_detail');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('查看数据连接详情', 'Data connection detail'), kind: 'fetch', rawInput: args.connectionId }),
    presentResult: presentResultMeta,
  });

  const createConnection = defineTool({
    name: 'data_connection_create',
    description: copy(
      '创建数据连接（action=data_connection_create）。name 与 engineCode 必填；params 的字段结构按 data_connection_engines 返回的引擎描述准备。密码等敏感信息只作为参数提交，不要在回复中复述；requestId 可传幂等键，省略时自动生成。',
      'Create a data connection (action=data_connection_create). name and engineCode are required; prepare params from data_connection_engines. Never echo passwords; requestId is optional and auto-generated.',
    ),
    parameters: {
      name: { type: 'string', required: true, description: copy('数据连接名称', 'Connection name') },
      description: { type: 'string', description: copy('描述', 'Connection description') },
      engineCode: { type: 'string', required: true, description: copy('引擎编码，如 MYSQL / HIVE，取值见 data_connection_engines', 'Engine code, e.g. MYSQL or HIVE') },
      authType: { type: 'string', description: copy('鉴权方式，如 PASSWORD，取值见引擎描述', 'Auth type, e.g. PASSWORD') },
      params: { type: 'object', additionalProperties: true, description: copy('引擎连接参数（host/port/username/password 等），字段按引擎描述', 'Engine connection params such as host/port/username/password') },
      requestId: { type: 'string', description: copy('幂等键，可选；省略时自动生成', 'Optional idempotency key') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const name = args.name.trim();
      const engineCode = args.engineCode.trim();
      if (!name) throw new Error('data_connection_create: name 是必填参数');
      if (!engineCode) throw new Error('data_connection_create: engineCode 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionCreate({
          name,
          ...(args.description?.trim() ? { description: args.description.trim() } : {}),
          engineCode,
          ...(args.authType?.trim() ? { authType: args.authType.trim() } : {}),
          ...(args.params !== undefined ? { params: args.params } : {}),
          requestId: args.requestId?.trim() || randomRequestId(),
        });
        const connection = normalizeConnection(result);
        const createdId = connection.connectionId || asRawId(result, 'connectionId', 'connection_id', 'id');
        const payload = {
          ...connection,
          connectionId: createdId,
          name: connection.name === '未命名数据连接' ? name : connection.name,
          description: connection.description || args.description?.trim() || '',
          engineCode: connection.engineCode || engineCode,
          authType: connection.authType || args.authType?.trim() || '',
        };
        return resultOutput(
          'data_connection_create',
          `已创建数据连接「${name}」`,
          payload,
          `已创建数据连接「${name}」（connectionId=${createdId || '未返回'}，engine=${payload.engineCode}）。凭证已提交给Axirow，不会在回复中显示。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_create');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('创建数据连接', 'Create data connection'), kind: 'edit', rawInput: args.name }),
    presentResult: presentResultMeta,
  });

  const updateConnection = defineTool({
    name: 'data_connection_update',
    description: copy(
      '更新数据连接（action=data_connection_update）。connectionId 必填；name/description/engineCode/authType/params 不传不改；引擎变更等高风险操作可传 confirm=true。params 中的密钥不会在回复中显示。',
      'Update a data connection (action=data_connection_update). connectionId is required; omit fields to keep them unchanged. confirm=true may be required for high-risk changes. Secrets are never echoed.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('数据连接 ID，可传字符串或数字', 'Data connection connectionId (string or integer)'),
      },
      name: { type: 'string', description: copy('新名称，不传不改', 'New name; omit to keep unchanged') },
      description: { type: 'string', description: copy('新描述，不传不改', 'New description; omit to keep unchanged') },
      engineCode: { type: 'string', description: copy('新引擎编码，不传不改', 'New engine code; omit to keep unchanged') },
      authType: { type: 'string', description: copy('新鉴权方式，不传不改', 'New auth type; omit to keep unchanged') },
      params: { type: 'object', additionalProperties: true, description: copy('新连接参数，不传不改；按引擎描述填写', 'New connection params; omit to keep unchanged') },
      confirm: { type: 'boolean', description: copy('引擎变更等高风险操作的确认标记', 'Confirmation flag for high-risk changes such as engine change') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const connectionId = asString(args.connectionId);
      if (!connectionId) throw new Error('data_connection_update: connectionId 是必填参数');
      const patch: Record<string, unknown> = { connectionId: connectionIdParam(connectionId) };
      if (args.name !== undefined) {
        const name = args.name.trim();
        if (!name) throw new Error('data_connection_update: name 不能为空');
        patch.name = name;
      }
      if (args.description !== undefined) patch.description = args.description.trim();
      for (const key of ['engineCode', 'authType'] as const) {
        if (args[key] !== undefined) {
          const value = args[key]?.trim();
          if (!value) throw new Error(`data_connection_update: ${key} 不能为空`);
          patch[key] = value;
        }
      }
      if (args.params !== undefined) patch.params = args.params;
      if (args.confirm !== undefined) patch.confirm = args.confirm;
      if (Object.keys(patch).length === 1) {
        throw new Error('data_connection_update: 至少提供一个要修改的字段');
      }
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionUpdate(patch);
        const connection = normalizeConnection(result);
        const payload = { ...connection, connectionId: connection.connectionId || connectionId };
        const changed = Object.keys(patch).filter((key) => key !== 'connectionId').join('、');
        return resultOutput(
          'data_connection_update',
          `已更新数据连接 ${connectionId}`,
          payload,
          `已更新数据连接（connectionId=${connectionId}），修改字段：${changed}。密钥字段不会在回复中显示。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_update');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('更新数据连接', 'Update data connection'), kind: 'edit', rawInput: args.connectionId }),
    presentResult: presentResultMeta,
  });

  const deleteConnection = defineTool({
    name: 'data_connection_delete',
    description: copy(
      '删除数据连接（action=data_connection_delete）。connectionId 必填。若连接被语义库引用，Axirow会拒绝并返回引用信息；执行前先向用户确认。',
      'Delete a data connection (action=data_connection_delete). Rejected if referenced by semantic libraries. Confirm with the user first.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('要删除的数据连接 ID，可传字符串或数字', 'Data connection connectionId to delete (string or integer)'),
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const connectionId = asString(args.connectionId);
      if (!connectionId) throw new Error('data_connection_delete: connectionId 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionDelete(connectionIdParam(connectionId));
        return resultOutput(
          'data_connection_delete',
          `已删除数据连接 ${connectionId}`,
          result.data ?? { connectionId: connectionIdParam(connectionId) },
          `已删除数据连接（connectionId=${connectionId}）。`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_delete');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('删除数据连接', 'Delete data connection'), kind: 'execute', rawInput: args.connectionId }),
    presentResult: presentResultMeta,
  });

  const verifyConnection = defineTool({
    name: 'data_connection_verify',
    description: copy(
      '测试数据连接连通性（action=data_connection_verify）。已保存连接传 connectionId；测试未保存连接传 name、engineCode，以及可选的 authType / params。敏感参数不要回显。',
      'Test a data connection (action=data_connection_verify). Pass connectionId for a saved connection, or name + engineCode (+ authType/params) for an unsaved one.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        description: copy('已保存连接的 ID；与未保存连接字段二选一', 'Saved connection ID; mutually exclusive with unsaved fields'),
      },
      name: { type: 'string', description: copy('测试未保存连接时的名称', 'Name for an unsaved connection') },
      engineCode: { type: 'string', description: copy('测试未保存连接时的引擎编码', 'Engine code for an unsaved connection') },
      authType: { type: 'string', description: copy('鉴权方式', 'Auth type') },
      params: { type: 'object', additionalProperties: true, description: copy('测试未保存连接时的连接参数', 'Connection params for an unsaved connection') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const payload: Record<string, unknown> = {};
      if (asString(args.connectionId)) {
        payload.connectionId = connectionIdParam(asString(args.connectionId));
      } else {
        if (!args.name?.trim() || !args.engineCode?.trim()) {
          throw new Error('data_connection_verify: 需要 connectionId，或 name + engineCode');
        }
        payload.name = args.name.trim();
        payload.engineCode = args.engineCode.trim();
        if (args.authType?.trim()) payload.authType = args.authType.trim();
        if (args.params !== undefined) payload.params = args.params;
      }
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataConnectionVerify(payload);
        const verify = normalizeVerifyResult(result);
        const latency = verify.latencyMs !== undefined ? `，耗时 ${verify.latencyMs} ms` : '';
        const text = verify.ok
          ? `连接测试成功${latency}${verify.message ? `：${verify.message}` : '。'}`
          : `连接测试失败${latency}${verify.message ? `：${verify.message}` : '。'}`;
        return resultOutput(
          'data_connection_verify',
          verify.ok ? '连接测试成功' : '连接测试失败',
          { result: verify },
          text,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_connection_verify');
      }
    },
    presentCall: () => ({ card: 'generic', title: copy('测试数据连接', 'Verify data connection'), kind: 'execute' }),
    presentResult: presentResultMeta,
  });

  const listDatabases = defineTool({
    name: 'data_database_list',
    description: copy(
      '查询数据连接下的数据库节点列表（action=data_database_list，只读）。connectionId 必填；节点中的 path 可作为 data_table_list 的 parentPath。Axirow不支持建库/删库等 DDL。',
      'List database nodes under a connection (action=data_database_list, read-only). Use node.path as parentPath for data_table_list.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('数据连接 ID，可传字符串或数字', 'Data connection connectionId (string or integer)'),
      },
      keyword: { type: 'string', description: copy('数据库名关键字', 'Database name keyword') },
      pageNo: { type: 'integer', description: copy('页码，默认 1', 'Page number, default 1') },
      pageSize: { type: 'integer', description: copy('每页条数，默认 100', 'Page size, default 100') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const connectionId = asString(args.connectionId);
      if (!connectionId) throw new Error('data_database_list: connectionId 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataDatabaseList({
          connectionId: connectionIdParam(connectionId),
          ...(args.keyword?.trim() ? { keyword: args.keyword.trim() } : {}),
          pageNo: positiveInt(args.pageNo, 1, 10000),
          pageSize: positiveInt(args.pageSize, 100, 500),
        });
        const list = normalizeDatabaseList(result);
        const shown = list.items.slice(0, MAX_LIST_ITEMS);
        const total = list.total ?? list.items.length;
        if (list.items.length === 0) {
          return resultOutput('data_database_list', '没有数据库节点', { ...list, items: [] }, '该连接下没有返回数据库节点。');
        }
        const lines = shown.map((node) => {
          const path = node.path.length > 0 ? ` · path=${JSON.stringify(node.path)}` : '';
          const type = node.type ? ` · ${node.type}` : '';
          const comment = node.comment ? ` — ${short(node.comment, 80)}` : '';
          return `- ${node.name}${type}${path}${comment}`;
        });
        return resultOutput(
          'data_database_list',
          `返回 ${list.items.length} 个数据库节点`,
          { ...list, items: shown, truncated: list.items.length > shown.length },
          `共 ${total} 个数据库节点（只读）${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ''}：\n${lines.join('\n')}`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_database_list');
      }
    },
    presentCall: () => ({ card: 'generic', title: copy('查询数据库列表', 'List databases'), kind: 'fetch' }),
    presentResult: presentResultMeta,
  });

  const listTables = defineTool({
    name: 'data_table_list',
    description: copy(
      '查询数据库下的表列表（action=data_table_list，只读）。connectionId 必填；parentPath 是 data_database_list 返回节点的 path（字符串数组）；keyword 可按表名模糊过滤。',
      'List tables under a database (action=data_table_list, read-only). Requires connectionId; parentPath is a node.path array from data_database_list.',
    ),
    parameters: {
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('数据连接 ID，可传字符串或数字', 'Data connection connectionId (string or integer)'),
      },
      parentPath: { type: 'array', items: { type: 'string' }, description: copy('父节点路径，如 ["sales_db"] 或 ["db","schema"]', 'Parent path, e.g. ["sales_db"] or ["db","schema"]') },
      keyword: { type: 'string', description: copy('表名关键字', 'Table name keyword') },
      pageNo: { type: 'integer', description: copy('页码，默认 1', 'Page number, default 1') },
      pageSize: { type: 'integer', description: copy('每页条数，默认 100', 'Page size, default 100') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const connectionId = asString(args.connectionId);
      if (!connectionId) throw new Error('data_table_list: connectionId 是必填参数');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).dataTableList({
          connectionId: connectionIdParam(connectionId),
          ...(args.parentPath && args.parentPath.length > 0 ? { parentPath: args.parentPath } : {}),
          ...(args.keyword?.trim() ? { keyword: args.keyword.trim() } : {}),
          pageNo: positiveInt(args.pageNo, 1, 10000),
          pageSize: positiveInt(args.pageSize, 100, 500),
        });
        const list = normalizeTableList(result);
        const shown = list.items.slice(0, MAX_LIST_ITEMS);
        const total = list.total ?? list.items.length;
        if (list.items.length === 0) {
          return resultOutput('data_table_list', '没有表', { ...list, items: [] }, '该路径下没有返回表。');
        }
        const lines = shown.map((table) => {
          const path = table.path.length > 0 ? ` · path=${JSON.stringify(table.path)}` : '';
          const type = table.type ? ` · ${table.type}` : '';
          const comment = table.comment ? ` — ${short(table.comment, 80)}` : '';
          return `- ${table.name}${type}${path}${comment}`;
        });
        return resultOutput(
          'data_table_list',
          `返回 ${list.items.length} 张表`,
          { ...list, items: shown, truncated: list.items.length > shown.length },
          `共 ${total} 张表（只读）${list.items.length > shown.length ? `，先展示前 ${shown.length} 张` : ''}：\n${lines.join('\n')}`,
        );
      } catch (error) {
        return errorOutput(error, config, 'data_table_list');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('查询表列表', 'List tables'), kind: 'fetch', rawInput: args.parentPath }),
    presentResult: presentResultMeta,
  });

  const listKnowledgeItems = defineTool({
    name: 'knowledge_item_list',
    description: copy(
      '查询指定语义库下的知识项详情列表（只读；使用Axirow repo_list 并传 need_item_detail=true，返回 items 及其 fields 字段信息）。repoId 必填，可按 keyword 过滤。知识项以语义库为维度管理，不要按数据连接维度管理；开放文档没有提供知识项的创建/更新/删除 action。',
      'List knowledge items with details under a semantic library (read-only; calls repo_list with need_item_detail=true to include item fields). Requires repoId and accepts an optional keyword. Knowledge items belong to semantic libraries, not data connections; no item CRUD actions are documented.',
    ),
    parameters: {
      repoId: { type: 'string', required: true, description: copy('语义库 ID（repoId）', 'Semantic library repoId') },
      keyword: { type: 'string', description: copy('按知识项名称、ID 或描述过滤的关键词', 'Optional keyword to filter item name, ID, or description') },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ToolValue> {
      const repoId = args.repoId.trim();
      if (!repoId) throw new Error('knowledge_item_list: repoId 是必填参数');
      const keyword = args.keyword?.trim().toLowerCase() ?? '';
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).knowledgeRepoList();
        const byRepo = normalizeKnowledgeItemsByRepo(result);
        const all = byRepo[repoId] ?? [];
        const items = keyword
          ? all.filter((item) => `${item.name} ${item.itemId} ${item.description}`.toLowerCase().includes(keyword))
          : all;
        const lines = items.map((item) => {
          const id = item.itemId ? `（itemId=${item.itemId}）` : '';
          const desc = item.description ? ` — ${short(item.description, 120)}` : '';
          const fields = `（字段 ${item.fields.length} 个）`;
          return `- ${item.name}${id}${fields}${desc}`;
        });
        const text = items.length === 0
          ? `语义库（repoId=${repoId}）下没有知识项${keyword ? `匹配「${args.keyword?.trim()}」` : ''}。`
          : `语义库（repoId=${repoId}）共有 ${items.length} 个知识项${keyword ? `（按「${args.keyword?.trim()}」过滤）` : ''}：\n${lines.join('\n')}`;
        return resultOutput(
          'knowledge_item_list',
          `语义库 ${repoId} 返回 ${items.length} 个知识项`,
          { repoId, items, total: items.length, keyword },
          text,
        );
      } catch (error) {
        return errorOutput(error, config, 'knowledge_item_list');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('查看语义库知识项', 'List knowledge items'), kind: 'fetch', rawInput: args.repoId }),
    presentResult: presentResultMeta,
  });

  const createKnowledgeItems = defineTool({
    name: 'knowledge_item_create',
    description: copy(
      '从已有数据连接把表批量导入指定语义库创建知识项（内部 action=datasource_register）。repoId、connectionId、tableIds 必填；tableIds 传不含库名前缀的表名，可先用 data_database_list / data_table_list 查看。数据广场语义库为只读，不能添加知识项。该操作非幂等、可能耗时到分钟级，失败后不要直接原样重试。',
      'Import tables from an existing data connection into a semantic library as knowledge items (action=datasource_register). Requires repoId, connectionId, and tableIds (bare table names). Data Plaza semantic libraries are read-only and cannot have knowledge items added. Non-idempotent and may take minutes; do not blindly retry after failure.',
    ),
    parameters: {
      repoId: { type: 'string', required: true, description: copy('目标语义库 ID', 'Target semantic library repoId') },
      connectionId: {
        oneOf: [{ type: 'string' }, { type: 'integer' }],
        required: true,
        description: copy('已有数据连接 ID', 'Existing data connection connectionId'),
      },
      tableIds: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: copy('要导入的表名列表（不含库名前缀）', 'Table names to import (without database prefix)'),
      },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text' as const, text: value.text }],
      presentationMeta: (_args, value) => value.payload,
    },
    async execute(args, exec): Promise<ToolValue> {
      const repoId = args.repoId.trim();
      if (!repoId) throw new Error('knowledge_item_create: repoId 是必填参数');
      if (isDataPlazaRepoId(repoId)) {
        return errorOutput(new Error('数据广场语义库不支持添加知识项'), config, 'knowledge_item_create');
      }
      const connectionId = asString(args.connectionId).trim();
      if (!connectionId) throw new Error('knowledge_item_create: connectionId 是必填参数');
      const tableIds = (args.tableIds ?? []).map((entry) => String(entry).trim()).filter(Boolean);
      if (tableIds.length === 0) throw new Error('knowledge_item_create: tableIds 至少包含一个表名');
      const token = await readToken(config);
      if (!token) return noToken(config);
      try {
        const result = await apiFor(token, exec.signal).datasourceRegister({
          repoId,
          datasourceConnectionId: connectionIdParam(connectionId),
          tables: tableIds.map((tableId) => ({ tableId })),
        });
        const summary = normalizeDatasourceRegisterResult(result);
        const lines = [`知识项导入完成（repoId=${repoId}）：成功 ${summary.successCount} 张表，失败 ${summary.failCount} 张表。`];
        if (summary.successList.length > 0) {
          lines.push('成功：');
          for (const item of summary.successList) {
            lines.push(`- ${item.tableId || '未知表'} → itemId=${item.itemId || '未知'}`);
          }
        }
        if (summary.failList.length > 0) {
          lines.push('失败：');
          for (const item of summary.failList) {
            lines.push(`- ${item.tableId || '未知表'}：${item.errorMsg || '未知错误'}`);
          }
        }
        return resultOutput(
          'knowledge_item_create',
          `导入知识项：成功 ${summary.successCount}，失败 ${summary.failCount}`,
          { repoId, ...summary },
          lines.join('\n'),
        );
      } catch (error) {
        return errorOutput(error, config, 'knowledge_item_create');
      }
    },
    presentCall: (args) => ({ card: 'generic', title: copy('从数据连接创建知识项', 'Create knowledge items from a connection'), kind: 'edit', rawInput: args.repoId }),
    presentResult: presentResultMeta,
  });

  return [
    listRepos,
    repoDetail,
    createRepo,
    updateRepo,
    deleteRepo,
    listEngines,
    listConnections,
    connectionDetail,
    createConnection,
    updateConnection,
    deleteConnection,
    verifyConnection,
    listDatabases,
    listTables,
    listKnowledgeItems,
    createKnowledgeItems,
  ];
}

function asRawId(result: DomeryResult, ...keys: string[]): string {
  const data = result.data !== null && typeof result.data === 'object' && !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : {};
  const nested = data.data !== null && typeof data.data === 'object' && !Array.isArray(data.data)
    ? data.data as Record<string, unknown>
    : {};
  for (const source of [data, nested, result as unknown as Record<string, unknown>]) {
    for (const key of keys) {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
  }
  return '';
}

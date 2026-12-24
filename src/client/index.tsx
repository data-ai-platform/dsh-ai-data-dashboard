import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client';
import type {} from '@deepseek-ai/dsh-client-ui-tool/client';
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client';
import {
  domeryMetaFrom,
  PLATFORM_URL_PREFIX,
  TOKEN_PAGE_URL,
  type DomeryArtifactType,
  type DomeryMeta,
  type DomeryOAuthStatus,
} from '../fragment.ts';
import { normalizeReportStyle, REPORT_STYLES } from '../styles.ts';
import { normalizeRepoList, type SemanticRepo } from '../skills.ts';
import { PlatformAccountBar, SkillsPanel } from './skills-panel.tsx';
import zhLocale from '../../locale/zh.json';
import enLocale from '../../locale/en.json';

export const name = 'ai-dashboard';
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'locale'];

const LOCALE_NAMESPACE = 'ai-dashboard';

type Translate = (key: string, params?: Record<string, unknown>) => string;

type ArtifactPreviewTarget = {
  conversationId: string;
  artifactType: DomeryArtifactType;
  fileName: string;
};

type LocaleService = {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void;
  register(ns: string, locale: string, dict: Record<string, string>): () => void;
  bind(ns: string): Translate;
  getLocale(): { active: string };
  getSnapshot?(): { active: string };
  subscribe?(listener: () => void): () => void;
};

const ZH_MESSAGES = zhLocale.messages as Record<string, string>;
const EN_MESSAGES = enLocale.messages as Record<string, string>;

const card: CSSProperties = {
  border: '1px solid var(--dsw-alias-border-l2)',
  borderRadius: 12,
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary, #1f2329)',
  padding: '12px 14px',
  fontSize: 13,
  lineHeight: 1.6,
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
  overflow: 'hidden',
};
const header: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 };
const badge: CSSProperties = {
  background: 'var(--dsw-alias-bg-layer-2)',
  borderRadius: 6,
  padding: '1px 7px',
  fontSize: 11,
  color: 'var(--dsw-alias-label-secondary, #5c6572)',
};
const muted: CSSProperties = { color: 'var(--dsw-alias-label-secondary, #8a929e)', fontSize: 12 };
const link: CSSProperties = { color: 'var(--dsw-alias-brand-primary)', textDecoration: 'none' };
const mono: CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 12,
  wordBreak: 'break-all',
};
const row: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 10,
  padding: '6px 0',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
};
const table: CSSProperties = { borderCollapse: 'collapse', width: '100%', fontSize: 12, margin: '8px 0' };
const cell: CSSProperties = {
  border: '1px solid var(--dsw-alias-border-l1)',
  padding: '4px 8px',
  textAlign: 'left',
};
const button: CSSProperties = {
  border: '0.5px solid var(--dsw-alias-border-l2)',
  borderRadius: 999,
  background: 'var(--dsw-alias-bg-layer-2)',
  color: 'var(--dsw-alias-label-primary, #1f2329)',
  cursor: 'pointer',
  fontFamily: 'inherit',
  fontSize: 11,
  lineHeight: '18px',
  padding: '2px 9px',
  whiteSpace: 'nowrap',
};
const outlineButton: CSSProperties = {
  border: '0.5px solid var(--dsw-alias-border-l2)',
  background: 'transparent',
  color: 'inherit',
  borderRadius: 6,
  padding: '3px 8px',
  fontSize: 12,
  lineHeight: '18px',
  cursor: 'pointer',
  textDecoration: 'none',
  flex: 'none',
  whiteSpace: 'nowrap',
};

function oauthTitle(status: DomeryOAuthStatus, t: Translate): string {
  switch (status) {
    case 'pending': return t('titleOAuthPending');
    case 'authorized': return t('titleOAuthAuthorized');
    case 'failed': return t('titleOAuthFailed');
    case 'expired': return t('titleOAuthExpired');
    default: return t('titleOAuth');
  }
}

function oauthMessage(status: DomeryOAuthStatus, t: Translate): string {
  switch (status) {
    case 'pending': return t('oauthPending');
    case 'authorized': return t('oauthAuthorized');
    case 'failed': return t('oauthFailed');
    case 'expired': return t('oauthExpired');
    default: return t('oauthNone');
  }
}

function pollStatusText(status: string, t: Translate): string {
  switch (status) {
    case 'complete': return t('pollComplete');
    case 'pending': return t('pollPending');
    case 'timeout': return t('pollTimeout');
    default: return t('pollFailed');
  }
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={card}>
      <div style={header}>
        <span style={{ fontWeight: 600 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}

function PlatformLink({ url, t }: { url: string; t: Translate }) {
  if (!url) return null;
  return <a style={link} href={url} target="_blank" rel="noreferrer">{t('viewOnPlatform')}</a>;
}

function PlatformButton({ url, label }: { url: string; label: string }) {
  if (!url) return null;
  return <a style={outlineButton} href={url} target="_blank" rel="noreferrer">{label}</a>;
}

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const token = match[0];
    if (token.startsWith('**')) parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) parts.push(<code key={key++} style={mono}>{token.slice(1, -1)}</code>);
    else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = linkMatch?.[2] ?? '';
      parts.push(href.startsWith('http')
        ? <a key={key++} style={link} href={href} target="_blank" rel="noreferrer">{linkMatch?.[1]}</a>
        : <span key={key++}>{linkMatch?.[1] ?? token}</span>);
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/** 轻量 Markdown 渲染：标题、列表、表格、代码块、段落，无第三方依赖。 */
function Markdown({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  const lines = text.split('\n');
  let key = 0;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      nodes.push(<pre key={key++} style={{ ...mono, overflowX: 'auto', background: 'var(--dsw-alias-bg-layer-2)', padding: 10, borderRadius: 8 }}>
        <code>{code.join('\n')}</code>
      </pre>);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const style = { margin: '10px 0 4px', fontSize: level <= 2 ? 16 : level <= 4 ? 14 : 13 };
      nodes.push(<div key={key++} style={{ ...style, fontWeight: 600 }}>{inline(heading[2])}</div>);
      index += 1;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && (/^\s*[-*]\s+/.test(lines[index]) || /^\s*\d+\.\s+/.test(lines[index]))) {
        items.push(lines[index].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
        index += 1;
      }
      nodes.push(<ul key={key++} style={{ margin: '4px 0', paddingLeft: 20 }}>
        {items.map((item, i) => <li key={i}>{inline(item)}</li>)}
      </ul>);
      continue;
    }
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(lines[index].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
        index += 1;
      }
      const body = rows.filter((r) => !r.every((c) => /^[-: ]+$/.test(c)));
      const [head, ...tail] = body;
      nodes.push(<table key={key++} style={table}>
        {head && <thead><tr>{head.map((c, i) => <th key={i} style={cell}>{inline(c)}</th>)}</tr></thead>}
        <tbody>{tail.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={cell}>{inline(c)}</td>)}</tr>)}</tbody>
      </table>);
      continue;
    }
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    nodes.push(<p key={key++} style={{ margin: '4px 0' }}>{inline(line)}</p>);
    index += 1;
  }
  return <div>{nodes}</div>;
}

function MetaBody({
  meta,
  t,
  onPreview,
}: {
  meta: DomeryMeta;
  t: Translate;
  onPreview?: (target: ArtifactPreviewTarget) => void;
}) {
  switch (meta.kind) {
    case 'domery-token':
      return <div>
        <div style={muted}>{meta.hasToken ? t('tokenReady') : t('tokenMissing')}</div>
        <div style={mono}>{meta.tokenFile}</div>
        {!meta.hasToken && <div style={{ marginTop: 6 }}>
          <a style={link} href={TOKEN_PAGE_URL} target="_blank" rel="noreferrer">{t('openTokenPage')}</a>
        </div>}
      </div>;

    case 'domery-oauth':
      return <div>
        <div style={muted}>{oauthMessage(meta.status, t)}</div>
        {meta.detail && <div style={{ ...muted, marginTop: 4, wordBreak: 'break-word' }}>
          {meta.detail}
        </div>}
        {meta.status === 'pending' && meta.authorizeUrl && <div style={{ marginTop: 8 }}>
          <a style={outlineButton} href={meta.authorizeUrl} target="_blank" rel="noreferrer">{t('openAuthorizePage')}</a>
        </div>}
      </div>;

    case 'domery-artifact-request':
      return <div>
        <div style={muted}>{t('artifactRequestMessage')}</div>
        <div style={{ marginTop: 8 }}><PlatformLink url={meta.platformUrl} t={t} /></div>
      </div>;

    case 'domery-artifact':
      return <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={badge}>{t('artifactTypeHtml')}</span>
          <span style={{ fontWeight: 600 }}>{meta.fileName || meta.sourcePath}</span>
        </div>
        {meta.sourcePath && meta.sourcePath !== meta.fileName && <>
          <div style={{ ...muted, marginTop: 4 }}>{t('artifactSourcePath')}</div>
          <div style={mono}>{meta.sourcePath}</div>
        </>}
        {meta.message && <div style={{ ...muted, marginTop: 4, wordBreak: 'break-word' }}>
          {meta.message}
        </div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {onPreview && meta.fileName && <button type="button" style={button} onClick={() => onPreview({
            conversationId: meta.conversationId,
            artifactType: 'html',
            fileName: meta.fileName,
          })}>{t('artifactPreview')}</button>}
          {meta.platformUrl && <PlatformButton url={meta.platformUrl} label={t('artifactOpenInPlatform')} />}
        </div>
        <div style={{ ...muted, marginTop: 6 }}>{t('artifactNoDownloadHint')}</div>
      </div>;

    case 'domery-poll':
      return <div>
        <div style={row}>
          <span style={badge}>{pollStatusText(meta.status, t)}</span>
          <span style={muted}>
            {t('pollProgress', { attempts: meta.attempts, seconds: Math.round(meta.waitedMs / 1000) })}
          </span>
        </div>
        {meta.content
          ? <Markdown text={meta.content} />
          : <div style={muted}>{meta.message || t('pollNoResult')}</div>}
        <div style={{ marginTop: 8 }}><PlatformLink url={meta.platformUrl} t={t} /></div>
      </div>;

    case 'domery-error':
      return <div>
        <div style={muted}>{meta.tool}</div>
        <div>{meta.message}</div>
        {meta.errorKind === 'auth' && <div style={{ marginTop: 8 }}>
          <a style={link} href={meta.tokenPageUrl} target="_blank" rel="noreferrer">{t('retryToken')}</a>
        </div>}
      </div>;
  }
}

function titleFor(meta: DomeryMeta, t: Translate): string {
  switch (meta.kind) {
    case 'domery-token': return t('titleToken');
    case 'domery-oauth': return oauthTitle(meta.status, t);
    case 'domery-artifact-request': return t('titleArtifactRequest');
    case 'domery-artifact':
      return t('titleArtifact', {
        type: t('artifactTypeHtml'),
        name: meta.fileName || meta.sourcePath,
      });
    case 'domery-poll': return t('titlePoll', { status: pollStatusText(meta.status, t) });
    case 'domery-error': return t('titleError');
  }
}

function fallbackText(block: ToolCallViewProps['block']): string {
  if (!('content' in block)) return '';
  const first = block.content[0] as { text?: string } | undefined;
  return first?.text ?? '';
}

type LocalizedToolCallViewProps = ToolCallViewProps & { t: Translate };

type ToolViewSlots = {
  inject(name: string, callback: () => Iterable<() => void>): () => void;
  register(
    options: { name: string; key: string; locale: string; priority?: number },
    component: (props: LocalizedToolCallViewProps) => ReactNode,
  ): () => void;
};

function makeView(
  titleKey: string,
  openPreview: (target: ArtifactPreviewTarget) => void,
) {
  return function DomeryToolView({ block, t }: LocalizedToolCallViewProps) {
    if (!('kind' in block)) {
      return <Shell title={t(titleKey)}>
        <div style={muted}>{t('connecting')}</div>
        <div style={{ marginTop: 6, height: 4, borderRadius: 4, background: 'linear-gradient(90deg, transparent, var(--dsw-alias-brand-primary), transparent)' }} />
      </Shell>;
    }
    const meta = domeryMetaFrom(block.meta);
    if (!meta) {
      return <Shell title={t(titleKey)}>
        <div style={muted}>
          {block.isError ? t('failed') : fallbackText(block) || t('resultReturned')}
        </div>
      </Shell>;
    }
    return <Shell title={titleFor(meta, t)}>
      <MetaBody
        meta={meta}
        t={t}
        onPreview={openPreview}
      />
    </Shell>;
  };
}

const VIEWS: { key: string; titleKey: string }[] = [
  { key: 'html_dashboard_set_token', titleKey: 'toolSetToken' },
  { key: 'html_dashboard_oauth_login', titleKey: 'toolOAuthLogin' },
  { key: 'html_dashboard_oauth_login_wait', titleKey: 'toolOAuthWait' },
  { key: 'html_dashboard_generate', titleKey: 'toolMakeHtml' },
  { key: 'html_dashboard_poll', titleKey: 'toolPoll' },
  { key: 'html_dashboard_fetch_artifact', titleKey: 'toolFetchArtifact' },
];

type ChatSnapshotLike = {
  locations: { getTurn(turn: number): readonly string[] };
  nodes: { get(key: string): {
    kind?: string;
    data?: { root?: { kind?: string; name?: string; meta?: unknown } };
  } | undefined };
};

type TurnTailProps = {
  turn: { turn: number };
  useChat: <T>(selector: (snapshot: ChatSnapshotLike) => T) => T;
  t: Translate;
};

type TurnTailSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; id: string; locale: string },
    component: (props: TurnTailProps) => ReactNode,
  ): () => void;
};

type SidebarRightService = {
  openResource(address: string, options?: { kind?: string; params?: unknown }): void;
};

type SidebarRightTabsService = {
  register(definition: {
    id: string;
    kind: string;
    patterns?: readonly string[];
    keepMounted?: boolean;
    title: (address: string) => string;
  }): () => void;
};

type SidebarTabInfo = {
  tab: {
    navigation: { address: string; params?: unknown };
    actions?: { close(): void };
  };
};

type SidebarTabProps = {
  useTabInfo: () => SidebarTabInfo;
  t: Translate;
};

type SidebarSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; key: string; locale: string },
    component: (props: SidebarTabProps) => ReactNode,
  ): () => void;
};

type PluginConfigSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; key: string; locale: string },
    component: (props: { t: Translate }) => ReactNode,
  ): () => void;
};

type PluginActivationSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; key: string; locale: string },
    component: (props: {
      t: Translate;
      packageName: string;
      onDismiss: () => void;
      onOpenDetails: () => void;
    }) => ReactNode,
  ): () => void;
};

/** 从本轮 Chat 节点里找到最后一次 OAuth 结果 meta。 */
function latestMeta(
  snapshot: ChatSnapshotLike,
  turnNumber: number,
  kind: 'domery-oauth',
): unknown {
  const keys = snapshot.locations.getTurn(turnNumber);
  for (let index = keys.length - 1; index >= 0; index -= 1) {
    const node = snapshot.nodes.get(keys[index] as string);
    if (node?.kind !== 'tool-call') continue;
    const root = node.data?.root;
    if (!root || root.kind === undefined) continue;
    const raw = root.meta;
    if (raw !== null && typeof raw === 'object' && (raw as { kind?: unknown }).kind === kind) {
      return raw;
    }
  }
  return undefined;
}

/** 收集本轮所有指定类型的数据平台结果 meta（按出现顺序，已按文件名去重）。 */
function allMetasOfKind(
  snapshot: ChatSnapshotLike,
  turnNumber: number,
  kind: DomeryMeta['kind'],
  toolNames?: readonly string[],
): unknown[] {
  const keys = snapshot.locations.getTurn(turnNumber);
  const found: unknown[] = [];
  for (const key of keys) {
    const node = snapshot.nodes.get(key as string);
    if (node?.kind !== 'tool-call') continue;
    const root = node.data?.root;
    const raw = root?.meta;
    if (toolNames && !(root?.name && toolNames.includes(root.name))) continue;
    if (raw !== null && typeof raw === 'object' && (raw as { kind?: unknown }).kind === kind) {
      found.push(raw);
    }
  }
  return found;
}

/** 回答结束后补充 OAuth 卡片，不受工作步骤折叠影响。 */
function AuthTurnTail({ turn, useChat, t }: TurnTailProps) {
  const oauthRaw = useChat((snapshot) => latestMeta(snapshot, turn.turn, 'domery-oauth'));
  const oauth = domeryMetaFrom(oauthRaw);
  if (oauth?.kind !== 'domery-oauth' || oauth.source !== 'ai-dashboard') return null;
  return <Shell title={titleFor(oauth, t)}>
    <MetaBody meta={oauth} t={t} />
  </Shell>;
}

type ArtifactMeta = Extract<DomeryMeta, { kind: 'domery-artifact' }>;

type ArtifactsTailProps = TurnTailProps & {
  openPreview: (target: ArtifactPreviewTarget) => void;
};

function artifactsOfTurn(
  snapshot: ChatSnapshotLike,
  turnNumber: number,
): ArtifactMeta[] {
  const raws = allMetasOfKind(snapshot, turnNumber, 'domery-artifact', ['html_dashboard_fetch_artifact']);
  const seen = new Set<string>();
  const items: ArtifactMeta[] = [];
  for (const raw of raws) {
    const meta = domeryMetaFrom(raw);
    if (meta?.kind !== 'domery-artifact') continue;
    // 只展示本插件自己产出的产物卡片（按工具名 + source 判定）；旧插件产出的不在这里重复渲染。
    if (meta.source && meta.source !== 'ai-dashboard') continue;
    const key = `${meta.conversationId}:${meta.fileName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(meta);
  }
  return items;
}

/** 回答结束后汇总本轮生成的产物：预览 + 去数据平台，不受工作步骤折叠影响。 */
function ArtifactsTurnTail({ turn, useChat, openPreview, t }: ArtifactsTailProps) {
  const items = useChat((snapshot) => artifactsOfTurn(snapshot, turn.turn));
  if (items.length === 0) return null;
  return <Shell title={t('titleArtifacts', { total: items.length })}>
    {items.map((meta) => <div key={`${meta.conversationId}:${meta.fileName}`} style={row}>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={badge}>{t('artifactTypeHtml')}</span>
          <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{meta.fileName || meta.sourcePath}</span>
        </div>
        {meta.sourcePath && meta.sourcePath !== meta.fileName &&
          <div style={{ ...muted, wordBreak: 'break-all' }}>{meta.sourcePath}</div>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <button type="button" style={button} onClick={() => openPreview({
          conversationId: meta.conversationId,
          artifactType: 'html',
          fileName: meta.fileName,
        })}>{t('artifactPreview')}</button>
        {meta.platformUrl &&
          <a style={link} href={meta.platformUrl} target="_blank" rel="noreferrer">{t('artifactOpenInPlatform')}</a>}
      </div>
    </div>)}
  </Shell>;
}

const ARTIFACT_TAB_ID = 'ai-dashboard/artifact-preview';
const ARTIFACT_TAB_KIND = 'ai-dashboard-artifact-preview';
const ARTIFACT_RESOURCE_PREFIX = 'dsh-resource://ai-dashboard-artifact/';

function artifactTargetFromTab(info: SidebarTabInfo): ArtifactPreviewTarget | undefined {
  const params = info.tab.navigation.params as Partial<ArtifactPreviewTarget> | undefined;
  if (!params) return undefined;
  const { conversationId, fileName, artifactType } = params;
  if (typeof conversationId !== 'string' || !conversationId) return undefined;
  if (typeof fileName !== 'string' || !fileName) return undefined;
  if (artifactType !== 'html') return undefined;
  return { conversationId, artifactType: 'html', fileName };
}

type ArtifactSqlMessage = {
  source?: unknown;
  type?: unknown;
  id?: unknown;
  body?: unknown;
};

/**
 * 预览 HTML 运行在 opaque-origin sandbox iframe 中，不能直接带 DSH 登录态访问同源 API。
 * 注入的桥会把 execute_dashboard_sql 请求 postMessage 到这里，由宿主页面同源转发，
 * 再把 JSON 响应回传给 iframe。
 */
function ArtifactPreviewFrame({
  src,
  title,
  style,
}: {
  src: string;
  title: string;
  style: CSSProperties;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    async function handleMessage(event: MessageEvent) {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data as ArtifactSqlMessage | null;
      if (!data
        || data.source !== 'ai-dashboard-preview'
        || data.type !== 'execute-dashboard-sql'
        || typeof data.id !== 'string'
        || !data.id
        || typeof data.body !== 'string') return;

      let status = 502;
      let body = '';
      try {
        const response = await fetch('/api/ai-dashboard/dashboard-sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: data.body,
          credentials: 'same-origin',
        });
        status = response.status;
        body = await response.text();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        body = JSON.stringify({
          code: 502,
          message,
          data: { success: false, errorMsg: message },
        });
      }
      frame.contentWindow?.postMessage({
        source: 'ai-dashboard-host',
        type: 'execute-dashboard-sql:result',
        id: data.id,
        status,
        body,
      }, '*');
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  return <iframe
    ref={frameRef}
    title={title}
    src={src}
    sandbox="allow-scripts allow-popups allow-forms"
    referrerPolicy="no-referrer"
    style={style}
  />;
}

function ArtifactTabBody({ useTabInfo, t }: SidebarTabProps) {
  const target = artifactTargetFromTab(useTabInfo());

  if (!target) {
    return <div style={{ boxSizing: 'border-box', height: '100%', padding: 16, ...muted }}>
      {t('previewReopen')}
    </div>;
  }

  const platformUrl = `${PLATFORM_URL_PREFIX}${encodeURIComponent(target.conversationId)}`;
  const htmlSrc = `/api/ai-dashboard/artifact/html?conversationId=${encodeURIComponent(target.conversationId)}`
    + `&fileName=${encodeURIComponent(target.fileName)}`;

  return <div style={{ boxSizing: 'border-box', height: '100%', display: 'flex', flexDirection: 'column' }}>
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      padding: '10px 14px',
      borderBottom: '1px solid var(--dsw-alias-border-l1)',
    }}>
      <span style={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {target.fileName}
      </span>
      <a style={outlineButton} href={platformUrl} target="_blank" rel="noreferrer">{t('artifactOpenInPlatform')}</a>
    </div>
    <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
      <ArtifactPreviewFrame
        key={`${target.conversationId}:${target.fileName}`}
        title={target.fileName}
        src={htmlSrc}
        style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#fff' }}
      />
    </div>
  </div>;
}

function ArtifactTabTitle({ useTabInfo, t }: SidebarTabProps) {
  const target = artifactTargetFromTab(useTabInfo());
  return <span title={target?.fileName}>{target?.fileName || t('artifactPreview')}</span>;
}

type DomeryLoginStatus = 'signed_in' | 'signed_out' | 'pending' | 'failed' | 'expired';

type DomeryLoginState = {
  signedIn: boolean;
  status: DomeryLoginStatus;
  authorizeUrl?: string;
  detail?: string;
};

type DomeryLoginPayload = {
  signedIn?: unknown;
  status?: unknown;
  authorizeUrl?: unknown;
  message?: unknown;
  detail?: unknown;
  error?: unknown;
};

class DomeryLoginApiError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'DomeryLoginApiError';
    this.code = code;
  }
}

async function domeryLoginApi(
  action: 'start' | 'check',
  signal?: AbortSignal,
  locale?: string,
): Promise<DomeryLoginState> {
  const response = await fetch('/api/ai-dashboard/oauth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(locale ? { action, locale } : { action }),
    signal,
  });
  const payload = await response.json().catch(() => null) as DomeryLoginPayload | null;
  if (!response.ok) {
    throw new DomeryLoginApiError(
      typeof payload?.error === 'string' ? payload.error : `http_${response.status}`,
    );
  }
  const status = payload?.status;
  return {
    signedIn: payload?.signedIn === true,
    status: status === 'signed_in'
      || status === 'signed_out'
      || status === 'pending'
      || status === 'failed'
      || status === 'expired'
      ? status
      : 'signed_out',
    authorizeUrl: typeof payload?.authorizeUrl === 'string' ? payload.authorizeUrl : undefined,
    detail: typeof payload?.detail === 'string' ? payload.detail : undefined,
  };
}

function loginApiErrorCodeText(code: string, t: Translate): string {
  switch (code) {
    case 'invalid_request': return t('loginApiInvalidRequest');
    case 'invalid_action': return t('loginApiInvalidAction');
    case 'start_failed': return t('loginApiFailed');
    default:
      return code.startsWith('http_')
        ? t('loginApiHttpError', { status: code.slice(5) })
        : t('loginApiFailed');
  }
}

type LoginErrorState =
  | { kind: 'api'; code: string }
  | { kind: 'message'; message: string }
  | { kind: 'key'; key: string };

function loginFailureState(reason: unknown, fallbackKey: string): LoginErrorState {
  if (reason instanceof DomeryLoginApiError) return { kind: 'api', code: reason.code };
  if (reason instanceof Error && reason.message) return { kind: 'message', message: reason.message };
  return { kind: 'key', key: fallbackKey };
}

function loginErrorText(error: LoginErrorState | undefined, t: Translate): string | undefined {
  if (!error) return undefined;
  if (error.kind === 'api') return loginApiErrorCodeText(error.code, t);
  if (error.kind === 'message') return error.message;
  return t(error.key);
}

function loginStatusText(state: DomeryLoginState | undefined, t: Translate): string {
  if (!state) return t('loginCheckingStatus');
  if (state.status === 'pending') {
    return state.signedIn ? t('loginReauthorizing') : t('loginWaiting');
  }
  if (state.status === 'signed_in' || state.signedIn) return t('loginSignedIn');
  if (state.status === 'failed') return t('loginFailed');
  if (state.status === 'expired') return t('loginExpired');
  return t('loginSignedOut');
}

function loginStatusColor(state: DomeryLoginState | undefined): string {
  if (!state) return 'var(--dsw-alias-state-idle-primary, #9ca3af)';
  if (state.status === 'failed' || state.status === 'expired') {
    return 'var(--dsw-alias-state-error-primary, #dc2626)';
  }
  if (state.signedIn) return 'var(--dsw-alias-state-success-primary, #16a34a)';
  return 'var(--dsw-alias-state-idle-primary, #9ca3af)';
}

const DOMERY_ACCOUNT_STYLES = `
.domery-account-primary{display:inline-flex;align-items:center;justify-content:center;flex:none;margin-inline-start:auto;height:28px;padding:0 12px;border:none;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font-family:inherit;font-size:12px;line-height:18px;font-weight:500;text-decoration:none;cursor:pointer}
.domery-account-primary:disabled{opacity:.6;cursor:default}
.domery-account-primary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@media(hover:hover){.domery-account-primary:hover:not(:disabled){opacity:.9}}
`;

/** 插件首页上的数据平台账号状态与登录按钮。 */
function DomeryAccountSettings({
  t,
  getLocaleId,
  onState,
}: {
  t: Translate;
  getLocaleId: () => string | undefined;
  onState?: (state: DomeryLoginState) => void;
}) {
  const [state, setState] = useState<DomeryLoginState>();
  const [error, setError] = useState<LoginErrorState>();
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (state) onState?.(state);
  }, [state, onState]);

  useEffect(() => {
    const controller = new AbortController();
    void domeryLoginApi('check', controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setState(result);
        setError(undefined);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setState({ signedIn: false, status: 'signed_out' });
        setError(loginFailureState(reason, 'loginStatusReadError'));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (state?.status !== 'pending') return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void domeryLoginApi('check', controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setState(result);
          setError(undefined);
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return;
          setError(loginFailureState(reason, 'loginStatusReadError'));
        });
    }, 2000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [state?.status]);

  // token 可能在别处被删除或替换；窗口回到前台时重新查一次，避免面板一直显示旧状态。
  useEffect(() => {
    const controller = new AbortController();
    const recheck = () => {
      if (controller.signal.aborted) return;
      void domeryLoginApi('check', controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setState(result);
          setError(undefined);
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return;
          setError(loginFailureState(reason, 'loginStatusReadError'));
        });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      controller.abort();
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  async function startLogin() {
    const desktop = 'dshDesktop' in window;
    const tab = desktop ? null : window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setStarting(true);
    setError(undefined);
    try {
      const result = await domeryLoginApi('start', undefined, getLocaleId());
      setState(result);
      if (!result.authorizeUrl) {
        tab?.close();
        setError({ kind: 'key', key: 'loginNoAuthorizeUrl' });
        return;
      }
      if (desktop) {
        window.open(result.authorizeUrl, '_blank', 'noopener,noreferrer');
      } else if (tab && !tab.closed) {
        tab.location.replace(result.authorizeUrl);
      } else {
        window.open(result.authorizeUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (reason) {
      tab?.close();
      setError(loginFailureState(reason, 'loginStartError'));
    } finally {
      setStarting(false);
    }
  }

  const statusText = loginStatusText(state, t);
  const statusColor = loginStatusColor(state);
  const pendingWithUrl = state?.status === 'pending' && !!state.authorizeUrl;
  const statusErrorKey = state?.status === 'failed'
    ? 'loginFailedHint'
    : state?.status === 'expired'
      ? 'loginExpiredHint'
      : undefined;
  const errorText = loginErrorText(error, t) ?? (statusErrorKey ? t(statusErrorKey) : undefined);
  const detailText = state && (state.status === 'failed' || state.status === 'expired')
    ? state.detail
    : undefined;

  return <>
    <style>{DOMERY_ACCOUNT_STYLES}</style>
    <section aria-label={t('accountLabel')} style={{ display: 'grid', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, flexWrap: 'wrap' }}>
        <div
          role="status"
          aria-live="polite"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: '1 1 auto',
            minWidth: 0,
            fontSize: 13,
            lineHeight: '20px',
            color: 'var(--dsw-alias-label-primary, inherit)',
          }}
        >
          <span style={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', background: statusColor }} />
          <span>{statusText}</span>
        </div>
        {pendingWithUrl ? (
          <a
            className="domery-account-primary"
            href={state?.authorizeUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('loginOpenAuthorize')}
          </a>
        ) : (
          <button
            type="button"
            className="domery-account-primary"
            disabled={starting || !state}
            onClick={() => void startLogin()}
          >
            {!state
              ? t('loginChecking')
              : starting
                ? t('loginStarting')
                : state.signedIn
                  ? t('loginReauthorize')
                  : t('loginSignIn')}
          </button>
        )}
      </div>
      {errorText && (
        <div
          role="alert"
          style={{
            fontSize: 13,
            lineHeight: '20px',
            color: 'var(--dsw-alias-state-error-primary, #dc2626)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {errorText}
        </div>
      )}
      {detailText && (
        <div style={{ ...muted, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {detailText}
        </div>
      )}
    </section>
  </>;
}

/**
 * 启用插件后的登录引导：复用账号面板的状态与登录按钮，
 * 已登录时自动收起，未登录时把“登录”摆在用户面前。
 */
function DomeryLoginPrompt({
  t,
  getLocaleId,
  onDismiss,
  packageName,
}: {
  t: Translate;
  getLocaleId: () => string | undefined;
  onDismiss: () => void;
  packageName: string;
}) {
  const [state, setState] = useState<DomeryLoginState>();

  // 自己先查一次状态：卡片要先拿到结果才能决定显不显示，
  // 不能只等面板回报（面板没挂载前不会回报）。
  useEffect(() => {
    const controller = new AbortController();
    void domeryLoginApi('check', controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setState(result);
      })
      .catch(() => {
        // 读不到状态时按未登录处理，至少给用户一个登录入口。
        if (!controller.signal.aborted) setState({ signedIn: false, status: 'signed_out' });
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!state?.signedIn) return;
    const timer = window.setTimeout(onDismiss, 1000);
    return () => window.clearTimeout(timer);
  }, [state?.signedIn, onDismiss]);

  // 检查中不占位；已登录直接收起，避免刚启用就打扰。
  if (!state || state.signedIn) return null;

  return (
    <section
      aria-label={t('loginPromptTitle')}
      style={{
        display: 'grid',
        gap: 10,
        minWidth: 0,
        padding: '12px 14px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-md, 10px)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary, inherit)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <strong style={{ fontSize: 13, lineHeight: '20px' }}>{t('loginPromptTitle')}</strong>
        <span style={{ ...muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {packageName}
        </span>
        <button type="button" onClick={onDismiss} style={{ ...outlineButton, marginInlineStart: 'auto' }}>
          {t('loginLater')}
        </button>
      </div>
      <p style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, inherit)' }}>
        {t('loginPromptBody')}
      </p>
      <DomeryAccountSettings t={t} getLocaleId={getLocaleId} onState={setState} />
    </section>
  );
}

const SEMANTIC_PANEL_ID = 'ai-dashboard-semantic';
const DYNAMIC_PANEL_ID = 'ai-dashboard-dynamic';

type StoredArtifact = {
  conversationId: string;
  fileName: string;
  sourcePath: string;
  platformUrl: string;
  title: string;
  createdAt: string;
};

type MainPanelProps = {
  t: Translate;
  usePanelInfo?: <T>(selector: (info: { activePanelId: string | null }) => T) => T;
};

type MainPanelSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; key: string; locale: string },
    component: (props: MainPanelProps) => ReactNode,
  ): () => void;
};

type SidebarPanelListSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; id: string; order?: number; label?: () => string; locale?: string },
    component: (props: { size: number; active?: boolean }) => ReactNode,
  ): () => void;
};

function isStoredArtifact(value: unknown): value is StoredArtifact {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.conversationId === 'string' && item.conversationId !== ''
    && typeof item.fileName === 'string' && item.fileName !== '';
}

async function fetchStoredArtifacts(signal?: AbortSignal): Promise<StoredArtifact[]> {
  const response = await fetch('/api/ai-dashboard/artifacts', { signal });
  const payload = await response.json().catch(() => null) as { artifacts?: unknown; message?: unknown } | null;
  if (!response.ok) {
    throw new Error(typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`);
  }
  if (!Array.isArray(payload?.artifacts)) return [];
  return payload.artifacts.filter(isStoredArtifact).map((item) => ({
    conversationId: item.conversationId,
    fileName: item.fileName,
    sourcePath: typeof item.sourcePath === 'string' ? item.sourcePath : '',
    platformUrl: typeof item.platformUrl === 'string' ? item.platformUrl : '',
    title: typeof item.title === 'string' ? item.title : '',
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
  }));
}

async function removeStoredArtifact(item: StoredArtifact): Promise<void> {
  const query = `conversationId=${encodeURIComponent(item.conversationId)}`
    + `&fileName=${encodeURIComponent(item.fileName)}`;
  const response = await fetch(`/api/ai-dashboard/artifacts?${query}`, { method: 'DELETE' });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: unknown } | null;
    throw new Error(typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`);
  }
}

function formatArtifactTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString();
  } catch {
    return value;
  }
}

const OVERVIEW_TAB = '__overview__';

function artifactTabKey(item: StoredArtifact): string {
  return `${item.conversationId}:${item.fileName}`;
}

function artifactTitle(item: StoredArtifact): string {
  return item.title.trim() || item.fileName;
}

function artifactsTabStyle(isActive: boolean): CSSProperties {
  return {
    border: 'none',
    borderBottom: isActive ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent',
    borderRadius: 0,
    background: 'transparent',
    color: isActive
      ? 'var(--dsw-alias-label-primary, #1f2329)'
      : 'var(--dsw-alias-label-secondary, #6b7280)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 13,
    fontWeight: isActive ? 600 : 400,
    lineHeight: '20px',
    padding: '8px 12px',
    whiteSpace: 'nowrap',
    maxWidth: 260,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    flex: 'none',
  };
}

/** HTML 看板子页：顶部为「总览 + 每个产物一个 tab」，点开 tab 直接内嵌预览。 */
function ArtifactsPage({ t, active = true }: { t: Translate; active?: boolean }) {
  const [artifacts, setArtifacts] = useState<StoredArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [activeTab, setActiveTab] = useState<string>(OVERVIEW_TAB);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void fetchStoredArtifacts(controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setArtifacts(list);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : String(reason));
        setLoading(false);
      });
    return () => controller.abort();
  }, [active, reload]);

  // 当前 tab 对应的产物被移除后回到总览。
  useEffect(() => {
    if (activeTab !== OVERVIEW_TAB && !artifacts.some((item) => artifactTabKey(item) === activeTab)) {
      setActiveTab(OVERVIEW_TAB);
    }
  }, [artifacts, activeTab]);

  async function remove(item: StoredArtifact) {
    setError('');
    try {
      await removeStoredArtifact(item);
      setArtifacts((current) => current.filter((entry) =>
        !(entry.conversationId === item.conversationId && entry.fileName === item.fileName)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  const current = activeTab === OVERVIEW_TAB
    ? undefined
    : artifacts.find((item) => artifactTabKey(item) === activeTab);

  return (
    <div style={{ boxSizing: 'border-box', height: '100%', display: 'flex', flexDirection: 'column', color: 'var(--dsw-alias-label-primary, #1f2329)' }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '8px 14px 0',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        overflowX: 'auto',
        flex: 'none',
      }}>
        <button
          type="button"
          style={artifactsTabStyle(activeTab === OVERVIEW_TAB)}
          onClick={() => setActiveTab(OVERVIEW_TAB)}
        >{t('artifactsTabOverview')}</button>
        {artifacts.map((item) => (
          <button
            key={artifactTabKey(item)}
            type="button"
            title={artifactTitle(item)}
            style={artifactsTabStyle(activeTab === artifactTabKey(item))}
            onClick={() => setActiveTab(artifactTabKey(item))}
          >{artifactTitle(item)}</button>
        ))}
        <button
          type="button"
          style={{ ...button, marginInlineStart: 'auto', flex: 'none' }}
          disabled={loading}
          onClick={() => setReload((value) => value + 1)}
        >{loading ? t('artifactsLoading') : t('artifactsRefresh')}</button>
      </div>

      {current ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px',
            borderBottom: '1px solid var(--dsw-alias-border-l1)',
            flex: 'none',
          }}>
            <span style={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {artifactTitle(current)}
            </span>
            {current.sourcePath && <span style={{ ...mono, ...muted, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {current.sourcePath}
            </span>}
            {current.platformUrl && <a style={{ ...outlineButton, marginInlineStart: 'auto' }} href={current.platformUrl} target="_blank" rel="noreferrer">
              {t('artifactOpenInPlatform')}
            </a>}
          </div>
          <ArtifactPreviewFrame
            key={artifactTabKey(current)}
            title={artifactTitle(current)}
            src={`/api/ai-dashboard/artifact/html?conversationId=${encodeURIComponent(current.conversationId)}&fileName=${encodeURIComponent(current.fileName)}`}
            style={{ flex: 1, width: '100%', minHeight: 0, border: 0, display: 'block', background: '#fff' }}
          />
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '24px 32px' }}>
          <div style={{ maxWidth: 880, margin: '0 auto' }}>
            <h1 style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 600 }}>{t('artifactsPageTitle')}</h1>
            <div style={{ ...muted, marginBottom: 14 }}>
              {t('artifactsPageHint')}
              {artifacts.length > 0 ? ` · ${t('artifactsCount', { total: artifacts.length })}` : ''}
            </div>
            {error && <div style={{ ...card, marginBottom: 10, color: 'var(--dsw-alias-state-error-primary, #dc2626)' }}>
              {t('artifactsLoadError')}: {error}
            </div>}
            {!loading && !error && artifacts.length === 0 && <div style={card}>
              <div style={muted}>{t('artifactsEmpty')}</div>
            </div>}
            {artifacts.map((item) => <div key={artifactTabKey(item)} style={{ ...card, marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={badge}>{t('artifactTypeHtml')}</span>
                <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{artifactTitle(item)}</span>
              </div>
              {item.fileName && <div style={{ ...muted, marginTop: 4 }}>{item.fileName}</div>}
              {item.sourcePath && item.sourcePath !== item.fileName &&
                <div style={{ ...mono, ...muted, marginTop: 4 }}>{item.sourcePath}</div>}
              {item.createdAt && <div style={{ ...muted, marginTop: 4 }}>{formatArtifactTime(item.createdAt)}</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                <button type="button" style={button} onClick={() => setActiveTab(artifactTabKey(item))}>{t('artifactPreview')}</button>
                {item.platformUrl && <a style={outlineButton} href={item.platformUrl} target="_blank" rel="noreferrer">
                  {t('artifactOpenInPlatform')}
                </a>}
                <button type="button" style={{ ...button, marginInlineStart: 'auto' }} onClick={() => void remove(item)}>
                  {t('artifactsRemove')}
                </button>
              </div>
            </div>)}
          </div>
        </div>
      )}
    </div>
  );
}

function ArtifactsPanelIcon({ size }: { size: number; active?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M3 9h18" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 16v-3M12 16v-5M16 16v-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function SemanticPanelIcon({ size }: { size: number; active?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <ellipse cx="12" cy="6" rx="7.5" ry="3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M4.5 6v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6" stroke="currentColor" strokeWidth="1.6" />
      <path d="M4.5 12v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

type DashboardSection = 'repos' | 'connections' | 'knowledge';

const DASHBOARD_TABS: { id: DashboardSection; labelKey: string }[] = [
  { id: 'repos', labelKey: 'tabRepos' },
  { id: 'connections', labelKey: 'tabConnections' },
  { id: 'knowledge', labelKey: 'tabKnowledge' },
];

function dashboardTabStyle(isActive: boolean): CSSProperties {
  return {
    border: 'none',
    borderBottom: isActive ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent',
    borderRadius: 0,
    background: 'transparent',
    color: isActive
      ? 'var(--dsw-alias-label-primary, #1f2329)'
      : 'var(--dsw-alias-label-secondary, #6b7280)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 13,
    fontWeight: isActive ? 600 : 400,
    lineHeight: '20px',
    padding: '9px 13px',
    whiteSpace: 'nowrap',
    flex: 'none',
  };
}

/** 左侧「数据语义库」主面板：语义库 / 数据连接 / 知识项。 */
function SemanticAssetsPage({
  t,
  usePanelInfo,
  getLocaleId,
}: MainPanelProps & { getLocaleId?: () => string | undefined }) {
  const active = usePanelInfo ? usePanelInfo((info) => info.activePanelId === SEMANTIC_PANEL_ID) : true;
  const [section, setSection] = useState<DashboardSection>('repos');
  return (
    <div style={{
      boxSizing: 'border-box',
      height: '100%',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
      color: 'var(--dsw-alias-label-primary, #1f2329)',
    }}>
      <PlatformAccountBar t={t} {...(getLocaleId ? { getLocaleId } : {})} />
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '0 20px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        overflowX: 'auto',
        flex: 'none',
      }}>
        {DASHBOARD_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            style={dashboardTabStyle(section === item.id)}
            onClick={() => setSection(item.id)}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <SkillsPanel
          t={t}
          section={section}
          active={active}
          onSectionChange={(next) => setSection(next)}
        />
      </div>
    </div>
  );
}

/** 左侧「动态看板」主面板：动态 HTML 看板产物列表与预览。 */
function DynamicDashboardPage({
  t,
  usePanelInfo,
  getLocaleId,
}: MainPanelProps & { getLocaleId?: () => string | undefined }) {
  const active = usePanelInfo ? usePanelInfo((info) => info.activePanelId === DYNAMIC_PANEL_ID) : true;
  return (
    <div style={{
      boxSizing: 'border-box',
      height: '100%',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
      color: 'var(--dsw-alias-label-primary, #1f2329)',
    }}>
      <PlatformAccountBar t={t} {...(getLocaleId ? { getLocaleId } : {})} />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <ArtifactsPage t={t} active={active} />
      </div>
    </div>
  );
}

const REPORT_STYLE_STORAGE_KEY = 'ai-dashboard.report-style.v1';

type ComposerInputSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; id: string; order?: number; locale?: string },
    component: (props: { t: Translate; sessionId?: string }) => ReactNode,
  ): () => void;
};

const KNOWLEDGE_BASE_STORAGE_PREFIX = 'ai-dashboard.knowledge-base.v1.';

/** 聊天输入框工具行里的「知识库」选择器：选中的库用于问数和生成动态 HTML 看板。 */
function KnowledgeBaseSelect({ t, sessionId }: { t: Translate; sessionId?: string }) {
  const sid = sessionId?.trim() || 'default';
  const storageKey = `${KNOWLEDGE_BASE_STORAGE_PREFIX}${sid}`;
  const [repos, setRepos] = useState<SemanticRepo[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onFocus = () => setReloadKey((value) => value + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const [reposResponse, bindingResponse] = await Promise.all([
          fetch('/api/ai-dashboard/skills/repos?repoType=all&pageNo=1&pageSize=500', {
            signal: controller.signal,
          }),
          fetch(`/api/ai-dashboard/knowledge-base?sessionId=${encodeURIComponent(sid)}`, {
            signal: controller.signal,
          }),
        ]);
        if (!reposResponse.ok) throw new Error(`HTTP ${reposResponse.status}`);
        const reposPayload = await reposResponse.json().catch(() => null) as { data?: unknown } | null;
        const list = normalizeRepoList(reposPayload?.data ?? {}).items;
        let stored: string[] = [];
        if (bindingResponse.ok) {
          const bindingPayload = await bindingResponse.json().catch(() => null) as {
            repoIds?: unknown;
            repoId?: unknown;
          } | null;
          if (Array.isArray(bindingPayload?.repoIds)) {
            stored = bindingPayload.repoIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
          } else if (typeof bindingPayload?.repoId === 'string' && bindingPayload.repoId.trim()) {
            stored = [bindingPayload.repoId.trim()];
          }
        }
        if (stored.length === 0) {
          try {
            const raw = localStorage.getItem(storageKey);
            const parsed = raw ? JSON.parse(raw) as unknown : null;
            if (Array.isArray(parsed)) {
              stored = parsed.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
            }
          } catch {
            stored = [];
          }
          const valid = stored.filter((id) => list.some((repo) => repo.repoId === id));
          if (valid.length > 0) {
            void fetch('/api/ai-dashboard/knowledge-base', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId: sid, repoIds: valid }),
            }).catch(() => undefined);
          }
        }
        if (controller.signal.aborted) return;
        const valid = stored.filter((id) => list.some((repo) => repo.repoId === id));
        setRepos(list);
        setSelectedIds(valid);
        setStatus('ready');
        setError('');
      } catch (reason) {
        if (controller.signal.aborted) return;
        setStatus('error');
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    setStatus('loading');
    setError('');
    void load();
    return () => controller.abort();
  }, [sid, reloadKey, storageKey]);

  async function save(next: string[]) {
    const previous = selectedIds;
    setSelectedIds(next);
    setSaving(true);
    setError('');
    try {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // 本地存储失败不影响 Host 上报。
      }
      const response = await fetch('/api/ai-dashboard/knowledge-base', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, repoIds: next }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (reason) {
      setSelectedIds(previous);
      try {
        localStorage.setItem(storageKey, JSON.stringify(previous));
      } catch {
        // 忽略回滚写入失败。
      }
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }

  function toggle(repoId: string) {
    if (saving) return;
    const next = selectedIds.includes(repoId)
      ? selectedIds.filter((id) => id !== repoId)
      : [...selectedIds, repoId];
    void save(next);
  }

  const selectedNames = repos
    .filter((repo) => selectedIds.includes(repo.repoId))
    .map((repo) => repo.name);
  const summary = status === 'loading'
    ? t('kbLoading')
    : status === 'error'
      ? t('kbLoadError')
      : selectedNames.length === 0
        ? t('kbNone')
        : selectedNames.length === 1
          ? selectedNames[0]
          : t('kbSelectedCount', { count: selectedNames.length });

  return (
    <div ref={wrapperRef} style={{ position: 'relative', flex: 'none' }}>
      <button
        type="button"
        title={status === 'error' ? (error || t('kbLoadError')) : t('kbSelectHint')}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={status !== 'ready' || saving}
        onClick={() => setOpen((value) => !value)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          height: 24,
          padding: '0 8px',
          borderRadius: 999,
          border: '0.5px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-secondary, #5c6572)',
          fontSize: 12,
          lineHeight: '20px',
          whiteSpace: 'nowrap',
          cursor: status === 'ready' && !saving ? 'pointer' : 'default',
          fontFamily: 'inherit',
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20" stroke="currentColor" strokeWidth="1.7" />
        </svg>
        <span>{t('kbLabel')}</span>
        <span style={{
          color: 'var(--dsw-alias-label-primary, #1f2329)',
          maxWidth: 180,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}>{summary}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && status === 'ready' && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={t('kbSelectHint')}
          style={{
            position: 'absolute',
            left: 0,
            bottom: 'calc(100% + 6px)',
            zIndex: 30,
            minWidth: 260,
            maxWidth: 340,
            maxHeight: 300,
            overflowY: 'auto',
            padding: '6px 0',
            border: '1px solid var(--dsw-alias-border-l2)',
            borderRadius: 10,
            background: 'var(--dsw-alias-bg-layer-1)',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.18)',
          }}
        >
          <div style={{
            padding: '4px 12px 6px',
            fontSize: 11.5,
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
          }}>
            {t('kbMultiHint')}
          </div>
          {repos.length === 0 && (
            <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
              {t('kbNoLibrary')}
            </div>
          )}
          {repos.map((repo) => {
            const checked = selectedIds.includes(repo.repoId);
            return (
              <label
                key={repo.repoId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 12px',
                  cursor: 'pointer',
                  fontSize: 12.5,
                  color: 'var(--dsw-alias-label-primary, #1f2329)',
                }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(repo.repoId)}
                />
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {repo.name}
                </span>
                {repo.repoType === 'install' && (
                  <span style={{
                    marginLeft: 'auto',
                    fontSize: 10.5,
                    color: 'var(--dsw-alias-label-secondary, #6b7280)',
                    flex: 'none',
                  }}>{t('repoTypeInstall')}</span>
                )}
              </label>
            );
          })}
          {selectedIds.length > 0 && (
            <div style={{
              borderTop: '1px solid var(--dsw-alias-border-l1)',
              marginTop: 4,
              padding: '6px 12px 2px',
            }}>
              <button
                type="button"
                onClick={() => { void save([]); }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--dsw-alias-label-secondary, #6b7280)',
                  cursor: 'pointer',
                  fontSize: 12,
                  padding: 0,
                  fontFamily: 'inherit',
                }}
              >{t('kbClearSelection')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function readStoredReportStyle(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return normalizeReportStyle(localStorage.getItem(REPORT_STYLE_STORAGE_KEY));
  } catch {
    return '';
  }
}

async function reportStyleToHost(style: string): Promise<void> {
  try {
    await fetch('/api/ai-dashboard/style', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ style }),
    });
  } catch {
    // 上报失败不影响界面；下一次选择会重试。
  }
}

/** 聊天输入框工具行里的「报告风格」选择器：选中值会随 html_dashboard_generate 拼进请求。 */
function ReportStyleSelect({ t }: { t: Translate }) {
  const [style, setStyle] = useState<string>(readStoredReportStyle);

  useEffect(() => {
    void reportStyleToHost(style);
  }, [style]);

  function change(next: string) {
    const normalized = normalizeReportStyle(next);
    setStyle(normalized);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(REPORT_STYLE_STORAGE_KEY, normalized);
    } catch {
      // 忽略本地存储失败
    }
  }

  return (
    <label
      title={t('styleSelectHint')}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        height: 24,
        padding: '0 4px 0 8px',
        borderRadius: 999,
        border: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary, #5c6572)',
        fontSize: 12,
        lineHeight: '20px',
        whiteSpace: 'nowrap',
        flex: 'none',
      }}
    >
      <span>{t('styleLabel')}</span>
      <select
        aria-label={t('styleLabel')}
        title={t('styleSelectHint')}
        value={style}
        onChange={(event) => change(event.target.value)}
        style={{
          border: 'none',
          outline: 'none',
          background: 'transparent',
          color: 'var(--dsw-alias-label-primary, #1f2329)',
          fontFamily: 'inherit',
          fontSize: 12,
          lineHeight: '20px',
          cursor: 'pointer',
          maxWidth: 180,
        }}
      >
        <option value="">{t('styleDefault')}</option>
        {REPORT_STYLES.map((item) => (
          <option key={item.id} value={item.id}>{t(item.id)}</option>
        ))}
      </select>
    </label>
  );
}

export function apply(ctx: ClientContext): void {
  const sidebarRight = (ctx as unknown as { sidebarRight: SidebarRightService }).sidebarRight;
  const sidebarRightTabs = (ctx as unknown as { sidebarRightTabs: SidebarRightTabsService }).sidebarRightTabs;
  const locale = (ctx as unknown as { locale: LocaleService }).locale;

  ctx.effect(
    () => locale.register(LOCALE_NAMESPACE, { zh: ZH_MESSAGES, en: EN_MESSAGES }),
    'ai-dashboard.locale',
  );
  const boundT = locale.bind(LOCALE_NAMESPACE);

  // 把当前界面语言上报给 Host，工具描述和追加到结论里的指令会跟着切换。
  const reportLocale = (): void => {
    try {
      const snapshot = locale.getSnapshot?.() ?? locale.getLocale();
      const active = snapshot?.active;
      if (!active) return;
      void fetch('/api/ai-dashboard/locale', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale: active }),
      }).catch(() => undefined);
    } catch {
      // 上报失败不影响界面。
    }
  };
  ctx.effect(() => {
    const unsubscribe = locale.subscribe?.(reportLocale);
    reportLocale();
    return () => { unsubscribe?.(); };
  }, 'ai-dashboard.locale-report');

  const openPreview = (target: ArtifactPreviewTarget) => {
    if (!target.conversationId || !target.fileName) return;
    const address = `${ARTIFACT_RESOURCE_PREFIX}${encodeURIComponent(target.conversationId)}`
      + `/${encodeURIComponent(target.fileName)}`;
    sidebarRight.openResource(address, { kind: ARTIFACT_TAB_KIND, params: target });
  };

  const toolViewSlots = ctx.slots as unknown as ToolViewSlots;
  toolViewSlots.inject('tool.call.toolview', function* () {
    for (const view of VIEWS) {
      yield toolViewSlots.register(
        // 与 ai-visual-data-report 共用 tool.call.toolview 的 key 时，以更低 priority 覆盖旧视图。
        { name: 'tool.call.toolview', key: view.key, locale: LOCALE_NAMESPACE, priority: -1 },
        makeView(view.titleKey, openPreview),
      );
    }
  });

  // `conversation.chat.turnTail` 是 DSH 0.3 新增的会话列表 slot；当前插件开发
  // 依赖仍链接 0.1 的客户端类型，所以在注册边界做一次局部类型转换。
  const slots = ctx.slots as unknown as TurnTailSlots;
  slots.inject('conversation.chat.turnTail', () => slots.register(
    {
      name: 'conversation.chat.turnTail',
      id: 'ai-dashboard/auth',
      locale: LOCALE_NAMESPACE,
    },
    (props: TurnTailProps) => <AuthTurnTail {...props} />,
  ));
  slots.inject('conversation.chat.turnTail', () => slots.register(
    {
      name: 'conversation.chat.turnTail',
      id: 'ai-dashboard/artifacts',
      locale: LOCALE_NAMESPACE,
    },
    (props: TurnTailProps) => <ArtifactsTurnTail {...props} openPreview={openPreview} />,
  ));

  ctx.effect(() => sidebarRightTabs.register({
    id: ARTIFACT_TAB_ID,
    kind: ARTIFACT_TAB_KIND,
    patterns: [`${ARTIFACT_RESOURCE_PREFIX}**`],
    keepMounted: true,
    title: () => boundT('artifactPreview'),
  }), 'ai-dashboard.artifact-tab');

  // `sidebar.right.pane.tab` 同样是 DSH 0.3 的 slot，插件本地类型尚未声明。
  const sidebarSlots = ctx.slots as unknown as SidebarSlots;
  sidebarSlots.inject('sidebar.right.pane.tab', () => sidebarSlots.register(
    { name: 'sidebar.right.pane.tab', key: ARTIFACT_TAB_ID, locale: LOCALE_NAMESPACE },
    ArtifactTabBody,
  ));
  sidebarSlots.inject('sidebar.right.pane.tab.title', () => sidebarSlots.register(
    { name: 'sidebar.right.pane.tab.title', key: ARTIFACT_TAB_ID, locale: LOCALE_NAMESPACE },
    ArtifactTabTitle,
  ));

  // 聊天输入框工具行里的报告风格选择器。
  const composerInputSlots = ctx.slots as unknown as ComposerInputSlots;
  composerInputSlots.inject('conversation.input.left', () => composerInputSlots.register(
    {
      name: 'conversation.input.left',
      id: 'ai-dashboard-knowledge-base',
      order: 19,
      locale: LOCALE_NAMESPACE,
    },
    (props) => <KnowledgeBaseSelect t={props.t} sessionId={props.sessionId} />,
  ));
  composerInputSlots.inject('conversation.input.left', () => composerInputSlots.register(
    {
      name: 'conversation.input.left',
      id: 'ai-dashboard-report-style',
      order: 20,
      locale: LOCALE_NAMESPACE,
    },
    (props) => <ReportStyleSelect t={props.t} />,
  ));

  // 左侧两个入口：数据语义库（语义库 / 数据连接 / 知识项）与动态看板（产物列表与预览）。
  const mainSlots = ctx.slots as unknown as MainPanelSlots;
  mainSlots.inject('main', () => mainSlots.register(
    { name: 'main', key: SEMANTIC_PANEL_ID, locale: LOCALE_NAMESPACE },
    (props: MainPanelProps) => <SemanticAssetsPage
      {...props}
      getLocaleId={() => {
        try {
          return locale.getLocale().active;
        } catch {
          return undefined;
        }
      }}
    />,
  ));
  mainSlots.inject('main', () => mainSlots.register(
    { name: 'main', key: DYNAMIC_PANEL_ID, locale: LOCALE_NAMESPACE },
    (props: MainPanelProps) => <DynamicDashboardPage
      {...props}
      getLocaleId={() => {
        try {
          return locale.getLocale().active;
        } catch {
          return undefined;
        }
      }}
    />,
  ));
  const panelListSlots = ctx.slots as unknown as SidebarPanelListSlots;
  panelListSlots.inject('sidebar.panellist', () => panelListSlots.register(
    {
      name: 'sidebar.panellist',
      id: SEMANTIC_PANEL_ID,
      order: 20,
      locale: LOCALE_NAMESPACE,
      label: () => boundT('semanticPanelLabel'),
    },
    SemanticPanelIcon,
  ));
  panelListSlots.inject('sidebar.panellist', () => panelListSlots.register(
    {
      name: 'sidebar.panellist',
      id: DYNAMIC_PANEL_ID,
      order: 21,
      locale: LOCALE_NAMESPACE,
      label: () => boundT('dynamicPanelLabel'),
    },
    ArtifactsPanelIcon,
  ));

  // 插件页的“数据平台账号”面板是本插件唯一的登录状态入口：Host 的 oauth.status()
  // 会在启动和面板打开时校验 token，这里不再向 connectorAccounts 注册账号，
  // 避免同一 package 在 plugins.bundle.config 上出现两个同优先级注册。
  const pluginConfigSlots = ctx.slots as unknown as PluginConfigSlots;
  pluginConfigSlots.inject('plugins.bundle.config', () => pluginConfigSlots.register(
    { name: 'plugins.bundle.config', key: 'dsh-ai-data-dashboard', locale: LOCALE_NAMESPACE },
    (props) => <DomeryAccountSettings
      t={props.t}
      getLocaleId={() => {
        try {
          return locale.getLocale().active;
        } catch {
          return undefined;
        }
      }}
    />,
  ));

  // 从列表或详情页启用插件后，未登录就给出登录入口；已登录会自动收起。
  const activationSlots = ctx.slots as unknown as PluginActivationSlots;
  activationSlots.inject('plugins.bundle.activation', () => activationSlots.register(
    { name: 'plugins.bundle.activation', key: 'dsh-ai-data-dashboard', locale: LOCALE_NAMESPACE },
    (props) => <DomeryLoginPrompt
      t={props.t}
      onDismiss={props.onDismiss}
      packageName={props.packageName}
      getLocaleId={() => {
        try {
          return locale.getLocale().active;
        } catch {
          return undefined;
        }
      }}
    />,
  ));
}

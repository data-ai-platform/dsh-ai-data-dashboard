import { createPluginUpdates, updateLocale } from '@data-ai-platform/dsh-plugin-sdk/client';
import { version } from '../../package.json';
import history from '../../release-notes.json';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { Context } from '@deepseek-ai/cordis';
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
import {
  DASHBOARD_UI_SETTINGS_KEY,
  getDashboardUiSettings,
  reloadDashboardUiSettings,
  resetDashboardUiSettings,
  subscribeDashboardUiSettings,
  updateDashboardUiSettings,
  type DashboardUiSettings,
} from '../ui-settings.ts';
import { FETCH_MAX_RETRIES, fetchWithRetry, isRetryableHttpStatus } from '../fetch-retry.ts';
import { startSemanticRepoPreload } from '../repo-cache.ts';
import { requestKnowledgeEntry } from '../knowledge-entry.ts';
import { setLoginEntryOpener } from '../login-entry.ts';
import { parseDashboardDeepLinkTarget } from '../deep-link.ts';
import {
  clearArtifactEntryRequest,
  getArtifactEntryRequest,
  requestArtifactEntry,
  subscribeArtifactEntryRequests,
} from '../artifact-entry.ts';
import { DynamicReportControl, type DynamicReportControlProps } from './dynamic-report.tsx';
import {
  LoginEntryButton,
  PLATFORM_SIGNED_IN_EVENT,
  PlatformAccountBar,
  SkillsPanel,
} from './skills-panel.tsx';
import zhLocale from '../../locale/zh.json';
import enLocale from '../../locale/en.json';

declare const __AXIROW_ICON__: string;
type ClientContext = Context & { slots: unknown };
const { registerHome, startUpdates, Preferences, Version, usePluginView } = createPluginUpdates({
  name: 'dsh-ai-data-dashboard', version, history, label: 'AI Data Dashboard',
  icon: __AXIROW_ICON__,
});

export const name = 'ai-dashboard';
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'locale', 'uiWorkspace'];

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
  return <a data-ai-dashboard-external="" style={link} href={url} target="_blank" rel="noreferrer">{t('viewOnPlatform')}</a>;
}

function PlatformButton({ url, label }: { url: string; label: string }) {
  if (!url) return null;
  return <a data-ai-dashboard-external="" style={outlineButton} href={url} target="_blank" rel="noreferrer">{label}</a>;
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <a style={link} href={TOKEN_PAGE_URL} target="_blank" rel="noreferrer">{t('openTokenPage')}</a>
            <LoginEntryButton t={t} />
          </div>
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
        {meta.status !== 'authorized' && meta.status !== 'pending' && (
          <div style={{ marginTop: 8 }}><LoginEntryButton t={t} /></div>
        )}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <a style={link} href={meta.tokenPageUrl} target="_blank" rel="noreferrer">{t('retryToken')}</a>
            <LoginEntryButton t={t} />
          </div>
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

/** 收集本轮所有指定类型的Axirow结果 meta（按出现顺序，已按文件名去重）。 */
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

/** 回答结束后汇总本轮生成的产物：预览 + 去Axirow，不受工作步骤折叠影响。 */
function ArtifactsTurnTail({ turn, useChat, openPreview, t, lang }: ArtifactsTailProps & { lang: string }) {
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
          <a data-ai-dashboard-external="" style={link} href={meta.platformUrl} target="_blank" rel="noreferrer">{t('artifactOpenInPlatform')}</a>}
      </div>
    </div>)}
    <Version t={{ lang }} />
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
// DSH caches inactive tabs under hidden ancestors instead of unmounting them.
// Mount the SDK guard only while this preview occupies space.
function PreviewGuard() {
  usePluginView(true);
  return null;
}

function usePreviewVisible(element: HTMLElement | null) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!element) {
      setVisible(false);
      return;
    }
    const measure = () => setVisible(element.clientWidth > 0 && element.clientHeight > 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return visible;
}

function ArtifactPreviewFrame({
  src,
  title,
  style,
}: {
  src: string;
  title: string;
  style: CSSProperties;
}) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const visible = usePreviewVisible(frame);

  useEffect(() => {
    async function handleMessage(event: MessageEvent) {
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
        const response = await fetchWithRetry('/api/ai-dashboard/dashboard-sql', {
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
  }, [frame]);

  return <><iframe
    ref={setFrame}
    title={title}
    src={src}
    sandbox="allow-scripts allow-popups allow-forms"
    referrerPolicy="no-referrer"
    style={style}
  />{visible && <PreviewGuard />}</>;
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
    <PlatformAccountBar t={t} onlyWhenSignedOut />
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
      <a data-ai-dashboard-external="" style={outlineButton} href={platformUrl} target="_blank" rel="noreferrer">{t('artifactOpenInPlatform')}</a>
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
  const response = await fetchWithRetry('/api/ai-dashboard/oauth/login', {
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

/** 插件首页上的Axirow账号状态与登录按钮。 */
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
        {state?.signedIn ? null : pendingWithUrl ? (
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

const DASHBOARD_UI_SETTING_ROWS: Array<{ key: keyof DashboardUiSettings; labelKey: string }> = [
  { key: 'sidebarSemantic', labelKey: 'uiSettingSidebarSemantic' },
  { key: 'sidebarDynamic', labelKey: 'uiSettingSidebarDynamic' },
  { key: 'composerDynamicReport', labelKey: 'uiSettingComposerDynamicReport' },
];

/** 插件详情页的界面入口开关：按需隐藏本插件添加的侧边栏入口与输入框组件。 */
function DashboardInterfaceSettings({ t }: { t: Translate }) {
  const settings = useSyncExternalStore(
    subscribeDashboardUiSettings,
    getDashboardUiSettings,
    getDashboardUiSettings,
  );
  return (
    <section
      aria-label={t('uiSettingsTitle')}
      style={{
        display: 'grid',
        gap: 10,
        paddingTop: 14,
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        minWidth: 0,
      }}
    >
      <div>
        <div style={{ fontSize: 13, lineHeight: '20px', fontWeight: 600 }}>{t('uiSettingsTitle')}</div>
        <div style={{ ...muted, marginTop: 2 }}>{t('uiSettingsHint')}</div>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        {DASHBOARD_UI_SETTING_ROWS.map((row) => (
          <label
            key={row.key}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              lineHeight: '20px',
              cursor: 'pointer',
              color: 'var(--dsw-alias-label-primary, #1f2329)',
            }}
          >
            <input
              type="checkbox"
              checked={settings[row.key]}
              onChange={(event) => {
                updateDashboardUiSettings({ [row.key]: event.target.checked } as Partial<DashboardUiSettings>);
              }}
            />
            <span>{t(row.labelKey)}</span>
          </label>
        ))}
      </div>
      <div>
        <button
          type="button"
          onClick={() => { resetDashboardUiSettings(); }}
          style={{ ...outlineButton, padding: '3px 9px' }}
        >
          {t('uiSettingsReset')}
        </button>
      </div>
    </section>
  );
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
/** `dsh-ai-html-report` 把 HTML 报告产物页贡献到「看板」面板的这个子槽位。 */
const DASHBOARD_HTML_REPORT_SLOT = 'ai-dashboard.dashboards.html-report';
/** `dsh-ai-visual-data-report` 把报告产物页贡献到「看板」面板的这个子槽位。 */
const DASHBOARD_VISUAL_REPORT_SLOT = 'ai-dashboard.dashboards.visual-report';
/** 声明共享聊天框样式能力；没有此槽位的旧版 dashboard 不会与 html-report 共用样式。 */
const DASHBOARD_SHARED_STYLE_SLOT = 'ai-dashboard.dashboards.shared-style';

type ArtifactSource = 'dashboard' | 'html-report' | 'visual-report';
type ArtifactType = 'ppt' | 'html' | 'illustration';

type StoredArtifact = {
  source: ArtifactSource;
  artifactType: ArtifactType;
  conversationId: string;
  fileName: string;
  sourcePath: string;
  platformUrl: string;
  title: string;
  createdAt: string;
};

const ARTIFACT_API_BASES: Record<ArtifactSource, string> = {
  dashboard: '/api/ai-dashboard',
  'html-report': '/api/ai-html-dashboard',
  'visual-report': '/api/ai-visual-data-report',
};

const ARTIFACT_SOURCES: ArtifactSource[] = ['dashboard', 'html-report', 'visual-report'];

const ARTIFACT_TYPE_TABS: { id: ArtifactType; labelKey: string }[] = [
  { id: 'ppt', labelKey: 'artifactTypePpt' },
  { id: 'html', labelKey: 'artifactTypeHtml' },
  { id: 'illustration', labelKey: 'artifactTypeIllustration' },
];

function artifactTypeLabelKey(type: ArtifactType): string {
  switch (type) {
    case 'ppt': return 'artifactTypePpt';
    case 'illustration': return 'artifactTypeIllustration';
    default: return 'artifactTypeHtml';
  }
}

/** 旧记录缺少 artifactType 时按文件扩展名兜底判断产物类型。 */
function artifactTypeFromName(fileName: string): ArtifactType {
  const base = fileName.trim().replace(/[?#].*$/u, '').split(/[\\/]/u).pop()?.toLowerCase() ?? '';
  if (base.endsWith('.pptx') || base.endsWith('.ppt')) return 'ppt';
  if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].some((extension) => base.endsWith(extension))) {
    return 'illustration';
  }
  return 'html';
}

function artifactPreviewHtmlSrc(item: StoredArtifact): string {
  return `${ARTIFACT_API_BASES[item.source]}/artifact/html`
    + `?conversationId=${encodeURIComponent(item.conversationId)}`
    + `&fileName=${encodeURIComponent(item.fileName)}`;
}

function artifactFromStored(value: unknown, source: ArtifactSource): StoredArtifact | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  const conversationId = typeof item.conversationId === 'string' ? item.conversationId.trim() : '';
  const fileName = typeof item.fileName === 'string' ? item.fileName.trim() : '';
  if (!conversationId || !fileName) return undefined;
  const rawType = typeof item.artifactType === 'string' ? item.artifactType.trim() : '';
  let artifactType: ArtifactType = 'html';
  if (source === 'visual-report') {
    artifactType = rawType === 'ppt' || rawType === 'html' || rawType === 'illustration'
      ? rawType
      : artifactTypeFromName(fileName);
  }
  return {
    source,
    artifactType,
    conversationId,
    fileName,
    sourcePath: typeof item.sourcePath === 'string' ? item.sourcePath : '',
    platformUrl: typeof item.platformUrl === 'string' ? item.platformUrl : '',
    title: typeof item.title === 'string' ? item.title : '',
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
  };
}

async function fetchSourceArtifacts(source: ArtifactSource, signal?: AbortSignal): Promise<StoredArtifact[]> {
  const response = await fetchWithRetry(`${ARTIFACT_API_BASES[source]}/artifacts`, { signal });
  if (response.status === 404) return [];
  const payload = await response.json().catch(() => null) as { artifacts?: unknown; message?: unknown } | null;
  if (!response.ok) {
    const message = typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`;
    throw new Error(isRetryableHttpStatus(response.status)
      ? `${message}（已自动重试 ${FETCH_MAX_RETRIES} 次）`
      : message);
  }
  if (!Array.isArray(payload?.artifacts)) return [];
  return payload.artifacts
    .map((entry) => artifactFromStored(entry, source))
    .filter((item): item is StoredArtifact => item !== undefined);
}

async function fetchStoredArtifacts(signal?: AbortSignal): Promise<StoredArtifact[]> {
  const lists = await Promise.all(ARTIFACT_SOURCES.map((source) => fetchSourceArtifacts(source, signal)));
  return lists.flat().sort((a, b) => {
    const left = Date.parse(a.createdAt);
    const right = Date.parse(b.createdAt);
    return (Number.isFinite(right) ? right : 0) - (Number.isFinite(left) ? left : 0);
  });
}

async function removeStoredArtifact(item: StoredArtifact): Promise<void> {
  const query = `conversationId=${encodeURIComponent(item.conversationId)}`
    + `&fileName=${encodeURIComponent(item.fileName)}`;
  const response = await fetchWithRetry(`${ARTIFACT_API_BASES[item.source]}/artifacts?${query}`, { method: 'DELETE' });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: unknown } | null;
    const message = typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`;
    throw new Error(isRetryableHttpStatus(response.status)
      ? `${message}（已自动重试 ${FETCH_MAX_RETRIES} 次）`
      : message);
  }
}

type MainPanelProps = {
  t: Translate;
  usePanelInfo?: <T>(selector: (info: { activePanelId: string | null }) => T) => T;
  renderSlot?: (
    name: typeof DASHBOARD_HTML_REPORT_SLOT | typeof DASHBOARD_VISUAL_REPORT_SLOT,
    owner: { active: boolean },
    options?: { fallback?: ReactNode },
  ) => ReactNode;
};

type MainPanelSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: {
      name: string;
      key: string;
      locale: string;
      children?: Record<string, { kind: 'single'; scope: 'root' }>;
    },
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
  return `${item.source}:${item.conversationId}:${item.fileName}`;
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

type VisualPreviewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'unavailable' }
  | { status: 'html' }
  | { status: 'slides'; slides: string[] };

/** PPT / 插画报告没有 HTML 文件，使用 visual-report 的 preview 接口取页面图片。 */
function VisualArtifactPreview({ item, t }: { item: StoredArtifact; t: Translate }) {
  const [state, setState] = useState<VisualPreviewState>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void (async () => {
      try {
        const response = await fetchWithRetry('/api/ai-visual-data-report/artifact/preview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            conversationId: item.conversationId,
            fileName: item.fileName,
            artifactType: item.artifactType,
          }),
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null) as {
          mode?: unknown;
          slides?: unknown;
          message?: unknown;
        } | null;
        if (!response.ok) {
          throw new Error(typeof payload?.message === 'string' ? payload.message : `HTTP ${response.status}`);
        }
        if (payload?.mode === 'html') {
          setState({ status: 'html' });
          return;
        }
        if (payload?.mode === 'slides') {
          const slides = Array.isArray(payload.slides)
            ? payload.slides.filter((slide): slide is string => typeof slide === 'string')
            : [];
          setState({ status: 'slides', slides });
          return;
        }
        setState({ status: 'unavailable' });
      } catch (reason) {
        if (controller.signal.aborted) return;
        setState({
          status: 'error',
          message: reason instanceof Error ? reason.message : String(reason),
        });
      }
    })();
    return () => controller.abort();
  }, [item.conversationId, item.fileName, item.artifactType]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {state.status === 'loading' && <div style={{ padding: 16, ...muted }}>{t('previewLoading')}</div>}
      {state.status === 'error' && <div style={{ padding: 16, ...muted }}>{state.message}</div>}
      {state.status === 'unavailable' && <div style={{ padding: 16, ...muted }}>
        {t('previewUnavailable')}
        {item.platformUrl && <div style={{ marginTop: 8 }}>
          <a data-ai-dashboard-external="" style={outlineButton} href={item.platformUrl} target="_blank" rel="noreferrer">
            {t('artifactOpenInPlatform')}
          </a>
        </div>}
      </div>}
      {state.status === 'html' && <iframe
        title={artifactTitle(item)}
        src={artifactPreviewHtmlSrc(item)}
        sandbox="allow-scripts allow-popups allow-forms"
        referrerPolicy="no-referrer"
        style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#fff' }}
      />}
      {state.status === 'slides' && <div style={{ boxSizing: 'border-box', height: '100%', overflowY: 'auto', padding: 12 }}>
        {state.slides.length === 0 && <div style={muted}>{t('previewSlidesFailed')}</div>}
        {state.slides.map((slide, index) => <img
          key={`${index}:${slide.length}`}
          src={slide}
          alt={t('previewSlideAlt', { index: index + 1 })}
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            marginBottom: 10,
            borderRadius: 8,
            border: '1px solid var(--dsw-alias-border-l1)',
          }}
        />)}
      </div>}
    </div>
  );
}

/** 看板产物页：先按产物类型（PPT / HTML / 插画报告）分类，再在每类里预览单个产物。 */
function ArtifactsPage({ t, active = true }: { t: Translate; active?: boolean }) {
  const [artifacts, setArtifacts] = useState<StoredArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [artifactType, setArtifactType] = useState<ArtifactType>('html');
  const [activeTab, setActiveTab] = useState<string>(OVERVIEW_TAB);
  const pendingArtifact = useSyncExternalStore(
    subscribeArtifactEntryRequests,
    getArtifactEntryRequest,
    getArtifactEntryRequest,
  );
  useEffect(() => {
    const onSignedIn = () => setReload((value) => value + 1);
    window.addEventListener(PLATFORM_SIGNED_IN_EVENT, onSignedIn);
    return () => window.removeEventListener(PLATFORM_SIGNED_IN_EVENT, onSignedIn);
  }, []);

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

  // 当前产物被移除后回到总览。
  useEffect(() => {
    if (activeTab !== OVERVIEW_TAB && !artifacts.some((item) => artifactTabKey(item) === activeTab)) {
      setActiveTab(OVERVIEW_TAB);
    }
  }, [artifacts, activeTab]);

  // 会话里的产物深链先写 pending；列表就绪后同时切到对应产物类型并选中该产物。
  useEffect(() => {
    if (!active || loading || error || pendingArtifact === undefined) return;
    const match = artifacts.find((item) => item.conversationId === pendingArtifact.conversationId
      && (pendingArtifact.fileName === undefined || item.fileName === pendingArtifact.fileName));
    if (match !== undefined) {
      setArtifactType(match.artifactType);
      setActiveTab(artifactTabKey(match));
      clearArtifactEntryRequest(pendingArtifact.token);
      return;
    }
    if (pendingArtifact.fileName) {
      // 产物记录可能还没来得及落盘；仍用深链里的会话/文件直接打开 HTML 预览。
      const fallback: StoredArtifact = {
        source: 'dashboard',
        artifactType: 'html',
        conversationId: pendingArtifact.conversationId,
        fileName: pendingArtifact.fileName,
        sourcePath: '',
        platformUrl: '',
        title: pendingArtifact.fileName,
        createdAt: '',
      };
      setArtifacts((current) => current.some((item) => artifactTabKey(item) === artifactTabKey(fallback))
        ? current
        : [fallback, ...current]);
      setArtifactType('html');
      setActiveTab(artifactTabKey(fallback));
    }
    clearArtifactEntryRequest(pendingArtifact.token);
  }, [active, artifacts, error, loading, pendingArtifact]);

  async function remove(item: StoredArtifact) {
    setError('');
    try {
      await removeStoredArtifact(item);
      setArtifacts((current) => current.filter((entry) =>
        !(entry.source === item.source
          && entry.conversationId === item.conversationId
          && entry.fileName === item.fileName)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  const counts: Record<ArtifactType, number> = { ppt: 0, html: 0, illustration: 0 };
  for (const item of artifacts) counts[item.artifactType] += 1;
  const visible = artifacts.filter((item) => item.artifactType === artifactType);
  const current = activeTab === OVERVIEW_TAB
    ? undefined
    : artifacts.find((item) => artifactTabKey(item) === activeTab);
  const typeLabel = t(artifactTypeLabelKey(artifactType));

  return (
    <div style={{ boxSizing: 'border-box', height: '100%', display: 'flex', flexDirection: 'column', color: 'var(--dsw-alias-label-primary, #1f2329)' }}>
      <div
        role="tablist"
        aria-label={t('artifactTypeTabsAria')}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          padding: '0 20px',
          borderBottom: '1px solid var(--dsw-alias-border-l1)',
          overflowX: 'auto',
          flex: 'none',
        }}
      >
        {ARTIFACT_TYPE_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={artifactType === tab.id}
            style={dashboardTabStyle(artifactType === tab.id)}
            onClick={() => {
              setArtifactType(tab.id);
              setActiveTab(OVERVIEW_TAB);
            }}
          >
            {t(tab.labelKey)}
            <span style={{ marginInlineStart: 4, fontSize: 11, color: 'var(--dsw-alias-label-secondary, #8a929e)' }}>
              {counts[tab.id]}
            </span>
          </button>
        ))}
      </div>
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
        {visible.map((item) => (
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
            {current.platformUrl && <a data-ai-dashboard-external="" style={{ ...outlineButton, marginInlineStart: 'auto' }} href={current.platformUrl} target="_blank" rel="noreferrer">
              {t('artifactOpenInPlatform')}
            </a>}
          </div>
          {current.artifactType === 'html'
            ? <ArtifactPreviewFrame
              key={artifactTabKey(current)}
              title={artifactTitle(current)}
              src={artifactPreviewHtmlSrc(current)}
              style={{ flex: 1, width: '100%', minHeight: 0, border: 0, display: 'block', background: '#fff' }}
            />
            : <VisualArtifactPreview key={artifactTabKey(current)} item={current} t={t} />}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '24px 32px' }}>
          <div style={{ maxWidth: 880, margin: '0 auto' }}>
            <h1 style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 600 }}>{t('artifactsPageTitle')}</h1>
            <div style={{ ...muted, marginBottom: 14 }}>
              {t('artifactsPageHint')}
              {visible.length > 0 ? ` · ${t('artifactsCount', { total: visible.length })}` : ''}
            </div>
            {error && <div style={{ ...card, marginBottom: 10, color: 'var(--dsw-alias-state-error-primary, #dc2626)' }}>
              {t('artifactsLoadError')}: {error}
            </div>}
            {!loading && !error && visible.length === 0 && <div style={card}>
              <div style={muted}>{t('artifactsEmptyForType', { type: typeLabel })}</div>
            </div>}
            {visible.map((item) => <div key={artifactTabKey(item)} style={{ ...card, marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={badge}>{t(artifactTypeLabelKey(item.artifactType))}</span>
                <span style={{ fontWeight: 600, wordBreak: 'break-all' }}>{artifactTitle(item)}</span>
              </div>
              {item.fileName && <div style={{ ...muted, marginTop: 4 }}>{item.fileName}</div>}
              {item.sourcePath && item.sourcePath !== item.fileName &&
                <div style={{ ...mono, ...muted, marginTop: 4 }}>{item.sourcePath}</div>}
              {item.createdAt && <div style={{ ...muted, marginTop: 4 }}>{formatArtifactTime(item.createdAt)}</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                <button type="button" style={button} onClick={() => setActiveTab(artifactTabKey(item))}>{t('artifactPreview')}</button>
                {item.platformUrl && <a data-ai-dashboard-external="" style={outlineButton} href={item.platformUrl} target="_blank" rel="noreferrer">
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
  onGoConversation,
  onAskRecommended,
}: MainPanelProps & {
  getLocaleId?: () => string | undefined;
  onGoConversation?: (repoId: string) => void;
  onAskRecommended?: (repoId: string, question: string) => void;
}) {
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
          onGoConversation={onGoConversation}
          onAskRecommended={onAskRecommended}
        />
      </div>
    </div>
  );
}

/** 左侧「看板」主面板：聚合各报告插件的产物，按产物类型分类展示。 */
function DashboardArtifactsPage({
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

type ComposerInputSlots = {
  inject(name: string, callback: () => () => void): () => void;
  register(
    options: { name: string; id: string; order?: number; locale?: string },
    component: (props: DynamicReportControlProps) => ReactNode,
  ): () => void;
};

type SlotInjection = (callback: () => () => void) => () => void;

/** 按界面入口设置注册/注销插槽；关闭后不留下空行或空选择器。 */
function syncOptionalSlot(inject: SlotInjection, enabled: () => boolean, register: () => () => void): void {
  inject(() => {
    let dispose: (() => void) | undefined;
    const sync = () => {
      const shouldShow = enabled();
      if (shouldShow && !dispose) {
        dispose = register();
      } else if (!shouldShow && dispose) {
        const stop = dispose;
        dispose = undefined;
        stop();
      }
    };
    const unsubscribe = subscribeDashboardUiSettings(sync);
    sync();
    return () => {
      unsubscribe();
      const stop = dispose;
      dispose = undefined;
      stop?.();
    };
  });
}

/** 未登录或登录失效时，知识库选择器跳转到插件详情页完成登录。 */
function openPluginLogin(ctx: ClientContext): void {
  const context = ctx as unknown as {
    get?: (name: string, strict?: boolean) => unknown;
  };
  try {
    const navigation = context.get?.('pluginNavigation') as {
      openBundle?: (packageName: string) => void;
    } | undefined;
    if (typeof navigation?.openBundle === 'function') {
      navigation.openBundle('dsh-ai-data-dashboard');
    }
  } catch {
    // 宿主没有插件页导航能力时，只保留文字提示，不影响选择器本身。
  }
}

export function apply(ctx: ClientContext): void {
  registerHome(ctx);
  ctx.effect(startUpdates, name + '.updates');
  const sidebarRight = (ctx as unknown as { sidebarRight: SidebarRightService }).sidebarRight;
  const sidebarRightTabs = (ctx as unknown as { sidebarRightTabs: SidebarRightTabsService }).sidebarRightTabs;
  const locale = (ctx as unknown as { locale: LocaleService }).locale;

  ctx.effect(
    () => locale.register(LOCALE_NAMESPACE, { zh: ZH_MESSAGES, en: EN_MESSAGES }),
    'ai-dashboard.locale',
  );
  const boundT = locale.bind(LOCALE_NAMESPACE);
  const language = () => updateLocale(locale.getSnapshot?.()?.active ?? locale.getLocale().active);

  // 把当前界面语言上报给 Host，工具描述和追加到结论里的指令会跟着切换。
  const reportLocale = (): void => {
    try {
      const snapshot = locale.getSnapshot?.() ?? locale.getLocale();
      const active = snapshot?.active;
      if (!active) return;
      void fetchWithRetry('/api/ai-dashboard/locale', {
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

  // 语义库列表缓存：插件加载时立即预加载，之后每 10 分钟刷新一次。
  ctx.effect(() => startSemanticRepoPreload(), 'ai-dashboard.semantic-repo-preload');

  // 其他标签页修改界面入口设置后，当前页面同步隐藏/恢复对应插槽。
  ctx.effect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === DASHBOARD_UI_SETTINGS_KEY) reloadDashboardUiSettings();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, 'ai-dashboard.ui-settings-storage');

  const openPreview = (target: ArtifactPreviewTarget) => {
    if (!target.conversationId || !target.fileName) return;
    const address = `${ARTIFACT_RESOURCE_PREFIX}${encodeURIComponent(target.conversationId)}`
      + `/${encodeURIComponent(target.fileName)}`;
    sidebarRight.openResource(address, { kind: ARTIFACT_TAB_KIND, params: target });
  };

  ctx.effect(
    () => setLoginEntryOpener(() => openPluginLogin(ctx)),
    'ai-dashboard.login-entry',
  );

  // 语义库「去对话」：先记下待选知识库，再切回主对话页；会话输入框挂载后消费该请求并写入选择。
  const openConversationWithKnowledgeBase = (repoId: string): void => {
    requestKnowledgeEntry(repoId);
    try {
      const layout = (ctx as unknown as {
        get?: (name: string, strict?: boolean) => unknown;
      }).get?.('layout') as {
        selectPanel?: (panelId: string | null) => void;
      } | undefined;
      if (typeof layout?.selectPanel === 'function') layout.selectPanel(null);
    } catch {
      // 宿主不支持切换面板时，待选知识库会在下一次打开会话时生效。
    }
  };

  // 推荐问题：记录待选知识库，开启一个新会话，并用技能前缀把问题预填到聊天框；
  // 用户发送时 DSH 会注入 ai-data-dashboard 技能，确保走本插件的看板工具。
  const openConversationWithRecommendedQuestion = (repoId: string, question: string): void => {
    const prompt = `/ai-data-dashboard 请直接使用当前已选知识库为下面的问题生成动态 HTML 看板，不要再推荐知识库或让用户确认：\n${question.trim()}`;
    requestKnowledgeEntry(repoId);
    try {
      const workspace = (ctx as unknown as {
        get?: (name: string, strict?: boolean) => unknown;
      }).get?.('uiWorkspace') as {
        startSession?: (
          workspaceId?: string,
          options?: { prompt?: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
        ) => void;
      } | undefined;
      if (typeof workspace?.startSession === 'function') {
        workspace.startSession(undefined, { prompt, whenDraftExists: 'replace' });
        return;
      }
    } catch {
      // 宿主不支持新会话导航时，退回当前会话的待选知识库流程。
    }
    try {
      const layout = (ctx as unknown as {
        get?: (name: string, strict?: boolean) => unknown;
      }).get?.('layout') as {
        selectPanel?: (panelId: string | null) => void;
      } | undefined;
      if (typeof layout?.selectPanel === 'function') layout.selectPanel(null);
    } catch {
      // 忽略导航失败，待选知识库会在下一次打开会话时生效。
    }
  };

  // 会话内只拦下 https://axirow.ai/ai-chat?conversation=<id>，按会话打开动态看板里的对应产物。
  ctx.effect(() => {
    const onClick = (event: MouseEvent): void => {
      if (event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(target instanceof HTMLAnchorElement)) return;
      if (target.closest('[data-ai-dashboard-external]')) return;
      const deepLink = parseDashboardDeepLinkTarget(target.href);
      if (deepLink === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      requestArtifactEntry(deepLink.artifact);
      try {
        const layout = (ctx as unknown as {
          get?: (name: string, strict?: boolean) => unknown;
        }).get?.('layout') as {
          selectPanel?: (panelId: string | null) => void;
        } | undefined;
        if (typeof layout?.selectPanel === 'function') {
          layout.selectPanel(DYNAMIC_PANEL_ID);
        }
      } catch {
        // 宿主不支持切换面板时保持当前页面。
      }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, 'ai-dashboard.deep-link');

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
    (props: TurnTailProps) => <ArtifactsTurnTail {...props} openPreview={openPreview} lang={language()} />,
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

  // 放在聊天框上方的「动态看板」入口：点开后配置知识库与报告样式。
  const composerInputSlots = ctx.slots as unknown as ComposerInputSlots;
  const getSharedReportStyleTargets = (): { htmlReport?: boolean; visualReport?: boolean } => {
    try {
      const slots = ctx.slots as unknown as {
        entries?: (name: string) => readonly unknown[];
      };
      const occupied = (name: string): boolean => {
        const entries = slots.entries?.(name);
        return Array.isArray(entries) && entries.length > 0;
      };
      return {
        htmlReport: occupied(DASHBOARD_HTML_REPORT_SLOT),
        visualReport: occupied(DASHBOARD_VISUAL_REPORT_SLOT),
      };
    } catch {
      return {};
    }
  };
  const injectComposerInput = (callback: () => () => void) =>
    composerInputSlots.inject('conversation.input.dock', callback);
  syncOptionalSlot(
    injectComposerInput,
    () => getDashboardUiSettings().composerDynamicReport,
    () => composerInputSlots.register(
      {
        name: 'conversation.input.dock',
        id: 'ai-dashboard-dynamic-report',
        order: 19,
        locale: LOCALE_NAMESPACE,
      },
      (props) => <DynamicReportControl {...props} syncReportStyleTargets={getSharedReportStyleTargets} />,
    ),
  );

  // 左侧保留「数据语义库」「看板」两个入口。HTML 报告 / 视觉报告来源由其它插件
  // 贡献到「看板」面板的子槽位；未启用时，「看板」仍保留自己的动态看板来源。
  const mainSlots = ctx.slots as unknown as MainPanelSlots;
  mainSlots.inject('main', () => mainSlots.register(
    { name: 'main', key: SEMANTIC_PANEL_ID, locale: LOCALE_NAMESPACE },
    (props: MainPanelProps) => <SemanticAssetsPage
      {...props}
      onGoConversation={openConversationWithKnowledgeBase}
      onAskRecommended={openConversationWithRecommendedQuestion}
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
    {
      name: 'main',
      key: DYNAMIC_PANEL_ID,
      locale: LOCALE_NAMESPACE,
      children: {
        [DASHBOARD_HTML_REPORT_SLOT]: { kind: 'single', scope: 'root' },
        [DASHBOARD_VISUAL_REPORT_SLOT]: { kind: 'single', scope: 'root' },
        [DASHBOARD_SHARED_STYLE_SLOT]: { kind: 'single', scope: 'root' },
      },
    },
    (props: MainPanelProps) => <DashboardArtifactsPage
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
  const injectSidebarPanel = (callback: () => () => void) =>
    panelListSlots.inject('sidebar.panellist', callback);
  syncOptionalSlot(
    injectSidebarPanel,
    () => getDashboardUiSettings().sidebarSemantic,
    () => panelListSlots.register(
      {
        name: 'sidebar.panellist',
        id: SEMANTIC_PANEL_ID,
        order: 20,
        locale: LOCALE_NAMESPACE,
        label: () => boundT('semanticPanelLabel'),
      },
      SemanticPanelIcon,
    ),
  );
  syncOptionalSlot(
    injectSidebarPanel,
    () => getDashboardUiSettings().sidebarDynamic,
    () => panelListSlots.register(
      {
        name: 'sidebar.panellist',
        id: DYNAMIC_PANEL_ID,
        order: 21,
        locale: LOCALE_NAMESPACE,
        label: () => boundT('dynamicPanelLabel'),
      },
      ArtifactsPanelIcon,
    ),
  );

  // 插件页的“Axirow账号”面板是本插件唯一的登录状态入口：Host 的 oauth.status()
  // 会在启动和面板打开时校验 token，这里不再向 connectorAccounts 注册账号，
  // 避免同一 package 在 plugins.bundle.config 上出现两个同优先级注册。
  const pluginConfigSlots = ctx.slots as unknown as PluginConfigSlots;
  pluginConfigSlots.inject('plugins.bundle.config', () => pluginConfigSlots.register(
    { name: 'plugins.bundle.config', key: 'dsh-ai-data-dashboard', locale: LOCALE_NAMESPACE },
    (props) => (
      <div style={{ display: 'grid', gap: 16, minWidth: 0 }}>
        <DomeryAccountSettings
          t={props.t}
          getLocaleId={() => {
            try {
              return locale.getLocale().active;
            } catch {
              return undefined;
            }
          }}
        />
        <DashboardInterfaceSettings t={props.t} />
        <Preferences t={{ lang: language() }} />
      </div>
    ),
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

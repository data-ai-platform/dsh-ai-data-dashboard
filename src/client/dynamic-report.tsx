import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  MenuGroup,
  MenuSurface,
  observeStickyMenuGroups,
} from '@deepseek-ai/dsh-client-ui-primitives/client';
import { isKnowledgeAuthFailure, knowledgeErrorCode } from '../knowledge-auth.ts';
import { fetchWithRetry } from '../fetch-retry.ts';
import {
  clearKnowledgeEntryRequest,
  getKnowledgeEntryRequest,
  subscribeKnowledgeEntryRequests,
} from '../knowledge-entry.ts';
import { openLoginEntry } from '../login-entry.ts';
import {
  cacheSemanticRepos,
  getCachedSemanticRepos,
  isSemanticRepoCacheFresh,
} from '../repo-cache.ts';
import { normalizeRepoList, type SemanticRepo } from '../skills.ts';
import { normalizeReportStyle, REPORT_STYLES } from '../styles.ts';

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export type DynamicReportControlProps = {
  t: Translate;
  sessionId?: string;
  useDocumentPortal?: () => ComponentType<{ children?: ReactNode }>;
  /** 与其它报告插件共存时，把同一份样式选择同步给它们的 Host。 */
  syncReportStyleTargets?: () => { htmlReport?: boolean; visualReport?: boolean };
};

type DynamicReportPane = 'root' | 'knowledge' | 'style';

type MenuBox = {
  left: number;
  bottom: number;
  width: number;
  maxHeight: number;
};

const REPORT_STYLE_STORAGE_KEY = 'ai-dashboard.report-style.v1';
const KNOWLEDGE_BASE_STORAGE_PREFIX = 'ai-dashboard.knowledge-base.v1.';

const DYNAMIC_REPORT_STYLES = `
.dsh-dynamic-report-row{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:5px 7px;border:none;border-radius:var(--dsw-radius-md,10px);outline:none;background:transparent;color:inherit;font-family:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.dsh-dynamic-report-row:hover:not(:disabled),.dsh-dynamic-report-row:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-dynamic-report-row:disabled{cursor:default;opacity:.55}
.dsh-dynamic-report-label{flex:none}
.dsh-dynamic-report-value{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-dynamic-report-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-dynamic-report-chevron{flex:none;color:var(--dsw-alias-label-caption)}
.dsh-dynamic-report-check{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;color:var(--dsw-alias-brand-primary)}
.dsh-dynamic-report-heading{padding:2px 7px 4px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-dynamic-report-hint{padding:0 7px 4px;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}
.dsh-dynamic-report-scroll{min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain}
.dsh-dynamic-report-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-dynamic-report-link{border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12px;line-height:20px;padding:4px 6px;cursor:pointer}
.dsh-dynamic-report-link:hover:not(:disabled),.dsh-dynamic-report-link:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.dsh-dynamic-report-link:disabled{cursor:default;opacity:.55}
.dsh-dynamic-report-primary{border:none;border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);font-family:inherit;font-size:12px;line-height:20px;padding:4px 10px;cursor:pointer}
.dsh-dynamic-report-primary:disabled{cursor:default;opacity:.55}
.dsh-dynamic-report-status{padding:8px 7px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;white-space:pre-wrap;word-break:break-word}
.dsh-dynamic-report-notice{display:grid;gap:8px;padding:8px 7px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-dynamic-report-error{color:var(--dsw-alias-state-error-primary,#dc2626);white-space:pre-wrap;word-break:break-word}
[data-conversation-scroll]:has([data-ai-dynamic-report]) [data-chat-turn-spacer]{margin-bottom:30px}
[data-conversation-scroll]:has([data-chat-flow]):not(:has([data-chat-following-tail])) [data-ai-dynamic-report]{display:none !important}
`;

function readStoredReportStyle(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return normalizeReportStyle(localStorage.getItem(REPORT_STYLE_STORAGE_KEY));
  } catch {
    return '';
  }
}

function readStoredRepoIds(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  } catch {
    return [];
  }
}

async function postReportStyle(path: string, style: string): Promise<void> {
  try {
    await fetchWithRetry(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ style }),
    });
  } catch {
    // 上报失败不影响界面；下一次选择会重试。
  }
}

async function reportStyleToHost(
  style: string,
  syncReportStyleTargets?: () => { htmlReport?: boolean; visualReport?: boolean },
): Promise<void> {
  const requests = [postReportStyle('/api/ai-dashboard/style', style)];
  try {
    const targets = syncReportStyleTargets?.() ?? {};
    if (targets.htmlReport) {
      requests.push(postReportStyle('/api/ai-html-dashboard/style', style));
    }
    if (targets.visualReport) {
      requests.push(postReportStyle('/api/ai-visual-data-report/style', style));
    }
  } catch {
    // 读共享槽位失败时仍保留本插件的样式上报。
  }
  await Promise.all(requests);
}

/**
 * 聊天输入框里的「动态看板」入口：打开与模型选择同款的浮层菜单，
 * 在菜单中配置知识库与报告样式。
 */
export function DynamicReportControl({
  t,
  sessionId,
  useDocumentPortal,
  syncReportStyleTargets,
}: DynamicReportControlProps) {
  const sid = sessionId?.trim() || 'default';
  const storageKey = `${KNOWLEDGE_BASE_STORAGE_PREFIX}${sid}`;
  const initialRepos = getCachedSemanticRepos();
  const [repos, setRepos] = useState<SemanticRepo[]>(initialRepos ?? []);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => readStoredRepoIds(storageKey));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'login'>(
    initialRepos !== undefined ? 'ready' : 'loading',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<DynamicReportPane>('root');
  const [style, setStyle] = useState<string>(readStoredReportStyle);
  const [menuBox, setMenuBox] = useState<MenuBox>();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const groupsRef = useRef<HTMLDivElement>(null);
  const hasSnapshotRef = useRef(initialRepos !== undefined);
  const menuId = `dsh-dynamic-report-${useId().replace(/[^\w-]/g, '')}`;
  const Portal = useDocumentPortal?.();
  const entryRequest = useSyncExternalStore(
    subscribeKnowledgeEntryRequests,
    getKnowledgeEntryRequest,
    getKnowledgeEntryRequest,
  );
  const entryToken = entryRequest?.token;

  useEffect(() => {
    if (entryToken === undefined) return;
    setReloadKey((value) => value + 1);
  }, [entryToken]);

  useEffect(() => {
    void reportStyleToHost(style, syncReportStyleTargets);
  }, [style, syncReportStyleTargets]);

  useEffect(() => {
    const reloadIfStale = () => {
      if (!isSemanticRepoCacheFresh()) setReloadKey((value) => value + 1);
    };
    const onFocus = reloadIfStale;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reloadIfStale();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const [reposResponse, bindingResponse] = await Promise.all([
          fetchWithRetry('/api/ai-dashboard/skills/repos?repoType=all&pageNo=1&pageSize=500', {
            signal: controller.signal,
          }),
          fetchWithRetry(`/api/ai-dashboard/knowledge-base?sessionId=${encodeURIComponent(sid)}`, {
            signal: controller.signal,
          }),
        ]);
        if (!reposResponse.ok) {
          const code = await knowledgeErrorCode(reposResponse);
          if (isKnowledgeAuthFailure(reposResponse, code)) {
            if (controller.signal.aborted) return;
            setStatus('login');
            setError('');
            return;
          }
          throw new Error(`HTTP ${reposResponse.status}`);
        }
        const reposPayload = await reposResponse.json().catch(() => null) as { data?: unknown } | null;
        const list = normalizeRepoList(reposPayload?.data ?? {}).items;
        const pendingEntry = getKnowledgeEntryRequest();
        if (pendingEntry && list.some((repo) => repo.repoId === pendingEntry.repoId)) {
          if (controller.signal.aborted) return;
          cacheSemanticRepos(list, { preserveFreshDataPlaza: true });
          hasSnapshotRef.current = true;
          setRepos(list);
          setStatus('ready');
          setError('');
          clearKnowledgeEntryRequest(pendingEntry.token);
          void save([pendingEntry.repoId]);
          return;
        }
        if (pendingEntry) clearKnowledgeEntryRequest(pendingEntry.token);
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
            void fetchWithRetry('/api/ai-dashboard/knowledge-base', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId: sid, repoIds: valid }),
            }).catch(() => undefined);
          }
        }
        if (controller.signal.aborted) return;
        const valid = stored.filter((id) => list.some((repo) => repo.repoId === id));
        cacheSemanticRepos(list, { preserveFreshDataPlaza: true });
        hasSnapshotRef.current = true;
        setRepos(list);
        setSelectedIds(valid);
        setStatus('ready');
        setError('');
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (hasSnapshotRef.current) return;
        setStatus('error');
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    if (!hasSnapshotRef.current) setStatus('loading');
    setError('');
    void load();
    return () => controller.abort();
  }, [sid, reloadKey, storageKey]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: Event): void => {
      const target = event.target as Node;
      if (wrapperRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setPane('root');
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const update = (): void => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const width = Math.max(180, Math.min(360, window.innerWidth - 24));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const bottom = Math.max(12, window.innerHeight - rect.top + 8);
      const maxHeight = Math.max(80, Math.min(380, rect.top - 20));
      setMenuBox((current) => {
        if (current
          && current.left === left
          && current.bottom === bottom
          && current.width === width
          && current.maxHeight === maxHeight) return current;
        return { left, bottom, width, maxHeight };
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.focus();
  }, [open, pane]);

  useEffect(() => {
    if (!open || pane !== 'knowledge' || status !== 'ready') return undefined;
    const viewport = groupsRef.current;
    if (!viewport) return undefined;
    return observeStickyMenuGroups(viewport);
  }, [open, pane, status, repos]);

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
      const response = await fetchWithRetry('/api/ai-dashboard/knowledge-base', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, repoIds: next }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          setStatus('login');
          setError('');
          return;
        }
        throw new Error(`HTTP ${response.status}`);
      }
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

  function chooseStyle(next: string): void {
    const normalized = normalizeReportStyle(next);
    setStyle(normalized);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(REPORT_STYLE_STORAGE_KEY, normalized);
    } catch {
      // 忽略本地存储失败。
    }
    closeMenu(true);
  }

  function closeMenu(refocus = false): void {
    setOpen(false);
    setPane('root');
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function goToLogin(): void {
    closeMenu(false);
    openLoginEntry();
  }

  // 浮层通过 useDocumentPortal 挂到 document.body，键盘事件不依赖 portal 的 React 冒泡路径。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!open) {
        if (event.key === 'ArrowDown' && document.activeElement === triggerRef.current) {
          event.preventDefault();
          setPane('root');
          setOpen(true);
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (pane !== 'root') setPane('root');
        else closeMenu(true);
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
      if (items.length === 0) return;
      event.preventDefault();
      const current = document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = current === -1
        ? (delta === 1 ? 0 : items.length - 1)
        : (current + delta + items.length) % items.length;
      items[next]?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, pane]);

  const selectedNames = repos
    .filter((repo) => selectedIds.includes(repo.repoId))
    .map((repo) => repo.name);
  const knowledgeSummary = status === 'loading'
    ? t('kbLoading')
    : status === 'login'
      ? t('kbLoginRequired')
      : status === 'error'
        ? t('kbLoadError')
        : selectedNames.length === 0
          ? t('kbNone')
          : selectedNames.length === 1
            ? selectedNames[0]
            : t('kbSelectedCount', { count: selectedNames.length });
  const currentStyleLabel = t(style || 'styleDefault');
  const triggerSummary = `${knowledgeSummary} · ${currentStyleLabel}`;
  const myRepos = repos.filter((repo) => repo.repoType !== 'install');
  const marketRepos = repos.filter((repo) => repo.repoType === 'install');
  const knowledgeGroups = [
    ...(myRepos.length > 0 ? [{ key: 'user', label: t('repoTypeUser'), items: myRepos }] : []),
    ...(marketRepos.length > 0 ? [{ key: 'install', label: t('repoTypeInstall'), items: marketRepos }] : []),
  ];
  const styleChoices = [
    { id: '', label: t('styleDefault') },
    ...REPORT_STYLES.map((item) => ({ id: item.id as string, label: t(item.id) })),
  ];

  const menu = (
    <MenuSurface
      ref={menuRef}
      id={menuId}
      tabIndex={-1}
      role="menu"
      aria-label={t('dynamicReportMenuAria')}
      aria-busy={status === 'loading' || saving}
      style={{
        position: 'fixed',
        left: menuBox?.left ?? 0,
        bottom: menuBox?.bottom ?? 0,
        width: menuBox?.width ?? 320,
        maxHeight: menuBox?.maxHeight ?? 360,
        visibility: menuBox ? 'visible' : 'hidden',
        zIndex: 1100,
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        padding: 4,
        overflow: 'hidden',
        border: '1px solid var(--dsw-alias-border-l2)',
        boxShadow: 'var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.18))',
        color: 'var(--dsw-alias-label-primary, #1f2329)',
      }}
    >
      {pane === 'root' && (
        <>
          <button
            type="button"
            role="menuitem"
            className="dsh-dynamic-report-row"
            onClick={() => {
              if (status === 'login') goToLogin();
              else setPane('knowledge');
            }}
          >
            <span className="dsh-dynamic-report-label">{t('kbLabel')}</span>
            <span className="dsh-dynamic-report-value">{knowledgeSummary}</span>
            <IconChevronRightOutlineRegular className="dsh-dynamic-report-chevron" size={14} />
          </button>
          <button
            type="button"
            role="menuitem"
            className="dsh-dynamic-report-row"
            onClick={() => setPane('style')}
          >
            <span className="dsh-dynamic-report-label">{t('styleLabel')}</span>
            <span className="dsh-dynamic-report-value">{currentStyleLabel}</span>
            <IconChevronRightOutlineRegular className="dsh-dynamic-report-chevron" size={14} />
          </button>
        </>
      )}

      {pane === 'knowledge' && (
        <>
          <button
            type="button"
            role="menuitem"
            className="dsh-dynamic-report-row"
            onClick={() => setPane('root')}
          >
            <IconChevronLeftOutlineRegular className="dsh-dynamic-report-chevron" size={14} />
            <span>{t('dynamicReportBack')}</span>
          </button>
          <div className="dsh-dynamic-report-heading">{t('kbLabel')}</div>
          {status === 'loading' && (
            <div className="dsh-dynamic-report-status">{t('kbLoading')}</div>
          )}
          {status === 'login' && (
            <div className="dsh-dynamic-report-notice">
              <div>{t('kbLoginRequired')}</div>
              <div><button type="button" className="dsh-dynamic-report-primary" onClick={goToLogin}>{t('goLogin')}</button></div>
            </div>
          )}
          {status === 'error' && (
            <div className="dsh-dynamic-report-notice">
              <div className="dsh-dynamic-report-error">{t('kbLoadError')}{error ? `\n${error}` : ''}</div>
              <div><button type="button" className="dsh-dynamic-report-primary" onClick={() => setReloadKey((value) => value + 1)}>{t('commonRetry')}</button></div>
            </div>
          )}
          {status === 'ready' && (
            <>
              <div className="dsh-dynamic-report-hint">{t('kbMultiHint')}</div>
              {error && (
                <div className="dsh-dynamic-report-status dsh-dynamic-report-error">
                  {t('dynamicReportSaveError', { message: error })}
                </div>
              )}
              {repos.length === 0 ? (
                <div className="dsh-dynamic-report-status">{t('kbNoLibrary')}</div>
              ) : (
                <div ref={groupsRef} className="dsh-dynamic-report-scroll">
                  {knowledgeGroups.map((group) => (
                    <MenuGroup key={group.key} label={group.label}>
                      {group.items.map((repo) => {
                        const checked = selectedIds.includes(repo.repoId);
                        return (
                          <button
                            key={repo.repoId}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={checked}
                            className="dsh-dynamic-report-row"
                            disabled={saving}
                            onClick={() => toggle(repo.repoId)}
                          >
                            <span className="dsh-dynamic-report-name">{repo.name}</span>
                            <span className="dsh-dynamic-report-check" aria-hidden="true">
                              {checked ? <IconCheckOutlineRegular size={14} /> : null}
                            </span>
                          </button>
                        );
                      })}
                    </MenuGroup>
                  ))}
                </div>
              )}
              {selectedIds.length > 0 && (
                <div className="dsh-dynamic-report-footer">
                  <button
                    type="button"
                    className="dsh-dynamic-report-link"
                    disabled={saving}
                    onClick={() => { void save([]); }}
                  >
                    {t('kbClearSelection')}
                  </button>
                  <button type="button" className="dsh-dynamic-report-primary" onClick={() => closeMenu(true)}>
                    {t('dynamicReportDone')}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {pane === 'style' && (
        <>
          <button
            type="button"
            role="menuitem"
            className="dsh-dynamic-report-row"
            onClick={() => setPane('root')}
          >
            <IconChevronLeftOutlineRegular className="dsh-dynamic-report-chevron" size={14} />
            <span>{t('dynamicReportBack')}</span>
          </button>
          <div className="dsh-dynamic-report-heading">{t('styleLabel')}</div>
          <div className="dsh-dynamic-report-hint">{t('styleSelectHint')}</div>
          <div className="dsh-dynamic-report-scroll">
            {styleChoices.map((item) => {
              const selected = style === item.id;
              return (
                <button
                  key={item.id || 'default'}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className="dsh-dynamic-report-row"
                  onClick={() => chooseStyle(item.id)}
                >
                  <span className="dsh-dynamic-report-name">{item.label}</span>
                  <span className="dsh-dynamic-report-check" aria-hidden="true">
                    {selected ? <IconCheckOutlineRegular size={14} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </MenuSurface>
  );

  return (
    <div
      ref={wrapperRef}
      data-ai-dynamic-report=""
      style={{
        position: 'relative',
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: 'calc(var(--dsh-composer-card-max-width, 912px) + 2 * var(--dsh-composer-side-clearance, 16px))',
        margin: '0 auto',
        padding: '0 var(--dsh-composer-side-clearance, 16px)',
      }}
    >
      <style>{DYNAMIC_REPORT_STYLES}</style>
      <button
        ref={triggerRef}
        type="button"
        aria-label={t('dynamicReportTriggerAria', { summary: triggerSummary })}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={triggerSummary}
        onClick={() => {
          if (open) closeMenu(false);
          else {
            setPane('root');
            setOpen(true);
          }
        }}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          maxWidth: 380,
          height: 24,
          padding: '0 8px',
          borderRadius: 999,
          border: '0.5px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-secondary, #5c6572)',
          fontSize: 12,
          lineHeight: '20px',
          whiteSpace: 'nowrap',
          cursor: 'pointer',
          fontFamily: 'inherit',
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="4" width="17" height="16" rx="3" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 15v-3M12 15V9M16 15v-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span style={{ flex: 'none' }}>{t('dynamicReportLabel')}</span>
        <span style={{
          flex: '0 1 auto',
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          color: 'var(--dsw-alias-label-primary, #1f2329)',
        }}>{triggerSummary}</span>
        <span className="dsh-dynamic-report-chevron" style={{
          display: 'inline-flex', transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 120ms ease',
        }}>
          <IconChevronDownOutlineRegular size={12} />
        </span>
      </button>
      {open && (Portal ? <Portal>{menu}</Portal> : menu)}
    </div>
  );
}

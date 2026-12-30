/** 插件界面入口设置：保存在当前浏览器的 localStorage 中。 */
export const DASHBOARD_UI_SETTINGS_KEY = 'ai-dashboard.ui-settings.v1';

export interface DashboardUiSettings {
  /** 左侧边栏「数据语义库」入口。 */
  sidebarSemantic: boolean;
  /** 左侧边栏「看板」入口。 */
  sidebarDynamic: boolean;
  /** 聊天输入框「动态报告」入口（内部配置知识库与报告样式）。 */
  composerDynamicReport: boolean;
}

export const DEFAULT_DASHBOARD_UI_SETTINGS: DashboardUiSettings = {
  sidebarSemantic: true,
  sidebarDynamic: true,
  composerDynamicReport: true,
};

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** 校验外部存储中的设置：非布尔或缺失字段回落到默认显示。 */
export function normalizeDashboardUiSettings(value: unknown): DashboardUiSettings {
  const record = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  // 曾短暂使用过单一 sidebarWorkbench 开关；升级回两个入口时用它作为缺省值。
  const legacySidebarVisible = booleanOr(record.sidebarWorkbench, true);
  // 旧版本把知识库与报告样式拆成两个开关；合并后只要其中一个被关闭，就保留“隐藏入口”的意图。
  const legacyComposer = booleanOr(record.composerKnowledgeBase, true)
    && booleanOr(record.composerReportStyle, true);
  return {
    sidebarSemantic: booleanOr(record.sidebarSemantic, legacySidebarVisible),
    sidebarDynamic: booleanOr(record.sidebarDynamic, legacySidebarVisible),
    composerDynamicReport: booleanOr(
      record.composerDynamicReport,
      legacyComposer,
    ),
  };
}

export function parseDashboardUiSettings(raw: string | null): DashboardUiSettings {
  if (!raw) return normalizeDashboardUiSettings(undefined);
  try {
    return normalizeDashboardUiSettings(JSON.parse(raw));
  } catch {
    return normalizeDashboardUiSettings(undefined);
  }
}

let cached: DashboardUiSettings | undefined;
const listeners = new Set<() => void>();

function readSettings(): DashboardUiSettings {
  if (cached) return cached;
  let raw: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') raw = localStorage.getItem(DASHBOARD_UI_SETTINGS_KEY);
  } catch {
    raw = null;
  }
  cached = parseDashboardUiSettings(raw);
  return cached;
}

/** React useSyncExternalStore 订阅：返回对象只在设置变化时替换。 */
export function getDashboardUiSettings(): DashboardUiSettings {
  return readSettings();
}

export function subscribeDashboardUiSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function updateDashboardUiSettings(patch: Partial<DashboardUiSettings>): DashboardUiSettings {
  const next = normalizeDashboardUiSettings({ ...readSettings(), ...patch });
  cached = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DASHBOARD_UI_SETTINGS_KEY, JSON.stringify(next));
    }
  } catch {
    // localStorage 不可用时仍更新当前页面内存状态。
  }
  notify();
  return next;
}

export function resetDashboardUiSettings(): DashboardUiSettings {
  return updateDashboardUiSettings(DEFAULT_DASHBOARD_UI_SETTINGS);
}

/** 其他标签页修改设置后重新读取并通知当前页面的插槽同步。 */
export function reloadDashboardUiSettings(): DashboardUiSettings {
  cached = undefined;
  const next = readSettings();
  notify();
  return next;
}

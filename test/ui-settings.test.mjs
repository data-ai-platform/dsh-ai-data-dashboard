import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DASHBOARD_UI_SETTINGS_KEY,
  DEFAULT_DASHBOARD_UI_SETTINGS,
  getDashboardUiSettings,
  normalizeDashboardUiSettings,
  parseDashboardUiSettings,
  reloadDashboardUiSettings,
  subscribeDashboardUiSettings,
  updateDashboardUiSettings,
} from '../src/ui-settings.ts';

test('界面入口设置：缺省全部显示，缺失或损坏字段回落到默认值', () => {
  assert.deepEqual(normalizeDashboardUiSettings(undefined), DEFAULT_DASHBOARD_UI_SETTINGS);
  assert.deepEqual(parseDashboardUiSettings(null), DEFAULT_DASHBOARD_UI_SETTINGS);
  assert.deepEqual(parseDashboardUiSettings('{broken'), DEFAULT_DASHBOARD_UI_SETTINGS);
  assert.deepEqual(parseDashboardUiSettings('null'), DEFAULT_DASHBOARD_UI_SETTINGS);
  assert.deepEqual(parseDashboardUiSettings('[]'), DEFAULT_DASHBOARD_UI_SETTINGS);

  assert.deepEqual(
    parseDashboardUiSettings(JSON.stringify({ sidebarSemantic: false })),
    { ...DEFAULT_DASHBOARD_UI_SETTINGS, sidebarSemantic: false },
  );
  assert.deepEqual(
    normalizeDashboardUiSettings({
      sidebarSemantic: 'no',
      sidebarDynamic: 0,
      unknown: false,
    }),
    DEFAULT_DASHBOARD_UI_SETTINGS,
  );
  assert.deepEqual(
    normalizeDashboardUiSettings({ composerDynamicReport: false }),
    { ...DEFAULT_DASHBOARD_UI_SETTINGS, composerDynamicReport: false },
  );
  // 旧版本把知识库与报告样式拆成两个开关：任一关闭都迁移成隐藏合并后的入口。
  assert.deepEqual(
    normalizeDashboardUiSettings({ composerKnowledgeBase: false, composerReportStyle: true }),
    { ...DEFAULT_DASHBOARD_UI_SETTINGS, composerDynamicReport: false },
  );
  // 临时使用过的单一 sidebarWorkbench 开关：作为两个入口开关的缺省值。
  assert.deepEqual(
    normalizeDashboardUiSettings({ sidebarWorkbench: false }),
    { ...DEFAULT_DASHBOARD_UI_SETTINGS, sidebarSemantic: false, sidebarDynamic: false },
  );
});

test('界面入口设置：变化即时通知并持久化到当前浏览器', () => {
  const previous = globalThis.localStorage;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
    removeItem: (key) => { storage.delete(key); },
  };
  let unsubscribe = () => {};
  try {
    reloadDashboardUiSettings();
    assert.deepEqual(getDashboardUiSettings(), DEFAULT_DASHBOARD_UI_SETTINGS);

    let calls = 0;
    unsubscribe = subscribeDashboardUiSettings(() => { calls += 1; });
    updateDashboardUiSettings({ sidebarSemantic: false, composerDynamicReport: false });
    assert.equal(calls, 1);
    assert.deepEqual(getDashboardUiSettings(), {
      ...DEFAULT_DASHBOARD_UI_SETTINGS,
      sidebarSemantic: false,
      composerDynamicReport: false,
    });
    assert.deepEqual(
      JSON.parse(storage.get(DASHBOARD_UI_SETTINGS_KEY)),
      getDashboardUiSettings(),
    );

    reloadDashboardUiSettings();
    assert.deepEqual(getDashboardUiSettings().sidebarSemantic, false);
  } finally {
    unsubscribe();
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
    reloadDashboardUiSettings();
  }
});

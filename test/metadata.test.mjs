import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function readJson(path) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

test('插件包名为 dsh-ai-data-dashboard，并与 patch 和客户端模块 ID 一致', () => {
  const manifest = readJson('package.json');
  assert.equal(manifest.name, 'dsh-ai-data-dashboard');
  assert.equal(manifest.version, '1.3.18');
  const lock = readJson('package-lock.json');
  assert.equal(lock.name, 'dsh-ai-data-dashboard');
  assert.equal(lock.packages[''].name, 'dsh-ai-data-dashboard');
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  assert.match(
    readFileSync(join(root, 'cordis.patch.yml'), 'utf8'),
    /name:\s*'dsh-ai-data-dashboard'/,
  );
  assert.match(
    readFileSync(join(root, 'tsdown.config.ts'), 'utf8'),
    /PLUGIN_ID = 'dsh-ai-data-dashboard'/,
  );
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.match(source, /plugins\.bundle\.config', key: 'dsh-ai-data-dashboard'/);
  assert.match(source, /plugins\.bundle\.activation', key: 'dsh-ai-data-dashboard'/);
});

test('插件市场图标：package.json icon 指向文稿中的 axirow-icon.png 副本', () => {
  const manifest = readJson('package.json');
  assert.equal(manifest.icon, 'assets/axirow-icon.png');
  assert.ok(manifest.files.includes('assets'));
  const icon = readFileSync(join(root, manifest.icon));
  assert.ok(icon.byteLength > 0 && icon.byteLength <= 256 * 1024);
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test('插件介绍：locale meta、详情文档与动图齐全', () => {
  const manifest = readJson('package.json');
  assert.equal(manifest.files.includes('locale'), true);
  assert.equal(manifest.files.includes('docs'), true);
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json');
  assert.match(manifest.description, /HTML/);
  assert.doesNotMatch(manifest.description, /PPT|插画/);
  assert.equal(manifest.description, readJson('locale/zh.json').meta.description);
  assert.deepEqual(manifest.dshx.contributes.tools, [
    'html_dashboard_set_token', 'html_dashboard_oauth_login', 'html_dashboard_oauth_login_wait', 'html_dashboard_generate', 'html_dashboard_poll', 'html_dashboard_fetch_artifact',
    'semantic_repo_list', 'semantic_repo_detail', 'semantic_repo_create', 'semantic_repo_update', 'semantic_repo_delete',
    'data_connection_engines', 'data_connection_list', 'data_connection_detail', 'data_connection_create', 'data_connection_update', 'data_connection_delete', 'data_connection_verify',
    'data_database_list', 'data_table_list',
    'knowledge_item_list',
    'knowledge_item_create',
  ]);
  assert.deepEqual(manifest.dshx.contributes.skills, ['ai-data-dashboard']);

  const detailImage = { zh: 'previews/domery-gallery-zh.webp', en: 'previews/domery-gallery-en.webp' };
  for (const [locale, detail] of [['zh', 'docs/DETAIL.zh.md'], ['en', 'docs/DETAIL.md']]) {
    const meta = readJson(`locale/${locale}.json`).meta;
    assert.equal(typeof meta.title, 'string');
    assert.match(meta.title, /看板|Dashboard/);
    assert.equal(typeof meta.description, 'string');
    assert.match(meta.description, /HTML/);
    assert.doesNotMatch(meta.description, /PPT|插画|illustrated/i);
    assert.equal(meta.detail, detail);
    assert.equal(existsSync(join(root, meta.detail)), true);

    const lines = readFileSync(join(root, meta.detail), 'utf8')
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== '');
    assert.equal(lines.length, 1);
    const match = /^!\[(.+)\]\((.+)\)$/u.exec(lines[0]);
    assert.ok(match, `${meta.detail} 应该只有一行 Markdown 图片`);
    assert.ok(match[1].trim().length > 0);
    assert.equal(match[2], detailImage[locale]);
  }

  for (const file of ['docs/previews/domery-gallery-en.webp', 'docs/previews/domery-gallery-zh.webp']) {
    const webp = readFileSync(join(root, file));
    assert.equal(webp.subarray(0, 4).toString(), 'RIFF');
    assert.equal(webp.subarray(8, 12).toString(), 'WEBP');
    assert.equal(webp[20], 0x2f, 'expected VP8L lossless image');
    const bits = webp.readUInt32LE(21);
    assert.equal((bits & 0x3fff) + 1, 1900);
    assert.equal(((bits >> 14) & 0x3fff) + 1, 1078);
    assert.ok(webp.length <= 1024 * 1024, 'detail image should stay within the 1 MiB recommendation');
  }
  assert.equal(existsSync(join(root, 'docs/preview.svg')), false);
});

test('客户端只用 DSH 主题 token，保证深色模式可用', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  for (const legacy of ['--dsw-alias-fill-l1', '--dsw-alias-fill-l2', '--dsw-alias-border-l3', '--dsw-alias-link', '--dsw-alias-label-tertiary', '--dsw-alias-label-danger']) {
    assert.equal(source.includes(legacy), false, `不要使用不存在的 token ${legacy}`);
  }
  for (const token of ['--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-alias-border-l1', '--dsw-alias-border-l2', '--dsw-alias-label-primary', '--dsw-alias-brand-primary']) {
    assert.ok(source.includes(token), `应使用主题 token ${token}`);
  }
});

test('国际化字典：zh / en 键一致且登录状态、卡片文案齐全', () => {
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  assert.equal(Object.keys(zh).length > 50, true);
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const [key, value] of Object.entries(zh)) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.length > 0, key);
    assert.equal(typeof en[key], 'string', key);
    assert.ok(en[key].length > 0, key);
  }
  for (const key of [
    'loginSignedIn',
    'loginSignedOut',
    'loginSignIn',
    'loginReauthorize',
    'loginOpenAuthorize',
    'oauthPending',
    'titlePoll',
    'artifactTypeHtml',
    'toolMakeHtml',
    'toolFetchArtifact',
    'viewOnPlatform',
  ]) {
    assert.equal(typeof zh[key], 'string', key);
    assert.equal(typeof en[key], 'string', key);
  }
  assert.match(zh.titlePoll, /\{status\}/);
  assert.match(en.titlePoll, /\{status\}/);
  assert.equal(zh.pollFailed, '任务失败');
  assert.equal(en.pollFailed, 'Task failed');
  for (const removed of [
    'titleRepos', 'titleAskNew', 'titleAskFollowup', 'titleFiles', 'titleUpload', 'titleDatasource',
    'groupUser', 'groupShared', 'groupMarket', 'toolListRepos', 'toolAsk', 'toolMakePpt',
    'toolMakeIllustrationReport', 'toolWorkspaceFiles', 'toolUpload', 'toolDatasource',
    'viewKnowledgeBase',
  ]) {
    assert.equal(removed in zh, false, `中文词典不应再包含 ${removed}`);
    assert.equal(removed in en, false, `英文词典不应再包含 ${removed}`);
  }
});

test('客户端只注册 HTML 生成相关工具视图，不再有知识库列表 / PPT / 插画界面', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  for (const removed of [
    'list_repos', 'make_ppt', 'make_illustration_report', 'workspace_files',
    'domery-repos', 'domery-ask', 'domery-files', 'domery-upload', 'domery-datasource',
    'LIST_TAB_ID', 'openList', 'handleDomeryArtifactPreviewApi',
  ]) {
    assert.equal(source.includes(removed), false, `客户端不应再包含 ${removed}`);
  }
  for (const kept of ['html_dashboard_set_token', 'html_dashboard_oauth_login', 'html_dashboard_oauth_login_wait', 'html_dashboard_generate', 'html_dashboard_poll', 'html_dashboard_fetch_artifact']) {
    assert.ok(source.includes(`key: '${kept}'`), `客户端应保留 ${kept} 的工具视图`);
  }
  assert.match(
    source,
    /name: 'tool\.call\.toolview', key: view\.key, locale: LOCALE_NAMESPACE, priority: -1/,
    '工具视图必须用更低 priority 覆盖 ai-visual-data-report 的同名 key',
  );
  assert.match(
    source,
    /const ARTIFACT_TAB_KIND = 'ai-dashboard-artifact-preview'/,
    '侧边栏 tab kind 必须与旧插件 domery-artifact-preview 区分',
  );
  assert.equal(source.includes("'domery-artifact-preview'"), false);
  assert.match(source, /const SEMANTIC_PANEL_ID = 'ai-dashboard-semantic'/);
  assert.match(source, /const DYNAMIC_PANEL_ID = 'ai-dashboard-dynamic'/);
  assert.match(source, /const DASHBOARD_HTML_REPORT_SLOT = 'ai-dashboard\.dashboards\.html-report'/);
  assert.match(source, /const DASHBOARD_VISUAL_REPORT_SLOT = 'ai-dashboard\.dashboards\.visual-report'/);
  assert.match(source, /const DASHBOARD_SHARED_STYLE_SLOT = 'ai-dashboard\.dashboards\.shared-style'/);
  assert.equal((source.match(/name: 'main'/g) ?? []).length, 2, '保留数据语义库与看板两个主面板');
  assert.match(source, /name: 'main', key: SEMANTIC_PANEL_ID/, '必须注册数据语义库主面板');
  assert.match(source, /name: 'main',\s*key: DYNAMIC_PANEL_ID/, '必须注册看板主面板');
  assert.equal((source.match(/id: SEMANTIC_PANEL_ID/g) ?? []).length, 1, '必须保留数据语义库侧边栏入口');
  assert.equal((source.match(/id: DYNAMIC_PANEL_ID/g) ?? []).length, 1, '必须保留看板侧边栏入口');
  assert.match(source, /\[DASHBOARD_HTML_REPORT_SLOT\]: \{ kind: 'single', scope: 'root' \}/, '看板面板必须声明 HTML 报告子槽位');
  assert.match(source, /\[DASHBOARD_VISUAL_REPORT_SLOT\]: \{ kind: 'single', scope: 'root' \}/, '看板面板必须声明视觉报告产物子槽位');
  assert.match(source, /\[DASHBOARD_SHARED_STYLE_SLOT\]: \{ kind: 'single', scope: 'root' \}/, '看板面板必须声明共享样式能力槽位');
  assert.match(source, /ARTIFACT_API_BASES[\s\S]*?html-report[\s\S]*?visual-report/, '看板产物必须聚合三个报告来源');
  assert.match(source, /const ARTIFACT_TYPE_TABS[^=]*= \[[\s\S]*?'html'[\s\S]*?'ppt'[\s\S]*?'illustration'/, '看板页签必须按 HTML / PPT / 插画报告排序');
  assert.match(source, /function artifactTypeFromName[\s\S]*?\.pptx[\s\S]*?\.png[\s\S]*?return 'html'/, '旧记录缺少类型时应按文件扩展名兜底');
  assert.match(source, /function ArtifactsPanelIcon[\s\S]*?<svg[\s\S]*?<\/svg>/, '看板入口必须有图标');
  assert.match(source, /function SemanticPanelIcon[\s\S]*?<svg[\s\S]*?<\/svg>/, '数据语义库入口必须有图标');
});

test('国际化字典包含两个侧边栏入口与产物类型页签的文案', () => {
  for (const locale of ['zh', 'en']) {
    const messages = readJson(`locale/${locale}.json`).messages;
    for (const key of [
      'semanticPanelLabel', 'dynamicPanelLabel', 'artifactTypeTabsAria', 'artifactTypePpt', 'artifactTypeHtml', 'artifactTypeIllustration',
      'artifactsRefresh', 'artifactsLoading', 'artifactsEmpty',
      'artifactsEmptyForType', 'artifactsLoadError', 'artifactsRemove', 'artifactsTabOverview',
      'previewLoading', 'previewUnavailable', 'previewSlidesFailed', 'previewSlideAlt',
    ]) {
      assert.equal(typeof messages[key], 'string', `${locale}.${key}`);
      assert.ok(messages[key].length > 0, `${locale}.${key}`);
    }
  }
  const zh = readJson('locale/zh.json').messages;
  assert.equal(zh.semanticPanelLabel, '数据语义库');
  assert.equal(zh.dynamicPanelLabel, '看板');
  assert.equal(zh.artifactTypePpt, 'PPT');
  assert.equal(zh.artifactTypeHtml, 'HTML');
  assert.equal(zh.artifactTypeIllustration, '插画报告');
  assert.equal(zh.workbenchPanelLabel, undefined);
  assert.equal(zh.artifactsTabOverview, '总览');
  // 左侧面板顶部是「总览 + 每个产物一个 tab」，点开 tab / 预览都在面板内就地加载 iframe，不切换主面板。
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const previewBody = /const openPreview = \(target: ArtifactPreviewTarget\) => \{([\s\S]*?)\n  \};/.exec(source)?.[1] ?? '';
  assert.ok(previewBody.includes('sidebarRight.openResource'), '产物预览应继续打开右侧栏预览');
  assert.equal(previewBody.includes('selectPanel'), false, '左侧面板预览不应切换主面板');
  assert.match(source, /t\('artifactsTabOverview'\)/, '面板顶部必须有「总览」tab');
  assert.match(source, /setActiveTab\(artifactTabKey\(item\)\)/, '每个产物应有自己的 tab，点击直接预览');
  assert.match(source, /artifactTitle\(item\)/, '产物 tab 应使用可读报告名');
  assert.match(source, /<iframe/, '当前产物 tab 内应直接渲染 HTML iframe');
  assert.match(source, /ARTIFACT_TYPE_TABS\.map/, '看板页签必须按产物类型渲染');
  assert.match(source, /fetchSourceArtifacts/, '产物列表需聚合各来源接口');
  assert.equal(source.includes('DASHBOARD_SOURCE_TABS'), false, '看板不再按插件来源分 tab');
});

test('聊天框动态报告入口：合并知识库与报告样式，点开后像模型选择一样配置', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const report = readFileSync(join(root, 'src/client/dynamic-report.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  assert.match(source, /name: 'conversation\.input\.dock'/, '选择器必须注册到聊天框上方的 dock');
  assert.doesNotMatch(source, /conversation\.(?:input\.left|composer\.dock|hero\.options)/, '动态报告不再放在聊天框里或下方');
  assert.match(source, /id: 'ai-dashboard-dynamic-report'/);
  assert.match(source, /<DynamicReportControl \{\.\.\.props\} syncReportStyleTargets=\{getSharedReportStyleTargets\} \/>/);
  assert.match(source, /occupied\(DASHBOARD_HTML_REPORT_SLOT\)/, '必须按 HTML 报告共享槽位判断是否同步样式');
  assert.match(source, /occupied\(DASHBOARD_VISUAL_REPORT_SLOT\)/, '必须按视觉报告共享槽位判断是否同步样式');
  assert.doesNotMatch(source, /ai-dashboard-knowledge-base|ai-dashboard-report-style/);
  assert.doesNotMatch(source, /function ReportStyleSelect|function KnowledgeBaseSelect/);
  assert.match(report, /export function DynamicReportControl/);
  assert.match(report, /MenuSurface/);
  assert.match(report, /MenuGroup/);
  assert.match(report, /border: '1px solid var\(--dsw-alias-border-l2\)'/);
  assert.match(report, /boxShadow: 'var\(--dsw-elevation-prominent/);
  assert.match(report, /role="menuitemcheckbox"/);
  assert.match(report, /role="menuitemradio"/);
  assert.match(report, /REPORT_STYLES\.map/);
  assert.match(report, /\/api\/ai-dashboard\/style/);
  assert.match(report, /\/api\/ai-html-dashboard\/style/, '共存时看板菜单选择样式必须同步给 html-report Host');
  assert.match(report, /\/api\/ai-visual-data-report\/style/, '共存时看板菜单选择样式必须同步给 visual-report Host');
  assert.match(report, /syncReportStyleTargets\?\.\(\)/, '样式同步必须受共享槽位判断保护');
  assert.match(report, /targets\.visualReport/, '必须按视觉报告共享槽位控制样式同步');
  assert.match(report, /\/api\/ai-dashboard\/knowledge-base/);
  assert.match(report, /getCachedSemanticRepos\(\)/);
  assert.match(report, /cacheSemanticRepos\(list/);
  assert.match(report, /isSemanticRepoCacheFresh\(\)/);
  assert.match(report, /hasSnapshotRef/);
  assert.match(report, /data-conversation-scroll\]\:has\(\[data-ai-dynamic-report\]\) \[data-chat-turn-spacer\]/);
  assert.match(report, /not\(\:has\(\[data-chat-following-tail\]\)\) \[data-ai-dynamic-report\]\{display:none !important\}/);
  assert.doesNotMatch(report, /data-composer-dock/);
  assert.doesNotMatch(report, /variant === 'hero'/);
  assert.match(panel, /invalidateSemanticRepoCache\(\)/);
  assert.match(panel, /refreshSemanticRepoCache\(\)/);
  assert.match(source, /startSemanticRepoPreload\(\)/);
  assert.match(source, /ai-dashboard\.semantic-repo-preload/);
  const messages = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  for (const key of [
    'styleLabel', 'styleDefault', 'styleSelectHint',
    'kbLabel', 'kbNone', 'kbSelectHint', 'kbLoading', 'kbLoadError', 'kbLoginRequired',
    'kbSelectedCount', 'kbMultiHint', 'kbClearSelection', 'kbNoLibrary',
    'uiSettingsTitle', 'uiSettingsHint', 'uiSettingSidebarSemantic', 'uiSettingSidebarDynamic',
    'uiSettingComposerDynamicReport', 'uiSettingsReset', 'goLogin',
    'dynamicReportLabel', 'dynamicReportTriggerAria', 'dynamicReportMenuAria',
    'dynamicReportBack', 'dynamicReportDone', 'dynamicReportSaveError',
  ]) {
    assert.ok(messages[key], key);
    assert.ok(en[key], key);
  }
  assert.equal(messages.dynamicReportLabel, '看板');
  assert.equal(messages.kbLabel, '数据语义库');
  assert.equal(messages.kbNone, '未选择数据语义库');
  assert.equal(messages.dynamicReportTriggerAria, '看板：{summary}');
  assert.equal(en.dynamicReportLabel, 'Dashboard');
  for (const key of ['styleLabel', 'styleDefault', 'styleSelectHint']) assert.ok(en[key], key);
});

test('动态报告入口：未登录或登录失效时提示前往插件页登录', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const report = readFileSync(join(root, 'src/client/dynamic-report.tsx'), 'utf8');
  const authSource = readFileSync(join(root, 'src/knowledge-auth.ts'), 'utf8');
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  assert.equal(zh.kbLoginRequired, '请前往插件页面登录');
  assert.ok(en.kbLoginRequired);
  assert.match(report, /function DynamicReportControl/);
  assert.match(report, /status === 'login'/);
  assert.match(report, /setStatus\('login'\)/);
  assert.match(authSource, /response\.status === 401/);
  assert.match(authSource, /DOMERY_AUTH/);
  assert.match(report, /knowledgeErrorCode/);
  assert.match(report, /t\('kbLoginRequired'\)/);
  assert.match(report, /function goToLogin/);
  assert.match(report, /openLoginEntry\(\)/);
  assert.match(source, /pluginNavigation/);
  assert.match(source, /openBundle\('dsh-ai-data-dashboard'\)/);
});

test('插件详情页界面入口设置：可关闭左侧边栏与聊天输入框组件并即时生效', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.match(source, /function DashboardInterfaceSettings/);
  assert.match(source, /useSyncExternalStore/);
  assert.match(source, /name: 'plugins\.bundle\.config'/);
  assert.match(source, /<DashboardInterfaceSettings t=\{props\.t\}/);
  assert.match(source, /function syncOptionalSlot/);
  assert.match(source, /getDashboardUiSettings\(\)\.sidebarSemantic/);
  assert.match(source, /getDashboardUiSettings\(\)\.sidebarDynamic/);
  assert.equal(source.includes('sidebarWorkbench'), false);
  assert.match(source, /getDashboardUiSettings\(\)\.composerDynamicReport/);
  assert.match(source, /subscribeDashboardUiSettings\(sync\)/);
  assert.match(source, /DASHBOARD_UI_SETTINGS_KEY/);
});

test('会话内产物链接：插件客户端只捕获 axirow.ai 会话链接并打开动态看板产物', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.match(source, /parseDashboardDeepLinkTarget\(target\.href\)/);
  assert.match(source, /target\.closest\('\[data-ai-dashboard-external\]'\)\) return/);
  assert.ok((source.match(/data-ai-dashboard-external=""/g) ?? []).length >= 6);
  assert.match(source, /requestArtifactEntry\(deepLink\.artifact\)/);
  assert.match(source, /layout\.selectPanel\(DYNAMIC_PANEL_ID\)/);
  assert.match(source, /setArtifactType\(match\.artifactType\)/, '深链命中产物后应切换到对应产物类型');
  assert.match(source, /setActiveTab\(artifactTabKey\(match\)\)/, '深链命中产物后应选中对应产物');
  assert.match(source, /document\.addEventListener\('click', onClick, true\)/);
  assert.match(source, /document\.removeEventListener\('click', onClick, true\)/);
  assert.match(source, /clearArtifactEntryRequest\(pendingArtifact\.token\)/);
  assert.match(source, /subscribeArtifactEntryRequests/);
  assert.match(source, /pendingArtifact\.fileName === undefined \|\| item\.fileName === pendingArtifact\.fileName/);
});

test('语义库推荐问题：展示、刷新并点击开启新会话预填问题', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  for (const key of [
    'recommendedQuestionsButton', 'recommendedQuestionsCollapse', 'recommendedQuestionsTitle',
    'recommendedQuestionsHint', 'recommendedQuestionsLoading', 'recommendedQuestionsEmpty',
  ]) {
    assert.ok(zh[key], key);
    assert.ok(en[key], key);
  }
  assert.match(panel, /skillsQuery<unknown>\('recommended-queries'/);
  assert.match(panel, /normalizeRecommendedQuestionList/);
  assert.match(panel, /loadRecommendedQuestions\(repo\.repoId, recommendedState\.pageNo\)/);
  assert.match(panel, /onAskRecommended\(repo\.repoId, question\.name\)/);
  assert.match(source, /openConversationWithRecommendedQuestion = \(repoId: string, question: string\)/);
  assert.match(source, /const prompt = `\/ai-data-dashboard 请直接使用当前已选知识库[^`]*\$\{question\.trim\(\)\}`/);
  assert.match(source, /startSession\(undefined, \{ prompt, whenDraftExists: 'replace' \}\)/);
  assert.match(source, /onAskRecommended=\{openConversationWithRecommendedQuestion\}/);
  assert.match(source, /export const inject = \[[^\]]*'uiWorkspace'/);
  assert.equal((panel.match(/onAskRecommended && repo\.repoType === 'install'/g) ?? []).length, 2);
  assert.match(panel, /pageSize: 3/);
  assert.match(panel, /recommendedState\.items\.slice\(0, 3\)\.map/);
  assert.match(panel, /question\.description\.trim\(\) !== question\.name\.trim\(\)/);
});

test('已登录后账号栏和账号设置不再显示重新登录按钮', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  assert.match(panel, /\{state\?\.signedIn \? null : pending \? \(/);
  assert.match(source, /\{state\?\.signedIn \? null : pendingWithUrl \? \(/);
  assert.doesNotMatch(panel, /state\.signedIn \? t\('loginReauthorize'\)/);
  assert.doesNotMatch(source, /state\.signedIn\s*\?\s*t\('loginReauthorize'\)/);
});

test('语义库去对话快捷入口：跳转到会话并预选该语义库', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const report = readFileSync(join(root, 'src/client/dynamic-report.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  assert.equal(zh.repoGoConversation, '去对话');
  assert.ok(zh.repoGoConversationHint);
  assert.ok(en.repoGoConversation);
  assert.ok(en.repoGoConversationHint);
  assert.match(source, /const openConversationWithKnowledgeBase = \(repoId: string\)/);
  assert.match(source, /requestKnowledgeEntry\(repoId\)/);
  assert.match(source, /selectPanel\(null\)/);
  assert.match(report, /getKnowledgeEntryRequest\(\)/);
  assert.match(report, /clearKnowledgeEntryRequest\(pendingEntry\.token\)/);
  assert.match(report, /void save\(\[pendingEntry\.repoId\]\)/);
  assert.match(source, /onGoConversation=\{openConversationWithKnowledgeBase\}/);
  assert.match(source, /onGoConversation=\{onGoConversation\}/);
  assert.match(panel, /onGoConversation\?: \(repoId: string\) => void/);
  assert.match(panel, /onGoConversation\(repo\.repoId\)/);
  assert.match(panel, /t\('repoGoConversation'\)/);
  assert.match(panel, /t\('repoGoConversationHint'\)/);
  assert.match(panel, /data-ds-dark-theme/, '去对话按钮需要适配暗色主题');
  assert.match(panel, /dsw-alias-button-primary-dimmed/, '暗色下去对话按钮使用柔和的主按钮填充');
});

test('语义库与数据连接卡片操作区：去对话、详情等按钮统一固定在卡片底部左侧', () => {
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  assert.equal(
    (panel.match(/\.\.\.styles\.itemCard, display: 'flex', flexDirection: 'column', gap: 10/g) ?? []).length,
    2,
  );
  assert.equal(
    (panel.match(/\.\.\.styles\.actions, justifyContent: 'flex-start', width: '100%'/g) ?? []).length,
    2,
  );
});

test('未登录错误态统一带「去登录」入口', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  assert.equal(zh.goLogin, '去登录');
  assert.ok(en.goLogin);
  assert.match(source, /setLoginEntryOpener\(\(\) => openPluginLogin\(ctx\)\)/);
  assert.match(source, /<LoginEntryButton t=\{t\}/);
  assert.match(source, /<PlatformAccountBar t=\{t\} onlyWhenSignedOut \/>/);
  assert.match(panel, /export function LoginEntryButton/);
  assert.match(panel, /function ErrorNotice/);
  assert.match(panel, /function isLoginRequiredMessage/);
  assert.match(panel, /async function openPlatformLoginUrl\(\): Promise<boolean>/);
  assert.match(panel, /platformLoginApi\('start'\)/);
  assert.match(panel, /window\.open\(result\.authorizeUrl, '_blank', 'noopener,noreferrer'\)/);
  assert.match(panel, /void openPlatformLoginUrl\(\)\.then/);
  assert.doesNotMatch(panel, /openLoginEntry\(\)/);
  assert.match(panel, /onlyWhenSignedOut\?: boolean/);
  assert.match(panel, /<ErrorNotice error=\{repos\.error\}/);
  assert.match(panel, /<ErrorNotice error=\{connections\.error\}/);
  assert.match(panel, /<ErrorNotice error=\{knowledgeLibs\.error\}/);
  assert.match(panel, /<ErrorNotice error=\{knowledgeItems\.error\}/);
  assert.match(panel, /loginRequiredMessages/);
  assert.match(panel, /window\.dispatchEvent\(new Event\(PLATFORM_SIGNED_IN_EVENT\)\)/);
  assert.match(panel, /addEventListener\(PLATFORM_SIGNED_IN_EVENT, onSignedIn\)/);
  assert.match(source, /addEventListener\(PLATFORM_SIGNED_IN_EVENT, onSignedIn\)/);
});

test('报告风格文案：中文界面用中文名，英文界面用英文名', () => {
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  const pairs = [
    ['styleAcademicReport', '学术报告风', 'Academic Report'],
    ['styleBlackGoldBusiness', '黑金商务风', 'Black Gold Business'],
    ['styleDataDashboard', '数据看板风', 'Data Dashboard'],
    ['styleComic', '漫画风', 'Comic'],
    ['styleIvoryBusiness', '象牙白商务风', 'Ivory Business'],
    ['styleCyberpunk', '赛博朋克风', 'Cyberpunk'],
  ];
  for (const [id, zhLabel, enLabel] of pairs) {
    assert.equal(zh[id], zhLabel, id);
    assert.equal(en[id], enLabel, id);
  }
  const source = readFileSync(join(root, 'src/client/dynamic-report.tsx'), 'utf8');
  assert.match(source, /t\(item\.id\)/, '报告样式选项文案应跟随界面语言');
});

test('数据资产管理界面：四个页签、双语 CRUD 文案与 Skills 路由', () => {
  for (const locale of ['zh', 'en']) {
    const messages = readJson(`locale/${locale}.json`).messages;
    for (const key of [
      'tabRepos', 'tabConnections', 'tabKnowledge',
      'reposTitle', 'repoCreateButton', 'repoDeleteTitle',
      'connectionsTitle', 'connCreateButton', 'connTestButton',
      'knowledgeTitle', 'knowledgeLibraryLabel', 'knowledgeItemsTitle', 'knowledgeEmpty', 'repoViewItems',
      'knowledgeDetailTitle', 'knowledgeFieldsTitle', 'knowledgeFieldsEmpty',
      'knowledgeFieldName', 'knowledgeFieldType', 'knowledgeFieldDescription',
      'knowledgeRegisterButton', 'knowledgeUploadButton', 'knowledgeRegisterTitle', 'knowledgeUploadTitle',
      'knowledgeRegisterResultSummary', 'knowledgeUploadedNotice',
      'connExplorerExpand', 'connExplorerCollapse', 'connExplorerFields',
      'connExplorerFieldsEmpty', 'connExplorerCreate', 'connExplorerTargetRepo',
      'paginationPrev', 'paginationNext', 'commonDelete', 'commonSave',
    ]) {
      assert.equal(typeof messages[key], 'string', `${locale}.${key}`);
      assert.ok(messages[key].length > 0, `${locale}.${key}`);
    }
  }
  const client = readFileSync(join(root, 'src/client/index.tsx'), 'utf8')
    + readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  assert.match(client, /function SemanticAssetsPage/);
  assert.match(client, /function DashboardArtifactsPage/);
  assert.match(client, /<PlatformAccountBar/);
  assert.match(client, /<SkillsPanel/);
  assert.match(client, /id: 'repos', labelKey: 'tabRepos'/);
  assert.match(client, /id: 'connections', labelKey: 'tabConnections'/);
  assert.match(client, /id: 'knowledge', labelKey: 'tabKnowledge'/);
  assert.match(client, /role="tablist"/);
  assert.match(client, /aria-selected=\{artifactType === tab\.id\}/, '产物类型页签必须可切换');
  assert.match(client, /aria-selected=\{isActive\}/, '数据语义库内部三个页签必须保留');
  assert.match(client, /repo\.repoType !== 'install'/, '数据广场语义库应隐藏编辑/删除');
  assert.match(client, /knowledgeDetail\.fields\.map/, '知识项详情应展示字段信息');
  assert.match(client, /builtParams\[field\.key\] = value;/, '连接参数必须保留非 INT 字符串字段');
  assert.match(client, /validationFieldPattern/);
  assert.match(client, /function ConnectionExplorer/);
  assert.match(client, /function KnowledgeRegisterDialog/);
  assert.doesNotMatch(client, /repoIdLabel|knowledgeColId/, '语义库与知识项界面不应展示 ID 标签');
  assert.equal(client.includes('{repo.repoId}</span>'), false, '语义库列表不应展示 repoId');
  assert.equal(client.includes("{item.itemId || '—'}"), false, '知识项列表不应展示 itemId');
  assert.equal(client.includes('{detail.repo.repoId}</span>'), false, '语义库详情不应展示 repoId');
  assert.equal(client.includes("{knowledgeDetail.itemId || '—'}"), false, '知识项详情不应展示 itemId');
  assert.match(client, /\/api\/ai-dashboard\/skills\//);
  const host = readFileSync(join(root, 'src/index.ts'), 'utf8')
    + readFileSync(join(root, 'src/skills-tools.ts'), 'utf8');
  assert.match(host, /name: 'semantic_repo_list'/);
  assert.match(host, /name: 'data_connection_create'/);
  assert.match(host, /name: 'data_database_list'/);
  assert.match(host, /name: 'data_table_list'/);
  assert.match(host, /name: 'knowledge_item_list'/);
  assert.match(host, /name: 'knowledge_item_create'/);
});

test('数据广场语义库知识项只读：隐藏添加入口并展示只读提示', () => {
  const panel = readFileSync(join(root, 'src/client/skills-panel.tsx'), 'utf8');
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  assert.equal(typeof zh.knowledgeDataPlazaReadonly, 'string');
  assert.equal(typeof en.knowledgeDataPlazaReadonly, 'string');
  assert.match(panel, /selectedLib && selectedLib\.repoType !== 'install' && \(/);
  assert.match(panel, /knowledgeDataPlazaReadonly/);
  assert.match(panel, /selectedKnowledgeLib && selectedKnowledgeLib\.repoType !== 'install'/);
  assert.match(panel, /filter\(\(repo\) => repo\.repoType !== 'install'\)/);
});

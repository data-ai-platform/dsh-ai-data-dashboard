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
  const lock = readJson('package-lock.json');
  assert.equal(lock.name, 'dsh-ai-data-dashboard');
  assert.equal(lock.packages[''].name, 'dsh-ai-data-dashboard');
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
  assert.deepEqual(manifest.dshx.contributes.skills, ['data-report-html']);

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
  for (const removed of [
    'titleRepos', 'titleAskNew', 'titleAskFollowup', 'titleFiles', 'titleUpload', 'titleDatasource',
    'groupUser', 'groupShared', 'groupMarket', 'toolListRepos', 'toolAsk', 'toolMakePpt',
    'toolMakeIllustrationReport', 'toolWorkspaceFiles', 'toolUpload', 'toolDatasource',
    'artifactTypePpt', 'artifactTypeIllustration', 'viewKnowledgeBase',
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
  assert.match(source, /name: 'main', key: SEMANTIC_PANEL_ID/, '必须注册数据语义库主面板');
  assert.match(source, /name: 'main', key: DYNAMIC_PANEL_ID/, '必须注册动态看板主面板');
  assert.match(source, /id: SEMANTIC_PANEL_ID/, '必须注册数据语义库侧边栏入口');
  assert.match(source, /id: DYNAMIC_PANEL_ID/, '必须注册动态看板侧边栏入口');
  assert.match(source, /function ArtifactsPanelIcon[\s\S]*?<svg[\s\S]*?<\/svg>/, '左侧栏入口必须有图标');
  assert.match(source, /function SemanticPanelIcon[\s\S]*?<svg[\s\S]*?<\/svg>/, '数据语义库入口必须有图标');
});

test('国际化字典包含数据语义库与动态看板两个侧边栏入口的文案', () => {
  for (const locale of ['zh', 'en']) {
    const messages = readJson(`locale/${locale}.json`).messages;
    for (const key of [
      'semanticPanelLabel', 'dynamicPanelLabel', 'artifactsPageTitle', 'artifactsPageHint', 'artifactsRefresh',
      'artifactsLoading', 'artifactsEmpty', 'artifactsLoadError', 'artifactsRemove', 'artifactsCount',
      'artifactsTabOverview',
    ]) {
      assert.equal(typeof messages[key], 'string', `${locale}.${key}`);
      assert.ok(messages[key].length > 0, `${locale}.${key}`);
    }
  }
  assert.equal(readJson('locale/zh.json').messages.semanticPanelLabel, '数据语义库');
  assert.equal(readJson('locale/zh.json').messages.dynamicPanelLabel, '动态看板');
  assert.equal(readJson('locale/zh.json').messages.artifactsTabOverview, '总览');
  // 左侧面板顶部是「总览 + 每个产物一个 tab」，点开 tab / 预览都在面板内就地加载 iframe，不切换主面板。
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.equal(source.includes('selectPanel'), false, '左侧面板预览不应切换主面板');
  assert.match(source, /t\('artifactsTabOverview'\)/, '面板顶部必须有「总览」tab');
  assert.match(source, /setActiveTab\(artifactTabKey\(item\)\)/, '每个产物应有自己的 tab，点击直接预览');
  assert.match(source, /artifactTitle\(item\)/, '产物 tab 应使用可读报告名');
  assert.match(source, /<iframe/, '当前产物 tab 内应直接渲染 HTML iframe');
});

test('聊天框报告风格选择器：注册到 conversation.input.left，含 7 种风格与默认项', () => {
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.match(source, /name: 'conversation\.input\.left'/, '选择器必须注册到聊天框输入区');
  assert.match(source, /id: 'ai-dashboard-report-style'/);
  assert.match(source, /function ReportStyleSelect/);
  assert.match(source, /REPORT_STYLES\.map/);
  assert.match(source, /\/api\/ai-dashboard\/style/);
  assert.match(source, /id: 'ai-dashboard-knowledge-base'/);
  assert.match(source, /function KnowledgeBaseSelect/);
  assert.match(source, /\/api\/ai-dashboard\/knowledge-base/);
  assert.match(source, /aria-multiselectable="true"/);
  const messages = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  for (const key of [
    'styleLabel', 'styleDefault', 'styleSelectHint',
    'kbLabel', 'kbNone', 'kbSelectHint', 'kbLoading', 'kbLoadError',
    'kbSelectedCount', 'kbMultiHint', 'kbClearSelection', 'kbNoLibrary',
  ]) {
    assert.ok(messages[key], key);
    assert.ok(en[key], key);
  }
  for (const key of ['styleLabel', 'styleDefault', 'styleSelectHint']) assert.ok(en[key], key);
});

test('报告风格文案：中文界面用中文名，英文界面用英文名', () => {
  const zh = readJson('locale/zh.json').messages;
  const en = readJson('locale/en.json').messages;
  const pairs = [
    ['styleTechBlue', '科技蓝风', 'Tech Blue'],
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
  const source = readFileSync(join(root, 'src/client/index.tsx'), 'utf8');
  assert.match(source, /t\(item\.id\)/, '选择器选项文案应跟随界面语言');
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
  assert.match(client, /function DynamicDashboardPage/);
  assert.match(client, /<PlatformAccountBar/);
  assert.match(client, /<SkillsPanel/);
  assert.match(client, /id: 'repos', labelKey: 'tabRepos'/);
  assert.match(client, /id: 'connections', labelKey: 'tabConnections'/);
  assert.match(client, /id: 'knowledge', labelKey: 'tabKnowledge'/);
  assert.match(client, /role="tablist"/);
  assert.match(client, /role="tab"[\s\S]*?aria-selected=\{isActive\}/);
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

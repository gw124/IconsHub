import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSiteRuntimeConfig,
  buildFontAssets,
  getAdminRuntimeConfig,
  resolveRepository,
  resolveCdnBaseUrl,
  resolveGithubRawBaseUrl,
  normaliseCopyright,
  renderFooterIcon,
  normaliseCategoryTitles,
  normaliseHiddenCategories,
  normaliseAdminOnlyCategories,
  normaliseCategoryVisibility,
} from '../scripts/lib/runtime-config.mjs';
import { parseSiteConfig } from '../admin/lib/settings.mjs';

import { SAMPLE_CONFIG_YAML } from './fixtures/sample-config.mjs';

const repoConfig = parseSiteConfig(SAMPLE_CONFIG_YAML);
const liveConfig = parseSiteConfig(fs.readFileSync(new URL('../config.yml', import.meta.url), 'utf8'));
const iconData = JSON.parse(fs.readFileSync(new URL('../assets/icons/footer-icons.json', import.meta.url), 'utf8'));
const categoryTitles = JSON.parse(fs.readFileSync(new URL('../category-titles.json', import.meta.url), 'utf8'));

test('真实 config.yml 生成的默认运行配置：站点信息、版权、页脚链接与图标内联', () => {
  const runtime = buildSiteRuntimeConfig(repoConfig, { iconData, categoryTitles });
  assert.deepEqual(runtime.site, { title: 'Icons Hub', description: repoConfig.site.description, favicon: '' });
  assert.deepEqual(runtime.copyright, { startYear: 2025, autoRange: true });
  assert.deepEqual(runtime.footer, { websiteText: 'ICONS.GW124.COM', websiteUrl: 'https://github.com/GWen124/IconsHub' });
  assert.deepEqual(runtime.footerLinks.map((x) => x.name), ['Github', 'Blog', 'Email']);
  for (const link of runtime.footerLinks) {
    assert.match(link.iconHtml, /^<svg class="footer-link-icon-svg" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[^"]+" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false"><path d="/);
    assert.doesNotMatch(link.iconHtml, /<script|onerror=|onload=/i);
  }
  assert.equal(runtime.categoryTitles.Common, 'Common - 常用');
  assert.equal(runtime.cdn.enabled, true);
  assert.equal(runtime.cdn.defaultMode, 'cdn');
  assert.equal(runtime.cdn.baseUrl, 'https://cdn.jsdelivr.net/gh/gw124/IconsHub@Web/icon');
  assert.deepEqual(runtime.admin, { visible: false, oauthReady: false, loginHref: 'admin/', adminUsers: ['GWen124'], icons: runtime.admin.icons });
  assert.deepEqual(runtime.hiddenCategories, []);
  assert.match(runtime.admin.icons.login, /^<svg /);
});

test('后台公开配置读取 ICONSHUB_ADMIN_* 环境变量；前台只暴露布尔状态与登录入口', () => {
  const env = {
    ICONSHUB_ADMIN_CLIENT_ID: 'Ov23test',
    ICONSHUB_ADMIN_WORKER_URL: 'https://iconshub-oauth.example.workers.dev///',
    ICONSHUB_ADMIN_REDIRECT_URI: 'https://icons.example.com/admin/',
    ICONSHUB_ADMIN_USERS: '@GWen124, friend ',
    ICONSHUB_CONTENT_BRANCH: 'content',
    GITHUB_REPOSITORY: 'someone/ForkedIcons',
  };
  const admin = getAdminRuntimeConfig(env);
  assert.deepEqual(admin, {
    clientId: 'Ov23test', workerUrl: 'https://iconshub-oauth.example.workers.dev', redirectUri: 'https://icons.example.com/admin/',
    adminUsers: ['GWen124', 'friend'], repoOwner: 'someone', repoName: 'ForkedIcons', contentBranch: 'content',
  });
  const runtime = buildSiteRuntimeConfig(repoConfig, { env, iconData, categoryTitles });
  assert.deepEqual(runtime.admin, { visible: true, oauthReady: true, loginHref: 'admin/?login=1', adminUsers: ['GWen124', 'friend'], icons: runtime.admin.icons });
  assert.deepEqual(runtime.hiddenCategories, []);
  const serialised = JSON.stringify(runtime);
  assert.equal(serialised.includes('Ov23test'), false, '前台运行配置不应包含 Client ID');
  assert.equal(serialised.includes('workers.dev'), false, '前台运行配置不应包含 Worker 地址');

  const onlyWorker = buildSiteRuntimeConfig(repoConfig, { env: { ICONSHUB_ADMIN_WORKER_URL: 'https://w.example' }, iconData });
  assert.equal(onlyWorker.admin.visible, true);
  assert.equal(onlyWorker.admin.oauthReady, false);
  assert.equal(onlyWorker.admin.loginHref, 'admin/');
  const onlyClient = buildSiteRuntimeConfig(repoConfig, { env: { ICONSHUB_ADMIN_CLIENT_ID: 'id' }, iconData });
  assert.equal(onlyClient.admin.visible, true);
  assert.equal(onlyClient.admin.oauthReady, false);
  assert.deepEqual(getAdminRuntimeConfig({}).adminUsers, ['GWen124']);
  assert.equal(getAdminRuntimeConfig({}).repoName, 'IconsHub');
});

test('版权年份：解析多种配置写法，只有布尔 false 才关闭范围显示', () => {
  assert.deepEqual(normaliseCopyright({ startDate: '2025-01-01', autoRange: true }), { startYear: 2025, autoRange: true });
  assert.deepEqual(normaliseCopyright({ startDate: ' 2024/07/01 ', autoRange: false }), { startYear: 2024, autoRange: false });
  assert.deepEqual(normaliseCopyright({ startDate: '2023' }), { startYear: 2023, autoRange: true });
  assert.deepEqual(normaliseCopyright({ startYear: 2022 }), { startYear: 2022, autoRange: true });
  assert.deepEqual(normaliseCopyright({ startDate: 'garbage' }), { startYear: null, autoRange: true });
  assert.deepEqual(normaliseCopyright({ startDate: '2025-01-01', autoRange: 'false' }), { startYear: 2025, autoRange: true });
  assert.deepEqual(normaliseCopyright(null), { startYear: null, autoRange: true });
});

test('CDN 基地址：显式配置优先；空白或非法手工值回退为当前仓库 + 发布分支的 jsDelivr 地址', () => {
  const config = { ...repoConfig, cdn: { ...repoConfig.cdn, baseUrl: ' https://cdn.example.com/icons/// ' } };
  assert.equal(resolveCdnBaseUrl(config), 'https://cdn.example.com/icons');
  assert.equal(resolveCdnBaseUrl(repoConfig, { GITHUB_REPOSITORY: 'alice/MyIcons' }), 'https://cdn.jsdelivr.net/gh/alice/MyIcons@Web/icon');
  assert.equal(resolveCdnBaseUrl({ ...repoConfig, deployment: { ...repoConfig.deployment, branch: 'Pages' } }), 'https://cdn.jsdelivr.net/gh/gw124/IconsHub@Pages/icon');
  assert.equal(resolveCdnBaseUrl({ ...repoConfig, cdn: { baseUrl: 'javascript:alert(1)' } }), 'https://cdn.jsdelivr.net/gh/gw124/IconsHub@Web/icon');
  const customPkg = buildSiteRuntimeConfig(repoConfig, { packageRepository: 'https://github.com/bob/Icons.git', iconData });
  assert.equal(customPkg.cdn.baseUrl, 'https://cdn.jsdelivr.net/gh/bob/Icons@Web/icon');
  assert.deepEqual(resolveRepository({ GITHUB_REPOSITORY: 'not a repo' }, 'https://github.com/bob/Icons.git'), { owner: 'bob', repo: 'Icons' });
});

test('Docker 本地模式：环境变量强制只直连、隐藏全不生效、运行时标记 localMode；Pages 不受影响', () => {
  const local = buildSiteRuntimeConfig({ ...repoConfig, cdn: { ...repoConfig.cdn, defaultMode: 'cdn', enabled: true } }, { env: { ICONSHUB_LOCAL_MODE: 'true', ICONSHUB_DISABLE_CDN: 'true' }, iconData, categoryTitles, categoryVisibility: { hidden: ['Personal Assets'] } });
  assert.equal(local.localMode, true);
  assert.equal(local.admin.visible, true); assert.equal(local.admin.oauthReady, false); assert.equal(local.admin.loginHref, 'admin/');
  assert.deepEqual(local.cdn, { enabled: false, baseUrl: '', defaultMode: 'direct' });
  assert.deepEqual(local.hiddenCategories, []);
  assert.deepEqual(local.adminOnlyCategories, []);
  assert.equal(local.categoryTitles['Personal Assets'], 'Personal Assets - 个人素材');
  const pages = buildSiteRuntimeConfig(repoConfig, { env: {}, iconData, categoryTitles, categoryVisibility: { hidden: ['Personal Assets'] } });
  assert.equal(pages.localMode, false);
  assert.equal(pages.cdn.enabled, true);
  assert.deepEqual(pages.hiddenCategories, [], '旧版 hidden 不应被误当成完全隐藏');
  assert.deepEqual(pages.adminOnlyCategories, ['Personal Assets'], '旧版 hidden 自动迁移为仅管理员可见');
});

test('关闭 CDN：运行配置只允许直连，强制 defaultMode=direct 且不输出 CDN 基地址；重新启用恢复原设置', () => {
  const withCdn = { ...repoConfig, cdn: { ...repoConfig.cdn, defaultMode: 'cdn', baseUrl: 'https://cdn.example.com/icons' } };
  const disabledConfig = { ...withCdn, cdn: { ...withCdn.cdn, enabled: false } };
  const disabled = buildSiteRuntimeConfig(disabledConfig, { iconData });
  assert.deepEqual(disabled.cdn, { enabled: false, baseUrl: '', defaultMode: 'direct' });
  // 即使配置保留 defaultMode:cdn / 自定义地址，关闭时也绝不生成 CDN 地址
  assert.equal(JSON.stringify(disabled).includes('cdn.example.com'), false);
  assert.deepEqual(buildSiteRuntimeConfig(withCdn, { iconData }).cdn, { enabled: true, defaultMode: 'cdn', baseUrl: 'https://cdn.example.com/icons' });
  assert.deepEqual(buildSiteRuntimeConfig({ ...repoConfig, cdn: { enabled: false } }, { iconData }).cdn, { enabled: false, baseUrl: '', defaultMode: 'direct' });
  assert.equal(buildSiteRuntimeConfig(repoConfig, { iconData }).cdn.enabled, true, '测试夹具未显式关闭时默认为启用，保持旧行为');
  // 只有显式布尔 false 才关闭；非法值按默认启用，避免手写字符串 "false" 产生歧义
  assert.equal(buildSiteRuntimeConfig({ ...withCdn, cdn: { ...withCdn.cdn, enabled: 'false' } }, { iconData }).cdn.enabled, true);
});

test('GitHub Raw：从内容分支解析公开原始文件直链；独立于 CDN 开关，Docker 本地模式禁用', () => {
  assert.equal(resolveGithubRawBaseUrl({}, 'gw124/IconsHub'), 'https://raw.githubusercontent.com/gw124/IconsHub/main/public/icon');
  const env = { GITHUB_REPOSITORY: 'alice/MyIcons', ICONSHUB_CONTENT_BRANCH: 'content' };
  assert.equal(resolveGithubRawBaseUrl(env), 'https://raw.githubusercontent.com/alice/MyIcons/content/public/icon');
  const runtime = buildSiteRuntimeConfig(repoConfig, { env, iconData });
  assert.deepEqual(runtime.githubRaw, { enabled: true, baseUrl: 'https://raw.githubusercontent.com/alice/MyIcons/content/public/icon', branch: 'content' });
  assert.equal(runtime.cdn.baseUrl, 'https://cdn.jsdelivr.net/gh/alice/MyIcons@Web/icon', 'CDN 仍读取优化后的发布分支，与 Raw 内容分支互相独立');
  // GitHub 可作为默认线路；即使关闭 CDN，Pages 版仍保留 GitHub Raw 选项与 GitHub 默认值
  const rawDefault = buildSiteRuntimeConfig({ ...repoConfig, cdn: { enabled: false, defaultMode: 'github' } }, { iconData });
  assert.deepEqual(rawDefault.cdn, { enabled: false, baseUrl: '', defaultMode: 'github' });
  assert.equal(rawDefault.githubRaw.enabled, true);
  // 本地 Docker 版没有远端原始文件，强制不启用 Raw；即使配置默认 github 也回退直连
  const local = buildSiteRuntimeConfig({ ...repoConfig, cdn: { enabled: false, defaultMode: 'github' } }, { env: { ICONSHUB_LOCAL_MODE: 'true' }, iconData });
  assert.deepEqual(local.githubRaw, { enabled: false, baseUrl: '', branch: 'main' });
  assert.equal(local.cdn.defaultMode, 'direct');
  // 独立的 GitHub Raw 开关：关闭后运行配置不输出 Raw 基地址，默认 github 回退直连；CDN 不受影响
  const withCdn = { ...repoConfig, cdn: { ...repoConfig.cdn, defaultMode: 'cdn', baseUrl: 'https://cdn.example.com/icons' } };
  const noRaw = buildSiteRuntimeConfig({ ...withCdn, githubRaw: { enabled: false } }, { iconData });
  assert.deepEqual(noRaw.githubRaw, { enabled: false, baseUrl: '', branch: 'main' });
  assert.deepEqual(noRaw.cdn, { enabled: true, baseUrl: 'https://cdn.example.com/icons', defaultMode: 'cdn' });
  const rawFallback = buildSiteRuntimeConfig({ ...withCdn, githubRaw: { enabled: false }, cdn: { enabled: false, defaultMode: 'github' } }, { iconData });
  assert.equal(rawFallback.githubRaw.enabled, false); assert.equal(rawFallback.cdn.enabled, false); assert.equal(rawFallback.cdn.defaultMode, 'direct');
  const onlyRaw = buildSiteRuntimeConfig({ ...repoConfig, githubRaw: { enabled: true } }, { iconData });
  assert.equal(onlyRaw.githubRaw.enabled, true, '显式 enabled:true 与缺省均启用，默认不写冗余配置');
});

test('字体：默认 Inter + 系统中文；预设生成 Google Fonts 链接，自定义字体文件生成 @font-face 与稳定名称', () => {
  const defaults = buildFontAssets(undefined);
  assert.deepEqual(defaults.links, ['https://fonts.googleapis.com/css2?family=Inter:wght@300..800&display=swap']);
  assert.equal(defaults.faceCss, '');
  for (const region of ['header', 'cards', 'global', 'footer']) {
    assert.ok(defaults.variables[region].startsWith('"Inter", "PingFang SC"'), region);
    assert.ok(defaults.variables[region].endsWith('sans-serif'), region);
  }
  const custom = buildFontAssets({
    header: { fontA: 'Noto Sans SC', fontB: 'Orbitron' },
    cards: { fontA: 'LXGW WenKai TC', fontB: 'Roboto' },
    global: { fontA: 'https://cdn.example.com/fonts/CN-Regular.woff2?v=2', fontB: 'https://cdn.example.com/fonts/Latin.woff2?v=2' },
    footer: { fontA: '', fontB: 'JetBrains Mono' },
  });
  assert.equal(custom.links.length, 5, 'Noto Sans SC / Orbitron / LXGW WenKai TC / Roboto / JetBrains Mono');
  assert.ok(custom.links.includes('https://fonts.googleapis.com/css2?family=Orbitron:wght@400..900&display=swap'));
  assert.ok(custom.variables.header.startsWith('"Orbitron", "Noto Sans SC"'));
  assert.match(custom.faceCss, /@font-face \{ font-family: "global-font-a-[0-9a-z]+"; src: url\("https:\/\/cdn\.example\.com\/fonts\/CN-Regular\.woff2\?v=2"\) format\("woff2"\); font-display: swap; \}/);
  assert.match(custom.faceCss, /global-font-b-/);
  // 非法手工字体值被忽略并回退默认，不会注入 CSS
  const bad = buildFontAssets({ header: { fontA: 'Arial; } body { display:none', fontB: 'Inter' }, cards: {}, global: {}, footer: {} });
  assert.equal(bad.faceCss, '');
  assert.equal(bad.links.some((x) => x.includes('display:none')), false);
});

test('页脚：关闭第二行时不输出链接；未知图标回退 Link；分类标题只保留字符串', () => {
  const disabled = { ...repoConfig, 'footer-social': { ...repoConfig['footer-social'], secondLineEnabled: false } };
  assert.deepEqual(buildSiteRuntimeConfig(disabled, { iconData }).footerLinks, []);
  const icon = renderFooterIcon('definitely-unknown-icon', iconData);
  assert.equal(icon, renderFooterIcon('Link', iconData));
  assert.equal(renderFooterIcon('', {}), '');
  assert.deepEqual(normaliseCategoryTitles({ A: '  Alpha ', B: 123, C: '', D: null }), { A: 'Alpha' });
});

test('仓库当前的 config.yml 可生成结构完整的运行配置（不锁定用户在后台保存过的可变设置）', () => {
  const runtime = buildSiteRuntimeConfig(liveConfig, { iconData, categoryTitles });
  assert.equal(typeof runtime.site.title, 'string');
  assert.ok(runtime.site.title.trim().length > 0);
  assert.ok(['cdn', 'direct', 'github'].includes(runtime.cdn.defaultMode));
  // 线上 config.yml 可由管理员随时关闭 CDN；关闭时不输出 CDN 地址，默认线路不得停留在不可用的 cdn
  if (runtime.cdn.enabled) assert.match(runtime.cdn.baseUrl, /^https?:\/\//);
  else { assert.equal(runtime.cdn.baseUrl, ''); assert.notEqual(runtime.cdn.defaultMode, 'cdn'); }
  assert.equal(typeof runtime.githubRaw.enabled, 'boolean');
  if (runtime.githubRaw.enabled) assert.match(runtime.githubRaw.baseUrl, /^https:\/\/raw\.githubusercontent\.com\//);
  else assert.equal(runtime.githubRaw.baseUrl, '');
  assert.ok(Array.isArray(runtime.footerLinks));
  assert.ok(runtime.fonts.variables.header.includes('PingFang SC'));
  assert.equal(typeof runtime.categoryTitles.Common, 'string');
});

test('运行配置传递 favicon 链接：远程地址规范化、相对路径保留、手工非法值回退默认空字符串', () => {
  const withFavicon = (favicon) => buildSiteRuntimeConfig({ ...repoConfig, site: { ...repoConfig.site, favicon } }, { iconData });
  assert.equal(withFavicon('https://cdn.example.com/tab.png').site.favicon, 'https://cdn.example.com/tab.png');
  assert.equal(withFavicon('//cdn.example.com/tab.ico').site.favicon, 'https://cdn.example.com/tab.ico');
  assert.equal(withFavicon('./brand/favicon.svg').site.favicon, './brand/favicon.svg');
  assert.equal(withFavicon('/favicon.png').site.favicon, '/favicon.png');
  assert.equal(withFavicon('javascript:alert(1)').site.favicon, '');
  assert.equal(withFavicon('data:image/png;base64,AAAA').site.favicon, '');
  assert.equal(withFavicon('   ').site.favicon, '');
  assert.equal(typeof buildSiteRuntimeConfig(liveConfig, { iconData }).site.favicon, 'string');
});


test('分类可见性：完全隐藏与仅管理员可见分别写入运行配置，宽松去重保序，旧格式自动迁移', () => {
  assert.deepEqual(normaliseHiddenCategories(undefined), []);
  assert.deepEqual(normaliseHiddenCategories({}), []);
  assert.deepEqual(normaliseHiddenCategories({ hidden: 'Secret' }), []);
  // 旧版只有 hidden：历史上是“未登录隐藏、管理员可见”，迁移为 adminOnly，绝不能变成对管理员也完全隐藏
  assert.deepEqual(normaliseCategoryVisibility({ hidden: ['Personal Assets', ' Personal Assets ', 'Secret', '', 123, null, '中文分类'] }), { adminOnly: ['Personal Assets', 'Secret', '中文分类'], hidden: [] });
  assert.deepEqual(normaliseAdminOnlyCategories({ hidden: ['Personal Assets'] }), ['Personal Assets']);
  // v2：完全隐藏优先于 adminOnly（重叠时不会误放行）
  assert.deepEqual(normaliseCategoryVisibility({ version: 2, adminOnly: ['Admin Cat', 'Overlap'], hidden: ['Secret', 'Secret', '中文分类', 'Overlap', 123] }), { adminOnly: ['Admin Cat', 'Overlap'], hidden: ['Secret', '中文分类'] });
  const runtime = buildSiteRuntimeConfig(repoConfig, { iconData, categoryTitles, categoryVisibility: { version: 2, adminOnly: ['Personal Assets'], hidden: ['Secret Notes'] } });
  assert.deepEqual(runtime.hiddenCategories, ['Secret Notes']);
  assert.deepEqual(runtime.adminOnlyCategories, ['Personal Assets']);
  assert.equal(runtime.categoryTitles['Personal Assets'], 'Personal Assets - 个人素材', '标题与显示设置保持不变');
  const legacy = buildSiteRuntimeConfig(repoConfig, { iconData, categoryTitles, categoryVisibility: { hidden: ['Personal Assets', 'Media Server'] } });
  assert.deepEqual(legacy.adminOnlyCategories, ['Personal Assets', 'Media Server']); assert.deepEqual(legacy.hiddenCategories, []);
  // 后台的公开白名单随运行配置输出（Client ID / Worker 地址仍不进入前台）
  const withAuth = buildSiteRuntimeConfig(repoConfig, { env: { ICONSHUB_ADMIN_CLIENT_ID: 'id', ICONSHUB_ADMIN_WORKER_URL: 'https://worker.example', ICONSHUB_ADMIN_USERS: '@GWen124,Helper' }, iconData });
  assert.deepEqual(withAuth.admin.adminUsers, ['GWen124', 'Helper']);
  assert.equal(JSON.stringify(withAuth).includes('worker.example'), false);
});

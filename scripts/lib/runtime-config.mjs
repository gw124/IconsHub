/**
 * 构建期生成前台 / 后台所需的公开运行配置。
 * - config.yml 是唯一配置源，构建期解析为类型正确的运行配置，浏览器不直接解析 YAML。
 * - 这里只产出公开信息：GitHub OAuth 的 Client ID / Worker URL 等只注入 admin/config.js，
 *   Client Secret / Token 永远不会进入构建产物。
 */
import {
  FONT_REGION_KEYS,
  GOOGLE_FONT_URLS,
  findPresetName,
  isGoogleCssUrl,
  isFontFileUrl,
  getRuntimeFontName,
  buildFontFamilyStack,
  siteFontsFromConfig,
} from '../../admin/lib/font-settings.mjs';
import { footerSocialFromConfig, validateFooterSocial } from '../../admin/lib/footer-settings.mjs';
import { validateFooterLink, validateCdnBaseUrl, validateFaviconUrl, COPY_MODES, DEFAULT_COPY_MODE } from '../../admin/lib/settings.mjs';

export const DEFAULT_REPO = 'gw124/IconsHub';
export const RUNTIME_ADMIN_ENV = Object.freeze({
  clientId: 'ICONSHUB_ADMIN_CLIENT_ID',
  workerUrl: 'ICONSHUB_ADMIN_WORKER_URL',
  redirectUri: 'ICONSHUB_ADMIN_REDIRECT_URI',
  users: 'ICONSHUB_ADMIN_USERS',
  repo: 'ICONSHUB_ADMIN_REPO',
  contentBranch: 'ICONSHUB_CONTENT_BRANCH',
});

function text(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseRepo(value) {
  const raw = text(value);
  const match = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return match ? { owner: match[1], repo: match[2] } : null;
}

/** 解析仓库坐标：环境变量 GITHUB_REPOSITORY / 显式覆盖优先，其次是 package.json 的 repository。 */
export function resolveRepository(env = {}, packageRepository = DEFAULT_REPO) {
  const explicit = parseRepo(env.ICONSHUB_ADMIN_REPO);
  if (explicit) return explicit;
  const fromEnv = parseRepo(env.GITHUB_REPOSITORY);
  if (fromEnv) return fromEnv;
  const pkg = packageRepository;
  const raw = typeof pkg === 'string' ? pkg : isPlainObject(pkg) ? text(pkg.url) : '';
  const matched = raw.match(/github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i);
  if (matched) return { owner: matched[1], repo: matched[2] };
  return parseRepo(DEFAULT_REPO);
}

function parseAdminUsers(raw) {
  const users = String(raw ?? '').split(',').map((u) => u.trim().replace(/^@/, '')).filter(Boolean);
  return users.length ? users : ['GWen124'];
}

/** 后台公开运行配置（只包含公开值，注入 dist/admin/config.js）。 */
export function getAdminRuntimeConfig(env = {}, packageRepository = DEFAULT_REPO) {
  const repo = resolveRepository(env, packageRepository);
  const clientId = text(env[RUNTIME_ADMIN_ENV.clientId]);
  const workerUrl = text(env[RUNTIME_ADMIN_ENV.workerUrl]).replace(/\/+$/, '');
  return {
    clientId,
    workerUrl,
    redirectUri: text(env[RUNTIME_ADMIN_ENV.redirectUri]),
    adminUsers: parseAdminUsers(env[RUNTIME_ADMIN_ENV.users]),
    repoOwner: repo.owner,
    repoName: repo.repo,
    contentBranch: text(env[RUNTIME_ADMIN_ENV.contentBranch]) || 'main',
  };
}

/** 版权：只保留起始年份与是否自动显示范围，由前台按当前年份实时计算。 */
export function normaliseCopyright(raw) {
  const copyright = isPlainObject(raw) ? raw : {};
  let startYear = null;
  const source = copyright.startDate ?? copyright.startYear;
  if (typeof source === 'number' && Number.isInteger(source)) {
    if (source >= 1 && source <= 9999) startYear = source;
  } else if (typeof source === 'string') {
    const match = source.trim().match(/^(\d{4})(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?$/);
    if (match) {
      const year = Number(match[1]);
      if (year >= 1 && year <= 9999) startYear = year;
    }
  }
  const autoRange = copyright.autoRange !== false;
  return { startYear, autoRange };
}

/** 把受信任的 @vicons/fa 图标条目内联为 SVG 字符串；未知名称回退 Link。 */
export function renderFooterIcon(iconName, iconData) {
  const icons = iconData && isPlainObject(iconData.icons) ? iconData.icons : {};
  const name = String(iconName ?? '').trim().replace(/^(xicon:|fa:)/i, '');
  let entry = Object.prototype.hasOwnProperty.call(icons, name) ? icons[name] : null;
  if (!isPlainObject(entry)) entry = Object.prototype.hasOwnProperty.call(icons, 'Link') ? icons.Link : null;
  if (!isPlainObject(entry) || typeof entry.body !== 'string') return '';
  const viewBox = String(entry.viewBox || '0 0 512 512').replace(/[^0-9a-zA-Z .\-]/g, '') || '0 0 512 512';
  return `<svg class="footer-link-icon-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false">${entry.body}</svg>`;
}

/** 计算四个区域的字体栈、Google Fonts 样式表链接与字体文件 @font-face。 */
export function buildFontAssets(rawFonts) {
  const fonts = siteFontsFromConfig({ fonts: rawFonts });
  const links = [];
  const faces = [];
  const seenFaces = new Set();
  const variables = {};
  for (const region of FONT_REGION_KEYS) {
    const cfg = fonts[region];
    variables[region] = buildFontFamilyStack(cfg.fontA, cfg.fontB, region);
    for (const [kind, raw] of [['a', cfg.fontA], ['b', cfg.fontB]]) {
      const value = text(raw);
      if (!value) continue;
      const preset = findPresetName(value);
      if (preset) { links.push(GOOGLE_FONT_URLS[preset]); continue; }
      if (isGoogleCssUrl(value)) { links.push(value); continue; }
      if (isFontFileUrl(value)) {
        const family = getRuntimeFontName(value, region, kind);
        if (!family || seenFaces.has(family)) continue;
        seenFaces.add(family);
        const ext = new URL(value).pathname.toLowerCase().match(/\.(ttf|woff2?|otf)$/)?.[1] || 'ttf';
        const format = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' }[ext] || 'truetype';
        const safeUrl = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const safeFamily = family.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        faces.push(`@font-face { font-family: "${safeFamily}"; src: url("${safeUrl}") format("${format}"); font-display: swap; }`);
      }
    }
  }
  return { links: Array.from(new Set(links)), faceCss: faces.join('\n'), variables };
}

/** GitHub Raw 基地址：读取内容分支的原始图标文件（保留原图，不经过 Pages 压缩与 jsDelivr 加速）。 */
export function resolveGithubRawBaseUrl(env = {}, packageRepository = DEFAULT_REPO, contentBranch = '') {
  const repo = resolveRepository(env, packageRepository);
  const branch = text(contentBranch) || text(env[RUNTIME_ADMIN_ENV.contentBranch]) || 'main';
  const encodedBranch = branch.replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/${encodedBranch}/public/icon`;
}

/** 前台使用的 CDN 基地址：未显式配置时按当前仓库 + 发布分支生成 jsDelivr gh 地址。 */
export function resolveCdnBaseUrl(rawConfig, env = {}, packageRepository = DEFAULT_REPO) {
  const cdn = isPlainObject(rawConfig?.cdn) ? rawConfig.cdn : {};
  try {
    const explicit = validateCdnBaseUrl(cdn.baseUrl ?? '');
    if (explicit) return explicit;
  } catch { /* 手工写错的配置忽略，回退自动地址 */ }
  const repo = resolveRepository(env, packageRepository);
  const branch = text(rawConfig?.deployment?.branch) || 'Web';
  return `https://cdn.jsdelivr.net/gh/${repo.owner}/${repo.repo}@${branch}/icon`;
}

export function normaliseFooterLinks(config, iconData) {
  let social;
  try { social = validateFooterSocial(footerSocialFromConfig(config)); } catch { social = { secondLineEnabled: false, links: [] }; }
  if (!social.secondLineEnabled) return [];
  return social.links.filter((item) => item.enabled).map((item) => ({
    name: item.name,
    url: item.url,
    icon: item.icon,
    iconHtml: renderFooterIcon(item.icon, iconData),
  }));
}

/** 汇总前台运行配置（写入 src/generated/site-config.json 并打进前端包）。 */
export function buildSiteRuntimeConfig(rawConfig, { env = {}, iconData = {}, packageRepository = DEFAULT_REPO, categoryTitles = {}, categoryVisibility = {} } = {}) {
  const config = isPlainObject(rawConfig) ? rawConfig : {};
  const localMode = ['1', 'true', 'yes', 'on'].includes(String(env.ICONSHUB_LOCAL_MODE || '').trim().toLowerCase());
  const forceDisableCdn = ['1', 'true', 'yes', 'on'].includes(String(env.ICONSHUB_DISABLE_CDN || '').trim().toLowerCase());
  const site = isPlainObject(config.site) ? config.site : {};
  const footer = isPlainObject(config.footer) ? config.footer : {};
  const cdnConfig = isPlainObject(config.cdn) ? config.cdn : {};
  const githubRawConfig = isPlainObject(config.githubRaw) ? config.githubRaw : {};
  const clientId = text(env[RUNTIME_ADMIN_ENV.clientId]);
  const workerUrl = text(env[RUNTIME_ADMIN_ENV.workerUrl]);
  const adminVisible = Boolean(clientId || workerUrl);
  const adminUsers = parseAdminUsers(env[RUNTIME_ADMIN_ENV.users]);
  const oauthReady = Boolean(clientId && workerUrl && adminUsers.length);

  let websiteUrl = '#';
  try { websiteUrl = validateFooterLink(footer.websiteUrl ?? ''); } catch { websiteUrl = '#'; }
  // favicon 留空表示使用站点自带 favicon.ico；手工写错的值忽略并回退默认，不影响前台其它配置
  let favicon = '';
  try { favicon = validateFaviconUrl(site.favicon ?? ''); } catch { favicon = ''; }

  return {
    /** Docker 本地版：无 GitHub OAuth，/admin/ 为本地图标管理，全部图标可见且只使用本站直连 */
    localMode,
    site: {
      title: text(site.title) || 'Icons Hub',
      description: text(site.description),
      favicon,
    },
    copyright: normaliseCopyright(config.copyright),
    footer: {
      websiteText: text(footer.websiteText) || 'IconsHub',
      websiteUrl,
    },
    footerLinks: normaliseFooterLinks(config, iconData),
    admin: {
      visible: localMode ? true : adminVisible,
      oauthReady: localMode ? false : oauthReady,
      loginHref: oauthReady && !localMode ? 'admin/?login=1' : 'admin/',
      // 管理员 GitHub 登录名（与 dist/admin/config.js 一样是公开白名单）；前台只用于校验已登录会话能否查看隐藏分类
      adminUsers,
      icons: {
        login: renderFooterIcon('SignInAlt', iconData),
        settings: renderFooterIcon('Cog', iconData),
        logout: renderFooterIcon('SignOutAlt', iconData),
      },
    },
    fonts: buildFontAssets(isPlainObject(config.fonts) ? config.fonts : undefined),
    cdn: (() => {
      // enabled:false = 关闭 CDN 选项；不输出 CDN 基地址。GitHub Raw 有独立开关，本地模式一律禁用。
      const enabled = forceDisableCdn ? false : cdnConfig.enabled !== false;
      const githubEnabled = !localMode && githubRawConfig.enabled !== false;
      const requested = cdnConfig.defaultMode;
      const defaultMode = githubEnabled && requested === 'github' ? 'github'
        : enabled && (requested === 'cdn' || requested === 'direct') ? requested : 'direct';
      return {
        enabled,
        baseUrl: enabled ? resolveCdnBaseUrl(rawConfig, env, packageRepository) : '',
        defaultMode,
      };
    })(),
    githubRaw: (() => {
      // raw.githubusercontent.com 只读取公开仓库原始文件；Docker 本地图标不在远端仓库，因此本地模式不启用。
      const enabled = !localMode && githubRawConfig.enabled !== false;
      return {
        enabled,
        baseUrl: enabled ? resolveGithubRawBaseUrl(env, packageRepository) : '',
        branch: text(env[RUNTIME_ADMIN_ENV.contentBranch]) || 'main',
      };
    })(),
    categoryTitles: normaliseCategoryTitles(categoryTitles),
    // 仅前台界面可见性（公开仓库数据本身仍是公开的）：完全隐藏对所有人（含管理员）生效；仅管理员可见只对未登录访客隐藏。Docker 本地版全部公开。
    hiddenCategories: localMode ? [] : normaliseCategoryVisibility(categoryVisibility).hidden,
    adminOnlyCategories: localMode ? [] : normaliseCategoryVisibility(categoryVisibility).adminOnly,
  };
}

/** 分类标题映射：只保留字符串值，避免把任意对象写进运行时配置。 */
export function normaliseCategoryTitles(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const titles = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string' && value.trim()) titles[key] = value.trim();
  }
  return titles;
}


/**
 * 宽松解析分类前台可见性，返回 { adminOnly, hidden }。
 * v2：{ version: 2, adminOnly: [...], hidden: [...] }；旧版仅 hidden 数组按历史语义归入 adminOnly。
 * 只保留非空字符串、去重、保持顺序；同时出现在两组时完全隐藏优先。
 */
export function normaliseCategoryVisibility(rawVisibility) {
  const source = isPlainObject(rawVisibility) ? rawVisibility : {};
  const modern = source.version === 2 || Object.prototype.hasOwnProperty.call(source, 'adminOnly');
  const readNames = (value) => {
    if (!Array.isArray(value)) return [];
    const names = [];
    const seen = new Set();
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const name = item.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      names.push(name);
    }
    return names;
  };
  const adminOnly = readNames(modern ? source.adminOnly : source.hidden);
  const adminSet = new Set(adminOnly);
  const hidden = readNames(modern ? source.hidden : []).filter((name) => !adminSet.has(name));
  return { adminOnly, hidden };
}

/** 完全隐藏名单（任何人不可见）：返回 hidden 数组。 */
export function normaliseHiddenCategories(rawVisibility) {
  return normaliseCategoryVisibility(rawVisibility).hidden;
}

/** 仅管理员可见名单：未登录访客隐藏，管理员登录后显示。 */
export function normaliseAdminOnlyCategories(rawVisibility) {
  return normaliseCategoryVisibility(rawVisibility).adminOnly;
}

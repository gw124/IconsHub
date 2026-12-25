/**
 * IconsHub 站内管理后台（管理员单人使用，照搬 Gallery 的后台设置方案）。
 * 登录：GitHub OAuth App → Cloudflare Worker 换 token 并校验 ADMIN_USERS。
 * 保存：浏览器用管理员 token 调用 GitHub Git Data API，把改动提交到代码分支（默认 main），
 *       push 自动触发原有 build.yml 重新构建并部署到 Web 分支，全程不需要到 GitHub 网页操作。
 * 功能：
 *   - 上传图标：public/icon/<分类>/<文件>（单批最多 20 个，同名自动追加 -2/-3），提交后自动扫描 db.json 并发布；
 *   - 图标管理：按分类查看现有图标，可重命名（同一提交复制 blob 到新路径并删除旧路径）、勾选后批量删除（Git tree 中 sha 置 null，可在历史中恢复）；内置“刷新内容”重新读取仓库并清理本站缓存；
 *   - 站点设置：标题/描述、页脚、版权起始年份、默认复制线路与 CDN 地址；
 *   - 字体：四个区域在线/自定义字体；页脚：第二行社交链接。
 */
import {
  GitHubApiError,
  fetchGitHubUser,
  getBranchSnapshot,
  readRepositoryFile,
  readRepositoryBlobBase64,
  publishCommit,
  publishCommitBatches,
  encodeBase64Utf8,
  findPublishRun,
} from './lib/github.mjs?v=da3696acca06';
import {
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_BYTES,
  iconKind,
  validateIconFile,
  formatBytes,
  sanitizeIconCategory,
  sanitizeIconFileName,
  uniqueIconUploadPath,
  renamedIconPath,
  listIconCategoriesFromTree,
} from './lib/icons.mjs?v=f98b461e27e7';
import { planIconRename, planIconMove, buildIconBatchPlan, iconBatchCommitMessage } from './lib/icon-batch.mjs?v=85f0bc0053af';
import { planPublishBatches, publishBatchCount } from './lib/publish-batches.mjs?v=463b497a5b4c';
import { savePersistedDraft, loadPersistedDraft, deletePersistedDraft } from './lib/draft-store.mjs?v=8d9f6fb132df';
import {
  CATEGORY_TITLES_PATH,
  parseCategoryTitles,
  mergeCategoryEntries,
  addCategoryEntry,
  serializeCategoryTitles,
  deriveCategoryFolderFromTitle,
  moveCategoryEntry,
  reorderCategoryEntry,
  validateCategoryTitle,
  CATEGORY_VISIBILITY_PATH,
  parseCategoryVisibility,
  serializeCategoryVisibility,
  applyVisibilityFlags,
} from './lib/categories.mjs?v=58e6ce3bac2b';
import {
  CONFIG_FILE_PATH,
  formFromSiteConfig,
  applySiteSettings,
  parseSiteConfig,
  serializeSiteConfig,
} from './lib/settings.mjs?v=72958dfec0f6';
import { buildCdnBasePresets } from './lib/cdn-presets.mjs?v=b34e547b72e9';
import {
  MAX_FOOTER_LINKS,
  defaultFooterSocial,
  cloneFooterLinks,
  createFooterLink,
  searchFooterIcons,
} from './lib/footer-settings.mjs?v=a13eed54387e';
import {
  CN_FONT_PRESETS,
  EN_FONT_PRESETS,
  defaultSiteFonts,
  cloneSiteFonts,
  matchFontPreset,
  buildFontFamilyStack,
  ensurePreviewFontLoaded,
} from './lib/font-settings.mjs?v=8305f064badf';

const cfg = window.ICONSHUB_ADMIN_CONFIG || {};
const OAUTH = {
  clientId: String(cfg.clientId || '').trim(),
  workerUrl: String(cfg.workerUrl || '').trim().replace(/\/+$/, ''),
  redirectUri: String(cfg.redirectUri || '').trim() || new URL('./', window.location.href).href,
  adminUsers: (Array.isArray(cfg.adminUsers) ? cfg.adminUsers : String(cfg.adminUsers || 'GWen124').split(','))
    .map((u) => String(u).trim().replace(/^@/, '').toLowerCase()).filter(Boolean),
};
const REPO = {
  owner: String(cfg.repoOwner || 'gw124').trim(),
  name: String(cfg.repoName || 'IconsHub').trim(),
  branch: String(cfg.contentBranch || 'main').trim(),
};
const AUTH_STORAGE_KEY = 'iconshub_admin_github_auth_v1';
const STATE_STORAGE_KEY = 'iconshub_admin_oauth_state_v1';
const POLL_INTERVAL_MS = 4000;
const POLL_MAX_ATTEMPTS = 150;

const state = {
  token: null,
  refreshToken: null,
  expiresAt: null,
  scope: '',
  user: null,
  config: null,
  configText: '',
  tree: [],
  categories: [],
  categorySavedEntries: [],
  categorySavedNames: [],
  categorySerializedBaseline: '',
  categoryVisibilitySaved: { adminOnly: [], hidden: [] },
  categoryVisibilityBaseline: '',
  categoryDraft: [],
  categoryDraftDirty: false,
  draggingCategory: null,
  queue: [],
  lastUploaded: null,
  newCategoryFolderTouched: false,
  busy: false,
  pollSeq: 0,
  footerDraft: defaultFooterSocial(),
  fontsDraft: defaultSiteFonts(),
  iconData: null,
  iconTargetIndex: null,
  renameTargetPath: null,
  iconDraftRenames: new Map(),
  iconDraftMoves: new Map(),
  iconDraftDeletes: new Set(),
  draftUiSignature: null,
  hasRestoredDraft: false,
  libraryOpenCategories: new Set(),
  activeTab: 'upload',
};
let draftSaveTimer = null;
let draftSaveRevision = 0;
let draftPersistQueue = Promise.resolve();

// IconsHub 实际使用的四个字体区域（与 Gallery 相同，标题/图标卡片/全局正文/页脚）。
const FONT_REGION_META = [
  { key: 'header', title: '网站主标题字体', note: '首页顶部大标题；可分别选择中文主字体与英文/数字字体', preview: 'Icons Hub · Inter 0123456789 · 中文标题预览' },
  { key: 'cards', title: '图标卡片字体', note: '分类标题与图标名称；独立于全局正文字体设置', preview: 'Common - 常用 · Docker · Alist · 183 Icons' },
  { key: 'global', title: '全局正文字体', note: '页面描述、统计、搜索框与按钮等界面文字', preview: '搜索图标名称 0123456789 · 简洁清晰的在线图标库' },
  { key: 'footer', title: '页脚字体', note: '两行页脚的全部文字，包括版权、Powered by 与社交链接；独立配置在线字体', preview: 'Copyright © 2025-2026 · Github Blog Email 0123456789' },
];

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showBanner(message, type = 'info') {
  const box = $('banner');
  if (!message) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false;
  box.className = `banner ${type}`;
  box.textContent = message;
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function errorMessage(error) { return error instanceof Error ? error.message : String(error); }

/* ------------------------------------------------------------------ 后台分区导航（上传 / 设置 / 图标管理） */

const ADMIN_TAB_NAMES = ['upload', 'categories', 'site', 'fonts', 'footer', 'content'];
const SETTINGS_TAB_NAMES = new Set(['categories', 'site', 'fonts', 'footer']);

function readAdminTabFromLocation() {
  const name = decodeURIComponent(String(window.location.hash || '').replace(/^#\/?/, ''));
  return ADMIN_TAB_NAMES.includes(name) ? name : 'upload';
}

/** 切换后台当前版面；上传/删除读写 public/icon/，设置分区读写 config.yml。 */
function activateAdminTab(name, { updateHash = true, scroll = true, focusTab = false } = {}) {
  const target = ADMIN_TAB_NAMES.includes(name) ? name : 'upload';
  state.activeTab = target;
  document.querySelectorAll('[data-admin-tab]').forEach((button) => {
    const active = button.dataset.adminTab === target;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.tabIndex = active ? 0 : -1;
    if (active && focusTab) button.focus();
  });
  document.querySelectorAll('.admin-view[data-view]').forEach((panel) => {
    panel.hidden = panel.dataset.view !== target;
  });
  const dashboard = $('dashboard');
  if (dashboard) dashboard.dataset.activeTab = target;
  if (updateHash) {
    try {
      const url = new URL(window.location.href);
      url.hash = target;
      window.history.replaceState(window.history.state, document.title, `${url.pathname}${url.search}${url.hash}`);
    } catch { /* 忽略不可写的历史记录 */ }
  }
  if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ------------------------------------------------------------------ OAuth（与 Gallery 相同的 GitHub OAuth App + Cloudflare Worker 方案） */

function randomState() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function cleanOAuthParams() {
  const url = new URL(window.location.href);
  ['code', 'state', 'error', 'error_description', 'error_uri'].forEach((key) => url.searchParams.delete(key));
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
}

function clearStoredAuth() {
  try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(STATE_STORAGE_KEY); } catch { /* ignore */ }
}

function persistAuth() {
  if (!state.token || !state.user) return;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      accessToken: state.token, refreshToken: state.refreshToken, expiresAt: state.expiresAt,
      scope: state.scope, user: state.user,
    }));
  } catch { /* 存储不可用时仅保留本次会话 */ }
}

function restoreAuth() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.accessToken !== 'string' || !saved.accessToken || !saved.user || typeof saved.user.login !== 'string') {
      clearStoredAuth(); return;
    }
    state.token = saved.accessToken;
    state.refreshToken = typeof saved.refreshToken === 'string' ? saved.refreshToken : null;
    state.expiresAt = typeof saved.expiresAt === 'number' ? saved.expiresAt : null;
    state.scope = typeof saved.scope === 'string' ? saved.scope : '';
    state.user = { login: saved.user.login, name: saved.user.name || saved.user.login, avatar_url: saved.user.avatar_url || '' };
  } catch { clearStoredAuth(); }
}

function logout(message = '') {
  state.token = null; state.refreshToken = null; state.expiresAt = null; state.scope = ''; state.user = null;
  state.config = null; state.configText = ''; state.iconData = null;
  state.tree = []; state.categories = []; state.queue = []; state.lastUploaded = null;
  state.categorySavedEntries = []; state.categorySavedNames = []; state.categorySerializedBaseline = '';
  state.categoryVisibilitySaved = { adminOnly: [], hidden: [] }; state.categoryVisibilityBaseline = '';
  state.categoryDraft = []; state.categoryDraftDirty = false; state.draggingCategory = null; state.libraryOpenCategories.clear(); state.newCategoryFolderTouched = false; state.draftUiSignature = null;
  state.renameTargetPath = null; state.iconDraftRenames.clear(); state.iconDraftMoves.clear(); state.iconDraftDeletes.clear();
  const libraryDraftStatus = $('library-draft-status'); if (libraryDraftStatus) { libraryDraftStatus.textContent = ''; libraryDraftStatus.className = 'muted'; }
  const globalDraftStatus = $('draft-status'); if (globalDraftStatus) { globalDraftStatus.textContent = ''; globalDraftStatus.className = 'muted'; }
  state.pollSeq += 1; state.hasRestoredDraft = false;
  clearTimeout(draftSaveTimer); draftSaveRevision += 1; draftSaveTimer = null;
  const persistState = $('draft-persist-state'); if (persistState) { persistState.textContent = ''; persistState.className = 'draft-persist-state'; }
  resetNewCategoryInputs();
  state.footerDraft = defaultFooterSocial(); state.fontsDraft = defaultSiteFonts(); state.iconTargetIndex = null;
  const picker = $('icon-picker'); if (picker) picker.hidden = true;
  clearStoredAuth();
  $('dashboard').hidden = true;
  $('user-area').hidden = true;
  $('footer-links-manager').textContent = '';
  $('fonts-editor').textContent = '';
  $('settings-progress').textContent = '';
  $('upload-queue').textContent = '';
  $('upload-progress').textContent = '';
  $('icon-library').textContent = '';
  $('category-order-list').textContent = '';
  $('category-add-progress').textContent = '';
  if (message) showBanner(message, 'warn');
}

const OAUTH_ENABLED = Boolean(OAUTH.clientId && OAUTH.workerUrl && OAUTH.adminUsers.length);

async function postWorker(path, body) {
  let response;
  try {
    response = await fetch(`${OAUTH.workerUrl}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch { throw new Error('无法连接登录服务，请检查网络或 Worker 配置'); }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.error) {
    const raw = data && typeof data.error === 'string' ? data.error : `登录服务返回 HTTP ${response.status}`;
    if (raw.startsWith('UNAUTHORIZED:')) throw new Error(`GitHub 账号 @${raw.slice('UNAUTHORIZED:'.length)} 不在本站管理员白名单中`);
    throw new Error(raw || 'GitHub 登录失败');
  }
  return data;
}

async function applyTokenResponse(data, previousRefreshToken) {
  if (!data.access_token) throw new Error('GitHub 未返回访问令牌');
  const user = await fetchGitHubUser(data.access_token);
  if (!OAUTH.adminUsers.includes(user.login.toLowerCase())) throw new Error(`当前 GitHub 账号 @${user.login} 不是本站管理员`);
  state.token = data.access_token;
  state.refreshToken = data.refresh_token || previousRefreshToken || null;
  state.expiresAt = typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : null;
  state.scope = typeof data.scope === 'string' ? data.scope : '';
  state.user = user;
  persistAuth();
}

async function refreshAccessToken() {
  if (!state.refreshToken) return false;
  const previous = state.refreshToken;
  try {
    const data = await postWorker('/refresh', { refresh_token: previous });
    await applyTokenResponse(data, previous);
    return true;
  } catch (error) {
    console.warn('刷新 GitHub 登录失败：', errorMessage(error));
    return false;
  }
}

async function getValidToken() {
  if (!state.token) throw new Error('请先使用 GitHub 登录');
  if (state.expiresAt && state.refreshToken && Date.now() + 60 * 1000 >= state.expiresAt) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) { logout('GitHub 登录已过期，请重新登录'); throw new Error('GitHub 登录已过期，请重新登录'); }
  }
  return state.token;
}

function loginWithGitHub() {
  if (!OAUTH_ENABLED) { showBanner('后台尚未配置 GitHub 登录（缺少 Client ID 或 Worker URL）', 'warn'); return; }
  const stateValue = randomState();
  try { sessionStorage.setItem(STATE_STORAGE_KEY, stateValue); }
  catch { showBanner('浏览器禁止了 sessionStorage，无法安全发起登录', 'error'); return; }
  const params = new URLSearchParams({
    client_id: OAUTH.clientId,
    redirect_uri: OAUTH.redirectUri,
    scope: 'public_repo read:user',
    state: stateValue,
    allow_signup: 'false',
  });
  window.location.assign(`https://github.com/login/oauth/authorize?${params.toString()}`);
}

async function handleOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const oauthError = params.get('error');
  if (!code && !returnedState && !oauthError) return false;

  let savedState = null;
  try { savedState = sessionStorage.getItem(STATE_STORAGE_KEY); } catch { /* ignore */ }
  const errorDescription = params.get('error_description');
  cleanOAuthParams();
  try { sessionStorage.removeItem(STATE_STORAGE_KEY); } catch { /* ignore */ }

  if (oauthError) throw new Error(errorDescription || `GitHub 授权失败：${oauthError}`);
  if (!code || !returnedState || !savedState || returnedState !== savedState) throw new Error('登录状态校验失败，请重新点击登录');
  const data = await postWorker('/callback', { code, redirect_uri: OAUTH.redirectUri });
  await applyTokenResponse(data);
  return true;
}

function renderUserArea() {
  const loggedIn = Boolean(state.token && state.user);
  $('user-area').hidden = !loggedIn;
  if (!loggedIn) return;
  $('user-login').textContent = `@${state.user.login}`;
  const avatar = $('user-avatar');
  if (/^https:\/\//.test(state.user.avatar_url || '')) { avatar.src = state.user.avatar_url; avatar.hidden = false; } else avatar.hidden = true;
}

function checkWriteScope() {
  const scopes = state.scope.split(/[ ,]+/).filter(Boolean);
  if (scopes.length && !scopes.includes('public_repo') && !scopes.includes('repo')) {
    return '本次 GitHub 授权不包含公共仓库写入权限（public_repo）。请退出后重新登录并在授权页同意。';
  }
  return '';
}

/* ------------------------------------------------------------------ 读取仓库内容（config.yml + category-titles.json + 图标树）并刷新后台 */

async function loadWorkspace(preferredCategory = null) {
  const token = await getValidToken();
  const [snapshot, configText, categoryTitlesText, categoryVisibilityText] = await Promise.all([
    getBranchSnapshot(token, REPO.owner, REPO.name, REPO.branch),
    readRepositoryFile(token, REPO.owner, REPO.name, CONFIG_FILE_PATH, REPO.branch),
    readRepositoryFile(token, REPO.owner, REPO.name, CATEGORY_TITLES_PATH, REPO.branch),
    readRepositoryFile(token, REPO.owner, REPO.name, CATEGORY_VISIBILITY_PATH, REPO.branch),
  ]);
  const config = parseSiteConfig(configText);
  const savedCategoryTitles = parseCategoryTitles(categoryTitlesText);
  const savedVisibility = parseCategoryVisibility(categoryVisibilityText);
  state.tree = snapshot.entries;
  state.categories = listIconCategoriesFromTree(snapshot.entries);
  state.categorySavedEntries = savedCategoryTitles.map((entry) => ({ ...entry }));
  state.categoryVisibilitySaved = savedVisibility;
  state.categoryVisibilityBaseline = serializeCategoryVisibility(savedVisibility);
  state.categoryDraft = applyVisibilityFlags(mergeCategoryEntries(savedCategoryTitles, state.categories), savedVisibility);
  state.categorySavedNames = state.categoryDraft.map((entry) => entry.name);
  state.categorySerializedBaseline = serializeCategoryTitles(savedCategoryTitles);
  state.categoryDraftDirty = false;
  state.draggingCategory = null;
  state.renameTargetPath = null;
  state.configText = configText;
  state.config = config;

  $('repo-label').textContent = `${REPO.owner}/${REPO.name}`;
  $('branch-label').textContent = REPO.branch;
  const totalIcons = state.categories.reduce((sum, category) => sum + category.count, 0);
  $('stats-label').textContent = `${state.categories.length} 个分类 · ${totalIcons} 个图标`;
  $('category-add-progress').textContent = '';
  $('category-add-progress').className = 'muted';

  renderCategorySelect(preferredCategory);
  fillSettingsForm();
  renderLibrary();
  renderQueue();
  renderCategoryManager();
  updateActionButtons();
}

/** 下拉框显示与前台分类标题一致的文字；option.value 仍保留真实文件夹名作为上传路径键。 */
function categoryDisplayTitle(name) {
  return state.categoryDraft.find((entry) => entry.name === name)?.title
    || state.categorySavedEntries.find((entry) => entry.name === name)?.title || name;
}

/** 上传分类来源＝当前分类草稿（含分类管理里刚新增但尚未推送的分类），因此无需先推送即可接收上传草稿。 */
function uploadCategoryNames() {
  return state.categoryDraft.map((entry) => entry.name);
}

function renderCategorySelect(preferredCategory) {
  const select = $('category-select');
  const previous = preferredCategory !== undefined ? preferredCategory : select.value;
  const names = uploadCategoryNames();
  select.textContent = '';
  for (const name of names) {
    const count = state.categories.find((category) => category.name === name)?.count || 0;
    const option = el('option', '', `${categoryDisplayTitle(name)}（${count}）`);
    option.value = name;
    select.appendChild(option);
  }
  const newOption = el('option', '', '＋ 新建分类…');
  newOption.value = '__new__';
  select.appendChild(newOption);
  if (previous === '__new__' || names.includes(previous)) select.value = previous;
  else select.value = names[0] || '__new__';
  syncNewCategoryVisibility();
}

/** 选择“新建分类”时展开标题/文件夹输入；切换上方分类只影响之后新加入的文件，不修改已入队行。 */
function syncNewCategoryVisibility() {
  $('new-category-row').hidden = $('category-select').value !== '__new__';
  if (!state.busy && state.queue.length) renderQueue();
}

function syncNewCategoryFolderMode() {
  const badge = $('new-category-folder-mode');
  if (!badge) return;
  badge.textContent = state.newCategoryFolderTouched ? '手动指定' : '自动提取';
  badge.classList.toggle('is-manual', state.newCategoryFolderTouched);
}

function resetNewCategoryInputs() {
  $('new-category-name').value = '';
  $('new-category-title').value = '';
  state.newCategoryFolderTouched = false;
  syncNewCategoryFolderMode();
}

/** 解析上方“新建分类”：显示标题独立，文件夹名留空时从“名称 - 说明”自动提取；与已登记分类仅大小写不同则复用。 */
function resolveNewQueueCategory() {
  const titleInput = $('new-category-title').value.trim();
  let rawFolder = $('new-category-name').value;
  if (!rawFolder.trim()) rawFolder = deriveCategoryFolderFromTitle(titleInput);
  let category = sanitizeIconCategory(rawFolder);
  const desiredTitle = titleInput ? validateCategoryTitle(titleInput, '新分类显示标题') : '';
  const existingName = state.categoryDraft.find((entry) => entry.name.toLowerCase() === category.toLowerCase())?.name;
  if (existingName) {
    category = existingName;
    const existingEntry = state.categoryDraft.find((entry) => entry.name === existingName);
    if (existingEntry && existingEntry.registered) {
      if (desiredTitle && desiredTitle !== existingEntry.title) throw new Error(`分类“${existingName}”已在分类草稿中。请直接在文件分类中选择；如需修改显示标题，请到「分类管理」编辑。`);
      return { category: existingName, title: existingEntry.title, desiredTitle: '', needsRegistration: false };
    }
    return { category: existingName, title: desiredTitle || existingName, desiredTitle, needsRegistration: true };
  }
  return { category, title: desiredTitle || category, desiredTitle, needsRegistration: true };
}

function setCategoryStatus(message, type = '') {
  const box = $('category-add-progress');
  box.textContent = message;
  box.className = type ? `muted is-${type}` : 'muted';
}

function categoryIconCount(name) {
  return state.categories.find((category) => category.name === name)?.count || 0;
}

function renderCategoryManager() {
  const host = $('category-order-list');
  host.textContent = '';
  if (!state.categoryDraft.length) {
    host.appendChild(el('li', 'album-order-empty', '还没有分类，请先在上方新增一个分类。'));
    updateActionButtons();
    return;
  }
  state.categoryDraft.forEach((entry, index) => {
    const item = el('li', 'album-order-item category-order-item');
    item.dataset.categoryName = entry.name;
    const top = el('div', 'category-order-top');

    const handle = el('span', 'order-drag-handle', '⋮⋮');
    handle.title = '拖动调整分类顺序';
    handle.setAttribute('aria-hidden', 'true');
    handle.draggable = !state.busy;
    handle.addEventListener('dragstart', (event) => {
      if (state.busy) { event.preventDefault(); return; }
      state.draggingCategory = entry.name;
      item.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', entry.name); } catch { /* ignore */ }
      }
    });
    handle.addEventListener('dragend', () => {
      state.draggingCategory = null;
      item.classList.remove('is-dragging', 'drag-over-before', 'drag-over-after');
    });
    top.appendChild(handle);
    top.appendChild(el('span', 'order-rank', String(index + 1).padStart(2, '0')));

    const count = categoryIconCount(entry.name);
    const info = el('div', 'order-info');
    const titleText = el('strong', '', entry.title || entry.name);
    titleText.dataset.categoryTitle = entry.name;
    info.appendChild(titleText);
    info.appendChild(el('small', '', `${entry.name} · ${count} 个图标`));
    top.appendChild(info);
    if (count === 0) top.appendChild(el('span', 'category-order-badge is-empty', '空分类'));
    if (!entry.registered) top.appendChild(el('span', 'category-order-badge is-unregistered', '未登记'));
    if (entry.visibility === 'adminOnly') {
      const badge = el('span', 'category-order-badge is-hidden', '仅管理员可见');
      badge.title = '未登录访客前台看不到；管理员登录后可见';
      top.appendChild(badge);
    } else if (entry.visibility === 'hidden') {
      const badge = el('span', 'category-order-badge is-fully-hidden', '完全隐藏');
      badge.title = '前台任何人都看不到（包括管理员）；仅后台仍可维护';
      top.appendChild(badge);
    }

    const controls = el('div', 'order-controls');
    const makeButton = (text, label, locked, handler, danger = false) => {
      const button = el('button', `icon-btn${danger ? ' danger' : ''}`, text);
      button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
      button.dataset.locked = locked ? '1' : '0'; button.disabled = locked || state.busy;
      button.addEventListener('click', handler);
      return button;
    };
    controls.appendChild(makeButton('↑', `上移分类 ${entry.name}`, index === 0, () => moveCategory(index, -1)));
    controls.appendChild(makeButton('↓', `下移分类 ${entry.name}`, index === state.categoryDraft.length - 1, () => moveCategory(index, 1)));
    const removeLocked = count > 0;
    controls.appendChild(makeButton('✕', removeLocked ? `分类“${entry.name}”还有 ${count} 个图标，请先到“图标管理”删除这些图标` : `删除空分类 ${entry.name}`, removeLocked, () => removeEmptyCategory(index), true));
    top.appendChild(controls);
    item.appendChild(top);

    const field = el('label', 'category-title-field');
    field.appendChild(el('span', '', '显示标题'));
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'category-title-input'; input.maxLength = 120;
    input.value = entry.title; input.placeholder = entry.name; input.autocomplete = 'off'; input.spellcheck = false;
    input.disabled = state.busy;
    input.setAttribute('aria-label', `分类“${entry.name}”的显示标题`);
    input.addEventListener('input', () => {
      entry.title = input.value;
      state.categoryDraftDirty = true;
      titleText.textContent = input.value.trim() || entry.name;
      const reset = $('reset-category-order'); if (reset) reset.disabled = false;
      renderCategorySelect($('category-select')?.value);
      renderMoveTargetOptions();
      setCategoryStatus('显示标题已修改并加入草稿箱，点击底部“统一保存并发布”生效。', '');
    });
    field.appendChild(input);
    const optionsRow = el('div', 'category-options-row');
    optionsRow.appendChild(field);

    const visibilityField = el('label', 'category-visibility-field');
    visibilityField.appendChild(el('span', '', '可见性'));
    const visibilitySelect = document.createElement('select');
    visibilitySelect.className = 'category-visibility-select';
    visibilitySelect.disabled = state.busy;
    visibilitySelect.setAttribute('aria-label', `分类“${entry.name}”的前台可见性`);
    const visibilityOptions = [
      ['public', '公开 · 所有人可见'],
      ['adminOnly', '仅管理员可见'],
      ['hidden', '完全隐藏 · 任何人不可见'],
    ];
    for (const [value, text] of visibilityOptions) {
      const option = document.createElement('option'); option.value = value; option.textContent = text; visibilitySelect.appendChild(option);
    }
    visibilitySelect.value = entry.visibility || 'public';
    visibilitySelect.addEventListener('change', () => {
      entry.visibility = visibilitySelect.value;
      state.categoryDraftDirty = true;
      renderCategoryManager();
      const message = entry.visibility === 'adminOnly'
        ? `已将“${entry.name}”设为仅管理员可见：未登录访客前台看不到，管理员登录后可见。`
        : entry.visibility === 'hidden'
          ? `已将“${entry.name}”设为完全隐藏：前台任何人（包括管理员）都看不到，仅后台图标管理可维护。`
          : `已将“${entry.name}”设为公开：所有访客可见。`;
      setCategoryStatus(`${message}已记入草稿箱，点击底部“统一保存并发布”生效。`, '');
    });
    visibilityField.appendChild(visibilitySelect);
    optionsRow.appendChild(visibilityField);
    item.appendChild(optionsRow);

    item.addEventListener('dragover', (event) => {
      if (state.busy || !state.draggingCategory || state.draggingCategory === entry.name) return;
      event.preventDefault();
      const rect = item.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      item.classList.toggle('drag-over-before', !after);
      item.classList.toggle('drag-over-after', after);
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over-before', 'drag-over-after'));
    item.addEventListener('drop', (event) => {
      const dragged = state.draggingCategory;
      if (state.busy || !dragged || dragged === entry.name) return;
      event.preventDefault();
      const rect = item.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      state.draggingCategory = null;
      item.classList.remove('drag-over-before', 'drag-over-after');
      reorderCategory(dragged, entry.name, after);
    });

    host.appendChild(item);
  });
  renderCategorySelect($('category-select')?.value);
  renderMoveTargetOptions();
  updateActionButtons();
}

function handleAddCategory() {
  if (state.busy) return;
  try {
    const result = addCategoryEntry(state.categoryDraft, $('category-new-name').value, $('category-new-title').value);
    state.categoryDraft = result.entries;
    state.categoryDraftDirty = true;
    $('category-new-name').value = '';
    $('category-new-title').value = '';
    renderCategoryManager();
    if (result.registeredExisting) {
      setCategoryStatus(`已把现有图标文件夹“${result.entry.name}”登记到分类草稿，点击底部“统一保存并发布”生效。`, 'ok');
    } else {
      setCategoryStatus(`已新增分类“${result.entry.name}”到草稿箱；现在就可到“上传图标”选择它并添加文件，全部更改在底部统一推送后生效。`, 'ok');
    }
  } catch (error) {
    setCategoryStatus(errorMessage(error), 'error');
    $(String(error.message).includes('标题') ? 'category-new-title' : 'category-new-name').focus();
  }
}

function moveCategory(index, offset) {
  if (state.busy) return;
  const next = moveCategoryEntry(state.categoryDraft, index, offset);
  if (next === state.categoryDraft) return;
  state.categoryDraft = next;
  state.categoryDraftDirty = true;
  renderCategoryManager();
  setCategoryStatus('分类顺序已调整并记入草稿箱，点击底部“统一保存并发布”生效。', '');
}

function reorderCategory(draggedName, targetName, placeAfter) {
  if (state.busy) return;
  const next = reorderCategoryEntry(state.categoryDraft, draggedName, targetName, placeAfter);
  if (next === state.categoryDraft) return;
  state.categoryDraft = next;
  state.categoryDraftDirty = true;
  renderCategoryManager();
  setCategoryStatus('分类顺序已调整并记入草稿箱，点击底部“统一保存并发布”生效。', '');
}

function removeEmptyCategory(index) {
  if (state.busy) return;
  const entry = state.categoryDraft[index];
  if (!entry) return;
  const count = categoryIconCount(entry.name);
  if (count > 0) {
    setCategoryStatus(`分类“${entry.name}”还有 ${count} 个图标，请先到“图标管理”把这些图标加入待删除草稿并统一发布后方可移除分类。`, 'error');
    return;
  }
  const queued = state.queue.filter((item) => item.category === entry.name).length;
  if (queued > 0) {
    setCategoryStatus(`分类“${entry.name}”的上传草稿箱里还有 ${queued} 个图标，请先把这些文件改选其它分类或移出队列，再移除分类。`, 'error');
    return;
  }
  state.categoryDraft = state.categoryDraft.filter((_, i) => i !== index);
  state.categoryDraftDirty = true;
  renderCategoryManager();
  setCategoryStatus(`已从草稿箱移除分类“${entry.name}”，点击底部“统一保存并发布”生效。`, '');
}

function resetCategoryDraft() {
  if (state.busy || !state.categoryDraftDirty) return;
  // 已登记标题按文件顺序在前；尚未登记标题的实际文件夹保留在末尾；三态可见性恢复为上次保存的 category-visibility.json
  state.categoryDraft = applyVisibilityFlags(mergeCategoryEntries(state.categorySavedEntries, state.categories), state.categoryVisibilitySaved);
  state.categoryDraftDirty = false;
  state.draggingCategory = null;
  renderCategoryManager();
  setCategoryStatus('已恢复为上次保存的分类顺序、显示标题与隐藏设置。', '');
}

const presetButtonTimers = new WeakMap();
function flashPresetButton(button, text) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.textContent = text;
  button.classList.add('is-done');
  clearTimeout(presetButtonTimers.get(button));
  presetButtonTimers.set(button, setTimeout(() => {
    button.textContent = button.dataset.label;
    button.classList.remove('is-done');
  }, 1500));
}

async function copyAdminText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* 权限不可用时回退 execCommand */ }
  try {
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select(); area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); area.remove(); return ok;
  } catch { return false; }
}

/** CDN 基地址候选：仓库坐标取当前构建环境注入的 REPO，发布分支取当前 config.yml，不写死任何仓库。 */
function renderCdnBasePresets() {
  const host = $('cdn-base-presets');
  if (!host) return;
  host.textContent = '';
  const branch = String(state.config?.deployment?.branch || 'Web').trim() || 'Web';
  let presets;
  try { presets = buildCdnBasePresets({ owner: REPO.owner, repo: REPO.name, branch }); }
  catch (error) { host.appendChild(el('p', 'muted', `无法生成 CDN 候选地址：${errorMessage(error)}`)); return; }
  const head = el('div', 'cdn-presets-head');
  head.appendChild(el('strong', '', '可用基地址'));
  const desc = el('small', '');
  desc.append(el('code', '', `${REPO.owner}/${REPO.name}`), ' @ ', el('code', '', branch));
  head.appendChild(desc);
  host.appendChild(head);
  for (const preset of presets) {
    const row = el('div', 'cdn-preset');
    row.dataset.cdnPreset = preset.id;
    const main = el('div', 'cdn-preset-main');
    const title = el('div', 'cdn-preset-title');
    title.appendChild(el('span', 'cdn-preset-vendor', preset.vendor));
    main.appendChild(title);
    const url = el('code', 'cdn-preset-url', preset.url);
    url.title = '点击复制此基地址'; url.tabIndex = 0; url.setAttribute('role', 'button');
    url.setAttribute('aria-label', `复制 ${preset.vendor} 基地址`);
    main.appendChild(url);
    const actions = el('div', 'cdn-preset-actions');
    const use = el('button', 'cdn-preset-btn', '填入'); use.type = 'button'; use.title = '填入到 CDN 基地址输入框';
    const copy = el('button', 'cdn-preset-btn primary', '复制'); copy.type = 'button'; copy.title = '复制此基地址';
    const doCopy = async (button) => flashPresetButton(button, (await copyAdminText(preset.url)) ? '已复制' : '复制失败');
    copy.addEventListener('click', () => { void doCopy(copy); });
    url.addEventListener('click', () => { void doCopy(copy); });
    url.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void doCopy(copy); } });
    use.addEventListener('click', () => {
      const input = $('setting-cdn-base'); input.value = preset.url; input.dispatchEvent(new Event('input', { bubbles: true }));
      flashPresetButton(use, '已填入'); input.focus();
    });
    actions.append(use, copy);
    row.append(main, actions);
    host.appendChild(row);
  }
}

function fillSettingsForm() {
  applySettingsFormValues(formFromSiteConfig(state.config || {}));
}

/** 将完整的设置表单值（服务器配置或本机草稿快照）写入页面与字体/页脚草稿。 */
function applySettingsFormValues(form) {
  $('setting-title').value = form.title;
  $('setting-description').value = form.description;
  $('setting-favicon').value = form.favicon;
  $('setting-footer').value = form.footer;
  $('setting-footer-link').value = form.footerLink;
  $('setting-start-date').value = form.startYear;
  $('setting-cdn-enabled').checked = form.cdnEnabled !== false;
  $('setting-github-enabled').checked = form.githubEnabled !== false;
  $('setting-cdn-mode').value = form.cdnDefaultMode;
  $('setting-cdn-base').value = form.cdnBaseUrl;
  renderCdnBasePresets();
  syncCdnControls();
  state.fontsDraft = cloneSiteFonts(form.fonts || defaultSiteFonts());
  renderFontsEditor();
  const social = form.footerSocial || defaultFooterSocial();
  state.footerDraft = { secondLineEnabled: Boolean(social.secondLineEnabled), links: cloneFooterLinks(social.links) };
  $('footer-second-line-enabled').checked = state.footerDraft.secondLineEnabled;
  renderFooterEditor();
}

/** 线路开关联动：CDN 与 GitHub Raw 各自独立；关闭某条线路时禁用对应默认选项，原默认值回退直连。 */
function syncCdnControls() {
  const toggle = $('setting-cdn-enabled');
  const githubToggle = $('setting-github-enabled');
  const mode = $('setting-cdn-mode');
  const base = $('setting-cdn-base');
  const pill = $('cdn-state-pill');
  const githubPill = $('github-state-pill');
  const block = $('cdn-settings-block');
  if (!toggle || !mode || !base) return;
  const enabled = toggle.checked;
  const githubEnabled = githubToggle ? githubToggle.checked : true;
  const cdnOption = mode.querySelector('option[value="cdn"]');
  const githubOption = mode.querySelector('option[value="github"]');
  if (cdnOption) cdnOption.disabled = !enabled;
  if (githubOption) githubOption.disabled = !githubEnabled;
  if (!enabled && mode.value === 'cdn') mode.value = 'direct';
  if (!githubEnabled && mode.value === 'github') mode.value = 'direct';
  mode.disabled = state.busy;
  base.disabled = state.busy || !enabled;
  if (block) block.classList.toggle('is-disabled', !enabled);
  if (pill) { pill.textContent = enabled ? 'CDN 已启用' : 'CDN 已关闭'; pill.classList.toggle('is-off', !enabled); }
  if (githubPill) { githubPill.textContent = githubEnabled ? 'GitHub Raw 已启用' : 'GitHub Raw 已关闭'; githubPill.classList.toggle('is-off', !githubEnabled); }
}

/* ------------------------------ 在线字体编辑器（照搬 Gallery / HomePage FontRegionEditor） ------------------------------ */

function refreshFontPreview(regionKey, preview) {
  if (!preview || !state.fontsDraft) return;
  const cfgFont = state.fontsDraft[regionKey];
  const meta = FONT_REGION_META.find((item) => item.key === regionKey);
  if (!cfgFont || !meta) return;
  ensurePreviewFontLoaded(cfgFont.fontA, regionKey, 'a');
  ensurePreviewFontLoaded(cfgFont.fontB, regionKey, 'b');
  preview.style.fontFamily = buildFontFamilyStack(cfgFont.fontA, cfgFont.fontB, regionKey);
}

function renderFontsEditor() {
  const host = $('fonts-editor');
  host.textContent = '';
  if (!state.fontsDraft) state.fontsDraft = defaultSiteFonts();
  for (const meta of FONT_REGION_META) {
    const key = meta.key;
    const cfgFont = state.fontsDraft[key];
    const row = el('div', 'font-region');
    row.dataset.fontRegion = key;

    const head = el('div', 'font-region-head');
    const title = el('div', 'font-region-title');
    title.appendChild(el('strong', '', meta.title));
    title.appendChild(el('span', '', meta.note));
    head.appendChild(title);
    row.appendChild(head);

    const grid = el('div', 'font-pair-grid');
    const makePresetSelect = (presets, field, label) => {
      const select = document.createElement('select');
      select.className = 'font-control'; select.setAttribute('aria-label', label);
      const custom = el('option', '', '当前为自定义（见下方输入框）'); custom.value = '__custom__'; custom.disabled = true; select.appendChild(custom);
      for (const preset of presets) { const option = el('option', '', preset.label); option.value = preset.value; select.appendChild(option); }
      select.value = matchFontPreset(cfgFont[field], presets);
      select.disabled = state.busy;
      return select;
    };
    const cnSelect = makePresetSelect(CN_FONT_PRESETS, 'fontA', `${meta.title}：快速选择中文字体`);
    const enSelect = makePresetSelect(EN_FONT_PRESETS, 'fontB', `${meta.title}：快速选择英文数字字体`);
    grid.appendChild(cnSelect); grid.appendChild(enSelect);

    const makeTextInput = (field, placeholder, label) => {
      const input = document.createElement('input');
      input.type = 'text'; input.className = 'font-control'; input.maxLength = 500;
      input.value = cfgFont[field]; input.placeholder = placeholder; input.autocomplete = 'off'; input.spellcheck = false;
      input.setAttribute('aria-label', label);
      input.disabled = state.busy;
      return input;
    };
    const aInput = makeTextInput('fontA', '自定义中文字体名，或 Google Fonts CSS / 字体文件直链', `${meta.title}：中文字体名或直链`);
    const bInput = makeTextInput('fontB', '自定义英文/数字字体名，或 Google Fonts CSS / 字体文件直链', `${meta.title}：英文数字字体名或直链`);
    grid.appendChild(aInput); grid.appendChild(bInput);
    row.appendChild(grid);

    const preview = el('div', 'font-region-preview', meta.preview);
    preview.dataset.fontPreview = key;
    row.appendChild(preview);
    host.appendChild(row);

    cnSelect.addEventListener('change', () => {
      if (!CN_FONT_PRESETS.some((preset) => preset.value === cnSelect.value)) return;
      cfgFont.fontA = cnSelect.value; aInput.value = cnSelect.value; refreshFontPreview(key, preview);
    });
    enSelect.addEventListener('change', () => {
      if (!EN_FONT_PRESETS.some((preset) => preset.value === enSelect.value)) return;
      cfgFont.fontB = enSelect.value; bInput.value = enSelect.value; refreshFontPreview(key, preview);
    });
    aInput.addEventListener('input', () => { cfgFont.fontA = aInput.value; refreshFontPreview(key, preview); });
    bInput.addEventListener('input', () => { cfgFont.fontB = bInput.value; refreshFontPreview(key, preview); });
    refreshFontPreview(key, preview);
  }
}

/* ------------------------------ Footer 第二行编辑器（照搬 Gallery / HomePage） ------------------------------ */

function createFooterIconElement(iconName) {
  const icons = state.iconData && state.iconData.icons ? state.iconData.icons : {};
  const normalized = String(iconName || '').trim().replace(/^(xicon:|fa:)/i, '');
  const entry = Object.prototype.hasOwnProperty.call(icons, normalized) ? icons[normalized] : null;
  const fallback = Object.prototype.hasOwnProperty.call(icons, 'Link') ? icons.Link : null;
  const chosen = entry || fallback;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'footer-link-icon-svg');
  svg.setAttribute('viewBox', chosen && chosen.viewBox ? chosen.viewBox : '0 0 512 512');
  svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  if (chosen && typeof chosen.body === 'string') {
    // 图标 body 来自构建产物内的受信任 @vicons/fa 数据，不是用户输入
    svg.innerHTML = chosen.body;
  }
  return svg;
}

function renderFooterEditor() {
  const host = $('footer-links-manager');
  host.textContent = '';
  const draft = state.footerDraft || defaultFooterSocial();
  $('footer-second-line-enabled').checked = Boolean(draft.secondLineEnabled);
  if (!draft.links.length) {
    host.appendChild(el('div', 'footer-empty muted', '还没有 Footer 第二行链接，点击上方按钮添加。'));
    updateActionButtons();
    return;
  }
  draft.links.forEach((link, index) => {
    const item = el('div', `footer-edit-item${link.enabled ? '' : ' is-hidden-link'}`);
    const head = el('div', 'footer-edit-head');
    const title = el('div', 'footer-edit-title');
    title.appendChild(el('span', 'footer-link-index', String(index + 1)));
    const nameLabel = el('span', 'footer-edit-name', link.name || '未命名链接');
    title.appendChild(nameLabel);
    if (!link.enabled) title.appendChild(el('span', 'footer-hidden-badge', '已隐藏'));
    head.appendChild(title);

    const controls = el('div', 'footer-edit-controls');
    const toggleLabel = el('label', 'footer-link-toggle');
    toggleLabel.title = link.enabled ? '点击在图标库隐藏' : '点击在图标库显示';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox'; toggle.checked = link.enabled; toggle.disabled = state.busy;
    toggle.setAttribute('aria-label', `显示或隐藏 Footer 第 ${index + 1} 个链接`);
    toggle.addEventListener('change', () => { link.enabled = toggle.checked; renderFooterEditor(); });
    toggleLabel.appendChild(toggle);
    toggleLabel.appendChild(el('span', '', link.enabled ? '显示' : '隐藏'));
    controls.appendChild(toggleLabel);

    const makeButton = (text, label, locked, handler, danger = false) => {
      const button = el('button', `icon-btn${danger ? ' danger' : ''}`, text);
      button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
      button.dataset.locked = locked ? '1' : '0'; button.disabled = locked || state.busy;
      button.addEventListener('click', handler);
      return button;
    };
    controls.appendChild(makeButton('↑', `上移 Footer 第 ${index + 1} 个链接`, index === 0, () => moveFooterLink(index, -1)));
    controls.appendChild(makeButton('↓', `下移 Footer 第 ${index + 1} 个链接`, index === draft.links.length - 1, () => moveFooterLink(index, 1)));
    controls.appendChild(makeButton('✕', `删除 Footer 第 ${index + 1} 个链接`, false, () => removeFooterLink(index), true));
    head.appendChild(controls);

    const fields = el('div', 'footer-edit-fields');
    const makeField = (labelText, control) => {
      const label = el('label', 'field');
      label.appendChild(el('span', '', labelText));
      label.appendChild(control);
      return label;
    };
    const nameInput = document.createElement('input');
    nameInput.type = 'text'; nameInput.maxLength = 100; nameInput.value = link.name; nameInput.placeholder = '例如：Github';
    nameInput.autocomplete = 'off'; nameInput.disabled = state.busy;
    nameInput.addEventListener('input', () => { link.name = nameInput.value; nameLabel.textContent = link.name || '未命名链接'; });
    fields.appendChild(makeField('名称', nameInput));

    const urlInput = document.createElement('input');
    urlInput.type = 'text'; urlInput.inputMode = 'url'; urlInput.maxLength = 2048; urlInput.value = link.url;
    urlInput.placeholder = 'https://example.com/ 或 mailto:name@example.com'; urlInput.autocomplete = 'off'; urlInput.spellcheck = false;
    urlInput.disabled = state.busy;
    urlInput.addEventListener('input', () => { link.url = urlInput.value; });
    fields.appendChild(makeField('URL', urlInput));

    const iconField = el('div', 'field');
    iconField.appendChild(el('span', '', '图标（xicon）'));
    const iconButton = el('button', 'icon-select');
    iconButton.type = 'button'; iconButton.title = '选择页脚图标'; iconButton.disabled = state.busy;
    iconButton.appendChild(createFooterIconElement(link.icon));
    iconButton.appendChild(el('span', '', link.icon || 'Link'));
    iconButton.addEventListener('click', () => openIconPicker(index));
    iconField.appendChild(iconButton);
    fields.appendChild(iconField);

    item.appendChild(head);
    item.appendChild(fields);
    host.appendChild(item);
  });
  updateActionButtons();
}

function moveFooterLink(index, offset) {
  const links = state.footerDraft.links;
  const target = index + offset;
  if (target < 0 || target >= links.length) return;
  const [item] = links.splice(index, 1);
  if (item) links.splice(target, 0, item);
  renderFooterEditor();
}

function removeFooterLink(index) {
  state.footerDraft.links.splice(index, 1);
  renderFooterEditor();
}

async function loadFooterIcons() {
  if (state.iconData) return;
  try {
    const response = await fetch('./footer-icons.json', { cache: 'force-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data || typeof data.icons !== 'object') throw new Error('图标数据格式无效');
    state.iconData = data;
  } catch (error) {
    console.warn('加载页脚图标库失败：', errorMessage(error));
    state.iconData = { icons: {}, aliases: {}, names: [] };
  }
}

function renderIconGrid(query) {
  const grid = $('icon-picker-grid');
  grid.textContent = '';
  const names = searchFooterIcons(state.iconData || {}, query);
  const hasIcons = state.iconData && state.iconData.names && state.iconData.names.length > 0;
  $('icon-picker-status').textContent = hasIcons
    ? `${names.length} 个图标${names.length ? ' · 点击选择' : ''}`
    : '图标库未加载，链接仍可保存，未知图标在页脚回退为 Link。';
  if (!names.length) { grid.appendChild(el('div', 'icon-picker-empty', hasIcons ? '没有匹配的图标，试试中文别名或英文名称。' : '暂无图标数据')); return; }
  const current = ((state.footerDraft && state.footerDraft.links[state.iconTargetIndex]?.icon) || '').replace(/^(xicon:|fa:)/i, '');
  for (const name of names) {
    const option = el('button', `icon-option${name === current ? ' selected' : ''}`);
    option.type = 'button'; option.title = name; option.setAttribute('aria-label', `选择图标 ${name}`);
    option.appendChild(createFooterIconElement(name));
    option.appendChild(el('span', '', name));
    option.addEventListener('click', () => {
      const link = state.footerDraft && state.footerDraft.links[state.iconTargetIndex];
      if (link) { link.icon = name; closeIconPicker(); renderFooterEditor(); }
    });
    grid.appendChild(option);
  }
}

function openIconPicker(index) {
  if (state.busy || !state.footerDraft || !state.footerDraft.links[index]) return;
  state.iconTargetIndex = index;
  $('icon-picker-search').value = '';
  renderIconGrid('');
  $('icon-picker').hidden = false;
  $('icon-picker-search').focus();
}

function closeIconPicker() {
  $('icon-picker').hidden = true;
  state.iconTargetIndex = null;
}

/* ------------------------------------------------------------------ 交互状态 / 保存与发布状态 */

function updateActionButtons() {
  const saveBtn = $('save-settings-btn'); if (saveBtn) saveBtn.disabled = state.busy;
  const uploadBtn = $('upload-btn'); if (uploadBtn) { uploadBtn.disabled = state.busy || state.queue.length === 0; uploadBtn.textContent = state.queue.length ? `查看草稿箱（${state.queue.length}）` : '添加文件后自动进入草稿箱'; }
  document.querySelectorAll('#refresh-btn, #library-refresh-btn').forEach((button) => { button.disabled = state.busy; });
  const fileInput = $('file-input'); if (fileInput) fileInput.disabled = state.busy;
  const categorySelect = $('category-select'); if (categorySelect) categorySelect.disabled = state.busy;
  const addCategoryBtn = $('add-category-btn'); if (addCategoryBtn) addCategoryBtn.disabled = state.busy;
  const resetCategoryBtn = $('reset-category-order'); if (resetCategoryBtn) resetCategoryBtn.disabled = state.busy || !state.categoryDraftDirty;
  document.querySelectorAll('#category-order-list .icon-btn').forEach((button) => {
    button.disabled = state.busy || button.dataset.locked === '1';
  });
  document.querySelectorAll('#category-order-list .order-drag-handle').forEach((handle) => { handle.draggable = !state.busy; });
  document.querySelectorAll('#category-order-list .category-visibility-select').forEach((select) => { select.disabled = state.busy; });
  document.querySelectorAll('.queue-remove').forEach((button) => { button.disabled = state.busy; });
  document.querySelectorAll('.media-rename-btn, .media-rename-save, .media-rename-cancel, .media-rename-input, .media-draft-undo').forEach((control) => { control.disabled = state.busy; });
  const deleteBtn = $('delete-btn');
  if (deleteBtn) {
    const checked = document.querySelectorAll('#icon-library .delete-check:checked');
    deleteBtn.disabled = state.busy || checked.length === 0;
    deleteBtn.textContent = checked.length ? `标记删除（${checked.length}）` : '标记删除所选';
    deleteBtn.title = '只加入待保存列表，不会立即推送；之后可在底部统一保存并发布';
  }
  const moveTarget = $('library-move-target'); const moveBtn = $('move-icons-btn');
  if (moveTarget) moveTarget.disabled = state.busy || moveTarget.options.length === 0;
  if (moveBtn) {
    const checkedCount = document.querySelectorAll('#icon-library .delete-check:checked').length;
    moveBtn.disabled = state.busy || checkedCount === 0 || !moveTarget || !moveTarget.value;
    moveBtn.textContent = checkedCount ? `移动所选（${checkedCount}）` : '批量移动';
    moveBtn.title = '把勾选的图标加入待移动草稿；最后在底部草稿箱统一保存并发布';
  }
  const footerCount = state.footerDraft && state.footerDraft.links ? state.footerDraft.links.length : 0;
  $('add-footer-link').disabled = state.busy || footerCount >= MAX_FOOTER_LINKS;
  $('add-footer-link').textContent = `＋ 添加链接（${footerCount}/${MAX_FOOTER_LINKS}）`;
  document.querySelectorAll('#footer-links-manager input, #footer-links-manager button').forEach((control) => {
    control.disabled = state.busy || control.dataset.locked === '1';
  });
  document.querySelectorAll('#fonts-editor .font-control').forEach((control) => { control.disabled = state.busy; });
  document.querySelectorAll('#settings-form input, #settings-form select, #settings-form textarea').forEach((control) => {
    control.disabled = state.busy;
  });
  syncCdnControls();
  updateSelectionUI();
  updateGlobalDraftUI();
}

function updateSelectionUI() {
  const boxes = Array.from(document.querySelectorAll('#icon-library .delete-check'));
  const selected = boxes.filter((box) => box.checked);
  const selectAll = $('select-all-media');
  if (selectAll) {
    selectAll.disabled = state.busy || boxes.length === 0;
    selectAll.checked = boxes.length > 0 && selected.length === boxes.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < boxes.length;
  }
  const summary = $('selection-summary');
  if (summary) summary.textContent = boxes.length ? `已选 ${selected.length} / ${boxes.length} 项` : '暂无可管理的图标';
  updateLibraryDraftUI();
}

function focusDraftBox() {
  const box = $('draft-save-bar'); if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (state.queue.length) setDraftStatus(`已把 ${state.queue.length} 个图标保存在本地上传草稿中，可继续添加或切换其它页面；最后点击“统一保存并发布”。`, '');
}

/** 清空全部草稿，只恢复本地界面到上次保存状态，不访问 GitHub。 */
function handleDiscardAllDrafts() {
  if (state.busy) return;
  const draft = getGlobalDraftState();
  if (!draft.total && !state.renameTargetPath) return;
  const lines = ['确定清空整个草稿箱吗？', ''];
  if (draft.uploads) lines.push(`• 放弃 ${draft.uploads} 个待上传图标`);
  if (draft.renames) lines.push(`• 放弃 ${draft.renames} 个待重命名草稿`);
  if (draft.moves) lines.push(`• 放弃 ${draft.moves} 个待移动草稿`);
  if (draft.deletes) lines.push(`• 放弃 ${draft.deletes} 个待删除草稿`);
  if (draft.titlesChanged) lines.push('• 恢复分类标题与顺序');
  if (draft.visibilityChanged) lines.push('• 恢复分类可见性');
  if (draft.settingsDirty) lines.push('• 恢复站点、字体与页脚设置');
  lines.push('', '只会恢复本地界面，不会修改 GitHub，也不会影响已经发布的内容。');
  if (!window.confirm(lines.join('\n'))) return;
  state.queue = []; state.lastUploaded = null;
  resetNewCategoryInputs(); resetIconDrafts();
  state.categoryDraft = applyVisibilityFlags(mergeCategoryEntries(state.categorySavedEntries, state.categories), state.categoryVisibilitySaved);
  state.categoryDraftDirty = false; state.draggingCategory = null;
  fillSettingsForm();
  renderQueue(); renderLibrary(); renderCategoryManager(); renderCategorySelect();
  $('category-add-progress').textContent = ''; $('category-add-progress').className = 'muted';
  showBanner('');
  state.draftUiSignature = null;
  void clearPersistedDraft();
  updateActionButtons();
  setDraftStatus('草稿箱已清空，所有内容恢复为上次保存状态，本机自动保存的草稿也已删除。', '');
}

/**
 * 草稿箱唯一出口：一次校验、一次确认、一次 publishCommit。
 * 聚合 config.yml、category-titles/visibility、上传文件、多个重命名与删除；任何校验错误在联网前整体拒绝。
 */
async function handlePublishAllDrafts() {
  if (state.busy) return;
  showBanner('');
  let prepared;
  try {
    if (!state.config) throw new Error('后台配置尚未加载完成，请稍后重试');
    const before = getGlobalDraftState();
    if (!before.total) { setDraftStatus('草稿箱为空，没有需要推送的更改。', ''); return; }
    const nextConfig = applySiteSettings(state.config, collectSettingsForm());
    const configChanged = JSON.stringify(nextConfig) !== JSON.stringify(state.config);
    const configText = configChanged ? serializeSiteConfig(nextConfig) : '';
    const uploadQueue = state.queue.slice();
    // 分类管理里的新增/改名/排序/可见性直接进入同一次提交；上传页内联新建也合并到同一份标题登记中
    let finalEntries = state.categoryDraft.map((entry) => ({ ...entry }));
    let inlineNew = null;
    if (uploadQueue.some((item) => item.category === '__new__')) {
      const resolved = resolveNewQueueCategory();
      if (resolved.needsRegistration) {
        const added = addCategoryEntry(finalEntries, resolved.category, resolved.desiredTitle);
        finalEntries = added.entries;
        inlineNew = { category: added.entry.name, title: added.entry.title };
      } else inlineNew = { category: resolved.category, title: resolved.title };
    }
    const titlesText = serializeCategoryTitles(finalEntries);
    const titlesChanged = titlesText !== state.categorySerializedBaseline;
    const visibilityText = serializeCategoryVisibility({
      adminOnly: state.categoryDraft.filter((entry) => entry.visibility === 'adminOnly').map((entry) => entry.name),
      hidden: state.categoryDraft.filter((entry) => entry.visibility === 'hidden').map((entry) => entry.name),
    });
    const visibilityChanged = visibilityText !== state.categoryVisibilityBaseline;
    let iconPlan = null;
    if (state.iconDraftRenames.size || state.iconDraftMoves.size || state.iconDraftDeletes.size) {
      const existingPaths = state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path);
      iconPlan = buildIconBatchPlan({ existingPaths, renames: state.iconDraftRenames, moves: state.iconDraftMoves, deletions: state.iconDraftDeletes });
    }
    const uploadTargets = [];
    for (const item of uploadQueue) {
      let target;
      if (item.category === '__new__') target = inlineNew;
      else {
        const entry = finalEntries.find((candidate) => candidate.name === item.category);
        if (entry) target = { category: entry.name, title: entry.title || entry.name };
      }
      if (!target) throw new Error(`上传草稿“${item.safeName}”的分类“${item.category}”已不在分类草稿中，请重新选择分类`);
      uploadTargets.push(target);
    }
    const plannedFileCount = (configChanged ? 1 : 0) + (titlesChanged ? 1 : 0) + (visibilityChanged ? 1 : 0) + (iconPlan?.operations.length || 0) + uploadQueue.length;
    // 同一草稿同时有删除与重命名/移动：先单独提交显式删除，腾出旧名称后再写入新副本；普通上传+删除仍按原方式配对分批。
    const hasNewNames = Boolean((iconPlan?.renameCount || 0) + (iconPlan?.moveCount || 0));
    const deleteFirst = hasNewNames ? (iconPlan?.explicitDeletions || []).slice() : [];
    const firstDeleteSet = new Set(deleteFirst);
    const remainingDeletions = (iconPlan?.deletions || []).filter((path) => !firstDeleteSet.has(path));
    const plannedDeletionCount = deleteFirst.length + remainingDeletions.length;
    const batchCount = publishBatchCount(plannedFileCount, remainingDeletions.length, deleteFirst.length);
    prepared = { nextConfig, configChanged, configText, uploadQueue, finalEntries, inlineNew, titlesText, titlesChanged, visibilityText, visibilityChanged, iconPlan, uploadTargets, before, plannedFileCount, plannedDeletionCount, batchCount, deleteFirst, remainingDeletions };
  } catch (error) {
    setDraftStatus(`❌ ${errorMessage(error)}`, 'error');
    showBanner(errorMessage(error), 'error');
    return;
  }
  const { uploadQueue, iconPlan } = prepared;
  const renameCount = iconPlan?.renameCount || 0;
  const moveCount = iconPlan?.moveCount || 0;
  const deleteCount = iconPlan?.deleteCount || 0;
  const lines = ['确定把草稿箱中的全部更改统一保存并发布吗？', ''];
  if (prepared.configChanged) lines.push('• 站点、字体、页脚设置 → config.yml');
  if (prepared.titlesChanged) lines.push('• 分类标题 / 顺序 → category-titles.json');
  if (prepared.visibilityChanged) lines.push('• 分类可见性 → category-visibility.json');
  if (uploadQueue.length) lines.push(`• 上传 ${uploadQueue.length} 个图标：${iconBatchNameList(uploadQueue.map((item) => item.safeName))}`);
  if (renameCount) lines.push(`• 重命名 ${renameCount} 个：${iconBatchNameList(iconPlan.renameOperations.map((op) => `${op.oldName} → ${op.newName}`))}`);
  if (moveCount) lines.push(`• 移动 ${moveCount} 个到指定分类：${iconBatchNameList(iconPlan.moveOperations.map((op) => `${op.oldName} → ${categoryDisplayTitle(op.targetCategory)}${op.newName !== op.oldName || op.overwrite ? ` / ${op.newName}` : ''}${op.overwrite ? '（覆盖移动）' : ''}`), 4)}`);
  const stagedDeletes = Array.from(state.iconDraftDeletes, (path) => path.split('/').pop());
  if (stagedDeletes.length) lines.push(`• 删除 ${stagedDeletes.length} 个：${iconBatchNameList(stagedDeletes)}`);
  if (iconPlan?.overwrittenDeletes.length) lines.push(`  （其中 ${iconPlan.overwrittenDeletes.length} 个旧文件会先删除，再由同批重命名写入原位置：先删除、后重命名）`);
  if (prepared.deleteFirst.length) {
    const deleteFirstBatches = Math.ceil(prepared.deleteFirst.length / 20);
    const writeBatches = publishBatchCount(prepared.plannedFileCount, prepared.remainingDeletions.length);
    lines.push('', `本次同时包含删除与${renameCount ? '重命名' : '移动'}，将严格按“先删除、后${renameCount ? '重命名' : '移动'}”执行：`);
    lines.push(`① 先用 ${deleteFirstBatches} 个连续提交删除已标记的 ${prepared.deleteFirst.length} 个旧图标；`);
    lines.push(`② 再用 ${writeBatches} 个连续提交写入 ${prepared.plannedFileCount} 个文件内容，并清理 ${prepared.remainingDeletions.length} 个重命名/移动后的旧路径。`);
    lines.push(`共 ${prepared.batchCount} 个连续提交，全部生成后只更新一次 ${REPO.branch} 分支引用并触发一次自动构建发布；全部批次成功前线上内容不会改变。重命名或移动前的旧链接会失效。`);
  } else if (prepared.batchCount > 1) {
    lines.push('', `本次需写入 ${prepared.plannedFileCount} 个文件内容并处理 ${prepared.plannedDeletionCount} 个旧路径删除，超过单批上限 21 个文件内容 / 20 个删除路径。`);
    lines.push(`将自动拆分为 ${prepared.batchCount} 个连续提交分批构建，最后只更新一次 ${REPO.branch} 分支引用并触发一次自动构建发布；全部批次成功前线上内容不会改变。重命名或移动前的旧链接会失效。`);
  } else {
    lines.push('', `以上全部内容只发起一次 Git 提交到 ${REPO.branch} 分支，推送后自动构建发布；重命名或移动前的旧链接会失效。`);
  }
  if (!window.confirm(lines.join('\n'))) return;

  setBusy(true);
  try {
    let token;
    try { token = await getValidToken(); } catch (error) { explainFailure(error); setDraftStatus(`❌ ${errorMessage(error)}`, 'error'); return; }
    const files = [];
    if (prepared.configChanged) files.push({ path: CONFIG_FILE_PATH, base64: encodeBase64Utf8(prepared.configText) });
    if (prepared.titlesChanged) files.push({ path: CATEGORY_TITLES_PATH, base64: encodeBase64Utf8(prepared.titlesText) });
    if (prepared.visibilityChanged) files.push({ path: CATEGORY_VISIBILITY_PATH, base64: encodeBase64Utf8(prepared.visibilityText) });
    // 重命名：只读取各原图标 blob，写到新路径；旧路径或删除项合并进同一份 deletions
    if (iconPlan) {
      const fileByPath = new Map(state.categories.flatMap((category) => category.files.map((file) => [file.path, file])));
      for (let i = 0; i < iconPlan.operations.length; i++) {
        const op = iconPlan.operations[i];
        const source = fileByPath.get(op.oldPath);
        if (!source || !source.sha) throw new Error(`缺少原图标“${op.oldName}”的内容标识，请刷新内容后重试`);
        const step = `读取待重命名/移动原文件 ${i + 1}/${iconPlan.operations.length}：${op.oldName} → ${op.newName}`;
        setDraftStatus(step, ''); setPublishStatus('publishing', step);
        const base64 = await readRepositoryBlobBase64(token, REPO.owner, REPO.name, source.sha);
        files.push({ path: op.newPath, base64 });
      }
    }
    // 上传：先用现有文件 + 同批重命名目标预约路径，自动避开任何新目标；同名仍自动追加序号
    const reservedPaths = new Set(state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path));
    if (iconPlan) for (const op of iconPlan.operations) reservedPaths.add(op.newPath);
    const categoryTotals = new Map();
    for (let i = 0; i < uploadQueue.length; i++) {
      const item = uploadQueue[i]; const target = prepared.uploadTargets[i];
      const unique = uniqueIconUploadPath(target.category, sanitizeIconFileName(item.safeName), reservedPaths);
      reservedPaths.add(unique.path);
      const step = `读取上传草稿 ${i + 1}/${uploadQueue.length}：${unique.name} → ${target.title}`;
      setDraftStatus(step, ''); setPublishStatus('publishing', step);
      const base64 = await fileToBase64(item.file);
      files.push({ path: unique.path, base64 });
      const stat = categoryTotals.get(target.category) || { name: target.category, title: target.title, count: 0 };
      stat.count += 1; categoryTotals.set(target.category, stat);
    }
    const uploadedGroups = Array.from(categoryTotals.values());
    const deletions = prepared.remainingDeletions;
    const parts = [];
    if (prepared.configChanged) parts.push('update site settings');
    if (prepared.titlesChanged || prepared.visibilityChanged) parts.push('update categories');
    if (uploadQueue.length) parts.push(`upload ${uploadQueue.length} icon${uploadQueue.length > 1 ? 's' : ''}`);
    if (renameCount) parts.push(`rename ${renameCount} icon${renameCount > 1 ? 's' : ''}`);
    if (moveCount) parts.push(`move ${moveCount} icon${moveCount > 1 ? 's' : ''}`);
    if (deleteCount) parts.push(`delete ${deleteCount} icon${deleteCount > 1 ? 's' : ''}`);
    const message = `Draft box: ${parts.join(', ')} via IconsHub admin`;
    // 有重命名/移动时，显式删除先单独成批；随后才写元数据、新副本与上传图标，并携带剩余旧路径清理。
    const commitBatches = planPublishBatches({ files, deletions, deleteFirst: prepared.deleteFirst, message });
    const totalBatches = commitBatches.length;
    setDraftStatus(totalBatches > 1 ? `共需 ${totalBatches} 批，正在准备分批推送…` : '正在一次提交草稿箱全部更改…', '');
    const result = await publishCommitBatches({
      token, owner: REPO.owner, repo: REPO.name, branch: REPO.branch,
      batches: commitBatches,
      onProgress: (event) => { setPublishStatus('publishing', event.text); setDraftStatus(event.text, ''); },
    });
    const short = result.commitSha.slice(0, 7);
    const commitCount = Array.isArray(result.commits) ? result.commits.length : totalBatches;
    // 提交已成功：只清空本地草稿，再刷新仓库内容；即使刷新暂时失败也不会误导为需要重推
    state.queue = []; state.lastUploaded = uploadQueue.length ? { count: uploadQueue.length, categories: uploadedGroups } : null;
    resetNewCategoryInputs(); resetIconDrafts(); state.categoryDraftDirty = false;
    await clearPersistedDraft();
    const summary = [];
    if (prepared.configChanged) summary.push('站点设置已更新');
    if (prepared.titlesChanged || prepared.visibilityChanged) summary.push('分类设置已更新');
    if (uploadQueue.length) summary.push(`上传 ${uploadQueue.length} 个图标`);
    if (renameCount) summary.push(`重命名 ${renameCount} 个`);
    if (moveCount) summary.push(`移动 ${moveCount} 个图标到「${iconBatchNameList(Array.from(new Set(iconPlan.moveOperations.map((op) => categoryDisplayTitle(op.targetCategory)))), 3)}」`);
    if (deleteCount) summary.push(`删除 ${deleteCount} 个`);
    if (iconPlan?.overwrittenDeletes.length) summary.push(`${iconPlan.overwrittenDeletes.length} 个旧名称已先删除、再由重命名写入`);
    const successMessage = commitCount > 1
      ? `已从草稿箱自动分批推送 ${commitCount} 个连续提交（最后 ${short}）：${summary.join('、')}。只更新一次分支，正在自动构建发布。`
      : `已从草稿箱统一提交 ${short}：${summary.join('、')}。正在自动构建发布。`;
    state.draftUiSignature = null;
    setDraftStatus(commitCount > 1 ? `✅ 已分批推送 ${commitCount} 个提交，最后 ${short}，等待自动发布` : `✅ 已提交 ${short}，等待自动发布`, 'success');
    showBanner(successMessage, 'ok');
    try { await loadWorkspace(uploadedGroups[0]?.name || null); }
    catch (refreshError) {
      console.warn('草稿已提交但刷新内容失败：', refreshError);
      showBanner(`✅ 已从草稿箱推送${commitCount > 1 ? ` ${commitCount} 个分批提交` : ` ${short}`}，但刷新后台内容失败：${errorMessage(refreshError)}。请稍后点“刷新内容”，不要重复提交。`, 'warn');
    }
    void watchPublish(result.commitSha, '草稿箱全部更改已发布上线', 'draft');
  } catch (error) {
    const detail = errorMessage(error);
    explainFailure(error);
    setDraftStatus(state.token ? `❌ ${detail}（草稿箱内容完整保留，可修正后重试）` : `❌ ${detail}`, 'error');
    updateActionButtons();
  } finally { setBusy(false); }
}

/** 底部统一保存栏：所有重命名、删除只是本地草稿；这里汇总数量并控制保存 / 放弃按钮。 */
function updateLibraryDraftUI() {
  const renameCount = state.iconDraftRenames.size;
  const deleteCount = state.iconDraftDeletes.size;
  const total = renameCount + deleteCount;
  const saveBtn = $('save-library-btn'); const discardBtn = $('discard-library-btn');
  const title = $('library-save-title'); const hint = $('library-save-hint');
  const targets = new Set(Array.from(state.iconDraftRenames.values(), (draft) => draft.newPath));
  const coveredDeletes = Array.from(state.iconDraftDeletes).filter((path) => targets.has(path)).length;
  if (saveBtn) { saveBtn.disabled = state.busy || total === 0; saveBtn.textContent = total ? `保存并发布（${total}）` : '保存并发布'; }
  if (discardBtn) discardBtn.disabled = state.busy || (total === 0 && !state.renameTargetPath);
  if (title) title.textContent = total ? `保存图标更改并发布（${total} 项）` : '保存图标更改并发布';
  if (hint) hint.textContent = total ? `待重命名 ${renameCount} 个 · 待删除 ${deleteCount} 个${coveredDeletes ? `（其中 ${coveredDeletes} 个将由新名称覆盖）` : ''} · 尚未推送` : '重命名或删除先记入草稿；确认后一次提交并自动发布。';
}

function resetIconDrafts() {
  state.iconDraftRenames.clear(); state.iconDraftMoves.clear(); state.iconDraftDeletes.clear(); state.renameTargetPath = null;
}

/* ------------------------------------------------------------------ 全站草稿箱：全部后台更改先暂存，底部一次确认、一次提交 */

function setDraftStatus(message, type = '') {
  const box = $('draft-status');
  if (!box) return;
  box.textContent = message;
  box.className = type ? `muted is-${type}` : 'muted';
}

/** 比较分类草稿与上次保存的标题/顺序和可见性；即使是空的非法草稿也算待处理，交给统一保存时校验。 */
function getCategoryDraftFileState() {
  let titlesChanged = false; let visibilityChanged = false;
  try { titlesChanged = serializeCategoryTitles(state.categoryDraft) !== state.categorySerializedBaseline; }
  catch { titlesChanged = true; }
  try {
    const visibilityText = serializeCategoryVisibility({
      adminOnly: state.categoryDraft.filter((entry) => entry.visibility === 'adminOnly').map((entry) => entry.name),
      hidden: state.categoryDraft.filter((entry) => entry.visibility === 'hidden').map((entry) => entry.name),
    });
    visibilityChanged = visibilityText !== state.categoryVisibilityBaseline;
  } catch { visibilityChanged = true; }
  return { titlesChanged, visibilityChanged };
}

/** 站点 / 字体 / 页脚表单与上次保存的 config.yml 是否存在语义差异（不写文件、不依赖输入框顺序）。 */
function hasSettingsFormDraft() {
  if (!state.config) return false;
  try { return JSON.stringify(applySiteSettings(state.config, collectSettingsForm())) !== JSON.stringify(state.config); }
  catch { return true; }
}

/** 草稿箱实时汇总所有模块的本地草稿；不发起任何网络请求。 */
function getGlobalDraftState() {
  if (!state.config) return { ready: false, total: 0, uploads: 0, renames: 0, moves: 0, deletes: 0, settingsDirty: false, titlesChanged: false, visibilityChanged: false, categoryDirty: false };
  const category = getCategoryDraftFileState();
  const settingsDirty = hasSettingsFormDraft();
  const uploads = state.queue.length;
  const renames = state.iconDraftRenames.size;
  const moves = state.iconDraftMoves.size;
  const deletes = state.iconDraftDeletes.size;
  const categoryDirty = category.titlesChanged || category.visibilityChanged;
  return { ready: true, total: uploads + renames + moves + deletes + (categoryDirty ? 1 : 0) + (settingsDirty ? 1 : 0), uploads, renames, moves, deletes, settingsDirty, ...category, categoryDirty };
}

/* ------------------------------ 草稿箱本机持久化（IndexedDB，刷新/暂时断网不丢；成功后删除） ------------------------------ */

function draftStorageScope() {
  if (!state.user || !state.user.login) return '';
  return `iconshub-admin-draft::${REPO.owner}/${REPO.name}@${REPO.branch}::${String(state.user.login).toLowerCase()}`;
}

function setDraftPersistState(text, kind = '') {
  const box = $('draft-persist-state');
  if (!box) return;
  box.textContent = text;
  box.className = `draft-persist-state${kind ? ` is-${kind}` : ''}`;
}

/** 取出当前页面所有草稿（包括尚未推送的上传 File 本体）供 IndexedDB 结构克隆。 */
function captureDraftSnapshot() {
  const draft = getGlobalDraftState();
  const scope = draftStorageScope();
  if (!draft.ready || !scope) return null;
  const form = collectSettingsForm();
  return {
    version: 1, savedAt: Date.now(), repository: `${REPO.owner}/${REPO.name}@${REPO.branch}`, user: state.user.login,
    base: { configText: state.configText, titles: state.categorySerializedBaseline, visibility: state.categoryVisibilityBaseline, treePaths: state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path) },
    total: draft.total, settingsDirty: draft.settingsDirty, settingsForm: draft.settingsDirty ? form : null,
    categoryDirty: draft.categoryDirty, categoryDraft: draft.categoryDirty ? state.categoryDraft.map((entry) => ({ ...entry })) : null,
    iconRenames: Array.from(state.iconDraftRenames.values(), (item) => ({ ...item })),
    iconMoves: Array.from(state.iconDraftMoves.values(), (item) => ({ ...item })),
    iconDeletes: Array.from(state.iconDraftDeletes),
    uploads: state.queue.map((item) => ({ file: item.file, originalName: item.originalName, safeName: item.safeName, kind: item.kind, size: item.size, category: item.category })),
    uploadForm: {
      selected: $('category-select').value || 'Common',
      title: $('new-category-title').value, name: $('new-category-name').value,
      folderTouched: Boolean(state.newCategoryFolderTouched),
    },
  };
}

async function persistDraftRevision(revision) {
  if (revision !== draftSaveRevision) return;
  const scope = draftStorageScope();
  if (!scope) return;
  let snapshot;
  try { snapshot = captureDraftSnapshot(); }
  catch (error) { setDraftPersistState(`⚠️ 本机暂存快照失败：${errorMessage(error)}`, 'error'); return; }
  if (!snapshot) return;
  const task = draftPersistQueue.catch(() => {}).then(async () => {
    if (revision !== draftSaveRevision) return;
    try {
      if (snapshot.total === 0) await deletePersistedDraft(scope);
      else await savePersistedDraft(scope, snapshot);
      if (revision !== draftSaveRevision) return;
      if (snapshot.total === 0) setDraftPersistState('');
      else setDraftPersistState(`⌛ 已自动暂存到本机 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}（未上云）`, 'saved');
    } catch (error) {
      if (revision === draftSaveRevision) setDraftPersistState(`⚠️ 本机自动暂存失败：${errorMessage(error)}`, 'error');
    }
  });
  draftPersistQueue = task;
  await task;
}

/** 防抖自动保存：任何页签的草稿变化后约 180ms 写入 IndexedDB。 */
function scheduleDraftPersist() {
  if (!state.config || !state.user || !state.user.login || state.busy) return;
  const revision = ++draftSaveRevision;
  clearTimeout(draftSaveTimer);
  setDraftPersistState('⌛ 正在自动暂存草稿到本机…', 'saving');
  draftSaveTimer = setTimeout(() => { draftSaveTimer = null; void persistDraftRevision(revision); }, 180);
}

/** 真正推送成功或用户主动清空后删除本机草稿记录，避免下次刷新恢复已处理内容。 */
async function clearPersistedDraft() {
  clearTimeout(draftSaveTimer); draftSaveTimer = null;
  ++draftSaveRevision;
  const scope = draftStorageScope();
  const task = draftPersistQueue.catch(() => {}).then(async () => { if (scope) await deletePersistedDraft(scope); });
  draftPersistQueue = task;
  try { await task; setDraftPersistState(''); }
  catch (error) { setDraftPersistState(`⚠️ 清理本机草稿记录失败：${errorMessage(error)}`, 'error'); }
}

/** 登录并读取完云端基线后调用一次：按仓库/分支/账号恢复本机草稿；与服务器基线不匹配的部分不强行覆盖。 */
async function restorePersistedDraft() {
  if (state.hasRestoredDraft) return 0;
  state.hasRestoredDraft = true;
  const scope = draftStorageScope();
  if (!scope) return 0;
  let saved;
  try { await draftPersistQueue.catch(() => {}); saved = await loadPersistedDraft(scope); }
  catch (error) { console.warn('读取本机草稿失败：', error); setDraftPersistState(`⚠️ 无法读取本机草稿：${errorMessage(error)}`, 'error'); return 0; }
  if (!saved || saved.version !== 1 || typeof saved !== 'object') return 0;
  const warnings = []; let restored = false;
  const actualPaths = new Set(state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path));
  if (saved.settingsForm && saved.base?.configText === state.configText) {
    try { applySettingsFormValues(saved.settingsForm); restored = true; }
    catch (error) { warnings.push(`站点草稿恢复失败：${errorMessage(error)}`); }
  } else if (saved.settingsForm) warnings.push('站点/字体/页脚设置：云端配置已变化，旧设置草稿未恢复');
  if (Array.isArray(saved.categoryDraft) && saved.base?.titles === state.categorySerializedBaseline && saved.base?.visibility === state.categoryVisibilityBaseline) {
    const restoredEntries = saved.categoryDraft.filter((entry) => entry && typeof entry.name === 'string' && typeof entry.title === 'string').map((entry) => ({ ...entry, visibility: ['public', 'adminOnly', 'hidden'].includes(entry.visibility) ? entry.visibility : 'public' }));
    if (restoredEntries.length) { state.categoryDraft = restoredEntries; state.categoryDraftDirty = true; restored = true; }
  } else if (Array.isArray(saved.categoryDraft)) warnings.push('分类草稿：云端分类基线已变化，旧分类草稿未恢复');
  if (Array.isArray(saved.iconRenames)) {
    for (const item of saved.iconRenames) {
      if (!item || typeof item !== 'object' || !actualPaths.has(item.oldPath) || typeof item.newPath !== 'string' || typeof item.newName !== 'string' || typeof item.category !== 'string') continue;
      state.iconDraftRenames.set(item.oldPath, { category: item.category, oldPath: item.oldPath, oldName: String(item.oldName), newPath: item.newPath, newName: item.newName });
      restored = true;
    }
  }
  if (Array.isArray(saved.iconMoves)) {
    let restoredMoves = 0;
    for (const item of saved.iconMoves) {
      if (!item || typeof item !== 'object' || !actualPaths.has(item.oldPath) || state.iconDraftRenames.has(item.oldPath) || typeof item.newPath !== 'string' || typeof item.targetCategory !== 'string') continue;
      state.iconDraftMoves.set(item.oldPath, { ...item }); restoredMoves += 1;
    }
    if (restoredMoves) {
      try { normalizeIconMoveDrafts(); restored = true; }
      catch { state.iconDraftMoves.clear(); warnings.push('移动草稿：目标分类已有变化，旧移动草稿未恢复'); }
    }
  }
  if (Array.isArray(saved.iconDeletes)) {
    for (const path of saved.iconDeletes) if (actualPaths.has(path) && !state.iconDraftRenames.has(path) && !state.iconDraftMoves.has(path)) { state.iconDraftDeletes.add(path); restored = true; }
  }
  const allowedCategories = new Set(uploadCategoryNames());
  if (Array.isArray(saved.uploads)) {
    for (const item of saved.uploads) {
      if (!item || !item.file || typeof item.file.size !== 'number' || typeof item.safeName !== 'string') continue;
      if (item.category !== '__new__' && !allowedCategories.has(item.category)) continue;
      state.queue.push({ file: item.file, originalName: item.originalName || item.file.name || item.safeName, safeName: item.safeName, kind: item.kind || iconKind(item.safeName), size: item.size || item.file.size, category: item.category });
      restored = true;
    }
  }
  const up = saved.uploadForm || {};
  resetNewCategoryInputs();
  $('new-category-title').value = typeof up.title === 'string' ? up.title : '';
  $('new-category-name').value = typeof up.name === 'string' ? up.name : '';
  state.newCategoryFolderTouched = Boolean(up.folderTouched);
  syncNewCategoryFolderMode();
  const total = restored ? getGlobalDraftState().total : 0;
  if (total > 0) {
    state.draftUiSignature = null; state.lastUploaded = null; state.renameTargetPath = null;
    renderCategoryManager(); renderQueue(); renderLibrary(); renderCategorySelect(up.selected);
    updateActionButtons();
    setDraftStatus(`已从本机浏览器恢复 ${total} 项未发布草稿，上次自动保存于 ${new Date(saved.savedAt || Date.now()).toLocaleString('zh-CN', { hour12: false })}。草稿只保存在本机，尚未上云；请点击“统一保存并发布”。`, 'success');
    setDraftPersistState('⌛ 已从本机恢复草稿（未上云）', 'saved');
    if (warnings.length) showBanner(`已恢复部分草稿；${warnings.join('；')}。`, 'warn');
    return total;
  }
  return 0;
}

function updateGlobalDraftUI() {
  const publishBtn = $('publish-all-btn'); const discardBtn = $('discard-all-btn');
  if (!publishBtn || !discardBtn) return;
  const draft = getGlobalDraftState();
  const signature = draft.ready ? JSON.stringify([draft.uploads, draft.renames, draft.moves, draft.deletes, draft.titlesChanged, draft.visibilityChanged, draft.settingsDirty]) : '';
  if (state.draftUiSignature !== null && state.draftUiSignature !== signature) setDraftStatus('');
  state.draftUiSignature = signature;
  publishBtn.disabled = Boolean(state.busy) || !draft.ready || draft.total === 0;
  publishBtn.textContent = draft.total ? `统一保存并发布（${draft.total}）` : '统一保存并发布';
  discardBtn.disabled = Boolean(state.busy) || !draft.ready || (draft.total === 0 && !state.renameTargetPath);
  const title = $('draft-bar-title'); const hint = $('draft-bar-hint');
  if (title) title.textContent = draft.total ? `草稿箱 · ${draft.total} 项待统一发布` : '草稿箱为空';
  if (hint) {
    if (!draft.total) hint.textContent = '上传、分类、站点设置、字体、页脚和图标重命名/移动/删除都先记在这里，最后统一推送一次。';
    else {
      const parts = [];
      if (draft.uploads) parts.push(`待上传 ${draft.uploads} 个`);
      if (draft.renames) parts.push(`待重命名 ${draft.renames} 个`);
      if (draft.moves) parts.push(`待移动 ${draft.moves} 个`);
      if (draft.deletes) parts.push(`待删除 ${draft.deletes} 个`);
      if (draft.titlesChanged) parts.push('分类标题/顺序有修改');
      if (draft.visibilityChanged) parts.push('分类可见性有修改');
      if (draft.settingsDirty) parts.push('站点/字体/页脚有修改');
      parts.push('尚未推送');
      hint.textContent = parts.join(' · ');
    }
  }
  scheduleDraftPersist();
}

/* ------------------------------------------------------------------ 图标管理（查看 / 重命名 / 批量移动 / 批量删除） */

/** 批量移动目标下拉：来源为当前分类草稿（含新增未推送分类与最新标题），不暴露已移除草稿分类。 */
function renderMoveTargetOptions(preferredCategory) {
  const select = $('library-move-target');
  if (!select) return;
  const previous = preferredCategory !== undefined ? preferredCategory : select.value;
  const names = uploadCategoryNames();
  select.textContent = '';
  for (const name of names) {
    const option = el('option', '', categoryDisplayTitle(name)); option.value = name; select.appendChild(option);
  }
  if (previous && names.includes(previous)) select.value = previous;
  else select.value = names[0] || '';
}

function renderLibrary() {
  renderMoveTargetOptions();
  const host = $('icon-library');
  host.textContent = '';
  if (!state.categories.length) {
    host.appendChild(el('p', 'muted', `${REPO.branch} 分支里还没有图标文件。`));
    updateActionButtons();
    return;
  }
  for (const category of state.categories) {
    const details = document.createElement('details');
    details.dataset.libraryCategory = category.name;
    // 重命名 / 暂存后重新渲染时保留用户已展开的分类，避免正在编辑的行被折叠隐藏
    details.open = state.libraryOpenCategories.has(category.name);
    details.addEventListener('toggle', () => {
      if (details.open) state.libraryOpenCategories.add(category.name);
      else state.libraryOpenCategories.delete(category.name);
    });
    const summary = el('summary', 'album-summary');
    const summaryLeft = el('div', 'album-summary-main');
    summaryLeft.appendChild(el('strong', 'album-summary-name', categoryDisplayTitle(category.name)));
    summaryLeft.appendChild(el('span', 'album-summary-count', `${category.count} 项`));
    summary.appendChild(summaryLeft);
    details.appendChild(summary);
    const list = el('ul', 'media-list');
    for (const file of category.files) {
      const item = el('li', 'media-item');
      item.dataset.iconPath = file.path;
      const rename = state.iconDraftRenames.get(file.path);
      const pendingMove = state.iconDraftMoves.get(file.path);
      const pendingDelete = state.iconDraftDeletes.has(file.path);
      const editing = state.renameTargetPath === file.path && !pendingDelete && !pendingMove;
      const row = el('div', `media-row${editing ? ' is-renaming' : ''}${pendingDelete ? ' is-deleting' : ''}${pendingMove ? ' is-moving' : ''}${rename && !editing && !pendingDelete && !pendingMove ? ' has-rename-draft' : ''}`);
      if (pendingMove) {
        const label = el('div', 'media-check-label media-moving-label');
        const moveTop = el('div', 'media-moving-top');
        moveTop.appendChild(el('span', 'badge', file.kind.toUpperCase()));
        moveTop.appendChild(el('span', 'media-name', file.name));
        const destinationTitle = categoryDisplayTitle(pendingMove.targetCategory);
        const renamedOnMove = pendingMove.newName !== pendingMove.oldName;
        const overwriteMove = Boolean(pendingMove.overwrite);
        const dest = el('span', `media-move-destination${overwriteMove ? ' is-overwrite' : ''}`, `→ ${destinationTitle}${renamedOnMove || overwriteMove ? ` / ${pendingMove.newName}` : ''}${overwriteMove ? '（覆盖）' : ''}`);
        dest.title = overwriteMove
          ? `待移动到 ${destinationTitle}：将覆盖目标分类已有的同名文件 ${pendingMove.newName}（尚未推送）`
          : `待移动到 ${destinationTitle}${renamedOnMove ? `，遇到同名，将追加后缀并保存为 ${pendingMove.newName}` : ''}`;
        moveTop.appendChild(el('span', `media-draft-badge is-move${overwriteMove ? ' is-overwrite' : ''}`, overwriteMove ? '待移动 · 覆盖' : '待移动'));
        moveTop.appendChild(el('span', 'media-size', formatBytes(file.size || 0)));
        label.append(moveTop, dest);
        row.appendChild(label);
        const undo = el('button', 'media-draft-undo', '撤销'); undo.type = 'button'; undo.disabled = state.busy;
        undo.title = `撤销移动 ${file.name} → ${destinationTitle}${overwriteMove ? '（不覆盖）' : ''}`; undo.setAttribute('aria-label', `撤销移动 ${file.name}`);
        undo.addEventListener('click', () => {
          state.iconDraftMoves.delete(file.path);
          normalizeIconMoveDrafts();
          renderLibrary();
          setDraftStatus(`已撤销“${file.name}”的移动草稿，图标保留在原分类。`, '');
        });
        row.appendChild(undo);
      } else if (pendingDelete) {
        // 已标记待删除：只显示草稿状态，可撤销；不会在点击时立即推送
        const label = el('div', 'media-check-label media-deleting-label');
        label.appendChild(el('span', 'badge', file.kind.toUpperCase()));
        label.appendChild(el('span', 'media-name', file.name));
        const coveringRename = Array.from(state.iconDraftRenames.values()).find((draft) => draft.newPath === file.path);
        label.appendChild(el('span', `media-draft-badge is-delete${coveringRename ? ' is-covered' : ''}`, coveringRename ? '先删除 · 后重命名' : '待删除'));
        if (coveringRename) label.title = `将先删除旧的 ${file.name}，再由待重命名的 ${coveringRename.oldName} → ${coveringRename.newName} 写入该位置`;
        label.appendChild(el('span', 'media-size', formatBytes(file.size || 0)));
        row.appendChild(label);
        if (!coveringRename) {
          const undo = el('button', 'media-draft-undo', '撤销'); undo.type = 'button'; undo.disabled = state.busy;
          undo.title = `撤销删除 ${file.name}`; undo.setAttribute('aria-label', `撤销删除 ${file.name}`);
          undo.addEventListener('click', () => {
            state.iconDraftDeletes.delete(file.path);
            renderLibrary();
            setDraftStatus(`已撤销删除“${file.name}”，该图标恢复为保留。`, '');
          });
          row.appendChild(undo);
        }
      } else if (editing) {
        const label = el('div', 'media-check-label media-rename-label');
        label.appendChild(el('span', 'badge', file.kind.toUpperCase()));
        const input = document.createElement('input');
        input.type = 'text'; input.className = 'media-rename-input'; input.value = rename ? rename.newName : file.name; input.maxLength = 220;
        input.autocomplete = 'off'; input.spellcheck = false; input.disabled = state.busy;
        input.setAttribute('aria-label', `输入 ${file.name} 的新文件名`);
        label.appendChild(input);
        label.appendChild(el('span', 'media-size', formatBytes(file.size || 0)));
        row.appendChild(label);
        const actions = el('div', 'media-rename-actions');
        const save = el('button', 'media-rename-save', '确定'); save.type = 'button'; save.disabled = state.busy;
        save.title = '确认本次重命名并加入待保存列表（不会单独推送）';
        const cancel = el('button', 'media-rename-cancel', '取消'); cancel.type = 'button'; cancel.disabled = state.busy;
        cancel.title = '退出编辑；已暂存的重命名草稿保持不变';
        const submit = () => { if (!state.busy) handleStageRename(category, file, input.value); };
        save.addEventListener('click', submit);
        cancel.addEventListener('click', () => { state.renameTargetPath = null; renderLibrary(); });
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') { event.preventDefault(); submit(); }
          else if (event.key === 'Escape') { event.preventDefault(); state.renameTargetPath = null; renderLibrary(); }
        });
        actions.append(save, cancel);
        row.appendChild(actions);
        queueMicrotask(() => { input.focus(); input.select(); });
      } else {
        const label = el('label', 'media-check-label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox'; checkbox.className = 'delete-check'; checkbox.value = file.path;
        checkbox.dataset.size = String(file.size || 0);
        checkbox.setAttribute('aria-label', `选择 ${category.name}/${file.name}`);
        checkbox.addEventListener('change', updateActionButtons);
        label.appendChild(checkbox);
        label.appendChild(el('span', 'badge', file.kind.toUpperCase()));
        if (rename) {
          const diff = el('span', 'media-name-diff');
          diff.appendChild(el('span', 'media-name-old', file.name));
          diff.appendChild(el('span', 'media-rename-arrow', '→'));
          diff.appendChild(el('span', 'media-name is-pending-new', rename.newName));
          label.appendChild(diff);
          label.appendChild(el('span', 'media-draft-badge', '待重命名'));
        } else {
          label.appendChild(el('span', 'media-name', file.name));
        }
        label.appendChild(el('span', 'media-size', formatBytes(file.size || 0)));
        row.appendChild(label);
        const renameButton = el('button', 'media-rename-btn', '重命名');
        renameButton.type = 'button'; renameButton.disabled = state.busy;
        renameButton.title = `重命名 ${rename ? rename.newName : file.name}`; renameButton.setAttribute('aria-label', `重命名 ${file.name}`);
        renameButton.addEventListener('click', () => { state.renameTargetPath = file.path; renderLibrary(); });
        row.appendChild(renameButton);
        if (rename) {
          const undo = el('button', 'media-draft-undo', '撤销'); undo.type = 'button'; undo.disabled = state.busy;
          undo.title = `撤销重命名 ${file.name} → ${rename.newName}`; undo.setAttribute('aria-label', `撤销重命名 ${file.name}`);
          undo.addEventListener('click', () => {
            state.iconDraftRenames.delete(file.path);
            if (state.renameTargetPath === file.path) state.renameTargetPath = null;
            normalizeIconMoveDrafts();
            renderLibrary();
            setDraftStatus(`已撤销“${file.name}”的重命名草稿。`, '');
          });
          row.appendChild(undo);
        }
      }
      item.appendChild(row);
      list.appendChild(item);
    }
    details.appendChild(list);
    host.appendChild(details);
  }
  updateActionButtons();
}

/* ------------------------------------------------------------------ 上传队列与图标上传 */

function renderQueue() {
  const host = $('upload-queue');
  host.textContent = '';
  if (!state.queue.length) {
    host.appendChild(el('div', 'queue-empty', state.lastUploaded ? '上传队列已清空' : '尚未选择图标文件'));
    if (state.lastUploaded) {
      const result = el('div', 'queue-result');
      result.appendChild(el('strong', 'queue-result-title', `本次已上传到 GitHub（${state.lastUploaded.count} 个文件）`));
      for (const group of state.lastUploaded.categories) {
        const line = el('div', 'queue-category');
        line.appendChild(el('span', 'queue-category-label', '上传分类：'));
        line.appendChild(el('strong', 'queue-category-value', `${group.title}（${group.count} 个）`));
        result.appendChild(line);
      }
      host.appendChild(result);
    }
    updateActionButtons();
    return;
  }
  let newCategoryValid = true; let newCategoryOptionLabel = '';
  if (state.queue.some((item) => item.category === '__new__')) {
    try { newCategoryOptionLabel = resolveNewQueueCategory().title; } catch { newCategoryValid = false; }
  }
  state.queue.forEach((item, index) => {
    const row = el('div', 'queue-item');
    row.appendChild(el('span', 'badge', item.kind.toUpperCase()));
    const main = el('div', 'queue-main');
    const line = el('div', 'queue-title');
    line.appendChild(el('span', 'queue-name', item.safeName));
    line.appendChild(el('span', 'queue-meta', formatBytes(item.size)));
    main.appendChild(line);
    const destination = el('div', 'queue-category');
    destination.appendChild(el('span', 'queue-category-label', '上传分类：'));
    const select = document.createElement('select');
    select.className = `queue-category-select${item.category === '__new__' && !newCategoryValid ? ' is-pending' : ''}`;
    select.setAttribute('aria-label', `${item.safeName} 的上传分类`);
    select.disabled = state.busy;
    const draftNames = uploadCategoryNames();
    for (const name of draftNames) {
      const option = document.createElement('option'); option.value = name; option.textContent = categoryDisplayTitle(name); select.appendChild(option);
    }
    const newOption = document.createElement('option'); newOption.value = '__new__'; newOption.textContent = newCategoryOptionLabel ? `＋ 新建分类：${newCategoryOptionLabel}` : '＋ 新建分类（使用上方填写）'; select.appendChild(newOption);
    if (![...select.options].some((option) => option.value === item.category)) item.category = draftNames[0] || '__new__';
    select.value = item.category;
    select.title = item.category === '__new__' && !newCategoryValid ? '请在上方填写有效的新分类名称或文件夹名' : `上传到：${select.options[select.selectedIndex].textContent}`;
    select.addEventListener('change', () => {
      // 只修改当前行；需要新建时自动展开上方表单，其它文件分类保持不变
      item.category = select.value;
      if (item.category === '__new__' && $('category-select').value !== '__new__') {
        $('category-select').value = '__new__';
        $('new-category-row').hidden = false;
      }
      renderQueue();
    });
    destination.appendChild(select);
    main.appendChild(destination);
    row.appendChild(main);
    const remove = el('button', 'queue-remove', '✕');
    remove.type = 'button'; remove.title = '移出上传队列'; remove.setAttribute('aria-label', `移除 ${item.safeName}`);
    remove.disabled = state.busy;
    remove.addEventListener('click', () => { state.queue.splice(index, 1); renderQueue(); setQueueHint(); });
    row.appendChild(remove);
    host.appendChild(row);
  });
  updateActionButtons();
}

/** 队列变化时更新按钮旁提示：有新文件待上传时不再残留“上次已发布”的进度文案，避免误以为新文件已经上传。 */
function setQueueHint() {
  const progress = $('upload-progress');
  if (!progress) return;
  progress.textContent = state.queue.length ? `待上传 ${state.queue.length} 个图标` : '';
}

function addFiles(fileList) {
  if (state.busy) return;
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  const defaultCategory = $('category-select').value || '__new__';
  const problems = [];
  for (const file of incoming) {
    if (state.queue.length >= MAX_UPLOAD_FILES) { problems.push(`草稿箱最多容纳 ${MAX_UPLOAD_FILES} 个待上传图标，已忽略 ${file.name}`); continue; }
    let safeName;
    try { safeName = sanitizeIconFileName(file.name); } catch (error) { problems.push(errorMessage(error)); continue; }
    const sizeProblem = validateIconFile(safeName, file.size);
    if (sizeProblem) { problems.push(sizeProblem); continue; }
    const queuedBytes = state.queue.reduce((sum, item) => sum + item.size, 0);
    if (queuedBytes + file.size > MAX_UPLOAD_BYTES) { problems.push(`草稿箱上传内容合计不能超过 ${formatBytes(MAX_UPLOAD_BYTES)}，已忽略 ${file.name}`); continue; }
    state.queue.push({ file, originalName: file.name, safeName, kind: iconKind(safeName), size: file.size, category: defaultCategory });
  }
  if (state.queue.length) state.lastUploaded = null;
  renderQueue();
  setQueueHint();
  if (problems.length) showBanner(problems.join('；'), 'warn'); else showBanner('');
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) reject(new Error(`无法读取文件：${file.name}`)); else resolve(result.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function handleUpload() {
  if (state.busy) return;
  const progress = $('upload-progress');
  progress.textContent = '';
  showBanner('');
  let token; let newCategory = null; let newCategoryTitlesText = null;
  state.lastUploaded = null;
  try {
    token = await getValidToken();
    if (!state.queue.length) throw new Error('请先选择要上传的图标文件');
    const needsNewCategory = state.queue.some((item) => item.category === '__new__');
    if (needsNewCategory) {
      const resolved = resolveNewQueueCategory();
      if (resolved.needsRegistration) {
        // 新分类 / 尚未登记标题的现有目录：与图标在同一次提交中写入 category-titles.json
        const added = addCategoryEntry(state.categorySavedEntries, resolved.category, resolved.desiredTitle);
        newCategoryTitlesText = serializeCategoryTitles(added.entries);
        newCategory = { category: added.entry.name, title: added.entry.title };
      } else {
        newCategory = { category: resolved.category, title: resolved.title };
      }
    }
    for (const item of state.queue) {
      if (item.category !== '__new__' && !state.categorySavedNames.includes(item.category)) throw new Error(`文件 ${item.safeName} 的上传分类无效，请重新选择`);
    }
  } catch (error) { explainFailure(error, progress); return; }

  setBusy(true);
  try {
    const existing = new Set(state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path));
    const files = [];
    const categoryTotals = new Map();
    for (let i = 0; i < state.queue.length; i++) {
      const item = state.queue[i];
      const target = item.category === '__new__' ? newCategory : { category: item.category, title: categoryDisplayTitle(item.category) };
      if (!target || !target.category) throw new Error(`文件 ${item.safeName} 的上传分类无效`);
      const safeName = sanitizeIconFileName(item.safeName);
      const unique = uniqueIconUploadPath(target.category, safeName, existing);
      existing.add(unique.path);
      progress.textContent = `读取本地文件 ${i + 1}/${state.queue.length}：${unique.name} → ${target.title}`;
      const base64 = await fileToBase64(item.file);
      files.push({ path: unique.path, base64 });
      const stat = categoryTotals.get(target.category) || { name: target.category, title: target.title, count: 0 };
      stat.count += 1; categoryTotals.set(target.category, stat);
    }
    const iconCount = files.length;
    const categories = Array.from(categoryTotals.values());
    // 新分类标题登记作为同一次 Git tree / commit 的附加文件（20 个图标 + 1 个元数据文件在允许上限内）
    if (newCategoryTitlesText !== null) files.push({ path: CATEGORY_TITLES_PATH, base64: encodeBase64Utf8(newCategoryTitlesText) });
    progress.textContent = '正在上传到 GitHub…';
    const categoryKeys = categories.map((group) => group.name);
    const message = categoryKeys.length === 1
      ? `Upload ${iconCount} icon${iconCount > 1 ? 's' : ''} to ${categoryKeys[0]} via IconsHub admin`
      : `Upload ${iconCount} icons to ${categoryKeys.join(', ')} via IconsHub admin`;
    const result = await publishCommit({
      token, owner: REPO.owner, repo: REPO.name, branch: REPO.branch, message, files,
      onProgress: (event) => { progress.textContent = event.text; },
    });
    state.queue = [];
    state.lastUploaded = { count: iconCount, categories };
    renderQueue();
    resetNewCategoryInputs();
    progress.textContent = `✅ 已提交 ${result.commitSha.slice(0, 7)}，等待自动发布`;
    const categorySummary = categories.map((group) => `${group.title}（${group.count} 个）`).join('、');
    showBanner(`已把 ${iconCount} 个图标提交到 ${REPO.branch} 分支，上传分类：${categorySummary}，正在自动构建发布。${newCategory && newCategoryTitlesText !== null ? `同时登记显示标题“${newCategory.title}”，实际目录为 ${newCategory.category}/。` : ''}`, 'ok');
    await loadWorkspace(categoryKeys[0]);
    void watchPublish(result.commitSha, '图标上传成功并已发布上线', 'upload');
  } catch (error) {
    explainFailure(error, progress);
  } finally { setBusy(false); }
}

/* ------------------------------------------------------------------ 图标管理草稿：多个重命名 / 删除统一保存，一次提交发布 */

/** 原地编辑时点击“确定”或按 Enter：仅校验并记入本地草稿，不访问 GitHub。 */
function handleStageRename(category, file, rawNewName) {
  if (state.busy) return;
  let safeName;
  try { safeName = sanitizeIconFileName(rawNewName); }
  catch (error) { setDraftStatus(errorMessage(error), 'error'); return; }
  if (safeName === file.name) {
    if (state.iconDraftRenames.has(file.path)) {
      state.iconDraftRenames.delete(file.path);
      state.renameTargetPath = null;
      normalizeIconMoveDrafts();
      renderLibrary();
      setDraftStatus(`已撤销“${file.name}”的重命名草稿。`, '');
    } else {
      setDraftStatus('新文件名与原文件名相同，请修改名称后再确定。', 'error');
    }
    return;
  }
  try {
    const existingPaths = state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path);
    const otherOperations = [...state.iconDraftRenames.values(), ...state.iconDraftMoves.values()];
    const draft = planIconRename({ category: category.name, oldName: file.name, newName: rawNewName, existingPaths, renames: otherOperations, deletions: state.iconDraftDeletes });
    state.iconDraftRenames.set(file.path, draft);
    state.renameTargetPath = null;
    normalizeIconMoveDrafts();
    showBanner('');
    renderLibrary();
    const freesByDelete = state.iconDraftDeletes.has(draft.newPath) ? '目标名称已标记待删除，发布时会先删除旧图标，再执行本次重命名。' : '';
    setDraftStatus(`已加入草稿箱：${draft.oldName} → ${draft.newName}。${freesByDelete}可继续编辑图标或其它设置，最后在底部统一保存并发布。`, '');
  } catch (error) { setDraftStatus(errorMessage(error), 'error'); }
}

/** 其它草稿撤销/改名后，按当前仓库与草稿重新计算待移动目标：释放出来的原名可重新使用，避免保存时目标已变化。 */
function normalizeIconMoveDrafts() {
  if (!state.iconDraftMoves.size) return;
  const existingPaths = state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path);
  const normalized = new Map();
  for (const draft of state.iconDraftMoves.values()) {
    const planned = planIconMove({ sourceCategory: draft.category, fileName: draft.oldName, targetCategory: draft.targetCategory, existingPaths, renames: state.iconDraftRenames, moves: normalized, conflictPolicy: draft.conflictPolicy || 'suffix' });
    normalized.set(planned.oldPath, planned);
  }
  state.iconDraftMoves = normalized;
}

/** 顶部“标记删除”只把勾选的图标记入待删除草稿；可撤销，最终与重命名在同一次提交中推送。 */
function handleDelete() {
  if (state.busy) return;
  $('upload-progress').textContent = '';
  const checked = Array.from(document.querySelectorAll('#icon-library .delete-check:checked'));
  if (!checked.length) return;
  const allowed = new Set(state.categories.flatMap((category) => category.files.map((file) => file.path)));
  const paths = checked.map((box) => box.value).filter((path) => allowed.has(path));
  if (!paths.length) { showBanner('没有可标记删除的图标文件', 'warn'); return; }
  let droppedRenames = 0;
  for (const path of paths) {
    if (state.iconDraftRenames.delete(path)) droppedRenames += 1;
    state.iconDraftDeletes.add(path);
    if (state.renameTargetPath === path) state.renameTargetPath = null;
  }
  if (droppedRenames) normalizeIconMoveDrafts();
  showBanner('');
  renderLibrary();
  setDraftStatus(`已标记 ${paths.length} 个图标待删除，尚未推送。${droppedRenames ? `其中 ${droppedRenames} 个图标同时取消了待重命名草稿（删除优先）。` : ''}可继续重命名或标记其它图标，最后统一保存。`, '');
}

/**
 * 将勾选的图标批量加入跨分类移动草稿（不改内容、不立即推送）：
 * - 已勾选的图标可来自不同分类；已在目标分类的自动跳过；有待重命名的先要求撤销，避免一个图标同时出现在两类草稿。
 * - 目标分类取当前分类草稿（含新增未推送分类）；同名处理读取“同名时”选项：追加 _A/_B/_C（默认）、覆盖、放弃移动。
 * - 任何校验错误都不会留下半批草稿；覆盖会明确标记待覆盖行，最终在统一确认框再次列出。
 */
function handleMoveSelected() {
  if (state.busy) return;
  const checked = Array.from(document.querySelectorAll('#icon-library .delete-check:checked'));
  if (!checked.length) return;
  const targetName = $('library-move-target').value;
  const targetEntry = state.categoryDraft.find((entry) => entry.name === targetName);
  if (!targetEntry) { showBanner('请选择有效的目标分类（来自当前分类草稿）', 'error'); return; }
  const conflictPolicy = $('library-move-conflict')?.value || 'suffix';
  const policyLabel = conflictPolicy === 'overwrite' ? '覆盖移动' : conflictPolicy === 'skip' ? '放弃同名移动' : '追加名称移动';
  const records = new Map(state.categories.flatMap((category) => category.files.map((file) => [file.path, { category, file }])));
  const existingPaths = state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path);
  const plannedMoves = [...state.iconDraftMoves.values()];
  const staged = []; let skipped = 0; let conflictSkipped = 0;
  try {
    for (const box of checked) {
      const record = records.get(box.value);
      if (!record) continue;
      if (state.iconDraftRenames.has(record.file.path)) throw new Error(`图标“${record.file.name}”还有待重命名草稿，请先撤销重命名再移动`);
      if (record.category.name === targetName) { skipped += 1; continue; }
      const draft = planIconMove({ sourceCategory: record.category.name, fileName: record.file.name, targetCategory: targetName, existingPaths, renames: state.iconDraftRenames, moves: plannedMoves, conflictPolicy });
      if (!draft) { if (conflictPolicy === 'skip') conflictSkipped += 1; continue; }
      plannedMoves.push(draft); staged.push(draft);
    }
  } catch (error) {
    showBanner(errorMessage(error), 'error');
    setDraftStatus(errorMessage(error), 'error');
    return;
  }
  if (!staged.length) {
    const targetTitle = categoryDisplayTitle(targetName);
    const message = conflictSkipped
      ? `所选图标在目标分类“${targetTitle}”存在同名文件，已执行“${policyLabel}”：放弃 ${conflictSkipped} 个，没有加入移动草稿。${skipped ? `另有 ${skipped} 个已经在目标分类。` : ''}`
      : `所选 ${skipped} 个图标已经在目标分类“${targetTitle}”中，无需移动。`;
    showBanner(message, 'info'); setDraftStatus(message, ''); return;
  }
  for (const draft of staged) state.iconDraftMoves.set(draft.oldPath, draft);
  const overwrites = staged.filter((draft) => draft.overwrite);
  const renamedDrafts = staged.filter((draft) => draft.newName !== draft.oldName && !draft.overwrite);
  const skippedNotes = [];
  if (skipped) skippedNotes.push(`${skipped} 个已在目标分类已跳过`);
  if (conflictSkipped) skippedNotes.push(`${conflictSkipped} 个同名已放弃移动`);
  const notes = [];
  if (overwrites.length) notes.push(`${overwrites.length} 个执行覆盖移动，将替换目标分类的同名原文件（${overwrites.map((d) => d.newName).join('、')}）`);
  if (renamedDrafts.length) notes.push(`${renamedDrafts.length} 个执行追加名称移动（${renamedDrafts.map((d) => `${d.newName}`).join('、')}）`);
  const extra = `${skippedNotes.length ? `；${skippedNotes.join('，')}` : ''}${notes.length ? `；其中 ${notes.join('；')}` : ''}`;
  showBanner(`已将 ${staged.length} 个图标加入待移动到“${categoryDisplayTitle(targetName)}”的草稿（同名策略：${policyLabel}）${extra}。尚未推送，可在底部草稿箱统一保存并发布。`, overwrites.length ? 'warn' : 'ok');
  renderLibrary();
  setDraftStatus(`已暂存 ${staged.length} 个图标移动到“${categoryDisplayTitle(targetName)}”${extra}。可继续操作其它图标或设置，最后统一发布。`, '');
}

/** 放弃全部图标草稿（包括正在编辑但未确认的输入）。 */
function handleDiscardIconDrafts() {
  if (state.busy) return;
  const total = state.iconDraftRenames.size + state.iconDraftDeletes.size;
  if (!total && !state.renameTargetPath) return;
  if (!window.confirm(`确定放弃 ${total} 项未保存的图标更改吗？\n\n仅清空本地草稿，不会修改 GitHub。`)) return;
  resetIconDrafts();
  showBanner('');
  renderLibrary();
  setDraftStatus('已放弃全部未保存的图标更改。', '');
}

function iconBatchNameList(names, max = 5) {
  const shown = names.slice(0, max).join('、');
  return names.length > max ? `${shown} 等 ${names.length} 个` : shown;
}

/**
 * 图标管理统一保存：
 * 1. 基于最新本地仓库文件清单统一校验重命名和删除；
 * 2. 读取每个重命名来源的原始 blob（内容不变）；
 * 3. 仅调用一次 publishCommit：files=各新路径，deletions=删除项 + 重命名旧路径（被新目标覆盖的旧路径不重复删除）；
 * 4. 成功后清空草稿并刷新内容，再由 Actions 一次构建发布。
 */
async function handleSaveLibraryChanges() {
  if (state.busy) return;
  if (!state.iconDraftRenames.size && !state.iconDraftDeletes.size) return;
  showBanner('');
  let plan;
  try {
    const existingPaths = state.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path);
    plan = buildIconBatchPlan({ existingPaths, renames: state.iconDraftRenames, deletions: state.iconDraftDeletes });
  } catch (error) {
    setDraftStatus(`❌ ${errorMessage(error)}`, 'error');
    showBanner(errorMessage(error), 'error');
    return;
  }
  const stagedDeletes = Array.from(state.iconDraftDeletes, (path) => path.split('/').pop());
  const confirmLines = ['确定保存并发布以下图标更改吗？', ''];
  if (plan.operations.length) confirmLines.push(`重命名 ${plan.operations.length} 个：${iconBatchNameList(plan.operations.map((op) => `${op.oldName} → ${op.newName}`))}`);
  if (stagedDeletes.length) confirmLines.push(`删除 ${stagedDeletes.length} 个：${iconBatchNameList(stagedDeletes)}`);
  if (plan.overwrittenDeletes.length) confirmLines.push(`其中 ${plan.overwrittenDeletes.length} 个原文件的位置将由同一批重命名的新文件直接覆盖。`);
  confirmLines.push('', `全部更改只发起一次 Git 提交到 ${REPO.branch} 分支，推送后自动重新构建发布；重命名不改变图标内容和分类，旧链接会失效。`);
  if (!window.confirm(confirmLines.join('\n'))) return;
  let token;
  try { token = await getValidToken(); } catch (error) { explainFailure(error); return; }
  setBusy(true);
  try {
    const fileByPath = new Map(state.categories.flatMap((category) => category.files.map((file) => [file.path, file])));
    const files = [];
    for (let i = 0; i < plan.operations.length; i++) {
      const op = plan.operations[i];
      const source = fileByPath.get(op.oldPath);
      if (!source || !source.sha) throw new Error(`缺少原图标“${op.oldName}”的内容标识，请刷新内容后重试`);
      const step = `读取重命名原文件 ${i + 1}/${plan.operations.length}：${op.oldName} → ${op.newName}`;
      setDraftStatus(step, '');
      setPublishStatus('publishing', step);
      const base64 = await readRepositoryBlobBase64(token, REPO.owner, REPO.name, source.sha);
      files.push({ path: op.newPath, base64 });
    }
    const message = iconBatchCommitMessage(plan);
    setDraftStatus('正在一次提交全部图标更改…', '');
    const result = await publishCommit({
      token, owner: REPO.owner, repo: REPO.name, branch: REPO.branch,
      message, files, deletions: plan.deletions,
      onProgress: (event) => { setPublishStatus('publishing', event.text); },
    });
    const short = result.commitSha.slice(0, 7);
    resetIconDrafts();
    showBanner(`已统一保存并提交 ${short}：重命名 ${plan.renameCount} 个、删除 ${plan.deleteCount} 个${plan.overwrittenDeletes.length ? `，另有 ${plan.overwrittenDeletes.length} 个原文件位置由新名称覆盖` : ''}。正在自动构建发布。`, 'ok');
    setDraftStatus(`✅ 已提交 ${short}，等待自动发布`, 'success');
    await loadWorkspace();
    void watchPublish(result.commitSha, '图标更改已发布上线', 'library');
  } catch (error) {
    const message = errorMessage(error);
    explainFailure(error);
    setDraftStatus(state.token ? `❌ ${message}（草稿仍保留，可重试）` : `❌ ${message}`, 'error');
    renderLibrary();
  } finally { setBusy(false); }
}

function setBusy(busy) {
  state.busy = busy;
  updateActionButtons();
}

function explainFailure(error, progressElement) {
  if (error instanceof GitHubApiError && error.status === 401) {
    logout('GitHub 登录已过期或令牌无效，请重新登录');
  }
  if (progressElement) progressElement.textContent = `❌ ${errorMessage(error)}`;
  showBanner(errorMessage(error), 'error');
}

function setProgress(seq, text) {
  if (seq !== undefined && seq !== state.pollSeq) return;
  const progress = $('settings-progress');
  if (progress) progress.textContent = text;
}

function setPublishStatus(kind, text) {
  const box = $('publish-status');
  if (!box) return;
  box.className = `publish-status ${kind}`;
  box.textContent = text;
}

/** 轮询 GitHub Actions：找到与提交 SHA 匹配的 push 工作流并反馈排队 / 构建 / 上线状态。 */
async function watchPublish(commitSha, successLabel = '更改已发布上线', source = 'settings') {
  const seq = ++state.pollSeq;
  const token = state.token;
  const short = commitSha.slice(0, 7);
  setProgress(seq, `⏳ 提交 ${short} 已推送，等待构建…`);
  setPublishStatus('publishing', `⏳ 已提交 ${short}，等待 GitHub Actions 开始构建…\n提交 ${short} · 通常需要 1–2 分钟`);
  if (source === 'draft') setDraftStatus(`⏳ 已提交 ${short}，等待 GitHub Actions 开始构建…`, 'success');
  for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
    await delay(attempt === 0 ? 1500 : POLL_INTERVAL_MS);
    if (seq !== state.pollSeq) return;
    let run;
    try { run = await findPublishRun(token, REPO.owner, REPO.name, REPO.branch, commitSha); }
    catch (error) { console.warn('查询发布状态失败：', error); continue; }
    if (!run) continue;
    if (run.status === 'completed') {
      if (run.conclusion === 'success') {
        setProgress(seq, `✅ 已发布上线 · 提交 ${short}`);
        if (source === 'upload') { const uploadProgress = $('upload-progress'); if (uploadProgress) uploadProgress.textContent = `✅ 已发布上线 · 提交 ${short}`; }
        if (source === 'library') setDraftStatus(`✅ 已发布上线 · 提交 ${short}`, 'success');
        if (source === 'draft') setDraftStatus(`✅ 已从草稿箱发布上线 · 提交 ${short}`, 'success');
        setPublishStatus('success', `✅ 已发布上线\n提交 ${short} 已构建并部署完成，刷新前台即可看到。`);
        showBanner(`✅ ${successLabel}（提交 ${short}），刷新前台即可看到。`, 'ok');
      } else {
        setProgress(seq, `❌ 发布失败 · 提交 ${short}`);
        if (source === 'upload') { const uploadProgress = $('upload-progress'); if (uploadProgress) uploadProgress.textContent = `❌ 发布失败 · 提交 ${short}`; }
        if (source === 'library') setDraftStatus(`❌ 发布失败 · 提交 ${short}，请检查 Actions 日志`, 'error');
        if (source === 'draft') setDraftStatus(`❌ 提交 ${short} 已推送，但 Actions 发布失败，请检查日志`, 'error');
        setPublishStatus('error', `❌ 发布失败（运行 #${run.id}，${run.conclusion || 'unknown'}）\n提交 ${short} 已进入 ${REPO.branch}，但 Actions 构建/部署未成功，请检查日志后重试。`);
        showBanner(`❌ 提交 ${short} 已进入 ${REPO.branch}，但 GitHub Actions 构建/部署未成功（运行 #${run.id}，${run.conclusion || 'unknown'}），请检查 Actions 日志后重试。`, 'error');
      }
      return;
    }
    const building = run.status === 'in_progress';
    setProgress(seq, building ? `⏳ 正在构建并部署… · ${short}` : `⏳ 已排队，等待构建… · ${short}`);
    setPublishStatus('publishing', `⏳ ${building ? '正在构建并部署…' : '已排队，等待构建…'}\n提交 ${short} · 通常需要 1–2 分钟`);
    if (source === 'draft') setDraftStatus(`${building ? '⏳ 正在构建并部署' : '⏳ 已排队，等待构建'} · 提交 ${short}`, 'success');
  }
  if (seq === state.pollSeq) {
    setProgress(seq, `⌛ 等待发布状态超时 · ${short}`);
    if (source === 'library') setDraftStatus(`⌛ 等待发布状态超时 · 提交 ${short} 已成功，请稍后刷新前台确认`, '');
    if (source === 'draft') setDraftStatus(`⌛ 提交 ${short} 已成功，但查询发布状态超时；请稍后刷新前台确认，不要重复提交`, 'error');
    setPublishStatus('error', `等待发布状态超时（提交 ${short}）。提交已成功，请稍后刷新前台确认。`);
    showBanner(`等待发布状态超时（提交 ${short}）。提交已成功，请稍后刷新前台确认。`, 'warn');
  }
}

/* ------------------------------------------------------------------ 收集表单并提交到 config.yml */

function collectSettingsForm() {
  return {
    title: $('setting-title').value,
    description: $('setting-description').value,
    favicon: $('setting-favicon').value,
    footer: $('setting-footer').value,
    footerLink: $('setting-footer-link').value,
    startYear: $('setting-start-date').value.trim(),
    cdnEnabled: $('setting-cdn-enabled').checked,
    cdnDefaultMode: (() => { const chosen = $('setting-cdn-mode').value; if (chosen === 'github' && $('setting-github-enabled').checked) return 'github'; if (chosen === 'cdn' && $('setting-cdn-enabled').checked) return 'cdn'; return 'direct'; })(),
    cdnBaseUrl: $('setting-cdn-base').value,
    githubEnabled: $('setting-github-enabled').checked,
    footerSocial: {
      secondLineEnabled: $('footer-second-line-enabled').checked,
      links: cloneFooterLinks(state.footerDraft ? state.footerDraft.links : []),
    },
    fonts: cloneSiteFonts(state.fontsDraft || defaultSiteFonts()),
  };
}

async function handleSaveSettings(event) {
  if (event) event.preventDefault();
  if (state.busy) return;
  const progress = $('settings-progress');
  progress.textContent = '';
  $('upload-progress').textContent = '';
  showBanner('');
  let token; let files = []; let message = ''; let savingWhat = 'settings'; let successLabel = '设置已保存并发布上线';
  try {
    token = await getValidToken();
    const nextConfig = applySiteSettings(state.config, collectSettingsForm());
    // 语义比较而不是文本比较：config.yml 带注释/缩进习惯，未修改任何设置时不应重写文件。
    const configChanged = JSON.stringify(nextConfig) !== JSON.stringify(state.config);
    if (configChanged) {
      files.push({ path: CONFIG_FILE_PATH, base64: encodeBase64Utf8(serializeSiteConfig(nextConfig)) });
    }
    let categoriesChanged = false;
    if (state.categoryDraftDirty) {
      let categoryFilesChanged = false;
      const categoryText = serializeCategoryTitles(state.categoryDraft);
      if (categoryText !== state.categorySerializedBaseline) {
        files.push({ path: CATEGORY_TITLES_PATH, base64: encodeBase64Utf8(categoryText) });
        categoriesChanged = true; categoryFilesChanged = true;
      }
      // 三态可见性单独存放在 category-visibility.json v2：只切换可见性时不会重写标题/顺序，也不会动 config.yml
      const visibilityText = serializeCategoryVisibility({
        adminOnly: state.categoryDraft.filter((entry) => entry.visibility === 'adminOnly').map((entry) => entry.name),
        hidden: state.categoryDraft.filter((entry) => entry.visibility === 'hidden').map((entry) => entry.name),
      });
      if (visibilityText !== state.categoryVisibilityBaseline) {
        files.push({ path: CATEGORY_VISIBILITY_PATH, base64: encodeBase64Utf8(visibilityText) });
        categoriesChanged = true; categoryFilesChanged = true;
      }
      if (!categoryFilesChanged) { state.categoryDraftDirty = false; updateActionButtons(); }
    }
    if (!files.length) {
      progress.textContent = state.activeTab === 'categories' ? '分类设置没有变化' : '设置没有变化';
      return;
    }
    if (configChanged && categoriesChanged) {
      savingWhat = 'both';
      message = 'Update IconsHub settings and icon categories via IconsHub admin';
      successLabel = '设置与分类已保存并发布上线';
    } else if (categoriesChanged) {
      savingWhat = 'categories';
      message = 'Update icon categories via IconsHub admin';
      successLabel = '分类设置已保存并发布上线';
    } else {
      savingWhat = 'settings';
      message = 'Update IconsHub settings via IconsHub admin';
    }
  } catch (error) { explainFailure(error, progress); return; }

  setBusy(true);
  try {
    if (savingWhat === 'both') progress.textContent = `正在保存设置与分类到 ${REPO.branch} 分支…`;
    else if (savingWhat === 'categories') progress.textContent = `正在保存分类设置到 ${REPO.branch} 分支 ${files.map((file) => file.path).join('、')}…`;
    else progress.textContent = `正在保存设置到 ${REPO.branch} 分支 ${CONFIG_FILE_PATH}…`;
    const result = await publishCommit({
      token, owner: REPO.owner, repo: REPO.name, branch: REPO.branch, message, files,
      onProgress: (event) => { progress.textContent = event.text; },
    });
    const savedName = savingWhat === 'both' ? '设置与分类' : savingWhat === 'categories' ? '分类设置' : '设置';
    progress.textContent = `✅ ${savedName}已提交 ${result.commitSha.slice(0, 7)}，等待自动发布`;
    showBanner(`${savedName}已保存到 ${REPO.branch} 分支，正在自动构建发布，通常需要 1–2 分钟。`, 'ok');
    await loadWorkspace();
    void watchPublish(result.commitSha, successLabel);
  } catch (error) { explainFailure(error, progress); }
  finally { setBusy(false); }
}

/* ------------------------------------------------------------------ 启动 */

function bindEvents() {
  $('logout-btn').addEventListener('click', () => { logout(); window.location.assign(new URL('../', window.location.href).href); });
  $('settings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    updateGlobalDraftUI();
    setDraftStatus('表单修改已保存在本地草稿箱，请点击底部“统一保存并发布”推送全部更改。', '');
  });
  $('setting-cdn-enabled').addEventListener('change', syncCdnControls);
  $('setting-github-enabled').addEventListener('change', syncCdnControls);

  // 分类管理：新增分类 / 恢复已保存顺序（排序按钮与拖拽事件在 renderCategoryManager 中绑定）
  $('add-category-btn').addEventListener('click', handleAddCategory);
  $('reset-category-order').addEventListener('click', resetCategoryDraft);
  ['category-new-name', 'category-new-title'].forEach((id) => {
    $(id).addEventListener('input', () => { if ($('category-add-progress').textContent) setCategoryStatus(''); });
    $(id).addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); handleAddCategory(); }
    });
  });
  $('category-order-list').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); event.target.blur(); }
  });

  // 上传图标：上方分类只作为之后新加入文件的默认值；新建分类字段实时更新队列中的新分类预览
  $('category-select').addEventListener('change', syncNewCategoryVisibility);
  $('new-category-title').addEventListener('input', () => {
    if (state.busy) return;
    if (!state.newCategoryFolderTouched) $('new-category-name').value = deriveCategoryFolderFromTitle($('new-category-title').value);
    if (state.queue.length) renderQueue();
  });
  $('new-category-name').addEventListener('input', () => {
    if (state.busy) return;
    state.newCategoryFolderTouched = true;
    syncNewCategoryFolderMode();
    if (state.queue.length) renderQueue();
  });
  $('file-input').addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
  const zone = $('drop-zone');
  ['dragenter', 'dragover'].forEach((name) => zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.add('drag-over'); }));
  ['dragleave', 'drop'].forEach((name) => zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.remove('drag-over'); }));
  zone.addEventListener('drop', (event) => { if (event.dataTransfer && event.dataTransfer.files) addFiles(event.dataTransfer.files); });
  $('upload-btn').addEventListener('click', focusDraftBox);

  // 图标管理：全选 / 标记删除 / 放弃草稿 / 统一保存 / 刷新内容
  $('delete-btn').addEventListener('click', handleDelete);
  $('move-icons-btn').addEventListener('click', handleMoveSelected);
  $('library-move-target').addEventListener('change', updateActionButtons);
  $('publish-all-btn').addEventListener('click', () => { void handlePublishAllDrafts(); });
  $('discard-all-btn').addEventListener('click', handleDiscardAllDrafts);
  // 所有输入/选择变更只更新本地草稿汇总，不直接推送；最终统一由草稿箱保存
  $('dashboard').addEventListener('input', () => { if (!state.busy) updateGlobalDraftUI(); });
  $('dashboard').addEventListener('change', () => { if (!state.busy) updateGlobalDraftUI(); });
  $('select-all-media').addEventListener('change', (event) => {
    if (state.busy) return;
    document.querySelectorAll('#icon-library .delete-check').forEach((box) => { box.checked = event.target.checked; });
    updateActionButtons();
  });
  // 顶部“刷新内容”与图标管理内的同名按钮共用一个动作：重新读取仓库，并尽力清理本站浏览器缓存
  async function refreshAdminContent() {
    if (state.busy) return;
    const pendingDraft = getGlobalDraftState();
    if ((pendingDraft.total || state.renameTargetPath) && !window.confirm(`草稿箱还有 ${pendingDraft.total} 项未保存的更改${state.renameTargetPath ? '（以及正在编辑的图标名称）' : ''}。\n\n刷新内容会放弃整个本地草稿箱并重新读取仓库，不会推送这些草稿。确定继续刷新吗？`)) return;
    if (pendingDraft.total || state.renameTargetPath) {
      state.queue = []; state.lastUploaded = null; resetNewCategoryInputs(); resetIconDrafts(); state.categoryDraftDirty = false;
      state.draftUiSignature = null; setDraftStatus('');
      await clearPersistedDraft();
    }
    setBusy(true);
    let cacheCleared = false;
    try {
      if ('caches' in window) {
        try {
          const names = await caches.keys();
          const own = names.filter((name) => name.startsWith('iconshub-'));
          await Promise.all(own.map((name) => caches.delete(name)));
          cacheCleared = own.length > 0;
        } catch (error) { console.warn('清理浏览器站点缓存失败：', errorMessage(error)); }
      }
      await loadWorkspace(state.activeTab === 'upload' ? $('category-select').value : null);
      showBanner(`已刷新 ${REPO.branch} 分支内容${cacheCleared ? '并清理本站浏览器缓存' : ''}`, 'info');
    } catch (error) { explainFailure(error); } finally { setBusy(false); }
  }
  $('refresh-btn').addEventListener('click', refreshAdminContent);
  $('library-refresh-btn').addEventListener('click', refreshAdminContent);
  window.addEventListener('beforeunload', (event) => {
    let pending = Boolean(state.renameTargetPath);
    if (!pending && state.config) { try { pending = getGlobalDraftState().total > 0; } catch { pending = true; } }
    if (!pending) return;
    event.preventDefault(); event.returnValue = '';
  });
  $('footer-second-line-enabled').addEventListener('change', (event) => {
    state.footerDraft.secondLineEnabled = event.target.checked;
  });
  $('add-footer-link').addEventListener('click', () => {
    if (state.busy || !state.footerDraft) return;
    if (state.footerDraft.links.length >= MAX_FOOTER_LINKS) return;
    state.footerDraft.links.push(createFooterLink());
    renderFooterEditor();
    const rows = document.querySelectorAll('#footer-links-manager .footer-edit-item');
    const last = rows[rows.length - 1];
    const input = last && last.querySelector('input[type="text"]');
    if (input) input.focus();
  });
  $('icon-picker-search').addEventListener('input', (event) => renderIconGrid(event.target.value));
  $('icon-picker-close').addEventListener('click', closeIconPicker);
  document.querySelectorAll('[data-icon-close]').forEach((node) => node.addEventListener('click', closeIconPicker));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('icon-picker').hidden) closeIconPicker();
  });

  const tabs = Array.from(document.querySelectorAll('[data-admin-tab]'));
  tabs.forEach((button) => button.addEventListener('click', () => activateAdminTab(button.dataset.adminTab)));
  const tabsBar = document.querySelector('.admin-tabs');
  if (tabsBar) {
    tabsBar.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const index = tabs.findIndex((button) => button.dataset.adminTab === state.activeTab);
      if (index < 0) return;
      event.preventDefault();
      let next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      activateAdminTab(tabs[next].dataset.adminTab, { focusTab: true });
    });
  }
  activateAdminTab(readAdminTabFromLocation(), { updateHash: false, scroll: false });
}

async function boot() {
  bindEvents();
  $('config-state').textContent = OAUTH_ENABLED ? 'GitHub 登录已配置' : 'GitHub 登录未配置';
  if (!OAUTH_ENABLED) {
    $('dashboard').hidden = true;
    $('config-warning').hidden = false;
    $('config-warning').textContent = '后台登录尚未完成配置：需要 IconsHub 专用 GitHub OAuth App 的 Client ID / Client Secret 与 Cloudflare Worker。请按 cloudflare-worker/iconshub-oauth/README.md 完成一次性设置，并在仓库 Actions Variables 配置 ICONSHUB_ADMIN_* 后重新构建发布。';
    return;
  }

  // 不再提供独立登录页：未登录访问 /admin/ 或点击 Footer 的 Login 都直接进入 GitHub 授权。
  let callbackError = null;
  try { await handleOAuthCallback(); }
  catch (error) { clearStoredAuth(); callbackError = error; showBanner(errorMessage(error), 'error'); }
  if (!state.token) restoreAuth();
  if (!state.token) {
    if (callbackError) return; // 回调 / 白名单失败时显示错误，避免自动重试造成循环
    $('dashboard').hidden = true;
    showBanner('正在前往 GitHub 授权…', 'info');
    loginWithGitHub();
    return;
  }

  try {
    let token = await getValidToken();
    let user;
    try { user = await fetchGitHubUser(token); }
    catch (error) {
      if (error instanceof GitHubApiError && error.status === 401 && state.refreshToken && await refreshAccessToken()) {
        token = state.token; user = await fetchGitHubUser(token);
      } else throw error;
    }
    if (!OAUTH.adminUsers.includes(user.login.toLowerCase())) { logout(`当前 GitHub 账号 @${user.login} 不是本站管理员`); return; }
    state.user = user; persistAuth(); renderUserArea();
    const scopeWarning = checkWriteScope();
    $('dashboard').hidden = false;
    setBusy(true);
    try {
      await loadFooterIcons();
      await loadWorkspace();
      const restoredDraftTotal = await restorePersistedDraft();
      if (scopeWarning) showBanner(scopeWarning, 'warn');
      else if (!restoredDraftTotal) showBanner(`已登录 @${user.login}，内容来自 ${REPO.owner}/${REPO.name} 的 ${REPO.branch} 分支。可上传/删除图标、新增分类与排序或修改站点设置，提交后自动构建发布。`, 'info');
    }
    catch (error) { explainFailure(error); }
    finally { setBusy(false); }
  } catch (error) {
    console.warn(error);
    if (error instanceof GitHubApiError && error.status === 401) logout('GitHub 登录已过期，请重新登录');
    else { $('dashboard').hidden = true; showBanner(`读取登录状态失败：${errorMessage(error)}`, 'warn'); }
  }
}

boot();

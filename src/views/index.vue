<template>
  <div class="page">
    <header class="hero">
      <h1 class="hero-title">{{ config.site.title }}</h1>
      <p v-if="config.site.description" class="hero-desc">{{ config.site.description }}</p>
      <p v-if="loading" class="hero-meta">正在加载图标…</p>
      <p v-else-if="!loadError" class="hero-meta">
        <span><strong>{{ totalIcons }}</strong> 个图标</span>
        <span class="meta-dot" aria-hidden="true">·</span>
        <span><strong>{{ totalCategories }}</strong> 个分类</span>
        <template v-if="isFiltering">
          <span class="meta-dot" aria-hidden="true">·</span>
          <span class="meta-filtered">筛选出 {{ currentIcons }} 个</span>
        </template>
      </p>
      <p v-if="!loading && !loadError && totalIcons > 0" class="hero-hint">点击图标，复制当前线路的链接</p>
    </header>

    <div class="shell controls">
      <div class="toolbar" :class="{ 'has-update': Boolean(updateInfo) }">
        <label class="search-field">
          <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
          <span class="sr-only">搜索图标</span>
          <input
            v-model="search"
            class="search-input"
            type="search"
            placeholder="搜索图标名称…"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            enterkeyhint="search"
            :disabled="loading || Boolean(loadError) || totalIcons === 0"
          />
          <button v-if="search" type="button" class="search-clear" aria-label="清空搜索" title="清空搜索" @click="search = ''">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        </label>

        <div class="select-field">
          <span class="sr-only">按分类筛选</span>
          <select v-model="selectedCategory" class="category-select" aria-label="按分类筛选" :disabled="loading || Boolean(loadError) || totalCategories === 0">
            <option value="">全部分类</option>
            <option v-for="category in categories" :key="category" :value="category">{{ formatCategoryTitle(category) }}（{{ visibleData[category].length }}）</option>
          </select>
          <svg class="select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
        </div>

        <div class="mode-field">
          <a v-if="showToolbarSettings" href="admin/#site" class="toolbar-settings" data-toolbar-settings title="打开 IconsHub 后台站点设置" aria-label="打开后台站点设置">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>
          </a>
          <button type="button" class="theme-refresh" :class="{ 'is-refreshing': refreshingCache }" data-cache-refresh :disabled="refreshingCache" :title="refreshingCache ? '正在刷新缓存…' : '刷新站点缓存并重新加载图标'" :aria-label="refreshingCache ? '正在刷新缓存' : '刷新站点缓存并重新加载图标'" @click="refreshSiteCache">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-13.7-5.3L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 13.7 5.3L20 16"/><path d="M20 20v-4h-4"/></svg>
          </button>
          <button type="button" class="theme-toggle" :class="`is-${themePreference}`" data-theme-toggle :data-theme-preference="themePreference" :data-theme-active="effectiveTheme" :title="themeButtonTitle" :aria-label="themeButtonTitle" @click="cycleTheme">
            <svg v-if="themePreference === 'light'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.6"/><path d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5"/></svg>
            <svg v-else-if="themePreference === 'dark'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.1A8.8 8.8 0 0 1 9.9 3.5 8.8 8.8 0 1 0 20.5 14.1Z"/></svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none"/></svg>
          </button>
          <button
            v-if="updateInfo"
            type="button"
            class="update-chip"
            :title="`${updateLabel}，点击立即更新图标列表`"
            :aria-label="updateLabel"
            @click="applyCatalogUpdate"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 20v-4h-4"/></svg>
            <span>{{ updateLabel }}</span>
          </button>
          <div class="segmented" role="group" aria-labelledby="copy-mode-label">
            <span class="mode-label" id="copy-mode-label">线路</span>
            <button v-if="cdnEnabled || githubRawEnabled" type="button" class="segment" :class="{ 'is-active': mode === 'direct' }" :aria-pressed="mode === 'direct'" title="复制当前站点的直连地址" @click="setMode('direct')">直连</button>
            <button v-if="cdnEnabled" type="button" class="segment" :class="{ 'is-active': mode === 'cdn' }" :aria-pressed="mode === 'cdn'" title="复制 CDN 加速地址" @click="setMode('cdn')">CDN</button>
            <button v-if="githubRawEnabled" type="button" class="segment segment-github" :class="{ 'is-active': mode === 'github' }" :aria-pressed="mode === 'github'" title="复制 GitHub Raw 原始图标文件地址" @click="setMode('github')">GitHub</button>
            <span v-if="!cdnEnabled && !githubRawEnabled" class="direct-only-badge" title="本地版只允许复制当前站点的直连地址">仅直连</span>
          </div>
        </div>
      </div>
    </div>

    <main class="shell library" :aria-busy="loading">
      <div v-if="loading" class="skeleton" aria-hidden="true">
        <div class="skeleton-head"><span></span></div>
        <div class="skeleton-grid">
          <div v-for="n in 18" :key="n" class="skeleton-card"><span class="skeleton-icon"></span><span class="skeleton-name"></span></div>
        </div>
        <span class="sr-only">正在加载图标数据</span>
      </div>

      <div v-else-if="loadError" class="state" role="alert">
        <span class="state-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v5"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/><path d="M10.3 3.8 2.6 17.2A1.9 1.9 0 0 0 4.3 20h15.4a1.9 1.9 0 0 0 1.7-2.8L13.7 3.8a1.9 1.9 0 0 0-3.4 0Z"/></svg>
        </span>
        <p class="state-title">图标数据加载失败</p>
        <p class="state-desc">无法读取图标目录（{{ loadError }}），请检查网络后重试。</p>
        <button type="button" class="state-action" @click="loadIcons">重新加载</button>
      </div>

      <div v-else-if="totalIcons === 0" class="state">
        <span class="state-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><path d="M17 14v6M14 17h6"/></svg>
        </span>
        <p class="state-title">还没有收录任何图标</p>
        <p class="state-desc">把图标文件放进 public/icon/&lt;分类&gt;/ 后，会在下次构建时自动收录。</p>
      </div>

      <div v-else-if="currentIcons === 0" class="state">
        <span class="state-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/><path d="M8.5 11h5"/></svg>
        </span>
        <p class="state-title">没有找到匹配的图标</p>
        <p class="state-desc">换个关键词试试，或清空当前的搜索与分类筛选。</p>
        <button type="button" class="state-action" @click="clearFilters">清空筛选</button>
      </div>

      <template v-else>
        <section v-for="category in displayedCategories" :key="category" class="category" :aria-label="formatCategoryTitle(category)">
          <div class="category-head">
            <h2 class="category-title">{{ formatCategoryTitle(category) }}</h2>
            <span v-if="!config.localMode && hiddenCategoryNames.has(category)" class="category-private-badge" title="此分类已隐藏，仅登录管理员可见">仅登录可见</span>
            <span class="category-count">{{ filtered[category].length }}</span>
            <span class="category-line" aria-hidden="true"></span>
          </div>
          <ul class="icon-grid">
            <li v-for="item in filtered[category]" :key="cardKey(category, item)">
              <button
                type="button"
                class="icon-card"
                :class="{ 'is-copied': copiedKey === cardKey(category, item) }"
                :title="`${iconFileName(item)} · 点击复制${modeName}链接`"
                :aria-label="`复制 ${displayIconName(item)} 的${modeName}链接`"
                @click="copyIcon(category, item)"
              >
                <span class="icon-visual">
                  <img
                    v-if="!failedKeys.has(cardKey(category, item))"
                    :src="directIconUrl(category, item)"
                    :alt="displayIconName(item)"
                    width="56"
                    height="56"
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                    @error="markImageFailed(cardKey(category, item))"
                  />
                  <svg v-else class="icon-fallback" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="9" cy="9" r="1.4"/><path d="m20.5 15-3.8-3.8a1.4 1.4 0 0 0-2 0L6 20"/></svg>
                </span>
                <span class="icon-name">{{ displayIconName(item) }}</span>
                <span v-if="copiedKey === cardKey(category, item)" class="copied-badge" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </template>
    </main>

    <footer class="site-footer">
      <div class="footer-content footer-copyright">
        <span class="footer-copy-group">Copyright © {{ copyrightYear }} <a :href="config.footer.websiteUrl" target="_blank" rel="noopener noreferrer" class="footer-inline-link footer-site-link">{{ config.footer.websiteText }}</a></span>
        <span class="footer-sep" aria-hidden="true">•</span>
        <span class="footer-power-group">Powered by <a href="https://gw124.com/" target="_blank" rel="noopener noreferrer" class="footer-inline-link footer-powered-link">Wen</a></span>
      </div>
      <nav v-if="hasSecondLine" class="footer-second-line" aria-label="页脚链接">
        <a v-for="(link, index) in config.footerLinks" :key="`${link.name}-${index}`" :href="link.url" target="_blank" rel="noopener noreferrer" class="footer-link">
          <span class="footer-link-icon" aria-hidden="true" v-html="link.iconHtml"></span><span>{{ link.name }}</span>
        </a>
        <template v-if="config.admin.visible">
          <a v-if="showLogin" :href="config.admin.loginHref" class="footer-link footer-action" data-footer-auth="login" :data-oauth-ready="config.admin.oauthReady ? '1' : '0'" title="使用 GitHub 登录 IconsHub 管理后台">
            <span class="footer-link-icon" aria-hidden="true" v-html="config.admin.icons.login"></span><span>Login</span>
          </a>
          <template v-if="showAdminTools">
            <a href="admin/" class="footer-link footer-action" data-footer-auth="settings" title="打开 IconsHub 管理后台">
              <span class="footer-link-icon" aria-hidden="true" v-html="config.admin.icons.settings"></span><span>Settings</span>
            </a>
            <button v-if="!config.localMode" type="button" class="footer-link footer-action" data-footer-auth="logout" title="退出管理员登录" @click="exitAdmin">
              <span class="footer-link-icon" aria-hidden="true" v-html="config.admin.icons.logout"></span><span>Exit</span>
            </button>
          </template>
        </template>
      </nav>
    </footer>

    <Transition name="fade">
      <button v-if="showBacktop" type="button" class="backtop" aria-label="返回顶部" title="返回顶部" @click="scrollToTop">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m6 11 6-6 6 6"/></svg>
      </button>
    </Transition>

    <Transition name="toast">
      <div v-if="toast.visible" class="toast" :class="{ 'is-error': toast.type === 'error' }" :role="toast.type === 'error' ? 'alert' : 'status'" aria-live="polite">
        <svg v-if="toast.type !== 'error'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>
        <span>{{ toast.message }}</span>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { siteConfig } from '../siteConfig';
import type { CopyMode, IconItem, IconMap } from '../types';
import { formatCopyrightYear } from '../utils/copyright';
import {
  directIconUrl,
  displayIconName,
  iconFileName,
  isCopyMode,
  pickIconUrl,
  buildIconUrls,
  readStoredCopyMode,
  writeStoredCopyMode,
} from '../utils/iconUrl';
import { copyText } from '../utils/clipboard';
import { catalogSignature, diffCatalogs, type CatalogUpdateInfo } from '../utils/catalogUpdate';
import {
  THEME_LABEL,
  nextThemePreference,
  readStoredThemePreference,
  resolveEffectiveTheme,
  writeStoredThemePreference,
  type EffectiveTheme,
  type ThemePreference,
} from '../utils/theme';

const config = siteConfig;
const ADMIN_AUTH_KEY = 'iconshub_admin_github_auth_v1';
const ADMIN_OAUTH_STATE_KEY = 'iconshub_admin_oauth_state_v1';
/** 图标目录更新检测：仅在页面可见时轮询，不自动刷新打断用户操作 */
const UPDATE_CHECK_INTERVAL = 60_000;

const rawData = ref<IconMap>({});
const loading = ref(true);
const loadError = ref('');
const search = ref('');
const selectedCategory = ref('');
/** CDN 与 GitHub Raw 是两个独立线路：关闭 CDN 只隐藏 CDN，GitHub Raw 在 Pages 版仍可用；本地 Docker 版仅直连。 */
const cdnEnabled = config.cdn.enabled !== false;
const githubRawEnabled = config.githubRaw?.enabled === true && Boolean(config.githubRaw?.baseUrl);
function isModeAvailable(next: CopyMode): boolean {
  return next === 'direct' || (next === 'cdn' && cdnEnabled) || (next === 'github' && githubRawEnabled);
}
const initialMode = readStoredCopyMode(config.cdn.defaultMode);
const mode = ref<CopyMode>(isModeAvailable(initialMode) ? initialMode : 'direct');
const copiedKey = ref('');
const failedKeys = reactive(new Set<string>());
const showBacktop = ref(false);
const refreshingCache = ref(false);
const adminLoggedIn = ref(false);
/** 是否已通过 GitHub /user 验证为白名单管理员；仅验证通过且已登录时才显示隐藏分类 */
const adminVerified = ref(false);
const updateInfo = ref<CatalogUpdateInfo | null>(null);
/** Docker 本地版动态分类标题（云端新增分类写入本地 /data，无需重建镜像）；Pages 版保持空并使用构建期标题 */
const localCategoryTitles = ref<Record<string, string>>({});
const toast = reactive<{ visible: boolean; message: string; type: 'success' | 'error' }>({ visible: false, message: '', type: 'success' });

let copiedTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let updateCheckTimer: ReturnType<typeof setInterval> | undefined;
let checkingCatalogUpdate = false;
let currentCatalogSignature = '';
let pendingCatalog: { data: IconMap; signature: string } | null = null;

/* ------------------------------ 白天 / 黑夜 / 自动：单按钮循环，默认自动跟随系统 ------------------------------ */
const colorSchemeQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const themePreference = ref<ThemePreference>(readStoredThemePreference());
const systemPrefersDark = ref(Boolean(colorSchemeQuery?.matches));
const effectiveTheme = computed<EffectiveTheme>(() => resolveEffectiveTheme(themePreference.value, systemPrefersDark.value));
const themeButtonTitle = computed(() => {
  const current = themePreference.value === 'auto' ? '自动（跟随系统）' : THEME_LABEL[themePreference.value];
  const next = nextThemePreference(themePreference.value);
  const nextLabel = next === 'auto' ? '自动（跟随系统）' : THEME_LABEL[next];
  return `当前主题：${current}，点击切换为${nextLabel}`;
});
function applyThemeToDocument(preference: ThemePreference, effective: EffectiveTheme): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', effective);
  root.setAttribute('data-theme-preference', preference);
  root.style.colorScheme = effective;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', effective === 'dark' ? '#0f1115' : '#fafafa');
}
watch([themePreference, effectiveTheme], ([preference, effective]) => applyThemeToDocument(preference, effective), { immediate: true });
function cycleTheme(): void {
  const next = nextThemePreference(themePreference.value);
  themePreference.value = next;
  writeStoredThemePreference(next);
  showToast(next === 'auto' ? '已切换为自动模式 · 跟随系统' : `已切换为${THEME_LABEL[next]}模式`);
}
function onSystemThemeChange(event: MediaQueryListEvent): void { systemPrefersDark.value = event.matches; }

const copyrightYear = formatCopyrightYear(config.copyright);
const modeName = computed(() => (mode.value === 'cdn' ? 'CDN' : mode.value === 'github' ? 'GitHub' : '直连'));
const hiddenCategoryNames = new Set(Array.isArray(config.hiddenCategories) ? config.hiddenCategories : []);
const canViewHiddenCategories = computed(() => config.admin.oauthReady && adminLoggedIn.value && adminVerified.value);
/** 按访客身份过滤后的目录：未验证的管理员会话与普通访客只拿到公开分类。 */
const visibleData = computed<IconMap>(() => {
  if (!hiddenCategoryNames.size || canViewHiddenCategories.value) return rawData.value;
  const result: IconMap = {};
  for (const [category, items] of Object.entries(rawData.value)) {
    if (!hiddenCategoryNames.has(category)) result[category] = items;
  }
  return result;
});
const updateLabel = computed(() => {
  const info = updateInfo.value;
  if (!info) return '';
  if (info.added > 0 && info.removed === 0) return `新增 ${info.added} 个图标 · 点击刷新`;
  if (info.removed > 0 && info.added === 0) return `移除 ${info.removed} 个图标 · 点击刷新`;
  return '图标库有更新 · 点击刷新';
});

/** 与旧版一致的名称排序：数字友好、大小写不敏感优先；同名不同扩展名（如 Myicon.png / Myicon.svg）按扩展名稳定排序。 */
function compareIconNames(a: IconItem, b: IconItem): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, caseFirst: 'upper' }) || String(a.ext || '').localeCompare(String(b.ext || ''));
}

function normaliseDb(json: unknown): IconMap {
  const result: IconMap = {};
  if (!json || typeof json !== 'object' || Array.isArray(json)) return result;
  for (const [category, items] of Object.entries(json as Record<string, unknown>)) {
    if (!category || !Array.isArray(items)) continue;
    const valid = items.filter((item): item is IconItem => Boolean(item) && typeof (item as IconItem).name === 'string' && (item as IconItem).name.length > 0);
    if (valid.length) result[category] = [...valid].sort(compareIconNames);
  }
  return result;
}

async function fetchCatalog(): Promise<IconMap> {
  // no-store：绕过浏览器 HTTP 缓存，拿到 GitHub Pages 最新部署的 db.json（只校验目录，不刷新整页）
  const response = await fetch(new URL('db.json', document.baseURI).href, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return normaliseDb(await response.json());
}

async function loadIcons(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await fetchCatalog();
    rawData.value = data;
    currentCatalogSignature = catalogSignature(data);
    pendingCatalog = null;
    updateInfo.value = null;
  } catch (error) {
    console.error('读取图标目录失败:', error);
    rawData.value = {};
    pendingCatalog = null;
    updateInfo.value = null;
    loadError.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
}

/**
 * 后台静默检查新目录：发现新增 / 删除时只显示“点击刷新”提示，不直接替换列表。
 * 网络失败静默忽略，下一周期或重新回到页面时再试。
 */
async function checkCatalogUpdate(): Promise<void> {
  if (checkingCatalogUpdate || loading.value || loadError.value || document.hidden) return;
  checkingCatalogUpdate = true;
  try {
    const next = await fetchCatalog();
    const nextSignature = catalogSignature(next);
    if (nextSignature === currentCatalogSignature) {
      pendingCatalog = null;
      updateInfo.value = null;
      return;
    }
    // 提醒也按当前访客可见的分类比较：隐藏分类的增删不应向未登录访客泄露数量或触发空提醒
    const nextVisible = filterCatalogForViewer(next);
    if (catalogSignature(nextVisible) === catalogSignature(visibleData.value)) {
      pendingCatalog = null;
      updateInfo.value = null;
      return;
    }
    const diff = diffCatalogs(visibleData.value, nextVisible);
    pendingCatalog = { data: next, signature: nextSignature };
    const previous = updateInfo.value;
    if (!previous || previous.added !== diff.added || previous.removed !== diff.removed) updateInfo.value = diff;
  } catch {
    /* 离线或暂时失败：保留已有提醒，下次检查重试 */
  } finally {
    checkingCatalogUpdate = false;
  }
}

/** 用户点击更新提醒：用已经取回并校验过的新目录原地替换，不整页刷新，不打断当前搜索 / 分类。 */
function applyCatalogUpdate(): void {
  const pending = pendingCatalog;
  if (!pending) return;
  rawData.value = pending.data;
  currentCatalogSignature = pending.signature;
  pendingCatalog = null;
  updateInfo.value = null;
  if (selectedCategory.value && !pending.data[selectedCategory.value]) selectedCategory.value = '';
  copiedKey.value = '';
  failedKeys.clear();
  if (config.localMode) void refreshLocalCategoryTitles();
  showToast('图标列表已更新');
}

function filterCatalogForViewer(data: IconMap): IconMap {
  if (!hiddenCategoryNames.size || canViewHiddenCategories.value) return data;
  const result: IconMap = {};
  for (const [category, items] of Object.entries(data)) {
    if (!hiddenCategoryNames.has(category)) result[category] = items;
  }
  return result;
}

const categories = computed(() => Object.keys(visibleData.value));
const totalCategories = computed(() => categories.value.length);
const totalIcons = computed(() => categories.value.reduce((sum, category) => sum + visibleData.value[category].length, 0));
const normalisedSearch = computed(() => search.value.trim().toLowerCase());
const isFiltering = computed(() => Boolean(normalisedSearch.value || selectedCategory.value));

const filtered = computed<IconMap>(() => {
  const term = normalisedSearch.value;
  const selected = selectedCategory.value;
  if (!term && !selected) return visibleData.value;
  const result: IconMap = {};
  for (const category of categories.value) {
    if (selected && category !== selected) continue;
    const items = visibleData.value[category];
    const matched = term ? items.filter((item) => displayIconName(item).toLowerCase().includes(term)) : items;
    if (matched.length) result[category] = matched;
  }
  return result;
});
const displayedCategories = computed(() => Object.keys(filtered.value));
const currentIcons = computed(() => displayedCategories.value.reduce((sum, category) => sum + filtered.value[category].length, 0));

const hasSecondLine = computed(() => config.footerLinks.length > 0 || config.admin.visible);
// 本地 Docker 版无需 GitHub 登录：页脚直接显示 Settings 入口，由本地后台管理 /api/local/；GitHub Pages 保持原登录态逻辑
const showLogin = computed(() => !config.localMode && config.admin.visible && !(config.admin.oauthReady && adminLoggedIn.value));
const showAdminTools = computed(() => config.localMode || (config.admin.visible && config.admin.oauthReady && adminLoggedIn.value));
/** 分类筛选框右侧竖线后的纯齿轮设置图标：Docker 本地版直接可用；Pages 版要求已登录且通过 GitHub 管理员校验，普通访客完全不渲染。 */
/**
 * 工具栏齿轮只跟随本地登录态（与页脚 Settings 一致），不等待 /user 校验，也不因校验接口限流、超时或离线而消失。
 * 隐藏分类仍使用更严格的 canViewHiddenCategories（必须通过 GitHub 管理员校验），两者互不降低安全性。
 */
const showToolbarSettings = computed(() => showAdminTools.value);

function formatCategoryTitle(category: string): string {
  return localCategoryTitles.value[category] || config.categoryTitles[category] || category;
}

async function refreshLocalCategoryTitles(): Promise<void> {
  if (!config.localMode) return;
  try {
    const response = await fetch(new URL('api/local/runtime', document.baseURI).href, { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (data && data.categoryTitles && typeof data.categoryTitles === 'object' && !Array.isArray(data.categoryTitles)) localCategoryTitles.value = data.categoryTitles;
  } catch { /* 本地服务暂时不可用时保留构建期标题 */ }
}

function cardKey(category: string, item: IconItem): string {
  return `${category}/${iconFileName(item)}`;
}

function markImageFailed(key: string): void {
  failedKeys.add(key);
}

function clearFilters(): void {
  search.value = '';
  selectedCategory.value = '';
}

function setMode(next: CopyMode): void {
  if (!isCopyMode(next) || mode.value === next || !isModeAvailable(next)) return;
  mode.value = next;
  copiedKey.value = '';
  writeStoredCopyMode(next);
}

function showToast(message: string, type: 'success' | 'error' = 'success'): void {
  if (toastTimer) clearTimeout(toastTimer);
  toast.message = message;
  toast.type = type;
  toast.visible = true;
  toastTimer = setTimeout(() => { toast.visible = false; }, type === 'error' ? 2800 : 1800);
}

async function copyIcon(category: string, item: IconItem): Promise<void> {
  const key = cardKey(category, item);
  try {
    // 直连在点击时基于当前页面地址生成；CDN / GitHub Raw 使用构建期解析的仓库地址。
    const urls = buildIconUrls(category, item, config.cdn.baseUrl, document.baseURI, config.githubRaw.baseUrl);
    const url = isModeAvailable(mode.value) ? pickIconUrl(mode.value, urls) : directIconUrl(category, item);
    await copyText(url);
    copiedKey.value = key;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { if (copiedKey.value === key) copiedKey.value = ''; }, 1600);
    showToast(`已复制${modeName.value}链接 · ${displayIconName(item)}`);
  } catch (error) {
    console.warn('复制图标链接失败:', error);
    showToast('复制失败，请检查浏览器的剪贴板权限后重试', 'error');
  }
}

/**
 * 首页手动刷新缓存：清理本站 Cache Storage，强制绕过浏览器 HTTP 缓存重新读取 db.json 与全部图标，
 * 让同名替换的新文件立即可见；完成后重载页面。离线时直接提示，不破坏现有离线缓存。
 */
async function refreshSiteCache(): Promise<void> {
  if (refreshingCache.value) return;
  if (navigator.onLine === false) { showToast('当前处于离线状态，无法刷新缓存', 'error'); return; }
  refreshingCache.value = true;
  try {
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('iconshub-')).map((name) => caches.delete(name)));
    }
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) await registration.update().catch(() => undefined);
    }
    // cache: 'reload' 强制向服务器（或 Pages 边缘节点）重新验证，不直接使用旧的 max-age 响应
    const response = await fetch(new URL('db.json', document.baseURI).href, { cache: 'reload' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const fresh = normaliseDb(await response.json());
    const urls = Array.from(new Set([...Object.keys(rawData.value), ...Object.keys(fresh)].flatMap((category) => [...(rawData.value[category] || []), ...(fresh[category] || [])].map((item) => directIconUrl(category, item)))));
    await Promise.allSettled(urls.map((url) => fetch(url, { cache: 'reload' })));
    rawData.value = fresh;
    currentCatalogSignature = catalogSignature(fresh);
    pendingCatalog = null;
    updateInfo.value = null;
    copiedKey.value = '';
    failedKeys.clear();
    window.location.reload();
  } catch (error) {
    refreshingCache.value = false;
    console.warn('刷新站点缓存失败:', error);
    showToast('刷新缓存失败，请检查网络连接后重试', 'error');
  }
}

function scrollToTop(): void {
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

function onScroll(): void {
  showBacktop.value = window.scrollY > 480;
}

/* ------------------------------ 页脚 Login / Settings / Exit（与 Gallery 相同的本地登录态约定） ------------------------------ */
interface StoredAdminAuth { accessToken: string; user: { login: string } }

function readStoredAdminAuth(): StoredAdminAuth | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_AUTH_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.accessToken !== 'string' || !saved.accessToken || !saved.user || typeof saved.user.login !== 'string' || !saved.user.login) return null;
    return { accessToken: saved.accessToken, user: { login: saved.user.login } };
  } catch {
    return null;
  }
}

let authVerifySeq = 0;

/**
 * 隐藏分类解锁：本地登录态只用于页脚按钮；隐藏分类额外要求调用 GitHub /user 验证 token 有效，
 * 且返回的 login 同时在运行配置的 adminUsers 白名单中并与本地登录名一致。
 * 任何失败都保持隐藏，不会因为伪造/过期 localStorage 而放出分类。
 */
async function verifyAdminSession(auth: StoredAdminAuth, seq: number): Promise<void> {
  const allowed = Array.isArray(config.admin.adminUsers) ? config.admin.adminUsers.map((name) => name.toLowerCase()) : [];
  if (!config.admin.oauthReady || !allowed.includes(auth.user.login.toLowerCase())) return;
  try {
    const response = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${auth.accessToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const user = await response.json();
    if (seq !== authVerifySeq) return;
    const login = user && typeof user.login === 'string' ? user.login : '';
    adminVerified.value = Boolean(login && allowed.includes(login.toLowerCase()) && login.toLowerCase() === auth.user.login.toLowerCase());
  } catch {
    if (seq === authVerifySeq) adminVerified.value = false;
  }
}

function syncAdminAuth(): void {
  const seq = ++authVerifySeq;
  adminVerified.value = false;
  const auth = readStoredAdminAuth();
  adminLoggedIn.value = Boolean(auth);
  if (auth) void verifyAdminSession(auth, seq);
}

function onStorage(event: StorageEvent): void {
  if (event.key === null || event.key === ADMIN_AUTH_KEY) syncAdminAuth();
}

function exitAdmin(): void {
  if (!window.confirm('确定退出管理员登录吗？')) return;
  try {
    window.localStorage.removeItem(ADMIN_AUTH_KEY);
    window.sessionStorage.removeItem(ADMIN_OAUTH_STATE_KEY);
  } catch {
    /* 存储不可用时仅更新当前界面 */
  }
  syncAdminAuth();
  showToast('已退出管理员登录');
}

function onVisibilityChange(): void {
  if (document.hidden) return;
  // 回到页面时重新校验已存储的登录会话（离线失败或 token 被撤销时保持隐藏）
  if (adminLoggedIn.value) syncAdminAuth();
  void checkCatalogUpdate();
}

// 退出登录 / token 失效导致不再可见时，立刻收起隐藏分类并清除指向它的筛选
watch(canViewHiddenCategories, (allowed) => {
  if (allowed || !selectedCategory.value || !hiddenCategoryNames.has(selectedCategory.value)) return;
  selectedCategory.value = '';
  copiedKey.value = '';
  failedKeys.clear();
});

onMounted(() => {
  colorSchemeQuery?.addEventListener('change', onSystemThemeChange);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibilityChange);
  updateCheckTimer = setInterval(() => { void checkCatalogUpdate(); }, UPDATE_CHECK_INTERVAL);
  onScroll();
  syncAdminAuth();
  if (config.localMode) void refreshLocalCategoryTitles();
  void loadIcons();
});

onBeforeUnmount(() => {
  colorSchemeQuery?.removeEventListener('change', onSystemThemeChange);
  window.removeEventListener('scroll', onScroll);
  window.removeEventListener('storage', onStorage);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (copiedTimer) clearTimeout(copiedTimer);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<style scoped>
.page {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background:
    radial-gradient(760px 420px at 50% -180px, var(--page-glow), transparent 70%),
    var(--bg);
}

.shell {
  width: 100%;
  max-width: 1480px;
  margin: 0 auto;
  padding: 0 24px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* ------------------------------ Hero ------------------------------ */
.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 96px 24px 40px;
  text-align: center;
}

.hero-title {
  font-family: var(--font-header);
  font-size: clamp(40px, 6.5vw, 68px);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.03em;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.hero-desc {
  max-width: 620px;
  margin-top: 16px;
  font-size: 15px;
  line-height: 1.75;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}

.hero-meta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 20px;
  color: var(--ink-3);
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.hero-meta strong {
  color: var(--ink);
  font-weight: 600;
}

.meta-dot {
  color: var(--line-strong);
}

.meta-filtered {
  color: var(--ink-2);
}

.hero-hint {
  margin-top: 10px;
  color: var(--ink-4);
  font-size: 12.5px;
  letter-spacing: 0.01em;
}

/* ------------------------------ 工具栏（吸顶） ------------------------------ */
.controls {
  position: sticky;
  top: 14px;
  z-index: 30;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--toolbar-border);
  border-radius: 18px;
  background: var(--toolbar-bg);
  box-shadow: var(--toolbar-shadow);
  -webkit-backdrop-filter: saturate(180%) blur(16px);
  backdrop-filter: saturate(180%) blur(16px);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.toolbar:focus-within {
  border-color: var(--line-strong);
  box-shadow: 0 0 0 3px var(--focus-glow), var(--toolbar-shadow);
}

.search-field {
  flex: 1 1 260px;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 4px 8px 4px 8px;
  cursor: text;
}

.search-icon {
  flex: none;
  width: 18px;
  height: 18px;
  color: var(--ink-4);
  transition: color 0.2s ease;
}

.search-field:focus-within .search-icon {
  color: var(--ink);
}

.search-input {
  flex: 1;
  min-width: 0;
  padding: 6px 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-global);
  font-size: 15px;
  line-height: 24px;
}

.search-input::placeholder {
  color: var(--ink-4);
}

.search-input::-webkit-search-cancel-button,
.search-input::-webkit-search-decoration {
  display: none;
  -webkit-appearance: none;
}

.search-input:disabled {
  cursor: not-allowed;
}

.search-clear {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--hover-bg);
  color: var(--ink-3);
  transition: background 0.2s ease, color 0.2s ease;
}

.search-clear:hover {
  background: var(--hover-bg-strong);
  color: var(--ink);
}

.search-clear svg {
  width: 11px;
  height: 11px;
}

.select-field {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  padding-left: 8px;
  border-left: 1px solid var(--line-soft);
}

.category-select {
  -webkit-appearance: none;
  appearance: none;
  max-width: 228px;
  padding: 8px 28px 8px 10px;
  border: 0;
  border-radius: 10px;
  outline: 0;
  background: transparent;
  color: var(--ink-2);
  font-family: var(--font-global);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 22px;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}

.category-select:hover:not(:disabled) {
  background: var(--hover-bg);
  color: var(--ink);
}

.category-select:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.category-select:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.select-chevron {
  position: absolute;
  right: 8px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}

.mode-field {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: 4px;
  /* 齿轮图标紧贴竖线，其余线路控件继续由 gap 分隔 */
  padding-left: 4px;
  border-left: 1px solid var(--line-soft);
}

.update-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px 5px 9px;
  border: 1px solid var(--update-border);
  border-radius: 999px;
  background: var(--update-bg);
  color: var(--update-fg);
  font-family: var(--font-global);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  animation: update-in 0.28s ease both;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease, transform 0.15s ease;
}

.update-chip svg {
  flex: none;
  width: 14px;
  height: 14px;
  transition: transform 0.35s ease;
}

.update-chip:hover {
  border-color: var(--update-hover-border);
  background: var(--update-hover-bg);
  color: var(--update-hover-fg);
}

.update-chip:hover svg {
  transform: rotate(120deg);
}

.update-chip:active {
  transform: scale(0.97);
}

/* “线路”作为分段控件的非交互引导标签，与直连/CDN 共用外框、字体、高度与内边距 */
.mode-label {
  display: inline-flex;
  align-items: center;
  padding: 6px 8px 6px 11px;
  color: var(--ink-3);
  font-family: var(--font-global);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  user-select: none;
}

.segmented {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border-radius: 11px;
  background: var(--segmented-bg);
}

.direct-only-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 64px;
  padding: 6px 14px;
  border-radius: 8px;
  background: var(--active-bg);
  color: var(--active-fg);
  font-family: var(--font-global);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: var(--active-shadow);
}

.segment {
  min-width: 54px;
  padding: 6px 13px;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-3);
  font-family: var(--font-global);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  transition: color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
}

.toolbar-settings,
.theme-refresh,
.theme-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  margin: 0;
  padding: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--ink-3);
  text-decoration: none;
  transition: background 0.2s ease, color 0.2s ease;
}

/* 工具栏图标紧挨成组：相邻按钮间距仅 2px；未登录时刷新与主题按钮同样紧邻 */
.toolbar-settings + .theme-refresh,
.toolbar-settings + .theme-toggle,
.theme-refresh + .theme-toggle {
  margin-left: -8px;
}

.toolbar-settings svg,
.theme-refresh svg,
.theme-toggle svg {
  flex: none;
  width: 20px;
  height: 20px;
  transition: transform 0.3s ease;
}

.toolbar-settings:hover,
.theme-refresh:hover:not(:disabled),
.theme-toggle:hover {
  background: var(--hover-bg);
  color: var(--ink);
}

.toolbar-settings:hover svg {
  transform: rotate(35deg);
}

.theme-refresh:hover:not(:disabled) svg {
  transform: rotate(45deg);
}

.theme-toggle:hover svg {
  transform: scale(1.08);
}

.theme-refresh:disabled {
  cursor: wait;
  opacity: 0.65;
}

.theme-refresh.is-refreshing svg {
  animation: cache-spin 0.8s linear infinite;
}

.toolbar-settings:focus-visible,
.theme-refresh:focus-visible,
.theme-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@keyframes cache-spin {
  to { transform: rotate(360deg); }
}

.segment:hover {
  color: var(--ink);
}

.segment.is-active {
  background: var(--active-bg);
  color: var(--active-fg);
  box-shadow: var(--active-shadow);
}

.segment:focus-visible,
.update-chip:focus-visible,
.search-clear:focus-visible,
.state-action:focus-visible,
.backtop:focus-visible,
.icon-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* ------------------------------ 图标列表 ------------------------------ */
.library {
  flex: 1;
  padding-top: 36px;
  padding-bottom: 52px;
}

.category + .category {
  margin-top: 40px;
}

.category-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
  padding: 0 4px;
}

.category-title {
  font-family: var(--font-cards);
  /* 与放大后的 80px 图标形成清晰层级：桌面 18px / 窄屏 17px */
  font-size: 18px;
  font-weight: 650;
  line-height: 1.35;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.category-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--count-bg);
  color: var(--ink-3);
  font-family: var(--font-global);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.category-private-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: 1px solid var(--private-border);
  border-radius: 999px;
  background: var(--private-bg);
  color: var(--private-fg);
  font-family: var(--font-global);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.category-line {
  flex: 1;
  height: 1px;
  margin-left: 4px;
  background: linear-gradient(to right, var(--line), transparent);
}

.icon-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 10px 8px;
}

.icon-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  min-width: 0;
  padding: 20px 8px 14px;
  border: 1px solid transparent;
  border-radius: 18px;
  background: transparent;
  color: inherit;
  -webkit-tap-highlight-color: transparent;
  transition: background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease;
}

.icon-visual {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 88px;
  height: 88px;
  margin-bottom: 10px;
}

.icon-visual img {
  width: 80px;
  height: 80px;
  border-radius: 18px;
  object-fit: contain;
  transition: transform 0.25s cubic-bezier(0.2, 0.7, 0.3, 1);
}

.icon-fallback {
  width: 36px;
  height: 36px;
  color: var(--ink-4);
}

.icon-name {
  max-width: 100%;
  padding: 0 2px;
  overflow: hidden;
  color: var(--ink-2);
  font-family: var(--font-cards);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.2s ease;
}

.copied-badge {
  position: absolute;
  top: 12px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--active-bg);
  color: var(--active-fg);
  box-shadow: var(--active-shadow);
  animation: pop 0.22s ease;
}

.copied-badge svg {
  width: 12px;
  height: 12px;
}

.icon-card.is-copied {
  border-color: var(--line-soft);
  background: var(--surface);
}

@media (hover: hover) {
  .icon-card:hover {
    border-color: var(--line-soft);
    background: var(--surface);
    box-shadow: var(--card-shadow);
    transform: translateY(-2px);
  }

  .icon-card:hover .icon-visual img,
  .icon-card.is-copied .icon-visual img {
    transform: scale(1.06);
  }

  .icon-card:hover .icon-name {
    color: var(--ink);
  }
}

.icon-card:active {
  transform: translateY(0) scale(0.98);
}

/* ------------------------------ 加载骨架 / 状态 ------------------------------ */
.skeleton-head {
  width: 150px;
  height: 14px;
  margin: 4px 4px 22px;
  border-radius: 999px;
  background: var(--skeleton-base);
  animation: pulse 1.4s ease-in-out infinite;
}

.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 10px 8px;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 8px 14px;
}

.skeleton-icon,
.skeleton-name {
  display: block;
  background: linear-gradient(100deg, var(--skeleton-base) 20%, var(--skeleton-shine) 42%, var(--skeleton-base) 64%);
  background-size: 300% 100%;
  animation: shimmer 1.5s ease infinite;
}

.skeleton-icon {
  width: 80px;
  height: 80px;
  margin-bottom: 16px;
  border-radius: 18px;
}

.skeleton-name {
  width: 64px;
  height: 10px;
  border-radius: 999px;
}

.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 68px 16px 56px;
  text-align: center;
}

.state-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  margin-bottom: 18px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  color: var(--ink-4);
  box-shadow: var(--shadow-soft);
}

.state-icon svg {
  width: 24px;
  height: 24px;
}

.state-title {
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}

.state-desc {
  max-width: 360px;
  margin-top: 6px;
  color: var(--ink-3);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.state-action {
  margin-top: 18px;
  padding: 8px 18px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.state-action:hover {
  border-color: var(--line-strong);
  background: var(--hover-bg);
}

/* ------------------------------ 返回顶部 / Toast ------------------------------ */
.backtop {
  position: fixed;
  right: 28px;
  bottom: 28px;
  z-index: 50;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--backtop-bg);
  color: var(--ink-2);
  box-shadow: var(--backtop-shadow);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  transition: color 0.2s ease, border-color 0.2s ease, transform 0.2s ease;
}

.backtop:hover {
  border-color: var(--line-strong);
  color: var(--ink);
  transform: translateY(-2px);
}

.backtop svg {
  width: 17px;
  height: 17px;
}

.toast {
  position: fixed;
  left: 50%;
  bottom: 32px;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 32px);
  padding: 10px 18px;
  border-radius: 999px;
  background: var(--toast-bg);
  color: var(--toast-fg);
  box-shadow: var(--toast-shadow);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  pointer-events: none;
  transform: translateX(-50%);
}

.toast.is-error {
  background: var(--toast-error-bg);
}

.toast svg {
  flex: none;
  width: 15px;
  height: 15px;
  color: var(--toast-check);
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: scale(0.9);
}

@keyframes pop {
  0% { opacity: 0; transform: scale(0.5); }
  100% { opacity: 1; transform: scale(1); }
}

@keyframes update-in {
  from { opacity: 0; transform: translateY(3px) scale(0.96); }
  to { opacity: 1; transform: none; }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

@keyframes shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: 0 0; }
}

/* ------------------------------ 响应式 ------------------------------ */
@media (max-width: 820px) {
  .shell {
    padding: 0 16px;
  }

  .hero {
    padding: 72px 16px 28px;
  }

  .hero-desc {
    font-size: 14px;
  }

  .controls {
    top: 8px;
  }

  .toolbar {
    flex-wrap: wrap;
    gap: 2px;
    padding: 8px;
    border-radius: 16px;
  }

  .search-field {
    flex: 1 1 100%;
    padding: 2px 6px 8px;
    border-bottom: 1px solid var(--line-soft);
    margin-bottom: 4px;
  }

  .select-field {
    flex: 1 1 140px;
    min-width: 0;
    padding-left: 0;
    border-left: 0;
  }

  .category-select {
    width: 100%;
    max-width: none;
  }

  .select-chevron {
    right: 8px;
  }

  .mode-field {
    margin-left: 0;
    padding-left: 0;
    border-left: 0;
  }

  .library {
    padding-top: 28px;
    padding-bottom: 40px;
  }

  .category + .category {
    margin-top: 32px;
  }

  .icon-grid,
  .skeleton-grid {
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 8px 6px;
  }

  .icon-card {
    padding: 18px 6px 12px;
    border-radius: 16px;
  }

  .skeleton-card {
    padding: 18px 6px 12px;
  }

  .icon-visual {
    width: 82px;
    height: 82px;
  }

  .icon-visual img {
    width: 76px;
    height: 76px;
    border-radius: 17px;
  }

  .icon-name {
    font-size: 13px;
  }

  .skeleton-icon {
    width: 76px;
    height: 76px;
    margin-bottom: 15px;
    border-radius: 17px;
  }

  .skeleton-name {
    width: 60px;
    height: 10px;
  }

  .copied-badge {
    top: 9px;
    right: 9px;
  }

  .backtop {
    right: 16px;
    bottom: 20px;
  }

  .toast {
    bottom: 24px;
  }
}

@media (max-width: 620px) {
  /* 有更新提醒时单独占一行：提醒在左、线路开关在右，避免挤压分类下拉框 */
  .toolbar.has-update .mode-field {
    flex: 1 1 100%;
    justify-content: space-between;
    gap: 8px;
  }

  .toolbar.has-update .mode-label {
    display: none;
  }

  .update-chip {
    gap: 5px;
    padding: 5px 10px 5px 8px;
    font-size: 12px;
  }
}

@media (max-width: 480px) {
  .mode-label {
    display: none;
  }

  .segment,
  .direct-only-badge {
    min-width: 50px;
    padding: 6px 11px;
  }

  .hero-hint {
    font-size: 12px;
  }

  .category-head {
    gap: 8px;
  }

  .category-title {
    font-size: 17px;
  }
}

@media (max-width: 360px) {
  .select-field {
    flex-basis: 120px;
  }

  .segment {
    min-width: 46px;
    padding: 6px 9px;
  }
}

/* 超窄屏仍保持三列，图标略缩但不换行溢出 */
@media (max-width: 340px) {
  .icon-grid,
  .skeleton-grid {
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 6px 4px;
  }

  .icon-card,
  .skeleton-card {
    padding: 16px 4px 10px;
  }
}
</style>

/**
 * IconsHub 配置（config.yml）的表单映射、校验与规范化。
 * 设置页的结构照搬 Gallery：站点信息 / 在线字体 / 页脚第二行链接。
 * 后台只修改展示相关字段；deployment 等部署字段和未知字段原样保留。
 */

import yaml from '../vendor/js-yaml.mjs?v=16f210b939b3';
import { footerSocialFromConfig, validateFooterSocial } from './footer-settings.mjs?v=a13eed54387e';
import { siteFontsFromConfig, validateSiteFonts } from './font-settings.mjs?v=8305f064badf';

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const CONFIG_FILE_PATH = 'config.yml';
export const DEFAULT_COPY_MODE = 'cdn';
export const COPY_MODES = Object.freeze(['cdn', 'direct', 'github']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requireText(value, label, { required = false, max = 120 } = {}) {
  const text = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (CONTROL_RE.test(text)) throw new Error(`${label}包含非法控制字符`);
  if (required && !text) throw new Error(`${label}不能为空`);
  if (text.length > max) throw new Error(`${label}不能超过 ${max} 个字符`);
  return text;
}

/** 页脚站点链接：允许 http(s)、mailto、站内绝对路径、# 锚点或留空（规范化为 #）。 */
export function validateFooterLink(value) {
  const link = requireText(value, '页脚链接', { max: 2048 });
  if (!link || link === '#') return '#';
  if (link.startsWith('#') || link.startsWith('/')) return link;
  let parsed;
  try { parsed = new URL(link); } catch { throw new Error('页脚链接必须是完整的 https://、http://、mailto: 地址，或以 # / 开头'); }
  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) throw new Error('页脚链接只允许 http(s)、mailto、相对路径或 #');
  if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && (parsed.username || parsed.password)) {
    throw new Error('页脚链接不能包含账号密码');
  }
  return link;
}

/**
 * 网页标签图标（favicon）链接：留空使用站点默认 favicon.ico。
 * 允许 http(s) 绝对地址（含协议相对 //，规范化为 https）、站内相对路径（./favicon.ico、/favicon.ico、assets/icon.png）。
 * 拒绝 javascript/data 等其它协议、账号密码、引号/尖括号/空白/反斜杠以及越级的 .. 路径。
 */
export function validateFaviconUrl(value) {
  const raw = requireText(value, '网页标签图标', { max: 2048 });
  if (!raw) return '';
  if (/[\s"'<>`\\]/.test(raw)) throw new Error('网页标签图标链接不能包含空格、引号、尖括号、反引号或反斜杠；空格请使用 %20');
  let parsed = null;
  if (raw.startsWith('//')) {
    try { parsed = new URL(`https:${raw}`); } catch { throw new Error('网页标签图标链接格式无效'); }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    try { parsed = new URL(raw); } catch { throw new Error('网页标签图标链接格式无效'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('网页标签图标链接只允许 http(s) 地址或站内相对路径');
  } else {
    if (raw.startsWith('?') || raw.startsWith('#')) throw new Error('网页标签图标链接必须是图片地址，不能是页面查询或锚点');
    if (raw.split('/').includes('..')) throw new Error('网页标签图标相对路径不能包含 ..');
    try { new URL(raw, 'https://icons.invalid/'); } catch { throw new Error('网页标签图标链接格式无效'); }
    return raw;
  }
  if (!parsed.hostname || parsed.username || parsed.password) throw new Error('网页标签图标链接无效或包含账号密码');
  return parsed.href;
}

/** 版权起始年份：空字符串表示不设置（前台从今年开始）；否则必须是 4 位年份。 */
export function validateStartYear(value) {
  const text = requireText(value, '版权起始年份', { max: 4 });
  if (!text) return '';
  if (!/^\d{4}$/.test(text)) throw new Error('版权起始年份应为 4 位数字，例如 2025');
  const year = Number(text);
  if (year < 1 || year > 9999) throw new Error('版权起始年份无效');
  return text;
}

/** CDN 基地址：可留空（构建时自动按仓库与发布分支生成 jsDelivr 地址）；填写时必须是 http(s) 地址。 */
export function validateCdnBaseUrl(value) {
  const raw = requireText(value, 'CDN 地址', { max: 2048 });
  if (!raw) return '';
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('CDN 地址必须是完整的 https:// 或 http:// 地址'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('CDN 地址只允许 http:// 或 https://');
  if (parsed.username || parsed.password) throw new Error('CDN 地址不能包含账号密码');
  if (!parsed.hostname) throw new Error('CDN 地址缺少主机名');
  if (parsed.search || parsed.hash) throw new Error('CDN 地址不能包含 ? 查询参数或 # 片段');
  // 使用 URL 规范化后的形式（例如自动编码路径中的空格/中文），并去掉末尾斜杠；之后统一追加 /<分类>/<文件名>
  return parsed.href.replace(/\/+$/, '');
}

export function validateCopyMode(value) {
  const mode = String(value ?? '').trim();
  if (!COPY_MODES.includes(mode)) throw new Error('默认复制线路只能是 CDN、直连或 GitHub Raw');
  return mode;
}

/** 从 config.yml 的解析结果生成后台表单初始值（与 Gallery 的 formFromConfig 对应）。 */
export function formFromSiteConfig(config) {
  if (!isPlainObject(config)) throw new Error('config.yml 顶层必须是对象');
  const site = isPlainObject(config.site) ? config.site : {};
  const footer = isPlainObject(config.footer) ? config.footer : {};
  const copyright = isPlainObject(config.copyright) ? config.copyright : {};
  const cdn = isPlainObject(config.cdn) ? config.cdn : {};
  const githubRaw = isPlainObject(config.githubRaw) ? config.githubRaw : {};
  // 界面只填写起始年份；兼容旧配置的 startDate（可带月日）或 startYear
  const copyrightSource = String(copyright.startDate ?? copyright.startYear ?? '').trim();
  const copyrightYear = copyrightSource.match(/^(\d{4})/);
  let cdnBaseUrl = '';
  try { cdnBaseUrl = validateCdnBaseUrl(cdn.baseUrl ?? ''); } catch { cdnBaseUrl = typeof cdn.baseUrl === 'string' ? cdn.baseUrl.trim() : ''; }
  let favicon = '';
  try { favicon = validateFaviconUrl(site.favicon ?? ''); } catch { favicon = typeof site.favicon === 'string' ? site.favicon.trim() : ''; }
  return {
    title: typeof site.title === 'string' ? site.title : 'Icons Hub',
    description: typeof site.description === 'string' ? site.description : '',
    favicon,
    footer: typeof footer.websiteText === 'string' ? footer.websiteText : 'IconsHub',
    footerLink: typeof footer.websiteUrl === 'string' ? footer.websiteUrl : '#',
    startYear: copyrightYear ? copyrightYear[1] : '',
    cdnEnabled: cdn.enabled !== false,
    cdnDefaultMode: COPY_MODES.includes(cdn.defaultMode) ? cdn.defaultMode : DEFAULT_COPY_MODE,
    cdnBaseUrl,
    githubEnabled: githubRaw.enabled !== false,
    footerSocial: footerSocialFromConfig(config),
    fonts: siteFontsFromConfig(config),
  };
}

/**
 * 把后台表单合并回原始配置，保留 deployment 等未编辑字段。
 * form: { title, description, favicon, footer, footerLink, startYear, cdnEnabled, cdnDefaultMode, cdnBaseUrl, githubEnabled, footerSocial, fonts }
 */
export function applySiteSettings(original, form) {
  if (!isPlainObject(original)) throw new Error('原始配置无效');
  if (!isPlainObject(form)) throw new Error('设置表单无效');
  const next = JSON.parse(JSON.stringify(original));

  const site = isPlainObject(next.site) ? { ...next.site } : {};
  site.title = requireText(form.title, '网站标题', { required: true, max: 120 });
  site.description = requireText(form.description ?? '', '网站描述', { max: 500 });
  // 旧表单/调用方未提供 favicon 时保留原值；提供空字符串表示恢复默认 favicon.ico
  if (form.favicon !== undefined) {
    const favicon = validateFaviconUrl(form.favicon);
    if (favicon) site.favicon = favicon; else delete site.favicon;
  }
  next.site = site;

  const footer = isPlainObject(next.footer) ? { ...next.footer } : {};
  footer.websiteText = requireText(form.footer, '页脚名称', { required: true, max: 120 });
  footer.websiteUrl = validateFooterLink(form.footerLink);
  next.footer = footer;

  // 版权：只改年份；保留原有 autoRange 等字段。年份不变时保留原始日期写法。
  const startYear = validateStartYear(form.startYear ?? '');
  if (startYear) {
    const copyright = isPlainObject(next.copyright) ? { ...next.copyright } : {};
    const existing = typeof copyright.startDate === 'string' ? copyright.startDate : '';
    copyright.startDate = existing.startsWith(startYear) ? existing : `${startYear}-01-01`;
    next.copyright = copyright;
  } else if (isPlainObject(next.copyright)) {
    delete next.copyright.startDate;
    delete next.copyright.startYear;
    if (Object.keys(next.copyright).length === 0) delete next.copyright;
  }

  // 复制线路：CDN 总开关、默认线路与可选的自定义 CDN 基地址（留空交给构建脚本按仓库自动生成）
  const cdn = isPlainObject(next.cdn) ? { ...next.cdn } : {};
  if (form.cdnEnabled !== undefined) {
    if (typeof form.cdnEnabled !== 'boolean') throw new Error('CDN 开关必须是布尔值');
    // 默认启用时不写冗余字段；只有关闭才落盘 enabled:false，旧配置语义保持不变
    if (form.cdnEnabled) delete cdn.enabled; else cdn.enabled = false;
  }
  cdn.defaultMode = validateCopyMode(form.cdnDefaultMode ?? DEFAULT_COPY_MODE);
  const cdnBaseUrl = validateCdnBaseUrl(form.cdnBaseUrl ?? '');
  if (cdnBaseUrl) cdn.baseUrl = cdnBaseUrl; else delete cdn.baseUrl;
  next.cdn = cdn;

  // GitHub Raw 独立开关：默认启用不写冗余字段；关闭才落盘 githubRaw.enabled:false，并保留该对象内其它未知字段
  if (form.githubEnabled !== undefined) {
    if (typeof form.githubEnabled !== 'boolean') throw new Error('GitHub Raw 开关必须是布尔值');
    const githubRaw = isPlainObject(next.githubRaw) ? { ...next.githubRaw } : {};
    if (form.githubEnabled) delete githubRaw.enabled; else githubRaw.enabled = false;
    if (Object.keys(githubRaw).length) next.githubRaw = githubRaw; else delete next.githubRaw;
  }

  if (form.footerSocial !== undefined) next['footer-social'] = validateFooterSocial(form.footerSocial);
  if (form.fonts !== undefined) next.fonts = validateSiteFonts(form.fonts);
  return next;
}

/** 用 YAML 1.2 Core Schema 解析，避免未加引号的日期被自动转成 Date 对象。 */
export function parseSiteConfig(text) {
  let config;
  try { config = yaml.load(String(text), { schema: yaml.CORE_SCHEMA }); }
  catch (error) { throw new Error(`config.yml 不是合法的 YAML：${error.message}`); }
  if (!isPlainObject(config)) throw new Error('config.yml 顶层必须是对象');
  return config;
}

/** 序列化后的 config.yml 保持稳定、可读，末尾带换行。 */
export function serializeSiteConfig(config) {
  if (!isPlainObject(config)) throw new Error('配置对象无效');
  return yaml.dump(config, { lineWidth: -1, noRefs: true, quotingType: '"', forceQuotes: false });
}


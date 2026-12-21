/**
 * 图标 URL 构造与复制线路偏好（纯函数，便于测试）。
 * 直连：始终基于当前站点地址解析，子路径部署（user.github.io/IconsHub/）也能得到正确绝对地址；
 * CDN ：使用构建期写入的基地址（默认 jsDelivr gh/<owner>/<repo>@<发布分支>/icon）。
 * GitHub Raw：使用构建期写入的 raw.githubusercontent.com 基地址，直接指向内容分支的原始图标文件。
 * 三种线路都对分类名 / 文件名逐段做 URL 编码，空格、中文、“#”“?”等字符不会截断链接。
 */
import type { CopyMode, IconItem } from '../types';

export const COPY_MODE_STORAGE_KEY = 'iconshub_copy_mode_v1';

export function isCopyMode(value: unknown): value is CopyMode {
  return value === 'cdn' || value === 'direct' || value === 'github';
}

/** db.json 中完整的文件名：name + ext（旧数据没有 ext 时按 type 推断）。 */
export function iconFileName(item: IconItem): string {
  return `${item.name}${item.ext || (item.type === 'svg' ? '.svg' : '.png')}`;
}

/** 逐段编码路径；斜杠保留为分隔符，每段内的特殊字符全部转义。 */
export function encodeIconPath(category: string, item: IconItem): string {
  return [category, iconFileName(item)].map((segment) => encodeURIComponent(segment)).join('/');
}

/** 站点直连地址：以当前文档地址为基准，兼容根路径、子路径、hash 路由与查询参数。 */
export function directIconUrl(category: string, item: IconItem, baseHref: string = document.baseURI): string {
  return new URL(`icon/${encodeIconPath(category, item)}`, baseHref).href;
}

/** CDN 地址：基地址在构建期已校验并去掉末尾斜杠。 */
export function cdnIconUrl(baseUrl: string, category: string, item: IconItem): string {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}/${encodeIconPath(category, item)}`;
}

/** GitHub Raw 地址：基地址形如 https://raw.githubusercontent.com/<owner>/<repo>/<branch>/public/icon。 */
export function githubRawIconUrl(baseUrl: string, category: string, item: IconItem): string {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}/${encodeIconPath(category, item)}`;
}

export function buildIconUrls(category: string, item: IconItem, cdnBaseUrl: string, baseHref: string = document.baseURI, githubRawBaseUrl = ''): { direct: string; cdn: string; github: string } {
  return { direct: directIconUrl(category, item, baseHref), cdn: cdnIconUrl(cdnBaseUrl, category, item), github: githubRawIconUrl(githubRawBaseUrl, category, item) };
}

export function pickIconUrl(mode: CopyMode, urls: { direct: string; cdn: string; github?: string }): string {
  if (mode === 'cdn') return urls.cdn;
  if (mode === 'github') return urls.github || urls.direct;
  return urls.direct;
}

/** 读取访客上次选择的线路；无记录 / 被禁用 / 值非法时回退到站点默认线路。 */
export function readStoredCopyMode(defaultMode: CopyMode, storage?: Pick<Storage, 'getItem'> | null): CopyMode {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    const saved = target ? target.getItem(COPY_MODE_STORAGE_KEY) : null;
    return isCopyMode(saved) ? saved : defaultMode;
  } catch {
    return defaultMode;
  }
}

export function writeStoredCopyMode(mode: CopyMode, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    if (target) target.setItem(COPY_MODE_STORAGE_KEY, mode);
  } catch {
    /* 隐私模式或存储被禁用时仅保留当前会话内的选择 */
  }
}

/** 图标卡片展示名：个别文件名本身带重复图片扩展名（如 X.png.png），展示时去掉末尾图片扩展名，复制地址仍用真实文件名。 */
export function displayIconName(item: IconItem): string {
  const stripped = item.name.replace(/\.(png|jpe?g|svg|webp|ico|gif)$/i, '');
  return stripped || item.name;
}

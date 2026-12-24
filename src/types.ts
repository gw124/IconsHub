/** 前台运行配置（由 scripts/build-runtime-config.mjs 在构建期写入 src/generated/site-config.json）。 */
export interface SiteRuntimeConfig {
  /** Docker 本地版：后台走 /api/local/，无需 GitHub 登录，全部图标公开且只允许本地直连 */
  localMode: boolean;
  site: { title: string; description: string; favicon: string };
  copyright: { startYear: number | null; autoRange: boolean };
  footer: { websiteText: string; websiteUrl: string };
  footerLinks: FooterLink[];
  admin: {
    visible: boolean;
    oauthReady: boolean;
    loginHref: string;
    /** 允许登录后台的 GitHub 用户名（公开白名单，用于校验当前会话） */
    adminUsers: string[];
    icons: { login: string; settings: string; logout: string };
  };
  fonts: {
    links: string[];
    faceCss: string;
    variables: Record<FontRegion, string>;
  };
  cdn: { enabled: boolean; baseUrl: string; defaultMode: CopyMode };
  /** GitHub Raw：直接读取内容分支 public/icon 下的原始文件；Docker 本地模式不启用 */
  githubRaw: { enabled: boolean; baseUrl: string; branch: string };
  categoryTitles: Record<string, string>;
  /** 完全隐藏的分类（真实文件夹名）：包括管理员在内前台任何访客都不可见；仅界面隐藏，不是访问控制 */
  hiddenCategories: string[];
  /** 仅管理员可见的分类（真实文件夹名）：未登录访客看不到，本地登录态的管理员可见 */
  adminOnlyCategories: string[];
}

export type FontRegion = 'header' | 'cards' | 'global' | 'footer';
export type CopyMode = 'cdn' | 'direct' | 'github';

export interface FooterLink {
  name: string;
  url: string;
  icon: string;
  iconHtml: string;
}

/** public/db.json 中的单个图标条目。 */
export interface IconItem {
  name: string;
  type?: string;
  ext?: string;
}

export type IconMap = Record<string, IconItem[]>;

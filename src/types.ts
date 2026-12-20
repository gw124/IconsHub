/** 前台运行配置（由 scripts/build-runtime-config.mjs 在构建期写入 src/generated/site-config.json）。 */
export interface SiteRuntimeConfig {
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
  cdn: { baseUrl: string; defaultMode: CopyMode };
  categoryTitles: Record<string, string>;
  /** 仅管理员登录可见的分类（真实文件夹名）；这是界面隐藏，不是访问控制 */
  hiddenCategories: string[];
}

export type FontRegion = 'header' | 'cards' | 'global' | 'footer';
export type CopyMode = 'cdn' | 'direct';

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
  course?: string;
}

export type IconMap = Record<string, IconItem[]>;

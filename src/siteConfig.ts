import generated from './generated/site-config.json';
import type { SiteRuntimeConfig } from './types';

/** 构建期注入的公开配置；浏览器不再请求或解析 config.yml。 */
export const siteConfig = generated as unknown as SiteRuntimeConfig;

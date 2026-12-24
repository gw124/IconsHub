#!/usr/bin/env node
/**
 * 校验 config.yml / category-titles.json / category-visibility.json / 页脚图标库。
 * 复用 admin/lib 与构建脚本相同的校验器，保证后台、校验命令和构建规则一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSiteConfig, validateFooterLink, validateCopyMode, validateCdnBaseUrl } from '../admin/lib/settings.mjs';
import { validateFooterSocial } from '../admin/lib/footer-settings.mjs';
import { validateSiteFonts } from '../admin/lib/font-settings.mjs';
import { parseCategoryVisibility } from '../admin/lib/categories.mjs';
import { buildSiteRuntimeConfig } from './lib/runtime-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

function check(label, fn) {
  try { fn(); } catch (error) { errors.push(`${label}：${error.message}`); }
}

export function validateConfig() {
  const configPath = path.join(ROOT, 'config.yml');
  let config;
  try { config = parseSiteConfig(fs.readFileSync(configPath, 'utf8')); }
  catch (error) { console.error(`❌ ${error.message}`); return false; }

  check('site.title', () => { if (typeof config.site?.title !== 'string' || !config.site.title.trim()) throw new Error('必须是非空字符串'); });
  if (config.site?.description !== undefined && typeof config.site.description !== 'string') errors.push('site.description：必须是字符串');
  check('deployment.branch', () => { if (typeof config.deployment?.branch !== 'string' || !config.deployment.branch.trim()) throw new Error('必须是非空字符串'); });
  check('deployment.domain', () => {
    const domain = config.deployment?.domain;
    if (typeof domain !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]?(?:\.[a-zA-Z0-9][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]?)+$/.test(domain)) throw new Error('域名格式无效');
  });
  if (config.copyright !== undefined) {
    const c = config.copyright;
    if (typeof c !== 'object' || c === null || Array.isArray(c)) errors.push('copyright：必须是对象');
    else {
      if (c.startDate !== undefined && !/^\d{4}(?:-\d{2}-\d{2})?$/.test(String(c.startDate))) errors.push('copyright.startDate：格式应为 YYYY 或 YYYY-MM-DD');
      if (c.autoRange !== undefined && typeof c.autoRange !== 'boolean') errors.push('copyright.autoRange：必须是布尔值 true / false');
    }
  }
  check('footer.websiteText', () => { if (typeof config.footer?.websiteText !== 'string' || !config.footer.websiteText.trim()) throw new Error('必须是非空字符串'); });
  check('footer.websiteUrl', () => { validateFooterLink(config.footer?.websiteUrl ?? ''); });
  if (config['footer-social'] !== undefined) check('footer-social', () => { validateFooterSocial(config['footer-social']); });
  if (config.fonts !== undefined) check('fonts', () => { validateSiteFonts(config.fonts); });
  if (config.cdn !== undefined) {
    if (typeof config.cdn !== 'object' || config.cdn === null || Array.isArray(config.cdn)) errors.push('cdn：必须是对象');
    else {
      if (config.cdn.enabled !== undefined && typeof config.cdn.enabled !== 'boolean') errors.push('cdn.enabled：必须是布尔值 true / false');
      if (config.cdn.defaultMode !== undefined) check('cdn.defaultMode', () => { validateCopyMode(config.cdn.defaultMode); });
      if (config.cdn.baseUrl !== undefined && config.cdn.baseUrl !== '') check('cdn.baseUrl', () => { validateCdnBaseUrl(config.cdn.baseUrl); });
    }
  }

  if (config.githubRaw !== undefined) {
    if (typeof config.githubRaw !== 'object' || config.githubRaw === null || Array.isArray(config.githubRaw)) errors.push('githubRaw：必须是对象');
    else if (config.githubRaw.enabled !== undefined && typeof config.githubRaw.enabled !== 'boolean') errors.push('githubRaw.enabled：必须是布尔值 true / false');
  }

  let categoryTitles = {};
  try { categoryTitles = JSON.parse(fs.readFileSync(path.join(ROOT, 'category-titles.json'), 'utf8')); }
  catch (error) { errors.push(`category-titles.json：${error.message}`); }
  let categoryVisibility = { version: 2, adminOnly: [], hidden: [] };
  try {
    categoryVisibility = JSON.parse(fs.readFileSync(path.join(ROOT, 'category-visibility.json'), 'utf8'));
    parseCategoryVisibility(JSON.stringify(categoryVisibility));
  } catch (error) { errors.push(`category-visibility.json：${error.message}`); }
  let iconData = {};
  try { iconData = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'footer-icons.json'), 'utf8')); }
  catch (error) { errors.push(`assets/icons/footer-icons.json：${error.message}`); }

  if (errors.length) {
    console.error('❌ 配置校验失败：');
    for (const item of errors) console.error(`   - ${item}`);
    return false;
  }
  const runtime = buildSiteRuntimeConfig(config, { env: process.env, iconData, categoryTitles, categoryVisibility });
  console.log('✅ 配置校验通过');
  console.log(`   站点：${runtime.site.title}`);
  console.log(`   部署：${config.deployment.branch} → ${config.deployment.domain}`);
  console.log(`   版权：© ${runtime.copyright.startYear ?? new Date().getFullYear()}（自动范围 ${runtime.copyright.autoRange ? '开' : '关'}）`);
  console.log(`   页脚：${runtime.footerLinks.length} 个公开社交链接；管理入口${runtime.admin.visible ? (runtime.admin.oauthReady ? '已就绪' : '仅部分配置') : '未启用'}`);
  const modeLabel = ({ cdn: 'CDN', direct: '直连', github: 'GitHub Raw' })[runtime.cdn.defaultMode] || runtime.cdn.defaultMode;
  console.log(`   线路：默认 ${modeLabel}；CDN ${runtime.cdn.enabled ? `已启用（${runtime.cdn.baseUrl}）` : '已关闭'}；GitHub Raw ${runtime.githubRaw.enabled ? runtime.githubRaw.baseUrl : '未启用'}`);
  console.log(`   字体：${runtime.fonts.links.length} 个在线样式表 · 4 个区域变量已生成`);
  console.log(`   分类：${Object.keys(categoryTitles).length} 个标题条目；${runtime.adminOnlyCategories.length} 个仅管理员可见；${runtime.hiddenCategories.length} 个完全隐藏（仅前台界面）`);
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(validateConfig() ? 0 : 1);
}

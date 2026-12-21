#!/usr/bin/env node
/**
 * 读取 config.yml → 生成 src/generated/site-config.json（前台构建产物的一部分）。
 * 运行时机：npm run dev / npm run build 之前。生成目录已加入 .gitignore，不提交生成物。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSiteConfig } from '../admin/lib/settings.mjs';
import { buildSiteRuntimeConfig, normaliseCategoryTitles } from './lib/runtime-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (fallback !== undefined) return fallback;
    throw error;
  }
}

export function main() {
  const configPath = path.join(ROOT, 'config.yml');
  const rawConfig = parseSiteConfig(fs.readFileSync(configPath, 'utf8'));
  const categoryTitles = normaliseCategoryTitles(readJson(path.join(ROOT, 'category-titles.json'), {}));
  const categoryVisibility = readJson(path.join(ROOT, 'category-visibility.json'), { hidden: [] });
  const iconData = readJson(path.join(ROOT, 'assets', 'icons', 'footer-icons.json'), {});
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const runtime = buildSiteRuntimeConfig(rawConfig, {
    env: process.env,
    iconData,
    categoryTitles,
    categoryVisibility,
    packageRepository: pkg.repository,
  });
  const outDir = path.join(ROOT, 'src', 'generated');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'site-config.json'), JSON.stringify(runtime, null, 2) + '\n', 'utf8');
  console.log(`⚙️  已生成运行配置：${runtime.site.title} · ${runtime.footerLinks.length} 个页脚链接 · ${({ cdn: 'CDN', github: 'GitHub Raw', direct: '直连' }[runtime.cdn.defaultMode] || '直连')}默认 · 后台${runtime.admin.visible ? (runtime.admin.oauthReady ? '已配置登录' : '仅部分配置') : '未配置登录'}`);
  return runtime;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error('❌ 生成运行配置失败:', error.message); process.exit(1); }
}

#!/usr/bin/env node
/**
 * 把仓库根目录 admin/ 的静态后台复制到 dist/admin/，并：
 *   1. 注入 dist/admin/config.js —— 只含 ICONSHUB_ADMIN_* 等公开运行配置，绝不包含任何密钥；
 *   2. 复制页脚图标库给后台图标选择器；
 *   3. 给后台 CSS / JS / ES Module 引用加内容指纹，避免 GitHub Pages / CDN 继续使用旧缓存。
 * 必须在 vue-cli-service build 之后执行（dist/ 已存在）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getAdminRuntimeConfig } from './lib/runtime-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fingerprint(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
}

export function buildAdmin({ root = ROOT, env = process.env } = {}) {
  const source = path.join(root, 'admin');
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(dist)) throw new Error('dist/ 不存在，请先执行 vue-cli-service build');
  const dest = path.join(dist, 'admin');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, {
    recursive: true,
    filter: (item) => !['.DS_Store', 'config.js'].includes(path.basename(item)),
  });

  // 1) 公开运行配置（与 Gallery 的 admin/config.js 生成方式一致）
  let packageRepository;
  try { packageRepository = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).repository; } catch { /* 使用默认仓库兜底 */ }
  const config = getAdminRuntimeConfig(env, packageRepository);
  const payload = JSON.stringify(config).replace(/&/g, '\\u0026').replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  fs.writeFileSync(path.join(dest, 'config.js'), `/* 由 scripts/build-admin.mjs 在构建时生成；只包含公开配置，不包含任何 Client Secret / Token。 */\nwindow.ICONSHUB_ADMIN_CONFIG = ${payload};\n`, 'utf8');

  // 2) 图标选择器数据
  const iconsSource = path.join(root, 'assets', 'icons', 'footer-icons.json');
  if (!fs.existsSync(iconsSource)) throw new Error(`缺少页脚图标库：${iconsSource}`);
  fs.copyFileSync(iconsSource, path.join(dest, 'footer-icons.json'));

  // 3) 内容指纹（先对原始文件求哈希，再改写引用）
  const hashed = ['admin.css', 'admin.mjs', 'config.js', 'lib/github.mjs', 'lib/icons.mjs', 'lib/categories.mjs', 'lib/settings.mjs', 'lib/cdn-presets.mjs', 'lib/icon-batch.mjs', 'lib/publish-batches.mjs', 'lib/draft-store.mjs', 'lib/footer-settings.mjs', 'lib/font-settings.mjs', 'vendor/js-yaml.mjs'];
  const versions = Object.fromEntries(hashed.map((name) => [name, fingerprint(path.join(dest, name))]));

  const indexPath = path.join(dest, 'index.html');
  let indexHtml = fs.readFileSync(indexPath, 'utf8');
  indexHtml = indexHtml.replace('href="./admin.css"', `href="./admin.css?v=${versions['admin.css']}"`)
    .replace('src="./config.js"', `src="./config.js?v=${versions['config.js']}"`)
    .replace('src="./admin.mjs"', `src="./admin.mjs?v=${versions['admin.mjs']}"`);
  fs.writeFileSync(indexPath, indexHtml, 'utf8');

  const adminScript = path.join(dest, 'admin.mjs');
  let adminText = fs.readFileSync(adminScript, 'utf8');
  for (const lib of ['github', 'icons', 'categories', 'settings', 'cdn-presets', 'icon-batch', 'publish-batches', 'draft-store', 'footer-settings', 'font-settings']) {
    adminText = adminText.replaceAll(`from './lib/${lib}.mjs'`, `from './lib/${lib}.mjs?v=${versions[`lib/${lib}.mjs`]}'`);
  }
  fs.writeFileSync(adminScript, adminText, 'utf8');

  const settingsScript = path.join(dest, 'lib', 'settings.mjs');
  let settingsText = fs.readFileSync(settingsScript, 'utf8');
  for (const lib of ['footer-settings', 'font-settings']) {
    settingsText = settingsText.replaceAll(`from './${lib}.mjs'`, `from './${lib}.mjs?v=${versions[`lib/${lib}.mjs`]}'`);
  }
  settingsText = settingsText.replace("from '../vendor/js-yaml.mjs'", `from '../vendor/js-yaml.mjs?v=${versions['vendor/js-yaml.mjs']}'`);
  fs.writeFileSync(settingsScript, settingsText, 'utf8');

  const enabled = Boolean(config.clientId && config.workerUrl);
  console.log(`🔐 后台已生成：dist/admin/（${enabled ? 'GitHub 登录已配置' : '未配置 OAuth，将显示配置提示'}；内容分支 ${config.contentBranch}）`);
  return { config, versions };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { buildAdmin(); }
  catch (error) { console.error('❌ 生成后台失败:', error.message); process.exit(1); }
}

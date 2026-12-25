/**
 * 将 Vue 构建产出的带内容哈希主入口 app.<hash>.js 另存为稳定入口 app.js，
 * 并把 index.html 的引用改写为 app.js?v=<hash>：
 * - 新页面每次构建都通过新的查询版本读取新入口，避免被 HTTP 缓存锁在旧 JS；
 * - 旧页面缓存里若仍引用 app.js，同一稳定路径始终存在，不会出现哈希文件已删除的 404；
 * - 更早的历史哈希由 public/assets/js/app.<oldhash>.js 兼容加载器接力。
 */
import fs from 'node:fs';
import path from 'node:path';

export function stabilizeAppAssets(distDir) {
  const indexPath = path.join(distDir, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const pattern = /assets\/js\/app\.([a-f0-9]{6,64})\.js/g;
  const hashes = [...new Set(Array.from(html.matchAll(pattern), (match) => match[1]))];
  if (hashes.length !== 1) throw new Error(`index.html 应引用且仅引用一个哈希主入口 app.<hash>.js，实际匹配 ${hashes.length} 个`);
  const hash = hashes[0];
  const jsDir = path.join(distDir, 'assets', 'js');
  const hashedFile = path.join(jsDir, `app.${hash}.js`);
  if (!fs.existsSync(hashedFile)) throw new Error(`找不到主入口 ${hashedFile}`);
  // 保留原哈希文件（在途请求仍可命中），同时提供稳定文件名。
  fs.copyFileSync(hashedFile, path.join(jsDir, 'app.js'));
  if (fs.existsSync(`${hashedFile}.gz`)) fs.copyFileSync(`${hashedFile}.gz`, path.join(jsDir, 'app.js.gz'));
  const stableUrl = `assets/js/app.js?v=${hash}`;
  const rewritten = html.replace(pattern, stableUrl);
  fs.writeFileSync(indexPath, rewritten);
  return { hash, stableUrl, hashedFile: `assets/js/app.${hash}.js` };
}

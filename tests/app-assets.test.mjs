import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stabilizeAppAssets } from '../scripts/lib/stabilize-app-assets.mjs';

test('主入口资产稳定化：带哈希 app.<hash>.js 复制为 app.js，index 改用 app.js?v=<hash> 并保留原哈希与 gzip', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'iconshub-assets-'));
  const js = path.join(dist, 'assets', 'js'); fs.mkdirSync(js, { recursive: true });
  fs.writeFileSync(path.join(js, 'app.abc12345.js'), 'console.log("new app");');
  fs.writeFileSync(path.join(js, 'app.abc12345.js.gz'), 'gzip-placeholder');
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><script defer src="./assets/js/app.abc12345.js"></script>');
  const result = stabilizeAppAssets(dist);
  assert.deepEqual(result, { hash: 'abc12345', stableUrl: 'assets/js/app.js?v=abc12345', hashedFile: 'assets/js/app.abc12345.js' });
  assert.equal(fs.readFileSync(path.join(js, 'app.js'), 'utf8'), 'console.log("new app");');
  assert.equal(fs.readFileSync(path.join(js, 'app.js.gz'), 'utf8'), 'gzip-placeholder');
  assert.equal(fs.readFileSync(path.join(js, 'app.abc12345.js'), 'utf8'), 'console.log("new app");', '在途旧哈希请求仍命中真实文件');
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), '<!doctype html><script defer src="./assets/js/app.js?v=abc12345"></script>');
  // 下一次部署产生不同 hash：仍复制到同一 app.js，新页面靠 ?v= 拉新版本；旧页面引用的稳定 app.js 路径依然存在
  fs.writeFileSync(path.join(js, 'app.def67890.js'), 'console.log("next app");');
  fs.writeFileSync(path.join(dist, 'index.html'), '<script src="./assets/js/app.def67890.js"></script>');
  assert.equal(stabilizeAppAssets(dist).stableUrl, 'assets/js/app.js?v=def67890');
  assert.equal(fs.readFileSync(path.join(js, 'app.js'), 'utf8'), 'console.log("next app");');
  fs.rmSync(dist, { recursive: true, force: true });
  assert.throws(() => stabilizeAppAssets('/nonexistent-iconshub-dist'), /ENOENT/);
});

test('Service Worker v4：HTML/JS/CSS、JSON 与图标全部网络优先 no-cache，旧缓存升级时清理；历史哈希均有兼容加载器', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const sw = fs.readFileSync(path.join(root, 'public', 'service-worker.js'), 'utf8');
  assert.match(sw, /const CACHE_VERSION = 'v4'/);
  assert.doesNotMatch(sw, /await fetch\(request\)\s*;/);
  assert.equal((sw.match(/fetch\(request, \{ cache: 'no-cache' \}\)/g) || []).length >= 3, true, '图标、JSON、页面/HTML/JS 均使用 no-cache');
  assert.match(sw, /caches\.keys\(\)[\s\S]*?filter\(\(name\) => !keep\.has\(name\)\)[\s\S]*?caches\.delete\(name\)/, '激活时清理 iconshub-v3 等旧缓存');
  const shims = ['14b60e9e', '85ec9895', 'af6972e1', 'b0cb80a4', 'bc34ecd5', 'd457c153', 'e90ada7b', 'fd636d14'];
  for (const hash of shims) {
    const file = path.join(root, 'public', 'assets', 'js', `app.${hash}.js`);
    assert.equal(fs.existsSync(file), true, `历史入口 ${hash} 需有过渡兼容文件`);
    const code = fs.readFileSync(file, 'utf8');
    assert.match(code, /new URL\('app\.js', base\)\.href/);
    assert.match(code, /appendChild\(script\)/);
  }
});

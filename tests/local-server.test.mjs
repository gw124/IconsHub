import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalServer } from '../server/local-server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>');

function write(file, data) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }
async function start(options) {
  const app = createLocalServer({ localAdminDir: path.join(ROOT, 'local-admin'), logger: { log() {}, error() {} }, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { app, base, close: () => new Promise((resolve) => app.server.close(resolve)) };
}
function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iconshub-local-'));
  const seedDir = path.join(tmp, 'seed'); const dataDir = path.join(tmp, 'data'); const distDir = path.join(tmp, 'dist');
  write(path.join(seedDir, 'icons', 'Common', 'Cloud.png'), PNG);
  write(path.join(seedDir, 'icons', 'Personal Assets', 'Private.png'), PNG);
  write(path.join(seedDir, 'category-titles.json'), JSON.stringify({ Common: 'Common - 常用', 'Personal Assets': 'Personal Assets - 个人素材' }, null, 2) + '\n');
  write(path.join(distDir, 'index.html'), '<!doctype html><html><body><div id="app">HOME</div></body></html>');
  write(path.join(distDir, 'favicon.ico'), Buffer.from([0, 0, 1, 0]));
  write(path.join(distDir, 'service-worker.js'), 'self.addEventListener("install",()=>{});\n');
  write(path.join(distDir, 'assets', 'app.abc123.js'), 'window.__ICONS_HUB_TEST__=1;'.repeat(80));
  return { tmp, seedDir, dataDir, distDir, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
const postJson = (base, url, data, headers = {}) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });

test('Docker 本地服务：首次启动把内置云端图标种子复制到本地数据目录，之后所有读取和地址都在本地', async (t) => {
  const f = fixture(); t.after(f.cleanup); const s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  assert.equal(await (await fetch(`${s.base}/healthz`)).text(), 'ok\n');
  const db = await (await fetch(`${s.base}/db.json`)).json();
  assert.deepEqual(Object.keys(db), ['Common', 'Personal Assets']);
  assert.deepEqual(db.Common, [{ name: 'Cloud', type: 'png', ext: '.png' }]);
  assert.equal(db.Common[0].course, undefined);
  // 内置隐藏分类的全部图标在本地版同样可用
  const icon = await fetch(`${s.base}/icon/${encodeURIComponent('Personal Assets')}/Private.png`);
  assert.equal(icon.status, 200); assert.deepEqual(Buffer.from(await icon.arrayBuffer()), PNG); assert.equal(icon.headers.get('content-type'), 'image/png');
  // 内置种子已复制到卷中，且没有污染源 public/icon
  assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Common', 'Cloud.png')), true);
  assert.equal(fs.existsSync(path.join(f.dataDir, '.seed-state.json')), true);
  assert.equal(fs.existsSync(path.join(f.dataDir, 'category-titles.json')), true);
  // 首页/后台/静态资源由同一个本地服务提供
  assert.match(await (await fetch(`${s.base}/`)).text(), /HOME/);
  const admin = await fetch(`${s.base}/admin/`); assert.equal(admin.status, 200); assert.match(await admin.text(), /IconsHub Local/);
  assert.match(await (await fetch(`${s.base}/admin/local-admin.mjs`)).text(), /\/api\/local\/icons/);
  const redirect = await fetch(`${s.base}/admin`, { redirect: 'manual' }); assert.equal(redirect.status, 301); assert.equal(redirect.headers.get('location'), '/admin/');
  assert.equal((await fetch(`${s.base}/icon/Common/missing.png`)).status, 404);
  assert.equal((await fetch(`${s.base}/icon/Common/..%2F..%2Fpackage.json`)).status, 404);
  assert.equal((await fetch(`${s.base}/service-worker.js`)).headers.get('cache-control'), 'no-cache');
  assert.equal((await fetch(`${s.base}/db.json`)).headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${s.base}/favicon.ico`)).headers.get('x-content-type-options'), 'nosniff');
  const asset = await fetch(`${s.base}/assets/app.abc123.js`); assert.equal(asset.status, 200); assert.match(asset.headers.get('cache-control'), /immutable/); assert.equal(asset.headers.get('content-encoding'), 'gzip', '文本静态资源按 Accept-Encoding gzip 压缩');
  const html = await fetch(`${s.base}/some/client/route`); assert.equal(html.status, 200); assert.match(await html.text(), /HOME/, '非文件路径回退到 SPA index');
});

test('Docker 本地新增/删除：写入 /data/icons 与本地标题，不覆盖同名，首页 db 立即同步', async (t) => {
  const f = fixture(); t.after(f.cleanup); const s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  const state = await (await fetch(`${s.base}/api/local/state`)).json();
  assert.equal(state.ok, true); assert.equal(state.mode, 'local'); assert.equal(state.cdnEnabled, false); assert.equal(state.totalIcons, 2);
  assert.deepEqual(await (await fetch(`${s.base}/api/local/runtime`)).json(), { ok: true, categoryTitles: { Common: 'Common - 常用', 'Personal Assets': 'Personal Assets - 个人素材' } });
  assert.deepEqual(state.categories.map((c) => [c.name, c.title, c.count]), [['Common', 'Common - 常用', 1], ['Personal Assets', 'Personal Assets - 个人素材', 1]]);
  // 新分类：显示标题与本地文件夹名分离；base64 上传到本地盘
  let res = await postJson(s.base, '/api/local/icons', { category: 'Local Tools', title: 'Local Tools - 本地工具', files: [{ name: '新图标.PNG', data: SVG.toString('base64') }] });
  assert.equal(res.status, 201); let body = await res.json();
  assert.equal(body.ok, true); assert.equal(body.category, 'Local Tools'); assert.equal(body.title, 'Local Tools - 本地工具'); assert.deepEqual(body.added, ['新图标.png']); assert.equal(body.totalIcons, 3);
  const onDisk = path.join(f.dataDir, 'icons', 'Local Tools', '新图标.png'); assert.deepEqual(fs.readFileSync(onDisk), SVG);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8')), { Common: 'Common - 常用', 'Personal Assets': 'Personal Assets - 个人素材', 'Local Tools': 'Local Tools - 本地工具' });
  const db = await (await fetch(`${s.base}/db.json`)).json(); assert.deepEqual(Object.keys(db), ['Common', 'Personal Assets', 'Local Tools']); assert.deepEqual(db['Local Tools'], [{ name: '新图标', type: 'png', ext: '.png' }]);
  assert.equal((await (await fetch(`${s.base}/api/local/runtime`)).json()).categoryTitles['Local Tools'], 'Local Tools - 本地工具', '前台可动态读取本地新增分类标题');
  const got = await fetch(`${s.base}/icon/${encodeURIComponent('Local Tools')}/${encodeURIComponent('新图标.png')}`); assert.equal(got.status, 200); assert.deepEqual(Buffer.from(await got.arrayBuffer()), SVG);
  // 同分类再次上传同名（大小写不敏感）自动追加 -2，再传 SVG 同名主体保留扩展名
  res = await postJson(s.base, '/api/local/icons', { category: 'local tools', files: [{ name: '新图标.png', data: PNG.toString('base64') }, { name: '新图标.svg', data: SVG.toString('base64') }] });
  body = await res.json(); assert.equal(res.status, 201); assert.equal(body.category, 'Local Tools'); assert.deepEqual(body.added, ['新图标-2.png', '新图标.svg']); assert.equal(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8'))['local tools'], undefined, '大小写不同复用已有分类，不重复登记');
  assert.equal(fs.readdirSync(path.join(f.dataDir, 'icons', 'Local Tools')).length, 3);
  // 非法上传整体拒绝：格式 / 大小 / 越级分类 / 空批次
  for (const payload of [
    { category: 'Local Tools', files: [{ name: 'bad.exe', data: PNG.toString('base64') }] },
    { category: '../escape', files: [{ name: 'ok.png', data: PNG.toString('base64') }] },
    { category: 'Local Tools', files: [{ name: 'empty.png', data: '' }] },
    { category: 'Local Tools', files: [] },
    { category: 'Local Tools', title: 'bad\u0007', files: [{ name: 'ok.png', data: PNG.toString('base64') }] },
  ]) { const bad = await postJson(s.base, '/api/local/icons', payload); assert.equal(bad.status, 400, JSON.stringify(payload)); assert.equal((await bad.json()).ok, false); }
  assert.equal(fs.readdirSync(path.join(f.dataDir, 'icons', 'Local Tools')).length, 3, '非法上传不写入任何文件');
  // 删除本地图标（中文路径），空分类自动消失
  res = await fetch(`${s.base}/api/local/icons`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: ['Local Tools/新图标.png', 'Local Tools/新图标-2.png', 'Local Tools/新图标.svg'] }) });
  body = await res.json(); assert.equal(res.status, 200); assert.equal(body.deleted.length, 3); assert.equal(body.totalIcons, 2); assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Local Tools')), false);
  assert.equal((await (await fetch(`${s.base}/db.json`)).json())['Local Tools'], undefined);
  // 越级删除拒绝
  res = await fetch(`${s.base}/api/local/icons`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: ['../package.json'] }) }); assert.equal(res.status, 400);
});

test('Docker 本地持久化：重启保留新增图标与删除操作，不重新灌入被删的种子；可选令牌保护写接口', async (t) => {
  const f = fixture(); t.after(f.cleanup);
  let s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir, adminToken: 'secret-token' });
  // 无 / 错误令牌禁止写
  assert.equal((await postJson(s.base, '/api/local/icons', { category: 'NoAuth', files: [{ name: 'x.png', data: PNG.toString('base64') }] })).status, 401);
  assert.equal((await postJson(s.base, '/api/local/icons', { category: 'NoAuth', files: [{ name: 'x.png', data: PNG.toString('base64') }] }, { 'x-iconshub-local-admin-token': 'wrong' })).status, 401);
  const auth = { 'x-iconshub-local-admin-token': 'secret-token' };
  let res = await postJson(s.base, '/api/local/icons', { category: 'Persist', title: 'Persist - 持久化', files: [{ name: 'Keep.png', data: PNG.toString('base64') }] }, auth); assert.equal(res.status, 201);
  res = await fetch(`${s.base}/api/local/icons`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify({ paths: ['Common/Cloud.png'] }) }); assert.equal(res.status, 200);
  assert.equal((await (await fetch(`${s.base}/api/local/state`)).json()).authRequired, true);
  // 模拟升级新镜像：云端种子多了一张新图标；已有本地文件不覆盖、已删除的种子不复活、新种子增量复制
  fs.writeFileSync(path.join(f.dataDir, 'icons', 'Persist', 'Keep.png'), Buffer.from('locally-modified'));
  write(path.join(f.seedDir, 'icons', 'Common', 'Cloud.png'), PNG);
  write(path.join(f.seedDir, 'icons', 'Common', 'NewCloud.svg'), SVG);
  await s.close();
  s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  const db = await (await fetch(`${s.base}/db.json`)).json();
  assert.deepEqual(Object.keys(db), ['Common', 'Personal Assets', 'Persist']); assert.deepEqual(db.Common, [{ name: 'NewCloud', type: 'svg', ext: '.svg' }], '只增量加入新种子，不复活已删的 Cloud.png'); assert.deepEqual(db.Persist, [{ name: 'Keep', type: 'png', ext: '.png' }]);
  assert.equal(fs.readFileSync(path.join(f.dataDir, 'icons', 'Persist', 'Keep.png'), 'utf8'), 'locally-modified', '已有本地文件即使与种子同名也绝不覆盖');
});

test('Docker 本地同一批分分类上传：每个文件独立分类，一次写入多个目录并登记各自标题；任一非法则整批不落盘', async (t) => {
  const f = fixture(); t.after(f.cleanup); const s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  const res = await postJson(s.base, '/api/local/icons', { files: [
    { name: 'Router.png', data: PNG.toString('base64'), category: 'Common' },
    { name: 'Router.png', data: SVG.toString('base64'), category: 'Network Tools', title: 'Network Tools - 网络工具' },
    { name: 'Panel.svg', data: SVG.toString('base64'), category: 'Common' },
    { name: 'Private2.png', data: PNG.toString('base64'), category: 'Internal Lab', title: 'Internal Lab - 内部实验' },
  ] });
  assert.equal(res.status, 201); const body = await res.json();
  assert.deepEqual(body.categories, [
    { category: 'Common', title: 'Common - 常用', added: ['Router.png', 'Panel.svg'] },
    { category: 'Network Tools', title: 'Network Tools - 网络工具', added: ['Router.png'] },
    { category: 'Internal Lab', title: 'Internal Lab - 内部实验', added: ['Private2.png'] },
  ]);
  assert.equal(body.totalIcons, 6);
  assert.deepEqual(fs.readFileSync(path.join(f.dataDir, 'icons', 'Common', 'Router.png')), PNG);
  assert.deepEqual(fs.readFileSync(path.join(f.dataDir, 'icons', 'Network Tools', 'Router.png')), SVG, '不同分类可以保存同名文件');
  assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Common', 'Router-2.png')), false, '同名不同分类不会误加 -2');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8')), { Common: 'Common - 常用', 'Personal Assets': 'Personal Assets - 个人素材', 'Network Tools': 'Network Tools - 网络工具', 'Internal Lab': 'Internal Lab - 内部实验' });
  const db = await (await fetch(`${s.base}/db.json`)).json(); assert.equal(db.Common.length, 3); assert.equal(db['Network Tools'][0].name, 'Router'); assert.equal(db['Internal Lab'][0].name, 'Private2');
  const runtime = await (await fetch(`${s.base}/api/local/runtime`)).json(); assert.equal(runtime.categoryTitles['Internal Lab'], 'Internal Lab - 内部实验');
  // 一批中任一文件分类无效/标题非法：全部拒绝，不产生半批文件或新分类
  const snapshot = fs.readdirSync(path.join(f.dataDir, 'icons')).sort();
  for (const files of [
    [{ name: 'Good.png', data: PNG.toString('base64'), category: 'Should Not Exist' }, { name: 'Bad.exe', data: PNG.toString('base64'), category: 'Common' }],
    [{ name: 'Good2.png', data: PNG.toString('base64'), category: 'Should Not Exist' }, { name: 'BadTitle.png', data: PNG.toString('base64'), category: 'Another New', title: 'bad\u0007' }],
  ]) { const bad = await postJson(s.base, '/api/local/icons', { files }); assert.equal(bad.status, 400); }
  assert.deepEqual(fs.readdirSync(path.join(f.dataDir, 'icons')).sort(), snapshot); assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Should Not Exist')), false);
});

test('Docker 本地分类管理：独立新增空分类并登记标题，重复/非法拒绝，随后可直接上传到该分类', async (t) => {
  const f = fixture(); t.after(f.cleanup); const s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  let res = await postJson(s.base, '/api/local/categories', { name: 'Media Server', title: 'Media Server - 媒体服务' });
  assert.equal(res.status, 201); let body = await res.json();
  assert.deepEqual(body.category, { name: 'Media Server', title: 'Media Server - 媒体服务', count: 0 });
  assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Media Server')), true, '建立空目录');
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8'))['Media Server'], 'Media Server - 媒体服务');
  let state = await (await fetch(`${s.base}/api/local/state`)).json();
  assert.deepEqual(state.categories.find((c) => c.name === 'Media Server'), { name: 'Media Server', title: 'Media Server - 媒体服务', count: 0, files: [] });
  assert.equal((await (await fetch(`${s.base}/db.json`)).json())['Media Server'], undefined, '空分类暂不出现在前台 db，上传首张图标后出现');
  // 只填显示名称：自动取“ - ”前作为文件夹名；标题留空则使用文件夹名
  res = await postJson(s.base, '/api/local/categories', { name: 'Media Server - 重复', title: '' }); // 文件夹名包含“ - ”是合法字面名，不是自动拆分
  assert.equal(res.status, 201); assert.equal((await res.json()).category.title, 'Media Server - 重复');
  res = await postJson(s.base, '/api/local/categories', { name: 'media server', title: '重复' }); assert.equal(res.status, 409);
  for (const bad of [{ name: '../evil', title: 'bad' }, { name: '', title: 'bad' }, { name: 'Valid', title: 'bad\u0007' }]) { res = await postJson(s.base, '/api/local/categories', bad); assert.equal(res.status, 400, JSON.stringify(bad)); }
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8'))['../../evil'], undefined);
  // 上传到刚创建的空分类：复用标题且不重复登记
  res = await postJson(s.base, '/api/local/icons', { files: [{ name: 'Jellyfin.png', data: PNG.toString('base64'), category: 'Media Server' }] }); assert.equal(res.status, 201); body = await res.json();
  assert.equal(body.categories[0].title, 'Media Server - 媒体服务'); assert.equal(body.totalIcons, 3);
  state = await (await fetch(`${s.base}/api/local/state`)).json(); assert.equal(state.categories.find((c) => c.name === 'Media Server').count, 1);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8'))).filter((k) => k === 'Media Server').length, 1);
});

test('Docker 本地图标重命名：同一分类内原地改名，内容/统计/标题不变，旧地址失效；冲突与非法扩展名整批拒绝', async (t) => {
  const f = fixture(); t.after(f.cleanup); const s = await start({ dataDir: f.dataDir, seedDir: f.seedDir, distDir: f.distDir }); t.after(s.close);
  const patch = (data) => fetch(`${s.base}/api/local/icons`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  let res = await patch({ category: 'Common', name: 'Cloud.png', newName: 'Cloud 云盘.svg' }); assert.equal(res.status, 400, '不能通过改名扩展名改变内容类型');
  assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Common', 'Cloud.png')), true);
  res = await patch({ category: '../Common', name: '../Cloud.png', newName: 'evil.png' }); assert.equal(res.status, 400, '原文件名禁止路径穿越');
  res = await patch({ category: 'Common', name: 'Missing.png', newName: 'New.png' }); assert.equal(res.status, 404);
  res = await patch({ category: 'Common', name: 'Cloud.png', newName: 'Cloud 云盘.png' }); assert.equal(res.status, 200);
  let body = await res.json(); assert.equal(body.ok, true); assert.deepEqual([body.category, body.oldName, body.newName, body.totalIcons], ['Common', 'Cloud.png', 'Cloud 云盘.png', 2]);
  const newFile = path.join(f.dataDir, 'icons', 'Common', 'Cloud 云盘.png'); assert.deepEqual(fs.readFileSync(newFile), PNG); assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Common', 'Cloud.png')), false);
  assert.equal((await fetch(`${s.base}/icon/Common/Cloud.png`)).status, 404); let image = await fetch(`${s.base}/icon/${encodeURIComponent('Common')}/${encodeURIComponent('Cloud 云盘.png')}`); assert.equal(image.status, 200); assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  let db = await (await fetch(`${s.base}/db.json`)).json(); assert.deepEqual(db.Common, [{ name: 'Cloud 云盘', type: 'png', ext: '.png' }]); assert.equal(db['Personal Assets'].length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'category-titles.json'), 'utf8')), { Common: 'Common - 常用', 'Personal Assets': 'Personal Assets - 个人素材' });
  // 上传第二张后，重命名为已有文件（大小写不敏感）必须拒绝且两者都保留
  res = await postJson(s.base, '/api/local/icons', { files: [{ name: 'Other.png', data: SVG.toString('base64'), category: 'Common' }] }); assert.equal(res.status, 201);
  res = await patch({ category: 'common', name: 'Cloud 云盘.png', newName: 'other.png' }); assert.equal(res.status, 409);
  assert.equal(fs.existsSync(newFile), true); assert.deepEqual(fs.readFileSync(path.join(f.dataDir, 'icons', 'Common', 'Other.png')), SVG);
  res = await patch({ category: 'Common', name: 'Cloud 云盘.png', newName: 'Cloud 云盘.png' }); assert.equal(res.status, 400);
  // 仅改大小写可行
  res = await patch({ category: 'Common', name: 'Other.png', newName: 'OTHER.png' }); assert.equal(res.status, 200);
  assert.equal(fs.existsSync(path.join(f.dataDir, 'icons', 'Common', 'OTHER.png')), true); db = await (await fetch(`${s.base}/db.json`)).json(); assert.deepEqual(db.Common.map((item) => item.name), ['Cloud 云盘', 'OTHER']);
});

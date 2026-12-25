import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ICON_EXTENSIONS,
  MAX_ICON_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_BYTES,
  iconExtensionOf,
  iconKind,
  formatBytes,
  validateIconFile,
  sanitizeIconCategory,
  sanitizeIconFileName,
  uniqueIconUploadPath,
  listIconCategoriesFromTree,
} from '../../admin/lib/icons.mjs';

test('支持的图标格式与扫描器一致：png/jpg/jpeg/svg/webp/ico', () => {
  assert.deepEqual([...ICON_EXTENSIONS], ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico']);
  assert.equal(MAX_UPLOAD_FILES, 500, '草稿箱可批量选择 500 个，实际按单批上限自动分批推送');
  assert.equal(MAX_ICON_BYTES, 20 * 1024 * 1024);
  assert.equal(MAX_UPLOAD_BYTES, 100 * 1024 * 1024);
  for (const [name, kind] of [['a.PNG', 'png'], ['b.JPG', 'jpg'], ['c.Jpeg', 'jpeg'], ['d.svg', 'svg'], ['e.WebP', 'webp'], ['f.ICO', 'ico'], ['dir/with/中文 名.png', 'png']]) {
    assert.equal(iconExtensionOf(name), `.${kind}`);
    assert.equal(iconKind(name), kind);
  }
  for (const bad of ['anim.gif', 'photo.avif', 'clip.mp4', 'noext', '.png', 'trailing.', '', null]) {
    assert.equal(iconKind(bad), null, String(bad));
  }
});

test('上传大小校验：空文件、非图标、超过 20MB 都给出明确原因', () => {
  assert.equal(validateIconFile('logo.png', 1024), null);
  assert.equal(validateIconFile('logo.svg', MAX_ICON_BYTES), null, '恰好 20MB 允许');
  assert.match(validateIconFile('bad.gif', 10), /不支持的图标格式.*支持 PNG、JPG、JPEG、SVG、WebP、ICO/);
  assert.match(validateIconFile('empty.png', 0), /为空或大小无效/);
  assert.match(validateIconFile('nan.png', Number.NaN), /为空或大小无效/);
  assert.match(validateIconFile('huge.png', MAX_ICON_BYTES + 1), /超过单个图标 20\.00 MB.*当前 20\.00 MB/);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(20 * 1024 * 1024), '20.00 MB');
  assert.equal(formatBytes(Number.NaN), '-');
});

test('新分类名清理：允许中文与空格公共分类名，拒绝路径分隔符、隐藏目录和超长名称', () => {
  assert.equal(sanitizeIconCategory('  Self-Hosted Services  '), 'Self-Hosted Services');
  assert.equal(sanitizeIconCategory(' 品牌 / 新品:图标 '), '品牌 _ 新品_图标');
  assert.equal(sanitizeIconCategory('测试分类...'), '测试分类');
  assert.equal(sanitizeIconCategory('a\\b'), 'a_b');
  assert.equal(sanitizeIconCategory('A   B'), 'A B');
  assert.equal(sanitizeIconCategory('A\t\tB'), 'A__B');
  for (const bad of ['', '   ', '.', '..', '.hidden', '../evil', '..\\evil']) {
    assert.throws(() => sanitizeIconCategory(bad), /分类名/, JSON.stringify(bad));
  }
  assert.throws(() => sanitizeIconCategory('图'.repeat(81)), /不能超过 80/);
  assert.equal(Array.from(sanitizeIconCategory('图'.repeat(80))).length, 80);
});

test('图标文件名清理：去掉目录前缀，保留中文/空格/+，扩展名小写，拒绝不支持的格式', () => {
  assert.equal(sanitizeIconFileName('C:\\fakepath\\My Icon.PNG'), 'My Icon.png');
  assert.equal(sanitizeIconFileName('../../etc/我的 图标+1.JPEG'), '我的 图标+1.jpeg');
  assert.equal(sanitizeIconFileName('  a:b*c?.SVG  '), 'a_b_c_.svg');
  assert.equal(sanitizeIconFileName('...hidden.png'), 'hidden.png');
  assert.equal(sanitizeIconFileName('ipw.cn.png'), 'ipw.cn.png', '文件名主体的点保留');
  assert.equal(sanitizeIconFileName('Github-actions_B.png.png'), 'Github-actions_B.png.png');
  const long = sanitizeIconFileName(`${'图'.repeat(200)}.webp`);
  assert.equal(Array.from(long.slice(0, -5)).length, 160);
  assert.ok(long.endsWith('.webp'));
  for (const bad of ['', '   ', 'anim.gif', 'movie.mp4', 'noext', 'trailing.', '.png', '...png']) {
    assert.throws(() => sanitizeIconFileName(bad), /文件名|不支持/, JSON.stringify(bad));
  }
});

test('同名上传自动追加 -2、-3，不覆盖已有文件（大小写不敏感）', () => {
  const existing = ['public/icon/Common/Logo.png', 'public/icon/Common/logo-2.PNG', 'public/icon/Common/other.png'];
  const first = uniqueIconUploadPath('Common', 'Logo.png', existing);
  assert.deepEqual(first, { path: 'public/icon/Common/Logo-3.png', name: 'Logo-3.png', category: 'Common' });
  existing.push(first.path);
  assert.equal(uniqueIconUploadPath('Common', 'LOGO.PNG', existing).name, 'LOGO-4.png');
  const fresh = uniqueIconUploadPath(' 测试 分类 ', 'Icon.SVG', existing);
  assert.deepEqual(fresh, { path: 'public/icon/测试 分类/Icon.svg', name: 'Icon.svg', category: '测试 分类' });
  existing.push(fresh.path);
  assert.equal(uniqueIconUploadPath('测试 分类', 'Icon.svg', existing).name, 'Icon-2.svg');
  assert.equal(uniqueIconUploadPath('Common', 'other.png', ['public/icon/common/OTHER.png']).name, 'other-2.png');
});

test('从 Git 文件树解析现有图标：只取 public/icon/<分类>/ 的直接受支持文件', () => {
  const entries = [
    { type: 'tree', path: 'public/icon/Empty', sha: 't0' },
    { type: 'blob', path: 'public/icon/Common/115.png', size: 18890, sha: 's115' },
    { type: 'blob', path: 'public/icon/Common/Apple.jpeg', size: 8213, sha: 'sApple' },
    { type: 'blob', path: 'public/icon/Common/BaiduDrive.svg', size: 1763, sha: 'sBaidu' },
    { type: 'blob', path: 'public/icon/Common/1.webp', size: 100, sha: 's1' },
    { type: 'blob', path: 'public/icon/Common/樂_ICO.ico', size: 40052, sha: 'sIco' },
    { type: 'blob', path: 'public/icon/Common/Github-actions_B.png.png', size: 55759, sha: 'sDupExt' },
    { type: 'blob', path: 'public/icon/Common/readme.txt', size: 12, sha: 'sTxt' },
    { type: 'blob', path: 'public/icon/Common/nested/deep.png', size: 10, sha: 'sDeep' },
    { type: 'blob', path: 'public/icon/.hidden/secret.png', size: 10, sha: 'sHidden' },
    { type: 'blob', path: 'public/icon/root.png', size: 10, sha: 'sRoot' },
    { type: 'blob', path: 'public/icon/Another/anim.gif', size: 10, sha: 'sGif' },
    { type: 'blob', path: 'public/icon/Uncategorized/Myicon.png', size: 59354, sha: 'sPng' },
    { type: 'blob', path: 'public/icon/Uncategorized/Myicon.svg', size: 2043, sha: 'sSvg' },
    { type: 'blob', path: 'public/icon/Uncategorized/亚洲.png', size: 16410, sha: 'sAsia' },
    { type: 'commit', path: 'public/icon/Submodule', sha: 'sSub' },
  ];
  const categories = listIconCategoriesFromTree(entries);
  assert.deepEqual(categories.map((c) => c.name), ['Common', 'Uncategorized']);
  const [common, uncategorized] = categories;
  assert.equal(common.count, 6);
  assert.equal(uncategorized.count, 3);
  assert.deepEqual(common.files.map((f) => f.name), ['1.webp', '115.png', '樂_ICO.ico', 'Apple.jpeg', 'BaiduDrive.svg', 'Github-actions_B.png.png']);
  assert.deepEqual(uncategorized.files.map((f) => f.name), ['亚洲.png', 'Myicon.png', 'Myicon.svg']);
  assert.deepEqual(common.files[1], { path: 'public/icon/Common/115.png', name: '115.png', kind: 'png', size: 18890, sha: 's115' });
  assert.equal(common.files.find((f) => f.name === '樂_ICO.ico').kind, 'ico');
  assert.equal(common.files.find((f) => f.name === 'Apple.jpeg').kind, 'jpeg');
  assert.deepEqual(listIconCategoriesFromTree([]), []);
  assert.deepEqual(listIconCategoriesFromTree(null), []);
});

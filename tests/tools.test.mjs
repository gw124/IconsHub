import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { renamedIconPath } from '../admin/lib/icons.mjs';

const require = createRequire(import.meta.url);
const { shouldOptimize } = require('../scripts/optimize-images.js');

test('发布期图片优化只挑选大体积或超大尺寸的位图', () => {
  assert.equal(shouldOptimize(200 * 1024, { width: 512, height: 512 }), true, '超过 120KB 才重新压缩');
  assert.equal(shouldOptimize(80 * 1024, { width: 2048, height: 2048 }), true, '2048 原图即使体积小也缩放');
  assert.equal(shouldOptimize(80 * 1024, { width: 1025, height: 1024 }), true, '最长边超过 1024');
  assert.equal(shouldOptimize(80 * 1024, { width: 1024, height: 1024 }), false, '已经较小的 1024 图标保持原样');
  assert.equal(shouldOptimize(80 * 1024, { width: 512, height: 512 }), false);
  assert.equal(shouldOptimize(500 * 1024, null), false);
});


test('图标重命名纯函数：只改名称、扩展名不变、不覆盖同分类已有文件，允许仅改大小写', () => {
  const existing = ['public/icon/Common/Alist.png', 'public/icon/Common/Other.PNG', 'public/icon/Self-Hosted Services/AdGuard.png'];
  assert.deepEqual(renamedIconPath('Common', 'Alist.png', 'Alist 网盘.png', existing), { path: 'public/icon/Common/Alist 网盘.png', name: 'Alist 网盘.png', category: 'Common', oldPath: 'public/icon/Common/Alist.png' });
  assert.equal(renamedIconPath('Common', 'Alist.png', 'ALIST.png', existing).path, 'public/icon/Common/ALIST.png', '仅改大小写不算冲突');
  assert.throws(() => renamedIconPath('Common', 'Alist.png', 'Alist.png', existing), /相同/);
  assert.throws(() => renamedIconPath('Common', 'Alist.png', 'Other.png', existing), /已存在/, '大小写不敏感判重');
  assert.equal(renamedIconPath('Common', 'Alist.png', 'AdGuard.png', existing).path, 'public/icon/Common/AdGuard.png', '其它分类的同名文件不影响本分类');
  assert.throws(() => renamedIconPath('Common', 'Alist.png', 'Alist 网盘.jpg', existing), /扩展名需保持 \.png/);
  assert.throws(() => renamedIconPath('Common', 'Alist.png', 'Alist.txt', existing), /不支持的图标格式/);
  assert.deepEqual(renamedIconPath('Common', 'Alist.png', '  新 名字.png', existing).name, '新 名字.png', '保留中文和空格并整理空白');
});

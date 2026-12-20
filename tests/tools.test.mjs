import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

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

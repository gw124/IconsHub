import test from 'node:test';
import assert from 'node:assert/strict';
import { planPublishBatches, publishBatchCount } from '../../admin/lib/publish-batches.mjs';

const files = (n) => Array.from({ length: n }, (_, i) => ({ path: `public/icon/Common/${i}.png`, base64: 'eA==' }));
const dels = (n) => Array.from({ length: n }, (_, i) => `public/icon/Common/old-${i}.png`);

test('草稿箱分批计划：按每批≤21个文件内容、≤20个删除路径切片，批次取两者较大值且不丢项', () => {
  assert.equal(publishBatchCount(0, 0), 0);
  assert.equal(publishBatchCount(21, 20), 1);
  assert.equal(publishBatchCount(22, 20), 2);
  assert.equal(publishBatchCount(20, 21), 2);
  assert.equal(publishBatchCount(500, 0), 24);
  assert.throws(() => publishBatchCount(-1, 0), /分批数量无效/);
  const single = planPublishBatches({ files: files(21), deletions: dels(20), message: 'Draft box: all via IconsHub admin' });
  assert.equal(single.length, 1); assert.equal(single[0].message, 'Draft box: all via IconsHub admin'); assert.equal(single[0].files.length, 21); assert.equal(single[0].deletions.length, 20);

  const f = files(55), d = dels(45);
  const batches = planPublishBatches({ files: f, deletions: d, message: 'Draft box: bulk via IconsHub admin' });
  assert.equal(batches.length, 3);
  assert.deepEqual(batches.map((b) => [b.files.length, b.deletions.length]), [[21, 20], [21, 20], [13, 5]]);
  assert.deepEqual(batches.flatMap((b) => b.files), f, '文件顺序稳定且一个不少');
  assert.deepEqual(batches.flatMap((b) => b.deletions), d, '删除路径顺序稳定且一个不少');
  assert.deepEqual(batches.map((b) => b.message), ['Draft box: bulk via IconsHub admin [batch 1/3]', 'Draft box: bulk via IconsHub admin [batch 2/3]', 'Draft box: bulk via IconsHub admin [batch 3/3]']);

  const deleteOnly = planPublishBatches({ deletions: dels(45), message: 'delete' });
  assert.deepEqual(deleteOnly.map((b) => [b.files.length, b.deletions.length]), [[0, 20], [0, 20], [0, 5]]);
  const filesOnly = planPublishBatches({ files: files(43), message: '' });
  assert.deepEqual(filesOnly.map((b) => b.files.length), [21, 21, 1]);
  assert.match(filesOnly[0].message, /IconsHub draft changes \[batch 1\/3\]/);
  assert.throws(() => planPublishBatches({}), /没有可分批提交/);
  assert.throws(() => publishBatchCount(1.5, 0), /分批数量无效/);
});

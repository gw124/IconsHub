import test from 'node:test';
import assert from 'node:assert/strict';
import { planPublishBatches, publishBatchCount } from '../../admin/lib/publish-batches.mjs';

const files = (n) => Array.from({ length: n }, (_, i) => ({ path: `public/icon/Common/${i}.png`, base64: 'eA==' }));
const dels = (n) => Array.from({ length: n }, (_, i) => `public/icon/Common/old-${i}.png`);
const filesUp = (n) => Array.from({ length: n }, (_, i) => ({ path: `public/icon/Common/new-${i}.png`, base64: 'eA==' }));

test('草稿箱分批计划：按每批≤21个文件内容、≤20个删除路径切片，批次取两者较大值且不丢项', () => {
  assert.equal(publishBatchCount(0, 0), 0);
  assert.equal(publishBatchCount(21, 20), 1);
  assert.equal(publishBatchCount(22, 20), 2);
  assert.equal(publishBatchCount(20, 21), 2);
  assert.equal(publishBatchCount(500, 0), 24);
  assert.equal(publishBatchCount(1, 1, 2), 2, '2个显式删除先占1批，再写1个文件/清1个旧路径占1批');
  assert.equal(publishBatchCount(46, 25, 25), 5, '25个先删占2批 + 46文件(3批)/25清理(2批) 取3批 =5');
  assert.equal(publishBatchCount(1, 0, 21), 3, '21个先删占2批 + 1个文件占1批');
  assert.throws(() => publishBatchCount(-1, 0), /分批数量无效/);
  assert.throws(() => publishBatchCount(1, 0, -1), /分批数量无效/);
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


test('先删除后重命名：显式删除单独排在最前，重命名新副本与旧路径清理在后；批次连续编号并保留顺序', () => {
  const files = [{ path: 'public/icon/Common/NewName.png', base64: 'bmV3' }];
  const batches = planPublishBatches({ deleteFirst: ['public/icon/Common/OldName.png'], deletions: ['public/icon/Common/Source.png'], files, message: 'Draft box: rename 1 icon, delete 1 icon via IconsHub admin' });
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[0], { message: 'Draft box: rename 1 icon, delete 1 icon via IconsHub admin [batch 1/2]', files: [], deletions: ['public/icon/Common/OldName.png'] }, '第1批只删除显式标记的旧文件');
  assert.deepEqual(batches[1], { message: 'Draft box: rename 1 icon, delete 1 icon via IconsHub admin [batch 2/2]', files, deletions: ['public/icon/Common/Source.png'] }, '第2批才写入重命名的新路径，同时清理来源旧路径');
  // 先删 25 个占2批；随后 46 个文件内容占3批、剩余旧路径25个占2批 → 总 5 批
  const big = planPublishBatches({ deleteFirst: dels(25), deletions: dels(25), files: filesUp(46), message: 'm' });
  assert.equal(big.length, 5);
  assert.deepEqual(big.map((b) => b.message), ['m [batch 1/5]', 'm [batch 2/5]', 'm [batch 3/5]', 'm [batch 4/5]', 'm [batch 5/5]']);
  assert.deepEqual(big.map((b) => [b.files.length, b.deletions.length]), [[0, 20], [0, 5], [21, 20], [21, 5], [4, 0]]);
  assert.deepEqual([...big[0].deletions, ...big[1].deletions], dels(25), '所有显式删除都发生在任何文件写入之前');
  assert.deepEqual(big.slice(2).flatMap((b) => b.files), filesUp(46));
  assert.deepEqual(big.slice(2).flatMap((b) => b.deletions), dels(25));
  assert.throws(() => planPublishBatches({ deleteFirst: 'x' }), /分批内容格式无效/);
});

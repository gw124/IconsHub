import test from 'node:test';
import assert from 'node:assert/strict';
import { planIconRename, buildIconBatchPlan, iconBatchCommitMessage } from '../../admin/lib/icon-batch.mjs';

const P = (name, category = 'Common') => `public/icon/${category}/${name}`;
const EXISTING = ['Common/A.png', 'Common/B.png', 'Common/C.png'].map((name) => P(name.split('/')[1], name.split('/')[0]));

test('图标草稿重命名：可连续暂存、允许目标占用待删除/待移走的旧文件，拒绝仍然保留的重名和改扩展名', () => {
  const first = planIconRename({ category: 'Common', oldName: 'A.png', newName: 'A2.png', existingPaths: EXISTING });
  assert.deepEqual(first, { category: 'Common', oldPath: P('A.png'), oldName: 'A.png', newPath: P('A2.png'), newName: 'A2.png' });
  assert.throws(() => planIconRename({ category: 'Common', oldName: 'A.png', newName: 'B.png', existingPaths: EXISTING }), /已存在文件“B\.png”/);
  assert.throws(() => planIconRename({ category: 'Common', oldName: 'A.png', newName: 'A.svg', existingPaths: EXISTING }), /扩展名需保持 \.png/);
  assert.throws(() => planIconRename({ category: 'Common', oldName: 'A.png', newName: 'A.png', existingPaths: EXISTING }), /相同/);
  // B 已标记待删除：A 可以改名为 B，最终 B 是新内容，不会把新文件又删掉
  assert.equal(planIconRename({ category: 'Common', oldName: 'A.png', newName: 'B.png', existingPaths: EXISTING, deletions: [P('B.png')] }).newPath, P('B.png'));
  // B 已暂存重命名到 C：B 的原位置腾出，A 可以改成 B；两条草稿保存顺序不影响
  const moveB = planIconRename({ category: 'Common', oldName: 'B.png', newName: 'D.png', existingPaths: EXISTING });
  const moveA = planIconRename({ category: 'Common', oldName: 'A.png', newName: 'B.png', existingPaths: EXISTING, renames: [moveB] });
  assert.equal(moveA.newPath, P('B.png'));
  // 两条草稿不能写入同一个目标（忽略大小写）
  assert.throws(() => planIconRename({ category: 'Common', oldName: 'C.png', newName: 'b.png', existingPaths: [P('C.png')], renames: [moveA] }), /已被另一个待重命名的图标使用/);
  const targetOther = { category: 'Common', oldPath: P('A.png'), oldName: 'A.png', newPath: P('D.png'), newName: 'D.png' };
  assert.throws(() => planIconRename({ category: 'Common', oldName: 'B.png', newName: 'd.png', existingPaths: [P('B.png')], renames: [targetOther] }), /已被另一个待重命名的图标使用/);
});

test('统一保存计划：多个重命名与删除合并一次提交；删除旧名后被新名覆盖、链式改名、仅大小写改名都正确生成 files/deletions', () => {
  const multi = buildIconBatchPlan({
    existingPaths: EXISTING,
    renames: [
      { category: 'Common', oldPath: P('A.png'), oldName: 'A.png', newPath: P('A2.png'), newName: 'A2.png' },
      { category: 'Common', oldPath: P('B.png'), oldName: 'B.png', newPath: P('B2.png'), newName: 'B2.png' },
    ],
    deletions: [P('C.png')],
  });
  assert.deepEqual(multi.operations.map((op) => [op.oldPath, op.newPath]), [[P('A.png'), P('A2.png')], [P('B.png'), P('B2.png')]]);
  assert.deepEqual(multi.deletedPaths, [P('C.png')]);
  assert.deepEqual(multi.deletions, [P('C.png'), P('A.png'), P('B.png')]);
  assert.equal(multi.renameCount, 2); assert.equal(multi.deleteCount, 1); assert.equal(multi.overwrittenDeletes.length, 0);
  assert.equal(iconBatchCommitMessage(multi), 'Rename 2 icons and delete 1 icon via IconsHub admin');
  assert.equal(iconBatchCommitMessage({ renameCount: 1, deleteCount: 0 }), 'Rename 1 icon via IconsHub admin');
  assert.equal(iconBatchCommitMessage({ renameCount: 0, deleteCount: 3 }), 'Delete 3 icons via IconsHub admin');

  // 关键场景：待删除 B，同时把 C 改名为 B，再删除另一个 A。B 的旧 blob 不写入删除，直接被新 B 覆盖
  const replace = buildIconBatchPlan({
    existingPaths: EXISTING,
    renames: [{ category: 'Common', oldPath: P('C.png'), oldName: 'C.png', newPath: P('B.png'), newName: 'B.png' }],
    deletions: [P('B.png'), P('A.png')],
  });
  assert.deepEqual(replace.operations.map((op) => [op.oldName, op.newName]), [['C.png', 'B.png']]);
  assert.deepEqual(replace.deletedPaths, [P('A.png')]);
  assert.deepEqual(replace.overwrittenDeletes, [P('B.png')]);
  assert.deepEqual(replace.deletions, [P('A.png'), P('C.png')], 'B 是新目标必须保留；只删除未占用的 A 和来源 C');
  assert.equal(replace.renameCount, 1); assert.equal(replace.deleteCount, 1);
  assert.equal(iconBatchCommitMessage(replace), 'Rename 1 icon and delete 1 icon via IconsHub admin');

  // 链式 A→B、B→C：最终 B 来自旧 A、C 来自旧 B；只删除 A，B 不能被置空
  const chain = buildIconBatchPlan({
    existingPaths: [P('A.png'), P('B.png')],
    renames: [
      { category: 'Common', oldPath: P('A.png'), oldName: 'A.png', newPath: P('B.png'), newName: 'B.png' },
      { category: 'Common', oldPath: P('B.png'), oldName: 'B.png', newPath: P('C.png'), newName: 'C.png' },
    ],
  });
  assert.deepEqual(chain.operations.map((op) => [op.oldPath, op.newPath]), [[P('A.png'), P('B.png')], [P('B.png'), P('C.png')]]);
  assert.deepEqual(chain.deletions, [P('A.png')]);

  // 仅大小写改名：新路径写入新内容，仍须删除旧大小写路径，不能把它当成同目标而略过
  const caseOnly = buildIconBatchPlan({ existingPaths: [P('Logo.png')], renames: [{ category: 'Common', oldPath: P('Logo.png'), oldName: 'Logo.png', newPath: P('logo.png'), newName: 'logo.png' }] });
  assert.deepEqual(caseOnly.deletions, [P('Logo.png')]);
});

test('统一保存前校验：空草稿、过期文件、同时重命名并删除同一文件、重复来源均拒绝', () => {
  assert.throws(() => buildIconBatchPlan({ existingPaths: EXISTING }), /没有待保存/);
  assert.throws(() => buildIconBatchPlan({ existingPaths: EXISTING, renames: [{ category: 'Common', oldPath: P('Gone.png'), oldName: 'Gone.png', newPath: P('New.png'), newName: 'New.png' }] }), /已不存在.*刷新/);
  assert.throws(() => buildIconBatchPlan({ existingPaths: EXISTING, deletions: [P('Gone.png')] }), /已不存在.*刷新/);
  const rename = { category: 'Common', oldPath: P('A.png'), oldName: 'A.png', newPath: P('A2.png'), newName: 'A2.png' };
  assert.throws(() => buildIconBatchPlan({ existingPaths: EXISTING, renames: [rename], deletions: [P('A.png')] }), /不能同时标记/);
  assert.throws(() => buildIconBatchPlan({ existingPaths: EXISTING, renames: [rename, { ...rename }] }), /重复出现/);
  const deleteOnly = buildIconBatchPlan({ existingPaths: EXISTING, deletions: [P('B.png'), P('B.png')] });
  assert.deepEqual(deleteOnly.operations, []); assert.deepEqual(deleteOnly.deletions, [P('B.png')]); assert.equal(deleteOnly.deleteCount, 1);
});

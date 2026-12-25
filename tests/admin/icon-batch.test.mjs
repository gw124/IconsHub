import test from 'node:test';
import assert from 'node:assert/strict';
import { planIconRename, planIconMove, buildIconBatchPlan, iconBatchCommitMessage } from '../../admin/lib/icon-batch.mjs';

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
  assert.deepEqual(replace.explicitDeletions, [P('B.png'), P('A.png')], '显式标记的 B、A 都先删除；其中 B 之后由重命名重新写入');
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


test('移动同名策略「追加名称移动」：默认保留原名，遇到已有文件/先前移动目标/重命名目标占用时追加 _A、_B、_C…', () => {
  const existing = ['public/icon/Common/Logo.png', 'public/icon/Common/Other.png', 'public/icon/Tools/Logo.png', 'public/icon/Tools/Logo_A.png', 'public/icon/Tools/Logo_B.png', 'public/icon/Apps/Existing.png'];
  const first = planIconMove({ sourceCategory: 'Common', fileName: 'Logo.png', targetCategory: 'Tools', existingPaths: existing });
  assert.deepEqual(first, { category: 'Common', targetCategory: 'Tools', oldPath: 'public/icon/Common/Logo.png', oldName: 'Logo.png', newPath: 'public/icon/Tools/Logo_C.png', newName: 'Logo_C.png', conflictPolicy: 'suffix' }, 'Tools 已有 Logo、Logo_A、Logo_B，自动追加 _C');
  const move1 = planIconMove({ sourceCategory: 'Common', fileName: 'Other.png', targetCategory: 'Apps', existingPaths: existing });
  assert.equal(move1.newName, 'Other.png');
  const move2 = planIconMove({ sourceCategory: 'Tools', fileName: 'Other.png', targetCategory: 'Apps', existingPaths: existing, moves: [move1] });
  assert.equal(move2.newName, 'Other_A.png'); assert.equal(move2.newPath, 'public/icon/Apps/Other_A.png');
  const third = planIconMove({ sourceCategory: 'Tools', fileName: 'Third.png', targetCategory: 'Apps', existingPaths: existing, moves: [move1] });
  assert.equal(third.newName, 'Third.png', '没有同名时保持原名，不加后缀');
  const renameTarget = { category: 'Apps', oldPath: 'public/icon/Apps/Existing.png', oldName: 'Existing.png', newPath: 'public/icon/Apps/NewName.png', newName: 'NewName.png' };
  const collideRenameTarget = planIconMove({ sourceCategory: 'Common', fileName: 'NewName.png', targetCategory: 'Apps', existingPaths: [...existing, 'public/icon/Common/NewName.png'], renames: [renameTarget] });
  assert.equal(collideRenameTarget.newName, 'NewName_A.png');
  assert.equal(planIconMove({ sourceCategory: 'Tools', fileName: 'Other.png', targetCategory: 'Apps', existingPaths: existing, moves: [move1], conflictPolicy: 'suffix' }).newName, 'Other_A.png');
  assert.throws(() => planIconMove({ sourceCategory: 'Common', fileName: 'Logo.png', targetCategory: 'Common', existingPaths: existing }), /已经在目标分类/);
  assert.throws(() => planIconMove({ sourceCategory: 'Common', fileName: 'Logo.png', targetCategory: 'Tools', existingPaths: existing, conflictPolicy: 'unknown' }), /同名处理方式无效/);
});

test('移动同名策略「覆盖移动」「放弃同名移动」与后缀序号生成', async () => {
  const { iconMoveSuffix } = await import('../../admin/lib/icon-batch.mjs');
  assert.deepEqual([1, 2, 3, 26, 27, 28, 52, 53, 702, 703].map(iconMoveSuffix), ['A', 'B', 'C', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  const existing = ['public/icon/A/Icon.png', 'public/icon/A/Unique.png', 'public/icon/A/icon-lower.png', 'public/icon/A/Icon-Lower.png', 'public/icon/B/Icon.png', 'public/icon/B/Other.png'];
  // 覆盖移动：目标 B/Icon.png 已存在，写入实际旧路径替换；空闲名称保持正常移动
  const overwrite = planIconMove({ sourceCategory: 'A', fileName: 'Icon.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'overwrite' });
  assert.deepEqual(overwrite, { category: 'A', targetCategory: 'B', oldPath: 'public/icon/A/Icon.png', oldName: 'Icon.png', newPath: 'public/icon/B/Icon.png', newName: 'Icon.png', conflictPolicy: 'overwrite', overwrite: true });
  const free = planIconMove({ sourceCategory: 'A', fileName: 'Unique.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'overwrite' });
  assert.equal(free.newName, 'Unique.png'); assert.equal(free.overwrite, undefined, '目标无同名时不标记覆盖');
  const caseOverwrite = planIconMove({ sourceCategory: 'A', fileName: 'icon-lower.png', targetCategory: 'B', existingPaths: [...existing, 'public/icon/B/Icon-Lower.png'], conflictPolicy: 'overwrite' });
  assert.equal(caseOverwrite.newPath, 'public/icon/B/Icon-Lower.png'); assert.equal(caseOverwrite.overwrite, true, '忽略大小写命中已有文件时覆写实际路径，不产生两个大小写文件');
  // 覆盖已有文件：files 写入目标路径；deletions 只清理来源，不把被覆盖目标置空
  const plan = buildIconBatchPlan({ existingPaths: existing, moves: [overwrite] });
  assert.deepEqual(plan.moveOperations, [overwrite]); assert.equal(plan.moveCount, 1); assert.equal(plan.deleteCount, 0);
  assert.deepEqual(plan.deletions, ['public/icon/A/Icon.png'], 'B/Icon.png 被新 blob 替换，不删除');
  assert.equal(iconBatchCommitMessage(plan), 'Move 1 icon via IconsHub admin');
  // 若目标同名旧文件恰好也标记待删除：仍以覆盖写入优先，目标不置空，计为已被覆盖的待删除而非净删除
  const planDelete = buildIconBatchPlan({ existingPaths: existing, moves: [overwrite], deletions: ['public/icon/B/Icon.png'] });
  assert.deepEqual(planDelete.overwrittenDeletes, ['public/icon/B/Icon.png']); assert.deepEqual(planDelete.deletedPaths, []); assert.deepEqual(planDelete.deletions, ['public/icon/A/Icon.png']); assert.equal(planDelete.deleteCount, 0);
  // 不允许覆盖另一条待保存草稿的新输出／同一批多个同名移动同时写同一目标
  const renameInDest = { category: 'B', oldPath: 'public/icon/B/Other.png', oldName: 'Other.png', newPath: 'public/icon/B/NewName.png', newName: 'NewName.png' };
  assert.throws(() => planIconMove({ sourceCategory: 'A', fileName: 'Unique.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'unknown' }), /同名处理方式无效/);
  assert.throws(() => planIconMove({ sourceCategory: 'A', fileName: 'NewName.png', targetCategory: 'B', existingPaths: [...existing, 'public/icon/A/NewName.png'], renames: [renameInDest], conflictPolicy: 'overwrite' }), /同时被另一条待保存草稿写入/);
  assert.throws(() => planIconMove({ sourceCategory: 'C', fileName: 'Icon.png', targetCategory: 'B', existingPaths: [...existing, 'public/icon/C/Icon.png'], moves: [overwrite], conflictPolicy: 'overwrite' }), /同时被另一条待保存草稿写入/);
  // 放弃同名移动：已有文件、先前移动目标、待重命名输出都跳过返回 null；目标空闲才生成草稿
  assert.equal(planIconMove({ sourceCategory: 'A', fileName: 'Icon.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'skip' }), null);
  assert.equal(planIconMove({ sourceCategory: 'A', fileName: 'Other.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'skip' }), null);
  const skipFree = planIconMove({ sourceCategory: 'A', fileName: 'Unique.png', targetCategory: 'B', existingPaths: existing, conflictPolicy: 'skip' });
  assert.equal(skipFree.newName, 'Unique.png'); assert.equal(skipFree.conflictPolicy, 'skip'); assert.equal(skipFree.overwrite, undefined);
  const firstMove = planIconMove({ sourceCategory: 'A', fileName: 'Unique.png', targetCategory: 'B', existingPaths: existing });
  assert.equal(planIconMove({ sourceCategory: 'C', fileName: 'Unique.png', targetCategory: 'B', existingPaths: [...existing, 'public/icon/C/Unique.png'], moves: [firstMove], conflictPolicy: 'skip' }), null, '同一批先到先得，后一个同名被放弃');
  assert.equal(planIconMove({ sourceCategory: 'A', fileName: 'NewName.png', targetCategory: 'B', existingPaths: [...existing, 'public/icon/A/NewName.png'], renames: [renameInDest], conflictPolicy: 'skip' }), null);
});

test('统一计划支持同时重命名、跨分类移动、删除：移动新路径计入 files，原路径计入 deletions 但不计为删除数量', () => {
  const existing = ['public/icon/Common/Move.png', 'public/icon/Common/Tool.png', 'public/icon/Common/Old.png', 'public/icon/Tools/Pick.png', 'public/icon/Tools/Stay.png'];
  const move = planIconMove({ sourceCategory: 'Common', fileName: 'Move.png', targetCategory: 'Tools', existingPaths: existing });
  const move2 = planIconMove({ sourceCategory: 'Tools', fileName: 'Stay.png', targetCategory: 'Common', existingPaths: existing, moves: [move] });
  const rename = planIconRename({ category: 'Common', oldName: 'Tool.png', newName: 'Tool2.png', existingPaths: existing, renames: [move, move2] });
  const plan = buildIconBatchPlan({ existingPaths: existing, renames: [rename], moves: [move, move2], deletions: ['public/icon/Common/Old.png'] });
  assert.deepEqual(plan.renameOperations.map((o) => [o.oldName, o.newName]), [['Tool.png', 'Tool2.png']]);
  assert.deepEqual(plan.moveOperations.map((o) => [o.oldPath, o.newPath]), [['public/icon/Common/Move.png', 'public/icon/Tools/Move.png'], ['public/icon/Tools/Stay.png', 'public/icon/Common/Stay.png']]);
  assert.deepEqual(plan.operations, [...plan.renameOperations, ...plan.moveOperations]);
  assert.equal(plan.renameCount, 1); assert.equal(plan.moveCount, 2); assert.equal(plan.deleteCount, 1);
  assert.deepEqual(plan.deletedPaths, ['public/icon/Common/Old.png']);
  assert.deepEqual(plan.deletions, ['public/icon/Common/Old.png', 'public/icon/Common/Tool.png', 'public/icon/Common/Move.png', 'public/icon/Tools/Stay.png'], '显式删除 + 重命名旧路径 + 两个移动旧路径');
  assert.equal(iconBatchCommitMessage(plan), 'Rename 1 icon, Move 2 icons and delete 1 icon via IconsHub admin');
  assert.equal(iconBatchCommitMessage({ renameCount: 0, moveCount: 2, deleteCount: 0 }), 'Move 2 icons via IconsHub admin');
  assert.equal(iconBatchCommitMessage({ renameCount: 0, moveCount: 1, deleteCount: 3 }), 'Move 1 icon and delete 3 icons via IconsHub admin');
});

test('移动保存校验：图标已不存在、暂存后目标被占用、同时待移除/待移动均拒绝，不默默写错位置', () => {
  const existing = ['public/icon/A/Icon.png', 'public/icon/B/Icon.png', 'public/icon/C/Icon.png'];
  const move = planIconMove({ sourceCategory: 'A', fileName: 'Icon.png', targetCategory: 'B', existingPaths: ['public/icon/A/Icon.png'] });
  assert.equal(move.newName, 'Icon.png');
  assert.throws(() => buildIconBatchPlan({ existingPaths: existing, moves: [move] }), /移动目标.*已被占用或草稿已变化/, '现在目标分类出现同名文件，原暂存目标 B/Icon.png 不再有效，应撤销后按新策略重新移动');
  assert.throws(() => buildIconBatchPlan({ existingPaths: ['public/icon/A/Icon.png'], moves: [{ ...move, newPath: 'public/icon/B/Ghost.png', newName: 'Ghost.png' }] }), /已被占用或草稿已变化/);
  const weird = { ...move, oldPath: 'public/icon/A/Missing.png' };
  assert.throws(() => buildIconBatchPlan({ existingPaths: ['public/icon/A/Icon.png'], moves: [weird] }), /已不存在/);
  assert.throws(() => buildIconBatchPlan({ existingPaths: existing, moves: [move], deletions: ['public/icon/A/Icon.png'] }), /不能同时标记为待移动和待删除/);
  const renameSame = planIconRename({ category: 'A', oldName: 'Icon.png', newName: 'New.png', existingPaths: existing });
  assert.throws(() => buildIconBatchPlan({ existingPaths: existing, renames: [renameSame], moves: [move] }), /同时出现在重命名\/移动草稿/);
});

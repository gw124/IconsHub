/**
 * 图标管理统一保存（浏览器与 Node 测试共用）：
 * 本地草稿可同时包含多个重命名、跨分类移动与删除，确认后生成同一批 Git tree 变更：
 *   files = 每个重命名/移动的新路径（内容来自原 blob）；deletions = 删除列表及重命名/移动的旧路径（被新目标覆盖的路径除外）。
 * 纯函数，不访问 DOM / 网络。
 */
import { ICON_ROOT, renamedIconPath, sanitizeIconCategory, iconExtensionOf } from './icons.mjs';

function renameListOf(renames) {
  if (renames instanceof Map) return Array.from(renames.values());
  return Array.from(renames || []);
}

function samePath(a, b) { return String(a) === String(b); }
function lowerPath(path) { return String(path).toLowerCase(); }

/**
 * 校验并生成一条待保存的重命名草稿，不检查文件当前是否仍存在（保存时统一检查）。
 * - 目标与已被标记删除的原文件同名（忽略大小写）时允许：一次提交中旧文件被新内容替代。
 * - 目标与另一个已暂存重命名的原文件同名时允许：那个文件会同时移走。
 * - 与仍然保留的同分类图标重名、扩展名变化、空名或同名原样返回错误。
 * renames 可传 Map(oldPath → 草稿) 或草稿数组；deletions 可传 Set 或路径数组。
 */
export function planIconRename({ category, oldName, newName, existingPaths = [], renames = [], deletions = [] }) {
  const list = renameListOf(renames);
  const oldPath = `${ICON_ROOT}/${String(category)}/${String(oldName)}`;
  const otherSourcePaths = new Set(list.filter((r) => r && r.oldPath !== oldPath).map((r) => lowerPath(r.oldPath)));
  const deleting = new Set(Array.from(deletions || [], lowerPath));
  const available = Array.from(existingPaths || [], String).filter((path) => {
    const lower = lowerPath(path);
    if (deleting.has(lower)) return false;
    if (otherSourcePaths.has(lower)) return false;
    return true;
  });
  const result = renamedIconPath(category, oldName, newName, available);
  const targetLower = lowerPath(result.path);
  const duplicate = list.find((r) => r && r.oldPath !== oldPath && r.newPath && lowerPath(r.newPath) === targetLower);
  if (duplicate) throw new Error(`目标文件名“${result.name}”已被另一个待重命名的图标使用，请换一个名称`);
  return { category: result.category, oldPath: result.oldPath, oldName: String(oldName), newPath: result.path, newName: result.name };
}

/** Excel 风格后缀：1→A … 26→Z，27→AA、28→AB…，用于移动遇到同名时的 _A / _B / _C 重命名。 */
export function iconMoveSuffix(index) {
  if (!Number.isInteger(index) || index < 1) throw new Error('移动重名后缀序号无效');
  let n = index; let label = '';
  while (n > 0) { n -= 1; label = String.fromCharCode(65 + (n % 26)) + label; n = Math.floor(n / 26); }
  return label;
}

/**
 * 生成一条跨分类移动草稿（只移动位置，不改内容）。遇到目标分类同名时由 conflictPolicy 决定：
 * - 'suffix'（默认）：保留原名；重名则追加 _A、_B、_C…（跳过已占用的后缀）。
 * - 'overwrite'：覆盖目标分类里真实存在的同名旧文件（忽略大小写，写入实际旧路径）；不允许覆盖另一条待保存草稿的新输出。
 * - 'skip'：遇到同名（已有文件或之前移动的目标）返回 null，由调用方跳过并提示，不产生草稿。
 * reserved 包含仓库实际文件、其它待重命名的新路径、其它待移动的目标路径。
 * renames / moves 可传 Map 或草稿数组。返回含 category（原分类）与 targetCategory（目标分类）的描述。
 */
export function planIconMove({ sourceCategory, fileName, targetCategory, existingPaths = [], renames = [], moves = [], conflictPolicy = 'suffix' }) {
  const from = sanitizeIconCategory(sourceCategory);
  const to = sanitizeIconCategory(targetCategory);
  const name = String(fileName);
  if (from === to) throw new Error(`图标“${name}”已经在目标分类“${to}”中`);
  if (!['suffix', 'overwrite', 'skip'].includes(conflictPolicy)) throw new Error('同名处理方式无效，仅支持追加后缀、覆盖或放弃移动');
  const oldPath = `${ICON_ROOT}/${from}/${name}`;
  const basePath = `${ICON_ROOT}/${to}/${name}`;
  const baseLower = lowerPath(basePath);
  const actual = Array.from(existingPaths || [], String);
  const renameTargets = renameListOf(renames).filter((item) => item && typeof item.newPath === 'string').map((item) => item.newPath);
  const otherMoveTargets = renameListOf(moves).filter((item) => item && item.oldPath !== oldPath && typeof item.newPath === 'string').map((item) => item.newPath);
  const reservedLowers = new Set([...actual, ...renameTargets, ...otherMoveTargets].map(lowerPath));
  const descriptor = (newPath, newName, extra = {}) => ({ category: from, targetCategory: to, oldPath, oldName: name, newPath, newName, conflictPolicy, ...extra });
  const occupiedOriginal = actual.find((path) => lowerPath(path) === baseLower);
  if (conflictPolicy === 'overwrite') {
    if (renameTargets.some((path) => lowerPath(path) === baseLower) || otherMoveTargets.some((path) => lowerPath(path) === baseLower)) throw new Error(`“${name}”在目标分类“${to}”的位置同时被另一条待保存草稿写入，不能覆盖；请换目标或改用追加后缀/放弃同名`);
    if (occupiedOriginal) { const actualName = occupiedOriginal.split('/').pop(); return descriptor(occupiedOriginal, actualName, { overwrite: true }); }
    return descriptor(basePath, name);
  }
  if (conflictPolicy === 'skip') {
    return reservedLowers.has(baseLower) ? null : descriptor(basePath, name);
  }
  if (!reservedLowers.has(baseLower)) return descriptor(basePath, name);
  const ext = iconExtensionOf(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let i = 1; i < 100000; i++) {
    const suffix = iconMoveSuffix(i);
    const candidate = `${stem}_${suffix}${ext}`;
    const path = `${ICON_ROOT}/${to}/${candidate}`;
    if (!reservedLowers.has(lowerPath(path))) return descriptor(path, candidate);
  }
  throw new Error(`无法为“${name}”生成不重复的移动文件名`);
}

/**
 * 保存前基于当前仓库真实文件清单统一校验全部草稿，返回一次提交所需的计划。
 * 返回 { operations, deletions, deletedPaths, overwrittenDeletes, renameCount, deleteCount }：
 * - operations：待复制内容的新路径及来源；
 * - deletions：最终 tree 中 sha=null 的路径（包含重命名的旧路径；若旧路径正好是另一条重命名的新路径则保留新内容，不再删除）；
 * - deletedPaths：用户标记删除且未被重命名目标覆盖的原文件；
 * - explicitDeletions：用户显式标记的全部待删除原路径（含将被重命名重新写入的旧名）；统一发布时先执行这些删除。
 * - overwrittenDeletes：用户标记删除、随后会由同一批重命名重新写入该路径的原文件（不属于净删除）。
 */
export function buildIconBatchPlan({ existingPaths = [], renames = [], deletions = [], moves = [] } = {}) {
  const renameDrafts = renameListOf(renames);
  const moveDrafts = renameListOf(moves);
  const deleteDrafts = Array.from(new Set(Array.from(deletions || [], String)));
  if (!renameDrafts.length && !moveDrafts.length && !deleteDrafts.length) throw new Error('没有待保存的图标更改');
  const actual = new Set(Array.from(existingPaths || [], String));
  const seenSources = new Set();
  const renameOperations = [];
  const allTargetOps = [...renameDrafts, ...moveDrafts];
  for (const draft of renameDrafts) {
    if (!draft || typeof draft.oldPath !== 'string' || typeof draft.newPath !== 'string' || !draft.category || !draft.oldName) throw new Error('待重命名草稿格式无效');
    if (seenSources.has(draft.oldPath)) throw new Error(`图标“${draft.oldName}”重复出现在待重命名列表`);
    seenSources.add(draft.oldPath);
    if (!actual.has(draft.oldPath)) throw new Error(`待重命名图标“${draft.oldName}”已不存在，可能被其他操作修改，请刷新内容后重试`);
    if (deleteDrafts.includes(draft.oldPath)) throw new Error(`图标“${draft.oldName}”不能同时标记为待重命名和待删除`);
    renameOperations.push(planIconRename({ category: draft.category, oldName: draft.oldName, newName: draft.newName, existingPaths, renames: allTargetOps, deletions: deleteDrafts }));
  }
  const moveOperations = [];
  for (const draft of moveDrafts) {
    if (!draft || typeof draft.oldPath !== 'string' || typeof draft.newPath !== 'string' || !draft.category || !draft.targetCategory || !draft.oldName || !draft.newName) throw new Error('待移动草稿格式无效');
    if (seenSources.has(draft.oldPath)) throw new Error(`图标“${draft.oldName}”同时出现在重命名/移动草稿中，请撤销其中一个`);
    seenSources.add(draft.oldPath);
    if (!actual.has(draft.oldPath)) throw new Error(`待移动图标“${draft.oldName}”已不存在，可能被其他操作修改，请刷新内容后重试`);
    if (deleteDrafts.includes(draft.oldPath)) throw new Error(`图标“${draft.oldName}”不能同时标记为待移动和待删除`);
    const planned = planIconMove({ sourceCategory: draft.category, fileName: draft.oldName, targetCategory: draft.targetCategory, existingPaths, renames: renameDrafts, moves: moveDrafts, conflictPolicy: draft.conflictPolicy || 'suffix' });
    if (!planned || planned.newPath !== draft.newPath) throw new Error(`图标“${draft.oldName}”的移动目标“${draft.newName}”已被占用或草稿已变化，请撤销该移动后重新选择目标分类`);
    moveOperations.push(planned);
  }
  const operations = [...renameOperations, ...moveOperations];
  for (const path of deleteDrafts) {
    if (!actual.has(path)) throw new Error(`待删除图标“${String(path).split('/').pop()}”已不存在，请刷新内容后重试`);
  }
  const targets = new Set(operations.map((op) => op.newPath));
  const deletedPaths = deleteDrafts.filter((path) => !targets.has(path));
  const overwrittenDeletes = deleteDrafts.filter((path) => targets.has(path));
  const finalDeletions = [];
  const seenDeletes = new Set();
  const queueDelete = (path) => {
    if (targets.has(path) || seenDeletes.has(path)) return;
    seenDeletes.add(path);
    finalDeletions.push(path);
  };
  // 先记录用户明确删除的其它原文件，再补上重命名后应移除的旧路径；顺序稳定且去重
  deletedPaths.forEach(queueDelete);
  operations.forEach((op) => queueDelete(op.oldPath));
  return { operations, renameOperations, moveOperations, deletions: finalDeletions, explicitDeletions: deleteDrafts, deletedPaths, overwrittenDeletes, renameCount: renameOperations.length, moveCount: moveOperations.length, deleteCount: deletedPaths.length };
}

/** 统一提交说明：重命名/移动的旧路径 housekeeping 不计入 Delete 数量；既有无移动时文案保持兼容。 */
export function iconBatchCommitMessage(plan) {
  const renames = plan?.renameCount ?? plan?.renameOperations?.length ?? 0;
  const moves = plan?.moveCount ?? plan?.moveOperations?.length ?? 0;
  const deletes = plan?.deleteCount ?? plan?.deletedPaths?.length ?? 0;
  if (!renames && !moves && !deletes) throw new Error('没有需要提交的更改');
  const parts = [];
  if (renames) parts.push(`Rename ${renames} icon${renames > 1 ? 's' : ''}`);
  if (moves) parts.push(`Move ${moves} icon${moves > 1 ? 's' : ''}`);
  if (deletes) parts.push(`${parts.length ? 'delete' : 'Delete'} ${deletes} icon${deletes > 1 ? 's' : ''}`);
  const action = parts.length === 1 ? parts[0] : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `${action} via IconsHub admin`;
}

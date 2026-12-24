/**
 * 图标管理统一保存（浏览器与 Node 测试共用）：
 * 本地草稿可同时包含多个重命名与删除，确认后生成同一批 Git tree 变更：
 *   files = 每个重命名的新路径（内容来自原 blob）；deletions = 删除列表与重命名的旧路径（被新目标覆盖的路径除外）。
 * 纯函数，不访问 DOM / 网络。
 */
import { ICON_ROOT, renamedIconPath } from './icons.mjs';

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

/**
 * 保存前基于当前仓库真实文件清单统一校验全部草稿，返回一次提交所需的计划。
 * 返回 { operations, deletions, deletedPaths, overwrittenDeletes, renameCount, deleteCount }：
 * - operations：待复制内容的新路径及来源；
 * - deletions：最终 tree 中 sha=null 的路径（包含重命名的旧路径；若旧路径正好是另一条重命名的新路径则保留新内容，不再删除）；
 * - deletedPaths：用户标记删除且未被重命名目标覆盖的原文件；
 * - overwrittenDeletes：用户标记删除、但同一批重命名会写入该路径的原文件。
 */
export function buildIconBatchPlan({ existingPaths = [], renames = [], deletions = [] } = {}) {
  const renameDrafts = renameListOf(renames);
  const deleteDrafts = Array.from(new Set(Array.from(deletions || [], String)));
  if (!renameDrafts.length && !deleteDrafts.length) throw new Error('没有待保存的图标更改');
  const actual = new Set(Array.from(existingPaths || [], String));
  const seenSources = new Set();
  const operations = [];
  for (const draft of renameDrafts) {
    if (!draft || typeof draft.oldPath !== 'string' || typeof draft.newPath !== 'string' || !draft.category || !draft.oldName) throw new Error('待重命名草稿格式无效');
    if (seenSources.has(draft.oldPath)) throw new Error(`图标“${draft.oldName}”重复出现在待重命名列表`);
    seenSources.add(draft.oldPath);
    if (!actual.has(draft.oldPath)) throw new Error(`待重命名图标“${draft.oldName}”已不存在，可能被其他操作修改，请刷新内容后重试`);
    if (deleteDrafts.includes(draft.oldPath)) throw new Error(`图标“${draft.oldName}”不能同时标记为待重命名和待删除`);
    operations.push(planIconRename({ category: draft.category, oldName: draft.oldName, newName: draft.newName, existingPaths, renames: renameDrafts, deletions: deleteDrafts }));
  }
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
  return { operations, deletions: finalDeletions, deletedPaths, overwrittenDeletes, renameCount: operations.length, deleteCount: deletedPaths.length };
}

/** 统一提交说明：重命名旧路径产生的 tree 删除不计入 Delete 数量。 */
export function iconBatchCommitMessage(plan) {
  const renames = plan?.renameCount ?? plan?.operations?.length ?? 0;
  const deletes = plan?.deleteCount ?? plan?.deletedPaths?.length ?? 0;
  if (!renames && !deletes) throw new Error('没有需要提交的更改');
  const parts = [];
  if (renames) parts.push(`Rename ${renames} icon${renames > 1 ? 's' : ''}`);
  if (deletes) parts.push(`${renames ? 'delete' : 'Delete'} ${deletes} icon${deletes > 1 ? 's' : ''}`);
  return `${parts.join(' and ')} via IconsHub admin`;
}

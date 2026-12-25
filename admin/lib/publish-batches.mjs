/**
 * 草稿箱分批计划（纯函数）：把一次统一发布的大型更改按 Git Data API 单批上限切分。
 * - files 每批最多 MAX_FILE_BLOBS_PER_COMMIT（当前 21：元数据 / 上传 / 重命名新副本共用）
 * - deletions 每批最多 MAX_FILES_PER_COMMIT（当前 20：删除项与重命名后的旧路径共用）
 * 文件与删除项分别切片后配到同一批，批次数取两者所需数量的较大值；每批顺序稳定、不丢项。
 * 所有批次由 github.publishCommitBatches 串成一条 parent 链，最后仅一次 ref 更新。
 */
import { MAX_FILE_BLOBS_PER_COMMIT, MAX_FILES_PER_COMMIT } from './github.mjs';

/** 仅根据数量计算需要多少个提交批次（后台确认框 / 进度提示用）；deleteFirstCount 为需要先单独删除的路径数。 */
export function publishBatchCount(fileCount = 0, deletionCount = 0, deleteFirstCount = 0) {
  if (![fileCount, deletionCount, deleteFirstCount].every((n) => Number.isInteger(n) && n >= 0)) throw new Error('分批数量无效');
  const firstDeletionBatches = Math.ceil(deleteFirstCount / MAX_FILES_PER_COMMIT);
  const remaining = Math.max(Math.ceil(fileCount / MAX_FILE_BLOBS_PER_COMMIT), Math.ceil(deletionCount / MAX_FILES_PER_COMMIT));
  return firstDeletionBatches + remaining;
}

/**
 * 生成连续提交批次（纯函数）。
 * - deleteFirst：可选。需要先执行的显式删除路径；每批 ≤20、仅 deletions，排在所有文件写入之前。
 *   用于“同一批同时删除和重命名/移动”时先腾出被删除的旧名称，再由后续提交写入新副本。
 * - files / deletions：之后按每批 ≤21 个文件内容、≤20 个删除路径配对切片；deletions 此时应只含重命名/移动旧路径的清理项。
 * 返回批次带全局连续编号 [batch i/N]，所有批次由 publishCommitBatches 连成 parent 链并仅更新一次 ref。
 */
export function planPublishBatches({ files = [], deletions = [], deleteFirst = [], message = '' } = {}) {
  if (!Array.isArray(files) || !Array.isArray(deletions) || !Array.isArray(deleteFirst)) throw new Error('分批内容格式无效');
  if (!files.length && !deletions.length && !deleteFirst.length) throw new Error('没有可分批提交的更改');
  const first = Array.isArray(deleteFirst) ? deleteFirst : [];
  const firstCount = Math.ceil(first.length / MAX_FILES_PER_COMMIT);
  const restCount = Math.max(Math.ceil(files.length / MAX_FILE_BLOBS_PER_COMMIT), Math.ceil(deletions.length / MAX_FILES_PER_COMMIT));
  const count = firstCount + restCount;
  const base = typeof message === 'string' && message.trim() ? message.trim() : 'IconsHub draft changes';
  const batchMessage = (index) => count === 1 ? base : `${base} [batch ${index + 1}/${count}]`;
  const batches = [];
  for (let i = 0; i < firstCount; i++) {
    batches.push({ message: batchMessage(batches.length), files: [], deletions: first.slice(i * MAX_FILES_PER_COMMIT, (i + 1) * MAX_FILES_PER_COMMIT) });
  }
  for (let i = 0; i < restCount; i++) {
    batches.push({
      message: batchMessage(batches.length),
      files: files.slice(i * MAX_FILE_BLOBS_PER_COMMIT, (i + 1) * MAX_FILE_BLOBS_PER_COMMIT),
      deletions: deletions.slice(i * MAX_FILES_PER_COMMIT, (i + 1) * MAX_FILES_PER_COMMIT),
    });
  }
  return batches;
}

/**
 * 草稿箱分批计划（纯函数）：把一次统一发布的大型更改按 Git Data API 单批上限切分。
 * - files 每批最多 MAX_FILE_BLOBS_PER_COMMIT（当前 21：元数据 / 上传 / 重命名新副本共用）
 * - deletions 每批最多 MAX_FILES_PER_COMMIT（当前 20：删除项与重命名后的旧路径共用）
 * 文件与删除项分别切片后配到同一批，批次数取两者所需数量的较大值；每批顺序稳定、不丢项。
 * 所有批次由 github.publishCommitBatches 串成一条 parent 链，最后仅一次 ref 更新。
 */
import { MAX_FILE_BLOBS_PER_COMMIT, MAX_FILES_PER_COMMIT } from './github.mjs';

/** 仅根据数量计算需要多少个提交批次（后台确认框 / 进度提示用）。 */
export function publishBatchCount(fileCount = 0, deletionCount = 0) {
  if (!Number.isInteger(fileCount) || !Number.isInteger(deletionCount) || fileCount < 0 || deletionCount < 0) throw new Error('分批数量无效');
  return Math.max(Math.ceil(fileCount / MAX_FILE_BLOBS_PER_COMMIT), Math.ceil(deletionCount / MAX_FILES_PER_COMMIT));
}

export function planPublishBatches({ files = [], deletions = [], message = '' } = {}) {
  if (!Array.isArray(files) || !Array.isArray(deletions)) throw new Error('分批内容格式无效');
  if (!files.length && !deletions.length) throw new Error('没有可分批提交的更改');
  const count = publishBatchCount(files.length, deletions.length);
  const base = typeof message === 'string' && message.trim() ? message.trim() : 'IconsHub draft changes';
  const batches = [];
  for (let i = 0; i < count; i++) {
    const batchFiles = files.slice(i * MAX_FILE_BLOBS_PER_COMMIT, (i + 1) * MAX_FILE_BLOBS_PER_COMMIT);
    const batchDeletions = deletions.slice(i * MAX_FILES_PER_COMMIT, (i + 1) * MAX_FILES_PER_COMMIT);
    batches.push({
      message: count === 1 ? base : `${base} [batch ${i + 1}/${count}]`,
      files: batchFiles,
      deletions: batchDeletions,
    });
  }
  return batches;
}

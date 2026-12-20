/**
 * 图标目录更新检测的纯函数：
 * - 以规范化后的 db.json（分类顺序 + 每类按名称排序）序列化结果作为目录指纹；
 * - 新增 / 删除按“分类/完整文件名”比较，重命名会同时计为新增与删除；
 * - 只有真实内容变化指纹才不同，单纯的空白 / 对象键顺序变化不会误报。
 */
import type { IconMap } from '../types';
import { iconFileName } from './iconUrl';

export interface CatalogUpdateInfo {
  added: number;
  removed: number;
}

export function catalogSignature(data: IconMap): string {
  return JSON.stringify(data);
}

function catalogKeys(data: IconMap): Set<string> {
  const keys = new Set<string>();
  for (const [category, items] of Object.entries(data)) {
    for (const item of items) keys.add(`${category}/${iconFileName(item)}`);
  }
  return keys;
}

export function diffCatalogs(current: IconMap, next: IconMap): CatalogUpdateInfo {
  const before = catalogKeys(current);
  const after = catalogKeys(next);
  let added = 0;
  let removed = 0;
  for (const key of after) if (!before.has(key)) added += 1;
  for (const key of before) if (!after.has(key)) removed += 1;
  return { added, removed };
}

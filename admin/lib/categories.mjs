/**
 * IconsHub 分类管理纯函数（照搬 Gallery 的手动排序思路，数据源为仓库根目录 category-titles.json）。
 * - category-titles.json 是有序 JSON 对象：键 = public/icon/<文件夹名>，值 = 前台显示的标题；键顺序就是前台分类顺序。
 * - scripts/scan-icons.js 按该顺序生成 public/db.json；scripts/build-runtime-config.mjs 把它写入前台标题映射。
 * - 新分类可以先只登记在 category-titles.json（空分类），随后在“上传图标”中选择并添加图标；Git 不跟踪空文件夹。
 */
import { sanitizeIconCategory } from './icons.mjs';

export const CATEGORY_TITLES_PATH = 'category-titles.json';
export const MAX_CATEGORY_TITLE_LENGTH = 120;
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 校验显示标题：去首尾空白、禁止控制字符，Unicode 字符数最多 120。 */
export function validateCategoryTitle(value, label = '分类显示标题') {
  const title = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (!title) throw new Error(`${label}不能为空`);
  if (CONTROL_RE.test(title)) throw new Error(`${label}包含非法控制字符`);
  if (Array.from(title).length > MAX_CATEGORY_TITLE_LENGTH) throw new Error(`${label}不能超过 ${MAX_CATEGORY_TITLE_LENGTH} 个字符`);
  return title;
}

/**
 * 上传页“新分类名称”自动提取 GitHub 文件夹名：
 * 取第一个“空格 + 连字符 + 空格”之前的部分，例如「xxxxx - 新分类」→「xxxxx」，
 * 「Self-Hosted Services - 自建服务」→「Self-Hosted Services」（名称内部的连字符不拆）。
 * 没有独立分隔符时原样使用整个名称；最终仍会经过 sanitizeIconCategory 校验。
 */
export function deriveCategoryFolderFromTitle(title) {
  const text = String(title ?? '').normalize('NFC').trim();
  if (!text) return '';
  const match = text.match(/^(.+?)\s+[-–—]\s+/u);
  return (match ? match[1] : text).trim();
}

/** 解析仓库中的 category-titles.json，返回按文件顺序排列的条目。 */
export function parseCategoryTitles(text) {
  let raw;
  try { raw = JSON.parse(String(text)); }
  catch (error) { throw new Error(`category-titles.json 不是合法 JSON：${error.message}`); }
  if (!isPlainObject(raw)) throw new Error('category-titles.json 顶层必须是对象');
  return Object.entries(raw).map(([name, title]) => {
    const safeName = sanitizeIconCategory(name);
    if (typeof title !== 'string') throw new Error(`分类“${safeName}”的显示标题必须是字符串`);
    return { name: safeName, title: validateCategoryTitle(title, `分类“${safeName}”的显示标题`), registered: true };
  });
}

/**
 * 合并已登记分类与仓库里实际存在的图标文件夹：
 * 已登记条目保持文件顺序在前；存在图标但尚未登记标题的分类追加在末尾，标题暂用文件夹名。
 */
export function mergeCategoryEntries(savedEntries, actualCategories = []) {
  const entries = [];
  const seen = new Set();
  for (const entry of savedEntries || []) {
    if (!entry || typeof entry.name !== 'string' || seen.has(entry.name)) continue;
    seen.add(entry.name);
    entries.push({ name: entry.name, title: entry.title || entry.name, registered: true });
  }
  for (const category of actualCategories || []) {
    if (!category || typeof category.name !== 'string' || seen.has(category.name)) continue;
    seen.add(category.name);
    entries.push({ name: category.name, title: category.name, registered: false });
  }
  return entries;
}

/**
 * 新增分类草稿（不直接写仓库）：
 * - 文件夹名沿用上传时的清理规则，拒绝路径分隔符、隐藏目录、超长名称；
 * - 已登记同名的分类报错；若同名文件夹已存在图标但尚未登记，则将它转为已登记并设置标题；
 * - 显示标题可留空：新分类使用文件夹名，已有分类保留原名。
 */
export function addCategoryEntry(entries, rawName, rawTitle = '') {
  const safeName = sanitizeIconCategory(rawName);
  const lower = safeName.toLowerCase();
  const existing = entries.find((entry) => entry.name.toLowerCase() === lower);
  const rawTitleText = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (existing && existing.registered) throw new Error(`分类“${existing.name}”已存在，请直接修改显示标题或调整顺序`);
  const name = existing ? existing.name : safeName;
  const title = rawTitleText ? validateCategoryTitle(rawTitleText, '新分类显示标题') : (existing ? existing.title || existing.name : name);
  if (existing) {
    return { entries: entries.map((entry) => (entry.name === existing.name ? { ...entry, title, registered: true } : entry)), entry: { ...existing, title, registered: true }, registeredExisting: true };
  }
  const entry = { name, title, registered: true };
  return { entries: [...entries.map((item) => ({ ...item })), entry], entry, registeredExisting: false };
}

/**
 * 校验并生成有序的 category-titles 对象（保存前调用；任何非法标题整体拒绝）。
 * 草稿里所有条目（包括原先未登记的已有文件夹）都会被登记，以固定手动顺序。
 */
export function buildCategoryTitlesObject(entries) {
  if (!Array.isArray(entries)) throw new Error('分类列表格式无效');
  const result = {};
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string' || !entry.name) throw new Error('分类名称无效');
    const name = sanitizeIconCategory(entry.name);
    const lower = name.toLowerCase();
    if (seen.has(lower)) throw new Error(`分类“${name}”重复出现`);
    seen.add(lower);
    result[name] = validateCategoryTitle(entry.title, `分类“${name}”的显示标题`);
  }
  return result;
}

/** 2 空格缩进 JSON + 末尾换行；对象键顺序即前台分类顺序。 */
export function serializeCategoryTitles(entries) {
  return JSON.stringify(buildCategoryTitlesObject(entries), null, 2) + '\n';
}

/** 顺序变化时返回新数组；越界或原地不动返回原数组引用。 */
export function moveCategoryEntry(entries, index, offset) {
  const target = index + offset;
  if (!Array.isArray(entries) || index < 0 || index >= entries.length || target < 0 || target >= entries.length) return entries;
  const next = entries.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** 把 from 位置的条目移动到 target 条目的前 / 后（拖拽排序）；名称不存在返回原数组。 */
export function reorderCategoryEntry(entries, draggedName, targetName, placeAfter) {
  if (!Array.isArray(entries) || draggedName === targetName) return entries;
  const from = entries.findIndex((entry) => entry.name === draggedName);
  const targetIndex = entries.findIndex((entry) => entry.name === targetName);
  if (from < 0 || targetIndex < 0) return entries;
  const next = entries.slice();
  const [moved] = next.splice(from, 1);
  const target = next.findIndex((entry) => entry.name === targetName);
  next.splice(placeAfter ? target + 1 : target, 0, moved);
  return next;
}

/* ------------------------------------------------------------------ 分类隐藏（仅界面可见性，不是访问控制） */

export const CATEGORY_VISIBILITY_PATH = 'category-visibility.json';

/** 解析 category-visibility.json：{ "hidden": ["分类文件夹名", ...] }；未知/重复条目宽松去重，类型错误拒绝。 */
export function parseCategoryVisibility(text) {
  let raw;
  try { raw = JSON.parse(String(text)); }
  catch (error) { throw new Error(`category-visibility.json 不是合法 JSON：${error.message}`); }
  if (!isPlainObject(raw)) throw new Error('category-visibility.json 顶层必须是对象');
  if (!Array.isArray(raw.hidden)) throw new Error('category-visibility.json 的 hidden 必须是数组');
  const hidden = [];
  const seen = new Set();
  for (const item of raw.hidden) {
    if (typeof item !== 'string' || !item.trim()) throw new Error('category-visibility.json 的 hidden 只能包含非空分类名');
    const name = sanitizeIconCategory(item);
    if (seen.has(name)) continue;
    seen.add(name);
    hidden.push(name);
  }
  return hidden;
}

/** 2 空格缩进 JSON + 末尾换行；只保存当前草稿中开启隐藏的分类，顺序跟随手动分类顺序。 */
export function serializeCategoryVisibility(hiddenNames) {
  if (!Array.isArray(hiddenNames)) throw new Error('隐藏分类列表格式无效');
  const hidden = [];
  const seen = new Set();
  for (const item of hiddenNames) {
    if (typeof item !== 'string' || !item.trim()) throw new Error('隐藏分类名不能为空');
    const name = sanitizeIconCategory(item);
    if (seen.has(name)) continue;
    seen.add(name);
    hidden.push(name);
  }
  return JSON.stringify({ hidden }, null, 2) + '\n';
}

/** 给分类条目附加 hidden 布尔标记（不修改原数组/原对象）。 */
export function applyHiddenFlags(entries, hiddenNames = []) {
  const hidden = new Set(hiddenNames);
  return (entries || []).map((entry) => ({ ...entry, hidden: hidden.has(entry.name) }));
}

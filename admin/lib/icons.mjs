/**
 * IconsHub 后台上传图标 / 管理现有图标的纯函数（浏览器与 Node 测试共用）。
 * 上传目标是代码分支的 public/icon/<分类>/<文件名>，提交后由 build.yml 重新扫描 db.json、构建并发布。
 * 这里只做前端配额与文件名清理；真正的写权限仍由 GitHub token 与仓库分支权限决定。
 */

/** 与 scripts/scan-icons.js 的扫描范围保持一致。 */
export const ICON_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico']);
const ICON_SET = new Set(ICON_EXTENSIONS);
export const ICON_ROOT = 'public/icon';
export const MAX_ICON_BYTES = 20 * 1024 * 1024; // 单个图标上限 20MB（发布构建会再压缩 dist 副本）
export const MAX_UPLOAD_FILES = 500; // 草稿箱一次最多选择 500 个文件；推送时按单提交 21 个文件内容自动分批
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 草稿箱单次合计上限 100MB（分批推送不改变体积上限）

/** 取最后一个路径段的小写扩展名（包含点）；没有扩展名返回空字符串。 */
export function iconExtensionOf(filename) {
  const base = String(filename ?? '').normalize('NFC');
  const slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
  const name = base.slice(slash + 1);
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index).toLowerCase() : '';
}

/** 返回 png / jpg / jpeg / svg / webp / ico，不支持的格式返回 null。 */
export function iconKind(filename) {
  const ext = iconExtensionOf(filename);
  return ICON_SET.has(ext) ? ext.slice(1) : null;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 上传前校验格式与大小；通过返回 null，否则返回可直接展示的中文原因。 */
export function validateIconFile(filename, size) {
  if (!iconKind(filename)) {
    return `不支持的图标格式：${filename || '未命名文件'}（支持 PNG、JPG、JPEG、SVG、WebP、ICO）`;
  }
  if (!Number.isFinite(size) || size <= 0) return `文件为空或大小无效：${filename}`;
  if (size > MAX_ICON_BYTES) {
    return `${filename} 超过单个图标 ${formatBytes(MAX_ICON_BYTES)} 的限制（当前 ${formatBytes(size)}）`;
  }
  return null;
}

/**
 * 清理新分类名：它是 public/icon/ 下的顶层目录名。
 * 不允许路径分隔符、控制字符、隐藏目录或以点结尾；长度按 Unicode 字符数最多 80。
 */
export function sanitizeIconCategory(input) {
  let name = String(input ?? '').normalize('NFC').trim();
  if (!name) throw new Error('分类名不能为空');
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!name) throw new Error('分类名不能为空或只包含点');
  if (name === '.' || name === '..' || name.startsWith('.')) throw new Error('分类名不能以 . 开头，也不能是 . 或 ..');
  if (Array.from(name).length > 80) throw new Error('分类名不能超过 80 个字符');
  return name;
}

/**
 * 清理上传的图标文件名：去掉目录部分（兼容 C:\fakepath\ 前缀），替换文件系统 / 路径敏感字符，
 * 保留中文、空格、+、点等合法字符，扩展名统一小写。保留原名主体，便于用户识别与复制链接。
 */
export function sanitizeIconFileName(input) {
  let raw = String(input ?? '').normalize('NFC');
  raw = raw.split(/[\\/]/).pop() || '';
  raw = raw.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  raw = raw.replace(/^\.+/, '').trim();
  if (!raw) throw new Error('文件名不能为空');
  if (!iconKind(raw)) throw new Error(`不支持的图标格式：${raw}（支持 PNG、JPG、JPEG、SVG、WebP、ICO）`);
  const dot = raw.lastIndexOf('.');
  let stem = raw.slice(0, dot);
  const ext = raw.slice(dot).toLowerCase();
  const chars = Array.from(stem);
  if (chars.length > 160) stem = chars.slice(0, 160).join('').trim();
  if (!stem || stem === '.' || stem === '..') throw new Error('清理后的文件名为空');
  return stem + ext;
}

/**
 * 生成不覆盖已有图标的仓库路径。existingPaths 为完整仓库路径集合（大小写不敏感比较，兼容 GitHub Pages 的托管环境）。
 * 同名时依次追加 -2、-3……返回 { path, name, category }。
 */
export function uniqueIconUploadPath(category, filename, existingPaths = []) {
  const safeCategory = sanitizeIconCategory(category);
  const safeName = sanitizeIconFileName(filename);
  const lower = new Set(Array.from(existingPaths, (p) => String(p).toLowerCase()));
  const dot = safeName.lastIndexOf('.');
  const stem = dot > 0 ? safeName.slice(0, dot) : safeName;
  const ext = dot > 0 ? safeName.slice(dot) : '';
  for (let i = 1; i < 10000; i++) {
    const candidate = i === 1 ? `${stem}${ext}` : `${stem}-${i}${ext}`;
    const path = `${ICON_ROOT}/${safeCategory}/${candidate}`;
    if (!lower.has(path.toLowerCase())) return { path, name: candidate, category: safeCategory };
  }
  throw new Error(`无法为 ${safeName} 生成不重复的文件名`);
}

/**
 * 从 git/trees?recursive=1 的条目里解析现有图标分类。
 * 只统计 public/icon/<分类>/<受支持文件>（直接子文件），忽略隐藏目录、更深层目录和其它文件。
 * 返回 [{ name, files:[{ path,name,kind,size,sha }], count }]，按分类名与自然文件名排序。
 */
export function listIconCategoriesFromTree(entries, { prefix = `${ICON_ROOT}/` } = {}) {
  const map = new Map();
  for (const entry of entries || []) {
    if (!entry || entry.type !== 'blob' || typeof entry.path !== 'string' || !entry.path.startsWith(prefix)) continue;
    const parts = entry.path.slice(prefix.length).split('/');
    if (parts.length !== 2) continue;
    const [category, filename] = parts;
    if (!category || category.startsWith('.')) continue;
    const kind = iconKind(filename);
    if (!kind) continue;
    if (!map.has(category)) map.set(category, []);
    map.get(category).push({
      path: entry.path,
      name: filename,
      kind,
      size: Number.isFinite(entry.size) ? entry.size : 0,
      sha: typeof entry.sha === 'string' ? entry.sha : '',
    });
  }
  return Array.from(map, ([name, files]) => {
    files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
    return { name, files, count: files.length };
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
}

/**
 * 计算图标重命名后的仓库路径：只允许修改名称主体，扩展名必须保持不变（避免内容类型与后缀不一致）。
 * 允许仅大小写不同的重命名；与同目录下其它文件大小写不敏感重名时拒绝，不自动追加序号。
 * 返回 { path, name, category, oldPath }。
 */
export function renamedIconPath(category, oldName, newName, existingPaths = []) {
  const safeCategory = sanitizeIconCategory(category);
  const oldSafe = sanitizeIconFileName(oldName);
  const next = sanitizeIconFileName(newName);
  if (iconExtensionOf(next) !== iconExtensionOf(oldSafe)) {
    throw new Error(`重命名只能修改名称，扩展名需保持 ${iconExtensionOf(oldSafe)}`);
  }
  if (next === oldName || next === oldSafe) throw new Error('新文件名与原文件名相同');
  const sourcePath = `${ICON_ROOT}/${safeCategory}/${oldName}`;
  const targetPath = `${ICON_ROOT}/${safeCategory}/${next}`;
  const sourceLower = sourcePath.toLowerCase();
  const collision = Array.from(existingPaths, String).some((path) => path.toLowerCase() === targetPath.toLowerCase() && path.toLowerCase() !== sourceLower);
  if (collision) throw new Error(`同一分类下已存在文件“${next}”，请换一个名称`);
  return { path: targetPath, name: next, category: safeCategory, oldPath: sourcePath };
}

const fs = require('fs');
const path = require('path');

const ICON_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico']);
const DEFAULT_ICON_DIR = path.join(__dirname, '../public/icon');
const DEFAULT_OUTPUT_FILE = path.join(__dirname, '../public/db.json');
const DEFAULT_CATEGORY_TITLES_FILE = path.join(__dirname, '../category-titles.json');

/** 只读取分类的直接子文件（忽略隐藏分类与更深层目录），支持 png/jpg/jpeg/svg/webp/ico。 */
function listFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * 按 categoryOrder 排序生成图标目录数据（纯读取，不写文件）。
 * 返回值即前台 db.json 的结构：{ [分类]: [{ name, type, ext }] }。
 */
function buildIconData(iconDir, categoryOrder = []) {
  const allCategories = fs.readdirSync(iconDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name);
  const categories = categoryOrder.length > 0
    ? [...categoryOrder.filter((cat) => allCategories.includes(cat)), ...allCategories.filter((cat) => !categoryOrder.includes(cat)).sort()]
    : allCategories.sort();
  const iconData = {};
  for (const category of categories) {
    const files = listFiles(path.join(iconDir, category))
      .filter((name) => ICON_EXTENSIONS.has(path.extname(name).toLowerCase()))
      .sort();
    if (!files.length) continue;
    iconData[category] = files.map((file) => {
      const ext = path.extname(file).toLowerCase();
      return { name: path.parse(file).name, type: ext === '.svg' ? 'svg' : ext.slice(1), ext };
    });
  }
  return iconData;
}

/** 扫描仓库 public/icon 并写入 public/db.json（npm run scan-icons）。 */
function scanIcons({ iconDir = DEFAULT_ICON_DIR, outputFile = DEFAULT_OUTPUT_FILE, categoryTitlesFile = DEFAULT_CATEGORY_TITLES_FILE, logger = console } = {}) {
  logger.log('🔍 开始扫描图标文件夹...');
  let categoryOrder = [];
  try {
    categoryOrder = Object.keys(JSON.parse(fs.readFileSync(categoryTitlesFile, 'utf8')));
    logger.log('📋 使用 category-titles.json 中的分类顺序');
  } catch {
    logger.log('⚠️ 无法读取 category-titles.json，使用字母顺序');
  }
  const iconData = buildIconData(iconDir, categoryOrder);
  for (const [category, items] of Object.entries(iconData)) logger.log(`✅ ${category}: ${items.length} 个图标`);
  fs.writeFileSync(outputFile, JSON.stringify(iconData, null, 2), 'utf8');
  logger.log('🎉 图标数据生成完成！');
  logger.log(`📊 总计: ${Object.keys(iconData).length} 个分类, ${Object.values(iconData).reduce((total, items) => total + items.length, 0)} 个图标`);
  return iconData;
}

if (require.main === module) {
  try { scanIcons(); }
  catch (error) { console.error('❌ 扫描失败:', error.message); process.exitCode = 1; }
}

module.exports = { ICON_EXTENSIONS, buildIconData, scanIcons };

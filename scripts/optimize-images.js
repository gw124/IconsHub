#!/usr/bin/env node
/**
 * 构建期图片优化：只处理 dist/icon 中的发布副本，仓库里的原图保持原样。
 *
 * 背景：仓库里有若干 2048×2048 的 PNG 原图（单张最大约 7MB），而页面以 56px 展示、
 * NAS 仪表板通常也只要 128~512px 的图标。旧版 optimize-images 会生成 .webp 副本，
 * 但既没有接入构建，也会被 scan-icons 当成重复图标收录，因此重写为“发布时原地压缩”：
 *   - 保持文件名与扩展名不变 → 直连地址、jsDelivr 地址都不变；
 *   - 最长边缩到 512（不放大），PNG 使用调色板量化 + 最高压缩，JPEG 使用 mozjpeg；
 *   - 只处理超过 120KB 或尺寸大于 1024 的位图，只有在结果更小时才覆盖 dist 中的副本；
 *   - SVG / ICO 不处理。
 * 主仓原图不会被修改；如需全尺寸原图，直接从 main 分支 public/icon/ 获取。
 */
const fs = require('fs');
const path = require('path');

const RASTER_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);
const DEFAULT_MAX_SIZE = 512;
const SIZE_THRESHOLD = 120 * 1024;
const DIMENSION_THRESHOLD = 1024;

function shouldOptimize(size, meta) {
  if (!meta || !meta.width || !meta.height) return false;
  if (size > SIZE_THRESHOLD) return true;
  return Math.max(meta.width, meta.height) > DIMENSION_THRESHOLD;
}

async function walk(dir, files = []) {
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, files);
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

async function optimizeDistImages({ iconDir = path.join(__dirname, '..', 'dist', 'icon'), maxSize = Number(process.env.ICON_OPTIMIZE_MAX) || DEFAULT_MAX_SIZE, logger = console } = {}) {
  let sharp;
  try { sharp = require('sharp'); }
  catch (error) {
    logger.warn(`⚠️  未安装 sharp，跳过图片优化：${error.message}`);
    return { available: false, processed: [], before: 0, after: 0 };
  }
  if (!fs.existsSync(iconDir)) {
    logger.warn(`⚠️  未找到 ${iconDir}，跳过图片优化（请先执行 vue-cli-service build）`);
    return { available: true, processed: [], before: 0, after: 0 };
  }

  const files = (await walk(iconDir)).sort();
  const processed = [];
  let before = 0;
  let after = 0;
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!RASTER_EXTENSIONS.has(ext)) continue;
    try {
      const stat = await fs.promises.stat(file);
      const meta = await sharp(file).metadata();
      if (!shouldOptimize(stat.size, meta)) continue;
      let pipeline = sharp(file).rotate().resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true });
      pipeline = ext === '.png'
        ? pipeline.png({ palette: true, quality: 92, effort: 8, compressionLevel: 9, adaptiveFiltering: true })
        : pipeline.jpeg({ quality: 82, mozjpeg: true, progressive: true });
      const output = await pipeline.toBuffer();
      if (output.length >= stat.size) continue;
      await fs.promises.writeFile(file, output);
      const relative = path.relative(iconDir, file);
      before += stat.size;
      after += output.length;
      processed.push({ file: relative, before: stat.size, after: output.length });
      logger.log(`🖼️  ${relative}: ${(stat.size / 1024).toFixed(0)}KB → ${(output.length / 1024).toFixed(0)}KB（${meta.width}×${meta.height} → 最长边 ${maxSize}）`);
    } catch (error) {
      logger.warn(`⚠️  图片优化跳过 ${path.relative(iconDir, file)}：${error.message}`);
    }
  }
  if (processed.length) {
    logger.log(`✅ 图片优化完成：${processed.length} 张，${(before / 1024 / 1024).toFixed(2)}MB → ${(after / 1024 / 1024).toFixed(2)}MB（仅优化 dist 发布副本，原图未改动）`);
  } else {
    logger.log('✅ 图片无需优化');
  }
  return { available: true, processed, before, after };
}

if (require.main === module) {
  optimizeDistImages().catch((error) => {
    console.warn(`⚠️  图片优化失败，继续使用原图：${error.message}`);
  });
}

module.exports = { shouldOptimize, optimizeDistImages };

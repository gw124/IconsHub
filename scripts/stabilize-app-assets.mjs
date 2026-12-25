import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stabilizeAppAssets } from './lib/stabilize-app-assets.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const result = stabilizeAppAssets(path.join(root, 'dist'));
  console.log(`🔒 主入口已稳定为 ${result.stableUrl}（保留原哈希文件 ${result.hashedFile}）`);
} catch (error) { console.error('稳定入口处理失败：', error.message); process.exit(1); }

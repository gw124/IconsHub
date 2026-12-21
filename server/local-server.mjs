#!/usr/bin/env node
/**
 * IconsHub Docker 本地版运行时（仅依赖 Node 内置模块）。
 * - /data/icons 为唯一图标源：镜像首次启动把内置的云端图标种子复制到数据卷，之后可直接在本地新增/删除；
 * - /db.json 与 /icon/* 均实时读取本地目录，不请求 GitHub、jsDelivr 或任何远端图标服务；
 * - /admin/ 提供本地管理页（无 GitHub OAuth），通过 /api/local/* 写入数据卷；
 * - 其余静态资源来自构建产物 dist/。GitHub Pages 版不会运行此服务。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  ICON_EXTENSIONS, MAX_UPLOAD_FILES, MAX_UPLOAD_BYTES, MAX_ICON_BYTES,
  iconKind, validateIconFile, formatBytes, sanitizeIconCategory, sanitizeIconFileName, uniqueIconUploadPath,
} from '../admin/lib/icons.mjs';
import { parseCategoryTitles, mergeCategoryEntries, addCategoryEntry, serializeCategoryTitles, validateCategoryTitle } from '../admin/lib/categories.mjs';

const require = createRequire(import.meta.url);
const { buildIconData } = require('../scripts/scan-icons.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.gif': 'image/gif', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8',
};
const COMPRESSIBLE = /^(text\/|application\/(json|javascript)|image\/svg\+xml)/;
const MAX_BODY_BYTES = 150 * 1024 * 1024; // base64 后的本地批量上传请求上限

function safeEqual(a, b) { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && require('node:crypto').timingSafeEqual(x, y); }

/**
 * 把镜像内置的云端图标/标题种子同步到本地数据目录：
 * - 已有本地文件绝不覆盖；用户删除过的已知种子不会被重新放回；
 * - 每次启动比对种子清单，新镜像新增的云端基础图标会增量复制到已有数据卷。
 */
export function prepareDataDir({ dataDir, seedDir }) {
  const iconsDir = path.join(dataDir, 'icons');
  const titlesFile = path.join(dataDir, 'category-titles.json');
  const stateFile = path.join(dataDir, '.seed-state.json');
  fs.mkdirSync(iconsDir, { recursive: true });
  let known = new Set();
  try { const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')); if (Array.isArray(saved.files)) known = new Set(saved.files.filter((item) => typeof item === 'string')); } catch { /* first start or old volume */ }
  const seedIcons = path.join(seedDir, 'icons');
  let changed = false;
  function seedFrom(dir, rel = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = rel ? `${rel}/${entry.name}` : entry.name;
      const source = path.join(dir, entry.name);
      if (entry.isDirectory()) { seedFrom(source, relative); continue; }
      if (!entry.isFile()) continue;
      if (!known.has(relative)) {
        const target = path.join(iconsDir, ...relative.split('/'));
        if (!fs.existsSync(target)) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(source, target); }
        known.add(relative); changed = true;
      }
    }
  }
  if (fs.existsSync(seedIcons)) seedFrom(seedIcons);
  if (!fs.existsSync(titlesFile)) {
    const seedTitles = path.join(seedDir, 'category-titles.json');
    if (fs.existsSync(seedTitles)) fs.copyFileSync(seedTitles, titlesFile); else fs.writeFileSync(titlesFile, '{}\n');
  }
  if (changed || !fs.existsSync(stateFile)) fs.writeFileSync(stateFile, JSON.stringify({ files: [...known].sort() }, null, 2) + '\n');
  return { iconsDir, titlesFile };
}

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readTitles(titlesFile) {
  try { return parseCategoryTitles(fs.readFileSync(titlesFile, 'utf8')); }
  catch (error) { throw new Error(`本地分类配置损坏：${error.message}`); }
}

function actualCategoryNames(iconsDir) {
  return fs.readdirSync(iconsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
}

function listLocalCatalog(iconsDir, titlesFile) {
  const titles = readTitles(titlesFile);
  const db = buildIconData(iconsDir, titles.map((entry) => entry.name));
  const actual = Object.entries(db).map(([name, files]) => ({ name, title: titles.find((t) => t.name === name)?.title || name, count: files.length, files }));
  const merged = mergeCategoryEntries(titles, actual);
  const categories = merged.map((entry) => {
    const categoryDir = path.join(iconsDir, entry.name);
    const files = (db[entry.name] || []).map((item) => {
      const filename = `${item.name}${item.ext}`;
      let size = 0;
      try { size = fs.statSync(path.join(categoryDir, filename)).size; } catch { /* vanished */ }
      return { filename, kind: item.type, size };
    });
    return { name: entry.name, title: entry.title, count: files.length, files };
  });
  return { categories, totalIcons: categories.reduce((sum, c) => sum + c.count, 0) };
}

function decodeBase64File(data) {
  if (typeof data !== 'string' || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('文件内容不是有效的 base64 数据');
  return Buffer.from(data, 'base64');
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let tooLarge = false;
    req.on('data', (chunk) => { size += chunk.length; if (size > limit) { tooLarge = true; chunks.length = 0; } else if (!tooLarge) chunks.push(chunk); });
    req.on('end', () => {
      if (tooLarge) { reject(Object.assign(new Error(`请求体不能超过 ${formatBytes(limit)}`), { status: 413 })); return; }
      try { const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(parsed); }
      catch { reject(Object.assign(new Error('请求内容不是合法 JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function httpError(message, status = 400) { return Object.assign(new Error(message), { status }); }

/**
 * 把一次批量上传写入 /data/icons：每个文件可带独立 category/title（也兼容旧的顶层 category/title + files）。
 * 所有文件先整体校验，再按分类写入不同目录；任一写入失败会回滚本次已写文件。支持同一批分别进入多个分类。
 */
async function saveUpload({ iconsDir, titlesFile, payload }) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.files)) throw httpError('上传内容格式无效');
  const incoming = payload.files;
  if (!incoming.length) throw httpError('请至少选择一个图标文件');
  if (incoming.length > MAX_UPLOAD_FILES) throw httpError(`单次最多上传 ${MAX_UPLOAD_FILES} 个图标`);
  const titles = readTitles(titlesFile);
  const actualNames = actualCategoryNames(iconsDir);
  const existingPaths = new Set();
  for (const name of actualNames) {
    let files = []; try { files = fs.readdirSync(path.join(iconsDir, name), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch { /* ignore */ }
    for (const file of files) existingPaths.add(`public/icon/${name}/${file}`);
  }
  let total = 0; const groups = new Map();
  for (let i = 0; i < incoming.length; i++) {
    const raw = incoming[i]; if (!raw || typeof raw.name !== 'string') throw httpError(`第 ${i + 1} 个文件缺少文件名`);
    const rawCategory = raw.category !== undefined ? raw.category : payload.category;
    let category; try { category = sanitizeIconCategory(rawCategory); } catch (error) { throw httpError(error.message); }
    const savedTitle = titles.find((entry) => entry.name.toLowerCase() === category.toLowerCase());
    const actualCanonical = actualNames.find((name) => name.toLowerCase() === category.toLowerCase());
    category = savedTitle ? savedTitle.name : actualCanonical || category;
    const rawTitle = raw.title !== undefined ? raw.title : payload.title;
    let desiredTitle = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    if (desiredTitle) { try { desiredTitle = validateCategoryTitle(desiredTitle, '新分类显示标题'); } catch (error) { throw httpError(error.message); } }
    let safeName; try { safeName = sanitizeIconFileName(raw.name); } catch (error) { throw httpError(error.message); }
    let buffer; try { buffer = decodeBase64File(raw.data); } catch (error) { throw httpError(error.message); }
    const problem = validateIconFile(safeName, buffer.length);
    if (problem) throw httpError(problem);
    total += buffer.length; if (total > MAX_UPLOAD_BYTES) throw httpError(`本批图标总大小不能超过 ${formatBytes(MAX_UPLOAD_BYTES)}`);
    const unique = uniqueIconUploadPath(category, safeName, existingPaths);
    existingPaths.add(unique.path);
    const filename = path.basename(unique.path);
    let group = groups.get(category);
    if (!group) { group = { category, titleInput: desiredTitle, prepared: [] }; groups.set(category, group); }
    else if (!group.titleInput && desiredTitle) group.titleInput = desiredTitle;
    else if (group.titleInput && desiredTitle && group.titleInput !== desiredTitle) throw httpError(`同一新分类的显示标题不一致：${category}`);
    group.prepared.push({ filename, buffer });
  }

  // 登记新分类 / 尚未登记标题的现有本地分类；保持文件中的原顺序
  let entries = titles; let titlesChanged = false;
  for (const group of groups.values()) {
    const saved = entries.find((entry) => entry.name.toLowerCase() === group.category.toLowerCase());
    if (saved) { group.category = saved.name; group.title = saved.title; continue; }
    const added = addCategoryEntry(entries, group.category, group.titleInput);
    entries = added.entries; titlesChanged = true;
    group.category = added.entry.name; group.title = added.entry.title;
  }

  const written = [];
  try {
    for (const group of groups.values()) {
      const dir = path.join(iconsDir, group.category); fs.mkdirSync(dir, { recursive: true });
      for (const item of group.prepared) { const target = path.join(dir, item.filename); fs.writeFileSync(target, item.buffer, { flag: 'wx' }); written.push(target); }
    }
    if (titlesChanged) atomicWrite(titlesFile, serializeCategoryTitles(entries));
  } catch (error) {
    for (const target of written) { try { fs.unlinkSync(target); } catch { /* ignore */ } }
    throw error;
  }
  const categories = Array.from(groups.values(), (group) => ({ category: group.category, title: group.title, added: group.prepared.map((item) => item.filename) }));
  const first = categories[0];
  return {
    category: first.category, title: first.title,
    added: categories.length === 1 ? first.added : categories.flatMap((group) => group.added.map((name) => `${group.category}/${name}`)),
    categories, totalIcons: listLocalCatalog(iconsDir, titlesFile).totalIcons,
  };
}

/** 重命名本地图标：仅改同一分类目录下的文件名，不覆盖已有文件，不改动内容和分类标题。 */
function renameLocalIcon({ iconsDir, titlesFile, payload }) {
  if (!payload || typeof payload !== 'object') throw httpError('重命名内容格式无效');
  let category; try { category = sanitizeIconCategory(payload.category); } catch (error) { throw httpError(error.message); }
  const oldName = payload.name;
  if (typeof oldName !== 'string' || !oldName || oldName !== path.basename(oldName) || oldName.includes('\\') || oldName.startsWith('.') || !iconKind(oldName)) throw httpError('原图标文件名无效');
  const actualCategory = actualCategoryNames(iconsDir).find((name) => name.toLowerCase() === category.toLowerCase());
  if (!actualCategory) throw httpError(`图标不存在：${category}/${oldName}`, 404);
  const dir = path.join(iconsDir, actualCategory);
  const source = path.join(dir, oldName);
  try { if (!fs.statSync(source).isFile()) throw new Error(); } catch { throw httpError(`图标不存在：${actualCategory}/${oldName}`, 404); }
  let nextName; try { nextName = sanitizeIconFileName(payload.newName); } catch (error) { throw httpError(error.message); }
  if (iconKind(nextName) !== iconKind(oldName)) throw httpError(`重命名只能修改名称，扩展名需保持 .${iconKind(oldName)}`);
  if (nextName === oldName) throw httpError('新文件名与原文件名相同');
  // Linux 区分大小写、macOS 默认不区分；统一按大小写不敏感检查目标同名，仅允许只改大小写的自身重命名
  const names = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  if (names.some((name) => name !== oldName && name.toLowerCase() === nextName.toLowerCase())) throw httpError(`同一分类下已存在文件“${nextName}”，请换一个名称`, 409);
  fs.renameSync(source, path.join(dir, nextName));
  return { category: actualCategory, oldName, newName: nextName, totalIcons: listLocalCatalog(iconsDir, titlesFile).totalIcons };
}

function deleteLocalIcons({ iconsDir, titlesFile, payload }) {
  if (!payload || !Array.isArray(payload.paths) || !payload.paths.length) throw httpError('请选择要删除的本地图标');
  if (payload.paths.length > MAX_UPLOAD_FILES) throw httpError(`单次最多删除 ${MAX_UPLOAD_FILES} 个图标`);
  const deleted = [];
  for (const rel of payload.paths) {
    if (typeof rel !== 'string' || rel.includes('\\') || rel.includes('\0')) throw httpError('待删除路径无效');
    const parts = rel.split('/'); if (parts.length !== 2 || !parts[0] || !parts[1]) throw httpError('待删除路径无效');
    const [category, filename] = parts;
    if (category === '.' || category === '..' || category.startsWith('.') || filename.startsWith('.') || !iconKind(filename)) throw httpError('待删除路径无效');
    const target = path.resolve(iconsDir, category, filename); const root = path.resolve(iconsDir) + path.sep;
    if (!target.startsWith(root)) throw httpError('待删除路径无效');
    try { if (!fs.statSync(target).isFile()) throw new Error(); fs.unlinkSync(target); deleted.push(rel); } catch { throw httpError(`图标不存在：${rel}`, 404); }
    try { if (!fs.readdirSync(path.dirname(target)).length) fs.rmdirSync(path.dirname(target)); } catch { /* ignore */ }
  }
  return { deleted, totalIcons: listLocalCatalog(iconsDir, titlesFile).totalIcons };
}

/** 在本地分类管理中新建空分类：只登记 category-titles.json 并建立空目录，不上传图标。 */
function createLocalCategory({ iconsDir, titlesFile, payload }) {
  if (!payload || typeof payload !== 'object') throw httpError('分类内容格式无效');
  let name; try { name = sanitizeIconCategory(payload.name); } catch (error) { throw httpError(error.message); }
  const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
  let title; try { title = rawTitle ? validateCategoryTitle(rawTitle, '新分类显示标题') : name; } catch (error) { throw httpError(error.message); }
  const titles = readTitles(titlesFile);
  const lower = name.toLowerCase();
  const existing = titles.find((entry) => entry.name.toLowerCase() === lower) || actualCategoryNames(iconsDir).find((item) => item.toLowerCase() === lower);
  if (existing) throw httpError(`分类“${existing}”已存在`, 409);
  const added = addCategoryEntry(titles, name, rawTitle);
  atomicWrite(titlesFile, serializeCategoryTitles(added.entries));
  fs.mkdirSync(path.join(iconsDir, added.entry.name), { recursive: true });
  return { category: { name: added.entry.name, title: added.entry.title, count: 0 } };
}

/**
 * 创建可测试的本地服务器。
 * @param {{dataDir:string, seedDir:string, distDir?:string, localAdminDir?:string, adminToken?:string, logger?:Console}} options
 */
export function createLocalServer({ dataDir, seedDir, distDir = path.join(APP_ROOT, 'dist'), localAdminDir = path.join(APP_ROOT, 'local-admin'), adminToken = '', logger = console } = {}) {
  if (!dataDir || !seedDir) throw new Error('dataDir 与 seedDir 必填');
  const { iconsDir, titlesFile } = prepareDataDir({ dataDir, seedDir });
  logger.log(`📦 IconsHub 本地数据目录：${dataDir}（首次启动已内置云端图标种子，后续新增/删除只改本地卷）`);

  function allowed(req) { return !adminToken || safeEqual(req.headers['x-iconshub-local-admin-token'] || '', adminToken); }
  function baseHeaders(extra = {}) { return { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...extra }; }
  function send(req, res, status, body, headers = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body)); let payload = buf; const h = baseHeaders(headers);
    if (buf.length >= 1024 && COMPRESSIBLE.test(h['Content-Type'] || '') && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { payload = zlib.gzipSync(buf, { level: 6 }); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
    h['Content-Length'] = payload.length; res.writeHead(status, h); if (req.method === 'HEAD') res.end(); else res.end(payload);
  }
  function json(req, res, status, data) { send(req, res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); }
  function fail(req, res, error) { const status = Number.isInteger(error?.status) ? error.status : 500; if (status >= 500) logger.error(error); json(req, res, status, { ok: false, error: error?.message || '服务器内部错误' }); }
  function serveFile(req, res, file, { cache = 'no-cache', immutable = false } = {}) {
    let stat; try { stat = fs.statSync(file); } catch { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    if (!stat.isFile()) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    const ext = path.extname(file).toLowerCase(); const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    if (req.headers['if-none-match'] === etag && !immutable) { res.writeHead(304, baseHeaders({ 'Cache-Control': cache, ETag: etag })); res.end(); return; }
    send(req, res, 200, fs.readFileSync(file), { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : cache, ETag: etag });
  }

  async function handle(req, res) {
    if (!['GET', 'HEAD', 'POST', 'DELETE', 'PATCH'].includes(req.method)) { send(req, res, 405, 'Method Not Allowed\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    let pathname; try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { send(req, res, 400, 'Bad Request\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    if (pathname.includes('\0')) { send(req, res, 400, 'Bad Request\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }

    if (pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) { send(req, res, 200, 'ok\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return; }
    if (pathname === '/db.json' && (req.method === 'GET' || req.method === 'HEAD')) {
      const db = buildIconData(iconsDir, readTitles(titlesFile).map((entry) => entry.name));
      send(req, res, 200, JSON.stringify(db), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); return;
    }
    if (pathname === '/api/local/runtime' && req.method === 'GET') {
      // 前台本地版动态读取分类显示标题：本地后台新增分类/修改标题后无需重新构建镜像
      json(req, res, 200, { ok: true, categoryTitles: Object.fromEntries(readTitles(titlesFile).map((entry) => [entry.name, entry.title])) }); return;
    }
    if (pathname === '/api/local/state' && req.method === 'GET') {
      const catalog = listLocalCatalog(iconsDir, titlesFile);
      json(req, res, 200, { ok: true, mode: 'local', authRequired: Boolean(adminToken), cdnEnabled: false, limits: { maxFiles: MAX_UPLOAD_FILES, maxFileBytes: MAX_ICON_BYTES, maxTotalBytes: MAX_UPLOAD_BYTES }, ...catalog }); return;
    }
    if (pathname === '/api/local/categories' && req.method === 'POST') {
      if (!allowed(req)) { req.resume(); json(req, res, 401, { ok: false, error: '需要本地管理令牌（ICONSHUB_LOCAL_ADMIN_TOKEN）' }); return; }
      const payload = await readJsonBody(req);
      json(req, res, 201, { ok: true, ...createLocalCategory({ iconsDir, titlesFile, payload }) }); return;
    }
    if (pathname === '/api/local/icons' && (req.method === 'POST' || req.method === 'DELETE' || req.method === 'PATCH')) {
      if (!allowed(req)) { req.resume(); json(req, res, 401, { ok: false, error: '需要本地管理令牌（ICONSHUB_LOCAL_ADMIN_TOKEN）' }); return; }
      const payload = await readJsonBody(req);
      if (req.method === 'POST') json(req, res, 201, { ok: true, ...(await saveUpload({ iconsDir, titlesFile, payload })) });
      else if (req.method === 'PATCH') json(req, res, 200, { ok: true, ...renameLocalIcon({ iconsDir, titlesFile, payload }) });
      else json(req, res, 200, { ok: true, ...deleteLocalIcons({ iconsDir, titlesFile, payload }) }); return;
    }
    if (pathname.startsWith('/api/')) { json(req, res, 404, { ok: false, error: '接口不存在' }); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(req, res, 405, 'Method Not Allowed\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }

    if (pathname === '/admin') { res.writeHead(301, baseHeaders({ Location: '/admin/' })); res.end(); return; }
    if (pathname === '/admin/') { serveFile(req, res, path.join(localAdminDir, 'index.html'), { cache: 'no-cache' }); return; }
    if (pathname.startsWith('/admin/')) {
      const rel = pathname.slice('/admin/'.length);
      if (rel.includes('..') || rel.includes('\\')) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      const file = path.resolve(localAdminDir, rel); if (!file.startsWith(path.resolve(localAdminDir) + path.sep)) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      serveFile(req, res, file, { cache: 'no-cache' }); return;
    }
    if (pathname.startsWith('/icon/')) {
      const parts = pathname.slice('/icon/'.length).split('/');
      if (parts.length !== 2) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      const [category, filename] = parts;
      if (!category || !filename || category.startsWith('.') || filename.startsWith('.') || !iconKind(filename)) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      const target = path.resolve(iconsDir, category, filename); const root = path.resolve(iconsDir) + path.sep;
      if (!target.startsWith(root)) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      let real; try { real = fs.realpathSync(target); if (!real.startsWith(fs.realpathSync(iconsDir) + path.sep)) throw new Error(); } catch { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
      serveFile(req, res, real, { cache: 'no-cache' }); return;
    }
    if (pathname.startsWith('/assets/')) { const file = path.resolve(distDir, `.${pathname}`); if (file.startsWith(path.resolve(distDir) + path.sep)) serveFile(req, res, file, { cache: 'public, max-age=31536000, immutable', immutable: true }); else send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    if (pathname === '/service-worker.js') { serveFile(req, res, path.join(distDir, 'service-worker.js'), { cache: 'no-cache' }); return; }
    if (pathname === '/' || pathname === '/index.html') { serveFile(req, res, path.join(distDir, 'index.html'), { cache: 'no-cache' }); return; }
    // favicon.ico 与构建产物中的其它顶层文件；不存在的扩展名文件返回 404，不进入 SPA 回退
    if (pathname !== '/' && !pathname.endsWith('/')) {
      const file = path.resolve(distDir, `.${pathname}`); if (file.startsWith(path.resolve(distDir) + path.sep)) { if (fs.existsSync(file) && fs.statSync(file).isFile()) { serveFile(req, res, file, { cache: 'no-cache' }); return; } }
      if (/\.[a-z0-9]+$/i.test(pathname)) { send(req, res, 404, 'Not Found\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return; }
    }
    serveFile(req, res, path.join(distDir, 'index.html'), { cache: 'no-cache' });
  }

  const server = http.createServer((req, res) => { handle(req, res).catch((error) => { if (!res.headersSent) fail(req, res, error); else { try { res.end(); } catch { /* ignore */ } } }); });
  return { server, dataDir, iconsDir, titlesFile };
}

export function startLocalServer({ port = Number(process.env.PORT) || 8080, host = process.env.HOST || '0.0.0.0', dataDir = process.env.ICONSHUB_DATA_DIR || '/data', seedDir = process.env.ICONSHUB_SEED_DIR || path.join(APP_ROOT, 'seed'), adminToken = process.env.ICONSHUB_LOCAL_ADMIN_TOKEN || '', logger = console } = {}) {
  const app = createLocalServer({ dataDir, seedDir, adminToken, logger });
  app.server.listen(port, host, () => logger.log(`🚀 IconsHub Docker 本地版已启动：http://${host}:${port} · 本地后台 /admin/ · 图标源 ${path.join(dataDir, 'icons')}`));
  const stop = () => app.server.close(() => process.exit(0)); process.on('SIGTERM', stop); process.on('SIGINT', stop);
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startLocalServer();

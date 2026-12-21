const $ = (id) => document.getElementById(id);
const state = { categories: [], queue: [], lastUploaded: null, token: sessionStorage.getItem('iconshub_local_admin_token') || '', folderTouched: false, busy: false };
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_FILES = 20;

function formatBytes(bytes) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / 1024 / 1024).toFixed(2)} MB`; }
function deriveFolder(title) { const text = String(title || '').normalize('NFC').trim(); if (!text) return ''; const m = text.match(/^(.+?)\s+[-–—]\s+/u); return (m ? m[1] : text).trim(); }
function setProgress(message, kind = '') { const el = $('progress'); el.textContent = message; el.className = `progress${kind ? ` ${kind}` : ''}`; }
function fileKind(name) { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
/** 预览当前队列将要保存到的本地分类显示标题（新分类名称输入时实时更新）。 */
function sanitizeLocalCategory(input) { let name = String(input || '').normalize('NFC').trim(); name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, ''); if (!name || name.startsWith('.') || Array.from(name).length > 80) return ''; return name; }
function queueCategoryLabel() {
  const selected = $('category-select').value;
  if (selected !== '__new__') { const found = state.categories.find((c) => c.name === selected); return found ? found.title || found.name : selected; }
  const title = $('new-category-title').value.trim(); const raw = $('new-category-name').value.trim() || deriveFolder(title);
  const safe = sanitizeLocalCategory(raw); if (!safe) return '';
  const existing = state.categories.find((c) => c.name.toLowerCase() === safe.toLowerCase());
  return existing ? (existing.title || existing.name) : (title || safe);
}
function isSupported(name) { return ['png', 'jpg', 'jpeg', 'svg', 'webp', 'ico'].includes(fileKind(name)); }
function apiHeaders(json = false) { const h = {}; if (json) h['Content-Type'] = 'application/json'; if (state.token) h['x-iconshub-local-admin-token'] = state.token; return h; }

async function api(path, options = {}) {
  let response; try { response = await fetch(path, { cache: 'no-store', ...options }); } catch { throw new Error('无法连接本地 IconsHub 服务'); }
  let data = null; try { data = await response.json(); } catch { /* ignore */ }
  if (!response.ok || !data || data.ok === false) throw new Error(data?.error || `请求失败（HTTP ${response.status}）`);
  return data;
}

function syncFolderMode() { const badge = $('folder-mode'); badge.textContent = state.folderTouched ? '手动指定' : '自动提取'; badge.classList.toggle('manual', state.folderTouched); }
function syncCategoryFields() { $('new-category-fields').hidden = $('category-select').value !== '__new__'; }
function setBusy(busy) { state.busy = busy; $('upload-btn').disabled = busy || state.queue.length === 0; $('refresh-btn').disabled = busy; $('category-select').disabled = busy; document.querySelectorAll('.file-delete').forEach((b) => { b.disabled = busy; }); }

function renderSelect(preferred) {
  const select = $('category-select'); const previous = preferred || select.value; select.textContent = '';
  for (const c of state.categories) { const option = document.createElement('option'); option.value = c.name; option.textContent = `${c.title}（${c.count}）`; select.appendChild(option); }
  const custom = document.createElement('option'); custom.value = '__new__'; custom.textContent = '＋ 新建本地分类…'; select.appendChild(custom);
  if (previous && [...select.options].some((o) => o.value === previous)) select.value = previous;
  syncCategoryFields();
}

function renderQueue() {
  const list = $('queue'); list.textContent = '';
  const newCategoryLabel = queueCategoryLabel();
  state.queue.forEach((entry, index) => {
    const file = entry.file;
    const row = document.createElement('li'); row.className = 'queue-item';
    const kind = document.createElement('span'); kind.className = 'kind'; kind.textContent = fileKind(file.name) || '?';
    const main = document.createElement('div'); main.className = 'queue-main';
    const line = document.createElement('div'); line.className = 'queue-title';
    const name = document.createElement('span'); name.className = 'qname'; name.textContent = file.name; name.title = file.name;
    const size = document.createElement('span'); size.className = 'qsize'; size.textContent = formatBytes(file.size);
    line.append(name, size); main.appendChild(line);
    const destination = document.createElement('div'); destination.className = 'queue-category';
    const label = document.createElement('span'); label.className = 'queue-category-label'; label.textContent = '上传分类：';
    const select = document.createElement('select'); select.className = `queue-category-select${entry.category === '__new__' && !newCategoryLabel ? ' pending' : ''}`; select.setAttribute('aria-label', `${file.name} 的上传分类`); select.disabled = state.busy;
    for (const c of state.categories) { const option = document.createElement('option'); option.value = c.name; option.textContent = c.title || c.name; select.appendChild(option); }
    const custom = document.createElement('option'); custom.value = '__new__'; custom.textContent = newCategoryLabel ? `＋ 新建分类：${newCategoryLabel}` : '＋ 新建分类（使用上方填写）'; select.appendChild(custom);
    if (![...select.options].some((option) => option.value === entry.category)) entry.category = state.categories[0]?.name || '__new__';
    select.value = entry.category;
    select.title = entry.category === '__new__' && !newCategoryLabel ? '请在上方填写有效的新分类名称/文件夹名' : `上传到：${select.options[select.selectedIndex].textContent}`;
    select.addEventListener('change', () => {
      entry.category = select.value;
      if (entry.category === '__new__' && $('category-select').value !== '__new__') { $('category-select').value = '__new__'; syncCategoryFields(); }
      renderQueue();
    });
    destination.append(label, select); main.appendChild(destination);
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '✕'; remove.title = '移出上传队列'; remove.setAttribute('aria-label', `移除 ${file.name}`); remove.disabled = state.busy; remove.addEventListener('click', () => { state.queue.splice(index, 1); renderQueue(); setProgress(state.queue.length ? `待上传 ${state.queue.length} 个图标` : ''); });
    row.append(kind, main, remove); list.appendChild(row);
  });
  if (!state.queue.length && state.lastUploaded) {
    const result = document.createElement('li'); result.className = 'queue-result';
    const title = document.createElement('strong'); title.textContent = `本次已保存到本地（${state.lastUploaded.count} 个文件）`;
    result.appendChild(title);
    for (const group of state.lastUploaded.categories) {
      const line = document.createElement('div'); line.className = 'queue-category';
      const label = document.createElement('span'); label.className = 'queue-category-label'; label.textContent = '上传分类：';
      const value = document.createElement('strong'); value.className = 'queue-category-value'; value.textContent = `${group.title}（${group.count} 个）`;
      line.append(label, value); result.appendChild(line);
    }
    list.appendChild(result);
  }
  $('upload-btn').disabled = state.busy || state.queue.length === 0;
}

function addFiles(fileList) {
  if (state.busy) return;
  const problems = [];
  for (const file of Array.from(fileList || [])) {
    if (state.queue.length >= MAX_FILES) { problems.push(`单批最多 ${MAX_FILES} 个文件，已忽略 ${file.name}`); continue; }
    if (!isSupported(file.name)) { problems.push(`不支持的图标格式：${file.name}`); continue; }
    if (!file.size || file.size > MAX_FILE_BYTES) { problems.push(`${file.name} 大小无效或超过 ${formatBytes(MAX_FILE_BYTES)}`); continue; }
    if (state.queue.reduce((sum, item) => sum + item.file.size, 0) + file.size > MAX_TOTAL_BYTES) { problems.push(`本批总大小不能超过 ${formatBytes(MAX_TOTAL_BYTES)}，已忽略 ${file.name}`); continue; }
    state.queue.push({ file, category: $('category-select').value || '__new__' });
  }
  if (state.queue.length) state.lastUploaded = null;
  renderQueue();
  if (problems.length) setProgress(problems.join('；'), 'error'); else setProgress(state.queue.length ? `待上传 ${state.queue.length} 个图标` : '');
}

function renderLibrary() {
  const host = $('library'); host.textContent = '';
  $('stat-icons').textContent = `${state.totalIcons} 个图标`; $('stat-categories').textContent = `${state.categories.length} 个分类`;
  if (!state.categories.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '本地目录还没有图标，请先在上方添加。'; host.appendChild(empty); return; }
  for (const category of state.categories) {
    const details = document.createElement('details'); details.className = 'group'; details.open = true;
    const summary = document.createElement('summary'); const title = document.createElement('span'); title.textContent = category.title || category.name;
    const count = document.createElement('span'); count.className = 'count'; count.textContent = String(category.count);
    const folder = document.createElement('span'); folder.className = 'folder'; folder.textContent = `/data/icons/${category.name}/`;
    summary.append(title, count, folder); details.appendChild(summary);
    const list = document.createElement('ul'); list.className = 'file-list';
    for (const file of category.files) {
      const row = document.createElement('li'); row.className = 'file-row';
      const kind = document.createElement('span'); kind.className = 'file-kind'; kind.textContent = file.kind || fileKind(file.filename);
      const name = document.createElement('span'); name.className = 'file-name'; name.textContent = file.filename; name.title = file.filename;
      const size = document.createElement('span'); size.className = 'file-size'; size.textContent = formatBytes(file.size);
      const del = document.createElement('button'); del.type = 'button'; del.className = 'file-delete'; del.textContent = '删除'; del.title = `从本地删除 ${file.filename}`; del.dataset.path = `${category.name}/${file.filename}`; del.disabled = state.busy;
      del.addEventListener('click', () => deleteFile(del.dataset.path)); row.append(kind, name, size, del); list.appendChild(row);
    }
    details.appendChild(list); host.appendChild(details);
  }
}

async function loadState(preferred) {
  try {
    const data = await api('/api/local/state'); state.categories = data.categories; state.totalIcons = data.totalIcons;
    $('token-panel').hidden = !data.authRequired;
    renderSelect(preferred); renderLibrary();
  } catch (error) { setProgress(error.message, 'error'); $('library').innerHTML = ''; const p = document.createElement('p'); p.className = 'empty'; p.textContent = error.message; $('library').appendChild(p); }
}

function readBase64(file) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => { const result = String(reader.result || ''); const comma = result.indexOf(','); if (comma < 0) reject(new Error(`无法读取 ${file.name}`)); else resolve(result.slice(comma + 1)); }; reader.onerror = () => reject(new Error(`读取失败：${file.name}`)); reader.readAsDataURL(file); });
}

async function upload() {
  if (state.busy || !state.queue.length) return;
  setProgress(''); setBusy(true);
  try {
    let newCategory = null;
    if (state.queue.some((item) => item.category === '__new__')) {
      const titleValue = $('new-category-title').value.trim();
      const folderValue = sanitizeLocalCategory($('new-category-name').value.trim() || deriveFolder(titleValue));
      if (!folderValue) throw new Error('请填写有效的新分类名称或文件夹名');
      const existing = state.categories.find((c) => c.name.toLowerCase() === folderValue.toLowerCase());
      newCategory = existing ? { category: existing.name, title: existing.title || existing.name } : { category: folderValue, title: titleValue || folderValue };
    }
    const payload = { files: [] };
    for (let i = 0; i < state.queue.length; i++) {
      const entry = state.queue[i]; const file = entry.file; setProgress(`读取本地文件 ${i + 1}/${state.queue.length}：${file.name}`);
      const target = entry.category === '__new__' ? newCategory : { category: entry.category };
      payload.files.push({ name: file.name, data: await readBase64(file), category: target.category, title: entry.category === '__new__' ? newCategory.title : '' });
    }
    setProgress(`正在写入本地目录（${payload.files.length} 个文件）…`);
    const result = await api('/api/local/icons', { method: 'POST', headers: apiHeaders(true), body: JSON.stringify(payload) });
    const uploadedTotal = result.categories.reduce((sum, group) => sum + group.added.length, 0);
    state.queue = []; $('file-input').value = ''; state.lastUploaded = { count: uploadedTotal, categories: result.categories.map((group) => ({ title: group.title, count: group.added.length })) }; renderQueue(); $('new-category-title').value = ''; $('new-category-name').value = ''; state.folderTouched = false; syncFolderMode();
    await loadState(result.category);
    setProgress(result.categories.length === 1 ? `✅ 已保存 ${uploadedTotal} 个图标到本地分类“${result.title}”，首页会在下次检查更新时提示刷新。` : `✅ 已保存 ${uploadedTotal} 个图标到 ${result.categories.length} 个本地分类，首页会在下次检查更新时提示刷新。`, 'ok');
  } catch (error) { setProgress(error.message, 'error'); }
  finally { setBusy(false); renderQueue(); }
}

async function deleteFile(relativePath) {
  if (state.busy) return;
  if (!window.confirm(`确定从本地数据目录删除 ${relativePath} 吗？\n\n只影响当前 Docker 数据卷，不会删除云端仓库或镜像种子。`)) return;
  setBusy(true);
  try {
    const result = await api('/api/local/icons', { method: 'DELETE', headers: apiHeaders(true), body: JSON.stringify({ paths: [relativePath] }) });
    state.lastUploaded = null; renderQueue(); await loadState(); setProgress(`✅ 已从本地删除 ${result.deleted[0]}`, 'ok');
  } catch (error) { setProgress(error.message, 'error'); }
  finally { setBusy(false); }
}

$('category-select').addEventListener('change', () => { const value = $('category-select').value; state.queue.forEach((item) => { item.category = value; }); syncCategoryFields(); if (state.queue.length) renderQueue(); });
$('new-category-title').addEventListener('input', () => { if (!state.folderTouched) $('new-category-name').value = deriveFolder($('new-category-title').value); if (state.queue.length) renderQueue(); });
$('new-category-name').addEventListener('input', () => { state.folderTouched = true; syncFolderMode(); if (state.queue.length) renderQueue(); });
$('file-input').addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
const zone = $('drop-zone');
for (const name of ['dragenter', 'dragover']) zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.add('dragging'); });
for (const name of ['dragleave', 'drop']) zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.remove('dragging'); });
zone.addEventListener('drop', (event) => { if (event.dataTransfer?.files) addFiles(event.dataTransfer.files); });
$('upload-btn').addEventListener('click', upload);
$('refresh-btn').addEventListener('click', () => { if (!state.busy) loadState(); });
$('save-token').addEventListener('click', () => { state.token = $('admin-token').value.trim(); sessionStorage.setItem('iconshub_local_admin_token', state.token); setProgress(state.token ? '已在当前标签页保存本地管理令牌。' : '已清空令牌。'); });
$('admin-token').value = state.token;
syncFolderMode(); renderQueue(); loadState();

const $ = (id) => document.getElementById(id);
const state = { categories: [], queue: [], lastUploaded: null, token: sessionStorage.getItem('iconshub_local_admin_token') || '', folderTouched: false, busy: false, renaming: null };
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_FILES = 20;

function formatBytes(bytes) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / 1024 / 1024).toFixed(2)} MB`; }
function deriveFolder(title) { const text = String(title || '').normalize('NFC').trim(); if (!text) return ''; const m = text.match(/^(.+?)\s+[-–—]\s+/u); return (m ? m[1] : text).trim(); }
function setProgress(message, kind = '') { const el = $('progress'); el.textContent = message; el.className = `progress${kind ? ` ${kind}` : ''}`; }
function fileKind(name) { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
function isSupported(name) { return ['png', 'jpg', 'jpeg', 'svg', 'webp', 'ico'].includes(fileKind(name)); }
function apiHeaders(json = false) { const h = {}; if (json) h['Content-Type'] = 'application/json'; if (state.token) h['x-iconshub-local-admin-token'] = state.token; return h; }

async function api(path, options = {}) {
  let response; try { response = await fetch(path, { cache: 'no-store', ...options }); } catch { throw new Error('无法连接本地 IconsHub 服务'); }
  let data = null; try { data = await response.json(); } catch { /* ignore */ }
  if (!response.ok || !data || data.ok === false) throw new Error(data?.error || `请求失败（HTTP ${response.status}）`);
  return data;
}

function setBusy(busy) { state.busy = busy; $('upload-btn').disabled = busy || state.queue.length === 0; $('refresh-btn').disabled = busy; $('category-select').disabled = busy; document.querySelectorAll('.file-delete,.file-rename,.rename-save,.rename-cancel,.rename-input').forEach((b) => { b.disabled = busy; }); }

function renderSelect(preferred) {
  const select = $('category-select'); const previous = preferred || select.value; select.textContent = '';
  for (const c of state.categories) { const option = document.createElement('option'); option.value = c.name; option.textContent = `${c.title}（${c.count}）`; select.appendChild(option); }
  if (previous && [...select.options].some((o) => o.value === previous)) select.value = previous;
  else if (state.categories.length) select.value = state.categories[0].name;
}

function renderQueue() {
  const list = $('queue'); list.textContent = '';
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
    const select = document.createElement('select'); select.className = 'queue-category-select'; select.setAttribute('aria-label', `${file.name} 的上传分类`); select.disabled = state.busy;
    for (const c of state.categories) { const option = document.createElement('option'); option.value = c.name; option.textContent = c.title || c.name; select.appendChild(option); }
    if (![...select.options].some((option) => option.value === entry.category)) entry.category = state.categories[0]?.name || '';
    select.value = entry.category;
    select.title = `上传到：${select.options[select.selectedIndex]?.textContent || ''}`;
    select.addEventListener('change', () => {
      // 只修改当前行；上方下拉框与其它已入队文件保持不变
      entry.category = select.value;
      select.title = `上传到：${select.options[select.selectedIndex].textContent}`;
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
  const defaultCategory = $('category-select').value;
  if (!defaultCategory) { setProgress('请先在右侧「新增本地分类」创建分类，再添加图标文件。', 'error'); return; }
  const problems = [];
  for (const file of Array.from(fileList || [])) {
    if (state.queue.length >= MAX_FILES) { problems.push(`单批最多 ${MAX_FILES} 个文件，已忽略 ${file.name}`); continue; }
    if (!isSupported(file.name)) { problems.push(`不支持的图标格式：${file.name}`); continue; }
    if (!file.size || file.size > MAX_FILE_BYTES) { problems.push(`${file.name} 大小无效或超过 ${formatBytes(MAX_FILE_BYTES)}`); continue; }
    if (state.queue.reduce((sum, item) => sum + item.file.size, 0) + file.size > MAX_TOTAL_BYTES) { problems.push(`本批总大小不能超过 ${formatBytes(MAX_TOTAL_BYTES)}，已忽略 ${file.name}`); continue; }
    state.queue.push({ file, category: defaultCategory });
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
      const editing = state.renaming === `${category.name}/${file.filename}`;
      const kind = document.createElement('span'); kind.className = 'file-kind'; kind.textContent = file.kind || fileKind(file.filename);
      const size = document.createElement('span'); size.className = 'file-size'; size.textContent = formatBytes(file.size);
      if (!editing) {
        const name = document.createElement('span'); name.className = 'file-name'; name.textContent = file.filename; name.title = file.filename;
        const rename = document.createElement('button'); rename.type = 'button'; rename.className = 'file-rename'; rename.textContent = '重命名'; rename.title = `重命名 ${file.filename}`; rename.disabled = state.busy;
        rename.addEventListener('click', () => { state.renaming = `${category.name}/${file.filename}`; renderLibrary(); });
        const del = document.createElement('button'); del.type = 'button'; del.className = 'file-delete'; del.textContent = '删除'; del.title = `从本地删除 ${file.filename}`; del.dataset.path = `${category.name}/${file.filename}`; del.disabled = state.busy;
        del.addEventListener('click', () => deleteFile(del.dataset.path)); row.append(kind, name, size, rename, del);
      } else {
        const input = document.createElement('input'); input.type = 'text'; input.className = 'rename-input'; input.value = file.filename; input.maxLength = 220; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('aria-label', `输入 ${file.filename} 的新文件名`); input.disabled = state.busy;
        const save = document.createElement('button'); save.type = 'button'; save.className = 'rename-save'; save.textContent = '保存'; save.disabled = state.busy;
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'rename-cancel'; cancel.textContent = '取消'; cancel.disabled = state.busy;
        const submit = () => { if (!state.busy) void renameFile(category, file, input.value); };
        save.addEventListener('click', submit); cancel.addEventListener('click', () => { state.renaming = null; renderLibrary(); });
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } else if (event.key === 'Escape') { event.preventDefault(); state.renaming = null; renderLibrary(); } });
        row.classList.add('is-renaming'); row.append(kind, input, size, save, cancel);
        queueMicrotask(() => { input.focus(); input.select(); });
      }
      list.appendChild(row);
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
    const payload = { files: [] };
    for (let i = 0; i < state.queue.length; i++) {
      const entry = state.queue[i]; const file = entry.file; setProgress(`读取本地文件 ${i + 1}/${state.queue.length}：${file.name}`);
      payload.files.push({ name: file.name, data: await readBase64(file), category: entry.category });
    }
    setProgress(`正在写入本地目录（${payload.files.length} 个文件）…`);
    const result = await api('/api/local/icons', { method: 'POST', headers: apiHeaders(true), body: JSON.stringify(payload) });
    const uploadedTotal = result.categories.reduce((sum, group) => sum + group.added.length, 0);
    state.queue = []; $('file-input').value = ''; state.lastUploaded = { count: uploadedTotal, categories: result.categories.map((group) => ({ title: group.title, count: group.added.length })) }; renderQueue();
    await loadState(result.category);
    setProgress(result.categories.length === 1 ? `✅ 已保存 ${uploadedTotal} 个图标到本地分类“${result.title}”，首页会在下次检查更新时提示刷新。` : `✅ 已保存 ${uploadedTotal} 个图标到 ${result.categories.length} 个本地分类，首页会在下次检查更新时提示刷新。`, 'ok');
  } catch (error) { setProgress(error.message, 'error'); }
  finally { setBusy(false); renderQueue(); }
}

async function renameFile(category, file, rawNewName) {
  if (state.busy) return;
  const nextName = String(rawNewName || '').normalize('NFC').trim().replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_').replace(/[\\/]/g, '_');
  if (!nextName) { setProgress('新文件名不能为空', 'error'); return; }
  if (nextName === file.filename) { setProgress('新文件名与原文件名相同', 'error'); return; }
  if (!window.confirm(`确定将“${file.filename}”重命名为“${nextName}”吗？\n\n只修改本地文件名与访问路径，图标内容和分类标题不变；旧链接会失效。`)) return;
  setBusy(true);
  try {
    const result = await api('/api/local/icons', { method: 'PATCH', headers: apiHeaders(true), body: JSON.stringify({ category: category.name, name: file.filename, newName: nextName }) });
    state.renaming = null;
    await loadState(result.category);
    setProgress(`✅ 已将“${file.filename}”重命名为“${result.newName}”，首页会在下次检查更新时提示刷新。`, 'ok');
  } catch (error) { setProgress(error.message, 'error'); }
  finally { setBusy(false); }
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

$('file-input').addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
const zone = $('drop-zone');
for (const name of ['dragenter', 'dragover']) zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.add('dragging'); });
for (const name of ['dragleave', 'drop']) zone.addEventListener(name, (event) => { event.preventDefault(); zone.classList.remove('dragging'); });
zone.addEventListener('drop', (event) => { if (event.dataTransfer?.files) addFiles(event.dataTransfer.files); });
$('upload-btn').addEventListener('click', upload);
$('refresh-btn').addEventListener('click', () => { if (!state.busy) loadState(); });
$('save-token').addEventListener('click', () => { state.token = $('admin-token').value.trim(); sessionStorage.setItem('iconshub_local_admin_token', state.token); setProgress(state.token ? '已在当前标签页保存本地管理令牌。' : '已清空令牌。'); });
$('admin-token').value = state.token;
// 分类管理：独立创建空本地分类（不参与上传队列）。显示标题输入时若未手动改过文件夹名，则自动提取“ - ”前的部分。
$('local-category-title').addEventListener('input', () => { if (!state.folderTouched) $('local-category-folder').value = deriveFolder($('local-category-title').value); });
$('local-category-folder').addEventListener('input', () => { state.folderTouched = true; });
async function createLocalCategory() {
  if (state.busy) return; const progress = $('category-create-progress'); progress.textContent = ''; progress.className = 'category-create-progress';
  try {
    const title = $('local-category-title').value.trim(); const name = $('local-category-folder').value.trim() || deriveFolder(title);
    if (!name) throw new Error('请填写新分类的显示名称或文件夹名');
    setBusy(true); const result = await api('/api/local/categories', { method: 'POST', headers: apiHeaders(true), body: JSON.stringify({ name, title }) });
    $('local-category-title').value = ''; $('local-category-folder').value = ''; state.folderTouched = false;
    await loadState(result.category.name); progress.textContent = `✅ 已新增空分类“${result.category.title}”，现在可在左侧选择它上传图标。`; progress.classList.add('ok');
  } catch (error) { progress.textContent = error.message; progress.classList.add('error'); }
  finally { setBusy(false); }
}
$('create-category-btn').addEventListener('click', createLocalCategory);
$('local-category-folder').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createLocalCategory(); } });
$('local-category-title').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createLocalCategory(); } });
renderQueue(); loadState();

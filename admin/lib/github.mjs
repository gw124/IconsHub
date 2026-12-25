/**
 * IconsHub 后台使用的 GitHub API 纯函数（浏览器与 Node 测试共用）。
 * 照搬 Gallery 的 OAuth + Git Data API 方案：管理员浏览器持有 token，
 * 只提交 config.yml 到代码分支，随后由该分支的 push 触发原有构建工作流。
 * 只依赖 fetch / btoa / atob / TextEncoder 等标准 API，不直接操作 DOM。
 */

export const GITHUB_API = 'https://api.github.com';

/** 单个 commit 最多删除的路径数（publishCommitBatches 会自动拆批，草稿总量不受此限制）。 */
export const MAX_FILES_PER_COMMIT = 20;
/** 单个 commit 最多写入的文件内容数（配置/分类元数据、重命名新副本、上传图标共用）；草稿箱推送时自动按此拆批。 */
export const MAX_FILE_BLOBS_PER_COMMIT = MAX_FILES_PER_COMMIT + 1;

export class GitHubApiError extends Error {
  constructor(message, { status = 0, method = '', path = '', details = null } = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.details = details;
  }
}

function defaultFetch() {
  if (typeof globalThis.fetch !== 'function') throw new GitHubApiError('当前环境不支持 fetch');
  return globalThis.fetch.bind(globalThis);
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(text) {
  const clean = String(text).replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeBase64Utf8(text) {
  return bytesToBase64(new TextEncoder().encode(String(text)));
}

export function decodeBase64Utf8(text) {
  return new TextDecoder().decode(base64ToBytes(text));
}

function encodeRefPath(branch) {
  return String(branch).split('/').map(encodeURIComponent).join('/');
}

export async function githubRequest(token, method, path, { body, fetchImpl, signal } = {}) {
  const doFetch = fetchImpl || defaultFetch();
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await doFetch(`${GITHUB_API}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new GitHubApiError('请求 GitHub 超时，请检查网络后重试', { status: 0, method, path });
    }
    throw new GitHubApiError('无法连接 GitHub，请检查网络后重试', { status: 0, method, path });
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }

  if (!response.ok) {
    const detail = data && typeof data === 'object' && typeof data.message === 'string' ? data.message : `HTTP ${response.status}`;
    let message = detail;
    if (response.status === 401) message = 'GitHub 登录已过期或令牌无效，请退出后重新登录';
    else if (response.status === 403) message = `GitHub 拒绝访问（权限不足或触发限流）：${detail}`;
    else if (response.status === 404) message = `GitHub 资源不存在或令牌无权访问：${detail}`;
    else if (response.status === 422) message = `GitHub 校验失败：${detail}`;
    throw new GitHubApiError(message, { status: response.status, method, path, details: data });
  }
  return data;
}

export async function fetchGitHubUser(token, { fetchImpl } = {}) {
  const data = await githubRequest(token, 'GET', '/user', { fetchImpl });
  if (!data || typeof data.login !== 'string') throw new GitHubApiError('GitHub 返回的用户信息无效');
  return { login: data.login, name: data.name || data.login, avatar_url: data.avatar_url || '' };
}

export async function getBranchHead(token, owner, repo, branch, opts = {}) {
  const ref = await githubRequest(token, 'GET', `/repos/${owner}/${repo}/git/ref/heads/${encodeRefPath(branch)}`, opts);
  if (!ref || !ref.object || typeof ref.object.sha !== 'string') throw new GitHubApiError('无法读取分支头');
  return ref.object.sha;
}

export async function getCommitTreeSha(token, owner, repo, commitSha, opts = {}) {
  const commit = await githubRequest(token, 'GET', `/repos/${owner}/${repo}/git/commits/${commitSha}`, opts);
  if (!commit || !commit.tree || typeof commit.tree.sha !== 'string') throw new GitHubApiError('无法读取提交树');
  return commit.tree.sha;
}

export async function getBranchSnapshot(token, owner, repo, branch, opts = {}) {
  const headSha = await getBranchHead(token, owner, repo, branch, opts);
  const treeSha = await getCommitTreeSha(token, owner, repo, headSha, opts);
  const result = await githubRequest(token, 'GET', `/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=1`, opts);
  if (!result || !Array.isArray(result.tree)) throw new GitHubApiError('无法读取分支文件树');
  if (result.truncated) throw new GitHubApiError('仓库文件树过大，GitHub 返回了截断结果');
  return { headSha, treeSha, entries: result.tree };
}

/** 读取仓库文本文件（GitHub contents API 返回 base64，可能带换行）。 */
export async function readRepositoryFile(token, owner, repo, path, ref, opts = {}) {
  const encodedPath = String(path).split('/').map(encodeURIComponent).join('/');
  const data = await githubRequest(token, 'GET', `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, opts);
  if (!data || data.type !== 'file' || data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw new GitHubApiError(`无法读取 ${path}`);
  }
  return decodeBase64Utf8(data.content);
}

/** 按 Git blob SHA 读取任意二进制文件，返回不含换行的 base64（重命名图标时原样复制内容）。 */
export async function readRepositoryBlobBase64(token, owner, repo, sha, opts = {}) {
  if (typeof sha !== 'string' || !/^[a-f0-9]{40,64}$/i.test(sha)) throw new GitHubApiError('文件内容标识无效');
  const data = await githubRequest(token, 'GET', `/repos/${owner}/${repo}/git/blobs/${sha}`, opts);
  if (!data || data.encoding !== 'base64' || typeof data.content !== 'string') throw new GitHubApiError('无法读取图标原始内容');
  return data.content.replace(/\s+/g, '');
}

/**
 * 通过 Git Data API 一次提交多个新增文件，并可同时删除已有文件。
 * 用于：config.yml 设置保存、图标上传（public/icon/<分类>/<文件>）、图标批量删除。
 * 先基于分支最新 tree 创建新 tree 和 commit，再快进更新分支引用；并发更新时自动重试。
 * files: [{ path, base64 }]；deletions: [path]（在 tree 中把 sha 置为 null）
 */
export async function publishCommit({
  token, owner, repo, branch, message, files = [], deletions = [], fetchImpl, onProgress = () => {},
}) {
  const opts = { fetchImpl };
  if (!Array.isArray(files) || !Array.isArray(deletions)) throw new Error('提交内容格式无效');
  if (files.length === 0 && deletions.length === 0) throw new Error('没有需要提交的变更');
  if (files.length > MAX_FILE_BLOBS_PER_COMMIT) throw new Error(`单次最多提交 ${MAX_FILE_BLOBS_PER_COMMIT} 个文件`);
  if (deletions.length > MAX_FILES_PER_COMMIT) throw new Error(`单次最多删除 ${MAX_FILES_PER_COMMIT} 个文件`);
  for (const path of deletions) {
    if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\') || path.includes('\0') || path.split('/').includes('..')) {
      throw new Error('待删除文件路径无效');
    }
  }

  for (let attempt = 1; attempt <= 4; attempt++) {
    const snapshot = await getBranchSnapshot(token, owner, repo, branch, opts);
    const entries = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file || typeof file.path !== 'string' || !file.path || typeof file.base64 !== 'string') {
        throw new Error('待提交文件信息无效');
      }
      onProgress({ stage: 'blob', index: i + 1, total: files.length, text: `上传文件内容 ${i + 1}/${files.length}：${file.path}` });
      const blob = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/blobs`, {
        ...opts, body: { content: file.base64, encoding: 'base64' },
      });
      if (!blob || typeof blob.sha !== 'string') throw new GitHubApiError(`上传 ${file.path} 失败`);
      entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    for (const path of deletions) entries.push({ path, mode: '100644', type: 'blob', sha: null });

    onProgress({ stage: 'tree', text: '生成新的目录树与提交…' });
    const tree = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/trees`, {
      ...opts, body: { base_tree: snapshot.treeSha, tree: entries },
    });
    if (!tree || typeof tree.sha !== 'string') throw new GitHubApiError('创建目录树失败');
    const commit = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/commits`, {
      ...opts, body: { message, tree: tree.sha, parents: [snapshot.headSha] },
    });
    if (!commit || typeof commit.sha !== 'string') throw new GitHubApiError('创建提交失败');

    onProgress({ stage: 'ref', text: `更新 ${branch} 分支…` });
    try {
      await githubRequest(token, 'PATCH', `/repos/${owner}/${repo}/git/refs/heads/${encodeRefPath(branch)}`, {
        ...opts, body: { sha: commit.sha, force: false },
      });
      onProgress({ stage: 'done', text: '已提交到 GitHub', commitSha: commit.sha });
      return { commitSha: commit.sha, treeSha: tree.sha };
    } catch (error) {
      const conflict = error instanceof GitHubApiError && (error.status === 409 || error.status === 422) && attempt < 4;
      if (!conflict) throw error;
      onProgress({ stage: 'retry', text: '配置分支刚有新提交，正在基于最新内容重试…' });
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  throw new GitHubApiError('提交冲突重试次数已用尽，请刷新后重试');
}

/**
 * 草稿箱分批提交：单次推送可包含多个连续 commit（一次 ref 快进），每批仍严格执行单提交上限。
 * - 每批 files ≤ MAX_FILE_BLOBS_PER_COMMIT，deletions ≤ MAX_FILES_PER_COMMIT；空批拒绝。
 * - 所有批次构成 parent 链：第 N 批基于第 N-1 批生成的 tree / commit；全部构建完成后才更新一次分支引用。
 * - 只在最后更新 ref，因此任一中间步骤失败时线上分支完全不变；并发更新会从最新分支头重建整条链重试。
 * - 返回最后 commitSha / treeSha 以及全部 commits（供后台显示批次数量）。
 * batches: [{ message, files:[{path,base64}], deletions:[path] }]
 */
export async function publishCommitBatches({ token, owner, repo, branch, batches = [], fetchImpl, onProgress = () => {} }) {
  const opts = { fetchImpl };
  if (!Array.isArray(batches) || batches.length === 0) throw new Error('没有需要提交的分批内容');
  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    if (!batch || typeof batch !== 'object' || !Array.isArray(batch.files) || !Array.isArray(batch.deletions)) throw new Error(`第 ${b + 1} 批提交内容格式无效`);
    if (batch.files.length === 0 && batch.deletions.length === 0) throw new Error(`第 ${b + 1} 批没有需要提交的变更`);
    if (batch.files.length > MAX_FILE_BLOBS_PER_COMMIT) throw new Error(`第 ${b + 1} 批超过单次最多提交 ${MAX_FILE_BLOBS_PER_COMMIT} 个文件`);
    if (batch.deletions.length > MAX_FILES_PER_COMMIT) throw new Error(`第 ${b + 1} 批超过单次最多删除 ${MAX_FILES_PER_COMMIT} 个文件`);
    for (const file of batch.files) {
      if (!file || typeof file.path !== 'string' || !file.path || typeof file.base64 !== 'string') throw new Error(`第 ${b + 1} 批待提交文件信息无效`);
    }
    for (const path of batch.deletions) {
      if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\') || path.includes('\0') || path.split('/').includes('..')) throw new Error(`第 ${b + 1} 批待删除文件路径无效`);
    }
  }
  const totalBatches = batches.length;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const snapshot = await getBranchSnapshot(token, owner, repo, branch, opts);
    let parentSha = snapshot.headSha;
    let baseTreeSha = snapshot.treeSha;
    const commits = [];
    for (let b = 0; b < totalBatches; b++) {
      const batch = batches[b];
      const batchMessage = typeof batch.message === 'string' && batch.message.trim() ? batch.message.trim() : `IconsHub draft batch ${b + 1}/${totalBatches}`;
      const entries = [];
      for (let i = 0; i < batch.files.length; i++) {
        const file = batch.files[i];
        onProgress({ stage: 'blob', batch: b + 1, batches: totalBatches, index: i + 1, total: batch.files.length, text: `第 ${b + 1}/${totalBatches} 批 · 写入文件 ${i + 1}/${batch.files.length}：${file.path}` });
        const blob = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/blobs`, { ...opts, body: { content: file.base64, encoding: 'base64' } });
        if (!blob || typeof blob.sha !== 'string') throw new GitHubApiError(`写入 ${file.path} 失败`);
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      for (const path of batch.deletions) entries.push({ path, mode: '100644', type: 'blob', sha: null });
      onProgress({ stage: 'tree', batch: b + 1, batches: totalBatches, text: `第 ${b + 1}/${totalBatches} 批 · 生成目录树…` });
      const tree = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/trees`, { ...opts, body: { base_tree: baseTreeSha, tree: entries } });
      if (!tree || typeof tree.sha !== 'string') throw new GitHubApiError(`创建第 ${b + 1} 批目录树失败`);
      onProgress({ stage: 'commit', batch: b + 1, batches: totalBatches, text: `第 ${b + 1}/${totalBatches} 批 · 创建提交…` });
      const commit = await githubRequest(token, 'POST', `/repos/${owner}/${repo}/git/commits`, { ...opts, body: { message: batchMessage, tree: tree.sha, parents: [parentSha] } });
      if (!commit || typeof commit.sha !== 'string') throw new GitHubApiError(`创建第 ${b + 1} 批提交失败`);
      parentSha = commit.sha; baseTreeSha = tree.sha;
      commits.push({ commitSha: commit.sha, treeSha: tree.sha, message: batchMessage });
    }
    onProgress({ stage: 'ref', batch: totalBatches, batches: totalBatches, text: `全部 ${totalBatches} 个提交已生成，正在一次推送 ${branch} 分支…` });
    try {
      await githubRequest(token, 'PATCH', `/repos/${owner}/${repo}/git/refs/heads/${encodeRefPath(branch)}`, { ...opts, body: { sha: parentSha, force: false } });
      onProgress({ stage: 'done', batches: totalBatches, commitSha: parentSha, text: `已分批提交 ${totalBatches} 批并一次推送` });
      return { commitSha: parentSha, treeSha: baseTreeSha, commits, batchCount: totalBatches };
    } catch (error) {
      const conflict = error instanceof GitHubApiError && (error.status === 409 || error.status === 422) && attempt < 4;
      if (!conflict) throw error;
      onProgress({ stage: 'retry', batches: totalBatches, text: '配置分支刚有新提交，正在基于最新内容重建分批提交…' });
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  throw new GitHubApiError('提交冲突重试次数已用尽，请刷新后重试');
}

/** 查询某次提交触发的 push 工作流状态；尚未创建时返回 null。 */
export async function findPublishRun(token, owner, repo, branch, commitSha, { fetchImpl } = {}) {
  const data = await githubRequest(
    token, 'GET',
    `/repos/${owner}/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&event=push&per_page=30`,
    { fetchImpl }
  );
  const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
  return runs.find((run) => run.head_sha === commitSha) || null;
}

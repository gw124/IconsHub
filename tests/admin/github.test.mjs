import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GitHubApiError,
  bytesToBase64,
  base64ToBytes,
  encodeBase64Utf8,
  decodeBase64Utf8,
  githubRequest,
  fetchGitHubUser,
  readRepositoryFile,
  publishCommit,
  publishCommitBatches,
  findPublishRun,
} from '../../admin/lib/github.mjs';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

test('base64 编解码支持 UTF-8 文本与二进制往返', () => {
  const text = 'site:\n  title: "图标库 🚀"\n';
  assert.equal(decodeBase64Utf8(encodeBase64Utf8(text)), text);
  const binary = new Uint8Array(1024).map((_, i) => i % 256);
  assert.deepEqual(base64ToBytes(bytesToBase64(binary)), binary);
  // GitHub contents API 返回的 base64 每 60 字符带换行
  const wrapped = encodeBase64Utf8('a+b/c=').replace(/(.{4})/g, '$1\n');
  assert.equal(decodeBase64Utf8(wrapped), 'a+b/c=');
});

test('githubRequest 带鉴权头并把常见错误转成可读信息', async () => {
  let seen;
  const data = await githubRequest('tok', 'GET', '/user', {
    fetchImpl: async (url, init) => { seen = { url, init }; return jsonResponse({ login: 'GWen124' }); },
  });
  assert.equal(data.login, 'GWen124');
  assert.equal(seen.url, 'https://api.github.com/user');
  assert.equal(seen.init.headers.Authorization, 'Bearer tok');
  assert.equal(seen.init.headers['X-GitHub-Api-Version'], '2022-11-28');
  await assert.rejects(
    () => githubRequest('bad', 'GET', '/user', { fetchImpl: async () => jsonResponse({ message: 'Bad credentials' }, 401) }),
    (error) => error instanceof GitHubApiError && error.status === 401 && /登录已过期/.test(error.message)
  );
  await assert.rejects(
    () => githubRequest('tok', 'GET', '/forbidden', { fetchImpl: async () => jsonResponse({ message: 'rate limit' }, 403) }),
    (error) => error instanceof GitHubApiError && error.status === 403 && /拒绝访问/.test(error.message)
  );
  await assert.rejects(
    () => githubRequest('tok', 'PUT', '/x', { fetchImpl: async () => { throw new TypeError('network'); } }),
    (error) => error instanceof GitHubApiError && error.status === 0 && /无法连接 GitHub/.test(error.message)
  );
  const user = await fetchGitHubUser('tok', { fetchImpl: async () => jsonResponse({ login: 'Wen', name: '', avatar_url: 'https://x/y.png' }) });
  assert.deepEqual(user, { login: 'Wen', name: 'Wen', avatar_url: 'https://x/y.png' });
});

test('readRepositoryFile 按分支读取 config.yml 并解码 UTF-8', async () => {
  const content = 'site:\n  title: "Icons Hub"\n';
  let seenUrl;
  const text = await readRepositoryFile('tok', 'gw124', 'IconsHub', 'config.yml', 'main', {
    fetchImpl: async (url, init) => {
      seenUrl = url;
      assert.equal(init.headers.Authorization, 'Bearer tok');
      return jsonResponse({ type: 'file', encoding: 'base64', content: encodeBase64Utf8(content) });
    },
  });
  assert.equal(text, content);
  assert.equal(seenUrl, 'https://api.github.com/repos/gw124/IconsHub/contents/config.yml?ref=main');
  await assert.rejects(() => readRepositoryFile('tok', 'o', 'r', 'config.yml', 'main', { fetchImpl: async () => jsonResponse({ type: 'file', encoding: 'none', content: '' }) }), /无法读取 config.yml/);
});

test('publishCommit 用 Git Data API 提交 config.yml 并更新 main 引用', async () => {
  const calls = [];
  const progress = [];
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname.replace('/repos/gw124/IconsHub', '');
    const method = init.method;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, query: parsed.search, body });
    if (method === 'GET' && path === '/git/ref/heads/main') return jsonResponse({ object: { sha: 'commit1' } });
    if (method === 'GET' && path === '/git/commits/commit1') return jsonResponse({ sha: 'commit1', tree: { sha: 'tree1' } });
    if (method === 'GET' && path === '/git/trees/tree1') return jsonResponse({ sha: 'tree1', tree: [], truncated: false });
    if (method === 'POST' && path === '/git/blobs') return jsonResponse({ sha: 'blob1' }, 201);
    if (method === 'POST' && path === '/git/trees') return jsonResponse({ sha: 'tree2' }, 201);
    if (method === 'POST' && path === '/git/commits') return jsonResponse({ sha: 'commit2' }, 201);
    if (method === 'PATCH' && path === '/git/refs/heads/main') return jsonResponse({ object: { sha: 'commit2' } });
    return jsonResponse({ message: `unexpected ${method} ${path}` }, 500);
  };
  const yamlText = 'site:\n  title: "图标库"\n';
  const result = await publishCommit({
    token: 'tok', owner: 'gw124', repo: 'IconsHub', branch: 'main', message: 'Update IconsHub settings via IconsHub admin',
    files: [{ path: 'config.yml', base64: encodeBase64Utf8(yamlText) }], fetchImpl, onProgress: (event) => progress.push(event.stage),
  });
  assert.deepEqual(result, { commitSha: 'commit2', treeSha: 'tree2' });
  assert.deepEqual(progress, ['blob', 'tree', 'ref', 'done']);
  const blobCall = calls.find((c) => c.path === '/git/blobs');
  assert.equal(blobCall.body.encoding, 'base64');
  assert.equal(decodeBase64Utf8(blobCall.body.content), yamlText);
  const treeCall = calls.find((c) => c.path === '/git/trees');
  assert.equal(treeCall.body.base_tree, 'tree1');
  assert.deepEqual(treeCall.body.tree, [{ path: 'config.yml', mode: '100644', type: 'blob', sha: 'blob1' }]);
  const commitCall = calls.find((c) => c.path === '/git/commits' && c.method === 'POST');
  assert.equal(commitCall.body.tree, 'tree2');
  assert.deepEqual(commitCall.body.parents, ['commit1']);
  assert.equal(commitCall.body.message, 'Update IconsHub settings via IconsHub admin');
  const refCall = calls.find((c) => c.path === '/git/refs/heads/main' && c.method === 'PATCH');
  assert.deepEqual(refCall.body, { sha: 'commit2', force: false });
});

test('publishCommit 遇到分支并发更新会基于新分支头重试；空提交被拒绝', async () => {
  let head = 'commit1';
  let patchAttempts = 0;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace('/repos/o/r', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (init.method === 'GET' && path === '/git/ref/heads/main') return jsonResponse({ object: { sha: head } });
    if (init.method === 'GET' && path.startsWith('/git/commits/')) return jsonResponse({ tree: { sha: `tree-${path.split('/').pop()}` } });
    if (init.method === 'GET' && path.startsWith('/git/trees/')) return jsonResponse({ tree: [], truncated: false });
    if (init.method === 'POST' && path === '/git/blobs') return jsonResponse({ sha: 'b1' }, 201);
    if (init.method === 'POST' && path === '/git/trees') return jsonResponse({ sha: 't2' }, 201);
    if (init.method === 'POST' && path === '/git/commits') return jsonResponse({ sha: `new-${body.parents[0]}` }, 201);
    if (init.method === 'PATCH' && path === '/git/refs/heads/main') {
      patchAttempts += 1;
      if (patchAttempts === 1) { head = 'commit2'; return jsonResponse({ message: 'Update is not a fast forward' }, 422); }
      assert.equal(body.sha, 'new-commit2');
      head = 'new-commit2';
      return jsonResponse({ object: { sha: head } });
    }
    return jsonResponse({ message: 'unexpected' }, 500);
  };
  const result = await publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: [{ path: 'config.yml', base64: 'eA==' }], fetchImpl });
  assert.equal(patchAttempts, 2);
  assert.equal(result.commitSha, 'new-commit2');
  await assert.rejects(() => publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: [] }), /没有需要提交/);
});

test('findPublishRun 按提交 SHA 精确匹配 main 分支的 push 工作流', async () => {
  const seen = [];
  const run = await findPublishRun('tok', 'o', 'r', 'main', 'abc', {
    fetchImpl: async (url, init) => {
      seen.push([url, init.headers.Authorization]);
      return jsonResponse({ workflow_runs: [{ id: 1, head_sha: 'other' }, { id: 2, head_sha: 'abc', status: 'in_progress' }] });
    },
  });
  assert.equal(run.id, 2);
  assert.match(seen[0][0], /actions\/runs\?branch=main&event=push&per_page=30$/);
  assert.equal(seen[0][1], 'Bearer tok');
  const none = await findPublishRun('tok', 'o', 'r', 'main', 'missing', { fetchImpl: async () => jsonResponse({ workflow_runs: [] }) });
  assert.equal(none, null);
});

test('publishCommit 支持同时上传图标与批量删除：tree 中新文件写入 blob SHA，待删除路径置 null', async () => {
  const calls = [];
  let blobSeq = 0;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace('/repos/gw124/IconsHub', '');
    const method = init.method;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (method === 'GET' && path === '/git/ref/heads/main') return jsonResponse({ object: { sha: 'headA' } });
    if (method === 'GET' && path === '/git/commits/headA') return jsonResponse({ tree: { sha: 'treeA' } });
    if (method === 'GET' && path === '/git/trees/treeA') return jsonResponse({ tree: [], truncated: false });
    if (method === 'POST' && path === '/git/blobs') { blobSeq += 1; return jsonResponse({ sha: `blob${blobSeq}` }, 201); }
    if (method === 'POST' && path === '/git/trees') return jsonResponse({ sha: 'treeB' }, 201);
    if (method === 'POST' && path === '/git/commits') return jsonResponse({ sha: 'commitB' }, 201);
    if (method === 'PATCH' && path === '/git/refs/heads/main') return jsonResponse({ object: { sha: 'commitB' } });
    return jsonResponse({ message: `unexpected ${method} ${path}` }, 500);
  };
  const result = await publishCommit({
    token: 'tok', owner: 'gw124', repo: 'IconsHub', branch: 'main', message: 'Replace icons via IconsHub admin',
    files: [
      { path: 'public/icon/Common/我的 图标.png', base64: encodeBase64Utf8('png-data') },
      { path: 'public/icon/NewCat/icon.svg', base64: encodeBase64Utf8('<svg/>') },
    ],
    deletions: ['public/icon/Common/old.png'],
    fetchImpl,
  });
  assert.deepEqual(result, { commitSha: 'commitB', treeSha: 'treeB' });
  const treeCall = calls.find((call) => call.path === '/git/trees');
  assert.equal(treeCall.body.base_tree, 'treeA');
  assert.deepEqual(treeCall.body.tree, [
    { path: 'public/icon/Common/我的 图标.png', mode: '100644', type: 'blob', sha: 'blob1' },
    { path: 'public/icon/NewCat/icon.svg', mode: '100644', type: 'blob', sha: 'blob2' },
    { path: 'public/icon/Common/old.png', mode: '100644', type: 'blob', sha: null },
  ]);
  assert.equal(decodeBase64Utf8(calls.find((call) => call.path === '/git/blobs').body.content), 'png-data');
  // 仅删除文件也允许（files 可为空），但路径必须合法且数量受限
  await assert.rejects(() => publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: [], deletions: ['../outside.png'], fetchImpl }), /待删除文件路径无效/);
  await assert.rejects(() => publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: [], deletions: ['/abs.png'], fetchImpl }), /待删除文件路径无效/);
  await assert.rejects(() => publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: [], deletions: Array.from({ length: 21 }, (_, i) => `public/icon/Common/${i}.png`), fetchImpl }), /单次最多删除 20 个文件/);
  // 写入上限 21 = 最多 20 个图标 + 1 个同批登记的分类标题文件；超过仍需拒绝
  const withMetadata = await publishCommit({ token: 'tok', owner: 'gw124', repo: 'IconsHub', branch: 'main', message: 'm', files: [...Array.from({ length: 20 }, (_, i) => ({ path: `public/icon/NewCat/${i}.png`, base64: 'eA==' })), { path: 'category-titles.json', base64: 'e30K' }], fetchImpl });
  assert.equal(withMetadata.commitSha, 'commitB');
  await assert.rejects(() => publishCommit({ token: 't', owner: 'o', repo: 'r', branch: 'main', message: 'm', files: Array.from({ length: 22 }, (_, i) => ({ path: `${i}.png`, base64: 'eA==' })), fetchImpl }), /单次最多提交 21 个文件/);
});


test('publishCommitBatches：多批各自守 21 文件 / 20 删除上限，parent 链全部生成后仅一次更新分支引用', async () => {
  const calls = []; let blobSeq = 0; let treeSeq = 0; let commitSeq = 0; let refUpdates = 0;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace('/repos/gw124/IconsHub', ''); const method = init.method; const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (method === 'GET' && path === '/git/ref/heads/main') return jsonResponse({ object: { sha: 'headA' } });
    if (method === 'GET' && path === '/git/commits/headA') return jsonResponse({ tree: { sha: 'treeA' } });
    if (method === 'GET' && path === '/git/trees/treeA') return jsonResponse({ tree: [], truncated: false });
    if (method === 'POST' && path === '/git/blobs') { blobSeq += 1; return jsonResponse({ sha: `blob${blobSeq}` }, 201); }
    if (method === 'POST' && path === '/git/trees') { treeSeq += 1; return jsonResponse({ sha: `tree${treeSeq}` }, 201); }
    if (method === 'POST' && path === '/git/commits') { commitSeq += 1; return jsonResponse({ sha: `commit${commitSeq}` }, 201); }
    if (method === 'PATCH' && path === '/git/refs/heads/main') { refUpdates += 1; return jsonResponse({ object: { sha: body.sha } }); }
    return jsonResponse({ message: `unexpected ${method} ${path}` }, 500);
  };
  const batches = [
    { message: 'batch one', files: [{ path: 'a.png', base64: 'YQ==' }, { path: 'b.png', base64: 'Yg==' }], deletions: ['old.png'] },
    { message: 'batch two', files: [{ path: 'c.png', base64: 'Yw==' }], deletions: [] },
  ];
  const progress = [];
  const result = await publishCommitBatches({ token: 't', owner: 'gw124', repo: 'IconsHub', branch: 'main', batches, fetchImpl, onProgress: (e) => progress.push(e) });
  assert.equal(result.batchCount, 2); assert.equal(result.commitSha, 'commit2'); assert.equal(result.treeSha, 'tree2');
  assert.deepEqual(result.commits, [{ commitSha: 'commit1', treeSha: 'tree1', message: 'batch one' }, { commitSha: 'commit2', treeSha: 'tree2', message: 'batch two' }]);
  const trees = calls.filter((c) => c.path === '/git/trees'); const commits = calls.filter((c) => c.path === '/git/commits'); const patches = calls.filter((c) => c.method === 'PATCH');
  assert.deepEqual(trees.map((c) => c.body.base_tree), ['treeA', 'tree1'], '第二批基于第一批生成的 tree');
  assert.deepEqual(trees[0].body.tree, [{ path: 'a.png', mode: '100644', type: 'blob', sha: 'blob1' }, { path: 'b.png', mode: '100644', type: 'blob', sha: 'blob2' }, { path: 'old.png', mode: '100644', type: 'blob', sha: null }]);
  assert.deepEqual(commits.map((c) => [c.body.message, c.body.parents]), [['batch one', ['headA']], ['batch two', ['commit1']]], '提交首尾相接形成 parent 链');
  assert.equal(refUpdates, 1, '生成全部提交后只更新一次引用'); assert.equal(patches[0].body.sha, 'commit2'); assert.equal(patches[0].body.force, false);
  assert.deepEqual(progress.filter((e) => e.stage === 'blob').map((e) => [e.batch, e.batches, e.index, e.total]), [[1, 2, 1, 2], [1, 2, 2, 2], [2, 2, 1, 1]]);
  assert.equal(progress.at(-1).stage, 'done');
});

test('publishCommitBatches：拒绝空批 / 超单批上限；分支并发冲突时从最新头重建整条链', async () => {
  let fetchCount = 0;
  const noFetch = async () => { fetchCount += 1; return jsonResponse({}, 500); };
  await assert.rejects(() => publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: [], fetchImpl: noFetch }), /没有需要提交的分批内容/);
  await assert.rejects(() => publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: [{ files: [], deletions: [] }], fetchImpl: noFetch }), /第 1 批没有需要提交/);
  await assert.rejects(() => publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: [{ files: Array.from({ length: 22 }, (_, i) => ({ path: `${i}.png`, base64: 'eA==' })), deletions: [] }], fetchImpl: noFetch }), /第 1 批超过单次最多提交 21 个文件/);
  await assert.rejects(() => publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: [{ files: [], deletions: Array.from({ length: 21 }, (_, i) => `${i}.png`) }], fetchImpl: noFetch }), /第 1 批超过单次最多删除 20 个文件/);
  await assert.rejects(() => publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: [{ files: [{ path: 'a.png', base64: 'eA==' }], deletions: ['/abs.png'] }, { files: [], deletions: [] }], fetchImpl: noFetch }), /第 1 批待删除文件路径无效/);
  assert.equal(fetchCount, 0, '非法批次在访问网络前整体拒绝');

  let treeSeq = 0; let commitSeq = 0; let patches = 0; let heads = 0; const commitParents = [];
  const conflictFetch = async (url, init) => {
    const path = new URL(url).pathname.replace('/repos/o/r', ''); const method = init.method; const body = init.body ? JSON.parse(init.body) : undefined;
    if (method === 'GET' && path === '/git/ref/heads/main') { heads += 1; return jsonResponse({ object: { sha: 'headA' } }); }
    if (method === 'GET' && path === '/git/commits/headA') return jsonResponse({ tree: { sha: 'treeA' } });
    if (method === 'GET' && path === '/git/trees/treeA') return jsonResponse({ tree: [], truncated: false });
    if (method === 'POST' && path === '/git/blobs') return jsonResponse({ sha: 'blobX' }, 201);
    if (method === 'POST' && path === '/git/trees') { treeSeq += 1; return jsonResponse({ sha: `tree${treeSeq}` }, 201); }
    if (method === 'POST' && path === '/git/commits') { commitSeq += 1; commitParents.push(body.parents[0]); return jsonResponse({ sha: `commit${commitSeq}` }, 201); }
    if (method === 'PATCH' && path === '/git/refs/heads/main') { patches += 1; if (patches === 1) return jsonResponse({ message: 'Reference update failed' }, 422); return jsonResponse({ object: { sha: body.sha } }); }
    return jsonResponse({ message: `unexpected ${method} ${path}` }, 500);
  };
  const two = [{ message: 'one', files: [{ path: 'a', base64: 'eA==' }], deletions: [] }, { message: 'two', files: [{ path: 'b', base64: 'eA==' }], deletions: [] }];
  // 冲突重试会等待 700ms；只跑这一处真实等待
  const result = await publishCommitBatches({ token: 't', owner: 'o', repo: 'r', branch: 'main', batches: two, fetchImpl: conflictFetch });
  assert.equal(result.commitSha, 'commit4'); assert.equal(patches, 2); assert.equal(heads, 2, '重试从最新分支头重新开始'); assert.equal(commitSeq, 4, '冲突后重建整条两批提交链'); assert.deepEqual(commitParents, ['headA', 'commit1', 'headA', 'commit3']);
});

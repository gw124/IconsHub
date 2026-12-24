/**
 * 后台「CDN 基地址」候选地址生成器（纯函数，无 DOM / 网络依赖）。
 * 所有地址均根据当前构建仓库的 owner/repo 与 config.yml 的 deployment.branch 动态生成，
 * 在另一个仓库构建时自动使用另一个仓库坐标，不写死任何账号、仓库或分支。
 * 返回的是可直接填入 CDN 基地址的目录前缀：最终图标地址 = 基地址 + /<分类>/<文件名>。
 */
export const CDN_PRESET_BRANCH_FALLBACK = 'Web';

function normaliseBranch(branch) {
  return String(branch || '').trim().replace(/^\/+|\/+$/g, '');
}

export function buildCdnBasePresets({ owner, repo, branch } = {}) {
  const safeOwner = encodeURIComponent(String(owner || '').trim());
  const safeRepo = encodeURIComponent(String(repo || '').trim());
  const rawBranch = normaliseBranch(branch) || CDN_PRESET_BRANCH_FALLBACK;
  const safeBranch = rawBranch ? rawBranch.split('/').map((part) => encodeURIComponent(part)).join('/') : '';
  if (!safeOwner || !safeRepo || !safeBranch) throw new Error('生成 CDN 基地址需要 owner、repo 与发布分支');
  const repoPath = `${safeOwner}/${safeRepo}`;
  const branchTag = encodeURIComponent(rawBranch);
  // 只列常用且已验证的备选线路；默认 jsDelivr 已由留空自动生成，不在这里重复列出。
  return [
    {
      id: 'jsdelivr-fastly',
      vendor: 'jsDelivr Fastly',
      url: `https://fastly.jsdelivr.net/gh/${repoPath}@${branchTag}/icon`,
    },
    {
      id: 'githack',
      vendor: 'GitHack',
      url: `https://rawcdn.githack.com/${repoPath}/${safeBranch}/icon`,
    },
    {
      id: 'statically',
      vendor: 'Statically',
      url: `https://cdn.statically.io/gh/${repoPath}@${branchTag}/icon`,
    },
    {
      id: 'github-raw',
      vendor: 'GitHub Raw',
      url: `https://raw.githubusercontent.com/${repoPath}/${safeBranch}/icon`,
    },
  ];
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCdnBasePresets } from '../../admin/lib/cdn-presets.mjs';

test('后台 CDN 候选地址：多厂家可用基地址全部按当前仓库与发布分支生成，不写死账号仓库', () => {
  const current = buildCdnBasePresets({ owner: 'gw124', repo: 'IconsHub', branch: 'Web' });
  assert.deepEqual(current.map((item) => [item.vendor, item.url]), [
    ['jsDelivr', 'https://cdn.jsdelivr.net/gh/gw124/IconsHub@Web/icon'],
    ['jsDelivr', 'https://fastly.jsdelivr.net/gh/gw124/IconsHub@Web/icon'],
    ['GitHack', 'https://rawcdn.githack.com/gw124/IconsHub/Web/icon'],
    ['Statically', 'https://cdn.statically.io/gh/gw124/IconsHub@Web/icon'],
    ['GitHub', 'https://raw.githubusercontent.com/gw124/IconsHub/Web/icon'],
  ]);
  assert.ok(new Set(current.map((item) => item.vendor)).size >= 4, '至少四家不同服务');
  assert.equal(new Set(current.map((item) => item.url)).size, current.length);
  assert.ok(current.every((item) => item.url.endsWith('/icon') && item.note && item.label));
});

test('后台 CDN 候选地址：换仓库/换发布分支自动跟随；特殊名称逐段编码；缺参数拒绝', () => {
  const fork = buildCdnBasePresets({ owner: 'alice', repo: 'Fork-Icons', branch: 'gh-pages' });
  assert.ok(fork.every((item) => item.url.includes('alice/Fork-Icons') && item.url.includes('gh-pages')));
  assert.equal(JSON.stringify(fork).includes('gw124'), false);
  assert.equal(JSON.stringify(fork).includes('@Web'), false);
  const encoded = buildCdnBasePresets({ owner: 'team x', repo: 'Icons Hub', branch: 'release/icons' });
  assert.equal(encoded[0].url, 'https://cdn.jsdelivr.net/gh/team%20x/Icons%20Hub@release%2Ficons/icon');
  assert.equal(encoded[2].url, 'https://rawcdn.githack.com/team%20x/Icons%20Hub/release/icons/icon');
  assert.equal(encoded.at(-1).url, 'https://raw.githubusercontent.com/team%20x/Icons%20Hub/release/icons/icon');
  assert.ok(buildCdnBasePresets({ owner: 'a', repo: 'b', branch: '' }).every((item) => item.url.includes('@Web/') || item.url.includes('/Web/icon')));
  assert.throws(() => buildCdnBasePresets({ owner: '', repo: 'repo', branch: 'Web' }), /需要 owner、repo 与发布分支/);
  assert.throws(() => buildCdnBasePresets({ owner: 'owner', repo: ' ', branch: 'Web' }), /需要 owner、repo 与发布分支/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCdnBasePresets } from '../../admin/lib/cdn-presets.mjs';

test('后台 CDN 候选：不重复默认 jsDelivr，仅列常用备选线路且全部随当前仓库与发布分支生成', () => {
  const current = buildCdnBasePresets({ owner: 'gw124', repo: 'IconsHub', branch: 'Web' });
  assert.deepEqual(current.map((item) => [item.vendor, item.url]), [
    ['jsDelivr Fastly', 'https://fastly.jsdelivr.net/gh/gw124/IconsHub@Web/icon'],
    ['GitHack', 'https://rawcdn.githack.com/gw124/IconsHub/Web/icon'],
    ['Statically', 'https://cdn.statically.io/gh/gw124/IconsHub@Web/icon'],
    ['GitHub Raw', 'https://raw.githubusercontent.com/gw124/IconsHub/Web/icon'],
  ]);
  assert.equal(current.some((item) => item.vendor === 'jsDelivr' || item.url.includes('cdn.jsdelivr.net')), false, '默认 jsDelivr 由留空自动生成，不重复列');
  assert.ok(new Set(current.map((item) => item.vendor)).size >= 4);
  assert.equal(new Set(current.map((item) => item.url)).size, current.length);
  assert.ok(current.every((item) => item.url.endsWith('/icon') && !('note' in item) && !('label' in item)), '不附带冗长说明');
});

test('后台 CDN 候选：换仓库/换发布分支自动跟随；特殊名称逐段编码；缺参数拒绝', () => {
  const fork = buildCdnBasePresets({ owner: 'alice', repo: 'Fork-Icons', branch: 'gh-pages' });
  assert.ok(fork.every((item) => item.url.includes('alice/Fork-Icons') && item.url.includes('gh-pages')));
  assert.equal(JSON.stringify(fork).includes('gw124'), false);
  assert.equal(JSON.stringify(fork).includes('@Web'), false);
  const encoded = buildCdnBasePresets({ owner: 'team x', repo: 'Icons Hub', branch: 'release/icons' });
  assert.equal(encoded[0].url, 'https://fastly.jsdelivr.net/gh/team%20x/Icons%20Hub@release%2Ficons/icon');
  assert.equal(encoded[1].url, 'https://rawcdn.githack.com/team%20x/Icons%20Hub/release/icons/icon');
  assert.equal(encoded[2].url, 'https://cdn.statically.io/gh/team%20x/Icons%20Hub@release%2Ficons/icon');
  assert.equal(encoded[3].url, 'https://raw.githubusercontent.com/team%20x/Icons%20Hub/release/icons/icon');
  assert.ok(buildCdnBasePresets({ owner: 'a', repo: 'b', branch: '' }).every((item) => item.url.includes('@Web/') || item.url.includes('/Web/icon')));
  assert.throws(() => buildCdnBasePresets({ owner: '', repo: 'repo', branch: 'Web' }), /需要 owner、repo 与发布分支/);
  assert.throws(() => buildCdnBasePresets({ owner: 'owner', repo: ' ', branch: 'Web' }), /需要 owner、repo 与发布分支/);
});

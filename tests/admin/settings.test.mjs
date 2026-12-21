import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CONFIG_FILE_PATH,
  formFromSiteConfig,
  applySiteSettings,
  parseSiteConfig,
  serializeSiteConfig,
  validateFooterLink,
  validateFaviconUrl,
  validateStartYear,
  validateCdnBaseUrl,
  validateCopyMode,
} from '../../admin/lib/settings.mjs';

import { SAMPLE_CONFIG_YAML } from '../fixtures/sample-config.mjs';

const liveConfigText = fs.readFileSync(new URL('../../config.yml', import.meta.url), 'utf8');
// 默认模板夹具：测试表单/保存逻辑不受管理员在线上修改 config.yml 的影响
const repoConfig = parseSiteConfig(SAMPLE_CONFIG_YAML);

test('config.yml 可由 YAML Core Schema 解析，未加引号的日期不会被转成 Date', () => {
  assert.equal(CONFIG_FILE_PATH, 'config.yml');
  // 真实仓库配置允许被管理员修改：只做结构冒烟检查，不锁定标题/线路/字体等可变值
  const liveConfig = parseSiteConfig(liveConfigText);
  assert.equal(typeof liveConfig.site.title, 'string');
  assert.ok(liveConfig.site.title.length > 0);
  assert.equal(typeof liveConfig.deployment.branch, 'string');
  assert.equal(typeof liveConfig.deployment.domain, 'string');
  assert.equal(repoConfig.site.title, 'Icons Hub');
  assert.equal(repoConfig.deployment.branch, 'Web');
  assert.equal(repoConfig.copyright.startDate, '2025-01-01');
  assert.equal(typeof repoConfig.copyright.startDate, 'string');
  const unquoted = parseSiteConfig('copyright:\n  startDate: 2025-01-01\n  autoRange: false\n');
  assert.equal(unquoted.copyright.startDate, '2025-01-01');
  assert.equal(unquoted.copyright.autoRange, false);
  assert.throws(() => parseSiteConfig('- just\n- a list\n'), /顶层必须是对象/);
  assert.throws(() => parseSiteConfig('a: [unterminated'), /不是合法的 YAML/);
});

test('读取现有 config.yml 为表单，得到站点信息、默认线路与页脚设置', () => {
  const form = formFromSiteConfig(repoConfig);
  assert.equal(form.title, 'Icons Hub');
  assert.equal(form.description, repoConfig.site.description);
  assert.equal(form.favicon, '');
  assert.equal(form.footer, 'ICONS.GW124.COM');
  assert.equal(form.footerLink, 'https://github.com/GWen124/IconsHub');
  assert.equal(form.startYear, '2025');
  assert.equal(form.cdnEnabled, true);
  assert.equal(form.cdnDefaultMode, 'cdn');
  assert.equal(form.cdnBaseUrl, '');
  assert.equal(form.githubEnabled, true);
  assert.deepEqual(form.footerSocial.links.map((x) => [x.name, x.enabled]), [['Github', true], ['Blog', true], ['Email', true], ['Telegram', false]]);
  assert.deepEqual(form.fonts.header, { fontA: '', fontB: 'Inter' });
  assert.throws(() => formFromSiteConfig(null), /顶层必须是对象/);
});

test('保存设置后再次读取是同一个语义对象：不会因注释 / 格式差异反复提交', () => {
  const form = formFromSiteConfig(repoConfig);
  const saved = applySiteSettings(repoConfig, form);
  // 第一次保存会补齐默认 fonts 块；deployment 与其它未知字段原样保留
  assert.deepEqual(saved.fonts.header, { fontA: '', fontB: 'Inter' });
  assert.deepEqual(saved.deployment, repoConfig.deployment);
  const text = serializeSiteConfig(saved);
  const reparsed = parseSiteConfig(text);
  assert.deepEqual(reparsed, saved);
  const secondForm = formFromSiteConfig(reparsed);
  const second = applySiteSettings(reparsed, secondForm);
  assert.equal(JSON.stringify(second), JSON.stringify(reparsed));
  assert.match(text, /footer-social:/);
  assert.match(text, /defaultMode: cdn/);
  assert.ok(text.endsWith('\n'));
});

test('修改标题、描述、页脚、版权年份、线路与 CDN 地址并按 schema 写回', () => {
  const form = formFromSiteConfig(repoConfig);
  const next = applySiteSettings(repoConfig, {
    ...form,
    title: '  我的图标库  ',
    description: ' NAS 仪表板图标 ',
    footer: ' ICON.LAB ',
    footerLink: 'https://icons.example.com',
    startYear: '2023',
    cdnDefaultMode: 'direct',
    cdnBaseUrl: 'https://cdn.example.com/icons///',
  });
  assert.equal(next.site.title, '我的图标库');
  assert.equal(next.site.description, 'NAS 仪表板图标');
  assert.equal(next.footer.websiteText, 'ICON.LAB');
  assert.equal(next.footer.websiteUrl, 'https://icons.example.com');
  assert.equal(next.copyright.startDate, '2023-01-01');
  assert.equal(next.copyright.autoRange, true, '保留原有 autoRange');
  assert.equal('enabled' in next.cdn, false, '默认启用不写冗余 enabled:true');
  assert.equal(next.cdn.defaultMode, 'direct');
  assert.equal(next.cdn.baseUrl, 'https://cdn.example.com/icons');
  // 原始对象不被修改
  assert.equal(repoConfig.site.title, 'Icons Hub');
  assert.equal(repoConfig.cdn.defaultMode, 'cdn');

  // 年份不变保留原始日期写法；留空则删除起始日期（前台从今年开始）
  assert.equal(applySiteSettings(repoConfig, { ...form, startYear: '2025' }).copyright.startDate, '2025-01-01');
  const cleared = applySiteSettings(repoConfig, { ...form, startYear: '' });
  assert.equal('startDate' in cleared.copyright, false);
  assert.equal(cleared.copyright.autoRange, true);
  // 清空自定义 CDN 地址回退自动生成；保留未知部署字段
  const auto = applySiteSettings(repoConfig, { ...form, cdnBaseUrl: '' , cdnDefaultMode: 'cdn' });
  assert.equal('baseUrl' in auto.cdn, false);
  assert.equal(auto.deployment.domain, 'icons.gw124.com');
});

test('CDN 总开关：可关闭为只允许直连并写回 enabled:false，保留 CDN 地址以便重新启用', () => {
  const form = formFromSiteConfig(repoConfig);
  const disabled = applySiteSettings(repoConfig, { ...form, cdnEnabled: false, cdnDefaultMode: 'cdn', cdnBaseUrl: 'https://cdn.example.com/icons' });
  assert.equal(disabled.cdn.enabled, false);
  assert.equal(disabled.cdn.defaultMode, 'cdn', '保存原偏好；运行时与后台表单在关闭时强制直连');
  assert.equal(disabled.cdn.baseUrl, 'https://cdn.example.com/icons');
  assert.equal(formFromSiteConfig(disabled).cdnEnabled, false);
  const text = serializeSiteConfig(disabled);
  assert.match(text, /\ncdn:\n(?:  .*\n)*  enabled: false/);
  const parsed = parseSiteConfig(text);
  assert.equal(parsed.cdn.enabled, false);
  // 重新启用
  const enabled = applySiteSettings(disabled, { ...form, cdnEnabled: true, cdnDefaultMode: 'direct', cdnBaseUrl: 'https://cdn.example.com/icons' });
  assert.equal('enabled' in enabled.cdn, false, '重新启用恢复为默认缺省'); assert.equal(enabled.cdn.defaultMode, 'direct');
  // 旧调用方没有 cdnEnabled 字段时保留已有开关，不擅自改写
  const { cdnEnabled, ...legacyForm } = form;
  assert.equal(applySiteSettings(disabled, legacyForm).cdn.enabled, false);
  assert.equal(applySiteSettings(repoConfig, legacyForm).cdn.enabled, undefined);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, cdnEnabled: 'false' }), /CDN 开关必须是布尔值/);
});

test('表单校验：空标题、控制字符、危险链接、非法年份、非法 CDN / 线路都会被拒绝', () => {
  const form = formFromSiteConfig(repoConfig);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, title: '   ' }), /网站标题不能为空/);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, title: 'x'.repeat(121) }), /不能超过 120/);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, description: 'a\u0007b' }), /非法控制字符/);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, footer: '' }), /页脚名称不能为空/);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https://user:pass@example.com']) {
    assert.throws(() => validateFooterLink(bad), /页脚链接/, bad);
  }
  assert.equal(validateFooterLink(''), '#');
  assert.equal(validateFooterLink('#top'), '#top');
  assert.equal(validateFooterLink('/icons'), '/icons');
  assert.equal(validateFooterLink('mailto:a@b.com'), 'mailto:a@b.com');
  for (const bad of ['25', '20255', 'abcd', '2025-01', '0000']) assert.throws(() => validateStartYear(bad), /版权起始年份/, bad);
  assert.equal(validateStartYear(''), '');
  assert.equal(validateStartYear('2025'), '2025');
  for (const bad of ['javascript:alert(1)', 'ftp://cdn.example.com', '//cdn.example.com', '/icon', 'https://user:pass@cdn.example.com/x', 'https://cdn.example.com/icon?x=1', 'https://cdn.example.com/icon#v2']) {
    assert.throws(() => validateCdnBaseUrl(bad), /CDN 地址/, bad);
  }
  assert.equal(validateCdnBaseUrl(' https://cdn.example.com/icon/// '), 'https://cdn.example.com/icon');
  assert.equal(validateCdnBaseUrl('https://cdn.example.com/图标 库'), 'https://cdn.example.com/%E5%9B%BE%E6%A0%87%20%E5%BA%93');
  assert.equal(validateCdnBaseUrl(''), '');
  assert.throws(() => validateCopyMode('auto'), /默认复制线路/);
  assert.equal(validateCopyMode('direct'), 'direct');
  assert.equal(validateCopyMode('github'), 'github');
  // GitHub Raw 可作为默认线路，并且关闭 CDN 时仍保留该选择
  const githubDefault = applySiteSettings(repoConfig, { ...form, cdnEnabled: false, cdnDefaultMode: 'github', cdnBaseUrl: '' });
  assert.equal(githubDefault.cdn.defaultMode, 'github'); assert.equal(githubDefault.cdn.enabled, false);
  assert.equal(formFromSiteConfig(githubDefault).cdnDefaultMode, 'github');
  // GitHub Raw 独立开关：关闭只落盘 githubRaw.enabled:false，不影响 CDN；重新启用清掉冗余字段
  const noRaw = applySiteSettings(repoConfig, { ...form, githubEnabled: false });
  assert.deepEqual(noRaw.githubRaw, { enabled: false }); assert.equal(noRaw.cdn.defaultMode, 'cdn'); assert.equal('enabled' in noRaw.cdn, false);
  assert.equal(formFromSiteConfig(noRaw).githubEnabled, false);
  const reenabled = applySiteSettings(noRaw, { ...formFromSiteConfig(noRaw), githubEnabled: true });
  assert.equal('githubRaw' in reenabled, false); assert.equal('enabled' in reenabled.cdn, false);
  const keepExtra = applySiteSettings({ ...repoConfig, githubRaw: { enabled: false, note: 'custom' } }, { ...form, githubEnabled: true });
  assert.deepEqual(keepExtra.githubRaw, { note: 'custom' });
  const { githubEnabled, ...legacyNoGithub } = form;
  assert.deepEqual(applySiteSettings(noRaw, legacyNoGithub).githubRaw, { enabled: false }, '旧调用方未提供 githubEnabled 时保留原开关');
  assert.throws(() => applySiteSettings(repoConfig, { ...form, githubEnabled: 'false' }), /GitHub Raw 开关必须是布尔值/);
  // 表单里 footerSocial / fonts 的非法值沿用它俩自己的校验错误
  assert.throws(() => applySiteSettings(repoConfig, { ...form, footerSocial: { secondLineEnabled: true, links: [{ name: 'X', url: 'javascript:1', icon: 'Link', enabled: true }] } }), /URL 只允许/);
  assert.throws(() => applySiteSettings(repoConfig, { ...form, fonts: { header: { fontA: 'x; y', fontB: 'Inter' }, cards: {}, global: {}, footer: {} } }), /字体|格式无效/);
});

test('网页标签图标（favicon）链接：支持 http(s)、协议相对与站内相对路径，拒绝脚本/数据协议、凭据与危险字符', () => {
  assert.equal(validateFaviconUrl(''), '');
  assert.equal(validateFaviconUrl('   '), '');
  assert.equal(validateFaviconUrl('https://cdn.example.com/tab.png'), 'https://cdn.example.com/tab.png');
  assert.equal(validateFaviconUrl('http://example.com/favicon.ico?v=2'), 'http://example.com/favicon.ico?v=2');
  assert.equal(validateFaviconUrl('//cdn.example.com/a.ico'), 'https://cdn.example.com/a.ico');
  assert.equal(validateFaviconUrl('https://例子.测试/图标.svg'), 'https://xn--fsqu00a.xn--0zwm56d/%E5%9B%BE%E6%A0%87.svg');
  for (const relative of ['./favicon.ico', '/assets/icon.svg', 'assets/图标库.ico', 'favicon.ico', './icons/tab.png?x=1']) {
    assert.equal(validateFaviconUrl(relative), relative, relative);
  }
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAA', 'ftp://example.com/a.ico', 'blob:https://x/y', 'https://user:pass@example.com/a.ico', '//', 'a b.png', 'a"b.ico', "a'b.ico", 'a<b.ico', 'a>b.ico', 'a`b.ico', 'a\\b.ico', '../outside.ico', 'assets/../../outside.ico', '?v=1', '#icon']) {
    assert.throws(() => validateFaviconUrl(bad), /网页标签图标/, bad);
  }
  assert.throws(() => validateFaviconUrl('https://example.com/' + 'a'.repeat(2050)), /不能超过 2048/);
});

test('favicon 设置读写：保存规范化到 site.favicon，留空删除恢复默认，旧调用未提供时保留原值', () => {
  const withIcon = { ...repoConfig, site: { ...repoConfig.site, favicon: 'https://cdn.example.com/tab.png' } };
  const form = formFromSiteConfig(withIcon);
  assert.equal(form.favicon, 'https://cdn.example.com/tab.png');
  const saved = applySiteSettings(withIcon, { ...form, favicon: ' //cdn.example.com/new.ico ' });
  assert.equal(saved.site.favicon, 'https://cdn.example.com/new.ico');
  assert.equal(saved.site.title, withIcon.site.title);
  assert.equal(saved.site.description, withIcon.site.description);
  // 留空即删除该字段，前台回退站点默认 favicon.ico
  const cleared = applySiteSettings(saved, { ...form, favicon: '   ' });
  assert.equal('favicon' in cleared.site, false);
  // 旧表单未包含 favicon 字段时不应误删已有设置
  const { favicon: omitted, ...legacyForm } = form;
  assert.equal('favicon' in applySiteSettings(withIcon, legacyForm).site, true);
  assert.equal(applySiteSettings(withIcon, legacyForm).site.favicon, 'https://cdn.example.com/tab.png');
  assert.throws(() => applySiteSettings(withIcon, { ...form, favicon: 'javascript:alert(1)' }), /网页标签图标/);
  // 手工配置了非法值时表单原样显示便于修正，构建运行配置会安全回退默认
  assert.equal(formFromSiteConfig({ ...repoConfig, site: { ...repoConfig.site, favicon: 'javascript:bad' } }).favicon, 'javascript:bad');
});

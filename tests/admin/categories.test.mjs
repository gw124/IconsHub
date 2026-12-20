import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_TITLES_PATH,
  MAX_CATEGORY_TITLE_LENGTH,
  validateCategoryTitle,
  parseCategoryTitles,
  mergeCategoryEntries,
  addCategoryEntry,
  buildCategoryTitlesObject,
  serializeCategoryTitles,
  moveCategoryEntry,
  reorderCategoryEntry,
  deriveCategoryFolderFromTitle,
  CATEGORY_VISIBILITY_PATH,
  parseCategoryVisibility,
  serializeCategoryVisibility,
  applyHiddenFlags,
} from '../../admin/lib/categories.mjs';

const SAVED = [
  { name: 'Common', title: 'Common - 常用', registered: true },
  { name: 'Empty Slot', title: 'Empty Slot - 预留', registered: true },
  { name: 'Self-Hosted Services', title: 'Self-Hosted Services - 自建服务', registered: true },
];

test('解析 category-titles.json：保持键顺序，返回已登记条目，拒绝非法 JSON / 非对象 / 非法标题', () => {
  assert.equal(CATEGORY_TITLES_PATH, 'category-titles.json');
  assert.equal(MAX_CATEGORY_TITLE_LENGTH, 120);
  const entries = parseCategoryTitles('{ "Common": "Common - 常用", "Self-Hosted Services": "Self-Hosted Services - 自建服务" }');
  assert.deepEqual(entries, [
    { name: 'Common', title: 'Common - 常用', registered: true },
    { name: 'Self-Hosted Services', title: 'Self-Hosted Services - 自建服务', registered: true },
  ]);
  assert.deepEqual(parseCategoryTitles('{}'), []);
  assert.deepEqual(parseCategoryTitles('{"  New  ": " 标题 "}'), [{ name: 'New', title: '标题', registered: true }]);
  for (const bad of ['', '{bad', '[]', '"text"', 'null']) assert.throws(() => parseCategoryTitles(bad), /category-titles\.json/, bad);
  assert.throws(() => parseCategoryTitles('{"A": 123}'), /必须是字符串/);
  assert.throws(() => parseCategoryTitles('{"A": ""}'), /显示标题不能为空/);
  assert.throws(() => parseCategoryTitles('{"A": "x\\u0007y"}'), /非法控制字符/);
  assert.throws(() => parseCategoryTitles('{".hidden": "Hidden"}'), /分类名/);
});

test('合并已登记分类与现有图标文件夹：登记顺序优先，空分类保留，未登记的现有分类追加末尾', () => {
  const actual = [{ name: 'Self-Hosted Services', count: 47 }, { name: 'New Folder', count: 2 }, { name: 'Another Actual', count: 1 }];
  const merged = mergeCategoryEntries(SAVED, actual);
  assert.deepEqual(merged, [
    { name: 'Common', title: 'Common - 常用', registered: true },
    { name: 'Empty Slot', title: 'Empty Slot - 预留', registered: true },
    { name: 'Self-Hosted Services', title: 'Self-Hosted Services - 自建服务', registered: true },
    { name: 'New Folder', title: 'New Folder', registered: false },
    { name: 'Another Actual', title: 'Another Actual', registered: false },
  ]);
  // 返回新对象，不修改草稿输入
  merged[0].title = 'changed'; assert.equal(SAVED[0].title, 'Common - 常用');
  assert.deepEqual(mergeCategoryEntries([], actual).map((x) => [x.name, x.registered]), [['Self-Hosted Services', false], ['New Folder', false], ['Another Actual', false]]);
});

test('新增分类：清理文件夹名、可带显示标题，重名/隐藏目录/非法标题被拒绝', () => {
  let draft = mergeCategoryEntries(SAVED, [{ name: 'New Folder', count: 2 }]);
  let result = addCategoryEntry(draft, '  Media / Server  ', '  Media Server - 媒体服务  ');
  assert.equal(result.registeredExisting, false);
  assert.deepEqual(result.entry, { name: 'Media _ Server', title: 'Media Server - 媒体服务', registered: true });
  assert.equal(result.entries.at(-1).name, 'Media _ Server'); assert.equal(draft.length, 4, '不修改原草稿数组');
  assert.equal(result.entries.length, 5);
  // 标题留空：新分类标题使用文件夹名
  result = addCategoryEntry(result.entries, '游戏娱乐', '   ');
  assert.deepEqual(result.entry, { name: '游戏娱乐', title: '游戏娱乐', registered: true });
  // 同名已登记分类（大小写不敏感）报错
  assert.throws(() => addCategoryEntry(result.entries, 'common', '重复'), /已存在/);
  assert.throws(() => addCategoryEntry(result.entries, 'media _ server', ''), /已存在/);
  // 同名文件夹已经存在图标但尚未登记：转为已登记，保留真实文件夹名并可设置标题
  const existing = addCategoryEntry(result.entries, 'new folder', 'New Folder - 新分类');
  assert.equal(existing.registeredExisting, true);
  assert.deepEqual(existing.entry, { name: 'New Folder', title: 'New Folder - 新分类', registered: true });
  assert.equal(existing.entries.find((x) => x.name === 'New Folder').registered, true);
  assert.equal(existing.entries.filter((x) => x.name.toLowerCase() === 'new folder').length, 1);
  // 非法输入
  assert.equal(addCategoryEntry(result.entries, ' a/b ', '').entry.name, 'a_b', '路径分隔符被清理为下划线，不能越级写目录');
  for (const bad of ['', '   ', '../evil', '.hidden', 'x'.repeat(81)]) assert.throws(() => addCategoryEntry(result.entries, bad, ''), /分类名/, bad);
  assert.throws(() => addCategoryEntry(result.entries, 'ValidName', '坏\u0007标题'), /非法控制字符/);
  assert.throws(() => addCategoryEntry(result.entries, 'ValidName', '标'.repeat(121)), /不能超过 120/);
  assert.equal(validateCategoryTitle('  标题  '), '标题');
  assert.equal(validateCategoryTitle('题'.repeat(120)).length, 120);
});

test('分类命名：空格、连字符与中文可直接使用；文件夹名与显示标题可分开设置并原样往返', () => {
  // 方式一：文件夹名直接使用带中文的完整标题（也是上传页“新建分类”未登记时的默认表现）
  let result = addCategoryEntry([], '  xxxxx - 新分类  ', '');
  assert.deepEqual(result.entry, { name: 'xxxxx - 新分类', title: 'xxxxx - 新分类', registered: true });
  assert.equal(result.registeredExisting, false);
  assert.deepEqual(parseCategoryTitles(serializeCategoryTitles(result.entries)), [{ name: 'xxxxx - 新分类', title: 'xxxxx - 新分类', registered: true }]);
  // 方式二（推荐）：短文件夹名 + 独立的中文显示标题
  result = addCategoryEntry([], 'xxxxx', 'xxxxx - 新分类');
  assert.deepEqual(result.entry, { name: 'xxxxx', title: 'xxxxx - 新分类', registered: true });
  const text = serializeCategoryTitles(result.entries);
  assert.match(text, /"xxxxx": "xxxxx - 新分类"/);
  assert.deepEqual(parseCategoryTitles(text), [{ name: 'xxxxx', title: 'xxxxx - 新分类', registered: true }]);
  // 标题允许不同字符（中文/空格/连字符等），不会改变真实文件夹键，也不会被截断
  assert.deepEqual(addCategoryEntry([], 'my-tools', '我的工具 - 新分类').entry, { name: 'my-tools', title: '我的工具 - 新分类', registered: true });
});

test('上传页新分类名称自动提取 GitHub 文件夹名：取“ - ”前的名称，保留内部连字符', () => {
  assert.equal(deriveCategoryFolderFromTitle('xxxxx - 新分类'), 'xxxxx');
  assert.equal(deriveCategoryFolderFromTitle('  Media Server - 媒体服务  '), 'Media Server');
  assert.equal(deriveCategoryFolderFromTitle('Self-Hosted Services - 自建服务'), 'Self-Hosted Services');
  assert.equal(deriveCategoryFolderFromTitle('my-tools — 我的工具'), 'my-tools');
  assert.equal(deriveCategoryFolderFromTitle('A - B - C'), 'A');
  assert.equal(deriveCategoryFolderFromTitle('xxxxx'), 'xxxxx');
  assert.equal(deriveCategoryFolderFromTitle('xxxxx-新分类'), 'xxxxx-新分类', '连字符两侧没有空格时不拆分');
  assert.equal(deriveCategoryFolderFromTitle('  xxxxx  '), 'xxxxx');
  assert.equal(deriveCategoryFolderFromTitle(''), '');
  assert.equal(deriveCategoryFolderFromTitle(null), '');
  // 提取结果可直接作为目录键并登记独立显示标题
  const folder = deriveCategoryFolderFromTitle('xxxxx - 新分类');
  const result = addCategoryEntry([], folder, 'xxxxx - 新分类');
  assert.deepEqual(result.entry, { name: 'xxxxx', title: 'xxxxx - 新分类', registered: true });
});

test('保存分类：生成有序 JSON（2 空格缩进 + 换行），所有条目登记并校验，任何非法标题整体拒绝', () => {
  const entries = [
    { name: 'Zeta', title: 'Zeta - 最后', registered: true },
    { name: 'Custom', title: '自定义分类', registered: false },
    { name: 'Alpha', title: 'Alpha - 第一', registered: true },
  ];
  const obj = buildCategoryTitlesObject(entries);
  assert.deepEqual(Object.keys(obj), ['Zeta', 'Custom', 'Alpha']);
  assert.deepEqual(obj, { Zeta: 'Zeta - 最后', Custom: '自定义分类', Alpha: 'Alpha - 第一' });
  const text = serializeCategoryTitles(entries);
  assert.ok(text.endsWith('}\n'));
  assert.match(text, /\n  "Zeta": "Zeta - 最后",\n  "Custom": "自定义分类",\n  "Alpha": "Alpha - 第一"\n}\n$/);
  assert.deepEqual(parseCategoryTitles(text).map((x) => [x.name, x.title]), [['Zeta', 'Zeta - 最后'], ['Custom', '自定义分类'], ['Alpha', 'Alpha - 第一']]);
  assert.equal(serializeCategoryTitles([]), '{}\n');
  assert.throws(() => buildCategoryTitlesObject([{ name: 'A', title: 'ok' }, { name: 'a', title: 'dup' }]), /重复/);
  assert.throws(() => buildCategoryTitlesObject([{ name: 'A', title: '   ' }]), /不能为空/);
  assert.throws(() => buildCategoryTitlesObject([{ name: 'A', title: 'bad\u0001' }]), /非法控制字符/);
  assert.throws(() => buildCategoryTitlesObject([{ name: 'A', title: 'x'.repeat(121) }]), /不能超过 120/);
  assert.throws(() => buildCategoryTitlesObject(null), /格式无效/);
});

test('手动排序：上移/下移交换，拖拽可放到目标前或后，越界与原数组保持不变', () => {
  const list = [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }];
  assert.deepEqual(moveCategoryEntry(list, 0, 1).map((x) => x.name), ['B', 'A', 'C', 'D']);
  assert.deepEqual(moveCategoryEntry(list, 3, -1).map((x) => x.name), ['A', 'B', 'D', 'C']);
  assert.equal(moveCategoryEntry(list, 0, -1), list);
  assert.equal(moveCategoryEntry(list, 3, 1), list);
  assert.deepEqual(list.map((x) => x.name), ['A', 'B', 'C', 'D']);
  assert.deepEqual(reorderCategoryEntry(list, 'D', 'A', false).map((x) => x.name), ['D', 'A', 'B', 'C']);
  assert.deepEqual(reorderCategoryEntry(list, 'A', 'C', true).map((x) => x.name), ['B', 'C', 'A', 'D']);
  assert.deepEqual(reorderCategoryEntry(list, 'B', 'D', false).map((x) => x.name), ['A', 'C', 'B', 'D']);
  assert.deepEqual(reorderCategoryEntry(list, 'D', 'A', true).map((x) => x.name), ['A', 'D', 'B', 'C']);
  assert.equal(reorderCategoryEntry(list, 'A', 'A', false), list);
  const missing = reorderCategoryEntry(list, 'X', 'A', true); assert.equal(missing, list);
  assert.deepEqual(list.map((x) => x.name), ['A', 'B', 'C', 'D']);
});


test('分类隐藏：解析/序列化 category-visibility.json，校验严格并保持顺序', () => {
  assert.equal(CATEGORY_VISIBILITY_PATH, 'category-visibility.json');
  assert.deepEqual(parseCategoryVisibility('{"hidden":[]}'), []);
  assert.deepEqual(parseCategoryVisibility('{"hidden":[" Personal Assets ","Media Server","Personal Assets"]}'), ['Personal Assets', 'Media Server']);
  for (const bad of ['', '{bad', '[]', 'null', '{}', '{"hidden":null}', '{"hidden":"A"}', '{"hidden":[123]}', '{"hidden":["  "]}']) assert.throws(() => parseCategoryVisibility(bad), /category-visibility\.json|隐藏分类名/, bad);
  assert.equal(serializeCategoryVisibility([]), '{\n  "hidden": []\n}\n');
  assert.equal(serializeCategoryVisibility(['Media Server', 'Personal Assets', 'Media Server']), '{\n  "hidden": [\n    "Media Server",\n    "Personal Assets"\n  ]\n}\n');
  assert.deepEqual(parseCategoryVisibility(serializeCategoryVisibility(['xxxxx', '中文分类'])), ['xxxxx', '中文分类']);
  assert.throws(() => serializeCategoryVisibility('A'), /格式无效/);
  assert.throws(() => serializeCategoryVisibility(['']), /不能为空/);
});

test('分类隐藏标记：按真实文件夹名附加 hidden，布尔值切换不影响标题/顺序且不修改原条目', () => {
  const entries = [{ name: 'Common', title: 'Common - 常用', registered: true }, { name: 'Secret Notes', title: 'Secret Notes - 私密', registered: true }];
  const marked = applyHiddenFlags(entries, ['Secret Notes', 'Unknown']);
  assert.deepEqual(marked, [{ name: 'Common', title: 'Common - 常用', registered: true, hidden: false }, { name: 'Secret Notes', title: 'Secret Notes - 私密', registered: true, hidden: true }]);
  assert.equal('hidden' in entries[1], false);
  // 保存标题的文件不包含 hidden 字段；隐藏单独写 category-visibility.json
  const titles = serializeCategoryTitles(marked);
  assert.equal(titles.includes('hidden'), false);
  assert.deepEqual(parseCategoryVisibility(serializeCategoryVisibility(marked.filter((e) => e.hidden).map((e) => e.name))), ['Secret Notes']);
  // 新增分类保留已有隐藏标记，新分类默认未隐藏
  const added = addCategoryEntry(marked, 'New Cat', 'New Cat - 新分类');
  assert.equal(added.entries.find((e) => e.name === 'Secret Notes').hidden, true);
  assert.equal(Boolean(added.entries.find((e) => e.name === 'New Cat').hidden), false);
});

// 任务组步骤的「往期查重」绑定：保存、存模板、套模板、执行请求都要带上。
// 运行：node --test tests/library-check.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);

function openStore(data = new Map()) {
  data.set('workbench_error_test_injected_v1', 'true');
  const context = vm.createContext({
    window: {
      localStorage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
      },
    },
    console,
  });
  for (const script of [...require('../store-scripts.cjs')]) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', script), 'utf8');
    vm.runInContext(source, context, { filename: script });
  }
  const { store } = context.window.Workbench;
  store.load();
  return { store, data };
}

test('normalizeLibraryCheck 清洗绑定：没选项目返回 null，天数默认 2、上限 14', () => {
  const { store } = openStore();
  assert.equal(store.normalizeLibraryCheck(null), null);
  assert.equal(store.normalizeLibraryCheck({ projectId: '  ', days: 3 }), null);
  same(store.normalizeLibraryCheck({ projectId: 'proj_1' }), { projectId: 'proj_1', folder: '', days: 2 });
  same(store.normalizeLibraryCheck({ projectId: 'proj_1', folder: '\\搜寻新闻\\', days: '99' }),
    { projectId: 'proj_1', folder: '搜寻新闻', days: 14 });
  same(store.normalizeLibraryCheck({ projectId: 'proj_1', folder: 'a//b', days: 0 }),
    { projectId: 'proj_1', folder: 'a/b', days: 2 });
});

test('绑定随步骤保存，并带进执行请求里的任务', () => {
  const { store } = openStore();
  const group = store.createTaskGroup({
    title: '每日新闻',
    items: [
      { id: 's1', title: '搜寻新闻', groupRefMode: 'none', categoryId: 'cat_info_research', libraryCheck: { projectId: 'proj_1', days: 3 } },
      { id: 's2', title: '改口播稿', groupRefMode: 'previous' },
    ],
  });
  const saved = store.getTaskById(group.id);
  same(saved.groupItems[0].libraryCheck, { projectId: 'proj_1', folder: '', days: 3 });
  assert.equal(saved.groupItems[1].libraryCheck, null);
  const run = store.prepareGroupExecution(saved);
  same(run.libraryCheck, { projectId: 'proj_1', folder: '', days: 3 });
  assert.equal(run.runTitle, '搜寻新闻');
});

test('存为模板组、再套用到新组，绑定保留', () => {
  const { store } = openStore();
  const tpl = store.saveGroupTemplate({
    name: '每日新闻模板',
    items: [{ id: 's1', title: '搜寻新闻', libraryCheck: { projectId: 'proj_1', folder: '搜寻新闻', days: 2 } }],
  });
  const stored = store.getGroupTemplates().find((t) => t.id === tpl.id);
  same(stored.items[0].libraryCheck, { projectId: 'proj_1', folder: '搜寻新闻', days: 2 });
  const materialized = store.materializeGroupTemplate(stored);
  same(materialized.items[0].libraryCheck, { projectId: 'proj_1', folder: '搜寻新闻', days: 2 });
  assert.notEqual(materialized.items[0].id, stored.items[0].id);
});

test('只有「信息搜集与调研」类别的步骤带查重绑定', () => {
  const { store } = openStore();
  assert.equal(store.isInfoResearchCategory('cat_info_research'), true);
  assert.equal(store.isInfoResearchCategory('cat_remotion'), false);
  assert.equal(store.isInfoResearchCategory(''), false);
  const binding = { projectId: 'proj_1', days: 2 };
  same(store.groupStepLibraryCheck({ categoryId: 'cat_info_research', libraryCheck: binding }),
    { projectId: 'proj_1', folder: '', days: 2 });
  assert.equal(store.groupStepLibraryCheck({ categoryId: 'cat_daily', libraryCheck: binding }), null);
  assert.equal(store.groupStepLibraryCheck({ categoryId: null, libraryCheck: binding }), null);

  const group = store.createTaskGroup({
    title: '配音组',
    items: [{ id: 's1', title: '配音', groupRefMode: 'none', categoryId: 'cat_daily', libraryCheck: binding }],
  });
  assert.equal(store.prepareGroupExecution(store.getTaskById(group.id)).libraryCheck, null);
});

test('用户自建的同名「信息搜集与调研」类别也算', () => {
  const data = new Map([['workbench_categories_v1', JSON.stringify([
    { id: 'cat_custom_info', name: '信息搜集与调研', color: '#d97706', createdAt: 1 },
    { id: 'cat_custom_other', name: '配图', color: '#d97706', createdAt: 2 },
  ])]]);
  const { store } = openStore(data);
  assert.equal(store.isInfoResearchCategory('cat_custom_info'), true);
  assert.equal(store.isInfoResearchCategory('cat_custom_other'), false);
});

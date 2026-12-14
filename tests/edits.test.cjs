'use strict';

// 编辑窗口共用的三方比对：只交改过的字段，两边改了同一处才问用户。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStore() {
  const data = new Map();
  const window = { localStorage: { getItem: (k) => data.get(k) || null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) } };
  const context = vm.createContext({ window, console, setTimeout, clearTimeout });
  for (const file of require('../store-scripts.cjs')) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), context, { filename: file });
  }
  window.Workbench.store.load();
  return window.Workbench.store;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

// 模拟一个窗口：打开时记下底稿，draft 随便改，save 时和最新内容比对
function open(store, kind, id) {
  const base = plain(store.getEditTarget(kind, id));
  const form = { base, initial: plain(base), draft: plain(base) };
  form.compare = (choices) => plain(store.compareEdit(kind, { base: form.base, initial: form.initial,
    draft: plain(form.draft), current: store.getEditTarget(kind, id) }, choices));
  form.refresh = () => {
    const result = form.compare();
    Object.assign(form, { base: result.base, initial: result.initial, draft: result.view });
    return result;
  };
  form.save = (choices) => {
    const result = form.compare(choices);
    assert.deepEqual(result.conflicts.map((c) => c.label), []);
    if (result.changed) assert.ok(store.saveEdit(kind, id, result.patch));
    return result;
  };
  return form;
}

const pickAll = (result, pick) => Object.fromEntries(result.conflicts.map((c) => [c.id, { pick, seen: c.seen }]));

test('员工档案：窗口开着时别处改了审批权限，保存简介不会把权限改回去', () => {
  const store = loadStore();
  const member = store.createMember({ name: '小李', type: 'ai', permissionLevel: 'full_in_sandbox', systemPrompt: '旧设定' });
  const form = open(store, 'member', member.id);
  store.updateMember(member.id, { permissionLevel: 'ask_all' });
  form.draft.bio = '新简介';
  const result = form.save();
  assert.deepEqual(Object.keys(result.patch), ['bio']);
  const saved = store.getMemberById(member.id);
  assert.deepEqual([saved.bio, saved.permissionLevel, saved.systemPrompt, saved.name], ['新简介', 'ask_all', '旧设定', '小李']);
});

test('没动过的内容跟着最新走，连续更新两次也不会误判成我改的', () => {
  const store = loadStore();
  const member = store.createMember({ name: '小李', type: 'ai', bio: 'A' });
  const form = open(store, 'member', member.id);
  form.draft.systemPrompt = '我写的';
  store.updateMember(member.id, { bio: 'B' });
  assert.deepEqual(form.refresh().updated, ['简介']);
  assert.equal(form.draft.bio, 'B');
  store.updateMember(member.id, { bio: 'C' });
  form.refresh();
  assert.deepEqual([form.draft.bio, form.draft.systemPrompt], ['C', '我写的']);
  assert.deepEqual(Object.keys(form.save().patch), ['systemPrompt']);
});

test('两边改了同一处：先问；用我的、用最新的都按选择保存；问完又变了要重新问', () => {
  for (const [pick, expected] of [['mine', '我的'], ['latest', '别处']]) {
    const store = loadStore();
    const member = store.createMember({ name: '小李', type: 'ai', bio: '旧' });
    const form = open(store, 'member', member.id);
    form.draft.bio = '我的';
    form.draft.name = '小王';
    store.updateMember(member.id, { bio: '别处' });
    form.refresh();
    assert.equal(form.draft.bio, '我的');
    const asked = form.compare();
    assert.deepEqual(asked.conflicts.map((c) => [c.label, c.mine.bio, c.latest.bio]), [['简介', '我的', '别处']]);
    form.save(pickAll(asked, pick));
    assert.deepEqual([store.getMemberById(member.id).bio, store.getMemberById(member.id).name], [expected, '小王']);
  }
  const store = loadStore();
  const member = store.createMember({ name: '小李', type: 'ai', bio: '旧' });
  const form = open(store, 'member', member.id);
  form.draft.bio = '我的';
  store.updateMember(member.id, { bio: '别处一' });
  const asked = form.compare();
  store.updateMember(member.id, { bio: '别处二' });
  assert.equal(form.compare(pickAll(asked, 'mine')).conflicts[0].latest.bio, '别处二');
});

test('模型和工作模式要一起改，不会拼出不匹配的组合', () => {
  const store = loadStore();
  const member = store.createMember({ name: '小李', type: 'ai', defaultModel: 'm1', modelMode: 'image' });
  const form = open(store, 'member', member.id);
  store.updateMember(member.id, { defaultModel: 'm2', modelMode: 'tts' });
  form.draft.modelMode = 'text';
  assert.deepEqual(form.compare().conflicts.map((c) => c.label), ['成员类型、模型和工作模式']);
  form.save(pickAll(form.compare(), 'mine'));
  const saved = store.getMemberById(member.id);
  assert.deepEqual([saved.defaultModel, saved.modelMode, saved.isImageModel], ['m1', 'text', false]);
});

function group(store) {
  return store.createTaskGroup({ title: '组', items: ['甲', '乙', '丙'].map((title) => ({ title, groupRefMode: 'none' })) });
}

const titles = (store, id) => Array.from(store.getTaskById(id).groupItems, (item) => item.title);

test('任务组：两边改不同步骤、各加一步、一边调顺序，都能合在一起', () => {
  const store = loadStore();
  const task = group(store);
  const form = open(store, 'taskGroup', task.id);
  const latest = store.getTaskById(task.id).groupItems;
  latest[1].note = '别处写的说明';
  latest.push({ title: '别处加的', groupRefMode: 'none' });
  store.updateTaskGroup(task.id, { items: latest });
  form.draft.title = '新组名';
  form.draft.items[0].note = '我写的说明';
  form.draft.items.reverse();
  form.draft.items.push({ id: 'mine', title: '我加的', groupRefMode: 'none' });
  form.save();
  assert.deepEqual(titles(store, task.id), ['丙', '别处加的', '乙', '甲', '我加的']);
  const saved = store.getTaskById(task.id);
  assert.equal(saved.title, '新组名');
  assert.deepEqual(Array.from(saved.groupItems.filter((item) => item.note), (item) => item.title + item.note), ['乙别处写的说明', '甲我写的说明']);
});

test('任务组：同一步的同一处、我移除别处改过的步骤，都要选', () => {
  const store = loadStore();
  const task = group(store);
  const form = open(store, 'taskGroup', task.id);
  store.updateTaskGroup(task.id, { items: store.getTaskById(task.id).groupItems.map((item) => ({ ...item, note: '别处' })) });
  form.draft.items[0].note = '我的';
  form.draft.items.splice(1, 1);
  const refreshed = form.refresh();
  assert.deepEqual(refreshed.conflicts.map((c) => c.label), ['步骤「甲」的正文及模板', '步骤「乙」']);
  assert.deepEqual(form.draft.items.map((item) => item.title + item.note), ['甲我的', '丙别处']);
  form.save(pickAll(form.compare(), 'mine'));
  assert.deepEqual(titles(store, task.id), ['甲', '丙']);
  assert.equal(store.getTaskById(task.id).groupItems[0].note, '我的');

  const again = open(store, 'taskGroup', task.id);
  store.updateTaskGroup(task.id, { items: store.getTaskById(task.id).groupItems.map((item) => ({ ...item, note: '又改了' })) });
  again.draft.items.splice(1, 1);
  again.save(pickAll(again.compare(), 'latest'));
  assert.deepEqual(titles(store, task.id), ['甲', '丙']);
});

test('任务组：窗口开着时步骤已执行完，执行结果保留，我对它的修改不能再保存', () => {
  const store = loadStore();
  const sides = (note) => {
    const step = (status, extra) => ({ id: 'a', title: '甲', note: '', status, ...extra });
    const other = { id: 'b', title: '乙', note: '', status: 'pending' };
    return { base: { items: [step('pending'), other] }, initial: { items: [step('pending'), other] },
      draft: { items: [step('pending', { note }), { ...other, note: '改乙' }] },
      current: { items: [step('done', { logId: 'log1' }), other] } };
  };
  const clean = plain(store.compareEdit('taskGroup', sides('')));
  assert.deepEqual([clean.conflicts.length, clean.patch.items[0].status, clean.patch.items[0].logId, clean.patch.items[1].note], [0, 'done', 'log1', '改乙']);
  const blocked = plain(store.compareEdit('taskGroup', sides('改甲')));
  assert.equal(blocked.conflicts[0].locked, '这一步已经执行完，不能再改');
  const picked = plain(store.compareEdit('taskGroup', sides('改甲'), pickAll(blocked, 'latest')));
  assert.deepEqual([picked.conflicts.length, picked.patch.items[0].note, picked.patch.items[1].note], [0, '', '改乙']);
});

test('步骤顺序两边都调了要选，选完其他修改一起保存', () => {
  for (const [pick, order] of [['mine', ['丙', '乙', '甲']], ['latest', ['乙', '甲', '丙']]]) {
    const store = loadStore();
    const task = group(store);
    const form = open(store, 'taskGroup', task.id);
    const [a, b, c] = store.getTaskById(task.id).groupItems;
    store.updateTaskGroup(task.id, { items: [b, a, c] });
    form.draft.items.reverse();
    form.draft.autoWorkflow = true;
    form.refresh();
    assert.deepEqual(form.compare().conflicts.map((conflict) => conflict.label), ['步骤顺序']);
    form.save(pickAll(form.compare(), pick));
    assert.deepEqual(titles(store, task.id), order);
    assert.equal(store.getTaskById(task.id).autoWorkflow, true);
  }
});

test('从任务详情改一步，只写这一步改过的字段；模板和模板组同样只写改过的', () => {
  const store = loadStore();
  const task = group(store);
  const step = open(store, 'groupStep', { taskId: task.id, stepId: task.groupItems[1].id });
  store.updateTaskGroup(task.id, { title: '别处改名', items: store.getTaskById(task.id).groupItems.map((item) => ({ ...item, priority: 'urgent' })) });
  step.draft.note = '我改的';
  step.save();
  const saved = store.getTaskById(task.id);
  assert.deepEqual([saved.title, saved.groupItems[1].note, saved.groupItems[1].priority], ['别处改名', '我改的', 'urgent']);

  const tpl = store.createTaskTemplate({ name: '模板', title: '标题', note: '旧' });
  const tplForm = open(store, 'taskTemplate', tpl.id);
  store.updateTaskTemplate(tpl.id, { title: '别处标题' });
  tplForm.draft.note = '新';
  tplForm.save();
  assert.deepEqual([store.getTaskTemplateById(tpl.id).title, store.getTaskTemplateById(tpl.id).note], ['别处标题', '新']);

  const groupTpl = store.saveGroupTemplate({ name: '组模板', items: [{ title: '一' }, { title: '二' }] });
  const groupForm = open(store, 'groupTemplate', groupTpl.id);
  store.saveGroupTemplate({ title: '别处组名' }, groupTpl.id);
  groupForm.draft.items[0].note = '我改的';
  groupForm.save();
  const savedTpl = store.getGroupTemplates().find((item) => item.id === groupTpl.id);
  assert.deepEqual([savedTpl.name, savedTpl.items.length, savedTpl.items[0].note], ['别处组名', 2, '我改的']);
});

test('模型配置：改接口地址不动别处填的密钥，两边各加的模型都保留', () => {
  const store = loadStore();
  store.setProviderConfig('deepseek', { apiKey: 'old', enabledModels: ['a', 'b'] });
  const form = open(store, 'providerConfig', 'deepseek');
  store.setProviderConfig('deepseek', { apiKey: 'new', enabledModels: ['a', 'b', 'c'] });
  form.draft.baseUrl = 'https://example.test/v1';
  form.draft.enabledModels = ['b', 'd'];
  form.save();
  const saved = plain(store.getProviderConfig('deepseek'));
  assert.deepEqual([saved.apiKey, saved.baseUrl, saved.enabledModels], ['new', 'https://example.test/v1', ['b', 'c', 'd']]);
});

test('任务：绑定提示词模板后正文预览载入，不算我改过；已删除的任务不能保存', () => {
  const store = loadStore();
  const task = store.createTask({ title: 'A', noteMode: 'template', promptTemplateFile: '稿子.md', note: '' });
  const form = open(store, 'task', task.id);
  form.draft.note = '载入的模板正文';
  assert.equal(form.compare().changed, false);
  store.deleteTask(task.id);
  assert.equal(store.getEditTarget('task', task.id), null);
  assert.equal(store.saveEdit('task', task.id, { title: 'B' }), null);
});

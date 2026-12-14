// 用真实 store 和同步器控制 GET / POST 返回顺序。无网络、无真实计时器。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const response = (data, status = 200) => ({ status, json: async () => data });
const snapshot = (tasks = [], extra = {}) => ({ ok: true, revision: 5, tasks, ...extra });

async function page() {
  const posts = [], conflicts = [];
  const timers = new Map();
  const window = { addEventListener() {}, localStorage: { getItem: () => '1' } };
  const api = {
    changes: () => snapshot(),
    commit: body => response({ ok: true, versions: {
      tasks: Object.fromEntries(body.tasks.map(t => [t.id, t.baseVersion + 1])),
      collections: Object.fromEntries(body.collections.map(c => [c.key, c.baseVersion + 1])),
    } }),
  };
  const context = vm.createContext({
    window, console, document: { addEventListener() {}, visibilityState: 'visible' },
    setTimeout(fn) { timers.set(fn, fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    async fetch(url, options) {
      if (url === '/api/state') return response({
        ok: true, initialized: true, tasks: [],
        collections: { workbench_error_test_injected_v1: { value: '1', version: 1 } },
      });
      if (url.startsWith('/api/state/changes?')) return response(await api.changes());
      assert.equal(url, '/api/state/commit');
      const body = JSON.parse(options.body);
      posts.push(body);
      return api.commit(body);
    },
  });
  for (const name of ['state/merge', 'state/sync', ...require('../store-scripts.cjs').map(file => file.slice(0, -3))]) {
    const file = path.join(__dirname, '../src/js', name + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }
  const { store, stateSync: sync, STATUS } = window.Workbench;
  await sync.init();
  store.load();
  sync.on('remote', change => store.applyRemoteChanges(change));
  sync.on('conflict', event => conflicts.push(event.count));
  const task = store.createTask({ title: 'A' });
  await sync.flush();
  posts.length = 0;
  const poll = () => {
    sync.pollNow();
    return [...timers.keys()].at(-1)();
  };
  return { store, sync, STATUS, task, posts, conflicts, api, poll, context };
}

test('备忘录按正文确认，旧回执不能确认后续输入，另一条已保存的备忘录不受影响', async () => {
  const { store, sync, api } = await page();
  const state = id => store.getMemoSaveStates(store.getMemos()).get(id);
  const first = store.createMemo(), second = store.createMemo();
  assert.equal(state(first.id), 'saving');
  await sync.flush();
  assert.equal(state(first.id), 'saved');
  const events = [];
  store.onMemoSync(() => events.push(state(first.id)));
  const commit = api.commit;
  let release;
  api.commit = body => new Promise(resolve => { release = () => resolve(commit(body)); });
  store.updateMemoContent(first.id, '第一版');
  const pending = sync.flush();
  assert.equal(state(first.id), 'saving');
  assert.equal(state(second.id), 'saved');
  store.updateMemoContent(first.id, '第二版');
  release();
  await pending;
  assert.equal(state(first.id), 'saving');
  api.commit = commit;
  await sync.flush();
  store.createTask({ title: '无关提交' });
  await sync.flush();
  assert.deepEqual(events, ['saving', 'saved']);
});

test('备忘录保存请求失败时等待重试，只有成功后恢复已保存', async () => {
  const { store, sync, api } = await page();
  const memo = store.createMemo();
  const events = [];
  store.onMemoSync(() => events.push(store.getMemoSaveStates(store.getMemos()).get(memo.id)));
  const commit = api.commit;
  api.commit = () => response({ ok: false }, 503);
  await sync.flush();
  api.commit = () => response({ ok: false });
  await sync.flush();
  api.commit = commit;
  await sync.flush();
  assert.deepEqual(events, ['retrying', 'retrying', 'saved']);
});

test('拉取时编辑同一任务的不同字段，合并后用新版本补存', async () => {
  const { store, task, api, sync, posts, conflicts, poll } = await page();
  api.changes = () => {
    store.updateTask(task.id, { title: task.title, note: '本地正文' });
    return snapshot([{ version: 2, data: { ...task, title: '远端标题' } }]);
  };
  await poll();
  await sync.flush();
  const [entry] = posts[0].tasks;
  assert.equal(entry.baseVersion, 2);
  assert.equal(entry.data.title, '远端标题');
  assert.equal(entry.data.note, '本地正文');
  assert.equal(store.getTaskById(task.id).note, '本地正文');
  assert.deepEqual(conflicts, []);
});

test('轮询时同字段冲突保留先保存的内容，其他任务的本地编辑仍提交', async () => {
  const { store, task, api, sync, posts, conflicts, poll } = await page();
  api.changes = () => {
    store.updateTask(task.id, { title: '本地标题' });
    store.createTask({ title: '另一项' });
    return snapshot([{ version: 2, data: { ...task, title: '先保存' } }]);
  };
  await poll();
  await sync.flush();
  assert.equal(store.getTaskById(task.id).title, '先保存');
  assert.equal(posts[0].tasks.find(t => t.data.title === '另一项').baseVersion, 0);
  assert.deepEqual(conflicts, [1]);
});

test('轮询遇到远端彻底删除，提示未保存且不会复活卡片', async () => {
  const { store, task, api, sync, posts, conflicts, poll } = await page();
  api.changes = () => {
    store.updateTask(task.id, { title: '正在改名' });
    return snapshot([], { removedTasks: [{ id: task.id, version: 2 }] });
  };
  await poll();
  await sync.flush();
  assert.equal(store.getTaskById(task.id), null);
  assert.deepEqual(posts.flatMap(post => post.tasks), []);
  assert.deepEqual(conflicts, [1]);
});

test('轮询中更新设置，按字段合并后补存', async () => {
  const { api, sync, posts, poll, conflicts } = await page();
  sync.setItem('prefs', '{"a":1,"b":1}');
  await sync.flush();
  api.changes = () => {
    sync.setItem('prefs', '{"a":2,"b":1}');
    return snapshot([], { collections: { prefs: { version: 2, value: '{"a":1,"b":2}' } } });
  };
  await poll();
  await sync.flush();
  const entry = posts.at(-1).collections.find(c => c.key === 'prefs');
  assert.equal(entry.baseVersion, 2);
  assert.deepEqual(JSON.parse(entry.value), { a: 2, b: 2 });
  assert.deepEqual(conflicts, []);
});

test('GET 在途又提交一次，等 POST 回执后再合并更新的服务端版本', async () => {
  const { store, task, api, sync, posts, conflicts, poll } = await page();
  let finish;
  const commit = api.commit;
  api.commit = body => new Promise(resolve => { finish = () => resolve(commit(body)); });
  api.changes = () => {
    const sent = store.updateTask(task.id, { title: '第一次' });
    sync.flush();
    store.updateTask(task.id, { title: '第一次', note: '第二次' });
    return snapshot([{ version: 3, data: { ...sent, title: '服务端第三版' } }]);
  };
  const pending = poll();
  await new Promise(resolve => setImmediate(resolve));
  finish();
  await pending;
  api.commit = commit;
  await sync.flush();
  const [entry] = posts.at(-1).tasks;
  assert.equal(entry.baseVersion, 3);
  assert.equal(entry.data.title, '服务端第三版');
  assert.equal(entry.data.note, '第二次');
  assert.deepEqual(conflicts, []);
});

test('写入失败后仍可拉取，保留本地内容并在恢复后重试', async () => {
  const { store, task, api, sync, posts, poll } = await page();
  store.updateTask(task.id, { title: task.title, note: '未保存' });
  const commit = api.commit;
  api.commit = () => { throw Error('模拟断线'); };
  api.changes = () => snapshot([{ version: 2, data: { ...task, priority: 'urgent' } }]);
  await poll();
  assert.equal(sync.online, false);
  api.commit = commit;
  await sync.flush();
  assert.equal(sync.online, true);
  const [entry] = posts.at(-1).tasks;
  assert.equal(entry.data.priority, 'urgent');
  assert.equal(entry.data.note, '未保存');
  assert.equal(entry.baseVersion, 2);
});

test('409 与轮询遵循相同合并规则，重复回声不再次覆盖', async () => {
  const { store, task, api, sync, posts, conflicts, poll } = await page();
  const server = { ...task, title: '服务器' };
  const commit = api.commit;
  api.commit = () => response({ conflicts: [{ kind: 'task', id: task.id, data: server, version: 2 }] }, 409);
  store.updateTask(task.id, { title: task.title, note: '编辑中' });
  await sync.flush();
  api.commit = commit;
  api.changes = () => snapshot([{ version: 2, data: server }]);
  await poll();
  assert.equal(posts.at(-1).tasks[0].baseVersion, 2);
  assert.equal(store.getTaskById(task.id).note, '编辑中');
  assert.equal(store.getTaskById(task.id).title, '服务器');
  assert.deepEqual(conflicts, []);
});

test('撤销 A 只提交 A，保留后台更新的 B 和新增的 C', async () => {
  const { store, task, api, sync, posts, poll, STATUS } = await page();
  const b = store.createTask({ title: 'B' });
  await sync.flush();
  store.moveTask(task.id, STATUS.IN_PROGRESS);
  await sync.flush();
  api.changes = () => snapshot([
    { version: 2, data: { ...b, note: '后台交付', status: STATUS.REVIEW } },
    { version: 1, data: { ...b, id: 'C', taskCode: '20261212_0000_M99', title: 'C' } },
  ], {
    taskOrder: ['C', b.id, task.id],
    collections: { workbench_member_outputs_v1: { version: 2, value: '{"writer":[{"taskId":"B"}]}' } },
  });
  await poll();
  posts.length = 0;
  assert.equal(store.undo(), true);
  await sync.flush();
  assert.equal(store.getTaskById(b.id).note, '后台交付');
  assert.equal(store.getTaskById(b.id).status, STATUS.REVIEW);
  assert.equal(store.getMemberOutputs('writer')[0].taskId, 'B');
  assert.equal(store.getTaskById('C').title, 'C');
  assert.equal(store.getTaskById(task.id).status, STATUS.TODO);
  assert.deepEqual(posts.flatMap(p => p.tasks.map(t => t.id)), [task.id]);
  assert.equal(posts[0].tasks[0].baseVersion, 2);
  assert.equal(posts[0].tasks[0].data.status, STATUS.TODO);
  assert.equal(posts[0].taskOrder, undefined);
});

test('已有新的交付或永久删除时，旧撤销不覆盖也不复活', async () => {
  for (const deleted of [false, true]) {
    const { store, task, api, sync, posts, poll, STATUS } = await page();
    store.moveTask(task.id, STATUS.IN_PROGRESS);
    await sync.flush();
    const token = store.getUndoToken();
    api.changes = () => deleted
      ? snapshot([], { removedTasks: [{ id: task.id, version: 3 }] })
      : snapshot([{ version: 3, data: { ...task, status: STATUS.REVIEW, note: '刚交付' } }]);
    await poll();
    posts.length = 0;
    assert.equal(store.undo(token), false);
    await sync.flush();
    assert.equal(store.getTaskById(task.id)?.note, deleted ? undefined : '刚交付');
    assert.deepEqual(posts.flatMap(p => p.tasks), []);
  }
});

test('旧提醒不撤销新操作，撤销流转保留之后的星标', async () => {
  const { store, task, STATUS } = await page();
  store.moveTask(task.id, STATUS.IN_PROGRESS);
  const old = store.getUndoToken();
  store.deleteTask(task.id);
  const current = store.getUndoToken();
  assert.equal(store.undo(old), false);
  assert.equal(store.getTaskById(task.id).status, STATUS.DELETED);
  store.setTaskStarred(task.id, true);
  assert.equal(store.undo(current), true);
  assert.equal(store.getTaskById(task.id).status, STATUS.IN_PROGRESS);
  assert.equal(store.getTaskById(task.id).starred, true);
  assert.equal(store.undo(current), false);
});

test('移动提醒实际点击旧按钮不会撤销新操作，新提示按钮仍有效', async () => {
  const { store, task, context, STATUS } = await page();
  const file = path.join(__dirname, '../src/js/ui/core.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const ui = context.window.Workbench.uiParts;
  context.document.createElement = () => ({
    children: [], setAttribute() {}, remove() {}, closest() { return this.parent; },
    appendChild(node) { this.children.push(node); node.parent = this; },
    addEventListener(type, handler) { this[type] = handler; },
  });
  const notices = [];
  ui.els.toastContainer = {
    querySelectorAll: () => [], insertBefore: node => notices.push(node), appendChild: node => notices.push(node),
  };
  ui.els.templateManagerBackdrop = { hidden: true };
  ui.renderAll = () => {};
  store.moveTask(task.id, STATUS.IN_PROGRESS);
  ui.showMoveNotice('A', STATUS.IN_PROGRESS, 1, { undoable: true });
  store.deleteTask(task.id);
  ui.showMoveNotice('A', STATUS.DELETED, 1, { undoable: true });
  const [first, second] = notices.map(n => n.children[1]);
  first.click();
  assert.equal(first.disabled, true);
  assert.equal(store.getTaskById(task.id).status, STATUS.DELETED);
  second.click();
  assert.equal(store.getTaskById(task.id).status, STATUS.IN_PROGRESS);
});

test('撤销新建只删除本次创建的卡片，未提交的新卡无需删除请求', async () => {
  for (const saved of [false, true]) {
    const { store, task, sync, posts } = await page();
    const b = store.createTask({ title: 'B' });
    if (saved) await sync.flush();
    posts.length = 0;
    assert.equal(store.undo(), true);
    await sync.flush();
    assert.ok(store.getTaskById(task.id));
    assert.equal(store.getTaskById(b.id), null);
    assert.deepEqual(posts.flatMap(p => p.tasks), saved ? [{ id: b.id, data: null, baseVersion: 1 }] : []);
  }
});

test('列表缺项不产生删除，明确彻底删除仍按原版号重试', async () => {
  const { store, task, sync, posts, api } = await page();
  sync.bindTasks(() => []);
  sync.saveTasks();
  await sync.flush();
  assert.deepEqual(posts.flatMap(p => p.tasks), []);
  sync.bindTasks(() => store.getTasks());
  store.deleteTask(task.id);
  await sync.flush();
  const commit = api.commit;
  api.commit = () => { throw Error('模拟断线'); };
  store.permanentlyDeleteTask(task.id);
  await sync.flush();
  assert.equal(store.undo(), false);
  api.commit = commit;
  await sync.flush();
  assert.deepEqual(posts.at(-1).tasks, [{ id: task.id, data: null, baseVersion: 2 }]);
});

test('撤销新建若遇远端更新冲突，保留先保存的任务并停止重试删除', async () => {
  const { store, task, sync, posts, api, conflicts } = await page();
  const commit = api.commit;
  api.commit = () => response({ conflicts: [{ kind: 'task', id: task.id, version: 2,
    data: { ...task, title: '新内容' } }] }, 409);
  assert.equal(store.undo(), true);
  await sync.flush();
  assert.equal(posts[0].tasks[0].data, null);
  api.commit = commit;
  await sync.flush();
  assert.ok(posts.slice(1).every(p => p.tasks.every(t => t.data !== null)));
  assert.equal(store.getTaskById(task.id).title, '新内容');
  assert.deepEqual(conflicts, [1]);
});

test('撤销验收子任务会一并还原主任务，任一目标变化则整批不撤销', async () => {
  for (const changed of [false, true]) {
    const { store, task, STATUS } = await page();
    const run = store.startTaskExecution(task.id, { executorType: 'ai' });
    const child = store.createTask({ title: '子任务', taskLevel: 'sub', parentTaskId: task.id });
    store.completeTaskExecution(task.id, run.log.id, { output: '交付' });
    const submitted = store.moveTask(child.id, STATUS.REVIEW);
    store.confirmTaskReview(child.id, submitted.updatedAt);
    const parent = store.getTaskById(task.id);
    assert.equal(parent.status, STATUS.REVIEW);
    if (changed) store.applyRemoteChanges({ tasks: [{ ...parent, note: '新进展' }] });
    assert.equal(store.undo(), !changed);
    assert.equal(store.getTaskById(task.id).status, changed ? STATUS.REVIEW : STATUS.IN_PROGRESS);
    assert.equal(store.getTaskById(child.id).status, changed ? STATUS.DONE : STATUS.REVIEW);
  }
});

test('撤销旧卡提交一并撤回本次接续的模板，保留其他卡片', async () => {
  const { store, task, STATUS } = await page();
  const t = store.createTask({ title: '日报', schedule: { type: 'recurring', frequency: 'daily', hour: 8 } });
  store.moveTask(t.id, STATUS.REVIEW);
  const tpl = store.getTaskTemplateById(store.getTaskById(t.id).sourceTemplateId);
  assert.ok(tpl?.autoRunEnabled);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskById(t.id).status, STATUS.TODO);
  assert.equal(store.getTaskTemplateById(tpl.id), null);
  assert.equal(store.getTaskById(t.id).schedule.type, 'recurring');
  assert.ok(store.getTaskById(task.id));
});

test('批量归档可整体撤销，删除备忘录的撤销不回退另一条内容', async () => {
  const { store, task, STATUS } = await page();
  const b = store.createTask({ title: 'B' });
  for (const t of [task, b]) {
    const submitted = store.moveTask(t.id, STATUS.REVIEW);
    store.confirmTaskReview(t.id, submitted.updatedAt);
  }
  assert.equal(store.archiveAllDone().archived, 2);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskById(task.id).status, STATUS.DONE);
  assert.equal(store.getTaskById(b.id).status, STATUS.DONE);
  const first = store.createMemo(), second = store.createMemo();
  store.deleteMemo(first.id);
  store.updateMemoContent(second.id, '保留');
  assert.equal(store.undo(), true);
  assert.deepEqual(Array.from(store.getMemos(), m => m.content), ['保留', '']);
});

test('人员和类别的撤销仅恢复关联任务，模板改名和删除可独立撤销', async () => {
  const { store, task } = await page();
  const member = store.createMember({ name: '同事', type: 'human' });
  const category = store.createCategory({ name: '回归' }).data;
  store.updateTask(task.id, { title: task.title, assigneeId: member.id, categoryId: category.id });
  store.deleteMember(member.id);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskById(task.id).assigneeId, member.id);
  assert.equal(store.getMemberById(member.id).name, '同事');
  store.deleteCategory(category.id);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskById(task.id).categoryId, category.id);
  const tpl = store.createTaskTemplateFromTask(task.id, '原名');
  store.updateTaskTemplate(tpl.id, { name: '新名' });
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskTemplateById(tpl.id).name, '原名');
  store.deleteTaskTemplate(tpl.id);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskTemplateById(tpl.id).name, '原名');
});

test('确认保存：失败时抛错，恢复后通过；冲突会合并并马上重交', async () => {
  const { store, task, api, sync, posts } = await page();
  const commit = api.commit;
  store.updateTask(task.id, { title: task.title, note: '本地' });
  api.commit = () => { throw Error('模拟断线'); };
  assert.equal(await sync.flush(), false);
  await assert.rejects(sync.ensureSaved(), /还没有保存/);
  api.commit = commit;
  await sync.ensureSaved();
  assert.equal(posts.at(-1).tasks[0].data.note, '本地');

  let first = true;
  store.updateTask(task.id, { title: task.title, note: '第二次' });
  api.commit = body => {
    if (!first) return commit(body);
    first = false;
    return response({ conflicts: [{ kind: 'task', id: task.id, version: 9, data: { ...store.getTaskById(task.id), note: '本地', priority: 'urgent' } }] }, 409);
  };
  await sync.ensureSaved();
  assert.equal(posts.at(-1).tasks[0].baseVersion, 9);
  assert.deepEqual([store.getTaskById(task.id).note, store.getTaskById(task.id).priority], ['第二次', 'urgent']);
});

test('立即拉取会等在途的拉取结束后再拉一次', async () => {
  const { store, task, api, sync } = await page();
  const gates = [];
  api.changes = () => new Promise(resolve => gates.push(resolve));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const old = sync.pullLatest();
  await tick();
  const fresh = sync.pullLatest();
  await tick();
  assert.equal(gates.length, 1);
  gates[0](snapshot());
  await old;
  await tick();
  assert.equal(gates.length, 2);
  gates[1](snapshot([{ version: 2, data: { ...task, title: '结算后' } }]));
  await fresh;
  assert.equal(store.getTaskById(task.id).title, '结算后');
});

// 启动后台任务：用真实的 gemini.js 走到 startJob，只模拟网络
async function startJob(change) {
  const env = await page();
  const { store, context, api } = env;
  const started = [];
  const member = store.createMember({ name: '写手', type: 'ai', defaultModel: 'gemini-4-neon', permissionLevel: 'full_in_sandbox' });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/gemini.js'), 'utf8'), context);
  const inner = context.fetch;
  context.fetch = async (url, options) => {
    if (String(url).endsWith('/api/health')) return { ok: true, json: async () => ({ backgroundJobs: true }) };
    if (String(url).endsWith('/api/agent/start')) {
      started.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ ok: true, job: { jobId: 'j' } }) };
    }
    return inner(url, options);
  };
  await env.sync.ensureSaved();
  const run = store.startTaskExecution(env.task.id, { executorType: 'ai', model: 'gemini-4-neon' });
  change(env, run);
  const result = await context.window.Workbench.agentJobs.startJob(run.task, member, {}, run.log.id)
    .then(value => ({ value }), error => ({ error }));
  return { ...env, started, run, ...result };
}

test('执行记录存好后才启动后台任务', async () => {
  const ok = await startJob(() => {});
  assert.equal(ok.error, undefined);
  assert.equal(ok.started.length, 1);
  assert.ok(ok.posts.flatMap(p => p.tasks).some(t => t.data.executionLogs.some(l => l.id === ok.run.log.id)));

  const offline = await startJob(({ api }) => { api.commit = () => { throw Error('模拟断线'); }; });
  assert.match(offline.error.message, /没有启动.*还没有保存/);
  assert.equal(offline.started.length, 0);
});

test('执行记录被别处更新取代或任务已删除时，不启动后台任务', async () => {
  for (const data of ['moved', null]) {
    const lost = await startJob(({ api, task, store }) => {
      const commit = api.commit;
      let first = true;
      api.commit = body => {
        if (!first) return commit(body);
        first = false;
        return response({ conflicts: [{ kind: 'task', id: task.id, version: 9,
          data: data && { ...task, status: 'archived', startedAt: 1 } }] }, 409);
      };
    });
    assert.equal(lost.error && lost.error.runReplaced, true);
    assert.equal(lost.started.length, 0);
  }
});

function saveForm(store, base, initial, draft) {
  const current = store.getEditTarget('task', base.id);
  const result = store.compareEdit('task', { base, initial, draft, current });
  if (result.changed) store.saveEdit('task', base.id, result.patch);
  return result;
}

test('旧表单只改备注，不能恢复另一页面已取消的定时或覆盖新标题，撤销也保留远端值', async () => {
  const {store, task, api, sync, posts, poll} = await page();
  const base = store.updateTask(task.id, {schedule: {type: 'once', runAt: Date.now() + 3600000}});
  await sync.flush();
  const form = {title: base.title, note: '', schedule: {type: 'once', runAt: base.schedule.runAt}};
  api.changes = () => snapshot([{version: 3, data: {...base, title: 'B', schedule: null}}]);
  await poll();
  const result = saveForm(store, base, form, {...form, note: '新备注'});
  assert.equal(result.conflicts.length, 0);
  await sync.ensureSaved();
  const saved = posts.at(-1).tasks[0];
  assert.equal(saved.baseVersion, 3);
  assert.equal(saved.data.title, 'B');
  assert.equal(saved.data.schedule, null);
  assert.equal(saved.data.note, '新备注');
  store.undo();
  assert.equal(store.getTaskById(task.id).title, 'B');
  assert.equal(store.getTaskById(task.id).schedule, null);
  assert.equal(store.getTaskById(task.id).note, '');
});

// 主任务与子任务的验收规则、模板和周期复制、主管评议、定时派发前的再确认
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..', 'src', 'js');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

function setup() {
  const data = new Map([['workbench_error_test_injected_v1', '1']]);
  const window = {
    Workbench: {},
    localStorage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, String(value)),
      removeItem: (key) => data.delete(key),
    },
  };
  const context = vm.createContext({ window, console });
  [...require('../store-scripts.cjs'), 'gemini.js', 'settlement.js', 'launch-gate.js'].forEach((name) => {
    vm.runInContext(read(name), context, { filename: name });
  });
  window.Workbench.store.load();
  return { wb: window.Workbench, store: window.Workbench.store, S: window.Workbench.STATUS };
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const statusOf = (store, id) => store.getTaskById(id).status;

function accept(store, S, id) {
  store.moveTask(id, S.REVIEW);
  return store.confirmTaskReview(id, store.getTaskById(id).updatedAt);
}

test('没做完就归档的子任务不算验收，移回做完或删除后主任务才继续', () => {
  const { store, S } = setup();
  const parent = store.createTask({ title: '主任务' });
  const a = store.createTask({ title: 'A', taskLevel: 'sub', parentTaskId: parent.id });
  const b = store.createTask({ title: 'B', taskLevel: 'sub', parentTaskId: parent.id });
  store.moveTask(parent.id, S.IN_PROGRESS);
  accept(store, S, a.id);
  store.moveTask(b.id, S.ARCHIVED);

  const progress = store.getParentTaskProgress(parent.id);
  assert.deepEqual([progress.completed, progress.total, progress.allDone], [1, 2, false]);
  assert.deepEqual(plain(progress.archivedUnaccepted.map((item) => item.id)), [b.id]);
  assert.equal(statusOf(store, parent.id), S.IN_PROGRESS);
  assert.match(store.getSubtaskReviewBlocker(parent.id), /还有 1 条.*1 条没做完就归档/);

  store.moveTask(a.id, S.ARCHIVED);
  assert.equal(store.getParentTaskProgress(parent.id).completed, 1, '从已完成归档仍算验收');
  store.deleteTask(b.id);
  assert.equal(statusOf(store, parent.id), S.REVIEW);
});

test('旧归档子任务没有来源记录时仍算已验收', () => {
  const { store, S } = setup();
  assert.equal(store.isTaskAccepted({ status: S.ARCHIVED }), true);
  assert.equal(store.isTaskAccepted({ status: S.ARCHIVED, archivedFromStatus: S.DONE }), true);
  assert.equal(store.isTaskAccepted({ status: S.ARCHIVED, archivedFromStatus: S.IN_PROGRESS }), false);
});

test('人工主任务要等子任务全部验收才能提交', () => {
  const { store, S } = setup();
  const parent = store.createTask({ title: '主任务' });
  const sub = store.createTask({ title: '子任务', taskLevel: 'sub', parentTaskId: parent.id });
  assert.equal(store.canSubmitTaskForReview(store.getTaskById(parent.id)), false);
  assert.equal(store.moveTask(parent.id, S.REVIEW), null);
  assert.equal(statusOf(store, parent.id), S.TODO);
  accept(store, S, sub.id);
  assert.ok(accept(store, S, parent.id));
  assert.equal(statusOf(store, parent.id), S.DONE);
});

test('子任务改挂后，新旧主任务都重算进度', () => {
  const { store, S } = setup();
  const from = store.createTask({ title: '原主任务' });
  const done = store.createTask({ title: '已做完', taskLevel: 'sub', parentTaskId: from.id });
  const moved = store.createTask({ title: '要改挂', taskLevel: 'sub', parentTaskId: from.id });
  store.moveTask(from.id, S.IN_PROGRESS);
  accept(store, S, done.id);
  const to = store.createTask({ title: '新主任务' });
  accept(store, S, to.id);

  store.updateTask(moved.id, { title: moved.title, taskLevel: 'sub', parentTaskId: to.id });
  assert.equal(statusOf(store, from.id), S.REVIEW, '原主任务剩下的子任务都已验收');
  assert.equal(statusOf(store, to.id), S.IN_PROGRESS, '已完成的新主任务重新等待');
  const events = store.getTaskById(to.id).subtaskEvents.length;
  store.updateTask(moved.id, { title: '只改标题', taskLevel: 'sub', parentTaskId: to.id });
  assert.equal(store.getTaskById(to.id).subtaskEvents.length, events, '没换主任务不重复记录');
});

test('撤销改挂时，新旧主任务一起恢复', () => {
  const { store, S } = setup();
  const from = store.createTask({ title: '原主任务' });
  const sub = store.createTask({ title: '子任务', taskLevel: 'sub', parentTaskId: from.id });
  const to = store.createTask({ title: '新主任务' });
  accept(store, S, to.id);
  const before = [from.id, sub.id, to.id].map((id) => plain(store.getTaskById(id)));
  store.updateTask(sub.id, { title: sub.title, taskLevel: 'sub', parentTaskId: to.id });
  assert.equal(statusOf(store, to.id), S.IN_PROGRESS);
  assert.equal(store.undo(), true);
  assert.deepEqual([from.id, sub.id, to.id].map((id) => plain(store.getTaskById(id))), before);
});

const SETTINGS = {
  title: '新闻', note: '正文', noteMode: 'template', promptTemplateFile: 'news.txt', priority: 'urgent',
  audioOutputMode: 'merged', remotionMode: 'briefing2', reasoningEffort: 'high', sourceFile: '结果展示/a.md',
};

function settingsOf(task) {
  return plain(Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, task[key]])));
}

test('存为模板再直接创建，设置一项不少', () => {
  const { store } = setup();
  const source = store.createTask(SETTINGS);
  const tpl = store.createTaskTemplateFromTask(source.id, '新闻模板');
  const created = store.createTask(store.getTemplateTaskInput(tpl));
  assert.equal(created.remotionMode, 'briefing2');
  assert.equal(created.promptTemplateFile, 'news.txt');
  assert.deepEqual(settingsOf(created), settingsOf(source));
  assert.match(read('ui/task-editor/create.js'), /createTask\(Workbench\.store\.getTemplateTaskInput\(tpl\)\)/);
});

test('周期任务下一期沿用全部设置', () => {
  const { store, S } = setup();
  const task = store.createTask({ ...SETTINGS, schedule: { type: 'recurring', frequency: 'daily', hour: 9, minute: 0 } });
  store.moveTask(task.id, S.REVIEW);
  const tpl = store.getTaskTemplateById(store.getTaskById(task.id).sourceTemplateId);
  const [entry] = store.prepareCycles({now: tpl.nextRunAt});
  const next = store.getTaskById(entry.taskId);
  assert.equal(next.remotionMode, 'briefing2');
  assert.deepEqual(settingsOf(next), settingsOf(task));
});

test('周期模板独立编号，单期修改不外溢，明确同步后从下期生效', () => {
  const { store, S } = setup();
  const parent = store.createTask({title: '本周主任务'});
  const tpl = store.createRecurringTemplate({ ...SETTINGS, taskLevel: 'sub', parentTaskId: parent.id,
    schedule: {type: 'recurring', frequency: 'weekly', weekday: 2, hour: 9, minute: 30} }, 37, false);
  const due = () => store.getTaskTemplateById(tpl.id).nextRunAt;
  const run = () => {
    const at = due();
    const [entry] = store.prepareCycles({now: at});
    const task = store.getTaskById(entry.taskId);
    assert.equal(task.plannedAt, at);
    assert.equal(task.schedule, null);
    assert.equal(new Date(at).getDay(), 2);
    store.moveTask(task.id, S.REVIEW);
    return task;
  };
  assert.equal(store.prepareCycles({now: due() - 1}).length, 0);
  assert.equal(store.getCycleHistory(tpl.id).length, 0);
  const a = run();
  assert.equal(a.cycleIndex, 37);
  assert.equal(a.parentTaskId, parent.id);
  store.updateTask(a.id, {title:'仅本期'});
  const b = run();
  assert.equal(b.cycleIndex, 38);
  assert.equal(b.title, SETTINGS.title);
  assert.equal(b.parentTaskId, null);
  store.syncCycleSettings(a.id);
  store.load();
  const c = run();
  assert.equal(c.title, '仅本期');
  assert.equal(c.cycleIndex, 39);
  assert.equal(c.parentTaskId, null);
  assert.equal(store.getTaskById(b.id).title, SETTINGS.title);
  store.deleteTaskTemplate(tpl.id);
  assert.equal(store.prepareCycles({now: c.plannedAt + 7 * 86400000}).length, 0);
  assert.deepEqual(plain(store.getCycleHistory(tpl.id).map(t => t.cycleIndex)), [39, 38, 37]);
});

test('旧模板默认关闭，暂停时可手动生成，恢复和重复扫描不重复生成当天期次', () => {
  const {store, S} = setup();
  const tpl = store.createTaskTemplate({title:'日报', schedule: {type:'recurring', frequency:'daily', hour:23, minute:59}});
  assert.equal(tpl.autoRunEnabled, false);
  assert.equal(store.prepareCycles({now:Date.now()}).length, 0);
  assert.ok(store.requestCycle(tpl.id));
  assert.equal(store.requestCycle(tpl.id), null);
  const [entry] = store.prepareCycles({now:Date.now()});
  store.moveTask(entry.taskId, S.REVIEW);
  const enabled = store.updateTaskTemplate(tpl.id, {autoRunEnabled:true});
  assert.ok(enabled.nextRunAt > Date.now());
  assert.notEqual(new Date(enabled.nextRunAt).toDateString(), new Date().toDateString());
  assert.equal(store.prepareCycles({now:enabled.nextRunAt-1}).length, 0);
  store.updateTaskTemplate(tpl.id, {autoRunEnabled:false});
  assert.equal(store.prepareCycles({now:enabled.nextRunAt}).length, 0);
  assert.equal(store.getCycleHistory(tpl.id).length, 1);
});

test('跨月只补当天，31 日规则在二月底执行，重新加载后仍可认领，已删除不会再派发', () => {
  const {store} = setup();
  const tpl = store.createRecurringTemplate({ title: '月报',
    schedule: {type:'recurring', frequency:'monthly', dayOfMonth:31, hour:9, minute:0} }, 1, false);
  const now = new Date(2032, 1, 29, 14).getTime();
  const [first] = store.prepareCycles({now});
  store.load();
  const [again] = store.prepareCycles({now});
  assert.equal(again.taskId, first.taskId);
  assert.equal(Number(first.slot), new Date(2032, 1, 29, 9).getTime());
  assert.equal(store.getTaskTemplateById(tpl.id).nextRunAt, new Date(2032, 2, 31, 9).getTime());
  store.deleteTask(first.taskId);
  assert.equal(store.prepareCycles({now}).length, 0);
  assert.equal(store.getCycleHistory(tpl.id).length, 1);
});

test('旧待做卡沿用原期号，提前处理后原时间不会再生成同一期，撤销可恢复', () => {
  const {store, S} = setup();
  const tomorrow = new Date(Date.now() + 86400000);
  const task = store.createTask({title: '事先建好的周报',
    schedule: {type:'recurring', frequency:'weekly', weekday:tomorrow.getDay() || 7, hour:12, minute:0}});
  store.prepareCycles({now:Date.now()});
  const current = store.getTaskById(task.id);
  const tpl = store.getTaskTemplateById(current.sourceTemplateId);
  assert.equal(tpl.reservedTaskId, task.id);
  assert.equal(current.schedule, null);
  store.deleteTask(task.id);
  assert.equal(store.getTaskTemplateById(tpl.id).reservedTaskId, null);
  assert.equal(store.undo(), true);
  assert.equal(store.getTaskTemplateById(tpl.id).reservedTaskId, task.id);
  store.moveTask(task.id, S.REVIEW);
  assert.equal(store.prepareCycles({now:tpl.nextRunAt}).length, 0);
  const [entry] = store.prepareCycles({now:store.getTaskTemplateById(tpl.id).nextRunAt});
  assert.equal(store.getTaskById(entry.taskId).cycleIndex, 2);
});

test('执行报错不会挡住下期，重试仍在原卡，手工套用只建独立事项', () => {
  const {store} = setup();
  const tpl = store.createRecurringTemplate({title:'每日整理',
    schedule:{type:'recurring', frequency:'daily', hour:9, minute:0}}, 1, true);
  const [entry] = store.prepareCycles({now:Date.now()});
  const first = store.getTaskById(entry.taskId);
  const {log} = store.startTaskExecution(first.id, {executorType:'ai'});
  store.failTaskExecution(first.id, log.id, '服务暂时不可用');
  const next = store.getTaskTemplateById(tpl.id).nextRunAt;
  const [second] = store.prepareCycles({now:next});
  assert.equal(store.getTaskById(second.taskId).cycleIndex, 2);
  const retried = store.startTaskExecution(first.id, {executorType:'ai', errorRetry:true});
  assert.ok(retried);
  assert.equal(store.startTaskExecution(second.taskId, {executorType:'ai'}), null);
  assert.equal(store.getTaskById(first.id).cycleIndex, 1);
  assert.equal(store.prepareCycles({now:next}).length, 0);
  const separate = store.createTask(store.getTemplateTaskInput(tpl));
  assert.equal(separate.schedule, null);
  assert.equal(store.getCycleHistory(tpl.id).length, 2);
  assert.equal(store.getTaskTemplates().length, 1);
});

function delegated() {
  const env = setup();
  const { store, S } = env;
  const manager = store.createMember({ name: '主管', type: 'ai', rank: 'manager', managerApprovalPermission: 'auto_approve' });
  const raw = plain(store.createTask({ title: '子任务', publisherType: 'ai', publisherId: manager.id }));
  Object.assign(raw, {
    autoDelegated: true, status: S.IN_PROGRESS,
    errorReport: { id: 'err1', status: 'open', title: '报错', source: 'runtime' },
  });
  store.applyRemoteChanges({ tasks: [raw] });
  assert.equal(store.beginSupervisorReview(raw.id, 'error', 'err1'), true);
  return { ...env, id: raw.id, review: () => store.getTaskById(raw.id).supervisorReviews[0] };
}

test('主管评议期间同步数据不会改结论，评议仍可提交', () => {
  const { store, id, review } = delegated();
  store.applyRemoteChanges({ tasks: [plain(store.getTaskById(id))] });
  assert.equal(review().decision, 'pending');
  assert.equal(store.expireSupervisorReview(id), false, '刚开始的评议不算超时');
  assert.equal(store.finishSupervisorReview(id, 'err1', 'retry', '换个写法'), 'retry');
});

test('评议页面关闭后超时转人工，迟到的结论不再生效', () => {
  const { store, id, review } = delegated();
  assert.equal(store.expireSupervisorReview(id, Date.now() + 121000), true);
  assert.equal(review().decision, 'human');
  assert.equal(store.finishSupervisorReview(id, 'err1', 'retry', '迟到'), false);
});

test('派发前按最新计划再确认一次', () => {
  const { wb, store } = setup();
  const can = wb.settlement.canDispatchSlot;
  // 2026-12-14 是周一
  const task = (schedule, fields) => ({ status: 'todo', executionLogs: [], assigneeId: 'm1',
    schedule: { type: 'recurring', frequency: 'daily', hour: 9, minute: 0, ...schedule }, ...fields });
  const slot = '2026-12-14 09:00';
  const at = new Date(2026, 11, 14, 9).getTime();
  assert.equal(can(task(), slot, 'm1'), true);
  assert.equal(can(task({}, { status: 'done', completedAt: at - 1000 }), slot, 'm1'), true);
  assert.equal(can(task({ frequency: 'weekly', weekday: 1 }), slot), true);
  assert.equal(can(task({ frequency: 'monthly', dayOfMonth: 31 }), '2026-11-30 09:00'), true);
  const refused = {
    换人: [task(), slot, 'm2'],
    取消指派: [task({}, { assigneeId: null }), slot, 'm1'],
    取消计划: [task({}, { schedule: null }), slot],
    改时间: [task({ hour: 10 }), slot],
    改星期: [task({ frequency: 'weekly', weekday: 2 }), slot],
    改日期: [task({ frequency: 'monthly', dayOfMonth: 15 }), slot],
    已派发过: [task({ lastTriggeredSlot: slot }), slot],
    已登记过: [task({}, { executionLogs: [{ scheduledSlot: slot, status: 'failed' }] }), slot],
    到点后已手动执行: [task({}, { executionLogs: [{ status: 'completed', startedAt: at + 1 }] }), slot],
    正在执行: [task({}, { executionLogs: [{ status: 'running', executorType: 'ai', startedAt: 1 }] }), slot],
    待审批: [task({}, { approval: { status: 'pending' } }), slot],
    本期已结束: [task({}, { cycleClosed: true }), slot],
    已归档: [task({}, { status: 'archived' }), slot],
  };
  Object.entries(refused).forEach(([name, args]) => assert.equal(can(...args), false, name));

  const once = { status: 'todo', executionLogs: [], schedule: { type: 'once', runAt: at } };
  assert.equal(can(once, String(at)), true);
  assert.equal(can({ ...once, schedule: { type: 'once', runAt: at + 60000 } }, String(at)), false);
  assert.equal(can({ ...once, status: 'done' }, String(at)), false);

  const live = store.createTask({ title: '定时', schedule: { type: 'once', runAt: at } });
  store.updateTask(live.id, { title: live.title, schedule: null });
  assert.equal(wb.launchGate.openRun({ kind: 'schedule', taskId: live.id, slot: String(at) }).action, 'skip');
  assert.equal(store.getTaskById(live.id).executionLogs.length, 0);
});

// 用真实的切断 / 移动处理函数，只模拟本地服务的回复
async function confirmMove(prepare, outcome, nextStatus) {
  const { wb, store, S } = setup();
  const task = store.createTask({ title: '写稿' });
  const { log } = store.startTaskExecution(task.id, { executorType: 'ai' });
  store.attachJobIdToLog(task.id, log.id, 'j', '');
  prepare(store, task.id, log.id);
  const toasts = [], sent = [], moves = [];
  const U = wb.uiParts = {
    state: {}, els: new Proxy({}, { get: (o, p) => (o[p] ??= { focus() {} }) }), runningAiTaskIds: {},
    renderAll() {}, closeTaskModal() {}, showToast: (text) => toasts.push(text), noteCardMove: (id, info) => moves.push(info.extra),
    getLatestExecution: (item) => item.executionLogs[0],
  };
  // 卡片由本地服务登记（cancellation.py 调 requestRunStop），这里照着做一遍
  wb.agentJobs = { cancelRuns: async (id, runs, options) => {
    sent.push(...runs);
    const live = outcome.status === 'cancelling';
    if (outcome.status !== 'finished') {
      store.requestRunStop(id, { mode: options.reason || '', moveTo: options.moveTo, stoppingIds: live ? [log.id] : [],
        cancelIds: live ? [] : [log.id], keepOutputIds: outcome.status === 'kept' ? [log.id] : [] });
    }
    return [{ jobId: 'j', logId: log.id, ...outcome }];
  } };
  vm.runInNewContext(read('ui/task-detail/execution.js'), { window: { Workbench: wb }, document: {}, console });
  if (nextStatus) U.handleMoveTask(task.id, nextStatus); else U.handleStopRunningTask(task.id);
  await U.confirmRunningTaskMove();
  return { wb, store, S, U, task: store.getTaskById(task.id), logId: log.id, toasts, sent, moves };
}

test('确认前后台已执行完：页面不自行判定交付，也不移动任务', async () => {
  for (const next of ['', 'todo', 'deleted']) {
    const { task, toasts, sent, S } = await confirmMove(() => {}, { status: 'finished' }, next);
    assert.equal(sent[0].unsettled, true);
    assert.equal(task.status, S.IN_PROGRESS);
    assert.equal(task.executionLogs[0].status, 'running', '等本地服务结算，页面不改执行记录');
    assert.match(toasts[0], /已经执行完/);
  }
});

test('正常切断仍记为手动切断', async () => {
  const { task, toasts } = await confirmMove(() => {}, { status: 'cancelled' });
  assert.deepEqual([task.executionLogs[0].status, task.executionLogs[0].cancelledBy], ['cancelled', 'manual_stop']);
  assert.match(toasts[0], /已手动切断/);
});

test('后台确认前只显示「切断中」：不能再执行，不能移动，确认后才算已切断', async () => {
  const { wb, store, S, U, task, logId, toasts } = await confirmMove(() => {}, { status: 'cancelling' });
  assert.deepEqual([task.executionLogs[0].status, store.isTaskStopping(task), store.canStopTaskExecution(task)], ['running', true, false]);
  assert.match(toasts[0], /正在切断/);
  assert.equal(store.startTaskExecution(task.id, { executorType: 'ai' }), null);
  U.handleMoveTask(task.id, S.TODO);
  assert.match(toasts[1], /停下后再移动/);

  wb.settlement.reconcileJob({ jobId: 'j', logId, taskId: task.id, status: 'cancelled', cancelReason: 'manual_stop' });
  const stopped = store.getTaskById(task.id);
  assert.deepEqual([stopped.status, stopped.executionLogs[0].status, stopped.executionLogs[0].cancelledBy],
    [S.IN_PROGRESS, 'cancelled', 'manual_stop']);
  assert.equal(store.isTaskStopping(stopped), false);
});

test('移动执行中的任务：后台停下后才移走；已要求切断又重启服务、丢了后台记录，都能收尾', async () => {
  for (const ending of ['cancelled', 'restart', 'lost']) {
    for (const next of ['todo', 'archived', 'deleted']) {
      const { wb, store, S, task, logId } = await confirmMove(() => {}, { status: 'cancelling' }, next);
      assert.equal(task.status, S.IN_PROGRESS);
      if (ending === 'lost') wb.settlement.reportOrphanLogs({ jobIds: [], now: Date.now() });
      else wb.settlement.reconcileJob({ jobId: 'j', logId, taskId: task.id, status: ending === 'restart' ? 'failed' : 'cancelled', error: '服务重启中断' });
      const moved = store.getTaskById(task.id);
      assert.deepEqual([moved.status, moved.executionLogs[0].status, moved.errorReport], [next, 'cancelled', null], ending);
    }
  }
});

test('切断之前其实已经做完：按正常交付结算，不移动也不残留「切断中」', async () => {
  const { wb, store, S, task, logId } = await confirmMove(() => {}, { status: 'cancelling' }, 'todo');
  wb.settlement.reconcileJob({ jobId: 'j', logId, taskId: task.id, status: 'completed', result: { text: '成品', files: ['结果展示/a.md'] } });
  const done = store.getTaskById(task.id);
  assert.deepEqual([done.status, done.executionLogs[0].status, done.executionLogs[0].stopRequest], [S.REVIEW, 'completed', undefined]);
});

test('移走质检没通过的任务：不会变成合格交付，成品仍可查看', async () => {
  const { task, sent, moves, S } = await confirmMove((store, id, logId) => {
    store.reportTaskError(id, { logId, title: '质检没通过', source: 'quality', workspaceDir: 'ws', folderName: 'run', files: ['结果展示/a.md'] });
  }, { status: 'kept' }, 'todo');
  assert.equal(sent[0].unsettled, false);
  assert.equal(task.status, S.TODO);
  assert.equal(task.errorReport, null);
  const [log] = task.executionLogs;
  assert.deepEqual([log.status, log.folderName, plain(log.files)], ['cancelled', 'run', ['结果展示/a.md']]);
  assert.match(moves[0], /文件已保留/);
});

test('手动套用模板仅带入未到的单次定时，不复制周期调度', () => {
  const { store } = setup();
  const make = (schedule) => {
    const task = store.createTask({ title: '写稿', schedule });
    return store.getTemplateTaskInput(store.createTaskTemplateFromTask(task.id, '模板')).schedule;
  };
  assert.equal(make({ type: 'once', runAt: Date.now() - 1000 }), null);
  const later = Date.now() + 3600000;
  assert.equal(make({ type: 'once', runAt: later }).runAt, later);
  assert.equal(make({ type: 'recurring', frequency: 'daily', hour: 0, minute: 0 }), null);
});

test('删除员工前统计受影响的任务', () => {
  const { store, S } = setup();
  const w = store.createMember({ name: '写手', type: 'ai' });
  const add = (extra) => store.createTask({ title: 't', assigneeId: w.id, ...extra });
  store.startTaskExecution(add().id, { executorType: 'ai' });
  add({ schedule: { type: 'once', runAt: Date.now() + 3600000 } });
  add();
  store.moveTask(add().id, S.ARCHIVED);
  const done = add();
  store.completeTaskExecution(done.id, store.startTaskExecution(done.id, { executorType: 'ai' }).log.id, { output: '成果' });
  accept(store, S, done.id);
  assert.equal(statusOf(store, done.id), S.DONE);
  add({ assigneeId: null, qualityCheck: { memberId: w.id, onFail: 'report' } });
  assert.deepEqual(plain(store.getMemberDeletionImpact(w.id)), { running: 1, scheduled: 1, open: 1, shared: 1 });
});

// 用真实的删除处理函数，只模拟本地服务的回复
test('资料没移进回收站时员工保留并显示原因，重试成功后才提示已删除', async () => {
  const { wb, store } = setup();
  const w = store.createMember({ name: '写手', type: 'ai' });
  const toasts = [], els = {};
  const U = wb.uiParts = {
    state: {}, renderAll() {}, showToast: (text) => toasts.push(text), closeMemberModal() {},
    els: new Proxy(els, { get: (o, p) => (o[p] ??= { addEventListener() {}, classList: { remove() {}, add() {} } }) }),
  };
  const code = read('ui/members/members.js').replace(/\}\)\(window\);\s*$/, 'U._open = openDeleteMemberModal; U._del = executeMemberDeletion;})(window);');
  vm.runInNewContext(code, { window: { Workbench: wb }, document: {}, console });
  const replies = [{ ok: false, offline: true }, { ok: false, offline: false, error: '文件正被打开' }, { ok: true }];
  wb.workspace = { trashMember: async (memberId, workspaceDir) => {
    const reply = replies.shift();
    if (reply.ok) store.trashMember({ memberId, workspaceDir, trashId: 'x', now: 1 });
    return reply;
  } };
  U._open(w.id);
  await U._del(true);
  assert.match(els.deleteMemberError.textContent, /没有响应/);
  await U._del(true);
  assert.match(els.deleteMemberError.textContent, /文件正被打开/);
  assert.ok(store.getMemberById(w.id));
  assert.equal(toasts.length, 0);
  await U._del(true);
  assert.equal(store.getMemberById(w.id), null);
  assert.equal(els.deleteMemberModalBackdrop.hidden, true);
  assert.match(toasts[0], /资料在回收站保留 7 天/);
  assert.equal(store.getTrashedMembers()[0].member.name, '写手');
});

test('周期卡片归档、删除、恢复的提示与计划实际状态一致', () => {
  const { wb, store, S } = setup();
  const moves = {};
  const U = wb.uiParts = {
    state: {}, els: new Proxy({}, { get: (o, p) => (o[p] ??= {}) }), runningAiTaskIds: {},
    renderAll() {}, closeTaskModal() {}, showToast() {}, getLatestExecution: (t) => (t.executionLogs || [])[0],
    noteCardMove: (id, info) => { moves[id] = info.extra; },
  };
  vm.runInNewContext(read('ui/task-detail/execution.js'), { window: { Workbench: wb }, document: {}, console });
  const move = (id, status) => { U.handleMoveTask(id, status); return moves[id]; };

  const task = store.createTask({ title: '日报', schedule: { type: 'recurring', frequency: 'daily', hour: 9, minute: 0 } });
  accept(store, S, task.id);
  const tpl = store.getTaskTemplateById(store.getTaskById(task.id).sourceTemplateId);
  const [entry] = store.prepareCycles({now: tpl.nextRunAt});
  const next = store.getTaskById(entry.taskId);
  assert.match(move(task.id, S.ARCHIVED), /下一期仍按计划执行/);
  assert.match(U.recurringNotice(store.getTaskById(task.id), 'deleted'), /下一期仍按计划执行/);

  assert.match(move(next.id, S.ARCHIVED), /下一期仍按计划执行/);
  assert.equal(store.getRecurringPlanState(store.getTaskById(task.id)), 'next');
  assert.equal(move(next.id, S.TODO), '');
  assert.match(move(next.id, S.DELETED), /只删除了本期/);
  store.updateTaskTemplate(tpl.id, {autoRunEnabled: false});
  assert.equal(U.recurringNotice(store.getTaskById(task.id), 'archived'), '');

  const plainTask = store.createTask({ title: '普通' });
  assert.equal(move(plainTask.id, S.ARCHIVED), '');
  assert.match(read('ui/board/board.js'), /recurringNotice\(Workbench\.store\.getTaskById\(t\.id\), 'archived'\)/);
});

for (const issue of ['approval', 'quality', 'cancelled']) {
  test('子任务全部通过仍须处理主任务自己的 ' + issue + '，重载也不绕过', () => {
    const {store, S} = setup();
    const parent = store.createTask({title: '主任务'});
    const child = store.createTask({title: '子任务', taskLevel: 'sub', parentTaskId: parent.id});
    const { log } = store.startTaskExecution(parent.id, {executorType: 'ai'});
    if (issue === 'approval') store.requestTaskApproval(parent.id, {logId: log.id});
    if (issue === 'quality') store.reportTaskError(parent.id, {logId: log.id, source: 'quality'});
    if (issue === 'cancelled') store.cancelTaskRuns(parent.id, [log.id]);
    accept(store, S, child.id);
    assert.equal(statusOf(store, parent.id), S.IN_PROGRESS);
    store.load();
    assert.equal(statusOf(store, parent.id), S.IN_PROGRESS);
    assert.ok(store.getReviewBlocker(parent.id));
    assert.equal(accept(store, S, parent.id), null);
  });
}

test('重做从启动时就重开主任务，交付后要重新验收子任务和主任务', () => {
  const {store, S} = setup();
  const p = store.createTask({title: '主任务'}).id;
  const c = store.createTask({title: '子任务', taskLevel: 'sub', parentTaskId: p}).id;
  accept(store, S, c);
  accept(store, S, p);
  const {log} = store.startTaskExecution(c, {executorType: 'ai', isNewRework: true});
  assert.equal(statusOf(store, p), S.IN_PROGRESS);
  store.completeTaskExecution(c, log.id, {output: '新版'});
  assert.equal(statusOf(store, p), S.IN_PROGRESS);
  accept(store, S, c);
  assert.equal(statusOf(store, p), S.REVIEW);
  assert.equal(accept(store, S, p).status, S.DONE);
});

test('归档、删除期间子任务重开，恢复时不能回到已完成', () => {
  for (const archive of [true, false]) {
    const {store, S} = setup();
    const p = store.createTask({title: '主任务'}).id;
    const c = store.createTask({title: '子任务', taskLevel: 'sub', parentTaskId: p}).id;
    accept(store, S, c);
    accept(store, S, p);
    if (archive) store.moveTask(p, S.ARCHIVED);
    else store.deleteTask(p);
    store.moveTask(c, S.TODO);
    if (archive) {
      assert.equal(store.moveTask(p, S.DONE), null);
      assert.equal(statusOf(store, p), S.ARCHIVED);
    } else {
      assert.equal(store.restoreTask(p).status, S.IN_PROGRESS);
    }
  }
});

test('周期子任务只有本期计入原主任务，下一期独立且不携带调度', () => {
  const {store, S} = setup();
  const p = store.createTask({title: '本周报告'}).id;
  const c = store.createTask({...SETTINGS, taskLevel: 'sub', parentTaskId: p,
    schedule: {type: 'recurring', frequency: 'daily', hour: 9, minute: 0}});
  store.moveTask(p, S.IN_PROGRESS);
  accept(store, S, c.id);
  const tpl = store.getTaskTemplateById(store.getTaskById(c.id).sourceTemplateId);
  const [entry] = store.prepareCycles({now: tpl.nextRunAt});
  const next = store.getTaskById(entry.taskId);
  assert.equal(next.parentTaskId, null);
  assert.equal(next.taskLevel, 'sub');
  assert.equal(next.schedule, null);
  assert.equal(tpl.schedule.hour, 9);
  assert.equal(next.remotionMode, c.remotionMode);
  assert.equal(store.getParentTaskProgress(p).total, 1);
  assert.equal(statusOf(store, p), S.REVIEW);
  store.load();
  assert.equal(store.getTaskById(next.id).parentTaskId, null);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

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
  const { store, STATUS } = context.window.Workbench;
  store.load();
  return { store, STATUS, data };
}

test('editing the task during a run keeps the delivery tied to the requirement it started with', () => {
  const { store, STATUS } = openStore();
  const task = store.createTask({ title: '11 月行业研报', note: '写 2026 年 11 月' });
  const { log } = store.startTaskExecution(task.id, { executorType: 'ai' });
  assert.ok(log.contentSignature);
  store.updateTask(task.id, { title: '12 月行业研报', note: '改写 2026 年 12 月' });
  const delivery = store.completeTaskExecution(task.id, log.id, { output: '11 月研报' });
  assert.equal(delivery.status, STATUS.REVIEW);
  assert.equal(delivery.modifiedSinceLastSuccess, true);
  assert.equal(delivery.lastCompletedSignature, log.contentSignature);
  assert.equal(delivery.executionLogs[0].requirementChangedDuringRun, true);
  assert.equal(store.hasUnmodifiedSuccessfulExecution(delivery), false);

  // 没改过要求的执行照常：交付即视为符合当前要求
  const plain = store.createTask({ title: '不改要求' });
  const run = store.startTaskExecution(plain.id, { executorType: 'ai' }).log;
  const done = store.completeTaskExecution(plain.id, run.id, { output: '成果' });
  assert.equal(done.modifiedSinceLastSuccess, false);
  assert.equal(done.executionLogs[0].requirementChangedDuringRun, undefined);
  assert.equal(store.hasUnmodifiedSuccessfulExecution(done), true);
});

test('AI delivery waits for explicit review and survives reload', () => {
  const { store, STATUS, data } = openStore();
  const task = store.createTask({ title: 'AI 交付' });
  const { log } = store.startTaskExecution(task.id, { executorType: 'ai' });
  assert.equal(store.moveTask(task.id, STATUS.REVIEW), null);
  const delivery = store.completeTaskExecution(task.id, log.id, { output: '可验收的内容' });
  assert.equal(delivery.status, STATUS.REVIEW);
  assert.equal(delivery.completedAt, null);
  assert.equal(store.archiveAllDone().total, 0);
  assert.equal(store.moveTask(task.id, STATUS.DONE), null);
  assert.equal(store.confirmTaskReview(task.id, delivery.updatedAt - 1), null);

  const reloaded = openStore(data).store;
  assert.equal(reloaded.getTaskById(task.id).status, STATUS.REVIEW);
  const confirmed = reloaded.confirmTaskReview(task.id, delivery.updatedAt);
  assert.equal(confirmed.status, STATUS.DONE);
  assert.ok(confirmed.completedAt >= delivery.updatedAt);
  assert.equal(reloaded.confirmTaskReview(task.id, delivery.updatedAt), null);
  assert.equal(reloaded.archiveAllDone().archived, 1);
});

test('group intermediate step stays in progress and the last step goes to review', () => {
  const { store, STATUS } = openStore();
  const group = store.createTaskGroup({
    title: '人工任务组',
    items: [{ title: '准备', groupRefMode: 'none' }, { title: '交付', groupRefMode: 'none' }],
  });
  const first = store.startTaskExecution(group.id, { executorType: 'human' });
  const midway = store.completeTaskExecution(group.id, first.log.id, {});
  assert.equal(midway.status, STATUS.IN_PROGRESS);
  assert.equal(midway.awaitingNextStep, true);
  const last = store.startTaskExecution(group.id, { executorType: 'human' });
  const delivery = store.completeTaskExecution(group.id, last.log.id, {});
  assert.equal(delivery.status, STATUS.REVIEW);
  assert.equal(store.confirmTaskReview(group.id, delivery.updatedAt).status, STATUS.DONE);
});

test('review confirmation does not create a duplicate recurring task', () => {
  const { store, STATUS } = openStore();
  const task = store.createTask({
    title: '周期任务', schedule: { type: 'recurring', frequency: 'daily', hour: 9, minute: 0 },
  });
  const { log } = store.startTaskExecution(task.id, { executorType: 'human' });
  const delivery = store.moveTask(task.id, STATUS.REVIEW);
  assert.equal(delivery.executionLogs.find((entry) => entry.id === log.id).status, 'completed');
  assert.equal(delivery.schedule, null);
  assert.equal(store.getTaskTemplateById(delivery.sourceTemplateId).lastCycleIndex, 1);
  assert.equal(store.getCycleHistory(delivery.sourceTemplateId).length, 1);
  assert.equal(store.getTaskTemplates().length, 1);
  assert.equal(store.confirmTaskReview(task.id, delivery.updatedAt).status, STATUS.DONE);
  assert.equal(store.getCycleHistory(delivery.sourceTemplateId).length, 1);
  assert.equal(store.getTaskTemplates().length, 1);
});

test('parent reaches review after its required child is accepted', () => {
  const { store, STATUS } = openStore();
  const parent = store.createTask({ title: '主任务' });
  const parentRun = store.startTaskExecution(parent.id, { executorType: 'ai' }).log;
  const child = store.createTask({ title: '必做子任务', taskLevel: 'sub', parentTaskId: parent.id });
  store.completeTaskExecution(parent.id, parentRun.id, { output: '主管交付' });
  assert.equal(store.getTaskById(parent.id).status, STATUS.IN_PROGRESS);
  const readyChild = store.moveTask(child.id, STATUS.REVIEW);
  assert.equal(store.getTaskById(parent.id).status, STATUS.IN_PROGRESS);
  store.confirmTaskReview(child.id, readyChild.updatedAt);
  const readyParent = store.getTaskById(parent.id);
  assert.equal(readyParent.status, STATUS.REVIEW);
  assert.equal(store.confirmTaskReview(parent.id, readyParent.updatedAt).status, STATUS.DONE);
});

test('refresh retains the log for a submission awaiting a backend response', () => {
  const { store, data } = openStore();
  const task = store.createTask({ title: '后台提交' });
  const { log } = store.startTaskExecution(task.id, { executorType: 'ai' });
  store.markBackendSubmission(task.id, log.id);
  const reloaded = openStore(data).store;
  const pending = reloaded.getTaskById(task.id).executionLogs[0];
  assert.equal(pending.status, 'running');
  assert.ok(pending.backendSubmissionAt);
  reloaded.attachJobIdToLog(task.id, log.id, 'job_fixture');
  const matched = reloaded.getTaskById(task.id).executionLogs[0];
  assert.equal(matched.jobId, 'job_fixture');
  assert.equal(matched.backendSubmissionAt, undefined);
});

test('legacy supervisor settings migrate to automatic creation and human approval', () => {
  const data = new Map([['workbench_members_v1', JSON.stringify([
    { id: 'manager', name: '历史主管', type: 'ai', rank: 'manager', publishPermission: 'ask_always' },
  ])]]);
  const { store, STATUS } = openStore(data);
  const manager = store.getMemberById('manager');
  assert.equal(manager.publishPermission, 'auto_create');
  assert.equal(manager.managerApprovalPermission, 'human_approve');
  const parent = store.createTask({ title: '历史主任务' });
  const proposals = [{ title: '子任务', note: '整理已有资料' }];
  const [child] = store.createPublishedTasksFromManager(parent.id, manager, proposals, 'legacy_test');
  assert.equal(child.status, STATUS.TODO);
  assert.equal(child.autoDelegated, false);
  assert.equal(store.createPublishedTasksFromManager(parent.id, manager, proposals, 'legacy_test').length, 0);
});

test('supervisor review claims an incident once and records the decision on its parent', () => {
  const { store } = openStore();
  const manager = store.createMember({
    name: '自动主管', type: 'ai', rank: 'manager', publishPermission: 'auto_execute',
    managerApprovalPermission: 'auto_approve',
  });
  const parent = store.createTask({ title: '需要委派的主任务' });
  const [child] = store.createPublishedTasksFromManager(parent.id, manager, [{ title: '子任务' }], 'review_test');
  assert.equal(child.autoDelegated, true);
  const pending = store.requestTaskApproval(child.id, { title: '启动前审阅', scope: '项目内' });
  const incidentId = pending.approval.id;
  assert.equal(store.beginSupervisorReview(child.id, 'approval', incidentId), true);
  assert.equal(store.beginSupervisorReview(child.id, 'approval', incidentId), false);
  assert.equal(store.finishSupervisorReview(child.id, 'old_incident', 'approve', '过时意见'), false);
  assert.equal(store.finishSupervisorReview(child.id, incidentId, 'approve', '确认说明完整'), 'approve');
  const resolved = store.resolveTaskApproval(child.id, 'approved', '确认说明完整', manager.name);
  assert.match(resolved.approval.decisionBy, /自动主管/);
  assert.ok(store.getTaskById(parent.id).subtaskEvents.some((event) => event.type === 'supervision'));
});

test('a round is a delivery cycle: retries stay in the round, delivery or rework opens the next', () => {
  const { store } = openStore();
  const task = store.createTask({ title: '编号规则' });
  const numbers = () => {
    const [latest] = store.getTaskById(task.id).executionLogs;
    return [latest.roundNumber, latest.stepNumber];
  };
  const first = store.startTaskExecution(task.id, { executorType: 'ai' }).log;
  assert.deepEqual(numbers(), [1, 1]);
  store.reportTaskError(task.id, { logId: first.id, title: '失败' });
  store.startTaskExecution(task.id, { executorType: 'ai', errorRetry: true });
  assert.deepEqual(numbers(), [1, 2]);
  const rerun = store.getTaskById(task.id).executionLogs[0];
  store.completeTaskExecution(task.id, rerun.id, { output: '交付' });
  store.startTaskExecution(task.id, { executorType: 'ai', scheduledAuto: true });
  assert.deepEqual(numbers(), [2, 1]);
  const scheduled = store.getTaskById(task.id).executionLogs[0];
  store.reportTaskError(task.id, { logId: scheduled.id, title: '失败' });
  store.startTaskExecution(task.id, { executorType: 'ai', scheduledAuto: true });
  assert.deepEqual(numbers(), [2, 2]);
  store.startTaskExecution(task.id, { executorType: 'ai', isNewRework: true, rework: { feedback: '重做' } });
  assert.deepEqual(numbers(), [3, 1]);
});

function openSync() {
  const context = vm.createContext({ window: {}, console });
  for (const file of ['state/merge.js', 'state/sync.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  }
  return context.window.Workbench.stateSync;
}

test('a save conflict merges edits to different fields of the same run log', () => {
  const sync = openSync();
  const base = { id: 't', title: '任务', executionLogs: [{ id: 'run1', status: 'running', liveStage: '' }] };
  const mine = { id: 't', title: '任务', executionLogs: [{ id: 'run1', status: 'cancelled', liveStage: '' }] };
  const theirs = { id: 't', title: '任务', executionLogs: [{ id: 'run1', status: 'running', liveStage: '生成中' }] };
  const merged = sync._merge3(base, mine, theirs);
  assert.equal(merged.conflict, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(merged.value.executionLogs[0])),
    { id: 'run1', status: 'cancelled', liveStage: '生成中' });

  const newRun = { id: 't', title: '任务', executionLogs: [{ id: 'run2', status: 'running' }, base.executionLogs[0]] };
  const order = sync._merge3(base, newRun, theirs).value.executionLogs.map((log) => log.id);
  assert.deepEqual(Array.from(order), ['run2', 'run1']);

  const renamed = { ...base, title: '本页改名' };
  const serverRenamed = { ...base, title: '其他页面改名' };
  assert.equal(sync._merge3(base, renamed, serverRenamed).conflict, true);
});

test('edits to different fields of a task both survive even though both bump updatedAt', () => {
  const sync = openSync();
  const base = { id: 't', title: '任务', note: '', priority: 'normal', updatedAt: 1 };
  const mine = { ...base, note: '本页改了正文', updatedAt: 5 };
  const theirs = { ...base, priority: 'urgent', updatedAt: 3 };
  const merged = sync._merge3(base, mine, theirs).value;
  assert.deepEqual(JSON.parse(JSON.stringify(merged)),
    { id: 't', title: '任务', note: '本页改了正文', priority: 'urgent', updatedAt: 5 });
});

test('member groups: create, move, reorder, rename, delete keeps members, and star toggles', () => {
  const { store, data } = openStore();
  const names = () => [...store.getMembers().sort(store.compareMemberOrder).map((m) => m.name)];
  const seed = store.getMembers().sort(store.compareMemberOrder);
  assert.ok(seed.length >= 2);
  assert.ok(seed.every((m) => Number.isFinite(m.sortOrder)));

  const a = store.createMemberGroup('内容组');
  assert.equal(a.ok, true);
  assert.equal(store.createMemberGroup(' 内容组 ').ok, false);
  assert.equal(store.createMemberGroup('').ok, false);
  assert.equal(store.createMemberGroup('未分组').ok, false);
  const b = store.createMemberGroup('研究组').group;

  // 放进分类后排在该分类最后；指定 before 时排在它前面
  store.placeMember(seed[0].id, a.group.id, null);
  store.placeMember(seed[1].id, a.group.id, null);
  assert.deepEqual(
    [...store.getMembers().filter((m) => store.getMemberGroupId(m) === a.group.id).sort(store.compareMemberOrder).map((m) => m.id)],
    [seed[0].id, seed[1].id],
  );
  store.placeMember(seed[1].id, a.group.id, seed[0].id);
  assert.deepEqual(
    [...store.getMembers().filter((m) => store.getMemberGroupId(m) === a.group.id).sort(store.compareMemberOrder).map((m) => m.id)],
    [seed[1].id, seed[0].id],
  );

  // 新建人员可以直接放进分类，排序号接在最后
  const created = store.createMember({ name: '新同事', type: 'human', groupId: b.id });
  assert.equal(store.getMemberGroupId(created), b.id);
  assert.equal(names().at(-1), '新同事');

  assert.equal(store.renameMemberGroup(b.id, '内容组').ok, false);
  assert.equal(store.renameMemberGroup(b.id, '研发组').group.name, '研发组');

  // 删除分类：人员留下，移到未分组
  const del = store.deleteMemberGroup(a.group.id);
  assert.equal(del.movedCount, 2);
  assert.equal(store.getMemberGroupId(store.getMemberById(seed[0].id)), null);
  assert.equal(store.getMembers().length, seed.length + 1);

  const reloaded = openStore(data).store;
  assert.deepEqual([...reloaded.getMemberGroups().map((g) => g.name)], ['研发组']);
  assert.equal(reloaded.getMemberGroupId(reloaded.getMemberById(created.id)), b.id);
  assert.deepEqual([...reloaded.getMembers().sort(reloaded.compareMemberOrder).map((m) => m.name)], names());

  // 星标：只记收藏时间，不改更新时间
  const task = reloaded.createTask({ title: '收藏测试' });
  const starred = reloaded.setTaskStarred(task.id, true);
  assert.equal(starred.starred, true);
  assert.equal(starred.updatedAt, task.updatedAt);
  assert.equal(reloaded.setTaskStarred(task.id, false).starredAt, null);
});

test('member groups can be reordered and the order survives reload', () => {
  const { store, data } = openStore();
  const ids = ['甲组', '乙组', '丙组'].map((n) => store.createMemberGroup(n).group.id);
  const order = (s) => [...s.getMemberGroups().map((g) => g.name)];
  store.reorderMemberGroup(ids[2], ids[0]);
  assert.deepEqual(order(store), ['丙组', '甲组', '乙组']);
  store.reorderMemberGroup(ids[2], null);
  assert.deepEqual(order(store), ['甲组', '乙组', '丙组']);
  store.reorderMemberGroup(ids[0], ids[0]);
  assert.deepEqual(order(store), ['乙组', '丙组', '甲组']);
  assert.equal(store.reorderMemberGroup('missing', null), null);
  assert.deepEqual(order(openStore(data).store), ['乙组', '丙组', '甲组']);
});

test('templates do not record attached files as material requirements', () => {
  const { store } = openStore();
  const attached = [{ workspaceDir: 'ws', folderName: 'old', relativePath: '结果展示/今日经济新闻20261205.docx', group: '' }];
  const tpl = store.saveGroupTemplate({
    name: '口播流程',
    items: [
      { title: '搜新闻', groupRefMode: 'none' },
      { title: '改口播稿', groupRefMode: 'previous', inputs: attached,
        requiredInputs: [{ name: '今日经济新闻20261205.docx', group: '', type: 'document' }] },
    ],
  });
  assert.equal(tpl.items[1].requiredInputs, undefined);
  assert.deepEqual([...tpl.items[1].inputs], []);

  // 旧数据里留着的素材要求不再拦执行：前序只交了 .wav 也能开跑
  const group = store.createTaskGroup({
    title: '旧模板套出来的组',
    items: [
      { title: '搜新闻', groupRefMode: 'none' },
      { title: '改口播稿', groupRefMode: 'previous', requiredInputs: [{ name: '今日经济新闻20261205.docx', group: '', type: 'document' }] },
    ],
  });
  const first = store.startTaskExecution(group.id, { executorType: 'ai' });
  store.completeTaskExecution(group.id, first.log.id, {
    output: '已交付', workspaceDir: 'ws', folderName: 'run1', files: ['结果展示/配音.wav'],
  });
  const prepared = store.prepareGroupExecution(store.getTaskById(group.id));
  assert.deepEqual([...prepared.inputs.map((ref) => ref.relativePath)], ['结果展示/配音.wav']);
  assert.equal(store.getTaskById(group.id).groupItems[1].requiredInputs, undefined);
});

test('memos can be created, edited, reordered, deleted and undone', () => {
  const { store, data } = openStore();
  const a = store.createMemo();
  const b = store.createMemo();
  assert.deepEqual([...store.getMemos().map((m) => m.id)], [b.id, a.id]);
  const edited = store.updateMemoContent(a.id, '\n  买菜清单  \n鸡蛋');
  assert.equal(store.memoTitle(edited), '买菜清单');
  assert.ok(edited.updatedAt >= a.updatedAt);
  assert.equal(store.memoTitle(store.getMemos().find((m) => m.id === b.id)), '');
  assert.equal(store.moveMemo(b.id, 1), true);
  assert.deepEqual([...store.getMemos().map((m) => m.id)], [a.id, b.id]);
  assert.equal(store.moveMemo(b.id, 1), false);
  assert.equal(store.deleteMemo(a.id).content, '\n  买菜清单  \n鸡蛋');
  assert.deepEqual([...store.getMemos().map((m) => m.id)], [b.id]);
  assert.equal(store.undo(), true);
  assert.deepEqual([...store.getMemos().map((m) => m.id)], [a.id, b.id]);
  assert.equal(openStore(data).store.getMemos().length, 2);
});

test('completion events: one per finished group step, final when the task reaches review', () => {
  const { store, STATUS, data } = openStore();
  const group = store.createTaskGroup({
    title: '提示音任务组',
    items: [{ title: '写稿', groupRefMode: 'none' }, { title: '配音', groupRefMode: 'none' }],
  });
  assert.equal(store.getCompletionEvent(store.getTaskById(group.id)), null);
  const first = store.startTaskExecution(group.id, { executorType: 'human' });
  assert.equal(store.getCompletionEvent(store.getTaskById(group.id)), null);
  store.completeTaskExecution(group.id, first.log.id, {});
  const step = store.getCompletionEvent(store.getTaskById(group.id));
  assert.equal(step.kind, 'step');
  assert.equal(step.stepNumber, 1);
  assert.equal(step.stepTotal, 2);
  assert.equal(step.stepTitle, '写稿');
  assert.equal(step.key, first.log.id + ':step');
  // 重新载入（刷新页面）后仍是同一个 key，界面据此不重复提醒
  const reloaded = openStore(data).store;
  assert.equal(reloaded.getCompletionEvent(reloaded.getTaskById(group.id)).key, step.key);

  const last = store.startTaskExecution(group.id, { executorType: 'human' });
  assert.equal(store.getCompletionEvent(store.getTaskById(group.id)), null);
  const delivery = store.completeTaskExecution(group.id, last.log.id, {});
  const final = store.getCompletionEvent(store.getTaskById(group.id));
  assert.equal(final.kind, 'final');
  assert.equal(final.isGroup, true);
  assert.equal(final.stepNumber, 2);
  assert.equal(final.key, last.log.id + ':final');
  store.confirmTaskReview(group.id, delivery.updatedAt);
  assert.equal(store.getCompletionEvent(store.getTaskById(group.id)), null);

  const task = store.createTask({ title: '单个任务' });
  const run = store.startTaskExecution(task.id, { executorType: 'ai' }).log;
  store.completeTaskExecution(task.id, run.id, { output: '交付' });
  const single = store.getCompletionEvent(store.getTaskById(task.id));
  assert.equal(single.kind, 'final');
  assert.equal(single.isGroup, false);
  assert.equal(single.taskTitle, '单个任务');
});

test('completion sound preference defaults to on and only accepts on/off', () => {
  const { store } = openStore();
  assert.equal(store.getPreferences().completionSound, 1);
  assert.equal(store.setPreferences({ completionSound: 0 }).completionSound, 0);
  assert.equal(store.setPreferences({ completionSound: 5 }).completionSound, 0);
  assert.equal(store.setPreferences({ completionSound: 1 }).completionSound, 1);
});

test('group can restart from an earlier step after an error', () => {
  const { store, STATUS } = openStore();
  const group = store.createTaskGroup({
    title: '口播稿-配音-视频',
    items: [
      { title: 'T1 写稿', groupRefMode: 'none' },
      { title: 'T2 配音', groupRefMode: 'previous' },
      { title: 'T3 视频', groupRefMode: 'previous' },
    ],
  });
  const deliver = (file) => {
    const run = store.startTaskExecution(group.id, { executorType: 'ai' });
    store.completeTaskExecution(group.id, run.log.id, {
      output: '已交付', workspaceDir: 'ws', folderName: file, files: ['结果展示/' + file],
    });
  };
  deliver('稿件.md');
  deliver('配音.wav');
  const failed = store.startTaskExecution(group.id, { executorType: 'ai' });
  store.failTaskExecution(group.id, failed.log.id, '时间轴切点识别失败');
  store.reportTaskError(group.id, { logId: failed.log.id, title: '时间轴切点识别失败', reason: '第 9 条对不上' });
  const steps = store.getTaskById(group.id).groupItems;

  assert.equal(store.rewindTaskGroup(group.id, 'missing'), null);
  const rewound = store.rewindTaskGroup(group.id, steps[1].id, '换成千问配音');
  assert.deepEqual([...rewound.groupItems.map((item) => item.status)], ['done', 'pending', 'pending']);
  assert.equal(rewound.groupItems[0].delivery.folderName, '稿件.md');
  assert.equal(rewound.groupItems[1].delivery, null);
  assert.equal(rewound.groupIndex, 1);
  assert.equal(rewound.status, STATUS.IN_PROGRESS);
  assert.equal(rewound.awaitingNextStep, true);
  assert.equal(rewound.errorReport.status, 'retried');
  assert.match(rewound.errorReport.resolutionNote, /从第 2 步「T2 配音」重新执行：换成千问配音/);

  const prepared = store.prepareGroupExecution(store.getTaskById(group.id));
  assert.deepEqual([...prepared.inputs.map((ref) => ref.relativePath)], ['结果展示/稿件.md']);
  const rerun = store.startTaskExecution(group.id, { executorType: 'ai' });
  assert.equal(rerun.log.roundNumber, failed.log.roundNumber);
  assert.equal(rerun.log.stepNumber, failed.log.stepNumber + 1);

  assert.equal(store.rewindTaskGroup(group.id, steps[0].id), null);
});

test('narration voice choice is saved per engine, toggles off and survives reload', () => {
  const { store, data } = openStore();
  assert.deepEqual({ ...store.getNarrationVoices() }, {});
  store.setNarrationVoice('gemini', 'Puck');
  store.setNarrationVoice('qwen', 'Serena');
  store.setNarrationVoice('unknown', 'X');
  assert.deepEqual({ ...openStore(data).store.getNarrationVoices() }, { gemini: 'Puck', qwen: 'Serena' });
  store.setNarrationVoice('gemini', '');
  assert.deepEqual({ ...store.getNarrationVoices() }, { qwen: 'Serena' });
});

test('group run input diff only compares with earlier runs of the same step', () => {
  const { store } = openStore();
  const group = store.createTaskGroup({
    title: '要求变化任务组',
    items: [{ title: '写稿', groupRefMode: 'none' }, { title: '配音', groupRefMode: 'none' }],
  });
  const first = store.startTaskExecution(group.id, { executorType: 'human' });
  store.completeTaskExecution(group.id, first.log.id, {});
  const second = store.startTaskExecution(group.id, { executorType: 'human' });
  // 从「写稿」进到「配音」：本来就是另一份要求，不算变化
  assert.deepEqual([...second.log.inputDiff], []);

  // 旧记录：曾拿上一步来比，历程里按同一步重算
  const task = store.getTaskById(group.id);
  const latest = task.executionLogs[0];
  latest.inputDiff = ['标题修改：「写稿」→「配音」'];
  assert.deepEqual([...store.getRunInputDiff(task, latest)], []);
  // 同一步再跑一次且改了标题，才算变化
  const retry = { ...latest, id: 'run_retry', inputSnapshot: { ...latest.inputSnapshot, title: '配音（改）' } };
  task.executionLogs.unshift(retry);
  assert.deepEqual([...store.getRunInputDiff(task, retry)], ['标题修改：「配音」→「配音（改）」']);
  // 单个任务仍按记录里存的变化显示
  assert.deepEqual([...store.getRunInputDiff({ executionLogs: [] }, { inputDiff: ['x'] })], ['x']);
});

test('briefing motion settings clamp to range, save per field and reset to template defaults', () => {
  const { store, data } = openStore();
  const fields = store.getBriefingMotionFields();
  const defaults = Object.fromEntries(fields.map((f) => [f.key, f.defaultValue]));
  assert.deepEqual({ ...store.getBriefingMotion() }, defaults);

  const saved = store.setBriefingMotion({ pace: 9, exitSec: 0.33, sfx: false, sfxVolume: 'x', playbackSpeed: 1.52, unknown: 1 });
  assert.equal(saved.pace, 2.5);
  assert.equal(saved.exitSec, 0.35);
  assert.equal(saved.sfx, false);
  assert.equal(saved.sfxVolume, 35);
  assert.equal(saved.playbackSpeed, 1.5);
  assert.equal(saved.unknown, undefined);
  assert.equal(openStore(data).store.getBriefingMotion().pace, 2.5);
  assert.equal(openStore(data).store.getBriefingMotion().playbackSpeed, 1.5);
  assert.equal(store.setBriefingMotion({ playbackSpeed: 9 }).playbackSpeed, 2.5);
  assert.equal(store.setBriefingMotion({ playbackSpeed: 0.1 }).playbackSpeed, 0.5);
  assert.deepEqual({ ...store.resetBriefingMotion() }, defaults);
  assert.equal(store.getBriefingMotion().playbackSpeed, 1.25);

  // 默认值必须和视频模板 theme.ts 里的 MOTION 一致（scope 不为空的是配音/后处理参数）
  const theme = fs.readFileSync(path.join(__dirname, '..', 'remotion_studio', 'src', 'newsbrief', 'theme.ts'), 'utf8');
  const motionBlock = theme.slice(theme.indexOf('export const MOTION'));
  for (const field of fields.filter((f) => !f.scope)) {
    const match = motionBlock.match(new RegExp('\\n\\s*' + field.key + ':\\s*([^,]+),'));
    assert.ok(match, 'theme.ts 缺少 MOTION.' + field.key);
    const value = field.type === 'toggle' ? match[1].trim() === 'true' : Number(match[1]);
    assert.equal(value, field.defaultValue, 'MOTION.' + field.key);
  }
});

test('briefing font sizes save per field, clamp and match the template TYPE defaults and ranges', () => {
  const { store, data } = openStore();
  const fields = store.getBriefingTypeFields();
  const defaults = Object.fromEntries(fields.map((f) => [f.key, f.defaultValue]));
  assert.deepEqual({ ...store.getBriefingType() }, defaults);
  assert.equal(defaults.caption, 36);
  assert.equal(defaults.captionOffsetY, 0);

  const saved = store.setBriefingType({ caption: 99, captionOffsetY: 37, headline: 60.4, point: 'x', chartScale: 123, unknown: 1 });
  assert.equal(saved.caption, 52);
  assert.equal(saved.captionOffsetY, 38);
  assert.equal(saved.headline, 60);
  assert.equal(saved.point, 22);
  assert.equal(saved.chartScale, 125);
  assert.equal(saved.unknown, undefined);
  assert.equal(store.setBriefingType({ captionOffsetY: -99 }).captionOffsetY, -24);
  assert.equal(store.setBriefingType({ captionOffsetY: 999 }).captionOffsetY, 200);
  assert.equal(store.setBriefingType({ captionOffsetY: 0 }).captionOffsetY, 0);
  assert.equal(openStore(data).store.getBriefingType().caption, 52);
  // 和动画设置分开存，互不影响
  assert.equal(store.getBriefingMotion().pace, store.getBriefingMotionFields().find((f) => f.key === 'pace').defaultValue);
  assert.deepEqual({ ...store.resetBriefingType() }, defaults);

  // 默认值和范围必须和视频模板 theme.ts 的 TYPE / TYPE_RANGES 一致
  const theme = fs.readFileSync(path.join(__dirname, '..', 'remotion_studio', 'src', 'newsbrief', 'theme.ts'), 'utf8');
  const typeBlock = theme.slice(theme.indexOf('export const TYPE'), theme.indexOf('export type TypeSettings'));
  const rangeBlock = theme.slice(theme.indexOf('const TYPE_RANGES'), theme.indexOf('export function resolveTypeSettings'));
  for (const field of fields) {
    const match = typeBlock.match(new RegExp('\\n\\s*' + field.key + ':\\s*([^,]+),'));
    assert.ok(match, 'theme.ts 缺少 TYPE.' + field.key);
    assert.equal(Number(match[1]), field.defaultValue, 'TYPE.' + field.key);
    const range = rangeBlock.match(new RegExp('\\n\\s*' + field.key + ':\\s*\\[(-?\\d+),\\s*(-?\\d+)\\]'));
    assert.ok(range, 'theme.ts 缺少 TYPE_RANGES.' + field.key);
    assert.deepEqual([Number(range[1]), Number(range[2])], [field.min, field.max], 'TYPE_RANGES.' + field.key);
  }
});

test('reasoning levels come from each model, task wins over member, unsupported falls back', () => {
  const { store, data } = openStore();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  store.setDeepSeekConfig({ mode: 'direct', apiKey: 'k', enabledModels: ['deepseek-v4-pro'] });
  store.setProviderFetchedModels('deepseek', [
    { id: 'deepseek-v4-pro', reasoning: { levels: ['none', 'low', 'high', 'max', 'bogus'], defaultLevel: 'high' } },
  ]);
  const opts = plain(store.getReasoningOptions('deepseek-v4-pro').map((o) => o.value));
  assert.deepEqual(opts, ['', 'none', 'low', 'high', 'max']);
  assert.match(store.getReasoningOptions('deepseek-v4-pro')[0].label, /模型默认：high/);

  const ai = store.createMember({ name: '推理员工', type: 'ai', defaultModel: 'deepseek-v4-pro', reasoningEffort: 'LOW' });
  assert.equal(ai.reasoningEffort, 'low');
  const task = store.createTask({ title: '推理任务', assigneeId: ai.id, reasoningEffort: 'max' });
  assert.deepEqual(plain(store.resolveReasoning(task, ai)), { level: 'max', from: 'task', effort: 'max', modelId: 'deepseek-v4-pro' });
  // 任务选的档位当前模型没有：不用它，退回员工默认；界面保留并标明不支持
  const odd = store.updateTask(task.id, { title: '推理任务', reasoningEffort: 'xhigh' });
  assert.equal(store.resolveReasoning(odd, ai).level, 'low');
  assert.equal(store.resolveReasoning(odd, ai).from, 'member');
  assert.ok(store.getReasoningOptions('deepseek-v4-pro', 'xhigh').some((o) => o.value === 'xhigh' && o.unsupported));
  assert.equal(store.resolveReasoning({}, Object.assign({}, ai, { reasoningEffort: '' })).effort, '');

  // Gemini：按官方对照表；拉取时接口说不支持思考就不给选项
  assert.deepEqual(plain(store.getReasoningOptions('gemini-3-pro-preview').map((o) => o.value)), ['', 'low', 'high']);
  assert.ok(store.getReasoningOptions('gemini-2.5-flash').some((o) => o.value === 'budget:0' && o.label === '关闭思考'));
  store.setProviderFetchedModels('gemini', [{ id: 'gemini-3-pro-preview', thinking: false }]);
  assert.equal(store.getReasoningOptions('gemini-3-pro-preview').length, 1);
  // 通义只有开 / 关
  assert.deepEqual(plain(store.getReasoningOptions('qwen-plus').map((o) => o.value)), ['', 'off', 'on']);
  assert.equal(store.getModelReasoning('qwen3.7-max-preview'), null);

  // Antigravity：同名不同档的模型就是档位，选了就换成那一档的模型名，不另传参数
  store.setAgyCliConfig({ enabledModels: ['agy:gemini-4-neon-high'] });
  store.setProviderFetchedModels('agy_cli', ['low', 'high', 'xhigh'].map((lv) => ({ id: 'agy:gemini-4-neon-' + lv })));
  const cli = store.createMember({ name: 'CLI 员工', type: 'ai', defaultModel: 'agy:gemini-4-neon-high' });
  assert.deepEqual(plain(store.getReasoningOptions('agy:gemini-4-neon-high').map((o) => o.value)), ['', 'low', 'high', 'xhigh']);
  assert.deepEqual(plain(store.resolveReasoning({ reasoningEffort: 'xhigh' }, cli)),
    { level: 'xhigh', from: 'task', effort: '', modelId: 'agy:gemini-4-neon-xhigh' });
  assert.equal(store.resolveReasoning({}, cli).modelId, 'agy:gemini-4-neon-high');

  // 档位记录和任务设置在重新加载后仍在
  const reloaded = openStore(data).store;
  assert.equal(reloaded.getTaskById(task.id).reasoningEffort, 'xhigh');
  assert.equal(reloaded.getModelReasoning('deepseek-v4-pro').defaultLevel, 'high');
});

test('delivery contract: only valid parts are kept, empty contract leaves old signatures alone', () => {
  const { store, data } = openStore();
  const norm = store.normalizeDeliveryContract;
  const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  assert.equal(norm(null), null);
  assert.equal(norm({ format: 'bogus', minCount: 3 }), null);
  same(norm({ format: 'pptx', minCount: '1', minDurationSec: 30 }), { format: 'pptx' });
  same(norm({ format: 'video', minCount: 99, minDurationSec: '60.7', requireWebSearch: true }),
    { format: 'video', minCount: 50, minDurationSec: 60, requireWebSearch: true });
  same(norm({ requireWebSearch: true }), { requireWebSearch: true });

  const resolved = store.resolveDeliveryContract({ deliveryContract: { format: 'image', minCount: 3 } });
  assert.equal(resolved.minCount, 3);
  assert.equal(resolved.unit, '张');
  assert.ok(resolved.exts.includes('.png'));
  assert.equal(store.resolveDeliveryContract({}), null);
  assert.equal(store.describeDeliveryContract({ format: 'audio', minDurationSec: 30, requireWebSearch: true }),
    '音频 至少 1 段，每段不少于 30 秒 · 必须联网查证');

  // 不填交付要求的任务，内容签名里没有这一项（老任务不会因此被当成「改过需求」）
  const plain = store.createTask({ title: '普通任务' });
  assert.equal(plain.deliveryContract, null);
  const plainRun = store.startTaskExecution(plain.id, { executorType: 'ai' }).log;
  assert.ok(!('deliveryContract' in JSON.parse(plainRun.contentSignature)));

  // 执行中改了交付要求，算作「执行期间改过需求」
  const task = store.createTask({ title: '出 PPT', deliveryContract: { format: 'pptx', minCount: 2 } });
  same(task.deliveryContract, { format: 'pptx', minCount: 2 });
  const run = store.startTaskExecution(task.id, { executorType: 'ai' }).log;
  same(JSON.parse(run.contentSignature).deliveryContract, { format: 'pptx', minCount: 2 });
  const edited = store.updateTask(task.id, { title: '出 PPT', deliveryContract: { format: 'pdf' } });
  same(edited.deliveryContract, { format: 'pdf' });
  assert.equal(store.completeTaskExecution(task.id, run.id, { output: 'PPT' }).modifiedSinceLastSuccess, true);

  const group = store.createTaskGroup({ title: '组', items: [
    { title: 'S1', deliveryContract: { format: 'md' }, groupRefMode: 'none' },
    { title: 'S2', deliveryContract: { format: 'video', minDurationSec: 60 }, groupRefMode: 'previous' },
  ] });
  same(group.groupItems[1].deliveryContract, { format: 'video', minDurationSec: 60 });
  same(store.prepareGroupExecution(group).deliveryContract, { format: 'md' });

  const reloaded = openStore(data).store;
  same(reloaded.getTaskById(task.id).deliveryContract, { format: 'pdf' });
});

test('OpenAI probe reads supported reasoning levels from the rejection message', () => {
  const data = new Map();
  data.set('workbench_error_test_injected_v1', 'true');
  const context = vm.createContext({
    window: { localStorage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) } },
    console,
  });
  for (const script of [...require('../store-scripts.cjs'), 'gemini.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'js', script), 'utf8'), context, { filename: script });
  }
  const parse = context.window.Workbench.gemini.parseOpenAIReasoningProbe;
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const err = (message) => ({ error: { message } });
  assert.deepEqual(plain(parse(400, err("Invalid value: 'probe-invalid-level'. Supported values are: 'minimal', 'low', 'medium', and 'high'."))),
    { levels: ['minimal', 'low', 'medium', 'high'], source: 'probe' });
  assert.deepEqual(plain(parse(400, err('Unsupported parameter: \'reasoning_effort\' is not supported with this model.'))),
    { levels: [], source: 'probe' });
  assert.equal(parse(401, err('Incorrect API key provided')), null);
  assert.equal(parse(400, err("Unsupported value: 'reasoning_effort' does not support 'probe-invalid-level' with this model.")), null);
  assert.equal(parse(400, err('context length exceeded')), null);
});

test('project library list persists in store, deduplicates by path, renames and removes', () => {
  const { store, data } = openStore();
  assert.equal(store.getProjects().length, 0);
  const p1 = store.upsertProject('全球经济速览', 'D:\\Projects\\全球经济速览\\');
  assert.equal(p1.name, '全球经济速览');
  assert.equal(store.getProjects().length, 1);

  // 同路径（大小写/斜杠不同）更新而不重复添加
  const p1Updated = store.upsertProject('全球经济速览 2.0', 'd:/projects/全球经济速览');
  assert.equal(p1Updated.id, p1.id);
  assert.equal(p1Updated.name, '全球经济速览 2.0');
  assert.equal(store.getProjects().length, 1);

  // 未传名称时默认用目录名
  const p2 = store.upsertProject('', 'D:\\Archive\\科技日报');
  assert.equal(p2.name, '科技日报');
  assert.equal(store.getProjects().length, 2);

  // 重命名与移除
  const renamed = store.renameProject(p2.id, '科技新闻');
  assert.equal(renamed.name, '科技新闻');
  const reloaded = openStore(data).store;
  assert.equal(reloaded.getProjects().length, 2);
  assert.equal(reloaded.getProjects()[0].name, '科技新闻');
  reloaded.removeProject(p1.id);
  assert.equal(reloaded.getProjects().length, 1);
});

test('batch image generation settings filter enabled models, save primary/secondary and deduplicate', () => {
  const { store, data } = openStore();
  store.setAliyunConfig({
    mode: 'direct',
    apiKey: 'sk-test',
    enabledModels: ['wan2.6-t2v', 'qwen3-tts-flash', 'qwen-image-3.0', 'z-image-turbo'],
  });
  assert.deepEqual([...store.getAvailableBatchImageModels()], ['qwen-image-3.0', 'z-image-turbo']);

  const saved = store.setImageGenSettings({ primaryModel: 'z-image-turbo', secondaryModel: 'qwen-image-3.0' });
  assert.equal(saved.primaryModel, 'z-image-turbo');
  assert.equal(saved.secondaryModel, 'qwen-image-3.0');

  const resolved = store.resolveBatchImageModelPriority();
  assert.equal(resolved.primary, 'z-image-turbo');
  assert.equal(resolved.secondary, 'qwen-image-3.0');

  // 优先与次优先相同时自动清空次优先；非法模型被忽略
  const same = store.setImageGenSettings({ primaryModel: 'z-image-turbo', secondaryModel: 'z-image-turbo' });
  assert.equal(same.secondaryModel, '');
  const bad = store.setImageGenSettings({ primaryModel: 'deepseek-chat', secondaryModel: 'qwen-image-3.0' });
  assert.equal(bad.primaryModel, '');
  assert.equal(bad.secondaryModel, 'qwen-image-3.0');

  const reloaded = openStore(data).store;
  assert.equal(reloaded.getImageGenSettings().secondaryModel, 'qwen-image-3.0');
});

test('info research category is built-in and promotes existing user category by name without duplicating', () => {
  // 1. 新账号自动拥有内置「信息搜集与调研」且不可删除
  const fresh = openStore().store;
  const builtin = fresh.getCategories().find((c) => c.name === '信息搜集与调研');
  assert.ok(builtin);
  assert.equal(builtin.id, 'cat_info_research');
  assert.equal(builtin.builtin, true);
  assert.equal(fresh.deleteCategory(builtin.id), null);

  // 2. 用户之前已手动创建的同名类别原地升级为内置，保留原 ID 且不重复新建
  const existingData = new Map([
    ['workbench_categories_v1', JSON.stringify([
      { id: 'cat_remotion', name: '动效视频', color: '#d97706', builtin: true, createdAt: 1000 },
      { id: 'cat_8507c610-custom', name: '信息搜集与调研', color: '#d97706', createdAt: 2000 },
    ])],
  ]);
  const upgraded = openStore(existingData).store;
  const matched = upgraded.getCategories().filter((c) => c.name === '信息搜集与调研');
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 'cat_8507c610-custom');
  assert.equal(matched[0].builtin, true);
  assert.equal(upgraded.deleteCategory('cat_8507c610-custom'), null);
});

test('getGroupStepFolder resolves latest completed step and specific step folders accurately', () => {
  const { store } = openStore();
  const ai = store.getMembers().find((m) => m.type === 'ai');
  const group = store.createTaskGroup({
    title: '新闻流水线',
    items: [
      { title: '采集新闻', note: '搜集今日新闻', assigneeId: ai.id },
      { title: '写口播稿', note: '整理口播正文', assigneeId: ai.id },
      { title: '制作视频', note: '渲染视频', assigneeId: ai.id },
    ],
  });
  // 未完成任何步骤时返回 null
  assert.equal(store.getGroupStepFolder(group), null);

  // 完成第 1 步（带结果展示文件）
  store.moveTask(group.id, 'in_progress');
  const step1 = store.getTaskById(group.id).groupItems[0];
  const run1 = store.startTaskExecution(group.id, { executorName: ai.name, executorType: 'ai' });
  store.completeTaskExecution(group.id, run1.log.id, {
    output: '已完成采集',
    workspaceDir: ai.workspaceDir,
    folderName: '20261209_120000_step1_round1_step1',
    files: ['结果展示/今日新闻.md', '过程资料/meta.json'],
  });
  const afterStep1 = store.getTaskById(group.id);
  const latest1 = store.getGroupStepFolder(afterStep1);
  assert.ok(latest1);
  assert.equal(latest1.stepId, step1.id);
  assert.equal(latest1.folderName, '20261209_120000_step1_round1_step1');
  assert.equal(latest1.hasShowcase, true);
  // 未完成的第 2 步返回 null
  assert.equal(store.getGroupStepFolder(afterStep1, afterStep1.groupItems[1].id), null);

  // 完成第 2 步后，默认取第 2 步，同时仍可按 stepId 取第 1 步
  const run2 = store.startTaskExecution(group.id, { executorName: ai.name, executorType: 'ai' });
  store.completeTaskExecution(group.id, run2.log.id, {
    output: '口播稿完成',
    workspaceDir: ai.workspaceDir,
    folderName: '20261209_120500_step2_round1_step1',
    files: ['过程资料/meta.json'],
  });
  const afterStep2 = store.getTaskById(group.id);
  const latest2 = store.getGroupStepFolder(afterStep2);
  assert.equal(latest2.stepIndex, 1);
  assert.equal(latest2.folderName, '20261209_120500_step2_round1_step1');
  assert.equal(latest2.hasShowcase, false);
  assert.equal(store.getGroupStepFolder(afterStep2, step1.id).folderName, '20261209_120000_step1_round1_step1');
});

test('task noteMode and promptTemplateFile persist across tasks, templates, groups and edits', () => {
  const { store } = openStore();

  const task = store.createTask({
    title: '绑定提示词任务',
    note: '缓存正文',
    noteMode: 'template',
    promptTemplateFile: '新闻简讯2.0.txt',
  });
  assert.equal(task.noteMode, 'template');
  assert.equal(task.promptTemplateFile, '新闻简讯2.0.txt');

  // 存为任务模板保留绑定
  const tpl = store.createTaskTemplateFromTask(task.id, '简讯模板');
  assert.equal(tpl.noteMode, 'template');
  assert.equal(tpl.promptTemplateFile, '新闻简讯2.0.txt');

  // 切换回手动输入清空绑定文件
  const manual = store.updateTask(task.id, {
    title: task.title,
    note: '改成手动输入',
    noteMode: 'manual',
    promptTemplateFile: '',
  });
  assert.equal(manual.noteMode, 'manual');
  assert.equal(manual.promptTemplateFile, '');

  // 非法路径穿越文件名被拦截并回退 manual
  const bad = store.createTask({
    title: '非法绑定',
    note: 'abc',
    noteMode: 'template',
    promptTemplateFile: '../secret.txt',
  });
  assert.equal(bad.noteMode, 'manual');
  assert.equal(bad.promptTemplateFile, '');

  // 任务组步骤同步保留绑定，且支持子文件夹相对路径与拖拽移动自动重绑
  const group = store.createTaskGroup({
    title: '提示词组',
    items: [
      { title: '步骤1', note: '正文1', noteMode: 'template', promptTemplateFile: 'step1.txt', groupRefMode: 'none' },
    ],
  });
  assert.equal(group.noteMode, 'template');
  assert.equal(group.promptTemplateFile, 'step1.txt');
  assert.equal(group.groupItems[0].noteMode, 'template');
  assert.equal(group.groupItems[0].promptTemplateFile, 'step1.txt');

  const movedCount = store.rebindPromptTemplateFile('step1.txt', '新闻类/step1.txt');
  assert.ok(movedCount >= 2);
  const reboundGroup = store.getTaskById(group.id);
  assert.equal(reboundGroup.promptTemplateFile, '新闻类/step1.txt');
  assert.equal(reboundGroup.groupItems[0].promptTemplateFile, '新闻类/step1.txt');
  const reboundTpl = store.rebindPromptTemplateFile('新闻简讯2.0.txt', '新闻类/新闻简讯2.0.txt');
  assert.equal(reboundTpl, 1);
  assert.equal(store.getTaskTemplates().find((t) => t.id === tpl.id).promptTemplateFile, '新闻类/新闻简讯2.0.txt');
});

test('auto workflow follows templates and pauses after a rewind until someone resumes', () => {
  const { store } = openStore();
  const ai = store.createMember({ name: '自动员工', type: 'ai', permissionLevel: 'full_in_sandbox' });
  const items = [
    { title: '写稿', groupRefMode: 'none', assigneeId: ai.id },
    { title: '出片', groupRefMode: 'none', assigneeId: ai.id },
  ];
  const tpl = store.saveGroupTemplate({ name: '自动模板', items: items, autoWorkflow: true });
  assert.equal(tpl.autoWorkflow, true);
  // 旧入口另存时没传开关，沿用模板原来的设置
  assert.equal(store.saveGroupTemplate({ name: '自动模板', items: tpl.items }, tpl.id).autoWorkflow, true);
  const draft = store.materializeGroupTemplate(tpl);
  const group = store.createTaskGroup(draft);
  assert.equal(group.autoWorkflow, true);
  assert.equal(store.autoWorkflowBlocker(group), '当前不在「待继续」');

  const run = store.startTaskExecution(group.id, { executorType: 'ai' });
  const midway = store.completeTaskExecution(group.id, run.log.id, { output: '稿件' });
  assert.equal(store.autoWorkflowBlocker(midway), '');

  // 从断点重排后先停下，开始执行时解除
  const rewound = store.rewindTaskGroup(group.id, midway.groupItems[1].id, '');
  assert.match(store.autoWorkflowBlocker(rewound), /断点/);
  const resumed = store.startTaskExecution(group.id, { executorType: 'ai' });
  assert.equal(store.getTaskById(group.id).autoWorkflowHold, false);
  assert.ok(resumed);

  // 改步骤时没传开关不变；关掉后回到手动
  assert.equal(store.updateTaskGroup(group.id, { title: '改名', items: store.getTaskById(group.id).groupItems }).autoWorkflow, true);
  assert.equal(store.setTaskGroupAutoWorkflow(group.id, false).autoWorkflow, false);
  assert.equal(store.createTaskGroup({ title: '手动组', items: items }).autoWorkflow, false);
});

test('manual stop aborts running AI task in-place and pauses auto-workflow group safely', () => {
  const { store } = openStore();
  const ai = store.createMember({ name: '执行员工', type: 'ai', permissionLevel: 'full_in_sandbox' });
  const human = store.createMember({ name: '人工同事', type: 'human' });

  // 1. 普通 AI 任务：执行中可手动切断，切断后留在「进行中」且可直接重跑
  const task = store.createTask({ title: '长任务', assigneeId: ai.id });
  assert.equal(store.canStopTaskExecution(task), false);
  const run1 = store.startTaskExecution(task.id, { executorType: 'ai', executorName: ai.name });
  assert.equal(store.canStopTaskExecution(store.getTaskById(task.id)), true);

  const stopped = store.cancelTaskRuns(task.id, [run1.log.id], { mode: 'manual_stop' });
  assert.equal(stopped.status, 'in_progress');
  assert.equal(stopped.executionLogs[0].status, 'cancelled');
  assert.equal(stopped.executionLogs[0].cancelledBy, 'manual_stop');
  assert.equal(stopped.executionLogs[0].summary, '负责人手动切断本轮执行');
  assert.equal(store.canStopTaskExecution(stopped), false);

  // 切断后重新执行：同一轮 Step + 1
  const run2 = store.startTaskExecution(task.id, { executorType: 'ai', executorName: ai.name });
  assert.equal(run2.log.roundNumber, 1);
  assert.equal(run2.log.stepNumber, 2);

  // 2. 人工任务执行中不算 AI 可切断任务
  const hTask = store.createTask({ title: '人工活', assigneeId: human.id });
  store.startTaskExecution(hTask.id, { executorType: 'human', executorName: human.name });
  assert.equal(store.canStopTaskExecution(store.getTaskById(hTask.id)), false);

  // 3. 自动工作流任务组：第 1 步已完成，第 2 步跑一半手动切断，第 1 步保留且自动工作流停下不误续跑
  const group = store.createTaskGroup({
    title: '自动产片组',
    autoWorkflow: true,
    items: [
      { title: '搜集', groupRefMode: 'none', assigneeId: ai.id },
      { title: '写稿', groupRefMode: 'none', assigneeId: ai.id },
      { title: '渲染', groupRefMode: 'none', assigneeId: ai.id },
    ],
  });
  const gRun1 = store.startTaskExecution(group.id, { executorType: 'ai', executorName: ai.name });
  store.completeTaskExecution(group.id, gRun1.log.id, { output: '第1步成果', files: ['结果展示/a.md'] });
  const gRun2 = store.startTaskExecution(group.id, { executorType: 'ai', executorName: ai.name });
  assert.equal(store.canStopTaskExecution(store.getTaskById(group.id)), true);

  const gStopped = store.cancelTaskRuns(group.id, [gRun2.log.id], { mode: 'manual_stop' });
  assert.equal(gStopped.status, 'in_progress');
  assert.equal(gStopped.groupItems[0].status, 'done');
  assert.equal(gStopped.groupItems[1].status, 'pending');
  assert.equal(gStopped.awaitingNextStep, false);
  assert.match(store.autoWorkflowBlocker(gStopped), /手动切断/);
});

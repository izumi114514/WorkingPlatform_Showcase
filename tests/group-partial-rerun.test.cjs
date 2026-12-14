// 任务组「从断点重新执行」勾选部分步骤：没勾的已完成步骤保留、执行时跳过。
// 运行：node --test tests/group-partial-rerun.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// store 跑在独立的 vm 环境里，数组原型不同，先转成普通数据再比较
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
  const { store, STATUS } = context.window.Workbench;
  store.load();
  return { store, STATUS, data };
}

// 四步组：默认每步引用上一步；T4 另外直接引用 T2
function makeGroup(store, extra = {}) {
  const items = ['写大纲', '写正文', '配图', '排版'].map((title, i) => ({
    id: 'step' + (i + 1), title, groupRefMode: i === 0 ? 'none' : 'previous',
  }));
  if (extra.t4RefsT2) Object.assign(items[3], { groupRefMode: 'selected', groupRefs: ['step2', 'step3'] });
  return store.createTaskGroup({ title: '公众号文章', items, autoWorkflow: Boolean(extra.auto) });
}

let folderSeq = 0;
function runStep(store, taskId) {
  const before = store.getTaskById(taskId);
  const stepId = store.getGroupActiveItem(before).id;
  const { log } = store.startTaskExecution(taskId, { executorType: 'ai', groupStepId: stepId });
  const folderName = 'run_' + (++folderSeq) + '_' + stepId;
  const done = store.completeTaskExecution(taskId, log.id, {
    output: stepId + ' 完成', workspaceDir: 'ws', folderName, files: ['结果展示/' + stepId + '.md'],
  });
  return { stepId, folderName, log, task: done };
}

function runAll(store, taskId) {
  const folders = {};
  let task = store.getTaskById(taskId);
  while (store.getGroupActiveItem(task)) {
    const r = runStep(store, taskId);
    folders[r.stepId] = r.folderName;
    task = r.task;
  }
  return { task, folders };
}

test('rerun T2 and T4, keep T3: T3 is skipped and T4 relays the kept T3 delivery', () => {
  const { store, STATUS } = openStore();
  const group = makeGroup(store);
  const { task: finished, folders } = runAll(store, group.id);
  assert.equal(finished.status, STATUS.REVIEW);

  const stale = store.getGroupRewindStaleSteps(finished, ['step2', 'step4']);
  same(Object.keys(stale), ['step3']); // T3 引用 T2，保留时要提醒
  same(stale.step3, ['step2']);

  const rewound = store.rewindTaskGroup(group.id, ['step2', 'step4'], '');
  same(rewound.groupItems.map((i) => i.status), ['done', 'pending', 'done', 'pending']);
  assert.equal(rewound.groupItems[0].kept, null); // 第一个重跑步骤之前的不算「沿用」
  same(rewound.groupItems[2].kept.staleFrom, ['step2']);
  assert.equal(rewound.groupItems[2].delivery.folderName, folders.step3);
  assert.equal(rewound.status, STATUS.IN_PROGRESS);
  assert.equal(store.getGroupActiveItem(rewound).id, 'step2');

  const t2 = runStep(store, group.id);
  assert.equal(t2.stepId, 'step2');
  assert.equal(store.getGroupActiveItem(t2.task).id, 'step4'); // 跳过保留的 T3
  assert.equal(t2.task.awaitingNextStep, true);

  const projected = store.prepareGroupExecution(t2.task);
  assert.equal(projected.groupStepId, 'step4');
  const relay = projected.inputs.filter((ref) => ref.kind === 'task_file');
  same(relay.map((ref) => ref.folderName), [folders.step3]);

  const t4 = runStep(store, group.id);
  assert.equal(t4.stepId, 'step4');
  assert.equal(t4.task.status, STATUS.REVIEW);
  same(t4.task.groupItems.map((i) => i.status), ['done', 'done', 'done', 'done']);
  assert.ok(t4.task.groupItems[2].kept, 'T3 仍标为本次沿用');
  assert.equal(t4.task.groupItems[3].kept, null);
  // 同一轮里接着记步数
  assert.equal(t4.log.roundNumber, t2.log.roundNumber);
  assert.equal(t4.log.stepNumber, t2.log.stepNumber + 1);
});

test('T4 that references T2 directly picks up the new T2 delivery', () => {
  const { store } = openStore();
  const group = makeGroup(store, { t4RefsT2: true });
  const { folders } = runAll(store, group.id);
  store.rewindTaskGroup(group.id, ['step2', 'step4'], '');
  const t2 = runStep(store, group.id);
  const relay = store.prepareGroupExecution(t2.task).inputs.filter((ref) => ref.kind === 'task_file');
  same(relay.map((ref) => ref.folderName).sort(), [t2.folderName, folders.step3].sort());
});

test('only rerun T4 (T2 config changed elsewhere): nothing stale, earlier steps untouched', () => {
  const { store } = openStore();
  const group = makeGroup(store);
  runAll(store, group.id);
  const before = store.getTaskById(group.id);
  same(Object.keys(store.getGroupRewindStaleSteps(before, ['step4'])), []);
  const rewound = store.rewindTaskGroup(group.id, ['step4'], '');
  same(rewound.groupItems.map((i) => i.status), ['done', 'done', 'done', 'pending']);
  assert.ok(rewound.groupItems.slice(0, 3).every((i) => !i.kept));
});

test('a single step id keeps the old behaviour: that step and everything after it rerun', () => {
  const { store } = openStore();
  const group = makeGroup(store);
  runAll(store, group.id);
  const rewound = store.rewindTaskGroup(group.id, 'step2', '');
  same(rewound.groupItems.map((i) => i.status), ['done', 'pending', 'pending', 'pending']);
});

test('error mid-run: unfinished steps always rerun, kept steps are reported in the error note', () => {
  const { store } = openStore();
  const group = makeGroup(store);
  runStep(store, group.id);
  runStep(store, group.id);
  runStep(store, group.id);
  const task = store.getTaskById(group.id);
  const { log } = store.startTaskExecution(group.id, { executorType: 'ai', groupStepId: 'step4' });
  store.reportTaskError(group.id, { logId: log.id, title: '排版失败', reason: '模拟失败' });
  assert.equal(store.getTaskById(group.id).errorReport.status, 'open');
  assert.ok(task);

  // 选了 T2，没勾 T3；T4 本来就没完成，一定会重跑
  const rewound = store.rewindTaskGroup(group.id, ['step2'], '改了正文语气');
  same(rewound.groupItems.map((i) => i.status), ['done', 'pending', 'done', 'pending']);
  assert.equal(rewound.errorReport.status, 'retried');
  assert.equal(rewound.errorReport.resolutionNote, '从第 2 步「写正文」重新执行，沿用第 3 步：改了正文语气');
  assert.equal(rewound.autoWorkflowHold, true); // 自动工作流等人手动继续
});

test('cannot rewind while a step is running; unknown ids and empty selection are refused', () => {
  const { store } = openStore();
  const group = makeGroup(store);
  runAll(store, group.id);
  assert.equal(store.rewindTaskGroup(group.id, [], ''), null);
  assert.equal(store.rewindTaskGroup(group.id, ['nope'], ''), null);
  store.rewindTaskGroup(group.id, ['step4'], '');
  store.startTaskExecution(group.id, { executorType: 'ai', groupStepId: 'step4' });
  assert.equal(store.rewindTaskGroup(group.id, ['step2'], ''), null);
});

test('kept marker survives reload and is cleared when the group restarts', () => {
  const data = new Map();
  const first = openStore(data);
  const group = makeGroup(first.store);
  runAll(first.store, group.id);
  first.store.rewindTaskGroup(group.id, ['step2', 'step4'], '');
  const reloaded = openStore(data).store;
  const task = reloaded.getTaskById(group.id);
  same(task.groupItems[2].kept.staleFrom, ['step2']);
  // 编辑任务组时原样带回步骤，不能被当成「改了已完成的步骤」
  const saved = reloaded.updateTaskGroup(group.id, { title: task.title, items: task.groupItems });
  assert.ok(saved.groupItems[2].kept);
  runAll(reloaded, group.id);
  const restarted = reloaded.resetTaskGroup(group.id);
  assert.ok(restarted.groupItems.every((i) => i.kept === null && i.status === 'pending'));
});

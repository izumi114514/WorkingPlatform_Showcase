// AI 质检的业务规则：设置、通过放行、不合格报错或自动重做、仍然放行、只重新质检。
// 运行：node --test tests/quality-check.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const plain = (value) => JSON.parse(JSON.stringify(value));
const same = (actual, expected) => assert.deepEqual(plain(actual), expected);

function open(data = new Map()) {
  data.set('workbench_error_test_injected_v1', 'true');
  const context = vm.createContext({
    window: {
      localStorage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
        removeItem: (key) => data.delete(key),
      },
    },
    console,
  });
  for (const script of [...require('../store-scripts.cjs'), 'gemini.js', 'settlement.js', 'launch-gate.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', script), 'utf8');
    vm.runInContext(source, context, { filename: script });
  }
  const { store, settlement, launchGate, gemini, STATUS } = context.window.Workbench;
  store.load();
  return { store, settlement, launchGate, gemini, STATUS, data };
}

function setup(check = {}, extra = {}) {
  const env = open();
  const make = (name, payload) => env.store.createMember({
    name, type: 'ai', defaultModel: 'gemini-4-neon', permissionLevel: 'full_in_sandbox', ...payload,
  });
  env.writer = make('小写', extra.writer);
  env.checker = make('小检', extra.checker);
  env.check = check && { memberId: env.checker.id, ...check };
  env.task = env.store.createTask({ title: '写稿', note: '写 300 字', assigneeId: env.writer.id, qualityCheck: env.check });
  return env;
}

const PASSED = { status: 'passed', summary: '符合要求', checkedFiles: [{ name: '稿.md', method: '直接阅读' }], reviewerName: '小检', model: 'gemini-4-neon' };
const FAILED = {
  status: 'failed', summary: '字数不够', reviewerName: '小检', model: 'gemini-4-neon',
  issues: [{ basis: '写 300 字', file: '稿.md', problem: '只有 80 字', suggestion: '补到 300 字' }],
  checkedFiles: [{ name: '稿.md', method: '直接阅读' }],
};

let seq = 0;
// 开始一次执行并让后台任务带着质检结果回来
function deliver(env, qualityCheck, options = {}) {
  const task = env.store.getTaskById(options.taskId || env.task.id);
  const step = task.isGroup ? env.store.getGroupActiveItem(task) : null;
  const { log } = options.log ? options : env.store.startTaskExecution(task.id, {
    executorType: 'ai', ...(step ? { groupStepId: step.id } : {}),
  });
  return settle(env, task.id, log.id, qualityCheck, options.result);
}

function settle(env, taskId, logId, qualityCheck, result = {}) {
  const jobId = 'job' + (++seq);
  const job = {
    jobId, taskId, logId, status: 'completed', startedAt: Date.now(), endedAt: Date.now() + 1,
    result: { ok: true, text: '写好了', workspaceDir: 'ws', folderName: 'run_' + seq, files: ['结果展示/稿.md'], qualityCheck, ...result },
  };
  const outcome = env.settlement.reconcileJob(job).outcome;
  return { outcome, job, task: env.store.getTaskById(taskId), log: env.store.getTaskById(taskId).executionLogs.find((l) => l.id === logId) };
}

// 本地服务派发一次后续（自动重做 / 只重新质检）
function dispatchFollowUp(env, taskId = env.task.id) {
  const due = plain(env.settlement.listQualityFollowUps());
  const entry = due.find((d) => d.taskId === taskId);
  return entry ? plain(env.launchGate.openRun({ ...entry, kind: 'quality' })) : null;
}

test('设置：没选质检员不质检，次数限制在 1～3，旧任务没有这个字段也正常', () => {
  const { store } = open();
  assert.equal(store.normalizeQualityCheck(null), null);
  assert.equal(store.normalizeQualityCheck({ onFail: 'retry' }), null);
  same(store.normalizeQualityCheck({ memberId: 'a', maxRetries: 3 }), { memberId: 'a', onFail: 'human' });
  same(store.normalizeQualityCheck({ memberId: 'a', onFail: 'retry' }), { memberId: 'a', onFail: 'retry', maxRetries: 2 });
  same(store.normalizeQualityCheck({ memberId: 'a', onFail: 'retry', maxRetries: 9, focus: ' 数字一致 ' }),
    { memberId: 'a', onFail: 'retry', maxRetries: 3, focus: '数字一致' });
  assert.equal(store.createTask({ title: '旧任务' }).qualityCheck, null);
});

test('设置随任务、模板、任务组步骤保存，刷新后还在', () => {
  const env = setup({ onFail: 'retry' });
  const expected = { memberId: env.checker.id, onFail: 'retry', maxRetries: 2 };
  const group = env.store.createTaskGroup({ title: '组', items: [
    { id: 's1', title: '一', assigneeId: env.writer.id, qualityCheck: env.check }, { id: 's2', title: '二', assigneeId: env.writer.id },
  ] });
  const reopened = open(env.data).store;
  same(reopened.getTaskById(env.task.id).qualityCheck, expected);
  same(reopened.getTaskById(group.id).groupItems.map((i) => i.qualityCheck), [expected, null]);
  assert.equal(reopened.updateTask(env.task.id, { title: '写稿', qualityCheck: null }).qualityCheck, null);
});

test('哪些员工能当质检员，能力按模型信息表', () => {
  const env = setup();
  const { store } = env;
  assert.equal(store.getQualityReviewerIssue(env.checker), '');
  assert.match(store.getQualityReviewerIssue(null), /不在人员列表/);
  assert.match(store.getQualityReviewerIssue(store.createMember({ name: '真人', type: 'human' })), /AI 员工/);
  assert.match(store.getQualityReviewerIssue(store.createMember({ name: '画师', type: 'ai', modelMode: 'image', defaultModel: 'gemini-3-pro-image-preview' })), /不能做质检/);
  assert.ok(store.getQualityReviewerAbilities(env.checker).input.includes('video'));
  const unknown = store.createMember({ name: '生面孔', type: 'ai', defaultModel: 'gemini-9-unknown' });
  same(store.getQualityReviewerAbilities(unknown).input, ['text']);
  assert.equal(store.getQualityCoverageNote(env.checker, 'video'), '');
  assert.match(store.getQualityCoverageNote(unknown, 'image'), /看不了图片/);
});

test('执行请求带上质检员的模型和能力；质检员不可用时在执行前就拦下', () => {
  const env = setup({ focus: '标题不超过 20 字' });
  const request = env.gemini.buildAgentRequest(env.store.getTaskById(env.task.id), env.writer, { roundNumber: 1, stepNumber: 1 });
  assert.equal(request.qualityCheck.model, 'gemini-4-neon');
  assert.equal(request.qualityCheck.provider, 'gemini');
  assert.ok(request.prompt.includes('标题不超过 20 字'));
  env.store.updateTask(env.task.id, { title: '写稿', qualityCheck: { memberId: 'gone' } });
  assert.throws(() => env.gemini.buildAgentRequest(env.store.getTaskById(env.task.id), env.writer, { roundNumber: 1, stepNumber: 1 }), /质检员/);
});

test('通过：单个任务进「待验收」，留下质检记录；重复结算不会多出记录', () => {
  const env = setup({});
  const run = deliver(env, PASSED);
  assert.equal(run.outcome, 'delivered');
  assert.equal(run.task.status, env.STATUS.REVIEW);
  assert.equal(run.log.qualityCheck.action, 'passed');
  assert.equal(env.settlement.reconcileJob(run.job).outcome, 'already_settled');
  const reopened = open(env.data).store;
  assert.equal(reopened.listQualityRecords(reopened.getTaskById(env.task.id)).length, 1);
});

test('没设质检的任务照旧交付，不产生质检记录', () => {
  const env = setup(null);
  const run = deliver(env, undefined);
  assert.equal(run.task.status, env.STATUS.REVIEW);
  assert.equal(env.store.listQualityRecords(run.task).length, 0);
});

test('不合格且选了报错：停下等人，成品和意见都在，主管不代管', () => {
  const env = setup({ onFail: 'human' });
  const run = deliver(env, FAILED);
  assert.equal(run.outcome, 'quality_failed');
  assert.equal(run.task.status, env.STATUS.IN_PROGRESS);
  assert.equal(run.task.errorReport.source, 'quality');
  assert.equal(run.task.errorReport.status, 'open');
  assert.match(run.task.errorReport.reason, /只有 80 字/);
  same(run.log.files, ['结果展示/稿.md']);
  assert.equal(dispatchFollowUp(env), null);
  assert.equal(env.store.getQualityPendingLog(run.task).id, run.log.id);
});

test('没有质检结果、质检没做成、有成品没查到，都不放行也不自动重做', () => {
  for (const result of [undefined, { status: 'error', summary: '接口超时' },
    { ...PASSED, uncheckedFiles: [{ name: '片.mp4', reason: '看不了' }] }]) {
    const env = setup({ onFail: 'retry' });
    const run = deliver(env, result);
    assert.equal(run.outcome, 'quality_failed');
    assert.equal(run.log.qualityCheck.status, 'error');
    assert.equal(run.task.errorReport.title, 'AI 质检没有完成');
    assert.equal(dispatchFollowUp(env), null);
  }
});

test('自动重做：带着意见和上一版重做，只派发一次；次数用完转给人', () => {
  const env = setup({ onFail: 'retry', maxRetries: 2 });
  const first = deliver(env, FAILED);
  assert.equal(first.outcome, 'quality_retry');
  assert.equal(first.task.errorReport, null);

  // 等待派发期间重新打开页面，也不会冒出一条报错
  assert.equal(open(env.data).store.getTaskById(env.task.id).errorReport, null);

  const retry1 = dispatchFollowUp(env);
  assert.deepEqual([retry1.action, retry1.label], ['run', '按质检意见自动重做']);
  assert.ok(retry1.request.prompt.includes('只有 80 字'));
  assert.equal(retry1.request.previousFolderName, first.log.folderName);
  assert.equal(retry1.request.qualityRetry, true);
  assert.equal(dispatchFollowUp(env), null);

  const second = settle(env, env.task.id, retry1.logId, FAILED);
  assert.equal(second.outcome, 'quality_retry');
  same([second.log.qualityCheck.retryNumber, second.log.qualityCheck.maxRetries], [2, 2]);
  const retry2 = dispatchFollowUp(env);
  const third = settle(env, env.task.id, retry2.logId, FAILED);
  assert.equal(third.outcome, 'quality_failed');
  assert.match(third.task.errorReport.humanAction, /已自动重做 2 次/);
  assert.equal(dispatchFollowUp(env), null);
  same(env.store.listQualityRecords(third.task).map((r) => r.nth), [3, 2, 1]);

  // 人工重新执行后重新计数
  assert.equal(deliver(env, FAILED).outcome, 'quality_retry');
});

test('排上重做之后改了权限或换成真人：转审批或交回负责人，不直接启动', () => {
  const asked = setup({ onFail: 'retry' });
  const failed = deliver(asked, FAILED);
  asked.store.updateMember(asked.writer.id, { ...asked.writer, permissionLevel: 'ask_all' });
  assert.equal(dispatchFollowUp(asked).action, 'approval');
  const waiting = asked.store.getTaskById(asked.task.id);
  assert.equal(waiting.executionLogs[0].status, 'awaiting_approval');
  assert.deepEqual([waiting.approval.status, waiting.approval.reportRetry.qualityLogId], ['pending', failed.log.id]);

  const manual = setup({ onFail: 'retry' });
  const run = deliver(manual, FAILED);
  const person = manual.store.createMember({ name: '真人', type: 'human' });
  manual.store.updateTask(run.task.id, { assigneeId: person.id });
  assert.equal(dispatchFollowUp(manual).action, 'remind');
  const back = manual.store.getTaskById(manual.task.id);
  assert.equal(back.executionLogs.length, 1);
  assert.deepEqual([back.errorReport.status, back.errorReport.source, back.executionLogs[0].qualityCheck.action], ['open', 'quality', 'human']);
  assert.equal(manual.store.getQualityPendingLog(back).id, run.log.id);
  assert.equal(dispatchFollowUp(manual), null);
});

test('自动重做后通过：照常进「待验收」', () => {
  const env = setup({ onFail: 'retry' });
  deliver(env, FAILED);
  const begun = dispatchFollowUp(env);
  const run = settle(env, env.task.id, begun.logId, PASSED);
  assert.equal(run.task.status, env.STATUS.REVIEW);
  assert.equal(run.task.errorReport, null);
});

test('执行人是「向我申请」时不自动重做，转给人', () => {
  const env = setup({ onFail: 'retry' }, { writer: { permissionLevel: 'ask_all' } });
  const run = deliver(env, FAILED);
  assert.equal(run.outcome, 'quality_failed');
  assert.match(run.task.errorReport.humanAction, /向我申请/);
});

test('等待自动重做时任务被移走：不再派发，待办清掉', () => {
  const env = setup({ onFail: 'retry' });
  deliver(env, FAILED);
  env.store.moveTask(env.task.id, env.STATUS.TODO);
  assert.equal(dispatchFollowUp(env), null);
  assert.ok(!env.store.getTaskById(env.task.id).qualityFollowUp);
});

test('仍然放行：按原来的成品进「待验收」，记下说明，不能重复放行', () => {
  const env = setup({});
  const run = deliver(env, FAILED);
  const released = env.store.releaseQualityFailure(env.task.id, '字数可以');
  assert.equal(released.status, env.STATUS.REVIEW);
  const log = released.executionLogs[0];
  assert.equal(log.id, run.log.id);
  assert.equal(log.status, 'completed');
  assert.equal(log.qualityCheck.status, 'failed');
  same([log.qualityCheck.action, log.qualityCheck.releaseNote], ['released', '字数可以']);
  assert.ok(!released.errorReport || released.errorReport.status !== 'open');
  assert.equal(env.store.releaseQualityFailure(env.task.id, ''), null);
});

test('只重新质检：不重做成品，通过后交付的仍是原来那份', () => {
  const env = setup({});
  const first = deliver(env, { status: 'error', summary: '接口超时' });
  assert.ok(env.store.requestQualityRecheck(env.task.id));
  assert.equal(env.store.requestQualityRecheck(env.task.id), null);
  const begun = dispatchFollowUp(env);
  assert.deepEqual([begun.action, begun.label], ['run', '重新质检']);
  same([begun.request.qualityRecheck.folderName, begun.request.qualityRecheck.output], [first.log.folderName, '写好了']);
  const run = settle(env, env.task.id, begun.logId, PASSED, { text: '', folderName: '', files: ['过程资料/质检报告_2.md'] });
  assert.equal(run.task.status, env.STATUS.REVIEW);
  assert.equal(run.log.folderName, first.log.folderName);
  assert.equal(run.log.output, '写好了');
  same(run.log.files, ['结果展示/稿.md', '过程资料/质检报告_2.md']);
});

test('重新质检没跑完（被切断）：原来的成品还能放行', () => {
  const env = setup({});
  const first = deliver(env, FAILED);
  env.store.requestQualityRecheck(env.task.id);
  const begun = dispatchFollowUp(env);
  env.settlement.reconcileJob({ jobId: 'stop', taskId: env.task.id, logId: begun.logId, status: 'cancelled', cancelReason: 'manual_stop', startedAt: Date.now() });
  const task = env.store.getTaskById(env.task.id);
  assert.equal(env.store.getQualityPendingLog(task).id, first.log.id);
  assert.equal(env.store.releaseQualityFailure(env.task.id, '').status, env.STATUS.REVIEW);
});

test('任务组：只重做当前步，通过才走下一步；每步单独计数', () => {
  const env = setup({ onFail: 'retry', maxRetries: 1 });
  const group = env.store.createTaskGroup({ title: '组', autoWorkflow: true, items: [
    { id: 's1', title: '一', assigneeId: env.writer.id, qualityCheck: env.check },
    { id: 's2', title: '二', assigneeId: env.writer.id, qualityCheck: env.check, groupRefMode: 'none' },
  ] });
  const first = deliver(env, FAILED, { taskId: group.id });
  assert.equal(first.outcome, 'quality_retry');
  assert.equal(env.store.getGroupActiveItem(first.task).id, 's1');
  same(env.settlement.listAutoWorkflowDue(), []);
  const begun = dispatchFollowUp(env, group.id);
  const redo = settle(env, group.id, begun.logId, PASSED);
  assert.equal(redo.log.groupStepId, 's1');
  assert.equal(env.store.getGroupActiveItem(redo.task).id, 's2');
  assert.equal(deliver(env, FAILED, { taskId: group.id }).outcome, 'quality_retry');
  const last = settle(env, group.id, dispatchFollowUp(env, group.id).logId, FAILED);
  assert.equal(last.outcome, 'quality_failed');
  assert.equal(env.store.releaseQualityFailure(group.id, '').status, env.STATUS.REVIEW);
  same(env.store.listQualityRecords(env.store.getTaskById(group.id)).map((r) => [r.groupStepNumber, r.nth]), [[2, 2], [2, 1], [1, 2], [1, 1]]);
});

test('按质检意见人工重做时，能告诉执行人上一版在哪', () => {
  const env = setup({});
  const run = deliver(env, FAILED);
  const previous = env.store.getQualityPreviousVersion(run.task, run.log.id);
  assert.equal(previous.previousFolderName, run.log.folderName);
  assert.equal(env.store.getQualityPreviousVersion(run.task, 'none'), null);
});

test('浏览器直连复用结算规则，审批和报错不进入验收，重复结果不再结算', () => {
  for (const [outcome, payload] of [['approval', {approvalRequest: {title: '需要审批'}}],
    ['error', {errorReport: {title: '执行失败'}}], ['delivered', {text: '正文'}]]) {
    const {store, task, writer, settlement, STATUS} = setup(null);
    const {log} = store.startTaskExecution(task.id, {executorType: 'ai'});
    const settle = () => settlement.settleDirectResult(task.id, log.id, writer, 'test', payload, false);
    assert.equal(settle(), outcome);
    assert.equal(settle(), 'skipped');
    const latest = store.getTaskById(task.id);
    assert.equal(latest.status, outcome === 'delivered' ? STATUS.REVIEW : STATUS.IN_PROGRESS);
    if (outcome === 'delivered') assert.equal(store.getMemberOutputs(writer.workspaceDir)[0].savedToDisk, false);
  }
});

test('直连结果不能代替后台作业，也不能绕过没有回执的质检', () => {
  const {store, task, writer, settlement, STATUS} = setup();
  const {log} = store.startTaskExecution(task.id, {executorType: 'ai'});
  assert.equal(settlement.settleDirectResult(task.id, log.id, writer, 'test', {text:'内容'}, false), 'quality_failed');
  assert.equal(store.getTaskById(task.id).status, STATUS.IN_PROGRESS);
  const next = store.startTaskExecution(task.id, {executorType:'ai', jobId:'j'});
  assert.equal(settlement.settleDirectResult(task.id, next.log.id, writer, 'test', {text:'内容'}, false), 'skipped');
});

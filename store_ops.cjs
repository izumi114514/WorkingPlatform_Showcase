'use strict';

// 在本地服务里运行浏览器同一套业务规则（store.js / settlement.js）。
// 输入（stdin JSON）：{ op, args, collections: {key: text}, tasks: [task] }
// 输出（stdout JSON）：{ ok, result, collections: {key: text}, tasks: [changed], removedTasks: [id], taskOrder }

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TASKS_KEY = 'workbench_tasks_v1';
const SCRIPTS = [...require('./store-scripts.cjs'), 'gemini.js', 'settlement.js', 'launch-gate.js'];

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',') + ']';
  }
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

function readStdin() {
  return fs.readFileSync(0, 'utf8');
}

function main() {
  const input = JSON.parse(readStdin());
  const data = new Map();
  Object.entries(input.collections || {}).forEach(([key, value]) => {
    if (typeof value === 'string') data.set(key, value);
  });
  const inputTasks = Array.isArray(input.tasks) ? input.tasks : [];
  data.set(TASKS_KEY, JSON.stringify(inputTasks));
  const beforeCols = new Map(data);
  const beforeTasks = new Map(inputTasks.map((t) => [t.id, stableStringify(t)]));
  const beforeOrder = inputTasks.map((t) => t.id).join('|');

  const context = vm.createContext({
    window: {
      workbenchDesktop: process.env.WORKBENCH_DESKTOP === '1',
      localStorage: {
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: (key) => data.delete(key),
      },
    },
    console: { log() {}, info() {}, warn: console.error, error: console.error },
    setTimeout, clearTimeout,
  });
  const root = path.join(__dirname, 'src', 'js');
  for (const script of SCRIPTS) {
    vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context, { filename: script });
  }
  const Workbench = context.window.Workbench;
  Workbench.store.load();

  let result = null;
  const args = input.args || {};
  switch (input.op) {
    case 'load':
      break;
    case 'projectDelivery':
      // 读取原任务快照，避免仅为了归档规划而改变任务状态或为旧任务产生新的轮次编号。
      result = Workbench.store.getProjectDelivery(inputTasks[0], args.scope);
      break;
    case 'deletedOutputPlan':
      result = Workbench.store.getDeletedOutputPlan(inputTasks, args.selection, args.now, args.section);
      break;
    case 'taskSpacePlan':
      result = Workbench.store.getTaskSpacePlan(inputTasks, args.section, args.now);
      break;
    case 'clearDeletedOutputRecords':
      result = Workbench.store.clearDeletedOutputRecords(inputTasks, args.results, args.now);
      break;
    case 'reconcileJobs':
      result = (args.jobs || []).map((job) => {
        try {
          return { jobId: job.jobId, ...Workbench.settlement.reconcileJob(job) };
        } catch (err) {
          return { jobId: job.jobId, outcome: 'error', error: String((err && err.stack) || err) };
        }
      });
      break;
    case 'prepareCycles':
      result = Workbench.store.prepareCycles(args);
      break;
    case 'openRun':
      result = Workbench.launchGate.openRun(args);
      break;
    case 'confirmLaunch':
      result = Workbench.launchGate.confirmLaunch(args);
      break;
    case 'requestRunStop':
      result = Workbench.store.requestRunStop(args.taskId, args);
      break;
    case 'trashMember':
      result = Workbench.store.trashMember(args);
      break;
    case 'restoreMember':
      result = Workbench.store.restoreMember(args);
      break;
    case 'dropTrashedMembers':
      result = Workbench.store.dropTrashedMembers(args);
      break;
    case 'listAutoWorkflowDue':
      result = Workbench.settlement.listAutoWorkflowDue();
      break;
    case 'listQualityFollowUps':
      result = Workbench.settlement.listQualityFollowUps();
      break;
    case 'reportOrphanLogs':
      result = Workbench.settlement.reportOrphanLogs(args);
      break;
    default:
      throw new Error('unknown op: ' + input.op);
  }

  const out = { ok: true, result: JSON.parse(JSON.stringify(result === undefined ? null : result)), collections: {}, tasks: [], removedTasks: [] };
  data.forEach((value, key) => {
    if (key === TASKS_KEY) return;
    if (beforeCols.get(key) !== value) out.collections[key] = value;
  });
  beforeCols.forEach((_value, key) => {
    if (key !== TASKS_KEY && !data.has(key)) out.collections[key] = null;
  });
  const afterTasks = JSON.parse(data.get(TASKS_KEY) || '[]');
  const seen = new Set();
  afterTasks.forEach((task) => {
    if (!task || !task.id) return;
    seen.add(task.id);
    if (beforeTasks.get(task.id) !== stableStringify(task)) out.tasks.push(task);
  });
  beforeTasks.forEach((_text, id) => {
    if (!seen.has(id)) out.removedTasks.push(id);
  });
  const afterOrder = afterTasks.map((t) => t.id).join('|');
  if (afterOrder !== beforeOrder) out.taskOrder = afterTasks.map((t) => t.id);
  process.stdout.write(JSON.stringify(out));
}

try {
  main();
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: String((err && err.stack) || err) }));
  process.exitCode = 1;
}

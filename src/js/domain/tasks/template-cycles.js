// 周期模板负责产生各期。卡片只有本期的执行凭据，不会自行复制下一期。
window.Workbench.storeModules.templateCycles = function (state, domain) {
  'use strict';
  const { TASKS_KEY, TASK_TEMPLATES_KEY, STATUS } = domain.constants;

  function dayKey(at) {
    const d = new Date(at);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }

  // 按本地日历推进，月底不足 31 天时用最后一天。只补今天错过的时间。
  function nextTime(plan, from, lastSlot) {
    const day = new Date(from);
    day.setHours(plan.hour, plan.minute, 0, 0);
    for (let i = 0; i < 63; i++, day.setDate(day.getDate() + 1)) {
      if (day.getTime() < from || dayKey(day) <= String(lastSlot || '').slice(0, 10)) continue;
      if (plan.frequency === 'weekly' && (day.getDay() || 7) !== plan.weekday) continue;
      if (plan.frequency === 'monthly') {
        const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
        if (day.getDate() !== Math.min(plan.dayOfMonth, last)) continue;
      }
      return day.getTime();
    }
    return null;
  }

  function isCycle(tpl) {
    return Boolean(tpl && tpl.schedule && tpl.schedule.type === 'recurring');
  }

  // 旧模板包含时间并不表示曾授权自动运行。进度独立于可编辑的任务设置。
  function cycleFields(raw, schedule) {
    if (schedule?.type !== 'recurring') return {};
    const autoRunEnabled = raw.autoRunEnabled === true;
    return {
      autoRunEnabled,
      lastCycleIndex: Math.max(0, Math.floor(Number(raw.lastCycleIndex) || 0)),
      lastTriggeredSlot: String(raw.lastTriggeredSlot || ''),
      nextRunAt: autoRunEnabled ? Number(raw.nextRunAt) || null : null,
      runRequestedAt: Number(raw.runRequestedAt) || null,
      reservedTaskId: raw.reservedTaskId || null,
      cyclePublisher: raw.cyclePublisher || null,
    };
  }

  function configure(tpl, prev, now) {
    if (!isCycle(tpl)) return;
    if (!tpl.autoRunEnabled) {
      tpl.nextRunAt = null;
      if (prev && prev.autoRunEnabled) tpl.runRequestedAt = null;
    } else if (!prev || !prev.autoRunEnabled || JSON.stringify(prev.schedule) !== JSON.stringify(tpl.schedule)) {
      tpl.nextRunAt = nextTime(tpl.schedule, now - now % 60000, tpl.lastTriggeredSlot);
    }
  }

  function createRecurringTemplate(fields, firstIndex, immediate) {
    if (!isCycle(fields) || !Number.isSafeInteger(firstIndex) || firstIndex < 1 || firstIndex > 99999999) return null;
    return domain.templates.createTaskTemplate(Object.assign({}, fields, {
      name: fields.title, autoRunEnabled: true, lastCycleIndex: firstIndex - 1,
      runRequestedAt: immediate ? Date.now() : null,
    }));
  }

  function requestCycle(id) {
    const tpl = state.taskTemplates.find(t => t.id === id);
    if (!isCycle(tpl) || tpl.runRequestedAt) return null;
    return domain.templates.updateTaskTemplate(id, { runRequestedAt: Date.now() });
  }

  function syncCycleSettings(taskId) {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task || !task.sourceTemplateId) return null;
    const fields = domain.templates.pickTaskInput(task);
    delete fields.parentTaskId;
    return domain.templates.updateTaskTemplate(task.sourceTemplateId, fields);
  }

  function history(id) {
    const byId = new Map(state.tasks.map(t => [t.id, t]));
    const found = new Map();
    for (let task of state.tasks) {
      if (task.sourceTemplateId !== id) continue;
      while (task && !found.has(task.id)) {
        found.set(task.id, task);
        task = byId.get(task.spawnedFromTaskId);
      }
    }
    return domain.storage.cloneList([...found.values()].sort((a, b) => b.cycleIndex - a.cycleIndex));
  }

  // 原本已有一张等待执行的卡时保留它和它的编号。已执行的卡只关联历史，绝不再派发一次。
  function adoptLegacy(task, now) {
    if (!domain.recurring.isRecurringTask(task) || task.cycleClosed || task.sourceTemplateId ||
        task.isGroup || [STATUS.ARCHIVED, STATUS.DELETED].includes(task.status)) return;
    const plan = task.schedule;
    const index = task.cycleIndex || 1;
    const reserve = task.status === STATUS.TODO && !task.executionLogs.length && !task.approval;
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const anchor = Math.max(start.getTime(), plan.configuredAt || task.createdAt || 0);
    const lastSlot = plan.lastTriggeredSlot || '';
    const tpl = domain.templates.createTaskTemplate(Object.assign(domain.templates.pickTaskInput(task), {
      name: task.title, schedule: plan, parentTaskId: null, autoRunEnabled: true,
      lastCycleIndex: index, lastTriggeredSlot: lastSlot, reservedTaskId: reserve ? task.id : null,
      cyclePublisher: { publisherType: task.publisherType, publisherId: task.publisherId, publisherName: task.publisherName },
    }));
    if (!tpl) return;
    const live = state.taskTemplates.find(t => t.id === tpl.id);
    const latest = task.executionLogs[0]?.startedAt || plan.lastTriggeredAt || task.completedAt;
    const from = reserve ? anchor - anchor % 60000 : Math.max(anchor, (Number(latest) || now) + 1);
    live.nextRunAt = nextTime(live.schedule, from, lastSlot);
    domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    Object.assign(task, { sourceTemplateId: tpl.id, cycleIndex: index, schedule: null,
      plannedAt: reserve ? live.nextRunAt : plan.lastTriggeredAt || null });
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
  }

  // 升级前已有的待做卡占用下一次排程。提前处理或删除这张卡时，不能在原定时间再造一份。
  function consumeReservation(task) {
    if (!task.sourceTemplateId) return;
    const tpl = state.taskTemplates.find(t => t.id === task.sourceTemplateId && t.reservedTaskId === task.id);
    if (!tpl) return;
    domain.undo.trackUndo(TASK_TEMPLATES_KEY, tpl);
    const at = tpl.nextRunAt || task.plannedAt || Date.now();
    tpl.reservedTaskId = null;
    tpl.lastTriggeredSlot = domain.recurring.formatCycleLabel(at);
    if (tpl.autoRunEnabled) tpl.nextRunAt = nextTime(tpl.schedule, at + 1, tpl.lastTriggeredSlot);
    domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
  }

  function materialize(tpl, at) {
    const reserved = state.tasks.find(t => t.id === tpl.reservedTaskId && t.sourceTemplateId === tpl.id);
    let task;
    if (reserved && reserved.status === STATUS.TODO && !reserved.executionLogs.length && !reserved.approval) {
      task = reserved;
    } else {
      const first = !tpl.lastTriggeredSlot && !tpl.reservedTaskId;
      const input = domain.templates.pickTaskInput(tpl);
      if (tpl.cyclePublisher) {
        const { publisherType, publisherId, publisherName } = tpl.cyclePublisher;
        Object.assign(input, { publisherType, publisherId, publisherName });
      }
      if (!first || !state.tasks.some(t => t.id === input.parentTaskId &&
          ![STATUS.ARCHIVED, STATUS.DELETED, STATUS.DONE].includes(t.status))) input.parentTaskId = null;
      const created = domain.tasks.createTask(input);
      if (!created) return false;
      task = state.tasks.find(t => t.id === created.id);
      tpl.lastCycleIndex += 1;
    }
    Object.assign(task, { sourceTemplateId: tpl.id, cycleIndex: tpl.lastCycleIndex,
      plannedAt: at, cyclePending: true, cycleLabel: '计划 ' + domain.recurring.formatCycleLabel(at) });
    tpl.reservedTaskId = null;
    tpl.parentTaskId = null;
    tpl.lastTriggeredSlot = domain.recurring.formatCycleLabel(at);
    tpl.runRequestedAt = null;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return true;
  }

  function waiting(task) {
    return task.status === STATUS.TODO && task.cyclePending && !task.executionLogs.length;
  }

  function cycleBlocked(task, busyIds) {
    if (!task?.sourceTemplateId) return false;
    return state.tasks.some(other => {
      if (other.id === task.id || other.sourceTemplateId !== task.sourceTemplateId) return false;
      if (busyIds && busyIds.has(other.id)) return true;
      if (other.status === STATUS.DELETED || other.status === STATUS.ARCHIVED) return false;
      if (waiting(other)) return waiting(task) && other.cycleIndex < task.cycleIndex;
      return (other.approval && other.approval.status === 'pending') ||
        (other.executionLogs[0] && other.executionLogs[0].status === 'running');
    });
  }

  function canStart(task, busyIds) {
    return waiting(task) && Boolean(task.sourceTemplateId) && !cycleBlocked(task, busyIds);
  }

  // 由本地服务在一次带版本校验的提交中写入模板进度和本期卡片。派发前中断可按 cyclePending 续接。
  function prepareCycles(args) {
    const now = args.now || Date.now();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    state.tasks.forEach(task => adoptLegacy(task, now));
    let changed = false;
    for (const tpl of state.taskTemplates) {
      if (!isCycle(tpl) || (!tpl.autoRunEnabled && !tpl.runRequestedAt)) continue;
      let at = tpl.nextRunAt;
      if (!at || at < start.getTime()) at = nextTime(tpl.schedule, start.getTime(), tpl.lastTriggeredSlot);
      const requested = tpl.runRequestedAt;
      if (requested || (at && at <= now)) {
        if (!materialize(tpl, requested || at)) continue;
        at = nextTime(tpl.schedule, start.getTime(), tpl.lastTriggeredSlot);
        changed = true;
      }
      if (tpl.autoRunEnabled && tpl.nextRunAt !== at) {
        tpl.nextRunAt = at;
        changed = true;
      }
    }
    if (changed) domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    const busy = new Set(args.busyIds || []);
    return state.tasks.filter(t => !busy.has(t.id) && canStart(t, busy))
      .map(t => ({ taskId: t.id, slot: String(t.plannedAt) }));
  }

  return { cycleFields, configure, createRecurringTemplate, requestCycle, syncCycleSettings, history,
    adoptLegacy, consumeReservation, prepareCycles, canStart, cycleBlocked };
};

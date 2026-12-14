window.Workbench.storeModules.recurring = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function normalizeSchedule(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.type === 'once') {
      const runAt = Number(raw.runAt);
      if (!Number.isFinite(runAt) || runAt <= 0) return null;
      return {
        type: 'once',
        runAt: runAt,
        lastTriggeredAt: Number.isFinite(Number(raw.lastTriggeredAt)) && Number(raw.lastTriggeredAt) > 0
          ? Number(raw.lastTriggeredAt)
          : null,
      };
    }
    if (raw.type === 'recurring') {
      const freq = ['daily', 'weekly', 'monthly'].indexOf(raw.frequency) !== -1 ? raw.frequency : 'daily';
      const weekday = Math.max(1, Math.min(7, parseInt(raw.weekday, 10) || 1));
      const dayOfMonth = Math.max(1, Math.min(31, parseInt(raw.dayOfMonth, 10) || 1));
      const hour = Math.max(0, Math.min(23, Number.isFinite(parseInt(raw.hour, 10)) ? parseInt(raw.hour, 10) : 9));
      const minute = Math.max(0, Math.min(59, Number.isFinite(parseInt(raw.minute, 10)) ? parseInt(raw.minute, 10) : 0));
      return {
        type: 'recurring',
        frequency: freq,
        weekday: weekday,
        dayOfMonth: dayOfMonth,
        hour: hour,
        minute: minute,
        configuredAt: Number.isFinite(Number(raw.configuredAt)) && Number(raw.configuredAt) > 0
          ? Number(raw.configuredAt)
          : null,
        lastTriggeredSlot: typeof raw.lastTriggeredSlot === 'string' ? raw.lastTriggeredSlot : '',
        lastTriggeredAt: Number.isFinite(Number(raw.lastTriggeredAt)) && Number(raw.lastTriggeredAt) > 0
          ? Number(raw.lastTriggeredAt)
          : null,
      };
    }
    return null;
  }

  function formatScheduleLabel(schedule) {
    const s = normalizeSchedule(schedule);
    if (!s) return '';
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    if (s.type === 'once') {
      const d = new Date(s.runAt);
      const label =
        pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes());
      return s.lastTriggeredAt ? ('⏰ 定时已执行 ' + label) : ('⏰ 定时 ' + label);
    }
    const hm = pad(s.hour) + ':' + pad(s.minute);
    if (s.frequency === 'weekly') {
      const wNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
      return '🔁 每' + (wNames[s.weekday] || '周一') + ' ' + hm;
    }
    if (s.frequency === 'monthly') {
      return '🔁 每月' + s.dayOfMonth + '日 ' + hm;
    }
    return '🔁 每天 ' + hm;
  }

  function isRecurringTask(task) {
    return Boolean(task && task.schedule && task.schedule.type === 'recurring');
  }

  // 归档、删除、恢复一张周期卡片后，这个周期计划实际会怎样：
  // active 为尚未接续的旧卡，next 为后续仍在调度，ended 为旧链已结束。
  function getRecurringPlanState(task) {
    if (task && task.sourceTemplateId) {
      const tpl = state.taskTemplates.find(t => t.id === task.sourceTemplateId);
      return tpl && tpl.autoRunEnabled ? 'next' : '';
    }
    if (!isRecurringTask(task)) return '';
    if (!task.cycleClosed) return 'active';
    const seen = {};
    let current = task;
    while (current && current.cycleClosed && !seen[current.id]) {
      seen[current.id] = true;
      const id = current.id;
      current = state.tasks.find(function (t) { return t.spawnedFromTaskId === id; });
    }
    if (current?.sourceTemplateId) return getRecurringPlanState(current) || 'ended';
    return current && isRecurringTask(current) && !current.cycleClosed && current.status !== STATUS.ARCHIVED && current.status !== STATUS.DELETED
      ? 'next' : 'ended';
  }

  function markScheduleTriggered(taskId, slotKey) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (target && target.cyclePending && String(target.plannedAt) === slotKey) {
      target.cyclePending = false;
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
      return domain.tasks.getTaskById(taskId);
    }
    if (!target || !target.schedule) return null;
    const now = Date.now();
    target.schedule.lastTriggeredAt = now;
    if (target.schedule.type === 'recurring') {
      target.schedule.lastTriggeredSlot = String(slotKey || '');
    }
    target.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function formatCycleLabel(ts) {
    const d = new Date(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  return {
    normalizeSchedule, formatScheduleLabel, isRecurringTask, getRecurringPlanState,
    markScheduleTriggered, formatCycleLabel
  };
};

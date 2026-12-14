window.Workbench.storeModules.numbering = function (state, domain) {
  'use strict';
  const { TASKS_KEY, TASK_CODE_REGISTRY_KEY } = domain.constants;

  function formatDateYYYYMMDD(ts) {
    const d = new Date(Number(ts) || Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return String(y) + m + day;
  }

  function extractTaskCodeStem(taskCode) {
    const m = String(taskCode || '').trim().match(/^(\d{4}_\d{8}_\d{4})_(?:M|S)\d*$/i);
    return m ? m[1] : '';
  }

  function resolveTaskOwnerEmployeeId(taskLike) {
    if (taskLike && taskLike.assigneeId) {
      const m = state.members.find(function (item) { return item.id === taskLike.assigneeId; });
      if (m && domain.registry.normalizeEmployeeId(m.employeeId)) return domain.registry.normalizeEmployeeId(m.employeeId);
    }
    if (taskLike && taskLike.publisherId) {
      const p = state.members.find(function (item) { return item.id === taskLike.publisherId; });
      if (p && domain.registry.normalizeEmployeeId(p.employeeId)) return domain.registry.normalizeEmployeeId(p.employeeId);
    }
    const owner = domain.members.getOwnerMember();
    if (owner && domain.registry.normalizeEmployeeId(owner.employeeId)) {
      return domain.registry.normalizeEmployeeId(owner.employeeId);
    }
    return '0000';
  }

  function registerExistingTaskCode(taskCode) {
    const raw = String(taskCode || '').trim();
    if (!raw) return;
    if (!state.taskCodeRegistry || typeof state.taskCodeRegistry !== 'object') {
      state.taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }
    if (!state.taskCodeRegistry.dailySeq) state.taskCodeRegistry.dailySeq = {};
    if (!state.taskCodeRegistry.subSeq) state.taskCodeRegistry.subSeq = {};
    if (!state.taskCodeRegistry.usedCodes) state.taskCodeRegistry.usedCodes = {};
    state.taskCodeRegistry.usedCodes[raw] = true;

    const m = raw.match(/^(\d{4}_\d{8})_(\d{4})_(M|S)(\d+)$/i);
    if (m) {
      const dayKey = m[1];
      const seqNum = parseInt(m[2], 10);
      const stem = dayKey + '_' + m[2];
      const kind = m[3].toUpperCase();
      const idxNum = parseInt(m[4], 10);
      if (Number.isFinite(seqNum)) {
        state.taskCodeRegistry.dailySeq[dayKey] = Math.max(parseInt(state.taskCodeRegistry.dailySeq[dayKey], 10) || 0, seqNum);
      }
      if (kind === 'S' && Number.isFinite(idxNum)) {
        state.taskCodeRegistry.subSeq[stem] = Math.max(parseInt(state.taskCodeRegistry.subSeq[stem], 10) || 0, idxNum);
      }
    }
  }

  function isTaskCodeUsed(code) {
    if (!code) return true;
    if (state.taskCodeRegistry && state.taskCodeRegistry.usedCodes && state.taskCodeRegistry.usedCodes[code]) return true;
    return state.tasks.some(function (t) { return t && t.taskCode === code; });
  }

  function allocateTaskCode(options) {
    const opts = options || {};
    const level = opts.taskLevel === 'sub' ? 'sub' : (opts.taskLevel === 'group' ? 'group' : 'main');
    if (!state.taskCodeRegistry || typeof state.taskCodeRegistry !== 'object') {
      state.taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }
    if (!state.taskCodeRegistry.dailySeq) state.taskCodeRegistry.dailySeq = {};
    if (!state.taskCodeRegistry.subSeq) state.taskCodeRegistry.subSeq = {};
    if (!state.taskCodeRegistry.usedCodes) state.taskCodeRegistry.usedCodes = {};

    // 子任务若关联有效主任务，继承主任务「员工ID_日期_第几个」前缀并顺延 S1、S2、S3...
    if (level === 'sub' && opts.parentTaskId) {
      const parentTask = state.tasks.find(function (t) { return t.id === opts.parentTaskId; });
      const parentStem = parentTask ? extractTaskCodeStem(parentTask.taskCode) : '';
      if (parentStem) {
        let subIdx = (parseInt(state.taskCodeRegistry.subSeq[parentStem], 10) || 0) + 1;
        let code = parentStem + '_S' + subIdx;
        while (isTaskCodeUsed(code)) {
          subIdx += 1;
          code = parentStem + '_S' + subIdx;
        }
        state.taskCodeRegistry.subSeq[parentStem] = subIdx;
        state.taskCodeRegistry.usedCodes[code] = true;
        domain.storage.writeStorage(TASK_CODE_REGISTRY_KEY, state.taskCodeRegistry);
        return { taskCode: code, subIndex: subIdx };
      }
    }

    const empId = resolveTaskOwnerEmployeeId(opts);
    const dateStr = formatDateYYYYMMDD(opts.createdAt || Date.now());
    const dayKey = empId + '_' + dateStr;
    let seq = (parseInt(state.taskCodeRegistry.dailySeq[dayKey], 10) || 0) + 1;
    let stem = dayKey + '_' + String(seq).padStart(4, '0');
    let subIndex = level === 'sub' ? 1 : 0;
    let suffix = level === 'sub' ? ('S' + subIndex) : (level === 'group' ? 'G0' : 'M0');
    let code = stem + '_' + suffix;

    while (isTaskCodeUsed(code)) {
      seq += 1;
      stem = dayKey + '_' + String(seq).padStart(4, '0');
      code = stem + '_' + suffix;
    }

    state.taskCodeRegistry.dailySeq[dayKey] = seq;
    if (level === 'sub') {
      state.taskCodeRegistry.subSeq[stem] = Math.max(parseInt(state.taskCodeRegistry.subSeq[stem], 10) || 0, subIndex);
    }
    state.taskCodeRegistry.usedCodes[code] = true;
    domain.storage.writeStorage(TASK_CODE_REGISTRY_KEY, state.taskCodeRegistry);
    return { taskCode: code, subIndex: subIndex };
  }

  function ensureTaskCodes() {
    let dirty = false;
    state.tasks.forEach(function (t) {
      if (t && t.taskCode) {
        registerExistingTaskCode(t.taskCode);
      }
    });

    const missing = state.tasks
      .filter(function (t) { return t && !t.taskCode; })
      .sort(function (a, b) {
        const la = a.taskLevel === 'sub' ? 1 : 0;
        const lb = b.taskLevel === 'sub' ? 1 : 0;
        if (la !== lb) return la - lb;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

    missing.forEach(function (t) {
      const alloc = allocateTaskCode({
        taskLevel: t.taskLevel,
        parentTaskId: t.parentTaskId,
        assigneeId: t.assigneeId,
        publisherId: t.publisherId,
        createdAt: t.createdAt,
      });
      t.taskCode = alloc.taskCode;
      t.subIndex = alloc.subIndex;
      dirty = true;
    });

    if (dirty) {
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }
    domain.storage.writeStorage(TASK_CODE_REGISTRY_KEY, state.taskCodeRegistry);
  }

  return {
    registerExistingTaskCode, allocateTaskCode, ensureTaskCodes
  };
};

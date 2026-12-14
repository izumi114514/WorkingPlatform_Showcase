window.Workbench.storeModules.stop = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  // 「切断中」：已经要求后台停下、后台还没确认。记录仍算执行中（所以不能重新执行、不能编辑步骤），
  // 另带 stopRequest = { mode, at, moveTo }。后台确认停下后由 finishRunStop 改成已切断，需要移动的这时才移动。
  function isRunStopping(log) {
    return Boolean(log && log.status === 'running' && log.stopRequest);
  }

  function isTaskStopping(task) {
    return Boolean(task && (task.executionLogs || []).some(isRunStopping));
  }

  function canStopTaskExecution(task) {
    if (!task || task.status !== STATUS.IN_PROGRESS) return false;
    const latest = Array.isArray(task.executionLogs) ? task.executionLogs[0] : null;
    return Boolean(latest && latest.status === 'running' && latest.executorType === 'ai' && !latest.stopRequest);
  }

  function cancelTaskRuns(id, logIds, options) {
    const task = state.tasks.find(function (t) { return t.id === id; });
    if (!task) return null;
    const ids = new Set(logIds);
    const now = Date.now();
    const opts = options && typeof options === 'object' ? options : {};
    const isManualStop = opts.mode === 'manual_stop';
    const summaryText = typeof opts.summary === 'string' && opts.summary.trim()
      ? opts.summary.trim()
      : (isManualStop ? '负责人手动切断本轮执行' : '移出任务，已取消本轮执行');
    // 后台已经做完、只是没通过质检或在等审批的执行：成品文件还在，取消时保留查看入口
    const keepOutput = new Set(opts.keepOutputIds || []);
    const logs = task.executionLogs || [];
    logs.forEach(function (log) {
      if (!ids.has(log.id) || log.status === 'completed') return;
      delete log.stopRequest;
      log.status = 'cancelled';
      log.liveStage = '';
      log.endedAt = log.endedAt || now;
      log.durationMs = Math.max(0, log.endedAt - (log.startedAt || now));
      log.summary = summaryText;
      if (isManualStop) log.cancelledBy = 'manual_stop';
      if (!keepOutput.has(log.id)) {
        log.output = '';
        log.files = [];
        log.workspaceDir = '';
        log.folderName = '';
      }
      if (log.approvalSnapshot && log.approvalSnapshot.status === 'pending') log.approvalSnapshot.status = 'cancelled';
      if (log.errorSnapshot && log.errorSnapshot.status === 'open') log.errorSnapshot.status = 'resolved';
    });
    if (logs[0] && ids.has(logs[0].id)) {
      if (task.approval && task.approval.status === 'pending') task.approval = null;
      if (task.errorReport && task.errorReport.status === 'open') task.errorReport = null;
    }
    if (task.isGroup && Array.isArray(task.groupItems)) {
      let touchedStep = false;
      task.groupItems.forEach(function (step) {
        if (!step || step.status === 'done') return;
        if (step.logId && ids.has(step.logId)) {
          step.status = 'pending';
          step.logId = null;
          touchedStep = true;
        }
      });
      if (touchedStep || (logs[0] && ids.has(logs[0].id))) {
        task.awaitingNextStep = false;
        domain.groups.syncGroupStep(task);
      }
    }
    task.awaitingSubtasks = false;
    task.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(task));
  }

  // 还有记录没停下时先不移动，等最后一条确认停下
  function moveAfterStop(task, moveTo) {
    if (!moveTo || task.status !== STATUS.IN_PROGRESS ||
      (task.executionLogs || []).some(function (log) { return log.status === 'running'; })) return;
    if (moveTo === STATUS.DELETED) domain.archive.deleteTask(task.id);
    else domain.lifecycle.moveTask(task.id, moveTo);
  }

  // 本地服务登记一次切断：stoppingIds 后台还没停，记「切断中」；cancelIds 已经停了或根本没启动，直接取消
  function requestRunStop(id, request) {
    const task = state.tasks.find(function (t) { return t.id === id; });
    if (!task || task.status === STATUS.DELETED) return null;
    const mode = request.mode === 'manual_stop' ? 'manual_stop' : 'move';
    const moveTo = mode === 'move' && request.moveTo ? String(request.moveTo) : '';
    const stopping = new Set(request.stoppingIds || []);
    const now = Date.now();
    (task.executionLogs || []).forEach(function (log) {
      if (!stopping.has(log.id) || log.status !== 'running') return;
      log.stopRequest = { mode: mode, at: (log.stopRequest && log.stopRequest.at) || now, moveTo: moveTo };
    });
    if (stopping.size) {
      task.updatedAt = now;
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }
    if ((request.cancelIds || []).length) {
      cancelTaskRuns(id, request.cancelIds, { mode: request.mode, keepOutputIds: request.keepOutputIds });
    }
    moveAfterStop(task, moveTo);
    return domain.tasks.getTaskById(id);
  }

  // 后台确认停下
  function finishRunStop(id, logId, options) {
    const task = state.tasks.find(function (t) { return t.id === id; });
    const log = task && (task.executionLogs || []).find(function (l) { return l.id === logId; });
    if (!log) return null;
    const request = log.stopRequest || {};
    const opts = options || {};
    cancelTaskRuns(id, [logId], { mode: opts.mode || request.mode, summary: opts.summary });
    moveAfterStop(task, request.moveTo);
    return domain.tasks.getTaskById(id);
  }

  // 切断之前就已经做完：按正常结果结算，不再算切断
  function clearRunStop(id, logId) {
    const task = state.tasks.find(function (t) { return t.id === id; });
    const log = task && (task.executionLogs || []).find(function (l) { return l.id === logId; });
    if (!log || !log.stopRequest) return;
    delete log.stopRequest;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
  }

  return {
    isRunStopping, isTaskStopping, canStopTaskExecution, cancelTaskRuns,
    requestRunStop, finishRunStop, clearRunStop
  };
};

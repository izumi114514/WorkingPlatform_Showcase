window.Workbench.storeModules.errors = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function reportTaskError(taskId, payload) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || target.status === STATUS.DELETED) return null;

    const now = Date.now();
    if (!Array.isArray(target.executionLogs)) {
      target.executionLogs = [];
    }
    const existingLog = payload.logId
      ? target.executionLogs.find(function (l) { return l.id === payload.logId; })
      : null;
    if (existingLog && existingLog.status === 'cancelled') return null;
    const newLogRs = existingLog ? null : domain.execution.computeNextRoundAndStep(target, {});

    target.status = STATUS.IN_PROGRESS;
    if (!target.startedAt) target.startedAt = now;
    target.archivedAt = null;
    target.updatedAt = now;

    const report = {
      id: domain.storage.generateId('err'),
      status: 'open', // 'open' | 'resolved' | 'retried'
      title: String(payload.title || '任务执行遇到无法解决的问题'),
      reason: String(payload.reason || '请查看执行日志了解具体报错信息'),
      humanAction: String(payload.humanAction || '请修改任务说明、补充必要资料或检查模型/网络配置后重新执行'),
      source: ['agent', 'quality'].includes(payload.source) ? payload.source : 'runtime',
      reporterName: String(payload.reporterName || 'AI 员工'),
      reporterRole: String(payload.reporterRole || ''),
      model: String(payload.model || ''),
      reportedAt: now,
      resolvedAt: null,
      resolutionNote: '',
    };

    target.errorReport = report;

    const errorSnap = {
      title: report.title,
      reason: report.reason,
      humanAction: report.humanAction,
      source: report.source,
      reporterName: report.reporterName,
      model: report.model,
      status: 'open',
      reportedAt: now,
      resolvedAt: null,
      resolutionNote: '',
    };

    if (existingLog) {
      const endTs = (typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : now;
      existingLog.status = 'failed';
      existingLog.liveStage = '';
      existingLog.endedAt = endTs;
      existingLog.durationMs = Math.max(0, endTs - (existingLog.startedAt || endTs));
      existingLog.error = report.title + '：' + report.reason;
      existingLog.summary = '任务报错等待处理：' + report.title;
      existingLog.errorSnapshot = errorSnap;
      if (payload.model) existingLog.model = payload.model;
      if (payload.output) existingLog.output = String(payload.output);
      if (payload.workspaceDir) existingLog.workspaceDir = String(payload.workspaceDir);
      if (payload.folderName) existingLog.folderName = String(payload.folderName);
      if (Array.isArray(payload.files)) existingLog.files = payload.files.slice();
      if (Array.isArray(payload.toolSteps)) existingLog.toolSteps = payload.toolSteps.slice();
    } else {
      const rn = newLogRs ? newLogRs.roundNumber : (target.executionLogs.length + 1);
      const sn = newLogRs ? newLogRs.stepNumber : 1;
      target.executionLogs.unshift({
        id: domain.storage.generateId('run'),
        roundNumber: rn,
        stepNumber: sn,
        runNumber: rn,
        triggerType: rn === 1 && sn === 1 ? 'initial' : 'manual_rerun',
        jobId: payload.jobId ? String(payload.jobId) : null,
        liveStage: '',
        status: 'failed',
        executorName: report.reporterName,
        executorRole: report.reporterRole,
        executorType: 'ai',
        tier: null,
        tierLabel: '',
        model: report.model || '未知模型',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        summary: '任务报错等待处理：' + report.title,
        errorSnapshot: errorSnap,
        output: String(payload.output || ''),
        error: report.title + '：' + report.reason,
      });
    }

    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) domain.review.syncParentMainTaskProgress(target.parentTaskId);
    return JSON.parse(JSON.stringify(target));
  }

  function resolveTaskError(taskId, mode, resolutionNote) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.errorReport) return null;

    domain.undo.trackUndo(TASKS_KEY, target);
    settleErrorReport(target, mode, resolutionNote);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // 把当前报错记为已处理（resolved 人工接手 / retried 已重新执行），同时写进对应执行记录
  function settleErrorReport(target, mode, resolutionNote) {
    const now = Date.now();
    const nextStatus = mode === 'retried' ? 'retried' : 'resolved';
    const noteText = String(resolutionNote || '').trim();
    target.errorReport.status = nextStatus;
    target.errorReport.resolvedAt = now;
    target.errorReport.resolutionNote = noteText;
    target.updatedAt = now;

    if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
      const targetLog = target.executionLogs.find(function (l) {
        return l && (l.errorSnapshot || l.status === 'failed');
      });
      if (targetLog) {
        if (!targetLog.errorSnapshot) {
          targetLog.errorSnapshot = {
            title: target.errorReport.title || '任务执行报错',
            reason: target.errorReport.reason || targetLog.error || '',
            humanAction: target.errorReport.humanAction || '',
            source: target.errorReport.source || 'runtime',
            reportedAt: target.errorReport.reportedAt || targetLog.endedAt || now,
          };
        }
        targetLog.errorSnapshot.status = nextStatus;
        targetLog.errorSnapshot.resolvedAt = now;
        targetLog.errorSnapshot.resolutionNote = noteText;
      }
    }
  }

  return {
    reportTaskError, resolveTaskError, settleErrorReport
  };
};

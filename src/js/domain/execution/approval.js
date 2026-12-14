window.Workbench.storeModules.approval = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function requestTaskApproval(taskId, payload) {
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
    const groupStep = domain.groups.getGroupActiveItem(target);
    if (target.isGroup && (!groupStep || (payload.logId && existingLog !== target.executionLogs[0]))) return null;
    const newApprRs = existingLog ? null : domain.execution.computeNextRoundAndStep(target, { isNewRework: Boolean(payload.isNewRework) });

    target.status = STATUS.IN_PROGRESS;
    if (!target.startedAt) target.startedAt = now;
    target.archivedAt = null;
    target.updatedAt = now;

    const pendingPublishTasks = groupStep ? [] : domain.supervisor.normalizePublishTaskProposals(payload.pendingPublishTasks);
    const publishApprovalOnly = Boolean(payload.publishApprovalOnly && pendingPublishTasks.length > 0);

    const approval = {
      id: payload.requestLogId ? 'appr_' + payload.requestLogId : domain.storage.generateId('appr'),
      status: 'pending',
      title: String(payload.title || '请求权限审批'),
      reason: String(payload.reason || ''),
      scope: String(payload.scope || '项目工作区'),
      outsideSandbox: Boolean(payload.outsideSandbox),
      proposedAction: String(payload.proposedAction || ''),
      requesterName: String(payload.requesterName || 'AI 员工'),
      requesterRole: String(payload.requesterRole || ''),
      permissionLabel: String(payload.permissionLabel || ''),
      model: String(payload.model || ''),
      tier: payload.tier || null,
      requestedAt: now,
      resolvedAt: null,
      decisionNote: '',
      reportRetry: payload.reportRetry || null,
      pendingPublishTasks: pendingPublishTasks,
      publishApprovalOnly: publishApprovalOnly,
      extraToolRounds: Number(payload.extraToolRounds) || 0,
    };

    target.approval = approval;
    if (payload.reportRetry && target.errorReport && target.errorReport.status === 'open') {
      const retryNote = payload.reportRetry.errorNote || '';
      target.errorReport.status = 'retried';
      target.errorReport.resolvedAt = now;
      target.errorReport.resolutionNote = retryNote;
      const openErrLog = target.executionLogs.find(function (l) {
        return l && ((l.errorSnapshot && l.errorSnapshot.status === 'open') || l.status === 'failed');
      });
      if (openErrLog && openErrLog.errorSnapshot && openErrLog.errorSnapshot.status === 'open') {
        openErrLog.errorSnapshot.status = 'retried';
        openErrLog.errorSnapshot.resolvedAt = now;
        openErrLog.errorSnapshot.resolutionNote = retryNote;
      }
    }

    // 若关联某次执行日志，将其状态同步为等待审批；否则新增一条待审批日志
    const apprSnap = {
      title: approval.title,
      reason: approval.reason,
      scope: approval.scope,
      outsideSandbox: approval.outsideSandbox,
      proposedAction: approval.proposedAction,
      requesterName: approval.requesterName,
      permissionLabel: approval.permissionLabel,
      model: approval.model,
      status: 'pending',
      requestedAt: now,
      resolvedAt: null,
      decisionNote: '',
      pendingPublishTasks: pendingPublishTasks,
      publishApprovalOnly: publishApprovalOnly,
      extraToolRounds: approval.extraToolRounds,
    };

    if (existingLog) {
      const endTs = (typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : now;
      existingLog.status = 'awaiting_approval';
      existingLog.liveStage = '';
      existingLog.endedAt = endTs;
      existingLog.durationMs = Math.max(0, endTs - (existingLog.startedAt || endTs));
      existingLog.summary = '触发权限审批：' + approval.title;
      existingLog.approvalSnapshot = apprSnap;
      if (payload.output) existingLog.output = String(payload.output);
      if (payload.workspaceDir) existingLog.workspaceDir = String(payload.workspaceDir);
      if (payload.folderName) existingLog.folderName = String(payload.folderName);
      if (Array.isArray(payload.files)) existingLog.files = payload.files.slice();
      if (Array.isArray(payload.toolSteps) && payload.toolSteps.length > 0) {
        existingLog.toolSteps = payload.toolSteps.slice();
      }
    } else {
      const rn = newApprRs ? newApprRs.roundNumber : (target.executionLogs.length + 1);
      const sn = newApprRs ? newApprRs.stepNumber : 1;
      target.executionLogs.unshift({
        id: domain.storage.generateId('run'),
        roundNumber: rn,
        stepNumber: sn,
        runNumber: rn,
        triggerType: target.groupRestartPending ? 'group_restart' :
          (payload.rework ? 'rework' : (payload.reportRetry ? 'error_retry' : (rn === 1 && sn === 1 ? 'initial' : 'manual_rerun'))),
        ...(groupStep ? { groupStepId: groupStep.id, groupRunId: target.groupRunId } : {}),
        jobId: payload.jobId ? String(payload.jobId) : null,
        liveStage: '',
        status: 'awaiting_approval',
        contentSignature: domain.fields.buildTaskContentSignature(target),
        executorName: approval.requesterName,
        executorRole: approval.requesterRole,
        executorType: 'ai',
        tier: approval.tier,
        tierLabel: payload.tierLabel || '',
        model: approval.model || '待调用',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        summary: '触发权限审批：' + approval.title,
        rework: payload.rework || null,
        approvalSnapshot: apprSnap,
        output: '',
        error: '',
      });
      if (groupStep) target.groupRestartPending = false;
    }

    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) domain.review.syncParentMainTaskProgress(target.parentTaskId);
    return JSON.parse(JSON.stringify(target));
  }

  function resolveTaskApproval(taskId, decision, decisionNote, reviewerName) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.approval || target.approval.status !== 'pending') return null;

    domain.undo.trackUndo(TASKS_KEY, target);
    const now = Date.now();
    const validDecision = decision === 'approved' ? 'approved' : 'rejected';
    target.approval.status = validDecision;
    target.approval.resolvedAt = now;
    target.approval.decisionNote = String(decisionNote || '').trim();
    target.approval.decisionBy = reviewerName ? 'AI 主管「' + reviewerName + '」' : '负责人';
    target.updatedAt = now;

    if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
      const latest = target.executionLogs[0];
      if (latest && latest.status === 'awaiting_approval') {
        latest.summary =
          target.approval.decisionBy + (validDecision === 'approved' ? '已批准审批' : '已驳回审批') +
          (target.approval.decisionNote ? '（' + target.approval.decisionNote + '）' : '');
        if (!latest.approvalSnapshot) {
          latest.approvalSnapshot = {
            title: target.approval.title || '请求权限审批',
            reason: target.approval.reason || '',
            scope: target.approval.scope || '',
            outsideSandbox: Boolean(target.approval.outsideSandbox),
            requestedAt: target.approval.requestedAt || latest.startedAt || now,
          };
        }
        latest.approvalSnapshot.status = validDecision;
        latest.approvalSnapshot.resolvedAt = now;
        latest.approvalSnapshot.decisionNote = target.approval.decisionNote;
        latest.approvalSnapshot.decisionBy = target.approval.decisionBy;
        if (validDecision === 'approved' && target.approval.extraToolRounds) {
          latest.status = 'running';
          latest.endedAt = null;
          latest.durationMs = null;
          latest.liveStage = '已批准追加轮次，恢复执行中…';
        }
        if (validDecision === 'rejected') {
          latest.status = 'failed';
          latest.error = '审批已驳回' + (target.approval.decisionNote ? '：' + target.approval.decisionNote : '');
        }
      }
    }

    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  return {
    requestTaskApproval, resolveTaskApproval
  };
};

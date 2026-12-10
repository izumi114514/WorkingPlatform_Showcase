(function (global) {
  'use strict';

  // 后台任务结算：把 server.py 后台任务的进度和结果写回任务卡片。
  // 只由本地服务通过 server_ops.cjs 调用（浏览器关着也能推进），与浏览器共用 store.js 的业务规则。
  // 这里不碰界面：返回的 outcome 只用于服务端日志。

  const Workbench = (global.Workbench = global.Workbench || {});

  function store() { return Workbench.store; }

  function isTerminal(job) {
    return Boolean(job) && ['completed', 'failed', 'cancelled'].indexOf(job.status) !== -1;
  }

  function findJobLog(task, job) {
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    return logs.find(function (log) { return log && log.jobId && log.jobId === job.jobId; }) ||
      (job.logId ? logs.find(function (log) { return log && log.id === job.logId; }) : null) ||
      null;
  }

  // 后台调度器触发、但卡片上还没有执行记录的定时任务（如提醒、审批挂起或服务中断后补登记）
  function ingestScheduledJob(task, job) {
    const S = Workbench.STATUS;
    if (task.cycleClosed || task.status === S.DELETED || task.status === S.ARCHIVED || task.status === S.REVIEW) {
      return null;
    }
    if (task.schedule) {
      store().markScheduleTriggered(task.id, job.scheduledSlot || String(job.startedAt || ''));
    }
    const human = Boolean(job.result && job.result.humanNotice);
    const started = store().startTaskExecution(task.id, human ? {
      executorName: job.memberName || '未指派',
      executorRole: job.memberRole || '',
      executorType: 'human',
      model: '人工执行',
      jobId: job.jobId,
      scheduledSlot: job.scheduledSlot,
      startedAt: job.startedAt,
      skipSnapshot: true,
      summary: '⏰ 后台定时任务已到设定时间，已自动移入进行中',
    } : {
      executorName: job.memberName || 'AI 员工',
      executorRole: job.memberRole || '',
      executorType: 'ai',
      model: job.model || '',
      jobId: job.jobId,
      scheduledAuto: true,
      scheduledSlot: job.scheduledSlot,
      liveStage: job.liveStage || '后台定时任务执行中...',
      startedAt: job.startedAt,
      skipSnapshot: true,
      summary: '⏰ 后台定时自动派发执行',
    });
    return started ? started.log : null;
  }

  function memberFor(task, job, log) {
    const member = task.assigneeId ? store().getMemberById(task.assigneeId) : null;
    return member || {
      id: task.assigneeId || '',
      name: job.memberName || (log && log.executorName) || 'AI 员工',
      role: job.memberRole || (log && log.executorRole) || '',
      permissionLevel: 'ask_important',
      workspaceDir: job.workspaceDir || '',
    };
  }

  function applyResult(task, log, job, member, result) {
    const taskId = task.id;
    const logId = log.id;
    const modelId = job.model || log.model || '';
    const permInfo = Workbench.PERMISSION_LEVELS[member.permissionLevel || 'ask_important'] ||
      Workbench.PERMISSION_LEVELS.ask_important;
    const endedAt = job.endedAt;

    // 1. 执行中提交的审批申请：留在「进行中」，等待负责人或主管处理
    if (result.approvalRequest) {
      if (result.text) {
        store().saveTaskAiResult(taskId, { text: result.text, model: result.model || modelId, assigneeName: member.name });
      }
      const pendingPub = !task.isGroup && Array.isArray(result.approvalRequest.pendingPublishTasks)
        ? result.approvalRequest.pendingPublishTasks
        : [];
      const isPubOnly = Boolean(result.approvalRequest.publishApprovalOnly && pendingPub.length > 0);
      store().requestTaskApproval(taskId, {
        logId: logId,
        title: result.approvalRequest.title || 'AI 执行中请求权限审批',
        reason: result.approvalRequest.reason || 'AI 员工在执行中遇到权限或沙盒边界问题',
        scope: result.approvalRequest.scope || '请查看详情说明',
        outsideSandbox: Boolean(result.approvalRequest.outsideSandbox),
        proposedAction: result.approvalRequest.proposedAction || '请负责人审批后继续执行',
        pendingPublishTasks: pendingPub,
        publishApprovalOnly: isPubOnly,
        extraToolRounds: (job.result && job.result.roundExtensionRounds) || 0,
        requesterName: member.name,
        requesterRole: member.role,
        permissionLabel: isPubOnly ? '历史发布审批' : permInfo.label,
        model: result.model || modelId,
        output: result.text || '',
        workspaceDir: result.workspaceDir || '',
        folderName: result.folderName || '',
        files: result.files || [],
        toolSteps: result.toolSteps || [],
        endedAt: endedAt,
      });
      return 'approval';
    }

    // 2. 报错：留在「进行中」，等待人工处理
    if (result.errorReport) {
      if (result.text) {
        store().saveTaskAiResult(taskId, { text: result.text, model: result.model || modelId, assigneeName: member.name });
      }
      store().reportTaskError(taskId, {
        logId: logId,
        title: result.errorReport.title || 'AI 员工遇到无法解决的问题',
        reason: result.errorReport.reason || '任务在执行过程中受阻，无法自行完成',
        humanAction: result.errorReport.humanAction || '请负责人修改任务说明、补充资料或人工处理后重试',
        source: 'agent',
        reporterName: member.name,
        reporterRole: member.role,
        model: result.model || modelId,
        output: result.text || '',
        workspaceDir: result.workspaceDir || '',
        folderName: result.folderName || '',
        files: result.files || [],
        toolSteps: result.toolSteps || [],
        endedAt: endedAt,
      });
      return 'error';
    }

    // 3. 正常交付：后台已落盘产出，进入「待验收」
    const wsDir = result.workspaceDir || member.workspaceDir || store().buildWorkspaceDir(member.name, member.id);
    const savedRelPath = result.relativePath || ('workspaces/' + wsDir + '/outputs/output.md');
    const savedFolder = result.folderName || '';
    const generatedFiles = Array.isArray(result.files) ? result.files.slice() : [];
    const toolSteps = Array.isArray(result.toolSteps) ? result.toolSteps : [];
    const deliverableCount = generatedFiles.filter(function (path) {
      return String(path).startsWith('结果展示/');
    }).length;
    const isSubtaskTarget = Boolean(task.taskLevel === 'sub' || task.parentTaskId);
    // 仅保留 M → S 两级：S 级子任务不能继续转派
    const hasPublishedTasks = !task.isGroup && !isSubtaskTarget &&
      Array.isArray(result.publishedTasks) && result.publishedTasks.length > 0;
    const completed = store().completeTaskExecution(taskId, logId, {
      output: result.text || '',
      model: result.model || modelId,
      assigneeName: member.name,
      workspaceDir: wsDir,
      folderName: savedFolder,
      files: generatedFiles,
      fileGroups: result.fileGroups || {},
      toolSteps: toolSteps,
      autoComplete: !hasPublishedTasks,
      awaitingSubtasks: hasPublishedTasks,
      endedAt: endedAt,
      summary: hasPublishedTasks
        ? ('主管阶段已交付（' + deliverableCount + ' 份成品），已派发 ' + result.publishedTasks.length + ' 条必做子任务，等待子任务交付')
        : (toolSteps.length > 0
          ? ('AI 工具执行完成（' + toolSteps.length + ' 步 · ' + deliverableCount + ' 份成品）')
          : 'AI 执行完成'),
    });
    if (!completed) return 'skipped';

    store().addMemberOutput(wsDir, {
      taskId: task.id,
      taskTitle: task.title,
      folderName: savedFolder,
      fileName: 'output.md',
      relativePath: savedRelPath,
      model: result.model || modelId,
      content: result.text || '',
      savedToDisk: true,
    });

    if (hasPublishedTasks) {
      const created = store().createPublishedTasksFromManager(
        taskId, member, result.publishedTasks, 'pub_' + (job.jobId || logId || taskId)
      );
      if (created.length === 0) store().syncParentMainTaskProgress(taskId);
      return 'delivered_with_subtasks';
    }
    return 'delivered';
  }

  function finalize(task, log, job) {
    if (task.isGroup && ((job.groupStepId && log.groupStepId && job.groupStepId !== log.groupStepId) ||
        (job.groupRunId && log.groupRunId && job.groupRunId !== log.groupRunId))) {
      store().reportTaskError(task.id, {
        logId: log.id, source: 'runtime', title: '后台步骤与当前任务组不一致',
        reason: '本次后台结果属于其他步骤或轮次。', humanAction: '请通过「重试本步」重新执行当前步骤。',
      });
      return 'group_mismatch';
    }
    if (job.result && job.result.roundExtensionRounds && log.approvalSnapshot &&
        log.approvalSnapshot.extraToolRounds && log.approvalSnapshot.status === 'approved') {
      return 'waiting_resume';
    }
    if (job.status === 'cancelled') {
      store().cancelTaskRuns(task.id, [log.id], {
        mode: job.cancelReason === 'manual_stop' ? 'manual_stop' : '',
        summary: job.cancelSummary || '',
      });
      return 'cancelled';
    }
    if (job.result && job.result.humanNotice) return 'human_notice';

    const member = memberFor(task, job, log);
    if (job.result && typeof job.result === 'object') {
      const parsed = Workbench.gemini.parseAgentSignals(job.result.text || '');
      const normalized = {
        text: parsed.cleanText,
        model: job.result.model || job.model || log.model || '',
        approvalRequest: job.result.approvalRequest || parsed.approvalRequest,
        errorReport: job.result.errorReport || parsed.errorReport,
        publishedTasks: Array.isArray(job.result.publishedTasks) ? job.result.publishedTasks : [],
        workspaceDir: job.result.workspaceDir || job.workspaceDir || '',
        folderName: job.result.folderName || job.folderName || '',
        relativePath: job.result.relativePath || '',
        files: Array.isArray(job.result.files) ? job.result.files : [],
        fileGroups: job.result.fileGroups || {},
        toolSteps: Array.isArray(job.result.toolSteps) ? job.result.toolSteps : (Array.isArray(job.toolSteps) ? job.toolSteps : []),
      };
      if (job.status === 'failed' && !normalized.errorReport && !normalized.approvalRequest) {
        normalized.errorReport = {
          title: '任务执行报错',
          reason: job.error || '后台执行失败，请检查模型或网络状态',
          humanAction: '请检查 API Key、网络或本地服务状态，或在下方补充修改指引后点击「按说明重新执行」。',
        };
      }
      return applyResult(task, log, job, member, normalized);
    }

    // 后台线程异常或服务重启中断（没有结果）
    const errMsg = job.error || '后台执行失败，请检查模型配置或网络';
    store().reportTaskError(task.id, {
      logId: log.id,
      title: errMsg.indexOf('中断') !== -1 ? '后台任务被服务关闭中断' : '任务执行报错',
      reason: errMsg,
      humanAction: '请确认 start.bat 黑窗口正常运行，在下方补充修改指引后点击「按说明重新执行」，或标记已人工接手。',
      source: 'runtime',
      reporterName: member.name,
      reporterRole: member.role,
      model: job.model || log.model || '',
      workspaceDir: job.workspaceDir || '',
      folderName: job.folderName || '',
      toolSteps: Array.isArray(job.toolSteps) ? job.toolSteps : [],
      endedAt: job.endedAt,
    });
    return 'runtime_error';
  }

  // 把一个后台任务的最新状态并入对应卡片。可重复调用：已结算的记录不会再改。
  function reconcileJob(job) {
    const task = job && job.taskId ? store().getTaskById(job.taskId) : null;
    if (!task) return { outcome: 'no_task' };
    if (task.outputsClearedAt && (Number(job.startedAt) || 0) <= task.outputsClearedAt) {
      return { outcome: 'already_settled' };
    }
    let log = findJobLog(task, job);
    if (!log) {
      if (job.triggerSource !== 'schedule' || job.status === 'cancelling' || job.status === 'cancelled') {
        return { outcome: 'no_log' };
      }
      log = ingestScheduledJob(task, job);
      if (!log) return { outcome: 'not_ingested' };
    }
    if (log.status !== 'running' && log.status !== 'awaiting_approval') {
      return { outcome: 'already_settled' };
    }
    if (log.status === 'running' && log.jobId !== job.jobId) {
      store().attachJobIdToLog(task.id, log.id, job.jobId, job.liveStage,
        { roundNumber: job.roundNumber, stepNumber: job.stepNumber });
    }
    if (job.status === 'running' || job.status === 'cancelling') {
      store().updateRunningLogProgress(task.id, log.id, job.liveStage || '后台执行中...', job.toolSteps);
      return { outcome: 'progress' };
    }
    if (!isTerminal(job)) {
      return { outcome: 'waiting' };
    }
    if (log.status !== 'running') {
      return { outcome: 'already_settled' };
    }
    const latest = store().getTaskById(task.id);
    const latestLog = findJobLog(latest, job);
    return { outcome: finalize(latest, latestLog, job) };
  }

  // 定时任务到点：先在卡片上登记执行记录与槽位，再由服务端启动后台任务
  function beginScheduledRun(args) {
    const task = store().getTaskById(args.taskId);
    const S = Workbench.STATUS;
    if (!task || task.cycleClosed || task.status === S.DELETED || task.status === S.ARCHIVED) return null;
    store().markScheduleTriggered(task.id, args.slot);
    const started = store().startTaskExecution(task.id, {
      executorName: args.memberName || 'AI 员工',
      executorRole: args.memberRole || '',
      executorType: 'ai',
      model: args.model || '',
      scheduledAuto: true,
      scheduledSlot: args.slot,
      liveStage: '后台定时任务启动中...',
      skipSnapshot: true,
      summary: '⏰ 后台定时自动派发执行',
    });
    if (!started) return null;
    store().markBackendSubmission(task.id, started.log.id);
    const fresh = store().getTaskById(task.id);
    // 与手动执行用同一个入口拼装请求，定时任务才不会少带素材、动效模式、前序产出或任务组步骤
    let request = null;
    let requestError = '';
    try {
      request = Workbench.gemini.buildAgentRequest(fresh, store().getMemberById(fresh.assigneeId), {
        roundNumber: started.log.roundNumber,
        stepNumber: started.log.stepNumber,
        scheduledSlot: args.slot,
      });
    } catch (err) {
      requestError = String((err && err.message) || err);
    }
    return {
      logId: started.log.id,
      roundNumber: started.log.roundNumber,
      stepNumber: started.log.stepNumber,
      task: fresh,
      request: request,
      requestError: requestError,
    };
  }

  // 自动工作流：哪些任务组的上一步已完成、可以由本地服务接着执行下一步
  function listAutoWorkflowDue() {
    return store().getTasks().filter(function (task) {
      return task.isGroup && task.autoWorkflow && !store().autoWorkflowBlocker(task);
    }).map(function (task) {
      const next = store().getGroupActiveItem(task);
      return { taskId: task.id, stepId: next.id, assigneeId: next.assigneeId };
    });
  }

  // 自动执行下一步：和定时派发一样，先在卡片上登记执行记录，再由服务端启动后台任务
  function beginAutoWorkflowStep(args) {
    const task = store().getTaskById(args.taskId);
    if (!task || store().autoWorkflowBlocker(task)) return null;
    const next = store().getGroupActiveItem(task);
    if (!next || next.id !== args.stepId) return null;
    const started = store().startTaskExecution(task.id, {
      executorName: args.memberName || 'AI 员工',
      executorRole: args.memberRole || '',
      executorType: 'ai',
      model: args.model || '',
      triggerType: 'auto_workflow',
      liveStage: '自动工作流：启动下一步...',
      skipSnapshot: true,
      summary: '⚙ 自动工作流执行下一步',
    });
    if (!started) return null;
    store().markBackendSubmission(task.id, started.log.id);
    const fresh = store().getTaskById(task.id);
    let request = null;
    let requestError = '';
    try {
      request = Workbench.gemini.buildAgentRequest(fresh, store().getMemberById(fresh.assigneeId), {
        roundNumber: started.log.roundNumber,
        stepNumber: started.log.stepNumber,
        triggerType: 'auto_workflow',
      });
    } catch (err) {
      requestError = String((err && err.message) || err);
    }
    return { logId: started.log.id, task: fresh, request: request, requestError: requestError };
  }

  // 找出卡片上「进行中」却在后台找不到对应任务的执行记录，转为报错，避免一直转圈
  function reportOrphanLogs(args) {
    const known = {};
    (args.jobIds || []).forEach(function (id) { known[id] = true; });
    const knownLogs = {};
    (args.jobLogIds || []).forEach(function (id) { knownLogs[id] = true; });
    const now = Number(args.now) || Date.now();
    const graceMs = Number(args.graceMs) || 60000;
    let count = 0;
    store().getTasks().forEach(function (task) {
      if (task.status !== Workbench.STATUS.IN_PROGRESS) return;
      (task.executionLogs || []).forEach(function (log) {
        if (!log || log.status !== 'running' || log.executorType !== 'ai') return;
        let lost = false;
        if (log.jobId) {
          lost = !known[log.jobId];
        } else if (log.backendSubmissionAt) {
          lost = !knownLogs[log.id] && now - log.backendSubmissionAt > graceMs;
        }
        if (!lost) return;
        store().reportTaskError(task.id, {
          logId: log.id,
          title: '后台任务记录已丢失',
          reason: log.jobId ? '本地服务中未找到对应的后台任务。' : '本地服务未收到这次提交。',
          humanAction: '请点击「按说明重新执行」重新发起该任务。',
          source: 'runtime',
          reporterName: log.executorName || 'AI 员工',
          reporterRole: log.executorRole || '',
          model: log.model || '',
        });
        count += 1;
      });
    });
    return count;
  }

  Workbench.settlement = {
    reconcileJob: reconcileJob,
    beginScheduledRun: beginScheduledRun,
    listAutoWorkflowDue: listAutoWorkflowDue,
    beginAutoWorkflowStep: beginAutoWorkflowStep,
    reportOrphanLogs: reportOrphanLogs,
  };
})(typeof window !== 'undefined' ? window : globalThis);

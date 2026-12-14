(function (global) {
  'use strict';

  // 本地服务负责后台任务的调度与结算。浏览器仅为直连结果调用 settleDirectResult。
  // 两个入口共用 applyResult 处理审批、报错、质检和交付，界面只展示结果。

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

  // 「YYYY-MM-DD HH:MM」或单次定时的毫秒时间 → 毫秒时间；看不懂返回 0
  function slotTime(slot) {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(slot);
    return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : (Number(slot) || 0);
  }

  // 这个计划槽位现在还能不能派发。扫描到期和真正派发之间，负责人可能已经手动执行、改期、取消计划或换人，
  // 所以登记执行记录的同一次操作里要按最新卡片再判断一次；数据冲突重试时也会重新判断
  function canDispatchSlot(task, slot, memberId) {
    const S = Workbench.STATUS;
    const plan = task && task.schedule;
    const at = slotTime(String(slot || ''));
    if (task && task.cyclePending) {
      return at > 0 && task.plannedAt === at && !task.cycleClosed &&
        (memberId === undefined || (task.assigneeId || '') === (memberId || '')) &&
        task.approval?.status !== 'pending' && store().canStartCycle(task);
    }
    if (!plan || !at || task.cycleClosed) return false;
    if (task.status !== S.TODO && !(plan.type === 'recurring' && task.status === S.DONE)) return false;
    if (task.approval && task.approval.status === 'pending') return false;
    if (memberId !== undefined && (task.assigneeId || '') !== (memberId || '')) return false;
    const logs = task.executionLogs || [];
    if (logs.some(function (log) {
      return (log.status === 'running' && log.executorType === 'ai') || log.scheduledSlot === slot;
    })) return false;
    if (plan.type === 'once') return !plan.lastTriggeredAt && plan.runAt === at;

    const day = new Date(at);
    if (plan.hour !== day.getHours() || plan.minute !== day.getMinutes() || plan.lastTriggeredSlot === slot) return false;
    if (plan.frequency === 'weekly' && plan.weekday !== (day.getDay() || 7)) return false;
    if (plan.frequency === 'monthly') {
      const lastDay = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
      if (Math.min(plan.dayOfMonth, lastDay) !== day.getDate()) return false;
    }
    // 到点之后已经手动执行或完成过，这一次不再补跑
    return Math.max(Number(logs[0] && logs[0].startedAt) || 0, Number(task.completedAt) || 0) < at;
  }

  // 后台调度器触发、但卡片上还没有执行记录的定时任务（如提醒、审批挂起或服务中断后补登记）
  function ingestScheduledJob(task, job) {
    const S = Workbench.STATUS;
    if (task.cycleClosed || task.status === S.DELETED || task.status === S.ARCHIVED || task.status === S.REVIEW) {
      return null;
    }
    // 旧版留下的提醒、待审批或缺模型记录，还没有真正执行；计划已变化或换了人就不再移动卡片（新版由 launch-gate.js 直接落卡）
    if (!job.logId && job.scheduledSlot && !canDispatchSlot(task, job.scheduledSlot, job.memberId)) return null;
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

  function settleDirectResult(taskId, logId, member, model, result, savedToDisk) {
    const task = store().getTaskById(taskId);
    if (!task || task.status === Workbench.STATUS.DELETED) return 'skipped';
    const log = (task.executionLogs || []).find(function (l) { return l.id === logId; });
    if (!log || log.status !== 'running' || log.jobId) return 'skipped';
    return applyResult(task, log, { model: model, result: result }, member, result, savedToDisk);
  }

  function applyResult(task, log, job, member, result, savedToDisk = true) {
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

    // 只重新质检：成品沿用原来那次执行的，后台只带回新的质检结果
    if (log.recheckOfLogId) {
      const source = (task.executionLogs || []).find(function (entry) { return entry.id === log.recheckOfLogId; });
      if (source) {
        const delivery = source.qualityDelivery || {};
        const merged = (source.files || []).slice();
        (result.files || []).forEach(function (path) { if (merged.indexOf(path) === -1) merged.push(path); });
        result = Object.assign({}, result, {
          text: source.output || '', model: source.model || result.model,
          workspaceDir: source.workspaceDir, folderName: source.folderName, files: merged,
          fileGroups: delivery.fileGroups || {}, publishedTasks: delivery.publishedTasks || [],
          relativePath: delivery.relativePath || '', toolSteps: source.toolSteps || [],
        });
      }
    }

    // 3. AI 质检：没通过、没做成、或设置了质检却没收到结果，都不能当作正常交付
    let qualityRecord = null;
    if (log.qualityPlan || result.qualityCheck) {
      qualityRecord = store().buildQualityRecord(result.qualityCheck, log.qualityPlan);
      if (qualityRecord.status !== 'passed') {
        const action = store().settleQualityFailure(taskId, {
          logId: logId,
          qualityCheck: qualityRecord,
          retryBlocker: store().needsLaunchApproval(member)
            ? '执行人的权限是「向我申请」，需要你确认后才能重做。' : '',
          reporterName: qualityRecord.reviewerName,
          reporterRole: '质检员',
          model: result.model || modelId,
          output: result.text || '',
          workspaceDir: result.workspaceDir || '',
          folderName: result.folderName || '',
          relativePath: result.relativePath || '',
          files: result.files || [],
          fileGroups: result.fileGroups || {},
          publishedTasks: result.publishedTasks || [],
          toolSteps: result.toolSteps || [],
          endedAt: endedAt,
        });
        return action === 'retry' ? 'quality_retry' : 'quality_failed';
      }
    }

    // 4. 正常交付：后台已落盘产出，进入「待验收」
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
      qualityCheck: qualityRecord,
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
      savedToDisk: savedToDisk,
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
    // 已要求切断，后台确认停下；服务中途重启、没有留下结果的也算停下
    if (job.status === 'cancelled' || (store().isRunStopping(log) && job.status === 'failed' && !job.result)) {
      store().finishRunStop(task.id, log.id, {
        mode: job.cancelReason === 'manual_stop' ? 'manual_stop' : '',
        summary: job.cancelSummary || '',
      });
      return 'cancelled';
    }
    store().clearRunStop(task.id, log.id);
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
        qualityCheck: job.result.qualityCheck || null,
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
      humanAction: '请确认' + Workbench.host.service + '正常运行，在下方补充修改指引后点击「按说明重新执行」，或标记已人工接手。',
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

  // 自动工作流：哪些任务组的上一步已完成、可以由本地服务接着执行下一步
  function listAutoWorkflowDue() {
    return store().getTasks().filter(function (task) {
      return task.isGroup && task.autoWorkflow && !store().autoWorkflowBlocker(task);
    }).map(function (task) {
      const next = store().getGroupActiveItem(task);
      return { taskId: task.id, stepId: next.id, assigneeId: next.assigneeId };
    });
  }

  // AI 质检的后续：哪些任务要自动重做或只重新质检。失效的待办（任务已移走、已由人处理）顺手清掉
  function listQualityFollowUps() {
    return store().getTasks().filter(function (task) { return task.qualityFollowUp; }).map(function (task) {
      const follow = store().getQualityFollowUp(task);
      if (!follow) {
        store().clearQualityFollowUp(task.id);
        return null;
      }
      return { taskId: task.id, kind: follow.kind, logId: follow.log.id, assigneeId: task.assigneeId };
    }).filter(Boolean);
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
        if (store().isRunStopping(log)) {
          store().finishRunStop(task.id, log.id);
          count += 1;
          return;
        }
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
    settleDirectResult: settleDirectResult,
    reconcileJob: reconcileJob,
    canDispatchSlot: canDispatchSlot,
    listAutoWorkflowDue: listAutoWorkflowDue,
    listQualityFollowUps: listQualityFollowUps,
    reportOrphanLogs: reportOrphanLogs,
  };
})(typeof window !== 'undefined' ? window : globalThis);

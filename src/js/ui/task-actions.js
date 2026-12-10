// 任务流转与执行：移动 / 恢复 / 彻底删除、派发执行、后台任务对账、审批续跑、主管自动处理。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自 core.js 的共享常量
  const runningAiTaskIds = U.runningAiTaskIds;

  // 来自其他文件的函数
  function closeTaskModal() { return U.closeTaskModal.apply(this, arguments); }
  function formatDuration() { return U.formatDuration.apply(this, arguments); }
  function getLastSuccessfulExecution() { return U.getLastSuccessfulExecution.apply(this, arguments); }
  function getLatestExecution() { return U.getLatestExecution.apply(this, arguments); }
  function getRework() { return U.getRework.apply(this, arguments); }
  function isTaskAiRunning() { return U.isTaskAiRunning.apply(this, arguments); }
  function openGeminiModal() { return U.openGeminiModal.apply(this, arguments); }
  function openMemberModal() { return U.openMemberModal.apply(this, arguments); }
  function openReexecuteModal() { return U.openReexecuteModal.apply(this, arguments); }
  function refreshTaskModalHeaderAndLogs() { return U.refreshTaskModalHeaderAndLogs.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function resolveRunDelivery() { return U.resolveRunDelivery.apply(this, arguments); }
  function noteCardMove() { return U.noteCardMove.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }

  let pendingPurgeTaskId = null;
  const movingTasks = new Map();
  const pendingJobStarts = new Map();
  const directRuns = new Map();
  const pendingJobCleanups = new Set();
  const applyingSupervisorReviews = new Set();
  let managerAutomationTimer = null;
  let pendingRunningTaskMove = null;
  let backendSchedulerOnline = false;
  let initialJobsReconciled = false;
  let jobPollTimer = null;
  let isPollingJobs = false;

  // -------------------- 任务弹窗逻辑 --------------------

  function handleMoveTask(taskId, nextStatus) {
    const prevTask = Workbench.store.getTaskById(taskId);
    if (!prevTask || prevTask.status === nextStatus || movingTasks.has(taskId)) return;
    const STATUS = Workbench.STATUS;
    if (nextStatus === STATUS.DONE) {
      if (prevTask.status === STATUS.REVIEW) {
        S.pendingTaskReview = { id: prevTask.id, updatedAt: prevTask.updatedAt };
        els.taskReviewMessage.textContent = '确认「' + prevTask.title + '」的交付通过验收？确认后移入「已完成」。';
        els.projectReviewSyncBtn.hidden = !Workbench.store.getProjectDelivery(prevTask, 'all', true);
        els.taskReviewDialog.returnValue = '';
        els.taskReviewDialog.showModal();
      } else if (prevTask.status === STATUS.ARCHIVED &&
        (!prevTask.archivedFromStatus || prevTask.archivedFromStatus === STATUS.DONE)) {
        commitTaskMove(taskId, nextStatus);
      } else {
        showToast('请先将任务提交到「待验收」。', { undoable: false });
      }
      return;
    }
    if (nextStatus === STATUS.REVIEW) {
      if (Workbench.store.canSubmitTaskForReview(prevTask)) {
        commitTaskMove(taskId, nextStatus);
      } else {
        showToast('请先完成本次执行和交付。', { undoable: false });
      }
      return;
    }
    if (prevTask.status === STATUS.REVIEW && nextStatus === STATUS.ARCHIVED) {
      showToast('请先确认验收，再归档。', { undoable: false });
      return;
    }
    if (prevTask.status === Workbench.STATUS.IN_PROGRESS) {
      pendingRunningTaskMove = { mode: 'move', taskId: taskId, nextStatus: nextStatus, trigger: document.activeElement };
      if (els.moveRunningTaskTitle) els.moveRunningTaskTitle.textContent = '任务进行中，是否确认移动？';
      els.moveRunningTaskMessage.textContent = '将「' + prevTask.title + '」移入「' + Workbench.STATUS_META[nextStatus].label + '」？';
      if (els.moveRunningTaskHelp) els.moveRunningTaskHelp.textContent = '确认后会取消本轮执行并清理未完成产出。此前已交付的版本会保留。';
      els.moveRunningTaskConfirm.textContent = '确认移动';
      els.moveRunningTaskError.hidden = true;
      els.moveRunningTaskBackdrop.hidden = false;
      els.moveRunningTaskBack.focus();
      return;
    }
    commitTaskMove(taskId, nextStatus);
  }

  function handleStopRunningTask(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task || movingTasks.has(taskId)) return;
    if (!Workbench.store.canStopTaskExecution(task) && !isTaskAiRunning(taskId)) {
      showToast('当前任务没有正在运行的 AI 执行。', { undoable: false });
      return;
    }
    const activeStep = task.isGroup ? Workbench.store.getGroupActiveItem(task) : null;
    const stepIndex = activeStep && Array.isArray(task.groupItems)
      ? task.groupItems.findIndex(function (it) { return it && it.id === activeStep.id; })
      : -1;
    pendingRunningTaskMove = { mode: 'stop', taskId: taskId, nextStatus: null, trigger: document.activeElement };
    if (els.moveRunningTaskTitle) els.moveRunningTaskTitle.textContent = '确认手动切断当前执行？';
    els.moveRunningTaskMessage.textContent = activeStep
      ? ('立即切断任务组「' + task.title + '」第 ' + (stepIndex + 1) + ' 步「' + (activeStep.title || '未命名步骤') + '」的执行？')
      : ('立即切断「' + task.title + '」当前正在运行的 AI 执行？');
    if (els.moveRunningTaskHelp) {
      els.moveRunningTaskHelp.textContent = task.isGroup
        ? '切断后会立即终止后台模型与工具调用，并清理本步未完成产出；任务组留在「进行中」，此前已完成的步骤会完整保留。'
        : '切断后会立即终止后台模型与工具调用，并清理本轮未完成产出；任务留在「进行中」，可随时调整要求或重新执行。';
    }
    els.moveRunningTaskConfirm.textContent = '确认切断';
    els.moveRunningTaskError.hidden = true;
    els.moveRunningTaskBackdrop.hidden = false;
    els.moveRunningTaskBack.focus();
  }

  function isGroupHumanStepRunning(task) {
    const latest = getLatestExecution(task);
    return Boolean(task && task.isGroup && task.status === Workbench.STATUS.IN_PROGRESS &&
      latest && latest.status === 'running' && latest.executorType === 'human');
  }

  function handleCompleteGroupStep(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!isGroupHumanStepRunning(task)) return;
    const result = Workbench.store.completeTaskExecution(taskId, getLatestExecution(task).id, {
      summary: '负责人确认本步完成',
    });
    if (!result) return;
    // 完成一步或全部完成，都由看板渲染时的完成提醒（提示音 + 通知）说明
    renderAll();
    if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) refreshTaskModalHeaderAndLogs(result);
  }

  function closeRunningTaskMove(restoreFocus) {
    const move = pendingRunningTaskMove;
    pendingRunningTaskMove = null;
    els.moveRunningTaskBackdrop.hidden = true;
    if (restoreFocus && move && move.trigger && move.trigger.isConnected) move.trigger.focus();
  }

  async function confirmRunningTaskMove() {
    const move = pendingRunningTaskMove;
    if (!move || movingTasks.has(move.taskId)) return;
    const { taskId, nextStatus } = move;
    const isStopOnly = move.mode === 'stop';
    let finishMove;
    movingTasks.set(taskId, new Promise(function (resolve) { finishMove = resolve; }));
    els.moveRunningTaskBack.disabled = true;
    els.moveRunningTaskConfirm.disabled = true;
    els.moveRunningTaskError.hidden = true;

    try {
      const start = pendingJobStarts.get(taskId);
      const submitted = start ? await start.promise.catch(function () { return null; }) : null;
      const direct = directRuns.get(taskId);
      if (direct && direct.commit) await direct.commit.catch(function () {});

      const task = Workbench.store.getTaskById(taskId);
      if (!task) {
        closeRunningTaskMove(false);
        return;
      }
      const latest = getLatestExecution(task);
      const runs = isStopOnly
        ? (task.executionLogs || []).filter(function (log) {
            return log && log.status === 'running' && log.executorType === 'ai';
          })
        : (task.executionLogs || []).filter(function (log) {
            return log.status === 'running' || (
              (log === latest || (latest && latest.roundNumber && log.roundNumber === latest.roundNumber)) &&
              (log.status === 'failed' || log.status === 'awaiting_approval')
            );
          });
      const backendRuns = runs.filter(function (log) {
        return log.executorType === 'ai' && (!direct || direct.logId !== log.id);
      }).map(function (log) {
        const submittedJob = start && start.logId === log.id && submitted && submitted.job;
        return { jobId: log.jobId || (submittedJob && submittedJob.jobId) || '', logId: log.id,
          submissionPending: Boolean(log.backendSubmissionAt) };
      });
      const checkBackend = isStopOnly
        ? (backendSchedulerOnline || backendRuns.some(function (run) { return run.jobId || run.submissionPending; })) && backendRuns.length > 0
        : ((backendSchedulerOnline && (task.schedule || backendRuns.length)) ||
            backendRuns.some(function (run) { return run.jobId || run.submissionPending; }));
      const outcomes = checkBackend
        ? await Workbench.agentJobs.cancelRuns(taskId, backendRuns, isStopOnly ? { reason: 'manual_stop' } : null)
        : [];
      let delivered = false;
      let cleanupPending = false;
      let cleanupError = '';
      outcomes.forEach(function (outcome) {
        if (outcome.status === 'delivered') {
          delivered = true;
          const log = runs.find(function (run) { return run.jobId === outcome.jobId || run.id === outcome.logId; });
          if (log && outcome.delivery) {
            Workbench.store.completeTaskExecution(taskId, log.id, Object.assign({}, outcome.delivery, { autoComplete: task.isGroup }));
          }
        } else if (outcome.status === 'cancelling') {
          pendingJobCleanups.add(outcome.jobId);
          cleanupPending = true;
        } else if (outcome.cleanupError) {
          cleanupError = outcome.cleanupError;
        }
      });
      if (direct) direct.controller.abort();
      const cancelIds = runs.map(function (log) { return log.id; });
      if (cancelIds.length) {
        Workbench.store.cancelTaskRuns(
          taskId,
          cancelIds,
          isStopOnly ? { mode: 'manual_stop', summary: '负责人手动切断本轮执行' } : null
        );
      }
      delete runningAiTaskIds[taskId];
      closeRunningTaskMove(isStopOnly);
      if (isStopOnly) {
        const latestTask = Workbench.store.getTaskById(taskId);
        renderAll();
        if (latestTask && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
          refreshTaskModalHeaderAndLogs(latestTask);
        }
        const stopMsg = cleanupError ? ('已手动切断，清理失败：' + cleanupError)
          : cleanupPending ? ('已手动切断「' + task.title + '」，后台正在清理未完成产出')
            : delivered ? '切断确认前已完成交付，已保留本次成果'
              : ('已手动切断「' + task.title + '」当前执行');
        showToast(stopMsg, { undoable: false });
        if (cleanupPending) scheduleJobPoll(300);
        return;
      }
      const notice = cleanupError ? '本轮已取消，清理失败：' + cleanupError
        : cleanupPending ? '本轮已取消，后台正在清理未完成产出'
          : delivered ? '已保留确认前完成的交付'
            : '本轮执行已取消';
      commitTaskMove(taskId, nextStatus, notice);
      if (cleanupPending) scheduleJobPoll(300);
    } catch (err) {
      els.moveRunningTaskError.textContent = (err && err.message) || (isStopOnly ? '无法确认已切断，请检查本地服务后重试。' : '无法确认已取消，请检查本地服务后重试。');
      els.moveRunningTaskError.hidden = false;
    } finally {
      movingTasks.delete(taskId);
      finishMove();
      els.moveRunningTaskBack.disabled = false;
      els.moveRunningTaskConfirm.disabled = false;
      if (!els.moveRunningTaskBackdrop.hidden) els.moveRunningTaskBack.focus();
    }
  }

  function commitTaskMove(taskId, nextStatus, cancellationNotice) {
    const prevTask = Workbench.store.getTaskById(taskId);
    const prevStatus = prevTask ? prevTask.status : null;
    const moved = nextStatus === Workbench.STATUS.DELETED
      ? Workbench.store.deleteTask(taskId)
      : Workbench.store.moveTask(taskId, nextStatus);
    if (!moved) return;

    // 去向由移动提醒显示，这里只登记补充说明和「撤销」
    const isRecurring = Workbench.store.isRecurringTask(moved);
    let extra = '';
    if (nextStatus === Workbench.STATUS.ARCHIVED) {
      extra = isRecurring ? '已暂停周期调度（移回「待做事项」即可恢复）' : '';
    } else if (nextStatus === Workbench.STATUS.TODO && prevStatus === Workbench.STATUS.ARCHIVED && isRecurring) {
      extra = '已恢复周期调度';
    } else if (nextStatus === Workbench.STATUS.DELETED) {
      const keepText = '表盘保留 ' + Workbench.store.getPreferences().deletedRetentionDays + ' 天';
      extra = isRecurring ? '已停止周期调度，' + keepText : keepText;
    }
    if (cancellationNotice) extra = extra ? extra + '。' + cancellationNotice : cancellationNotice;
    noteCardMove(taskId, { extra: extra, undoable: !cancellationNotice });

    closeTaskModal();
    renderAll();
  }

  function handleRestoreTask(taskId) {
    const restored = Workbench.store.restoreTask(taskId);
    if (!restored) return;
    const isRecurringActive =
      Workbench.store.isRecurringTask(restored) &&
      (restored.status === Workbench.STATUS.TODO || restored.status === Workbench.STATUS.DONE);
    noteCardMove(taskId, { extra: isRecurringActive ? '已恢复周期调度' : '', undoable: true });
    closeTaskModal();
    renderAll();
  }

  function renderPurgeStepUI() {
    const task = pendingPurgeTaskId ? Workbench.store.getTaskById(pendingPurgeTaskId) : null;
    if (!task) return;
    els.purgeTaskTitleText.textContent = task.title;
    if (S.purgeConfirmStep === 1) {
      els.purgeStepBadge.className = 'purge-step-badge step-1';
      els.purgeStepBadge.textContent = '第 1 步 / 共 2 步';
      els.purgeTaskDesc.textContent = '确认要彻底删除任务「' + task.title + '」吗？彻底删除将永久清除本地数据库记录，请谨慎操作。';
      els.purgeTaskFinalWarn.hidden = true;
      els.purgeTaskBackBtn.hidden = true;
      els.purgeTaskNextBtn.hidden = false;
      els.purgeTaskConfirmBtn.hidden = true;
    } else {
      els.purgeStepBadge.className = 'purge-step-badge step-2';
      els.purgeStepBadge.textContent = '第 2 步 / 共 2 步 · 最终确认';
      els.purgeTaskDesc.textContent = '请再次确认：是否彻底清除任务「' + task.title + '」的全部数据库记录？';
      els.purgeTaskFinalWarn.hidden = false;
      els.purgeTaskBackBtn.hidden = false;
      els.purgeTaskNextBtn.hidden = true;
      els.purgeTaskConfirmBtn.hidden = false;
    }
  }

  function openPurgeTaskModal(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    pendingPurgeTaskId = task.id;
    S.purgeConfirmStep = 1;
    renderPurgeStepUI();
    els.purgeTaskModalBackdrop.hidden = false;
  }

  function closePurgeTaskModal() {
    pendingPurgeTaskId = null;
    S.purgeConfirmStep = 1;
    els.purgeTaskModalBackdrop.hidden = true;
  }

  function executePermanentTaskPurge() {
    if (!pendingPurgeTaskId) return;
    const removed = Workbench.store.permanentlyDeleteTask(pendingPurgeTaskId);
    closePurgeTaskModal();
    if (removed) {
      if (S.modalTaskId === removed.id) {
        closeTaskModal();
      }
      renderAll();
      showToast('已彻底清除任务数据：' + removed.title, { undoable: false });
    }
  }

  function reportReworkSetupError(task, member, rework, model, reason) {
    const started = Workbench.store.startTaskExecution(task.id, {
      executorName: member.name,
      executorRole: member.role,
      executorType: 'ai',
      model: model || '未配置模型',
      rework: rework,
    });
    if (!started) return;
    const failed = Workbench.store.reportTaskError(task.id, {
      logId: started.log.id,
      title: '重做未能启动',
      reason: reason,
      humanAction: '请在「配置模型」中完成配置，然后点击「按说明重新执行」。',
      source: 'runtime',
      reporterName: member.name,
      reporterRole: member.role,
      model: model,
    });
    renderAll();
    if (failed && S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
      refreshTaskModalHeaderAndLogs(failed, 'error');
    }
    showToast('⛔ 重做未能启动', { errorTaskId: task.id });
  }

  function scheduleJobPoll(delayMs) {
    if (jobPollTimer) clearTimeout(jobPollTimer);
    jobPollTimer = setTimeout(function () {
      jobPollTimer = null;
      pollBackgroundJobs();
    }, typeof delayMs === 'number' ? delayMs : 2500);
  }

  async function handleRoundApproval(task, decision, note, reviewerName) {
    const log = getLatestExecution(task);
    const taskId = task.id;
    if (task.approval.status !== 'pending' || runningAiTaskIds[taskId] || movingTasks.has(taskId)) return;
    if (!log || !log.jobId || log.status !== 'awaiting_approval') {
      showToast('找不到追加轮次对应的后台任务，请刷新任务记录。', { undoable: false });
      return;
    }
    runningAiTaskIds[taskId] = true;
    els.approveTaskBtn.disabled = true;
    els.rejectTaskBtn.disabled = true;
    try {
      if (decision === 'approved') {
        const member = Workbench.store.getMemberById(task.assigneeId);
        if (!member) throw new Error('请保留原执行员工后再批准续跑。');
        const promise = Workbench.agentJobs.startJob(task, member, {
          roundResumeJobId: log.jobId,
          roundResumeModel: log.model,
          roundApprovalNote: note,
        }, log.id);
        pendingJobStarts.set(taskId, { promise: promise, logId: log.id });
        const reply = await promise;
        if (!reply || !reply.started || !reply.job || reply.job.jobId !== log.jobId) {
          throw new Error('后台未确认续跑，请启动最新版 start.bat 后重试。');
        }
      } else {
        await Workbench.agentJobs.rejectRoundExtension(taskId, log.jobId, note);
      }
      const current = Workbench.store.getTaskById(taskId);
      if (movingTasks.has(taskId) || !current || !current.approval || current.approval.id !== task.approval.id) return;
      const updated = Workbench.store.resolveTaskApproval(taskId, decision, note, reviewerName);
      renderAll();
      if (updated && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(updated);
      }
      showToast(decision === 'approved' ? '已批准追加轮次，正在从断点继续执行' : '已驳回追加轮次申请，已留存本轮阶段产出', { undoable: false });
      if (decision === 'approved') scheduleJobPoll(300);
    } catch (err) {
      showToast((err && err.message) || '后台未确认审批结果，请重试。', { undoable: false });
    } finally {
      pendingJobStarts.delete(taskId);
      delete runningAiTaskIds[taskId];
      els.approveTaskBtn.disabled = false;
      els.rejectTaskBtn.disabled = false;
    }
  }

  function getRunningExecutionTask(taskId, logId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task || task.status !== Workbench.STATUS.IN_PROGRESS) return null;
    return (task.executionLogs || []).some(function (log) {
      return log.id === logId && log.status === 'running';
    }) ? task : null;
  }

  async function applyAiExecutionResult(taskId, logId, member, modelId, result, extra) {
    const opts = extra || {};
    const task = getRunningExecutionTask(taskId, logId);
    if (!task || movingTasks.has(taskId)) return;

    const safeMember = member || {
      id: task.assigneeId || '',
      name: opts.fallbackMemberName || 'AI 员工',
      role: opts.fallbackMemberRole || '',
      permissionLevel: 'ask_important',
      workspaceDir: opts.fallbackWorkspaceDir || '',
    };
    const permKey = safeMember.permissionLevel || 'ask_important';
    const permInfo = Workbench.PERMISSION_LEVELS[permKey] || Workbench.PERMISSION_LEVELS.ask_important;

    // 1. 若 AI 在执行过程中主动发现需审批/越界问题，转为待审批提醒展示在进行中卡片
    if (result.approvalRequest) {
      if (result.text) {
        Workbench.store.saveTaskAiResult(taskId, {
          text: result.text,
          model: result.model || modelId,
          assigneeName: safeMember.name,
        });
      }
      const pendingPub = !task.isGroup && Array.isArray(result.approvalRequest.pendingPublishTasks)
        ? result.approvalRequest.pendingPublishTasks
        : [];
      const isPubOnly = Boolean(result.approvalRequest.publishApprovalOnly && pendingPub.length > 0);
      const apprTask = Workbench.store.requestTaskApproval(taskId, {
        logId: logId,
        title: result.approvalRequest.title || 'AI 执行中请求权限审批',
        reason: result.approvalRequest.reason || 'AI 员工在执行中遇到权限或沙盒边界问题',
        scope: result.approvalRequest.scope || '请查看详情说明',
        outsideSandbox: Boolean(result.approvalRequest.outsideSandbox),
        proposedAction: result.approvalRequest.proposedAction || '请负责人审批后继续执行',
        pendingPublishTasks: pendingPub,
        publishApprovalOnly: isPubOnly,
        extraToolRounds: opts.roundExtensionRounds || 0,
        requesterName: safeMember.name,
        requesterRole: safeMember.role,
        permissionLabel: isPubOnly ? '历史发布审批' : permInfo.label,
        model: result.model || modelId,
        output: result.text || '',
        workspaceDir: result.workspaceDir || '',
        folderName: result.folderName || '',
        files: result.files || [],
        toolSteps: result.toolSteps || [],
        endedAt: opts.endedAt,
      });
      delete runningAiTaskIds[taskId];
      renderAll();
      if (apprTask && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(apprTask, 'approval');
      }
      const apprToast = isPubOnly
        ? ('⚠ 主管「' + safeMember.name + '」申请向「待做事项」发布 ' + pendingPub.length + ' 条任务，请审批')
        : ('⚠ 「' + safeMember.name + '」在执行中提交了审批申请，请点击「查看」');
      if (!supervisorIsHandling(apprTask, 'approval')) showToast(apprToast, { undoable: false });
      return;
    }

    // 2. 若 AI 遇到无法自行解决的阻塞问题或成品检查未通过，触发报错提醒，留在「进行中」
    if (result.errorReport) {
      if (result.text) {
        Workbench.store.saveTaskAiResult(taskId, {
          text: result.text,
          model: result.model || modelId,
          assigneeName: safeMember.name,
        });
      }
      const errTask = Workbench.store.reportTaskError(taskId, {
        logId: logId,
        title: result.errorReport.title || 'AI 员工遇到无法解决的问题',
        reason: result.errorReport.reason || '任务在执行过程中受阻，无法自行完成',
        humanAction: result.errorReport.humanAction || '请负责人修改任务说明、补充资料或人工处理后重试',
        source: 'agent',
        reporterName: safeMember.name,
        reporterRole: safeMember.role,
        model: result.model || modelId,
        output: result.text || '',
        workspaceDir: result.workspaceDir || '',
        folderName: result.folderName || '',
        files: result.files || [],
        toolSteps: result.toolSteps || [],
        endedAt: opts.endedAt,
      });
      delete runningAiTaskIds[taskId];
      renderAll();
      if (errTask && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(errTask, 'error');
      }
      if (errTask && !supervisorIsHandling(errTask, 'error')) {
        showToast('⛔ ' + (result.errorReport.title || '任务执行报错'), { errorTaskId: taskId });
      }
      return;
    }

    // 3. 正常交付：落盘产出，进入人工验收。
    const wsDir = result.workspaceDir || safeMember.workspaceDir || Workbench.store.buildWorkspaceDir(safeMember.name, safeMember.id);
    let diskSaved = Boolean(result.agentUsed);
    let savedRelPath = result.relativePath || ('workspaces/' + wsDir + '/outputs/output.md');
    let savedFolder = result.folderName || '';
    const generatedFiles = Array.isArray(result.files) ? result.files.slice() : [];
    const toolSteps = Array.isArray(result.toolSteps) ? result.toolSteps : [];

    if (!result.agentUsed) {
      const matchedLog = (task.executionLogs || []).find(function (l) { return l && l.id === logId; });
      const wsRes = await Workbench.workspace.saveOutput(
        safeMember,
        task,
        result.text,
        result.model || modelId,
        matchedLog ? matchedLog.roundNumber : 1,
        matchedLog ? matchedLog.stepNumber : 1
      );
      if (!getRunningExecutionTask(taskId, logId)) return;
      if (wsRes && wsRes.ok) {
        diskSaved = true;
        savedRelPath = wsRes.relativePath || savedRelPath;
        savedFolder = wsRes.folderName || '';
        if (savedFolder && wsRes.fileName) generatedFiles.push('结果展示/' + wsRes.fileName);
      } else if (wsRes && wsRes.status === 422) {
        throw new Error(wsRes.error || '交付检查未通过');
      }
    }

    const deliverableCount = generatedFiles.filter(function (path) {
      return String(path).startsWith('结果展示/');
    }).length;
    const isSubtaskTarget = Boolean(task && (task.taskLevel === 'sub' || task.parentTaskId));
    // 仅保留 M → S 两级：S 级子任务严禁继续转派三级子任务
    const hasPublishedTasks = !task.isGroup && !isSubtaskTarget && Array.isArray(result.publishedTasks) && result.publishedTasks.length > 0;
    const completedTask = Workbench.store.completeTaskExecution(taskId, logId, {
      output: result.text || '',
      model: result.model || modelId,
      assigneeName: safeMember.name,
      workspaceDir: wsDir,
      folderName: savedFolder,
      files: generatedFiles,
      fileGroups: result.fileGroups || {},
      toolSteps: toolSteps,
      autoComplete: !hasPublishedTasks,
      awaitingSubtasks: hasPublishedTasks,
      endedAt: opts.endedAt,
      summary: hasPublishedTasks
        ? ('主管阶段已交付（' + deliverableCount + ' 份成品），已派发 ' + result.publishedTasks.length + ' 条必做子任务，等待子任务交付')
        : (toolSteps.length > 0
          ? ('AI 工具执行完成（' + toolSteps.length + ' 步 · ' + deliverableCount + ' 份成品）')
          : 'AI 执行完成'),
    });
    if (!completedTask) return;

    Workbench.store.addMemberOutput(wsDir, {
      taskId: task.id,
      taskTitle: task.title,
      folderName: savedFolder,
      fileName: 'output.md',
      relativePath: savedRelPath,
      model: result.model || modelId,
      content: result.text || '',
      savedToDisk: diskSaved,
    });

    // 主管放行发布的任务自动写入「待做事项」并打上 AI 发布标记（主任务留在「进行中」等待子任务全部完成）
    let createdPublished = [];
    if (hasPublishedTasks && Workbench.store.createPublishedTasksFromManager) {
      const dedupeKey = 'pub_' + (opts.jobId || logId || taskId);
      createdPublished = Workbench.store.createPublishedTasksFromManager(
        taskId,
        safeMember,
        result.publishedTasks,
        dedupeKey
      );
      if (createdPublished.length === 0 && Workbench.store.syncParentMainTaskProgress) {
        Workbench.store.syncParentMainTaskProgress(taskId);
      }
    }

    const latestTaskState = Workbench.store.getTaskById(taskId) || completedTask;
    delete runningAiTaskIds[taskId];
    const latest = latestTaskState ? getLatestExecution(latestTaskState) : null;
    const durText = latest ? formatDuration(latest.durationMs) : '';
    const toolHint = toolSteps.length > 0 ? (' · 调用 ' + toolSteps.length + ' 次工具') : '';
    const fileHint = deliverableCount > 0 ? (' · 交付 ' + deliverableCount + ' 份成品') : '';
    const prefix = opts.triggerSource === 'schedule' ? '⏰ 后台定时任务完成：' : '';
    const waitsForSubtasks = createdPublished.length > 0 || (latestTaskState && latestTaskState.awaitingSubtasks);
    // 交付后卡片移入「待验收」：交付信息并进移动提醒；派发了子任务时主任务不动，单独提示
    if (!waitsForSubtasks) {
      noteCardMove(taskId, { extra: prefix + '「' + safeMember.name + '」已交付（用时' + durText + toolHint + fileHint + '）' });
    }
    renderAll();
    if (latestTaskState && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
      refreshTaskModalHeaderAndLogs(latestTaskState);
    }
    if (waitsForSubtasks) {
      const subCnt = createdPublished.length || (Workbench.store.getParentTaskProgress ? Workbench.store.getParentTaskProgress(taskId).total : 0);
      showToast(
        prefix + '「' + safeMember.name + '」已交付阶段成果并派发 ' + subCnt + ' 条必做子任务，主任务留在「进行中」等待子任务完成',
        { undoable: false }
      );
    }
  }

  // 后台任务的登记、进度与结算由本地服务完成（settlement.js），结果经数据同步回到页面。
  // 这里只看后台任务状态：服务是否在线、取消清理结果，以及追加轮次审批的恢复。
  async function pollBackgroundJobs() {
    if (isPollingJobs || !Workbench.agentJobs) return;
    isPollingJobs = true;
    let nextDelay = 4000;
    try {
      const res = await Workbench.agentJobs.fetchJobs();
      if (!res || !res.ok) {
        backendSchedulerOnline = false;
        nextDelay = 6000;
        return;
      }
      backendSchedulerOnline = true;
      const jobs = Array.isArray(res.jobs) ? res.jobs : [];
      const jobsById = {};
      jobs.forEach(function (j) {
        if (j && j.jobId) jobsById[j.jobId] = j;
      });
      pendingJobCleanups.forEach(function (jobId) {
        const job = jobsById[jobId];
        if (!job || job.status !== 'cancelled') return;
        pendingJobCleanups.delete(jobId);
        if (job.cleanupError) {
          showToast('任务「' + job.taskTitle + '」已取消，清理失败：' + job.cleanupError, { undoable: false });
        }
      });

      const STATUS = Workbench.STATUS;
      let anyChanged = false;
      // 点击追加审批后立即刷新时，用后端已提交的决定恢复本地审批与日志状态。
      Workbench.store.getTasks().forEach(function (task) {
        if (task.status !== STATUS.IN_PROGRESS || movingTasks.has(task.id) || runningAiTaskIds[task.id] ||
            !task.approval || task.approval.status !== 'pending' || !task.approval.extraToolRounds) return;
        const log = getLatestExecution(task);
        const job = log && jobsById[log.jobId];
        if (!job || job.taskId !== task.id || (!job.roundExtensionUsed && !job.roundExtensionRejected)) return;
        Workbench.store.resolveTaskApproval(task.id, job.roundExtensionRejected ? 'rejected' : 'approved', job.roundDecisionNote || '');
        anyChanged = true;
      });
      if (anyChanged) renderAll();
      const anyRunning = jobs.some(function (j) { return j && (j.status === 'running' || j.status === 'cancelling'); });
      nextDelay = anyRunning || pendingJobCleanups.size ? 1500 : 4000;
    } finally {
      initialJobsReconciled = true;
      isPollingJobs = false;
      scheduleJobPoll(nextDelay);
      queueManagerAutomation();
    }
  }

  function getSupervisorContext(task) {
    const issue = Workbench.store.getDelegationIssue(task);
    if (!issue) return null;
    const manager = Workbench.store.getMemberById(task.publisherId);
    if (!manager || manager.type !== 'ai' || manager.rank !== 'manager' ||
      manager.managerApprovalPermission !== 'auto_approve') return null;
    const review = (task.supervisorReviews || []).find(function (entry) {
      return entry.incidentId === issue.item.id;
    });
    return { issue: issue, manager: manager, review: review };
  }

  function supervisorIsHandling(task, kind) {
    const context = getSupervisorContext(task);
    return Boolean(context && context.issue.kind === kind &&
      (!context.review || context.review.decision === 'pending'));
  }

  function queueManagerAutomation() {
    if (!initialJobsReconciled || managerAutomationTimer !== null) return;
    managerAutomationTimer = setTimeout(function () {
      managerAutomationTimer = null;
      Workbench.store.getTasks().forEach(function (task) {
        if (movingTasks.has(task.id)) return;
        if (task.autoDelegated && task.status === Workbench.STATUS.TODO && !task.executionLogs.length) {
          handleExecuteTask(task.id, {
            automaticDispatch: true, reexecuteConfirmed: true, requestLogId: 'run_' + task.id + '_delegated',
          }).catch(function (err) { reportAutomaticDispatchIssue(task, null, '', err.message); });
          return;
        }
        const context = getSupervisorContext(task);
        if (context && !context.review) {
          routeIssueToSupervisor(task, context).catch(function () {
            Workbench.store.finishSupervisorReview(task.id, context.issue.item.id, 'human', '主管处理流程中断，请人工处理。');
            renderAll();
          });
        }
      });
    }, 0);
  }

  function reportAutomaticDispatchIssue(task, member, model, reason) {
    Workbench.store.reportTaskError(task.id, {
      title: '自动派发未启动',
      reason: reason,
      humanAction: '请检查子任务负责人和模型配置，补充后重试。',
      reporterName: (member && member.name) || task.publisherName,
      model: model,
      source: 'runtime',
    });
    renderAll();
  }

  async function routeIssueToSupervisor(task, context) {
    const { issue, manager } = context;
    const incidentId = issue.item.id;
    if (!Workbench.store.beginSupervisorReview(task.id, issue.kind, incidentId)) return;
    renderAll();

    const reviews = task.supervisorReviews || [];
    const action = [issue.item.scope, issue.item.proposedAction].filter(Boolean).join('\n');
    const needsHuman = Boolean(issue.item.outsideSandbox) ||
      /运行本地脚本|run_python|覆盖已有|删除|付款|采购|支付|密钥|权限变更|正式上线/i.test(action);
    let verdict;
    if (needsHuman || (issue.kind === 'approval' && issue.item.publishApprovalOnly)) {
      verdict = { decision: 'human', note: '该事项需要负责人授权。' };
    } else if (issue.kind === 'approval' && reviews.some(function (entry) {
      return entry.decision === 'approve' && entry.signature === issue.signature;
    })) {
      verdict = { decision: 'human', note: '继续执行时再次出现同一审批，提交负责人确认。' };
    } else if (issue.kind === 'error' && reviews.some(function (entry) { return entry.decision === 'retry'; })) {
      verdict = { decision: 'human', note: '按主管意见重试后仍受阻，提交人工处理。' };
    } else {
      verdict = await Workbench.gemini.reviewDelegatedIssue(manager, task, issue);
    }
    const decision = Workbench.store.finishSupervisorReview(task.id, incidentId, verdict.decision, verdict.note);
    if (!decision) return;
    if (decision === 'human') {
      renderAll();
      if (S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(Workbench.store.getTaskById(task.id));
      }
      showToast('AI 主管「' + manager.name + '」已将「' + task.title + '」转交人工处理', { undoable: false });
      return;
    }

    const current = Workbench.store.getTaskById(task.id);
    const note = 'AI 主管「' + manager.name + '」：' + verdict.note;
    const reviewKey = task.id + ':' + incidentId;
    if (applyingSupervisorReviews.has(reviewKey)) return;
    applyingSupervisorReviews.add(reviewKey);
    try {
      if (decision === 'retry') {
        const failedRun = getLatestExecution(current);
        await handleExecuteTask(task.id, {
          automaticDispatch: true, retryError: true, supervisorRetry: true, errorNote: note,
          resumeFolderName: failedRun && failedRun.status === 'failed' ? failedRun.folderName : '',
          requestLogId: 'run_' + task.id + '_' + incidentId,
        });
      } else {
        const approved = decision === 'approve';
        if (issue.item.extraToolRounds) {
          await handleRoundApproval(current, approved ? 'approved' : 'rejected', note, manager.name);
        } else {
          const updated = Workbench.store.resolveTaskApproval(task.id, approved ? 'approved' : 'rejected', note, manager.name);
          renderAll();
          if (updated && approved) {
            await handleExecuteTask(task.id, Object.assign({}, updated.approval.reportRetry, {
              automaticDispatch: true, approvalBypass: true, supervisorApproval: true, approvalNote: note,
              requestLogId: 'run_' + task.id + '_' + incidentId,
            }));
          }
        }
      }
    } finally {
      applyingSupervisorReviews.delete(reviewKey);
    }
    renderAll();
    if (S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
      refreshTaskModalHeaderAndLogs(Workbench.store.getTaskById(task.id));
    }
  }

  async function handleExecuteTask(taskId, options) {
    const opts = options || {};
    if (movingTasks.has(taskId)) return;

    if (isTaskAiRunning(taskId)) {
      showToast('该任务正在由 AI 员工在后台执行中，请稍候', { undoable: false });
      return;
    }

    let task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    if (task.approval && task.approval.status === 'pending' && task.approval.extraToolRounds) {
      showToast('请先处理本次追加轮次申请', { undoable: false });
      return;
    }
    if (task.isGroup) {
      if (isGroupHumanStepRunning(task)) {
        showToast('当前人工步骤正在执行，请先完成本步。', { undoable: false });
        return;
      }
      if (task.approval && task.approval.status === 'pending' && !opts.approvalBypass) {
        showToast('请先处理当前步骤的审批。', { undoable: false });
        return;
      }
      if (opts.restartGroup || opts.reworkFeedback || !Workbench.store.getGroupActiveItem(task)) {
        if (!opts.reexecuteConfirmed && !opts.reworkFeedback) {
          openReexecuteModal(task, Object.assign({}, opts, { restartGroup: true }));
          return;
        }
        task = Workbench.store.resetTaskGroup(taskId);
        if (!task) return;
        renderAll();
        if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) refreshTaskModalHeaderAndLogs(task);
      }
      try {
        task = Workbench.store.prepareGroupExecution(task);
      } catch (err) {
        showToast(err.message, { undoable: false });
        return;
      }
    }
    const latest = getLatestExecution(task);
    const lastSuccess = getLastSuccessfulExecution(task);
    const rework = opts.reworkFeedback
      ? { feedback: opts.reworkFeedback, previousLogId: lastSuccess ? lastSuccess.id : '' }
      : latest && latest.status !== 'completed' ? getRework(task, latest) : null;

    // 任务组还有后续步骤时，属于组内推进，不算对整组的再次执行
    const groupHasPendingSteps = Boolean(
      task.isGroup && Array.isArray(task.groupItems) &&
      (Number(task.groupIndex) || 0) < task.groupItems.length
    );

    // 对于已成功执行过且未修改过内容的任务，再次执行前弹窗提示确认
    if (
      !groupHasPendingSteps &&
      !opts.reexecuteConfirmed &&
      !opts.approvalBypass &&
      !opts.retryError &&
      Workbench.store.hasUnmodifiedSuccessfulExecution(task)
    ) {
      openReexecuteModal(task, opts);
      return;
    }

    const member = task.assigneeId ? Workbench.store.getMemberById(task.assigneeId) : null;
    if (opts.automaticDispatch && !member) {
      reportAutomaticDispatchIssue(task, null, '', '子任务未匹配到执行人员。');
      return;
    }
    if (task.isGroup && task.assigneeId && !member) {
      showToast('当前步骤的员工已移除，请到「修改任务组」重新指派。', { undoable: false });
      return;
    }
    const reportRetry = opts.retryError ? {
      retryError: true,
      errorNote: opts.errorNote || '',
      resumeFolderName: opts.resumeFolderName || '',
    } : null;

    // 情况 1：指派给 AI 员工 → 先校验是否已配置可用模型，再校验沙盒红线与权限审批策略
    if (member && member.type === 'ai') {
      const modelId = Workbench.store.getMemberModelId(member);
      if (!modelId) {
        if (opts.automaticDispatch) {
          reportAutomaticDispatchIssue(task, member, '', '执行人员尚未绑定可用模型。');
          return;
        }
        if (rework) {
          reportReworkSetupError(task, member, rework, '', '请先在「人员」中为该员工绑定模型。');
          return;
        }
        if (Workbench.store.getEnabledModels().length) {
          showToast('请先为「' + member.name + '」绑定模型', { undoable: false });
          openMemberModal(member.id);
        } else {
          showToast('请先添加可用模型，再为「' + member.name + '」绑定', { undoable: false });
          openGeminiModal();
        }
        return;
      }
      const modelMeta = Workbench.store.getModelDisplayMeta(modelId);
      const permKey = member.permissionLevel || 'ask_important';
      const permInfo = Workbench.PERMISSION_LEVELS[permKey] || Workbench.PERMISSION_LEVELS.ask_important;

      if (!opts.approvalBypass) {
        // 沙盒外红线统一由后端工具层（agent/approval.py + agent/sandbox.py）与 AI 语义审批层按实际动作实时拦截，
        // 不再在前端对任务正文做纯正则预拦，避免「严禁访问 C:\...」等禁止语句误报。

        // 策略：「向我申请」——任何执行启动前都先申请审批
        if (permKey === 'ask_all' && !opts.supervisorRetry) {
          const pendingAll = Workbench.store.requestTaskApproval(taskId, {
            title: '申请任务执行许可',
            reason: '该 AI 员工权限设为「向我申请」，启动执行前需经负责人审批确认。',
            scope: '项目沙盒内（按目录规范整理产出）',
            outsideSandbox: false,
            proposedAction: '批准后将调用 ' + modelMeta.shortName + '（' + modelId + '）启动执行，产出按任务类别分文件夹整理。',
            requesterName: member.name,
            requesterRole: member.role,
            permissionLabel: permInfo.label,
            model: modelId,
            rework: rework,
            isNewRework: Boolean(opts.reworkFeedback),
            reportRetry: reportRetry,
            requestLogId: opts.requestLogId,
          });
          renderAll();
          if (pendingAll && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
            refreshTaskModalHeaderAndLogs(pendingAll, 'approval');
          }
          if (!supervisorIsHandling(pendingAll, 'approval')) {
            showToast('⚠ 「' + member.name + '」已提交执行前审批申请，请点击「查看」处理', { undoable: false });
          }
          return;
        }
        // 注：「仅重要事项申请（ask_important）」不再机械按任务优先级（重要/紧急）拦截，
        // 而是由工具层（运行脚本/覆盖已有文件/越界）+ AI 语义决策层双重实时判断是否需申请审批。
      }

      // 本地配音员工不调用任何云端模型，跳过模型就绪检查
      const provider = member.modelMode === 'cloud_tts' ? 'aliyun' : modelMeta.provider;
      if (member.modelMode !== 'local_tts' && !Workbench.gemini.hasProviderCredentials(provider)) {
        const providerName = member.modelMode === 'cloud_tts' ? '阿里云' : modelMeta.providerLabel;
        if (opts.automaticDispatch) {
          reportAutomaticDispatchIssue(task, member, modelId, providerName + ' 尚未配置 API Key 或代理模式。');
          return;
        }
        if (rework) {
          reportReworkSetupError(task, member, rework, modelId, providerName + ' 尚未配置 API Key 或代理模式。');
          return;
        }
        showToast('请先在「配置模型 → ' + providerName + '」中填入 API Key 或切换代理模式', { undoable: false });
        openGeminiModal(provider);
        return;
      }

      const started = Workbench.store.startTaskExecution(taskId, {
        executorName: member.name,
        executorRole: member.role,
        executorType: 'ai',
        model: modelId,
        rework: rework,
        isNewRework: Boolean(opts.reworkFeedback),
        errorRetry: Boolean(reportRetry),
        errorNote: reportRetry ? (reportRetry.errorNote || '') : '',
        approvalResume: Boolean(opts.approvalBypass),
        approvalNote: opts.approvalNote || '',
        scheduledAuto: Boolean(opts.scheduledAuto),
        scheduledSlot: opts.scheduledSlot,
        requestLogId: opts.requestLogId,
        liveStage: '正在提交至本地后台服务...',
        summary: rework
          ? '审核打回重做'
          : (reportRetry ? '报错后按说明重试' : (opts.approvalBypass ? '审批通过，已派发模型执行' : '已通知 AI 员工并派发模型执行')),
      });
      if (!started) return;

      // 卡片从别的列移入「进行中」时，派发说明并进移动提醒，后面不再另弹「已提交给…」
      const movedOnStart = task.status !== Workbench.STATUS.IN_PROGRESS;
      if (movedOnStart) {
        noteCardMove(taskId, { extra: rework ? ('已打回给「' + member.name + '」重做') : ('已派发给「' + member.name + '」执行') });
      }
      runningAiTaskIds[taskId] = true;
      renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(started.task);
      }

      try {
        const execOpts = {
          roundNumber: started.log.roundNumber,
          stepNumber: started.log.stepNumber,
          scheduledSlot: opts.scheduledSlot,
          onBackendSubmit: function () { Workbench.store.markBackendSubmission(taskId, started.log.id); },
          ...(started.log.triggerType === 'group_restart' || reportRetry ? { triggerType: started.log.triggerType } : {}),
        };
        if (opts.approvalBypass || opts.supervisorRetry) {
          execOpts.approvalContext = {
            approved: true, bySupervisor: Boolean(opts.supervisorApproval || opts.supervisorRetry),
            note: opts.approvalNote || '',
          };
        }
        if (reportRetry) {
          execOpts.errorContext = { note: reportRetry.errorNote, resumeFolderName: reportRetry.resumeFolderName };
        }
        if (rework) {
          const previous = (task.executionLogs || []).find(function (run) { return run.id === rework.previousLogId; });
          const delivery = resolveRunDelivery(task, previous);
          execOpts.reworkContext = {
            feedback: rework.feedback,
            previousOutput: (previous && previous.output) || '',
            previousFiles: delivery ? delivery.files : [],
            previousFolderName: delivery ? delivery.folderName : '',
          };
        }

        // 优先提交到本地 server.py 后台持久化队列（刷新/关网页均不中断，只要黑窗口开着就会做完）
        if (Workbench.agentJobs && typeof Workbench.agentJobs.startJob === 'function') {
          const promise = Workbench.agentJobs.startJob(started.task, member, execOpts, started.log.id);
          pendingJobStarts.set(taskId, { promise: promise, logId: started.log.id });
          let jobStart;
          try {
            jobStart = await promise;
          } finally {
            pendingJobStarts.delete(taskId);
          }
          if (jobStart && jobStart.started && jobStart.job) {
            backendSchedulerOnline = true;
            // 执行记录与后台任务的关联由本地服务写入（数据同步后显示）
            delete runningAiTaskIds[taskId];
            if (movingTasks.has(taskId)) return;
            renderAll();
            if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
              const latestModal = Workbench.store.getTaskById(taskId);
              if (latestModal) refreshTaskModalHeaderAndLogs(latestModal);
            }
            if (!movedOnStart) {
              showToast(
                rework
                  ? ('已提交给「' + member.name + '」在后台重做（刷新或关网页不中断）')
                  : ('已提交给「' + member.name + '」在后台执行（' + modelMeta.shortName + ' · 刷新或关网页不中断）'),
                { undoable: false }
              );
            }
            scheduleJobPoll(1000);
            return;
          }
        }

        // 降级：未启动本地 server.py 时回退为浏览器直连执行
        const pendingMove = movingTasks.get(taskId);
        if (pendingMove) await pendingMove;
        if (!getRunningExecutionTask(taskId, started.log.id)) return;
        if (!movedOnStart) {
          showToast(
            rework
              ? ('已附带审核意见打回给「' + member.name + '」重做（模型：' + modelMeta.shortName + '）')
              : ('已通知「' + member.name + '」执行任务（模型：' + modelMeta.shortName + '）'),
            { undoable: false }
          );
        }
        const controller = new AbortController();
        const direct = { controller: controller, logId: started.log.id, commit: null };
        directRuns.set(taskId, direct);
        try {
          const result = await Workbench.gemini.executeTask(started.task, member, Object.assign({}, execOpts, {
            directOnly: true,
            signal: controller.signal,
          }));
          const pendingMove = movingTasks.get(taskId);
          if (pendingMove) await pendingMove;
          if (controller.signal.aborted || !getRunningExecutionTask(taskId, started.log.id)) return;
          direct.commit = applyAiExecutionResult(taskId, started.log.id, member, modelId, result);
          await direct.commit;
        } finally {
          directRuns.delete(taskId);
        }
      } catch (err) {
        const pendingMove = movingTasks.get(taskId);
        if (pendingMove) await pendingMove;
        if (!getRunningExecutionTask(taskId, started.log.id)) return;
        if (err && err.backendSubmissionUnconfirmed) {
          delete runningAiTaskIds[taskId];
          scheduleJobPoll(300);
          showToast(err.message, { undoable: false });
          return;
        }
        const errMsg = err && err.message ? err.message : 'AI 执行失败，请检查模型配置或网络';
        const failedTask = Workbench.store.reportTaskError(taskId, {
          logId: started.log.id,
          title: '任务执行报错',
          reason: errMsg,
          humanAction: '请检查 API Key、网络或本地服务状态，或在下方补充修改指引后点击「按说明重新执行」。',
          source: 'runtime',
          reporterName: member.name,
          reporterRole: member.role,
          model: modelId,
        });
        delete runningAiTaskIds[taskId];
        renderAll();
        if (failedTask && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
          refreshTaskModalHeaderAndLogs(failedTask, 'error');
        }
        if (failedTask) {
          showToast('⛔ 任务执行报错，已标记需人工处理：' + errMsg, { errorTaskId: taskId });
        }
      }
      return;
    }

    // 情况 2：人类成员或未指派 → 移入进行中、记录执行日志并开始计时
    const startedHuman = Workbench.store.startTaskExecution(taskId, {
      executorName: member ? member.name : '未指派',
      executorRole: member ? member.role : '',
      executorType: 'human',
      tier: null,
      tierLabel: '人工执行',
      model: '人工执行',
      requestLogId: opts.requestLogId,
      rework: rework,
      summary: rework
        ? '审核打回重做'
        : (member ? ('已指派给「' + member.name + '」') : '任务已开始执行'),
    });

    if (startedHuman) {
      // 卡片移入「进行中」时说明并进移动提醒；原本就在进行中（如重新计时）则单独提示
      const humanMoved = task.status !== Workbench.STATUS.IN_PROGRESS;
      const notice = member ? ('已指派给「' + member.name + '」，开始计时') : '任务已开始执行';
      if (humanMoved) noteCardMove(taskId, { extra: notice, undoable: true });
      renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(startedHuman.task);
      }
      if (!humanMoved) showToast(notice, { undoable: true });
    }
  }

  Object.assign(U, {
    closePurgeTaskModal: closePurgeTaskModal,
    closeRunningTaskMove: closeRunningTaskMove,
    confirmRunningTaskMove: confirmRunningTaskMove,
    executePermanentTaskPurge: executePermanentTaskPurge,
    handleCompleteGroupStep: handleCompleteGroupStep,
    handleExecuteTask: handleExecuteTask,
    handleMoveTask: handleMoveTask,
    handleRestoreTask: handleRestoreTask,
    handleRoundApproval: handleRoundApproval,
    handleStopRunningTask: handleStopRunningTask,
    isGroupHumanStepRunning: isGroupHumanStepRunning,
    openPurgeTaskModal: openPurgeTaskModal,
    pollBackgroundJobs: pollBackgroundJobs,
    queueManagerAutomation: queueManagerAutomation,
    renderPurgeStepUI: renderPurgeStepUI,
    supervisorIsHandling: supervisorIsHandling,
  });
})(window);

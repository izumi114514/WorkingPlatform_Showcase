// 任务流转与执行：移动 / 恢复 / 彻底删除、派发执行、后台任务对账、审批续跑、主管自动处理。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自 core.js 的共享常量
  const runningAiTaskIds = U.runningAiTaskIds;


  let pendingPurgeTaskId = null;
  const movingTasks = new Map();
  const pendingJobStarts = new Map();
  const directRuns = new Map();
  const pendingStops = new Map(); // jobId → 本页发起、后台还没确认的切断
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
    if (Workbench.store.isTaskStopping(prevTask)) {
      U.showToast('正在切断「' + prevTask.title + '」，后台停下后再移动。', { undoable: false });
      return;
    }
    const STATUS = Workbench.STATUS;
    if (nextStatus === STATUS.DONE) {
      if (prevTask.status === STATUS.REVIEW) {
        const blocker = Workbench.store.getReviewBlocker(taskId);
        if (blocker) {
          U.showToast(blocker, { undoable: false });
          return;
        }
        S.pendingTaskReview = { id: prevTask.id, updatedAt: prevTask.updatedAt };
        els.taskReviewMessage.textContent = '确认「' + prevTask.title + '」的交付通过验收？确认后移入「已完成」。';
        els.projectReviewSyncBtn.hidden = !Workbench.store.getProjectDelivery(prevTask, 'all', true);
        els.taskReviewDialog.returnValue = '';
        els.taskReviewDialog.showModal();
      } else if (Workbench.store.isTaskAccepted(prevTask)) {
        const blocker = Workbench.store.getReviewBlocker(taskId);
        if (blocker) return U.showToast(blocker, { undoable: false });
        commitTaskMove(taskId, nextStatus);
      } else {
        U.showToast('请先将任务提交到「待验收」。', { undoable: false });
      }
      return;
    }
    if (nextStatus === STATUS.REVIEW) {
      if (Workbench.store.canSubmitTaskForReview(prevTask)) {
        commitTaskMove(taskId, nextStatus);
      } else {
        U.showToast(Workbench.store.getReviewBlocker(taskId) || '请先完成本次执行和交付。', { undoable: false });
      }
      return;
    }
    if (prevTask.status === STATUS.REVIEW && nextStatus === STATUS.ARCHIVED) {
      U.showToast('请先确认验收，再归档。', { undoable: false });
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
    const latestRun = U.getLatestExecution(task);
    if (Workbench.store.isRunStopping(latestRun) && Date.now() - latestRun.stopRequest.at < U.STOP_SLOW_MS) {
      U.showToast('正在切断，后台停下后会显示「已手动切断」。', { undoable: false });
      return;
    }
    if (!Workbench.store.canStopTaskExecution(task) && !U.isTaskAiRunning(taskId)) {
      U.showToast('当前任务没有正在运行的 AI 执行。', { undoable: false });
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
        ? '确认后显示「切断中」，后台停下才算已切断，并清理本步未完成产出；任务组留在「进行中」，此前已完成的步骤会完整保留。'
        : '确认后显示「切断中」，后台停下才算已切断，并清理本轮未完成产出；任务留在「进行中」，停下后可以调整要求或重新执行。';
    }
    els.moveRunningTaskConfirm.textContent = '确认切断';
    els.moveRunningTaskError.hidden = true;
    els.moveRunningTaskBackdrop.hidden = false;
    els.moveRunningTaskBack.focus();
  }

  function isGroupHumanStepRunning(task) {
    const latest = U.getLatestExecution(task);
    return Boolean(task && task.isGroup && task.status === Workbench.STATUS.IN_PROGRESS &&
      latest && latest.status === 'running' && latest.executorType === 'human');
  }

  function handleCompleteGroupStep(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!isGroupHumanStepRunning(task)) return;
    const result = Workbench.store.completeTaskExecution(taskId, U.getLatestExecution(task).id, {
      summary: '负责人确认本步完成',
    });
    if (!result) return;
    // 完成一步或全部完成，都由看板渲染时的完成提醒（提示音 + 通知）说明
    U.renderAll();
    if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) U.refreshTaskModalHeaderAndLogs(result);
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
      const latest = U.getLatestExecution(task);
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
      const submittedJob = start && submitted && submitted.job;
      const refs = runs.map(function (log) {
        return {
          jobId: log.jobId || (submittedJob && start.logId === log.id && submittedJob.jobId) || '',
          logId: log.id, unsettled: log.status === 'running',
        };
      });
      const onServer = runs.some(function (log) {
        return log.executorType === 'ai' && (!direct || direct.logId !== log.id);
      }) || Boolean(task.schedule && !isStopOnly);
      if (!onServer || !(backendSchedulerOnline || refs.some(function (ref) { return ref.jobId; }) ||
          runs.some(function (log) { return log.backendSubmissionAt; }))) {
        // 没有交给后台的（真人执行、浏览器直连）：停不停由本页说了算，当场生效
        if (direct) direct.controller.abort();
        Workbench.store.cancelTaskRuns(taskId, runs.map(function (log) { return log.id; }), { mode: isStopOnly ? 'manual_stop' : '' });
        delete runningAiTaskIds[taskId];
        closeRunningTaskMove(isStopOnly);
        if (!isStopOnly) return commitTaskMove(taskId, nextStatus, '本轮执行已取消');
        refreshTaskView(taskId);
        U.showToast('已手动切断「' + task.title + '」当前执行', { undoable: false });
        return;
      }

      // 后台的执行由本地服务登记到卡片，页面取回来显示；停没停以后台确认为准
      if (Workbench.stateSync && Workbench.stateSync.ready) await Workbench.stateSync.ensureSaved();
      const outcomes = await Workbench.agentJobs.cancelRuns(taskId, refs,
        isStopOnly ? { reason: 'manual_stop' } : { moveTo: nextStatus });
      if (direct) direct.controller.abort();
      const has = function (status) { return outcomes.some(function (outcome) { return outcome.status === status; }); };
      const cleanupError = (outcomes.find(function (outcome) { return outcome.cleanupError; }) || {}).cleanupError || '';
      const finished = has('finished');
      const stopping = !finished && has('cancelling');
      if (!isStopOnly && !finished && !stopping) {
        noteStoppedMove(task, nextStatus, cleanupError ? '本轮已取消，清理失败：' + cleanupError
          : has('kept') ? '本轮已取消，做出的文件已保留' : '本轮执行已取消');
      }
      outcomes.forEach(function (outcome) {
        if (outcome.status === 'cancelling') {
          pendingStops.set(outcome.jobId, { taskId: taskId, title: task.title, moveTo: isStopOnly ? '' : nextStatus });
        }
      });
      if (Workbench.stateSync && Workbench.stateSync.ready) await Workbench.stateSync.pullLatest().catch(function () {});
      delete runningAiTaskIds[taskId];
      closeRunningTaskMove(isStopOnly || finished);
      if (!isStopOnly && !finished && !stopping) U.closeTaskModal();
      refreshTaskView(taskId);
      if (finished) {
        U.showToast('「' + task.title + '」在你确认前已经执行完，已按正常流程处理' +
          (isStopOnly ? '，请查看结果' : '，任务没有移动，请先查看结果'), { undoable: false });
      } else if (stopping) {
        U.showToast('正在切断「' + task.title + '」' + (isStopOnly ? '，后台停下后会再提醒'
          : '，后台停下后移入「' + Workbench.STATUS_META[nextStatus].label + '」'), { undoable: false });
      } else if (isStopOnly) {
        U.showToast(cleanupError ? '已手动切断，清理失败：' + cleanupError : '已手动切断「' + task.title + '」当前执行', { undoable: false });
      }
      if (stopping) scheduleJobPoll(300);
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

  function refreshTaskView(taskId) {
    U.renderAll();
    const current = Workbench.store.getTaskById(taskId);
    if (current && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) U.refreshTaskModalHeaderAndLogs(current);
  }

  // 本地服务确认停下、并把卡片移走之前，先登记移动提醒里要带的说明
  function noteStoppedMove(task, nextStatus, notice) {
    const extra = moveNotice(task, task.status, nextStatus);
    U.noteCardMove(task.id, { extra: extra ? extra + '。' + notice : notice, undoable: false });
  }

  // 后台确认停下后才告诉用户「已切断」
  async function announceStopped(stop, job) {
    const task = Workbench.store.getTaskById(stop.taskId);
    const failed = job.cleanupError ? '，清理失败：' + job.cleanupError : '';
    if (stop.moveTo && task) noteStoppedMove(task, stop.moveTo, '本轮执行已取消' + failed);
    if (Workbench.stateSync && Workbench.stateSync.ready) await Workbench.stateSync.pullLatest().catch(function () {});
    if (stop.moveTo && S.modalTaskId === stop.taskId) U.closeTaskModal();
    refreshTaskView(stop.taskId);
    if (!stop.moveTo) U.showToast('已手动切断「' + stop.title + '」' + failed, { undoable: false });
  }

  const RECURRING_NOTICES = {
    archived: { active: '已暂停周期调度（移回「待做事项」即可恢复）', next: '本期已归档，下一期仍按计划执行', ended: '本期已归档，没有等待执行的下一期' },
    deleted: { active: '已停止周期调度', next: '只删除了本期，下一期仍按计划执行', ended: '' },
    restored: { active: '已恢复周期调度', next: '', ended: '' },
  };

  // kind：archived / deleted / restored。普通任务返回空文字
  function recurringNotice(task, kind) {
    return RECURRING_NOTICES[kind][Workbench.store.getRecurringPlanState(task)] || '';
  }

  function moveNotice(task, prevStatus, nextStatus) {
    if (nextStatus === Workbench.STATUS.ARCHIVED) return recurringNotice(task, 'archived');
    if (nextStatus === Workbench.STATUS.TODO && prevStatus === Workbench.STATUS.ARCHIVED) return recurringNotice(task, 'restored');
    if (nextStatus !== Workbench.STATUS.DELETED) return '';
    const keepText = '表盘保留 ' + Workbench.store.getPreferences().deletedRetentionDays + ' 天';
    const notice = recurringNotice(task, 'deleted');
    return notice ? notice + '，' + keepText : keepText;
  }

  function commitTaskMove(taskId, nextStatus, cancellationNotice) {
    const prevTask = Workbench.store.getTaskById(taskId);
    const prevStatus = prevTask ? prevTask.status : null;
    const moved = nextStatus === Workbench.STATUS.DELETED
      ? Workbench.store.deleteTask(taskId)
      : Workbench.store.moveTask(taskId, nextStatus);
    if (!moved) return;

    // 去向由移动提醒显示，这里只登记补充说明和「撤销」
    let extra = moveNotice(moved, prevStatus, nextStatus);
    if (cancellationNotice) extra = extra ? extra + '。' + cancellationNotice : cancellationNotice;
    U.noteCardMove(taskId, { extra: extra, undoable: !cancellationNotice });

    U.closeTaskModal();
    U.renderAll();
  }

  function handleRestoreTask(taskId) {
    const restored = Workbench.store.restoreTask(taskId);
    if (!restored) return;
    const scheduled = restored.status === Workbench.STATUS.TODO || restored.status === Workbench.STATUS.DONE;
    U.noteCardMove(taskId, { extra: scheduled ? recurringNotice(restored, 'restored') : '', undoable: true });
    U.closeTaskModal();
    U.renderAll();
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
        U.closeTaskModal();
      }
      U.renderAll();
      U.showToast('已彻底清除任务数据：' + removed.title, { undoable: false });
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
    U.renderAll();
    if (failed && S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
      U.refreshTaskModalHeaderAndLogs(failed, 'error');
    }
    U.showToast('⛔ 重做未能启动', { errorTaskId: task.id });
  }

  function scheduleJobPoll(delayMs) {
    if (jobPollTimer) clearTimeout(jobPollTimer);
    jobPollTimer = setTimeout(function () {
      jobPollTimer = null;
      pollBackgroundJobs();
    }, typeof delayMs === 'number' ? delayMs : 2500);
  }

  async function handleRoundApproval(task, decision, note, reviewerName) {
    const log = U.getLatestExecution(task);
    const taskId = task.id;
    if (task.approval.status !== 'pending' || runningAiTaskIds[taskId] || movingTasks.has(taskId)) return;
    if (!log || !log.jobId || log.status !== 'awaiting_approval') {
      U.showToast('找不到追加轮次对应的后台任务，请刷新任务记录。', { undoable: false });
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
          throw new Error('后台未确认续跑，请' + Workbench.host.restart + '后重试。');
        }
      } else {
        await Workbench.agentJobs.rejectRoundExtension(taskId, log.jobId, note);
      }
      const current = Workbench.store.getTaskById(taskId);
      if (movingTasks.has(taskId) || !current || !current.approval || current.approval.id !== task.approval.id) return;
      const updated = Workbench.store.resolveTaskApproval(taskId, decision, note, reviewerName);
      U.renderAll();
      if (updated && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        U.refreshTaskModalHeaderAndLogs(updated);
      }
      U.showToast(decision === 'approved' ? '已批准追加轮次，正在从断点继续执行' : '已驳回追加轮次申请，已留存本轮阶段产出', { undoable: false });
      if (decision === 'approved') scheduleJobPoll(300);
    } catch (err) {
      U.showToast((err && err.message) || '后台未确认审批结果，请重试。', { undoable: false });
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

  // 仅处理浏览器直连。先保存成品，再交给与后台相同的结算入口。
  async function applyAiExecutionResult(taskId, logId, member, modelId, result) {
    const task = getRunningExecutionTask(taskId, logId);
    if (!task || movingTasks.has(taskId)) return;
    let saved = Boolean(result.agentUsed);
    if (!saved && !result.approvalRequest && !result.errorReport) {
      const log = task.executionLogs.find(function (l) { return l.id === logId; });
      const output = await Workbench.workspace.saveOutput(
        member, task, result.text, result.model || modelId, log.roundNumber, log.stepNumber
      );
      if (output && output.ok) {
        saved = true;
        const files = (result.files || []).slice();
        if (output.folderName && output.fileName) files.push('结果展示/' + output.fileName);
        result = Object.assign({}, result, {
          relativePath: output.relativePath || result.relativePath,
          folderName: output.folderName || '',
          files: files,
        });
      } else if (output && output.status === 422) {
        throw new Error(output.error || '交付检查未通过');
      }
    }

    const outcome = Workbench.settlement.settleDirectResult(taskId, logId, member, modelId, result, saved);
    delete runningAiTaskIds[taskId];
    if (outcome === 'skipped') return;
    const current = Workbench.store.getTaskById(taskId);
    const latest = U.getLatestExecution(current);
    let tab;
    if (outcome === 'approval') {
      tab = 'approval';
      if (!supervisorIsHandling(current, tab)) {
        U.showToast('⚠ 「' + member.name + '」提交了审批申请，请点击「查看」', { undoable: false });
      }
    } else if (outcome === 'error' || outcome === 'quality_failed') {
      tab = 'error';
      if (!supervisorIsHandling(current, tab)) {
        U.showToast('⛔ ' + (current.errorReport && current.errorReport.title || '任务执行报错'), { errorTaskId: taskId });
      }
    } else if (outcome === 'quality_retry') {
      U.showToast('质检未通过，已安排重做。', { undoable: false });
    } else if (current.awaitingSubtasks) {
      const count = Workbench.store.getParentTaskProgress(taskId).total;
      U.showToast('「' + member.name + '」已交付阶段成果，等待 ' + count + ' 条必做子任务验收。', { undoable: false });
    } else {
      const steps = (latest.toolSteps || []).length;
      const files = (latest.files || []).filter(function (path) { return String(path).startsWith('结果展示/'); }).length;
      const summary = '用时' + U.formatDuration(latest.durationMs) +
        (steps ? ' · 调用 ' + steps + ' 次工具' : '') + (files ? ' · 交付 ' + files + ' 份成品' : '');
      U.noteCardMove(taskId, { extra: '「' + member.name + '」已交付（' + summary + '）' });
    }
    U.renderAll();
    if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) U.refreshTaskModalHeaderAndLogs(current, tab);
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
      for (const [jobId, stop] of Array.from(pendingStops)) {
        const job = jobsById[jobId];
        // 后台停下后还要等统一结算写到卡片上（reconciledAt 追上 updatedAt），两步都完成才算数
        if (job && (job.status === 'cancelling' || (job.status === 'cancelled' && !(job.reconciledAt >= job.updatedAt)))) continue;
        pendingStops.delete(jobId);
        if (job && job.status === 'cancelled') await announceStopped(stop, job);
      }

      const STATUS = Workbench.STATUS;
      let anyChanged = false;
      // 点击追加审批后立即刷新时，用后端已提交的决定恢复本地审批与日志状态。
      Workbench.store.getTasks().forEach(function (task) {
        if (task.status !== STATUS.IN_PROGRESS || movingTasks.has(task.id) || runningAiTaskIds[task.id] ||
            !task.approval || task.approval.status !== 'pending' || !task.approval.extraToolRounds) return;
        const log = U.getLatestExecution(task);
        const job = log && jobsById[log.jobId];
        if (!job || job.taskId !== task.id || (!job.roundExtensionUsed && !job.roundExtensionRejected)) return;
        Workbench.store.resolveTaskApproval(task.id, job.roundExtensionRejected ? 'rejected' : 'approved', job.roundDecisionNote || '');
        anyChanged = true;
      });
      if (anyChanged) U.renderAll();
      const anyRunning = jobs.some(function (j) { return j && (j.status === 'running' || j.status === 'cancelling'); });
      nextDelay = anyRunning || pendingStops.size ? 1500 : 4000;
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
        if (context && context.review && context.review.decision === 'pending') {
          if (Workbench.store.expireSupervisorReview(task.id)) U.renderAll();
          return;
        }
        if (context && !context.review) {
          routeIssueToSupervisor(task, context).catch(function () {
            Workbench.store.finishSupervisorReview(task.id, context.issue.item.id, 'human', '主管处理流程中断，请人工处理。');
            U.renderAll();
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
    U.renderAll();
  }

  async function routeIssueToSupervisor(task, context) {
    const { issue, manager } = context;
    const incidentId = issue.item.id;
    if (!Workbench.store.beginSupervisorReview(task.id, issue.kind, incidentId)) return;
    U.renderAll();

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
      U.renderAll();
      if (S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
        U.refreshTaskModalHeaderAndLogs(Workbench.store.getTaskById(task.id));
      }
      U.showToast('AI 主管「' + manager.name + '」已将「' + task.title + '」转交人工处理', { undoable: false });
      return;
    }

    const current = Workbench.store.getTaskById(task.id);
    const note = 'AI 主管「' + manager.name + '」：' + verdict.note;
    const reviewKey = task.id + ':' + incidentId;
    if (applyingSupervisorReviews.has(reviewKey)) return;
    applyingSupervisorReviews.add(reviewKey);
    try {
      if (decision === 'retry') {
        const failedRun = U.getLatestExecution(current);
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
          U.renderAll();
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
    U.renderAll();
    if (S.modalTaskId === task.id && !els.taskModalBackdrop.hidden) {
      U.refreshTaskModalHeaderAndLogs(Workbench.store.getTaskById(task.id));
    }
  }

  async function handleExecuteTask(taskId, options) {
    const opts = options || {};
    if (movingTasks.has(taskId)) return;

    if (Workbench.store.isTaskStopping(Workbench.store.getTaskById(taskId))) {
      U.showToast('正在切断上一次执行，后台停下后再重新执行。', { undoable: false });
      return;
    }
    if (U.isTaskAiRunning(taskId)) {
      U.showToast('该任务正在由 AI 员工在后台执行中，请稍候', { undoable: false });
      return;
    }

    let task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    if (Workbench.store.isCycleBlocked(task)) {
      U.showToast(task.cyclePending ? '本期已排队，前一期执行或审批结束后会自动继续。'
        : '同一周期模板还有其他期次正在执行或审批，请稍后再试。', { undoable: false });
      return;
    }
    if (task.approval && task.approval.status === 'pending' && task.approval.extraToolRounds) {
      U.showToast('请先处理本次追加轮次申请', { undoable: false });
      return;
    }
    if (task.isGroup) {
      if (isGroupHumanStepRunning(task)) {
        U.showToast('当前人工步骤正在执行，请先完成本步。', { undoable: false });
        return;
      }
      if (task.approval && task.approval.status === 'pending' && !opts.approvalBypass) {
        U.showToast('请先处理当前步骤的审批。', { undoable: false });
        return;
      }
      if (opts.restartGroup || opts.reworkFeedback || !Workbench.store.getGroupActiveItem(task)) {
        if (!opts.reexecuteConfirmed && !opts.reworkFeedback) {
          U.openReexecuteModal(task, Object.assign({}, opts, { restartGroup: true }));
          return;
        }
        task = Workbench.store.resetTaskGroup(taskId);
        if (!task) return;
        U.renderAll();
        if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) U.refreshTaskModalHeaderAndLogs(task);
      }
      try {
        task = Workbench.store.prepareGroupExecution(task);
      } catch (err) {
        U.showToast(err.message, { undoable: false });
        return;
      }
    }
    const latest = U.getLatestExecution(task);
    const lastSuccess = U.getLastSuccessfulExecution(task);
    const rework = opts.reworkFeedback
      ? { feedback: opts.reworkFeedback, previousLogId: lastSuccess ? lastSuccess.id : '' }
      : latest && latest.status !== 'completed' ? U.getRework(task, latest) : null;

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
      U.openReexecuteModal(task, opts);
      return;
    }

    const member = task.assigneeId ? Workbench.store.getMemberById(task.assigneeId) : null;
    if (opts.automaticDispatch && !member) {
      reportAutomaticDispatchIssue(task, null, '', '子任务未匹配到执行人员。');
      return;
    }
    if (task.isGroup && task.assigneeId && !member) {
      U.showToast('当前步骤的员工已移除，请到「修改任务组」重新指派。', { undoable: false });
      return;
    }
    const reportRetry = opts.retryError ? {
      retryError: true,
      errorNote: opts.errorNote || '',
      resumeFolderName: opts.resumeFolderName || '',
      qualityLogId: opts.qualityLogId || '',
    } : null;

    // 情况 1：指派给 AI 员工 → 先校验是否已配置可用模型，再校验沙盒红线与权限审批策略
    const decision = Workbench.store.decideLaunch(member, opts.approvalBypass || opts.supervisorRetry);
    if (decision !== 'human') {
      const modelId = Workbench.store.getMemberModelId(member);
      if (decision === 'no_model') {
        if (opts.automaticDispatch) {
          reportAutomaticDispatchIssue(task, member, '', '执行人员尚未绑定可用模型。');
          return;
        }
        if (rework) {
          reportReworkSetupError(task, member, rework, '', '请先在「人员」中为该员工绑定模型。');
          return;
        }
        if (Workbench.store.getEnabledModels().length) {
          U.showToast('请先为「' + member.name + '」绑定模型', { undoable: false });
          U.openMemberModal(member.id);
        } else {
          U.showToast('请先添加可用模型，再为「' + member.name + '」绑定', { undoable: false });
          U.openGeminiModal();
        }
        return;
      }
      const modelMeta = Workbench.store.getModelDisplayMeta(modelId);
      const permKey = member.permissionLevel || 'ask_important';
      const permInfo = Workbench.PERMISSION_LEVELS[permKey] || Workbench.PERMISSION_LEVELS.ask_important;

      // 「向我申请」的员工先转审批，判断规则在 store.decideLaunch（后台自动派发用同一份）。
      // 沙盒外红线由后端工具层（agent/approval.py + agent/sandbox.py）与 AI 语义审批按实际动作实时拦截，
      // 「仅重要事项申请」也由它们判断，这里不按任务正文或优先级预拦。
      if (decision === 'approval') {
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
        U.renderAll();
        if (pendingAll && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
          U.refreshTaskModalHeaderAndLogs(pendingAll, 'approval');
        }
        if (!supervisorIsHandling(pendingAll, 'approval')) {
          U.showToast('⚠ 「' + member.name + '」已提交执行前审批申请，请点击「查看」处理', { undoable: false });
        }
        return;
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
        U.showToast('请先在「配置模型 → ' + providerName + '」中填入 API Key 或切换代理模式', { undoable: false });
        U.openGeminiModal(provider);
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
        U.noteCardMove(taskId, { extra: rework ? ('已打回给「' + member.name + '」重做') : ('已派发给「' + member.name + '」执行') });
      }
      runningAiTaskIds[taskId] = true;
      U.renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        U.refreshTaskModalHeaderAndLogs(started.task);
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
          execOpts.errorContext = Object.assign(
            { note: reportRetry.errorNote, resumeFolderName: reportRetry.resumeFolderName },
            Workbench.store.getQualityPreviousVersion(task, reportRetry.qualityLogId)
          );
        }
        if (rework) {
          const previous = (task.executionLogs || []).find(function (run) { return run.id === rework.previousLogId; });
          const delivery = U.resolveRunDelivery(task, previous);
          execOpts.reworkContext = {
            feedback: rework.feedback,
            previousOutput: (previous && previous.output) || '',
            previousFiles: delivery ? delivery.files : [],
            previousFolderName: delivery ? delivery.folderName : '',
          };
        }

        // 优先提交到本地 server.py 后台持久化队列（刷新/关网页均不中断，只要本地服务开着就会做完）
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
            U.renderAll();
            if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
              const latestModal = Workbench.store.getTaskById(taskId);
              if (latestModal) U.refreshTaskModalHeaderAndLogs(latestModal);
            }
            if (!movedOnStart) {
              U.showToast(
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

        // 质检由本地服务完成；浏览器直连做出来的成品没人检查，不能当作合格交付
        if (started.log.qualityPlan) {
          throw new Error('这个任务设置了 AI 质检，需要本地服务才能执行。请' + Workbench.host.restart + '，再重新执行。');
        }

        // 降级：未启动本地 server.py 时回退为浏览器直连执行
        const pendingMove = movingTasks.get(taskId);
        if (pendingMove) await pendingMove;
        if (!getRunningExecutionTask(taskId, started.log.id)) return;
        if (!movedOnStart) {
          U.showToast(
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
        if (!getRunningExecutionTask(taskId, started.log.id)) {
          if (err && err.runReplaced) {
            // 执行记录被其他页面或后台的更新取代：没有启动，说明原因并恢复按钮
            delete runningAiTaskIds[taskId];
            U.renderAll();
            U.showToast(err.message, { undoable: false });
          }
          return;
        }
        if (err && err.backendSubmissionUnconfirmed) {
          delete runningAiTaskIds[taskId];
          scheduleJobPoll(300);
          U.showToast(err.message, { undoable: false });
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
        U.renderAll();
        if (failedTask && S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
          U.refreshTaskModalHeaderAndLogs(failedTask, 'error');
        }
        if (failedTask) {
          U.showToast('⛔ 任务执行报错，已标记需人工处理：' + errMsg, { errorTaskId: taskId });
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
      if (humanMoved) U.noteCardMove(taskId, { extra: notice, undoable: true });
      U.renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        U.refreshTaskModalHeaderAndLogs(startedHuman.task);
      }
      if (!humanMoved) U.showToast(notice, { undoable: true });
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
    recurringNotice: recurringNotice,
    renderPurgeStepUI: renderPurgeStepUI,
    supervisorIsHandling: supervisorIsHandling,
  });
})(window);

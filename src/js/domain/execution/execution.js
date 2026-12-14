window.Workbench.storeModules.execution = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function saveTaskAiResult(id, result) {
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    target.aiResult = {
      text: String(result.text || ''),
      model: String(result.model || ''),
      tier: String(result.tier || ''),
      assigneeName: String(result.assigneeName || ''),
      updatedAt: Date.now(),
    };
    target.updatedAt = Date.now();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // 将执行日志序列解析为准确的「轮次（Round：进入进行中）」与「步骤（Step：本轮内执行动作）」
  function resolveLogsRoundSteps(logs) {
    const list = Array.isArray(logs) ? logs : [];
    const chrono = list.slice().reverse(); // 从最早到最新
    let curRound = 0;
    let curStep = 0;
    const mapById = {};
    const resolved = chrono.map(function (log, idx) {
      const prev = idx > 0 ? chrono[idx - 1] : null;
      const stored = Boolean(log && typeof log.roundNumber === 'number' && log.roundNumber >= 1);
      let r = 0;
      let s = 0;
      if (stored) {
        // 编号由后端判定并写入日志，显示层直接采用，不再重算（避免两套算法漂移）
        r = Math.floor(log.roundNumber);
        s = (typeof log.stepNumber === 'number' && log.stepNumber >= 1) ? Math.floor(log.stepNumber) : 1;
      } else {
        // 兼容历史日志：仅在缺少编号时按旧规则顺推
        const sameRound = Boolean(
          prev && prev.status !== 'completed' && curRound >= 1 && log && log.triggerType !== 'schedule'
        );
        r = sameRound ? curRound : curRound + 1;
        s = sameRound ? curStep + 1 : 1;
      }
      curRound = Math.max(curRound, r);
      curStep = (r === curRound) ? s : curStep;
      const entry = { log: log, roundNumber: r, stepNumber: s };
      if (log && log.id) mapById[log.id] = entry;
      return entry;
    });
    return { chrono: resolved, byId: mapById, maxRound: curRound };
  }

  function computeNextRoundAndStep(target, meta) {
    const logs = Array.isArray(target.executionLogs) ? target.executionLogs : [];
    const parsed = resolveLogsRoundSteps(logs);
    const latestEntry = parsed.chrono.length > 0 ? parsed.chrono[parsed.chrono.length - 1] : null;

    if (meta && typeof meta.roundNumber === 'number' && meta.roundNumber >= 1) {
      return {
        roundNumber: Math.floor(meta.roundNumber),
        stepNumber: (typeof meta.stepNumber === 'number' && meta.stepNumber >= 1) ? Math.floor(meta.stepNumber) : 1,
      };
    }

    // 审批通过后继续执行：沿用当前轮次与步骤，不新增 Step
    if (meta && meta.approvalResume && latestEntry) {
      return {
        roundNumber: latestEntry.roundNumber,
        stepNumber: latestEntry.stepNumber,
      };
    }

    if (target.isGroup && latestEntry) {
      return target.groupRestartPending
        ? { roundNumber: latestEntry.roundNumber + 1, stepNumber: 1 }
        : { roundNumber: latestEntry.roundNumber, stepNumber: latestEntry.stepNumber + 1 };
    }

    // 轮次 = 交付周期：只有上一次已交付（completed）后再执行、或打回重做，才开新一轮。
    // 没交付过就重跑（报错重试、手动重跑、定时到点等）都留在本轮，Step + 1。
    // 周期任务每一期是新卡片，自然从第 1 轮第 1 步开始。
    if (!latestEntry) {
      return { roundNumber: 1, stepNumber: 1 };
    }
    const delivered = latestEntry.log && latestEntry.log.status === 'completed';
    if (delivered || (meta && meta.isNewRework) || (meta && meta.forceNewRound)) {
      return { roundNumber: parsed.maxRound + 1, stepNumber: 1 };
    }
    return {
      roundNumber: latestEntry.roundNumber,
      stepNumber: latestEntry.stepNumber + 1,
    };
  }

  function computeRunInputDiff(prevLog, curSnapshot) {
    const diffs = [];
    const prevSnap = prevLog && prevLog.inputSnapshot ? prevLog.inputSnapshot : null;
    if (prevSnap) {
      if (prevSnap.title !== curSnapshot.title) {
        diffs.push('标题修改：「' + (prevSnap.title || '') + '」→「' + (curSnapshot.title || '') + '」');
      }
      if ((prevSnap.note || '').trim() !== (curSnapshot.note || '').trim()) {
        const excerpt = (curSnapshot.note || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        diffs.push('任务正文已调整' + (excerpt ? ('：' + excerpt + ((curSnapshot.note || '').trim().length > 60 ? '...' : '')) : ''));
      }
      if (prevSnap.assigneeName && curSnapshot.assigneeName && prevSnap.assigneeName !== curSnapshot.assigneeName) {
        diffs.push('切换执行人：' + prevSnap.assigneeName + ' → ' + curSnapshot.assigneeName);
      }
      if (prevSnap.model && curSnapshot.model && prevSnap.model !== curSnapshot.model) {
        diffs.push('切换模型：' + prevSnap.model + ' → ' + curSnapshot.model);
      }
    }
    if (curSnapshot.reworkFeedback) {
      diffs.push('审核打回要求：' + curSnapshot.reworkFeedback);
    }
    if (curSnapshot.errorNote) {
      diffs.push((curSnapshot.errorNoteFrom === 'quality' ? '质检修改意见：' : '报错修改指引：') + curSnapshot.errorNote);
    }
    if (curSnapshot.approvalNote) {
      diffs.push('审批附言：' + curSnapshot.approvalNote);
    }
    return diffs;
  }

  // 历程里展示的「任务要求的变化」。任务组的旧记录曾拿上一步（别的步骤）来比，这里改按同一步之前的执行重算
  function getRunInputDiff(task, log) {
    if (!log) return [];
    if (!task || !log.groupStepId || !log.inputSnapshot) {
      return Array.isArray(log.inputDiff) ? log.inputDiff.slice() : [];
    }
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const index = logs.indexOf(log);
    const earlier = index >= 0 ? logs.slice(index + 1) : logs.filter(function (entry) {
      return (entry.startedAt || 0) < (log.startedAt || 0);
    });
    const prevSameStep = earlier.find(function (entry) { return entry.groupStepId === log.groupStepId; }) || null;
    return computeRunInputDiff(prevSameStep, log.inputSnapshot);
  }

  function startTaskExecution(taskId, meta) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target) return null;
    const groupStep = domain.groups.getGroupActiveItem(target);
    if (target.isGroup && !groupStep) return null;
    if (domain.stop.isTaskStopping(target)) return null;
    if (groupStep && target.executionLogs[0] && target.executionLogs[0].status === 'running') return null;

    if (domain.templateCycles.cycleBlocked(target)) return null;
    if (!meta || !meta.skipSnapshot) {
      domain.undo.trackUndo(TASKS_KEY, target);
    }
    if (!Array.isArray(target.executionLogs)) {
      target.executionLogs = [];
    }

    domain.templateCycles.consumeReservation(target);
    if (target.cyclePending) target.cyclePending = false;
    // 必须在把 target.status 改为 IN_PROGRESS 之前计算轮次（是否新进入「进行中」）与 Step
    const rs = computeNextRoundAndStep(target, meta);
    // 任务组只和同一步之前的执行比较「要求变了什么」；换到下一步本来就是另一份要求，不算变化
    const prevLog = groupStep
      ? (target.executionLogs.find(function (log) { return log.groupStepId === groupStep.id; }) || null)
      : (target.executionLogs.length > 0 ? target.executionLogs[0] : null);
    if (groupStep) domain.groups.syncGroupStep(target);

    const now = (meta && typeof meta.startedAt === 'number' && meta.startedAt > 0) ? meta.startedAt : Date.now();
    target.status = STATUS.IN_PROGRESS;
    target.startedAt = now;
    target.archivedAt = null;
    target.awaitingNextStep = false;
    target.autoWorkflowHold = false;
    delete target.qualityFollowUp;
    target.updatedAt = Date.now();
    if (target.errorReport && target.errorReport.status === 'open') {
      const retryNote = (meta && typeof meta.errorNote === 'string') ? meta.errorNote.trim() : '';
      const resolvedStatus = (meta && meta.errorRetry) ? 'retried' : 'resolved';
      const openLog = target.executionLogs.find(function (l) {
        return l && ((l.errorSnapshot && l.errorSnapshot.status === 'open') || l.status === 'failed');
      });
      if (openLog) {
        if (!openLog.errorSnapshot) {
          openLog.errorSnapshot = {
            title: target.errorReport.title || '任务执行报错',
            reason: target.errorReport.reason || openLog.error || '',
            humanAction: target.errorReport.humanAction || '',
            source: target.errorReport.source || 'runtime',
            reporterName: target.errorReport.reporterName || openLog.executorName || 'AI 员工',
            model: target.errorReport.model || openLog.model || '',
            reportedAt: target.errorReport.reportedAt || openLog.endedAt || now,
          };
        }
        if (openLog.errorSnapshot.status === 'open' || !openLog.errorSnapshot.status) {
          openLog.errorSnapshot.status = resolvedStatus;
          openLog.errorSnapshot.resolvedAt = now;
          if (retryNote) openLog.errorSnapshot.resolutionNote = retryNote;
        }
      }
      target.errorReport = null;
    }

    const roundNumber = rs.roundNumber;
    const stepNumber = rs.stepNumber;

    let triggerType = target.groupRestartPending ? 'group_restart' : ((meta && meta.triggerType) ? String(meta.triggerType) : '');
    target.groupRestartPending = false;
    if (!triggerType) {
      if (meta && meta.rework) {
        triggerType = 'rework';
      } else if (meta && meta.scheduledAuto) {
        triggerType = 'schedule';
      } else if (meta && meta.errorRetry) {
        triggerType = 'error_retry';
      } else if (meta && meta.approvalResume) {
        triggerType = 'approval_resume';
      } else if (target.executionLogs.length === 0) {
        triggerType = 'initial';
      } else {
        triggerType = 'manual_rerun';
      }
    }

    const inputSnapshot = {
      title: String(groupStep ? groupStep.title : (target.title || '')),
      note: String(target.note || ''),
      priority: String(target.priority || 'normal'),
      assigneeName: meta.executorName || '未指派',
      model: meta.model || '人工执行',
      reworkFeedback: (meta && meta.rework && meta.rework.feedback) ? String(meta.rework.feedback) : '',
      errorNote: (meta && meta.errorNote) ? String(meta.errorNote) : '',
      ...(triggerType === 'quality_retry' ? { errorNoteFrom: 'quality' } : {}),
      approvalNote: (meta && meta.approvalNote) ? String(meta.approvalNote) : '',
    };
    const inputDiff = computeRunInputDiff(prevLog, inputSnapshot);

    const logEntry = {
      id: typeof meta.requestLogId === 'string' && meta.requestLogId ? meta.requestLogId : domain.storage.generateId('run'),
      roundNumber: roundNumber,
      stepNumber: stepNumber,
      runNumber: roundNumber,
      triggerType: triggerType,
      ...(groupStep ? { groupStepId: groupStep.id, groupRunId: target.groupRunId } : {}),
      jobId: (meta && meta.jobId) ? String(meta.jobId) : null,
      ...(meta.scheduledSlot ? { scheduledSlot: String(meta.scheduledSlot) } : {}),
      // 本次执行开始时的质检设置；结算时没拿到质检结果就不能当作通过
      ...(meta.executorType === 'ai' && domain.quality.normalizeQualityCheck(target.qualityCheck)
        ? { qualityPlan: domain.quality.normalizeQualityCheck(target.qualityCheck) } : {}),
      ...(meta.recheckOfLogId ? { recheckOfLogId: String(meta.recheckOfLogId) } : {}),
      liveStage: (meta && meta.liveStage) ? String(meta.liveStage) : '',
      status: 'running',
      executorName: meta.executorName || '未指派',
      executorRole: meta.executorRole || '',
      executorType: meta.executorType === 'ai' ? 'ai' : 'human',
      tier: meta.tier || null,
      tierLabel: meta.tierLabel || '',
      model: meta.model || '人工执行',
      startedAt: now,
      endedAt: null,
      durationMs: null,
      summary: meta.summary || '',
      rework: meta.rework || null,
      inputSnapshot: inputSnapshot,
      inputDiff: inputDiff,
      // 开始执行时的任务要求，交付结算时用来判断执行期间有没有改过需求
      contentSignature: domain.fields.buildTaskContentSignature(target),
      approvalSnapshot: null,
      errorSnapshot: null,
      resolvedPreviousError: false,
      output: '',
      error: '',
      toolSteps: [],
    };

    target.executionLogs.unshift(logEntry);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) domain.review.syncParentMainTaskProgress(target.parentTaskId);
    return {
      task: JSON.parse(JSON.stringify(target)),
      log: JSON.parse(JSON.stringify(logEntry)),
    };
  }

  function attachJobIdToLog(taskId, logId, jobId, liveStage, numbering) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !Array.isArray(target.executionLogs)) return null;
    const log = target.executionLogs.find(function (l) { return l.id === logId; });
    if (!log || log.status === 'cancelled') return null;
    log.jobId = String(jobId || '');
    delete log.backendSubmissionAt;
    if (liveStage) {
      log.liveStage = String(liveStage);
    }
    // 采用后端判定的轮次与步骤，覆盖前端的占位编号
    if (numbering && typeof numbering.roundNumber === 'number' && numbering.roundNumber >= 1) {
      const roundNumber = Math.floor(numbering.roundNumber);
      const stepNumber = (typeof numbering.stepNumber === 'number' && numbering.stepNumber >= 1)
        ? Math.floor(numbering.stepNumber)
        : 1;
      log.roundNumber = roundNumber;
      log.runNumber = roundNumber;
      log.stepNumber = stepNumber;
    }
    target.updatedAt = Date.now();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function markBackendSubmission(taskId, logId) {
    const task = state.tasks.find(function (entry) { return entry.id === taskId; });
    const log = task && task.executionLogs.find(function (entry) { return entry.id === logId; });
    if (!log || log.status !== 'running') return;
    log.backendSubmissionAt = Date.now();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
  }

  function updateRunningLogProgress(taskId, logId, liveStage, toolSteps) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !Array.isArray(target.executionLogs)) return false;
    const log = target.executionLogs.find(function (l) { return l.id === logId; });
    if (!log || log.status !== 'running') return false;
    const nextStage = String(liveStage || '');
    const nextSteps = Array.isArray(toolSteps) ? toolSteps : (log.toolSteps || []);
    const stageChanged = (log.liveStage || '') !== nextStage;
    const stepsChanged = (log.toolSteps ? log.toolSteps.length : 0) !== nextSteps.length;
    if (!stageChanged && !stepsChanged) return false;
    log.liveStage = nextStage;
    log.toolSteps = nextSteps.slice();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return true;
  }

  function completeTaskExecution(taskId, logId, payload) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || target.status === STATUS.DELETED) return null;

    const now = (payload && typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : Date.now();
    const log = (target.executionLogs || []).find(function (l) { return l.id === logId; });
    if (log && log.status === 'cancelled') return null;
    // 执行期间改过任务要求：这份成果对应的是开始时的要求，不能算作符合现在的要求
    const changedDuringRun = Boolean(log && typeof log.contentSignature === 'string' && log.contentSignature &&
      log.contentSignature !== domain.fields.buildTaskContentSignature(target));
    const groupStep = domain.groups.getGroupActiveItem(target);
    if (target.isGroup && (!groupStep || !log || log !== target.executionLogs[0] ||
        !['running', 'awaiting_approval'].includes(log.status) ||
        (log.groupStepId && log.groupStepId !== groupStep.id) ||
        (log.groupRunId && log.groupRunId !== target.groupRunId))) return null;
    if (log) {
      log.status = 'completed';
      log.liveStage = '';
      log.endedAt = payload.logEndedAt || now;
      log.durationMs = Math.max(0, log.endedAt - (log.startedAt || log.endedAt));
      if (payload.qualityCheck) log.qualityCheck = payload.qualityCheck;
      log.output = String(payload.output || '');
      log.summary = payload.summary || (target.isGroup ? '步骤执行完成' : '执行完成');
      log.error = '';
      if (payload.model) log.model = payload.model;
      log.workspaceDir = String(payload.workspaceDir || '');
      log.folderName = String(payload.folderName || '');
      log.files = Array.isArray(payload.files) ? payload.files.slice() : [];
      if (target.isGroup) log.fileGroups = payload.fileGroups || {};
      log.toolSteps = Array.isArray(payload.toolSteps) ? payload.toolSteps.slice() : [];
      if (changedDuringRun) log.requirementChangedDuringRun = true;

      const logIdx = (target.executionLogs || []).indexOf(log);
      const prevLog = logIdx >= 0 ? target.executionLogs[logIdx + 1] : null;
      if (prevLog && (prevLog.status === 'failed' || prevLog.errorSnapshot)) {
        log.resolvedPreviousError = true;
        if (prevLog.errorSnapshot && prevLog.errorSnapshot.status !== 'resolved') {
          prevLog.errorSnapshot.status = 'resolved';
          prevLog.errorSnapshot.resolvedAt = now;
        }
      }
    }

    if (payload.output) {
      target.aiResult = {
        text: String(payload.output),
        model: String(payload.model || (log && log.model) || ''),
        tier: String(payload.tier || (log && log.tier) || ''),
        assigneeName: String(payload.assigneeName || (log && log.executorName) || ''),
        workspaceDir: String(payload.workspaceDir || ''),
        folderName: String(payload.folderName || ''),
        files: Array.isArray(payload.files) ? payload.files.slice() : [],
        toolSteps: Array.isArray(payload.toolSteps) ? payload.toolSteps.slice() : [],
        updatedAt: now,
      };
    }

    if (payload.autoComplete !== false) {
      if (target.isGroup) {
        // 中间步骤手动推进，全部完成后验收整组。
        const hasNext = domain.groups.advanceGroupStep(target, groupStep, log.id, payload);
        target.archivedAt = null;
        target.deletedAt = null;
        target.awaitingSubtasks = false;
        target.awaitingNextStep = hasNext;
        if (hasNext) {
          target.status = STATUS.IN_PROGRESS;
          target.completedAt = null;
        } else {
          domain.review.markReadyForReview(target, now);
        }
      } else {
        // 若本任务尚有未完成的必做子任务，仍保留在「进行中」等待子任务交付
        const subProg = domain.review.getParentTaskProgress(target.id);
        if (subProg.total > 0 && !subProg.allDone) {
          target.status = STATUS.IN_PROGRESS;
          target.awaitingSubtasks = true;
          target.completedAt = null;
        } else {
          domain.review.markReadyForReview(target, now);
        }
      }
    } else if (payload.awaitingSubtasks) {
      target.status = STATUS.IN_PROGRESS;
      target.awaitingSubtasks = true;
      target.completedAt = null;
    }
    target.lastCompletedSignature = changedDuringRun ? log.contentSignature : domain.fields.buildTaskContentSignature(target);
    target.modifiedSinceLastSuccess = changedDuringRun;
    if (target.errorReport && target.errorReport.status === 'open') {
      target.errorReport.status = 'resolved';
      target.errorReport.resolvedAt = now;
    }

    target.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) {
      domain.review.syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_completed',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '子任务「' + target.title + '」已完成交付',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  function failTaskExecution(taskId, logId, errorMessage) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target) return null;

    const now = Date.now();
    const log = (target.executionLogs || []).find(function (l) { return l.id === logId; });
    if (log) {
      log.status = 'failed';
      log.endedAt = now;
      log.durationMs = Math.max(0, now - (log.startedAt || now));
      log.error = String(errorMessage || '执行失败');
      log.summary = '执行失败';
    }

    target.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  return {
    saveTaskAiResult, resolveLogsRoundSteps, computeNextRoundAndStep, getRunInputDiff,
    startTaskExecution, attachJobIdToLog, markBackendSubmission, updateRunningLogProgress,
    completeTaskExecution, failTaskExecution
  };
};

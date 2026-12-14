window.Workbench.storeModules.review = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function getSubtasksOf(parentTaskId) {
    if (!parentTaskId) return [];
    return domain.storage.cloneList(
      state.tasks.filter(function (t) {
        return t && t.parentTaskId === parentTaskId && t.status !== STATUS.DELETED;
      })
    );
  }

  // 任务是否已通过验收：在「已完成」，或从「已完成」归档。
  // 旧的归档卡片没有记录从哪里归档，沿用原约定算已验收
  function isTaskAccepted(task) {
    return Boolean(task) && (task.status === STATUS.DONE || (task.status === STATUS.ARCHIVED &&
      (!task.archivedFromStatus || task.archivedFromStatus === STATUS.DONE)));
  }

  function getParentTaskProgress(parentTaskId) {
    const subs = state.tasks.filter(function (t) {
      return t && t.parentTaskId === parentTaskId && t.status !== STATUS.DELETED;
    });
    const completed = subs.filter(isTaskAccepted).length;
    const archivedUnaccepted = subs.filter(function (s) {
      return s.status === STATUS.ARCHIVED && !isTaskAccepted(s);
    });
    const failedTasks = subs.filter(function (s) {
      return s.errorReport && s.errorReport.status === 'open';
    });
    const pendingApprovalTasks = subs.filter(function (s) {
      return s.approval && s.approval.status === 'pending';
    });
    const inProgress = subs.filter(function (s) { return s.status === STATUS.IN_PROGRESS; }).length;
    const todo = subs.filter(function (s) { return s.status === STATUS.TODO; }).length;
    return {
      total: subs.length,
      completed: completed,
      inProgress: inProgress,
      todo: todo,
      failedCount: failedTasks.length,
      pendingApprovalCount: pendingApprovalTasks.length,
      failedTasks: failedTasks.map(function (s) { return { id: s.id, title: s.title, taskCode: s.taskCode || '' }; }),
      pendingApprovalTasks: pendingApprovalTasks.map(function (s) { return { id: s.id, title: s.title, taskCode: s.taskCode || '' }; }),
      // 没做完就被归档的子任务：主任务会继续等它，直到移回待做并做完，或删除
      archivedUnaccepted: archivedUnaccepted.map(function (s) { return { id: s.id, title: s.title, taskCode: s.taskCode || '' }; }),
      allDone: subs.length > 0 && completed === subs.length,
    };
  }

  // 主任务还有子任务没验收时，说明为什么不能提交或确认验收；可以验收时返回空字符串
  function getSubtaskReviewBlocker(taskId) {
    const prog = getParentTaskProgress(taskId);
    const left = prog.total - prog.completed;
    if (!left) return '';
    const archived = prog.archivedUnaccepted.length;
    return '还有 ' + left + ' 条必做子任务未验收' +
      (archived ? '（其中 ' + archived + ' 条没做完就归档了，请移回待做继续做，或删除不再等待）' : '') + '。';
  }

  // 子任务交齐只解除等待，不能代替主任务的审批、报错处理或质检。
  function getOwnReviewBlocker(task) {
    if (!task) return '找不到这条任务。';
    if (task.approval && task.approval.status === 'pending') return '请先处理任务审批。';
    if (task.errorReport && task.errorReport.status === 'open') return '请先处理任务报错。';
    if (task.qualityFollowUp) return '正在等待重新执行或质检。';
    const logs = task.executionLogs || [];
    if (logs.some(function (l) { return l.status === 'running' && l.executorType === 'ai'; })) return '任务仍在执行。';
    const latest = logs[0];
    if (!latest) return '';
    if (latest.status === 'awaiting_approval') return '请先完成审批及后续执行。';
    if (latest.status === 'cancelled') return '本次执行已切断，请重新执行。';
    if (latest.status === 'failed' && !(task.errorReport && task.errorReport.status === 'resolved')) return '请先处理执行失败。';
    const check = latest.qualityCheck;
    if ((latest.qualityPlan || check) && !(check && (check.status === 'passed' || check.action === 'released'))) {
      return '请先完成质检或由负责人放行。';
    }
    return '';
  }

  function getReviewBlocker(taskId) {
    const task = state.tasks.find(function (t) { return t.id === taskId; });
    return getOwnReviewBlocker(task) || getSubtaskReviewBlocker(taskId);
  }

  function syncParentMainTaskProgress(parentTaskId, eventRecord, _visited) {
    if (!parentTaskId) return { parent: null, autoCompleted: false, reopened: false };
    const visited = _visited || {};
    if (visited[parentTaskId]) {
      return { parent: null, autoCompleted: false, reopened: false };
    }
    visited[parentTaskId] = true;

    const parent = state.tasks.find(function (t) { return t.id === parentTaskId; });
    if (!parent || parent.status === STATUS.DELETED) {
      return { parent: null, autoCompleted: false, reopened: false };
    }

    const now = Date.now();
    let mutated = false;
    let autoCompleted = false;
    let reopened = false;
    domain.undo.trackUndo(TASKS_KEY, parent);

    if (eventRecord && eventRecord.message) {
      if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
      parent.subtaskEvents.unshift(Object.assign({ at: now }, eventRecord));
      parent.updatedAt = now;
      mutated = true;
    }

    const prog = getParentTaskProgress(parentTaskId);
    const hasRunningExec = Array.isArray(parent.executionLogs) && parent.executionLogs.some(function (l) {
      return l && l.status === 'running';
    });
    const canAutoSettle = !parent.isGroup && parent.status === STATUS.IN_PROGRESS && !hasRunningExec && !getOwnReviewBlocker(parent) && (
      parent.awaitingSubtasks || (prog.total > 0 && prog.allDone)
    );

    if (canAutoSettle) {
      if (prog.total > 0 && prog.allDone) {
        markReadyForReview(parent, now);
        if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
        parent.subtaskEvents.unshift({
          at: now,
          type: 'all_completed',
          message: '全部 ' + prog.total + ' 条必做子任务已验收，主任务移入「待验收」',
        });
        autoCompleted = true;
        mutated = true;
      } else if (parent.awaitingSubtasks && prog.total === 0) {
        markReadyForReview(parent, now);
        if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
        parent.subtaskEvents.unshift({
          at: now,
          type: 'all_cancelled',
          message: '所有必做子任务均已取消或无需继续等待，主任务移入「待验收」',
        });
        autoCompleted = true;
        mutated = true;
      }
    } else if (!parent.isGroup && (parent.status === STATUS.DONE || parent.status === STATUS.REVIEW)
      && prog.total > 0 && !prog.allDone) {
      // 子任务被重开、恢复或新派发 → 父任务重新回到「进行中」等待子任务交付
      parent.status = STATUS.IN_PROGRESS;
      parent.completedAt = null;
      parent.awaitingSubtasks = true;
      parent.updatedAt = now;
      reopened = true;
      mutated = true;
    }

    if (mutated) {
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }

    // 级联向上冒泡：兼容历史遗留的多主管多层派活，确保所有祖先主任务也能同步完结或重开
    if ((autoCompleted || reopened) && parent.parentTaskId && !visited[parent.parentTaskId]) {
      syncParentMainTaskProgress(
        parent.parentTaskId,
        {
          type: autoCompleted ? 'subtask_completed' : 'subtask_reopened',
          subtaskId: parent.id,
          subtaskTitle: parent.title,
          message: autoCompleted
            ? ('子任务「' + parent.title + '」已提交验收')
            : ('子任务「' + parent.title + '」已重新回到进行中'),
        },
        visited
      );
    }

    return {
      parent: JSON.parse(JSON.stringify(parent)),
      autoCompleted: autoCompleted,
      reopened: reopened,
    };
  }

  function reconcileAwaitingParentTasks() {
    // 先同步子任务（兼容旧多层数据），再同步主任务，自动解开此前因多主管派活卡在「进行中」的僵尸任务
    const candidates = state.tasks.filter(function (t) {
      if (!t) return false;
      if (t.status === STATUS.DONE || t.status === STATUS.REVIEW) return Boolean(getSubtaskReviewBlocker(t.id));
      if (t.status !== STATUS.IN_PROGRESS) return false;
      if (t.awaitingSubtasks) return true;
      const prog = getParentTaskProgress(t.id);
      return prog.total > 0 && prog.allDone;
    });
    const subFirst = candidates.filter(domain.supervisor.isSubtaskRecord).concat(candidates.filter(function (t) { return !domain.supervisor.isSubtaskRecord(t); }));
    subFirst.forEach(function (t) {
      syncParentMainTaskProgress(t.id);
    });
  }

  function markReadyForReview(task, now) {
    task.status = STATUS.REVIEW;
    task.completedAt = null;
    task.archivedAt = null;
    task.deletedAt = null;
    task.awaitingSubtasks = false;
    task.updatedAt = now;
    domain.templateCycles.consumeReservation(task);
    if (task.cyclePending) task.cyclePending = false;
    domain.templateCycles.adoptLegacy(task, now);
  }

  function canSubmitTaskForReview(task) {
    if (!task || task.isGroup || ![STATUS.TODO, STATUS.IN_PROGRESS].includes(task.status)
      || task.awaitingSubtasks || getReviewBlocker(task.id)) return false;
    const latest = (task.executionLogs || [])[0];
    if (latest && latest.executorType === 'ai') {
      return (latest.status === 'completed' && !task.modifiedSinceLastSuccess) ||
        (latest.status === 'failed' && task.errorReport && task.errorReport.status === 'resolved');
    }
    const assignee = state.members.find(function (member) { return member.id === task.assigneeId; });
    return !assignee || assignee.type !== 'ai';
  }

  function confirmTaskReview(id, reviewVersion) {
    if (!Number.isFinite(reviewVersion)) return null;
    const target = state.tasks.find(function (task) { return task.id === id; });
    if (!target || target.status !== STATUS.REVIEW) return null;
    return domain.lifecycle.moveTask(id, STATUS.DONE, reviewVersion);
  }

  return {
    getSubtasksOf, isTaskAccepted, getParentTaskProgress, getSubtaskReviewBlocker,
    getReviewBlocker, syncParentMainTaskProgress, reconcileAwaitingParentTasks,
    markReadyForReview, canSubmitTaskForReview, confirmTaskReview
  };
};

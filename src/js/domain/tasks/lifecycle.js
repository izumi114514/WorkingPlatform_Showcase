window.Workbench.storeModules.lifecycle = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS, STATUS_META } = domain.constants;

  // 任务最近一次「完成」：执行记录跑完后，任务组停在「待继续」算完成一步（step），
  // 任务（或任务组最后一步）进入「待验收」算全部完成（final）。
  // key 由执行记录和完成类型组成，同一次完成只对应一个 key，界面据此只提醒一次。
  function getCompletionEvent(task) {
    const log = task && (task.executionLogs || [])[0];
    if (!log || log.status !== 'completed') return null;
    let kind = '';
    if (task.status === STATUS.REVIEW && !task.awaitingSubtasks) kind = 'final';
    else if (task.isGroup && task.status === STATUS.IN_PROGRESS && task.awaitingNextStep) kind = 'step';
    if (!kind) return null;
    const items = task.isGroup ? (task.groupItems || []) : [];
    const stepIndex = items.findIndex(function (item) { return item.id === log.groupStepId; });
    return {
      key: log.id + ':' + kind,
      kind: kind,
      taskId: task.id,
      taskTitle: task.title || '未命名任务',
      isGroup: Boolean(task.isGroup),
      stepNumber: stepIndex >= 0 ? stepIndex + 1 : 0,
      stepTotal: items.length,
      stepTitle: stepIndex >= 0 ? (items[stepIndex].title || '') : '',
      endedAt: log.endedAt || 0,
    };
  }

  function moveTask(id, nextStatus, reviewVersion) {
    if (!STATUS_META[nextStatus]) return null;
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target || target.status === nextStatus) return null;
    if (nextStatus === STATUS.REVIEW && !domain.review.canSubmitTaskForReview(target)) return null;
    if (nextStatus === STATUS.ARCHIVED && target.status === STATUS.REVIEW) return null;
    if (nextStatus === STATUS.DONE) {
      const reviewed = target.status === STATUS.REVIEW && target.updatedAt === reviewVersion
        && !domain.review.getReviewBlocker(target.id);
      const restoring = target.status === STATUS.ARCHIVED && domain.review.isTaskAccepted(target) && !domain.review.getReviewBlocker(target.id);
      if ((!reviewed && !restoring) || (target.isGroup && domain.groups.getGroupActiveItem(target))) return null;
    }

    domain.undo.trackUndo(TASKS_KEY, target);
    const now = Date.now();
    const prevStatus = target.status;
    if (nextStatus !== STATUS.TODO) domain.templateCycles.consumeReservation(target);
    target.status = nextStatus;
    if (target.cyclePending && nextStatus !== STATUS.TODO) target.cyclePending = false;
    target.updatedAt = now;

    const settleHumanTimer = function (summaryText) {
      if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
        const latest = target.executionLogs[0];
        if (latest && latest.status === 'running' && latest.executorType !== 'ai') {
          latest.status = 'completed';
          latest.endedAt = now;
          latest.durationMs = Math.max(0, now - (latest.startedAt || now));
          latest.summary = summaryText;
          target.lastCompletedSignature = domain.fields.buildTaskContentSignature(target);
          target.modifiedSinceLastSuccess = false;
        }
      }
    };

    if (nextStatus === STATUS.IN_PROGRESS) {
      target.startedAt = now;
      target.archivedAt = null;
      target.deletedAt = null;
    } else if (nextStatus === STATUS.REVIEW) {
      settleHumanTimer('人工任务已提交验收');
      domain.review.markReadyForReview(target, now);
    } else if (nextStatus === STATUS.DONE) {
      target.completedAt = now;
      target.archivedAt = null;
      target.deletedAt = null;
      settleHumanTimer('任务已标记完成');
    } else if (nextStatus === STATUS.ARCHIVED) {
      target.archivedFromStatus = prevStatus;
      if (!target.completedAt) target.completedAt = now;
      target.archivedAt = now;
      target.deletedAt = null;
      settleHumanTimer('任务已归档至历史任务');
    } else if (nextStatus === STATUS.DELETED) {
      target.previousStatus = prevStatus;
      target.deletedAt = now;
    } else if (nextStatus === STATUS.TODO) {
      target.completedAt = null;
      target.archivedAt = null;
      target.deletedAt = null;
    }

    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) {
      domain.review.syncParentMainTaskProgress(target.parentTaskId);
    }
    return JSON.parse(JSON.stringify(target));
  }

  return {
    getCompletionEvent, moveTask
  };
};

window.Workbench.storeModules.archive = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS, STATUS_META, PRIORITY_META } = domain.constants;

  function sweepAutoArchive() {
    const archiveMs = domain.preferences.getAutoArchiveMs();
    if (!archiveMs) return 0;
    const now = Date.now();
    let count = 0;
    state.tasks.forEach(function (t) {
      if (t.status === STATUS.DONE) {
        const doneTime = t.completedAt || t.updatedAt || t.createdAt;
        if (doneTime && (now - doneTime) > archiveMs) {
          // 周期任务的本期卡片同样按设定天数归档（下一期由独立新卡承接，不再回流待做）
          t.status = STATUS.ARCHIVED;
          t.archivedFromStatus = STATUS.DONE;
          t.archivedAt = now;
          t.updatedAt = now;
          count += 1;
        }
      }
    });
    if (count > 0) {
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }
    return count;
  }

  // 软删除：移入「已删除」卡片，保留在本地数据库中（表盘展示 30 天，不清理数据库）
  function deleteTask(id) {
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target || target.status === STATUS.DELETED) return null;

    domain.undo.trackUndo(TASKS_KEY, target);
    const now = Date.now();
    target.previousStatus = target.status;
    domain.templateCycles.consumeReservation(target);
    target.status = STATUS.DELETED;
    if (target.cyclePending) target.cyclePending = false;
    target.deletedAt = now;
    target.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) {
      domain.review.syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_cancelled',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '负责人已取消子任务「' + target.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  function getDeletedTaskTimestamp(task) {
    return (task && (task.deletedAt || task.updatedAt || task.createdAt)) || 0;
  }

  function isDeletedTaskVisible(task, now) {
    return task.status === STATUS.DELETED && now - getDeletedTaskTimestamp(task) <= domain.preferences.getDeletedRetentionMs();
  }

  function getTaskOutputFolders(rawTasks) {
    const indexed = new Map();
    Object.entries(state.memberOutputs).forEach(function ([workspace, outputs]) {
      if (!Array.isArray(outputs)) return;
      outputs.forEach(function (output) {
        if (!output || !output.savedToDisk || typeof output.folderName !== 'string' || !output.folderName) return;
        if (!indexed.has(output.taskId)) indexed.set(output.taskId, []);
        indexed.get(output.taskId).push([workspace, output.folderName]);
      });
    });
    return rawTasks.map(function (task) {
      const folders = (indexed.get(task.id) || []).slice();
      const records = [task.aiResult].concat(task.executionLogs || [], (task.groupItems || []).map(function (step) {
        return step && step.delivery;
      }));
      records.filter(Boolean).forEach(function (record) {
        if (typeof record.workspaceDir === 'string' && record.workspaceDir &&
            typeof record.folderName === 'string' && record.folderName) folders.push([record.workspaceDir, record.folderName]);
      });
      return {
        id: task.id, title: (task.isGroup && task.groupTitle) || task.title || '未命名任务', folders: folders,
      };
    });
  }

  function getArchivedTaskTimestamp(task) {
    return Number((task && (task.archivedAt || task.completedAt || task.updatedAt || task.createdAt)) || 0);
  }

  function getDeletedOutputPlan(rawTasks, selection, now, section) {
    const isArchived = section === STATUS.ARCHIVED;
    const confirmed = new Map(selection.map(function (item) {
      return [item.id, item.timestamp !== undefined ? item.timestamp : item.deletedAt];
    }));
    return getTaskOutputFolders(rawTasks).map(function (row, index) {
      const task = rawTasks[index];
      const selected = isArchived
        ? (task.status === STATUS.ARCHIVED && confirmed.get(task.id) === getArchivedTaskTimestamp(task))
        : (isDeletedTaskVisible(task, now) && confirmed.get(task.id) === getDeletedTaskTimestamp(task));
      return Object.assign(row, { selected: selected });
    });
  }

  function getTaskSpacePlan(rawTasks, section, now) {
    return getTaskOutputFolders(rawTasks).map(function (row, index) {
      const task = rawTasks[index];
      const deleted = section === STATUS.DELETED;
      const archived = section === STATUS.ARCHIVED;
      const timestamp = Number(deleted ? getDeletedTaskTimestamp(task) :
        (archived ? getArchivedTaskTimestamp(task) :
          (task.completedAt || task.archivedAt || task.updatedAt || task.createdAt)));
      return Object.assign(row, {
        selected: deleted ? isDeletedTaskVisible(task, now) :
          (archived ? task.status === STATUS.ARCHIVED : task.status === STATUS.DONE),
        timestamp: timestamp > 0 && timestamp <= 8640000000000000 ? timestamp : 0,
        priority: Object.prototype.hasOwnProperty.call(PRIORITY_META, task.priority) ? task.priority : 'normal',
      });
    });
  }

  function clearDeletedOutputRecords(rawTasks, results, now) {
    const cleared = new Map(results.map(function (entry) {
      return [entry.id, new Set(entry.failed.map(function (pair) { return JSON.stringify(pair); }))];
    }));
    function canClear(id, workspaceDir, folderName) {
      return cleared.has(id) && !cleared.get(id).has(JSON.stringify([workspaceDir, folderName]));
    }
    const changed = rawTasks.filter(function (task) { return cleared.has(task.id); }).map(function (task) {
      const result = task.aiResult;
      return Object.assign({}, task, {
        outputsClearedAt: now,
        aiResult: result && !canClear(task.id, result.workspaceDir, result.folderName) ? result : null,
        executionLogs: (task.executionLogs || []).map(function (log) {
          if (!log || !canClear(task.id, log.workspaceDir, log.folderName)) return log;
          return Object.assign({}, log, { output: '', files: [], fileGroups: {}, folderName: '' });
        }),
        ...(Array.isArray(task.groupItems) ? { groupItems: task.groupItems.map(function (step) {
          const delivery = step && step.delivery;
          if (!delivery || !canClear(task.id, delivery.workspaceDir, delivery.folderName)) return step;
          return Object.assign({}, step, { delivery: null });
        }) } : {}),
      });
    });
    const outputs = Object.fromEntries(Object.entries(state.memberOutputs).map(function ([workspace, records]) {
      return [workspace, Array.isArray(records) ? records.filter(function (record) {
        return !record || !canClear(record.taskId, workspace, record.folderName);
      }) : records];
    }));
    return { tasks: changed, memberOutputs: outputs };
  }

  function restoreTask(id) {
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target || target.status !== STATUS.DELETED) return null;

    domain.undo.trackUndo(TASKS_KEY, target);
    const now = Date.now();
    const latestLog = (target.executionLogs || [])[0];
    const restoreTo =
      target.previousStatus &&
      STATUS_META[target.previousStatus] &&
      target.previousStatus !== STATUS.DELETED &&
      !(target.previousStatus === STATUS.IN_PROGRESS && latestLog && latestLog.status === 'cancelled')
        ? target.previousStatus
        : STATUS.TODO;
    target.status = restoreTo;
    // 删除期间子任务可能已经重开。恢复时不能沿用失效的验收状态。
    if ([STATUS.DONE, STATUS.REVIEW].includes(restoreTo) && domain.review.getReviewBlocker(target.id)) {
      target.status = STATUS.IN_PROGRESS;
      target.awaitingSubtasks = Boolean(domain.review.getSubtaskReviewBlocker(target.id));
      target.completedAt = null;
    }
    target.deletedAt = null;
    target.previousStatus = null;
    target.updatedAt = now;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (target.parentTaskId) {
      domain.review.syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_restored',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '负责人已恢复子任务「' + target.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  // 二级确认后的彻底删除：从本地数据库中永久清除该任务记录
  function permanentlyDeleteTask(id) {
    const index = state.tasks.findIndex(function (t) { return t.id === id; });
    if (index === -1) return null;

    const removed = state.tasks.splice(index, 1)[0];
    domain.storage.requestTaskRemoval(id);
    // 彻底删除后清除撤销记录，确保不可恢复
    domain.undo.discardUndo();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (removed && removed.parentTaskId) {
      domain.review.syncParentMainTaskProgress(removed.parentTaskId, {
        type: 'subtask_purged',
        subtaskId: removed.id,
        subtaskTitle: removed.title,
        message: '子任务「' + removed.title + '」已彻底移除',
      });
    }
    return removed;
  }

  // 将当前全部「已完成」任务一键归档至「历史任务」
  function archiveAllDone() {
    const now = Date.now();
    let archivedCount = 0;
    const recycledCount = 0;
    const hasDone = state.tasks.some(function (t) { return t.status === STATUS.DONE; });
    if (!hasDone) return { archived: 0, recycled: 0, total: 0 };

    state.tasks.forEach(function (t) {
      if (t.status === STATUS.DONE) {
        domain.undo.trackUndo(TASKS_KEY, t);
        // 周期任务的本期卡片与普通任务一致，直接归入【历史任务】（下一期由独立新卡承接）
        if (!t.completedAt) t.completedAt = now;
        t.status = STATUS.ARCHIVED;
        t.archivedFromStatus = STATUS.DONE;
        t.archivedAt = now;
        t.updatedAt = now;
        archivedCount += 1;
      }
    });
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return { archived: archivedCount, recycled: recycledCount, total: archivedCount + recycledCount };
  }

  return {
    sweepAutoArchive, deleteTask, getDeletedTaskTimestamp, isDeletedTaskVisible,
    getDeletedOutputPlan, getTaskSpacePlan, clearDeletedOutputRecords, restoreTask,
    permanentlyDeleteTask, archiveAllDone
  };
};

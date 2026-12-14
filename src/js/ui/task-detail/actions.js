// 详情页操作按钮和更多操作菜单。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  function renderModalActionButtons(task) {
    const STATUS = Workbench.STATUS;
    const isRunningNow = U.isTaskAiRunning(task.id) || (Workbench.store.canStopTaskExecution && Workbench.store.canStopTaskExecution(task));
    const isStopping = Workbench.store.isTaskStopping(task);
    let actionConfigs = [];

    if (task.status === STATUS.TODO) {
      actionConfigs = [
        { label: isRunningNow ? '⏳ 执行中...' : '▶ 执行任务', action: 'execute', cls: 'action-progress', disabled: isRunningNow },
        { label: '提交验收', next: STATUS.REVIEW, cls: 'action-done' },
        { label: '归档至「历史任务」', next: STATUS.ARCHIVED, cls: 'action-archived' },
      ];
    } else if (task.status === STATUS.IN_PROGRESS) {
      actionConfigs = [
        { label: isStopping ? '⏳ 正在切断...' : isRunningNow ? '⏳ AI 正在执行中...' : '▶ 重新执行任务', action: 'execute', cls: 'action-progress', disabled: isRunningNow },
      ];
      if (isRunningNow) {
        actionConfigs.push({ label: isStopping ? '⏳ 切断中' : '⏹ 切断执行', action: 'stopExecution', cls: 'action-danger' });
      }
      actionConfigs.push(
        { label: '提交验收', next: STATUS.REVIEW, cls: 'action-done' },
        { label: '归档至「历史任务」', next: STATUS.ARCHIVED, cls: 'action-archived' }
      );
    } else if (task.status === STATUS.REVIEW) {
      actionConfigs = [{ label: '验收通过', next: STATUS.DONE, cls: 'action-done' }];
      if (U.getCurrentSuccessfulExecution(task)) {
        actionConfigs.push({ label: '↩ 打回重做', action: 'rework', cls: 'action-rework' });
      } else {
        actionConfigs.push({ label: '移入待做', next: STATUS.TODO, cls: 'action-todo' });
      }
    } else if (task.status === STATUS.DONE) {
      actionConfigs = [
        { label: isRunningNow ? '⏳ 执行中...' : '↩ 打回重做', action: 'rework', cls: 'action-rework', disabled: isRunningNow },
        { label: '归档至「历史任务」', next: STATUS.ARCHIVED, cls: 'action-archived' },
        { label: '移入待做', next: STATUS.TODO, cls: 'action-todo' },
      ];
    } else if (task.status === STATUS.ARCHIVED) {
      actionConfigs = [
        { label: isRunningNow ? '⏳ 执行中...' : '↩ 打回重做', action: 'rework', cls: 'action-rework', disabled: isRunningNow },
        { label: '移入待做', next: STATUS.TODO, cls: 'action-todo' },
        { label: '移回「已完成」', next: STATUS.DONE, cls: 'action-done' },
      ];
    } else {
      actionConfigs = [
        { label: '恢复任务', action: 'restore', cls: 'action-todo' },
        { label: '彻底删除该任务', action: 'purge', cls: 'action-danger' },
      ];
    }

    actionConfigs = actionConfigs.filter(function (cfg) {
      if (cfg.next === STATUS.REVIEW) return Workbench.store.canSubmitTaskForReview(task);
      if (cfg.next === STATUS.DONE && task.status === STATUS.ARCHIVED) {
        return Workbench.store.isTaskAccepted(task) && !Workbench.store.getReviewBlocker(task.id);
      }
      return true;
    });

    if (task.isGroup) {
      const human = U.isGroupHumanStepRunning(task);
      const pendingApproval = task.approval && task.approval.status === 'pending';
      actionConfigs = actionConfigs.filter(function (cfg) {
        return (cfg.next !== STATUS.DONE || !Workbench.store.getGroupActiveItem(task)) &&
          (cfg.action !== 'execute' || !human);
      }).map(function (cfg) {
        if (cfg.action === 'rework') return Object.assign({}, cfg, { label: cfg.disabled ? cfg.label : '↺ 重跑整组', action: 'restartGroup' });
        if (cfg.action === 'execute' && task.status === STATUS.IN_PROGRESS && !isRunningNow) {
          // 自动工作流马上会接着跑下一步，这时不再让人手动点，避免同一步跑两次
          const autoNext = task.awaitingNextStep && task.autoWorkflow && !Workbench.store.autoWorkflowBlocker(task);
          return Object.assign({}, cfg, {
            label: autoNext ? '⚙ 即将自动执行下一步' : (task.awaitingNextStep ? '▶ 继续下一步' : '▶ 重试本步'),
            disabled: Boolean(pendingApproval) || autoNext,
          });
        }
        return cfg;
      });
      if (human) actionConfigs.unshift({ label: '完成本步', action: 'completeGroupStep', cls: 'action-done' });
      if (task.status === STATUS.IN_PROGRESS && !isRunningNow && !human && !pendingApproval && task.executionLogs.length) {
        actionConfigs.push({ label: '↺ 重跑整组', action: 'restartGroup', cls: 'action-rework' });
      }
    }

    if (U.resolveRunDelivery(task, U.getCurrentSuccessfulExecution(task))) {
      actionConfigs.push({ label: '📂 查看本次交付', action: 'open_output', cls: 'action-output' });
    } else if (
      task.isGroup &&
      task.status === STATUS.IN_PROGRESS &&
      task.awaitingNextStep &&
      Workbench.store.getGroupStepFolder &&
      Workbench.store.getGroupStepFolder(task)
    ) {
      actionConfigs.push({ label: '📂 查看本步结果', action: 'open_step_output', cls: 'action-output' });
    }
    if (task.isGroup) {
      actionConfigs.push({ label: '💾 保存为模板组', action: 'save_group_template', cls: 'action-archived' });
    } else {
      actionConfigs.push({ label: '💾 保存为模板', action: 'save_template', cls: 'action-archived' });
    }
    if (task.taskLevel === 'sub' && task.parentTaskId) {
      const parentTask = Workbench.store.getTaskById(task.parentTaskId);
      if (parentTask) {
        actionConfigs.push({
          label: '打开主任务',
          action: 'open_parent',
          cls: 'action-todo',
          parentTaskId: parentTask.id,
        });
      }
    }
    if (task.status !== STATUS.DELETED) {
      actionConfigs.push({ label: '删除任务（移入废纸篓）', next: STATUS.DELETED, cls: 'action-danger' });
    }

    // 主要操作（推进任务、验收、重跑、查看交付、存为模板）直接显示；归档、移动、删除收进「更多」
    const primary = [];
    const more = [];
    actionConfigs.forEach(function (cfg) {
      (isSecondaryTaskAction(task, cfg) ? more : primary).push(cfg);
    });

    // 状态没变时不重建按钮，避免定时刷新把正打开的「更多」菜单关掉
    const signature = task.id + '|' + JSON.stringify(primary.concat([null], more).map(function (cfg) {
      return cfg && [cfg.label, Boolean(cfg.disabled), cfg.cls];
    }));
    if (els.modalClassifyActions.dataset.signature === signature) return;
    els.modalClassifyActions.dataset.signature = signature;
    closeMoreActionsMenu(false);

    els.modalClassifyActions.innerHTML = '';
    // 只有往前推进的操作（执行、完成本步、验收通过、恢复、彻底删除）用实心按钮，其余统一用白底按钮
    let solidUsed = false;
    primary.forEach(function (cfg) {
      const solid = !solidUsed && !cfg.disabled && isForwardTaskAction(task, cfg);
      if (solid) solidUsed = true;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-action-btn ' + (solid ? 'is-primary ' : 'is-ghost ') + cfg.cls;
      btn.textContent = cfg.label;
      if (cfg.disabled) btn.disabled = true;
      btn.addEventListener('click', function () { runTaskAction(task.id, cfg); });
      els.modalClassifyActions.appendChild(btn);
    });

    els.modalMoreActionsMenu.replaceChildren();
    more.forEach(function (cfg, index) {
      if (cfg.cls === 'action-danger' && index > 0) {
        const sep = document.createElement('div');
        sep.className = 'task-action-menu-sep';
        sep.setAttribute('role', 'separator');
        els.modalMoreActionsMenu.appendChild(sep);
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      item.className = 'task-action-menu-item' + (cfg.cls === 'action-danger' ? ' is-danger' : '');
      item.textContent = cfg.label;
      if (cfg.disabled) item.disabled = true;
      item.addEventListener('click', function () {
        closeMoreActionsMenu(true);
        runTaskAction(task.id, cfg);
      });
      els.modalMoreActionsMenu.appendChild(item);
    });
    els.modalMoreActionsWrap.hidden = !more.length;
  }

  function isForwardTaskAction(task, cfg) {
    const STATUS = Workbench.STATUS;
    if (cfg.action === 'execute' || cfg.action === 'stopExecution' || cfg.action === 'completeGroupStep' || cfg.action === 'restore' || cfg.action === 'purge') return true;
    return task.status === STATUS.REVIEW && cfg.next === STATUS.DONE;
  }

  function isSecondaryTaskAction(task, cfg) {
    const STATUS = Workbench.STATUS;
    if (cfg.next === STATUS.ARCHIVED || cfg.next === STATUS.DELETED) return true;
    if (cfg.action === 'open_parent') return true;
    if (cfg.next === STATUS.TODO && task.status !== STATUS.REVIEW) return true;
    if (cfg.next === STATUS.DONE && task.status === STATUS.ARCHIVED) return true;
    if (cfg.action === 'restartGroup' && task.status === STATUS.IN_PROGRESS) return true;
    return false;
  }

  function runTaskAction(taskId, cfg) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    if (cfg.action === 'execute') {
      U.handleExecuteTask(task.id);
    } else if (cfg.action === 'stopExecution') {
      U.handleStopRunningTask(task.id);
    } else if (cfg.action === 'completeGroupStep') {
      U.handleCompleteGroupStep(task.id);
    } else if (cfg.action === 'restartGroup') {
      U.handleExecuteTask(task.id, { restartGroup: true });
    } else if (cfg.action === 'rework') {
      U.openReworkModal(task.id);
    } else if (cfg.action === 'open_output') {
      U.handleOpenTaskOutput(task.id);
    } else if (cfg.action === 'open_step_output') {
      const loc = Workbench.store.getGroupStepFolder ? Workbench.store.getGroupStepFolder(task) : null;
      U.openStepResultFolder(loc);
    } else if (cfg.action === 'open_parent') {
      U.openTaskModal(cfg.parentTaskId);
    } else if (cfg.action === 'save_template') {
      U.openSaveTemplateModal(task.id);
    } else if (cfg.action === 'save_group_template') {
      let savedTpl;
      try {
        savedTpl = Workbench.store.saveGroupTemplate({
          name: task.title, items: task.groupItems, taskId: task.id, autoWorkflow: Boolean(task.autoWorkflow),
        });
      } catch (err) {
        U.showToast(err.message, { undoable: false });
        return;
      }
      if (savedTpl) {
        U.showToast('已存为模板组「' + savedTpl.name + '」（' + savedTpl.items.length + ' 个步骤）', { undoable: false });
      } else {
        U.showToast('保存模板组失败：任务组没有可用步骤', { undoable: false });
      }
    } else if (cfg.action === 'restore') {
      U.handleRestoreTask(task.id);
    } else if (cfg.action === 'purge') {
      U.openPurgeTaskModal(task.id);
    } else {
      U.handleMoveTask(task.id, cfg.next);
    }
  }

  function openMoreActionsMenu() {
    els.modalMoreActionsMenu.hidden = false;
    els.modalMoreActionsBtn.setAttribute('aria-expanded', 'true');
    const first = els.modalMoreActionsMenu.querySelector('[role="menuitem"]:not(:disabled)');
    if (first) first.focus();
  }

  function closeMoreActionsMenu(returnFocus) {
    if (els.modalMoreActionsMenu.hidden) return;
    els.modalMoreActionsMenu.hidden = true;
    els.modalMoreActionsBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) els.modalMoreActionsBtn.focus();
  }

  function bindMoreActionsMenu() {
    els.modalMoreActionsBtn.addEventListener('click', function () {
      if (els.modalMoreActionsMenu.hidden) openMoreActionsMenu();
      else closeMoreActionsMenu(false);
    });
    els.modalMoreActionsWrap.addEventListener('keydown', function (e) {
      if (els.modalMoreActionsMenu.hidden) {
        if (e.key === 'ArrowDown' && e.target === els.modalMoreActionsBtn) {
          e.preventDefault();
          openMoreActionsMenu();
        }
        return;
      }
      const items = Array.prototype.slice.call(els.modalMoreActionsMenu.querySelectorAll('[role="menuitem"]:not(:disabled)'));
      const index = items.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMoreActionsMenu(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        const step = e.key === 'ArrowDown' ? 1 : -1;
        items[(index + step + items.length) % items.length].focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        if (items.length) items[e.key === 'Home' ? 0 : items.length - 1].focus();
      } else if (e.key === 'Tab') {
        closeMoreActionsMenu(false);
      }
    });
    document.addEventListener('click', function (e) {
      if (!els.modalMoreActionsMenu.hidden && !els.modalMoreActionsWrap.contains(e.target)) closeMoreActionsMenu(false);
    });
  }

  Object.assign(U, {
    renderModalActionButtons: renderModalActionButtons,
    closeMoreActionsMenu: closeMoreActionsMenu,
    bindMoreActionsMenu: bindMoreActionsMenu,
  });
})(window);

// 任务详情弹窗：任务信息、AI 产出、审批、报错、打回重做、再次执行、验收确认。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自 core.js 的共享常量
  const expandedHistoryRounds = U.expandedHistoryRounds;

  // 来自其他文件的函数
  function applyScheduleToControls() { return U.applyScheduleToControls.apply(this, arguments); }
  function closePromptAssetModal() { return U.closePromptAssetModal.apply(this, arguments); }
  function closePurgeTaskModal() { return U.closePurgeTaskModal.apply(this, arguments); }
  function closeRunningTaskMove() { return U.closeRunningTaskMove.apply(this, arguments); }
  function confirmRunningTaskMove() { return U.confirmRunningTaskMove.apply(this, arguments); }
  function createSubtaskIconSvg() { return U.createSubtaskIconSvg.apply(this, arguments); }
  function executePermanentTaskPurge() { return U.executePermanentTaskPurge.apply(this, arguments); }
  function fillExecStatusPill() { return U.fillExecStatusPill.apply(this, arguments); }
  function formatDuration() { return U.formatDuration.apply(this, arguments); }
  function formatTime() { return U.formatTime.apply(this, arguments); }
  function formatTimeWithSeconds() { return U.formatTimeWithSeconds.apply(this, arguments); }
  function getCurrentSuccessfulExecution() { return U.getCurrentSuccessfulExecution.apply(this, arguments); }
  function getLastSuccessfulExecution() { return U.getLastSuccessfulExecution.apply(this, arguments); }
  function getLatestExecution() { return U.getLatestExecution.apply(this, arguments); }
  function describeTaskHistory() { return U.describeTaskHistory.apply(this, arguments); }
  function handleCompleteGroupStep() { return U.handleCompleteGroupStep.apply(this, arguments); }
  function handleExecuteTask() { return U.handleExecuteTask.apply(this, arguments); }
  function handleMoveTask() { return U.handleMoveTask.apply(this, arguments); }
  function handleOpenTaskOutput() { return U.handleOpenTaskOutput.apply(this, arguments); }
  function openStepResultFolder() { return U.openStepResultFolder.apply(this, arguments); }
  function handleRestoreTask() { return U.handleRestoreTask.apply(this, arguments); }
  function handleRoundApproval() { return U.handleRoundApproval.apply(this, arguments); }
  function handleStopRunningTask() { return U.handleStopRunningTask.apply(this, arguments); }
  function isDubbingCategoryId() { return U.isDubbingCategoryId.apply(this, arguments); }
  function isGroupHumanStepRunning() { return U.isGroupHumanStepRunning.apply(this, arguments); }
  function isRemotionCategoryId() { return U.isRemotionCategoryId.apply(this, arguments); }
  function isTaskAiRunning() { return U.isTaskAiRunning.apply(this, arguments); }
  function loadAndRenderPromptAssetGroups() { return U.loadAndRenderPromptAssetGroups.apply(this, arguments); }
  function openPromptAssetModal() { return U.openPromptAssetModal.apply(this, arguments); }
  function openPurgeTaskModal() { return U.openPurgeTaskModal.apply(this, arguments); }
  function openSaveTemplateModal() { return U.openSaveTemplateModal.apply(this, arguments); }
  function populateAssigneeSelect() { return U.populateAssigneeSelect.apply(this, arguments); }
  // 基础信息里显示本次实际会用的推理强度：任务没选时注明来自员工；选了但当前模型不支持时说明按什么执行
  function reasoningEffortText(task, member) {
    const store = Workbench.store;
    const r = store.resolveReasoning(task, member);
    const fallback = r.level ? '按员工设置：' + store.reasoningLabel(r.level) : '由模型决定';
    if (r.from === 'task') return store.reasoningLabel(r.level);
    if (task.reasoningEffort) return store.reasoningLabel(task.reasoningEffort) + '（当前模型不支持，' + fallback + '）';
    return '默认（' + fallback + '）';
  }

  function populateCategorySelect() { return U.populateCategorySelect.apply(this, arguments); }
  function populateParentTaskSelect() { return U.populateParentTaskSelect.apply(this, arguments); }
  function readAudioOutputMode() { return U.readAudioOutputMode.apply(this, arguments); }
  function readRemotionMode() { return U.readRemotionMode.apply(this, arguments); }
  function readScheduleFromControls() { return U.readScheduleFromControls.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function renderModalExecLogs() { return U.renderModalExecLogs.apply(this, arguments); }
  function renderModalGroupSteps() { return U.renderModalGroupSteps.apply(this, arguments); }
  function renderModalHistoryTab() { return U.renderModalHistoryTab.apply(this, arguments); }
  function renderModalRework() { return U.renderModalRework.apply(this, arguments); }
  function renderPromptAssetGroups() { return U.renderPromptAssetGroups.apply(this, arguments); }
  function renderPromptAssetsSection() { return U.renderPromptAssetsSection.apply(this, arguments); }
  function renderPurgeStepUI() { return U.renderPurgeStepUI.apply(this, arguments); }
  function resolveRunDelivery() { return U.resolveRunDelivery.apply(this, arguments); }
  function setChipGroupActive() { return U.setChipGroupActive.apply(this, arguments); }
  function setPromptAssetsState() { return U.setPromptAssetsState.apply(this, arguments); }
  function noteCardMove() { return U.noteCardMove.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function supervisorIsHandling() { return U.supervisorIsHandling.apply(this, arguments); }
  function syncAudioOutputModeRow() { return U.syncAudioOutputModeRow.apply(this, arguments); }
  function syncRemotionModeRow() { return U.syncRemotionModeRow.apply(this, arguments); }
  function syncTaskLevelControls() { return U.syncTaskLevelControls.apply(this, arguments); }
  function toggleDraftPromptAsset() { return U.toggleDraftPromptAsset.apply(this, arguments); }

  let modalPriority = 'normal';
  let pendingReexecute = null;
  let pendingReworkTaskId = null;

  function renderModalAiOutput(task) {
    const run = getCurrentSuccessfulExecution(task);
    const delivery = resolveRunDelivery(task, run);
    const imageFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:png|jpe?g|webp|gif)$/i.test(String(fp || ''));
      })
      : [];
    const audioFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:wav|mp3|ogg|m4a)$/i.test(String(fp || ''));
      })
      : [];
    const videoFiles = (delivery && Array.isArray(delivery.files))
      ? delivery.files.filter(function (fp) {
        return /\.(?:mp4|webm|mov)$/i.test(String(fp || ''));
      })
      : [];
    const baseOrigin = (global.location && global.location.protocol === 'file:')
      ? 'http://127.0.0.1:8765'
      : '';

    if (els.modalImagePreviewWrap && els.modalImagePreviewGrid) {
      els.modalImagePreviewGrid.innerHTML = '';
      if (imageFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        imageFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const imgUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const cardLink = document.createElement('a');
          cardLink.className = 'modal-image-preview-card';
          cardLink.href = imgUrl;
          cardLink.target = '_blank';
          cardLink.rel = 'noopener';
          cardLink.title = '点击在新标签查看大图：' + shortName;

          const imgEl = document.createElement('img');
          imgEl.src = imgUrl;
          imgEl.alt = shortName;
          imgEl.loading = 'lazy';
          cardLink.appendChild(imgEl);

          const captionEl = document.createElement('span');
          captionEl.className = 'modal-image-preview-caption';
          captionEl.textContent = shortName;
          cardLink.appendChild(captionEl);

          els.modalImagePreviewGrid.appendChild(cardLink);
        });
        els.modalImagePreviewWrap.hidden = false;
      } else {
        els.modalImagePreviewWrap.hidden = true;
      }
    }

    if (els.modalAudioPreviewWrap && els.modalAudioPreviewList) {
      els.modalAudioPreviewList.innerHTML = '';
      if (audioFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        audioFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const audioUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const card = document.createElement('div');
          card.className = 'modal-audio-card';

          const topRow = document.createElement('div');
          topRow.className = 'modal-audio-top';
          const nameEl = document.createElement('span');
          nameEl.className = 'modal-audio-name';
          nameEl.textContent = '🎵 ' + shortName;
          const dlLink = document.createElement('a');
          dlLink.className = 'text-btn';
          dlLink.href = audioUrl;
          dlLink.target = '_blank';
          dlLink.rel = 'noopener';
          dlLink.download = shortName;
          dlLink.textContent = '下载音频';
          topRow.append(nameEl, dlLink);

          const player = document.createElement('audio');
          player.className = 'modal-audio-player';
          player.controls = true;
          player.preload = 'metadata';
          player.src = audioUrl;

          card.append(topRow, player);
          els.modalAudioPreviewList.appendChild(card);
        });
        els.modalAudioPreviewWrap.hidden = false;
      } else {
        els.modalAudioPreviewWrap.hidden = true;
      }
    }

    if (els.modalVideoPreviewWrap && els.modalVideoPreviewList) {
      els.modalVideoPreviewList.innerHTML = '';
      if (videoFiles.length > 0 && delivery && delivery.workspaceDir && delivery.folderName) {
        videoFiles.forEach(function (relFile) {
          const encodedPath = ['workspaces', delivery.workspaceDir, 'outputs', delivery.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          const videoUrl = baseOrigin + '/' + encodedPath;
          const shortName = String(relFile).replace(/^结果展示\//, '');

          const card = document.createElement('div');
          card.className = 'modal-video-card';

          const topRow = document.createElement('div');
          topRow.className = 'modal-audio-top';
          const nameEl = document.createElement('span');
          nameEl.className = 'modal-audio-name';
          nameEl.textContent = '🎬 ' + shortName;
          const dlLink = document.createElement('a');
          dlLink.className = 'text-btn';
          dlLink.href = videoUrl;
          dlLink.target = '_blank';
          dlLink.rel = 'noopener';
          dlLink.download = shortName;
          dlLink.textContent = '下载视频';
          topRow.append(nameEl, dlLink);

          const player = document.createElement('video');
          player.className = 'modal-video-player';
          player.controls = true;
          player.preload = 'metadata';
          player.src = videoUrl;

          card.append(topRow, player);
          els.modalVideoPreviewList.appendChild(card);
        });
        els.modalVideoPreviewWrap.hidden = false;
      } else {
        els.modalVideoPreviewWrap.hidden = true;
      }
    }

    if (run && run.executorType === 'ai' && run.output) {
      const meta = Workbench.store.getModelDisplayMeta(run.model);
      els.modalAiOutputMeta.textContent =
        (run.executorName ? run.executorName + ' · ' : '') +
        (meta.shortName || run.model || 'AI') +
        ' · ' +
        formatTime(run.endedAt);
      els.modalAiOutputText.textContent = run.output;
      els.modalAiOutputWrap.hidden = false;
    } else {
      els.modalAiOutputText.textContent = '';
      els.modalAiOutputWrap.hidden = true;
    }
  }

  function renderModalActionButtons(task) {
    const STATUS = Workbench.STATUS;
    const isRunningNow = isTaskAiRunning(task.id) || (Workbench.store.canStopTaskExecution && Workbench.store.canStopTaskExecution(task));
    let actionConfigs = [];

    if (task.status === STATUS.TODO) {
      actionConfigs = [
        { label: isRunningNow ? '⏳ 执行中...' : '▶ 执行任务', action: 'execute', cls: 'action-progress', disabled: isRunningNow },
        { label: '提交验收', next: STATUS.REVIEW, cls: 'action-done' },
        { label: '归档至「历史任务」', next: STATUS.ARCHIVED, cls: 'action-archived' },
      ];
    } else if (task.status === STATUS.IN_PROGRESS) {
      actionConfigs = [
        { label: isRunningNow ? '⏳ AI 正在执行中...' : '▶ 重新执行任务', action: 'execute', cls: 'action-progress', disabled: isRunningNow },
      ];
      if (isRunningNow) {
        actionConfigs.push({ label: '⏹ 切断执行', action: 'stopExecution', cls: 'action-danger' });
      }
      actionConfigs.push(
        { label: '提交验收', next: STATUS.REVIEW, cls: 'action-done' },
        { label: '归档至「历史任务」', next: STATUS.ARCHIVED, cls: 'action-archived' }
      );
    } else if (task.status === STATUS.REVIEW) {
      actionConfigs = [{ label: '验收通过', next: STATUS.DONE, cls: 'action-done' }];
      if (getCurrentSuccessfulExecution(task)) {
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
        return !task.archivedFromStatus || task.archivedFromStatus === STATUS.DONE;
      }
      return true;
    });

    if (task.isGroup) {
      const human = isGroupHumanStepRunning(task);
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

    if (resolveRunDelivery(task, getCurrentSuccessfulExecution(task))) {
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
      handleExecuteTask(task.id);
    } else if (cfg.action === 'stopExecution') {
      handleStopRunningTask(task.id);
    } else if (cfg.action === 'completeGroupStep') {
      handleCompleteGroupStep(task.id);
    } else if (cfg.action === 'restartGroup') {
      handleExecuteTask(task.id, { restartGroup: true });
    } else if (cfg.action === 'rework') {
      openReworkModal(task.id);
    } else if (cfg.action === 'open_output') {
      handleOpenTaskOutput(task.id);
    } else if (cfg.action === 'open_step_output') {
      const loc = Workbench.store.getGroupStepFolder ? Workbench.store.getGroupStepFolder(task) : null;
      openStepResultFolder(loc);
    } else if (cfg.action === 'open_parent') {
      openTaskModal(cfg.parentTaskId);
    } else if (cfg.action === 'save_template') {
      openSaveTemplateModal(task.id);
    } else if (cfg.action === 'save_group_template') {
      let savedTpl;
      try {
        savedTpl = Workbench.store.saveGroupTemplate({
          name: task.title, items: task.groupItems, taskId: task.id, autoWorkflow: Boolean(task.autoWorkflow),
        });
      } catch (err) {
        showToast(err.message, { undoable: false });
        return;
      }
      if (savedTpl) {
        showToast('已存为模板组「' + savedTpl.name + '」（' + savedTpl.items.length + ' 个步骤）', { undoable: false });
      } else {
        showToast('保存模板组失败：任务组没有可用步骤', { undoable: false });
      }
    } else if (cfg.action === 'restore') {
      handleRestoreTask(task.id);
    } else if (cfg.action === 'purge') {
      openPurgeTaskModal(task.id);
    } else {
      handleMoveTask(task.id, cfg.next);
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

  function selectTaskModalTab(name, focus) {
    els.taskModalTabs.querySelectorAll('[role="tab"]').forEach(function (tab) {
      const selected = tab.dataset.taskTab === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
      if (selected && focus) tab.focus({ preventScroll: true });
    });
    els.taskModal.scrollTop = 0;
  }

  function setTaskTabNotice(marker, pending, label) {
    marker.hidden = !pending;
    if (pending) {
      marker.parentElement.setAttribute('aria-label', label);
    } else {
      marker.parentElement.removeAttribute('aria-label');
    }
  }

  // 任务组的工作流模式：自动时顺带说明现在为什么停着（如果停着）
  function workflowModeText(task) {
    if (!task.autoWorkflow) return '手动（每步完成后点「继续下一步」）';
    const blocker = Workbench.store.autoWorkflowBlocker(task);
    const waiting = task.awaitingNextStep && blocker && blocker !== '当前不在「待继续」' && blocker !== '全部步骤已完成';
    return '自动（一步完成后自动执行下一步）' + (waiting ? '，当前暂停：' + blocker : '');
  }

  function renderModalTaskInfo(task) {
    const assignee = task.assigneeId ? Workbench.store.getMemberById(task.assigneeId) : null;
    const category = task.categoryId ? Workbench.store.getCategoryById(task.categoryId) : null;
    const modelId = Workbench.store.getMemberModelId(assignee);
    const rawScheduleText = Workbench.store.formatScheduleLabel(task.schedule) || '未设置';
    const scheduleInfoText =
      Workbench.store.isRecurringTask(task) && task.status === Workbench.STATUS.ARCHIVED
        ? (rawScheduleText + '（已归档暂停，移回待做恢复）')
        : rawScheduleText;
    const publisherName = (task.publisherName && String(task.publisherName).trim()) || (task.publisherType === 'ai' ? 'AI 主管' : '我');
    const isSub = task.taskLevel === 'sub';
    const isGroupLevel = task.taskLevel === 'group' || task.isGroup;
    const levelLabel = isSub
      ? ('子任务（S' + ((typeof task.subIndex === 'number' && task.subIndex >= 1) ? task.subIndex : '') + '）')
      : (isGroupLevel ? '任务组（G）' : '主任务（M）');
    const fields = [
      { label: '任务编号', value: task.taskCode || '未编号' },
      { label: '任务级别', value: levelLabel },
      ...(isGroupLevel ? [{ label: '工作流模式', value: workflowModeText(task) }] : []),
      { label: '发布人', value: publisherName, isAiPublisher: task.publisherType === 'ai' },
      { label: '优先级', value: (Workbench.PRIORITY_META[task.priority] || Workbench.PRIORITY_META.normal).label },
      { label: '任务类别', value: category ? category.name : '未分类' },
      { label: '推理强度', value: reasoningEffortText(task, assignee) },
      { label: '交付要求', value: Workbench.store.describeDeliveryContract(task.deliveryContract) || '不限（按任务正文判断）' },
      { label: '指派角色', value: assignee ? assignee.name : '未指派' },
      { label: '定时执行', value: scheduleInfoText },
    ];
    if (isSub && task.parentTaskId) {
      const parentTask = Workbench.store.getTaskById(task.parentTaskId);
      fields.splice(2, 0, {
        label: '所属主任务',
        value: parentTask
          ? ((parentTask.taskCode ? ('[' + parentTask.taskCode + '] ') : '') + parentTask.title)
          : '（主任务已删除）',
      });
    }
    if (isDubbingCategoryId(task.categoryId)) {
      const catIdx = fields.findIndex(function (f) { return f.label === '任务类别'; });
      const modeItem = {
        label: '音频输出方式',
        value: task.audioOutputMode === 'merged' ? '合并输出' : '单独输出',
      };
      if (catIdx >= 0) fields.splice(catIdx + 1, 0, modeItem);
      else fields.push(modeItem);
    }
    if (isRemotionCategoryId(task.categoryId)) {
      const catIdx = fields.findIndex(function (f) { return f.label === '任务类别'; });
      const modeItem = {
        label: '动效模式',
        value: task.remotionMode === 'freeform' ? '自由（自写 TSX）'
          : task.remotionMode === 'briefing2' ? '模板(新闻简讯2.0)'
          : task.remotionMode === 'briefing' ? '模板(新闻简报)' : '模板(新闻快讯·旧版)',
      };
      if (catIdx >= 0) fields.splice(catIdx + 1, 0, modeItem);
      else fields.push(modeItem);
    }
    const fixedInputs = Workbench.taskInputs.normalize(task.inputs);
    if (fixedInputs.length) {
      fields.push({ label: '引用输入', value: fixedInputs.map(function (item) {
        return Workbench.taskInputs.displayName(item) + (item.group ? '（' + item.group + '）' : '');
      }).join('、') });
    } else if (task.sourceTaskId) {
      const srcTask = Workbench.store.getTaskById(task.sourceTaskId);
      fields.push({ label: '旧引用待重新选择', value: srcTask ? srcTask.title : '（关联任务已删除）' });
    }
    if (!fixedInputs.length && task.sourceFile) {
      fields.push({ label: '绑定输入文件', value: '📄 ' + task.sourceFile });
    }
    const logsList = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    if (logsList.length > 0) {
      fields.push({
        label: '执行历程',
        value: describeTaskHistory(task).text + '（详见「历程」页签）',
      });
    }
    if (assignee && assignee.type === 'ai') {
      fields.push({ label: '员工绑定模型', value: modelId ? Workbench.store.getModelDisplayMeta(modelId).shortName : '未配置' });
    }
    const boundPromptFile = task.noteMode === 'template' && task.promptTemplateFile ? task.promptTemplateFile : '';
    if (els.modalInfoPromptBadge) {
      els.modalInfoPromptBadge.hidden = !boundPromptFile;
      els.modalInfoPromptBadge.textContent = boundPromptFile ? ('📄 固定提示词模板：' + boundPromptFile) : '';
    }
    els.modalInfoNote.textContent = task.note || '暂无正文';
    els.modalInfoNotePreview.textContent = (boundPromptFile ? '[' + boundPromptFile + '] ' : '')
      + String(task.note || '暂无正文').replace(/\s+/g, ' ').trim();
    if (boundPromptFile && typeof U.fetchBoundPromptText === 'function') {
      const targetTaskId = task.id;
      U.fetchBoundPromptText(boundPromptFile).then(function (liveText) {
        if (S.modalTaskId !== targetTaskId || typeof liveText !== 'string') return;
        els.modalInfoNote.textContent = liveText || '暂无正文';
        els.modalInfoNotePreview.textContent = '[' + boundPromptFile + '] '
          + String(liveText || '暂无正文').replace(/\s+/g, ' ').trim();
      }).catch(function () {});
    }
    els.modalInfoFieldsPreview.textContent = [
      levelLabel.replace(/（.*）$/, ''),
      assignee ? assignee.name : '未指派',
      (Workbench.PRIORITY_META[task.priority] || Workbench.PRIORITY_META.normal).label,
      category ? category.name : '未分类',
    ].join(' · ');
    const openCards = S.taskInfoCardsOpen || {};
    els.modalInfoNoteCard.open = Boolean(openCards.note);
    els.modalInfoFieldsCard.open = Boolean(openCards.fields);
    els.modalInfoFields.replaceChildren();
    fields.forEach(function (field) {
      const item = document.createElement('div');
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = field.label;
      if (field.isAiPublisher) {
        value.className = 'info-publisher-value';
        value.appendChild(document.createTextNode(field.value));
        const badge = document.createElement('span');
        badge.className = 'ai-published-badge';
        badge.textContent = 'AI发布';
        value.appendChild(badge);
      } else {
        value.textContent = field.value;
      }
      item.append(label, value);
      els.modalInfoFields.appendChild(item);
    });

    // 若为主任务且有关联必做子任务或子任务流转记录，展示子任务清单与一键跳转
    if (els.modalSubtasksWrap && els.modalSubtasksList) {
      const subs = Workbench.store.getSubtasksOf ? Workbench.store.getSubtasksOf(task.id) : [];
      const evts = Array.isArray(task.subtaskEvents) ? task.subtaskEvents : [];
      if (subs.length === 0 && evts.length === 0) {
        els.modalSubtasksWrap.hidden = true;
      } else {
        els.modalSubtasksWrap.hidden = false;
        const prog = Workbench.store.getParentTaskProgress ? Workbench.store.getParentTaskProgress(task.id) : { completed: 0, total: subs.length };
        if (els.modalSubtasksProgress) {
          els.modalSubtasksProgress.textContent = subs.length > 0
            ? ('已完成 ' + prog.completed + ' / ' + prog.total + (prog.failedCount > 0 ? (' · ' + prog.failedCount + ' 报错') : ''))
            : '已无待执行子任务';
        }
        els.modalSubtasksList.textContent = '';
        subs.forEach(function (sub) {
          const btn = document.createElement('button');
          btn.type = 'button';
          const isErr = Boolean(sub.errorReport && sub.errorReport.status === 'open');
          const isAppr = Boolean(sub.approval && sub.approval.status === 'pending');
          const isDone = sub.status === Workbench.STATUS.DONE || sub.status === Workbench.STATUS.ARCHIVED;
          btn.className = 'modal-subtask-item' + (isErr ? ' is-error' : '');

          const mainCol = document.createElement('div');
          mainCol.className = 'modal-subtask-main';
          const tEl = document.createElement('span');
          tEl.className = 'modal-subtask-title';
          const subTag = (typeof sub.subIndex === 'number' && sub.subIndex >= 1) ? ('[S' + sub.subIndex + '] ') : '';
          tEl.textContent = subTag + sub.title;
          const mEl = document.createElement('span');
          mEl.className = 'modal-subtask-meta';
          const subAssignee = sub.assigneeId ? Workbench.store.getMemberById(sub.assigneeId) : null;
          mEl.textContent =
            (sub.taskCode ? (sub.taskCode + ' · ') : '') +
            '指派：' + (subAssignee ? subAssignee.name : '未指派') +
            (sub.sourceFile ? (' · 文件：' + sub.sourceFile) : '');
          mainCol.append(tEl, mEl);

          const pill = document.createElement('span');
          if (isErr) {
            pill.className = 'modal-subtask-pill is-error';
            pill.textContent = '⛔ 报错';
          } else if (isAppr) {
            pill.className = 'modal-subtask-pill is-approval';
            pill.textContent = '⚠ 待审批';
          } else if (isDone) {
            pill.className = 'modal-subtask-pill is-done';
            pill.textContent = '✓ 已完成';
          } else {
            pill.className = 'modal-subtask-pill';
            pill.textContent = (Workbench.STATUS_META[sub.status] && Workbench.STATUS_META[sub.status].short) || '待做';
          }

          btn.append(mainCol, pill);
          btn.addEventListener('click', function () {
            openTaskModal(sub.id, isErr ? { focusError: true } : (isAppr ? { focusApproval: true } : {}));
          });
          els.modalSubtasksList.appendChild(btn);
        });

        if (els.modalSubtasksEvents) {
          els.modalSubtasksEvents.textContent = '';
          if (evts.length > 0) {
            els.modalSubtasksEvents.hidden = false;
            evts.slice(0, 6).forEach(function (ev) {
              const row = document.createElement('div');
              row.textContent = (ev.at ? (formatTime(ev.at) + ' · ') : '') + (ev.message || '');
              els.modalSubtasksEvents.appendChild(row);
            });
          } else {
            els.modalSubtasksEvents.hidden = true;
          }
        }
      }
    }
  }

  function createRecordKvRow(labelText, valueText, isStrong) {
    const row = document.createElement('div');
    row.className = 'approval-kv';
    const k = document.createElement('span');
    k.className = 'approval-k';
    k.textContent = labelText;
    const v = document.createElement('span');
    v.className = 'approval-v' + (isStrong ? ' strong' : '');
    v.textContent = valueText;
    row.append(k, v);
    return row;
  }

  function formatRecordRoundLabel(roundNumber, stepNumber) {
    if (!roundNumber || roundNumber < 1) return '';
    return '第 ' + roundNumber + ' 轮 · Step ' + (stepNumber && stepNumber >= 1 ? stepNumber : 1);
  }

  function collectTaskApprovalRecords(task) {
    const logs = Array.isArray(task && task.executionLogs) ? task.executionLogs : [];
    const parsed = Workbench.store.resolveLogsRoundSteps(logs);
    const resolvedNewestFirst = (parsed && Array.isArray(parsed.chrono)) ? parsed.chrono.slice().reverse() : [];
    const entries = [];

    resolvedNewestFirst.forEach(function (item, idx) {
      const log = item.log;
      if (!log) return;
      const snap = log.approvalSnapshot;
      if (!snap && log.status !== 'awaiting_approval') return;
      entries.push({
        id: log.id || ('appr_log_' + idx),
        roundNumber: item.roundNumber || 0,
        stepNumber: item.stepNumber || 0,
        title: (snap && snap.title) || '权限审批申请',
        reason: (snap && snap.reason) || log.summary || '按执行基准需要负责人确认',
        scope: (snap && snap.scope) || '项目工作区',
        outsideSandbox: Boolean(snap && snap.outsideSandbox),
        proposedAction: (snap && snap.proposedAction) || '获批后按规范继续执行任务',
        requesterName: (snap && snap.requesterName) || log.executorName || 'AI 员工',
        permissionLabel: (snap && snap.permissionLabel) || '',
        model: (snap && snap.model) || log.model || '',
        status: (snap && snap.status) || (log.status === 'awaiting_approval' ? 'pending' : 'approved'),
        requestedAt: (snap && snap.requestedAt) || log.startedAt || log.endedAt || 0,
        resolvedAt: (snap && snap.resolvedAt) || null,
        decisionNote: (snap && snap.decisionNote) || '',
        pendingPublishTasks: Array.isArray(snap && snap.pendingPublishTasks) ? snap.pendingPublishTasks : [],
        publishApprovalOnly: Boolean(snap && snap.publishApprovalOnly),
        isActivePending: false,
        orderIdx: idx,
      });
    });

    entries.sort(function (a, b) {
      if ((b.requestedAt || 0) !== (a.requestedAt || 0)) {
        return (b.requestedAt || 0) - (a.requestedAt || 0);
      }
      return a.orderIdx - b.orderIdx;
    });

    const cur = task && task.approval;
    if (cur) {
      const matchIdx = entries.findIndex(function (e) {
        if (cur.requestedAt && e.requestedAt && Math.abs(e.requestedAt - cur.requestedAt) <= 5000) {
          return true;
        }
        return e.title === (cur.title || '权限审批申请') && e.reason === (cur.reason || '');
      });
      if (matchIdx !== -1) {
        const target = entries[matchIdx];
        target.id = cur.id || target.id;
        target.status = cur.status || target.status;
        target.title = cur.title || target.title;
        target.reason = cur.reason || target.reason;
        target.scope = cur.scope || target.scope;
        target.outsideSandbox = Boolean(cur.outsideSandbox);
        target.proposedAction = cur.proposedAction || target.proposedAction;
        target.requesterName = cur.requesterName || target.requesterName;
        target.permissionLabel = cur.permissionLabel || target.permissionLabel;
        target.model = cur.model || target.model;
        target.requestedAt = cur.requestedAt || target.requestedAt;
        target.resolvedAt = cur.resolvedAt || target.resolvedAt;
        target.decisionNote = cur.decisionNote || target.decisionNote;
        target.pendingPublishTasks = Array.isArray(cur.pendingPublishTasks) ? cur.pendingPublishTasks : (target.pendingPublishTasks || []);
        target.publishApprovalOnly = Boolean(cur.publishApprovalOnly);
        target.isActivePending = cur.status === 'pending';
        if (matchIdx > 0 && target.isActivePending) {
          entries.splice(matchIdx, 1);
          entries.unshift(target);
        }
      } else {
        entries.unshift({
          id: cur.id || 'appr_cur',
          roundNumber: 0,
          stepNumber: 0,
          title: cur.title || '权限审批申请',
          reason: cur.reason || '按执行基准需要负责人确认',
          scope: cur.scope || '项目工作区',
          outsideSandbox: Boolean(cur.outsideSandbox),
          proposedAction: cur.proposedAction || '获批后按规范继续执行任务',
          requesterName: cur.requesterName || 'AI 员工',
          permissionLabel: cur.permissionLabel || '',
          model: cur.model || '',
          status: cur.status || 'pending',
          requestedAt: cur.requestedAt || 0,
          resolvedAt: cur.resolvedAt || null,
          decisionNote: cur.decisionNote || '',
          pendingPublishTasks: Array.isArray(cur.pendingPublishTasks) ? cur.pendingPublishTasks : [],
          publishApprovalOnly: Boolean(cur.publishApprovalOnly),
          isActivePending: cur.status === 'pending',
          orderIdx: -1,
        });
      }
    }

    return entries;
  }

  function collectTaskErrorRecords(task) {
    const logs = Array.isArray(task && task.executionLogs) ? task.executionLogs : [];
    const parsed = Workbench.store.resolveLogsRoundSteps(logs);
    const resolvedNewestFirst = (parsed && Array.isArray(parsed.chrono)) ? parsed.chrono.slice().reverse() : [];
    const entries = [];

    resolvedNewestFirst.forEach(function (item, idx) {
      const log = item.log;
      if (!log) return;
      const snap = log.errorSnapshot;
      const isRejectedApprovalOnly = Boolean(
        !snap && log.approvalSnapshot && log.approvalSnapshot.status === 'rejected'
      );
      if (isRejectedApprovalOnly) return;
      if (!snap && log.status !== 'failed') return;

      let fallbackTitle = '遇到无法解决的阻塞问题';
      let fallbackReason = String(log.error || '').trim();
      if (!snap && fallbackReason.indexOf('：') !== -1) {
        const splitIdx = fallbackReason.indexOf('：');
        const head = fallbackReason.slice(0, splitIdx).trim();
        const tail = fallbackReason.slice(splitIdx + 1).trim();
        if (head && tail && head.length <= 28) {
          fallbackTitle = head;
          fallbackReason = tail;
        }
      }

      entries.push({
        id: log.id || ('err_log_' + idx),
        roundNumber: item.roundNumber || 0,
        stepNumber: item.stepNumber || 0,
        title: (snap && snap.title) || fallbackTitle,
        reason: (snap && snap.reason) || fallbackReason || '请查看历程执行日志了解具体报错信息',
        humanAction: (snap && snap.humanAction) || '',
        reporterName: (snap && snap.reporterName) || log.executorName || 'AI 员工',
        model: (snap && snap.model) || log.model || '',
        status: (snap && snap.status) || 'superseded',
        reportedAt: (snap && snap.reportedAt) || log.endedAt || log.startedAt || 0,
        resolvedAt: (snap && snap.resolvedAt) || null,
        resolutionNote: (snap && snap.resolutionNote) || '',
        isActiveOpen: false,
        orderIdx: idx,
      });
    });

    entries.sort(function (a, b) {
      if ((b.reportedAt || 0) !== (a.reportedAt || 0)) {
        return (b.reportedAt || 0) - (a.reportedAt || 0);
      }
      return a.orderIdx - b.orderIdx;
    });

    const cur = task && task.errorReport;
    if (cur) {
      const matchIdx = entries.findIndex(function (e) {
        if (cur.reportedAt && e.reportedAt && Math.abs(e.reportedAt - cur.reportedAt) <= 5000) {
          return true;
        }
        return e.title === (cur.title || '') && e.reason === (cur.reason || '');
      });
      if (matchIdx !== -1) {
        const target = entries[matchIdx];
        target.id = cur.id || target.id;
        target.status = cur.status || target.status;
        target.title = cur.title || target.title;
        target.reason = cur.reason || target.reason;
        target.humanAction = cur.humanAction || target.humanAction;
        target.reporterName = cur.reporterName || target.reporterName;
        target.model = cur.model || target.model;
        target.reportedAt = cur.reportedAt || target.reportedAt;
        target.resolvedAt = cur.resolvedAt || target.resolvedAt;
        target.resolutionNote = cur.resolutionNote || target.resolutionNote;
        target.isActiveOpen = cur.status === 'open';
        if (matchIdx > 0 && target.isActiveOpen) {
          entries.splice(matchIdx, 1);
          entries.unshift(target);
        }
      } else {
        entries.unshift({
          id: cur.id || 'err_cur',
          roundNumber: 0,
          stepNumber: 0,
          title: cur.title || '遇到无法解决的阻塞问题',
          reason: cur.reason || '请查看历程执行日志了解具体报错信息',
          humanAction: cur.humanAction || '',
          reporterName: cur.reporterName || 'AI 员工',
          model: cur.model || '',
          status: cur.status || 'open',
          reportedAt: cur.reportedAt || 0,
          resolvedAt: cur.resolvedAt || null,
          resolutionNote: cur.resolutionNote || '',
          isActiveOpen: cur.status === 'open',
          orderIdx: -1,
        });
      }
    }

    return entries;
  }

  function renderModalApproval(task) {
    const records = collectTaskApprovalRecords(task);
    const activePending = records.find(function (r) { return r.isActivePending; }) || null;
    const historyRecords = activePending
      ? records.filter(function (r) { return r !== activePending; })
      : records;

    setTaskTabNotice(els.taskTabApprovalMarker, Boolean(activePending), '审批，有待处理申请');
    if (els.taskTabApprovalCount) {
      els.taskTabApprovalCount.hidden = records.length === 0;
      els.taskTabApprovalCount.textContent = records.length > 0 ? String(records.length) : '';
    }

    els.modalApprovalEmpty.hidden = records.length > 0;
    if (els.modalApprovalSummaryBar) {
      els.modalApprovalSummaryBar.hidden = records.length === 0;
      if (records.length > 0) {
        els.modalApprovalSummaryBar.textContent =
          '共 ' + records.length + ' 条审批记录 · 按时间倒序（最新在前）';
      }
    }

    if (activePending) {
      els.modalApprovalSection.hidden = false;
      els.modalApprovalSection.classList.remove('is-handled');
      els.modalApprovalCaption.textContent = supervisorIsHandling(task, 'approval') ? 'AI 主管正在审批' : '⚠ 需要审批';
      if (els.modalApprovalRoundBadge) {
        const roundLbl = formatRecordRoundLabel(activePending.roundNumber, activePending.stepNumber);
        els.modalApprovalRoundBadge.hidden = !roundLbl;
        els.modalApprovalRoundBadge.textContent = roundLbl;
      }
      els.modalApprovalSandboxBadge.hidden = !activePending.outsideSandbox;
      els.modalApprovalTime.textContent = activePending.requestedAt
        ? ('申请于 ' + formatTimeWithSeconds(activePending.requestedAt))
        : '';
      els.modalApprovalRequester.textContent =
        activePending.requesterName +
        (activePending.permissionLabel ? '（当前权限：' + activePending.permissionLabel + '）' : '');
      els.modalApprovalTitle.textContent = activePending.title || '权限审批申请';
      els.modalApprovalReason.textContent = activePending.reason || '按执行基准需要负责人确认';
      els.modalApprovalScope.textContent = activePending.scope || '项目工作区';
      els.modalApprovalAction.textContent = activePending.proposedAction || '获批后按规范继续执行任务';

      const pubList = Array.isArray(activePending.pendingPublishTasks) ? activePending.pendingPublishTasks : [];
      if (els.modalApprovalPublishBox && els.modalApprovalPublishList) {
        els.modalApprovalPublishList.textContent = '';
        if (pubList.length > 0) {
          els.modalApprovalPublishBox.hidden = false;
          pubList.forEach(function (item, idx) {
            const card = document.createElement('div');
            card.className = 'approval-publish-item';

            const topRow = document.createElement('div');
            topRow.className = 'approval-publish-item-top';

            const titleEl = document.createElement('span');
            titleEl.className = 'approval-publish-item-title';
            titleEl.textContent = (idx + 1) + '. ' + (item.title || '未命名任务');

            const priKey = Workbench.PRIORITY_META[item.priority] ? item.priority : 'normal';
            const priPill = document.createElement('span');
            priPill.className = 'priority-pill ' + priKey;
            const priDot = document.createElement('span');
            priDot.className = 'priority-dot ' + priKey;
            priPill.appendChild(priDot);
            priPill.appendChild(document.createTextNode(Workbench.PRIORITY_META[priKey].label));

            topRow.append(titleEl, priPill);
            card.appendChild(topRow);

            const metaBits = [];
            if (item.assigneeName) metaBits.push('👤 指派：' + item.assigneeName);
            if (item.categoryName) metaBits.push('🏷 类别：' + item.categoryName);
            if (item.sourceFile) metaBits.push('📄 绑定文件：' + item.sourceFile);
            if (metaBits.length > 0) {
              const metaRow = document.createElement('div');
              metaRow.className = 'approval-publish-item-meta';
              metaRow.textContent = metaBits.join(' · ');
              card.appendChild(metaRow);
            }

            if (item.note) {
              const noteEl = document.createElement('p');
              noteEl.className = 'approval-publish-item-note';
              noteEl.textContent = item.note.length > 180 ? (item.note.slice(0, 180) + '…') : item.note;
              card.appendChild(noteEl);
            }
            els.modalApprovalPublishList.appendChild(card);
          });
        } else {
          els.modalApprovalPublishBox.hidden = true;
        }
      }
      const extraRounds = Number(task.approval && task.approval.extraToolRounds) || 0;
      els.approveTaskBtn.textContent = extraRounds
        ? ('✓ 批准追加 ' + extraRounds + ' 轮')
        : (activePending.publishApprovalOnly && pubList.length > 0)
        ? ('✓ 批准并发布任务（' + pubList.length + ' 条）')
        : '✓ 批准并继续执行';

      els.modalApprovalControls.hidden = false;
      if (els.modalApprovalNote.dataset.recordId !== activePending.id) els.modalApprovalNote.value = '';
      els.modalApprovalNote.dataset.recordId = activePending.id;
      els.modalApprovalResolvedBar.hidden = true;
    } else {
      els.modalApprovalSection.hidden = true;
    }

    if (els.modalApprovalHistoryList) {
      els.modalApprovalHistoryList.textContent = '';
      els.modalApprovalHistoryList.hidden = historyRecords.length === 0;
      historyRecords.forEach(function (rec) {
        const card = document.createElement('article');
        card.className = 'record-history-card is-approval-record';

        const head = document.createElement('div');
        head.className = 'approval-section-head';
        const titleRow = document.createElement('div');
        titleRow.className = 'approval-title-row';

        const statusPill = document.createElement('span');
        if (rec.status === 'approved') {
          statusPill.className = 'record-status-pill is-approved';
          statusPill.textContent = '✓ 已批准';
        } else if (rec.status === 'rejected') {
          statusPill.className = 'record-status-pill is-rejected';
          statusPill.textContent = '✕ 已驳回';
        } else {
          statusPill.className = 'record-status-pill';
          statusPill.textContent = '审批记录';
        }
        titleRow.appendChild(statusPill);

        const roundLbl = formatRecordRoundLabel(rec.roundNumber, rec.stepNumber);
        if (roundLbl) {
          const rb = document.createElement('span');
          rb.className = 'record-round-badge';
          rb.textContent = roundLbl;
          titleRow.appendChild(rb);
        }
        if (rec.outsideSandbox) {
          const sb = document.createElement('span');
          sb.className = 'approval-sandbox-badge';
          sb.textContent = '沙盒外改动申请';
          titleRow.appendChild(sb);
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'modal-time';
        timeEl.textContent = rec.requestedAt ? ('申请于 ' + formatTimeWithSeconds(rec.requestedAt)) : '';
        head.append(titleRow, timeEl);

        const box = document.createElement('div');
        box.className = 'approval-detail-box';
        const requesterText =
          rec.requesterName +
          (rec.permissionLabel ? '（当前权限：' + rec.permissionLabel + '）' : (rec.model ? '（模型：' + rec.model + '）' : ''));
        box.appendChild(createRecordKvRow('申请人', requesterText, false));
        box.appendChild(createRecordKvRow('申请事项', rec.title || '权限审批申请', true));
        box.appendChild(createRecordKvRow('触发原因', rec.reason || '按执行基准需要负责人确认', false));
        box.appendChild(createRecordKvRow('影响范围', rec.scope || '项目工作区', false));
        if (rec.proposedAction) {
          box.appendChild(createRecordKvRow('建议方案', rec.proposedAction, false));
        }

        const bar = document.createElement('div');
        bar.className = 'approval-resolved-bar ' + (rec.status === 'rejected' ? 'rejected' : 'approved');
        if (rec.status === 'approved' || rec.status === 'rejected') {
          const prefix = rec.status === 'approved' ? '✓ 已于 ' : '✕ 已于 ';
          const verdict = rec.status === 'approved' ? ' 批准执行' : ' 驳回申请';
          bar.textContent =
            (rec.resolvedAt ? (prefix + formatTimeWithSeconds(rec.resolvedAt) + verdict) : (rec.status === 'approved' ? '✓ 已批准执行' : '✕ 已驳回申请')) +
            (rec.decisionNote ? ' · 意见：' + rec.decisionNote : '');
        } else {
          bar.textContent = '历史审批记录（后续已重新执行）';
        }

        card.append(head, box, bar);
        els.modalApprovalHistoryList.appendChild(card);
      });
    }
  }

  function renderModalErrorReport(task) {
    const records = collectTaskErrorRecords(task);
    const activeOpen = records.find(function (r) { return r.isActiveOpen; }) || null;
    const historyRecords = activeOpen
      ? records.filter(function (r) { return r !== activeOpen; })
      : records;

    setTaskTabNotice(els.taskTabErrorMarker, Boolean(activeOpen), '报错，有待处理问题');
    if (els.taskTabErrorCount) {
      els.taskTabErrorCount.hidden = records.length === 0;
      els.taskTabErrorCount.textContent = records.length > 0 ? String(records.length) : '';
    }

    els.modalErrorEmpty.hidden = records.length > 0;
    if (els.modalErrorSummaryBar) {
      els.modalErrorSummaryBar.hidden = records.length === 0;
      if (records.length > 0) {
        els.modalErrorSummaryBar.textContent =
          '共 ' + records.length + ' 条报错记录 · 按时间倒序（最新在前）';
      }
    }

    if (activeOpen) {
      els.modalErrorSection.hidden = false;
      els.modalErrorSection.classList.remove('is-handled');
      els.modalErrorCaption.textContent = supervisorIsHandling(task, 'error')
        ? '执行报错 · AI 主管处理中' : '⛔ 执行报错 · 需人工处理';
      if (els.modalErrorRoundBadge) {
        const roundLbl = formatRecordRoundLabel(activeOpen.roundNumber, activeOpen.stepNumber);
        els.modalErrorRoundBadge.hidden = !roundLbl;
        els.modalErrorRoundBadge.textContent = roundLbl;
      }
      els.modalErrorTime.textContent = activeOpen.reportedAt
        ? ('报错于 ' + formatTimeWithSeconds(activeOpen.reportedAt))
        : '';
      els.modalErrorReporter.textContent =
        (activeOpen.reporterName || 'AI 员工') +
        (activeOpen.model ? '（模型：' + activeOpen.model + '）' : '');
      els.modalErrorTitle.textContent = activeOpen.title || '遇到无法解决的阻塞问题';
      els.modalErrorReason.textContent = activeOpen.reason || '请查看历程执行日志了解具体报错信息';
      els.modalErrorAction.textContent = activeOpen.humanAction || '请负责人修改任务要求、补充资料或手动处理';
      els.modalErrorControls.hidden = false;
      // 任务组才有「从断点重新执行」：至少有一步能作为起点（已完成的步骤或当前报错这一步）
      if (els.resolveErrorRewindBtn) els.resolveErrorRewindBtn.hidden = !task.isGroup;
      if (els.modalErrorNote.dataset.recordId !== activeOpen.id) els.modalErrorNote.value = '';
      els.modalErrorNote.dataset.recordId = activeOpen.id;
      els.modalErrorResolvedBar.hidden = true;
    } else {
      els.modalErrorSection.hidden = true;
    }

    if (els.modalErrorHistoryList) {
      els.modalErrorHistoryList.textContent = '';
      els.modalErrorHistoryList.hidden = historyRecords.length === 0;
      historyRecords.forEach(function (rec) {
        const card = document.createElement('article');
        card.className = 'record-history-card is-error-record';

        const head = document.createElement('div');
        head.className = 'approval-section-head';
        const titleRow = document.createElement('div');
        titleRow.className = 'approval-title-row';

        const statusPill = document.createElement('span');
        if (rec.status === 'retried') {
          statusPill.className = 'record-status-pill is-retried';
          statusPill.textContent = '↻ 已重派重试';
        } else if (rec.status === 'resolved') {
          statusPill.className = 'record-status-pill is-resolved';
          statusPill.textContent = '✓ 已人工处理';
        } else {
          statusPill.className = 'record-status-pill';
          statusPill.textContent = '历史报错';
        }
        titleRow.appendChild(statusPill);

        const roundLbl = formatRecordRoundLabel(rec.roundNumber, rec.stepNumber);
        if (roundLbl) {
          const rb = document.createElement('span');
          rb.className = 'record-round-badge';
          rb.textContent = roundLbl;
          titleRow.appendChild(rb);
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'modal-time';
        timeEl.textContent = rec.reportedAt ? ('报错于 ' + formatTimeWithSeconds(rec.reportedAt)) : '';
        head.append(titleRow, timeEl);

        const box = document.createElement('div');
        box.className = 'error-detail-box';
        box.appendChild(createRecordKvRow(
          '上报员工',
          (rec.reporterName || 'AI 员工') + (rec.model ? '（模型：' + rec.model + '）' : ''),
          false
        ));
        box.appendChild(createRecordKvRow('报错摘要', rec.title || '遇到无法解决的阻塞问题', true));
        box.appendChild(createRecordKvRow('原因详情', rec.reason || '请查看历程执行日志了解具体报错信息', false));
        if (rec.humanAction) {
          box.appendChild(createRecordKvRow('处理建议', rec.humanAction, false));
        }

        const bar = document.createElement('div');
        bar.className = 'approval-resolved-bar approved';
        if (rec.status === 'retried') {
          bar.textContent =
            (rec.resolvedAt ? ('✓ 已于 ' + formatTimeWithSeconds(rec.resolvedAt) + ' 补充指引并重新派发') : '✓ 已重新派发执行') +
            (rec.resolutionNote ? ' · 说明：' + rec.resolutionNote : '');
        } else if (rec.status === 'resolved') {
          bar.textContent =
            (rec.resolvedAt ? ('✓ 已于 ' + formatTimeWithSeconds(rec.resolvedAt) + ' 标记由人工接手处理') : '✓ 已标记由人工接手处理') +
            (rec.resolutionNote ? ' · 说明：' + rec.resolutionNote : '');
        } else {
          bar.textContent = '历史报错记录（后续已重新执行）';
        }

        card.append(head, box, bar);
        els.modalErrorHistoryList.appendChild(card);
      });
    }
  }

  function refreshTaskModalHeaderAndLogs(task, noticeTab) {
    const statusInfo = Workbench.STATUS_META[task.status];
    els.modalHeading.textContent = task.title;
    els.modalStatusBadge.textContent = '当前：' + statusInfo.label;
    els.modalStatusBadge.className = 'status-badge ' + task.status;
    if (els.modalTaskLevelBadge) {
      const isSub = task.taskLevel === 'sub';
      els.modalTaskLevelBadge.textContent = '';
      if (isSub) {
        const subNum = (typeof task.subIndex === 'number' && task.subIndex >= 1) ? String(task.subIndex) : '';
        els.modalTaskLevelBadge.appendChild(createSubtaskIconSvg(13));
        els.modalTaskLevelBadge.appendChild(document.createTextNode('子任务 S' + subNum));
      } else if (task.taskLevel === 'group' || task.isGroup) {
        els.modalTaskLevelBadge.textContent = task.autoWorkflow ? '自动任务组 G' : '任务组 G';
      } else {
        els.modalTaskLevelBadge.textContent = '主任务 M';
      }
      els.modalTaskLevelBadge.className = 'task-level-badge ' + (
        isSub ? 'is-sub' : ((task.taskLevel === 'group' || task.isGroup) ? (task.autoWorkflow ? 'is-group is-auto-group' : 'is-group') : 'is-main')
      );
      els.modalTaskLevelBadge.hidden = false;
    }
    if (els.modalTaskCodeBadge) {
      els.modalTaskCodeBadge.textContent = task.taskCode || '';
      els.modalTaskCodeBadge.hidden = !task.taskCode;
      if (task.taskCode) {
        els.modalTaskCodeBadge.title = '任务永久编号：' + task.taskCode;
      }
    }
    if (els.modalAiPublisherBadge) {
      els.modalAiPublisherBadge.hidden = task.publisherType !== 'ai';
      if (task.publisherType === 'ai') {
        els.modalAiPublisherBadge.title = '由 AI 主管「' + (task.publisherName || 'AI 主管') + '」发布';
      }
    }

    const latestExec = getLatestExecution(task);
    if (latestExec && task.status !== Workbench.STATUS.TODO) {
      fillExecStatusPill(els.modalExecStatusPill, latestExec);
      els.modalExecStatusPill.hidden = false;
    } else {
      els.modalExecStatusPill.hidden = true;
    }

    if (task.status === Workbench.STATUS.ARCHIVED) {
      els.modalTimestamp.textContent = '归档于 ' + formatTime(task.archivedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.DONE) {
      els.modalTimestamp.textContent = '完成于 ' + formatTime(task.completedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.REVIEW) {
      els.modalTimestamp.textContent = '提交于 ' + formatTime(task.updatedAt);
    } else if (task.status === Workbench.STATUS.DELETED) {
      els.modalTimestamp.textContent = '删除于 ' + formatTime(task.deletedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.IN_PROGRESS && task.startedAt) {
      els.modalTimestamp.textContent = '开始于 ' + formatTime(task.startedAt);
    } else {
      els.modalTimestamp.textContent = '创建于 ' + formatTime(task.createdAt);
    }

    els.modalDeleteBtn.textContent =
      task.status === Workbench.STATUS.DELETED ? '彻底删除该任务' : '删除事项';

    renderModalTaskInfo(task);
    renderModalActionButtons(task);
    renderModalApproval(task);
    renderModalErrorReport(task);
    renderModalRework(task);
    renderModalAiOutput(task);
    renderModalExecLogs(task);
    renderModalHistoryTab(task);
    if (noticeTab && els.taskModalTabs.querySelector('[aria-selected="true"]').dataset.taskTab !== 'edit') {
      selectTaskModalTab(noticeTab, true);
    }
  }

  function setAiOutputExpanded(expanded) {
    const isOpen = Boolean(expanded);
    els.modalAiOutputWrap.classList.toggle('is-collapsed', !isOpen);
    els.modalAiOutputText.hidden = !isOpen;
    els.toggleAiOutputHeader.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    els.aiOutputToggleHint.textContent = isOpen ? '收起' : '展开';
  }

  function setExecLogExpanded(expanded) {
    const isOpen = Boolean(expanded);
    els.modalExecLogWrap.classList.toggle('is-collapsed', !isOpen);
    els.modalExecLogList.hidden = !isOpen;
    els.toggleExecLogHeader.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    els.execLogToggleHint.textContent = isOpen ? '收起' : '展开';
  }

  function openReworkModal(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    pendingReworkTaskId = task.id;
    els.reworkTaskTitle.textContent = task.title;
    const previous = getLastSuccessfulExecution(task);
    const delivery = resolveRunDelivery(task, previous);
    const logsCount = Array.isArray(task.executionLogs) ? task.executionLogs.length : 0;
    if (previous && previous.output) {
      const excerpt = previous.output.replace(/\s+/g, ' ').slice(0, 72);
      els.reworkPrevSummary.textContent =
        '已执行 ' + logsCount + ' 次' +
        (delivery ? (' · 交付 ' + delivery.files.length + ' 个文件') : '') +
        ' · 上版摘要：' + excerpt + (previous.output.length > 72 ? '...' : '');
    } else {
      els.reworkPrevSummary.textContent = logsCount > 0 ? ('已有 ' + logsCount + ' 条历史执行记录') : '将结合原任务内容重新派发执行';
    }
    els.reworkFeedbackInput.value = '';
    els.reworkFeedbackError.hidden = true;
    els.reworkFeedbackInput.classList.remove('input-invalid');
    els.reworkModalBackdrop.hidden = false;
    els.reworkFeedbackInput.focus();
  }

  function closeReworkModal() {
    pendingReworkTaskId = null;
    els.reworkModalBackdrop.hidden = true;
  }

  function openTaskModal(taskId, options) {
    const opts = options || {};
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return;

    S.modalTaskId = task.id;
    S.historyFilter = 'all';
    expandedHistoryRounds.clear();
    els.modalHistoryTimeline.replaceChildren();
    modalPriority = task.priority || 'normal';
    S.modalTaskLevel = task.taskLevel === 'sub' ? 'sub' : 'main';
    els.modalTitleError.hidden = true;
    els.modalTitleInput.classList.remove('input-invalid');
    els.modalApprovalNote.value = '';
    els.modalErrorNote.value = '';

    els.modalTitleInput.value = task.title;
    if (typeof U.loadTaskNoteBinding === 'function') U.loadTaskNoteBinding('modal', task);
    else els.modalNoteInput.value = task.note || '';
    setChipGroupActive(els.modalPriorityPicker, 'priority', modalPriority);
    populateParentTaskSelect(els.modalParentTaskSelect, task.parentTaskId || '', task.id);
    syncTaskLevelControls('modal');

    populateCategorySelect(els.modalCategorySelect, task.categoryId || '', '未选择类别');
    syncAudioOutputModeRow('modal', task.audioOutputMode || 'separate');
    syncRemotionModeRow('modal', task.remotionMode || 'template');
    U.populateTaskReasoningSelect(els.modalReasoningEffortSelect, task.assigneeId, task.reasoningEffort || '');
    U.renderDeliveryContractFields(els.modalDeliveryContract, task.deliveryContract || null);
    Workbench.taskInputs.load('modal', task);
    populateAssigneeSelect(els.modalAssigneeSelect, task.assigneeId || '');
    S.modalPromptAssets = Array.isArray(task.videoPromptAssets)
      ? task.videoPromptAssets.map(function (a) { return Object.assign({}, a); })
      : [];
    renderPromptAssetsSection('modal');
    applyScheduleToControls('modal', task.schedule || null);
    refreshTaskModalHeaderAndLogs(task);

    // 默认收起 AI 执行产出与执行日志，点击标题栏切换展示
    setAiOutputExpanded(false);
    setExecLogExpanded(false);

    // 任务组：把「修改任务」换成「修改任务组」，改为按步骤编辑
    const isGroupTask = Boolean(task.isGroup);
    if (els.taskTabEdit) els.taskTabEdit.textContent = isGroupTask ? '修改任务组' : '修改任务';
    if (els.modalEditForm) els.modalEditForm.hidden = isGroupTask;
    if (els.modalGroupEditPanel) els.modalGroupEditPanel.hidden = !isGroupTask;
    if (isGroupTask) {
      if (els.modalGroupTitleInput) els.modalGroupTitleInput.value = task.title || '';
      if (els.modalGroupTitleError) els.modalGroupTitleError.hidden = true;
      renderModalGroupSteps(task);
    }

    els.taskModalBackdrop.hidden = false;
    selectTaskModalTab(opts.focusError ? 'error' : opts.focusApproval ? 'approval' : 'info', true);
  }

  function closeTaskModal() {
    closeMoreActionsMenu(false);
    S.modalTaskId = null;
    els.taskModalBackdrop.hidden = true;
  }

  function openReexecuteModal(task, execOpts) {
    pendingReexecute = {
      taskId: task.id,
      options: Object.assign({}, execOpts || {}, { reexecuteConfirmed: true }),
    };
    els.reexecuteTaskTitle.textContent = task.title;
    els.reexecuteMessage.textContent = task.isGroup ? '是否从第一步重新执行整组？' : '已执行过该任务，是否再次执行？';
    els.reexecuteHint.textContent = task.isGroup
      ? '历史交付和执行记录会保留。新一轮使用本轮前序步骤的交付。'
      : '任务内容修改后再次执行时会直接派发。';
    const completedLog = (task.executionLogs || []).find(function (l) { return l && l.status === 'completed'; });
    const lastTime = completedLog && (completedLog.endedAt || completedLog.startedAt);
    els.reexecuteLastInfo.textContent = lastTime
      ? ('上次已于 ' + formatTimeWithSeconds(lastTime) + ' 成功完成（用时 ' + formatDuration(completedLog.durationMs) + '）')
      : (task.isGroup ? '尚无已完成的步骤' : '该任务已成功执行完成');
    els.reexecuteModalBackdrop.hidden = false;
  }

  function closeReexecuteModal() {
    pendingReexecute = null;
    els.reexecuteModalBackdrop.hidden = true;
  }

  function bindModalEvents() {
    bindMoreActionsMenu();
    // 「事项正文」「基础信息」的展开状态记在本页，切换任务时保持一致
    [els.modalInfoNoteCard, els.modalInfoFieldsCard].forEach(function (card) {
      card.addEventListener('toggle', function () {
        S.taskInfoCardsOpen = Object.assign({}, S.taskInfoCardsOpen, { [card.dataset.infoCard]: card.open });
      });
    });
    els.taskReviewDialog.addEventListener('close', function () {
      const pending = S.pendingTaskReview;
      S.pendingTaskReview = null;
      const action = els.taskReviewDialog.returnValue;
      if (!pending || (action !== 'accept' && action !== 'accept-sync')) return;
      const task = Workbench.store.confirmTaskReview(pending.id, pending.updatedAt);
      if (!task) {
        showToast('任务状态已变化，请重新查看交付。', { undoable: false });
        return;
      }
      noteCardMove(task.id, { extra: '验收通过', undoable: true });
      closeTaskModal();
      renderAll();
      if (action === 'accept-sync') U.openProjectSync(task.id);
    });

    // ---------- 任务弹窗事件 ----------
    els.modalTitleInput.addEventListener('input', function () {
      if (els.modalTitleInput.value.trim()) {
        els.modalTitleError.hidden = true;
        els.modalTitleInput.classList.remove('input-invalid');
      }
    });

    els.modalPriorityPicker.querySelectorAll('.priority-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        modalPriority = chip.dataset.priority || 'normal';
        setChipGroupActive(els.modalPriorityPicker, 'priority', modalPriority);
      });
    });

    if (els.modalTaskLevelPicker) {
      els.modalTaskLevelPicker.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          S.modalTaskLevel = btn.dataset.taskLevel === 'sub' ? 'sub' : 'main';
          syncTaskLevelControls('modal');
        });
      });
    }

    els.modalAssigneeSelect.addEventListener('change', function () {
      renderPromptAssetsSection('modal');
      U.populateTaskReasoningSelect(els.modalReasoningEffortSelect, els.modalAssigneeSelect.value, els.modalReasoningEffortSelect.value);
    });
    els.modalCategorySelect.addEventListener('change', function () {
      syncAudioOutputModeRow('modal');
      syncRemotionModeRow('modal');
      renderPromptAssetsSection('modal');
    });
    if (els.modalSelectPromptAssetsBtn) {
      els.modalSelectPromptAssetsBtn.addEventListener('click', function () {
        openPromptAssetModal('modal');
      });
    }
    if (els.modalClearPromptAssetsBtn) {
      els.modalClearPromptAssetsBtn.addEventListener('click', function () {
        S.modalPromptAssets = [];
        renderPromptAssetsSection('modal');
      });
    }

    // 弹窗 10：视频提示词素材多选器事件
    if (els.promptAssetModalCloseBtn) {
      els.promptAssetModalCloseBtn.addEventListener('click', closePromptAssetModal);
    }
    if (els.promptAssetCancelBtn) {
      els.promptAssetCancelBtn.addEventListener('click', closePromptAssetModal);
    }
    if (els.promptAssetModalBackdrop) {
      els.promptAssetModalBackdrop.addEventListener('click', function (e) {
        if (e.target === els.promptAssetModalBackdrop) closePromptAssetModal();
      });
    }
    if (els.promptAssetSearchInput) {
      els.promptAssetSearchInput.addEventListener('input', renderPromptAssetGroups);
    }
    if (els.promptAssetRefreshBtn) {
      els.promptAssetRefreshBtn.addEventListener('click', loadAndRenderPromptAssetGroups);
    }
    if (els.promptAssetClearAllBtn) {
      els.promptAssetClearAllBtn.addEventListener('click', function () {
        S.draftPromptAssets = [];
        renderPromptAssetGroups();
      });
    }
    if (els.promptAssetImportLocalBtn && els.promptAssetLocalFileInput) {
      els.promptAssetImportLocalBtn.addEventListener('click', function () {
        els.promptAssetLocalFileInput.value = '';
        els.promptAssetLocalFileInput.click();
      });
      els.promptAssetLocalFileInput.addEventListener('change', async function () {
        const files = Array.from(els.promptAssetLocalFileInput.files || []);
        if (files.length === 0) return;
        files.sort(function (a, b) {
          return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
        });
        let added = 0;
        for (let i = 0; i < files.length; i += 1) {
          const f = files[i];
          try {
            const text = (await f.text()).trim();
            if (!text) continue;
            toggleDraftPromptAsset({
              relPath: '',
              name: f.name,
              chars: text.length,
              preview: text.replace(/\s+/g, ' ').slice(0, 72),
              content: text,
            }, true);
            added += 1;
          } catch (err) {
            // ignore unreadable file
          }
        }
        renderPromptAssetGroups();
        showToast('已导入 ' + added + ' 个本地提示词文件', { undoable: false });
      });
    }
    if (els.promptAssetConfirmBtn) {
      els.promptAssetConfirmBtn.addEventListener('click', function () {
        setPromptAssetsState(S.promptAssetPickerTarget, S.draftPromptAssets);
        renderPromptAssetsSection(S.promptAssetPickerTarget);
        closePromptAssetModal();
        showToast('已选定 ' + S.draftPromptAssets.length + ' 个提示词素材', { undoable: false });
      });
    }

    els.copyAiOutputBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      const text = els.modalAiOutputText.textContent || '';
      if (!text) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          showToast('已复制 AI 执行结果', { undoable: false });
        });
      }
    });

    // 折叠/展开 AI 执行产出与执行日志
    const toggleAiOut = function () {
      setAiOutputExpanded(els.modalAiOutputWrap.classList.contains('is-collapsed'));
    };
    els.toggleAiOutputHeader.addEventListener('click', toggleAiOut);
    els.toggleAiOutputHeader.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleAiOut();
      }
    });

    const toggleExecLog = function () {
      setExecLogExpanded(els.modalExecLogWrap.classList.contains('is-collapsed'));
    };
    els.toggleExecLogHeader.addEventListener('click', toggleExecLog);
    els.toggleExecLogHeader.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleExecLog();
      }
    });

    if (els.modalHistoryFilters) {
      els.modalHistoryFilters.querySelectorAll('[data-history-filter]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          S.historyFilter = btn.dataset.historyFilter || 'all';
          const task = S.modalTaskId ? Workbench.store.getTaskById(S.modalTaskId) : null;
          if (task) renderModalHistoryTab(task);
        });
      });
    }

    const taskTabs = Array.from(els.taskModalTabs.querySelectorAll('[role="tab"]'));
    taskTabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () {
        selectTaskModalTab(tab.dataset.taskTab, true);
      });
      tab.addEventListener('keydown', function (e) {
        let next = index;
        if (e.key === 'ArrowLeft') next = (index + taskTabs.length - 1) % taskTabs.length;
        else if (e.key === 'ArrowRight') next = (index + 1) % taskTabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = taskTabs.length - 1;
        else return;
        e.preventDefault();
        selectTaskModalTab(taskTabs[next].dataset.taskTab, true);
      });
    });

    els.modalEditForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!S.modalTaskId) return;
      const title = els.modalTitleInput.value.trim();
      if (!title) {
        els.modalTitleError.textContent = '请输入事项标题';
        els.modalTitleError.hidden = false;
        els.modalTitleInput.classList.add('input-invalid');
        els.modalTitleInput.focus();
        return;
      }
      const schRes = readScheduleFromControls('modal');
      if (!schRes.ok) return;
      const noteBinding = typeof U.readTaskNoteBinding === 'function'
        ? U.readTaskNoteBinding('modal')
        : { note: els.modalNoteInput.value, noteMode: 'manual', promptTemplateFile: '' };
      const updated = Workbench.store.updateTask(S.modalTaskId, {
        title: title,
        note: noteBinding.note,
        noteMode: noteBinding.noteMode,
        promptTemplateFile: noteBinding.promptTemplateFile,
        taskLevel: S.modalTaskLevel,
        parentTaskId: (S.modalTaskLevel === 'sub' && els.modalParentTaskSelect && els.modalParentTaskSelect.value) || null,
        priority: modalPriority,
        categoryId: els.modalCategorySelect.value || null,
        audioOutputMode: readAudioOutputMode('modal'),
        remotionMode: readRemotionMode('modal'),
        reasoningEffort: els.modalReasoningEffortSelect ? els.modalReasoningEffortSelect.value : '',
        deliveryContract: U.readDeliveryContractFields(els.modalDeliveryContract),
        ...Workbench.taskInputs.fields('modal'),
        videoPromptAssets: S.modalPromptAssets.slice(),
        assigneeId: els.modalAssigneeSelect.value || null,
        schedule: schRes.schedule,
      });
      if (updated) {
        closeTaskModal();
        renderAll();
        showToast('已保存事项修改', { undoable: true });
      }
    });

    if (els.modalSaveTemplateBtn) {
      els.modalSaveTemplateBtn.addEventListener('click', function () {
        if (!S.modalTaskId) return;
        openSaveTemplateModal(S.modalTaskId);
      });
    }

    els.modalDeleteBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const curTask = Workbench.store.getTaskById(S.modalTaskId);
      if (!curTask) return;
      if (curTask.status === Workbench.STATUS.DELETED) {
        openPurgeTaskModal(curTask.id);
        return;
      }
      handleMoveTask(curTask.id, Workbench.STATUS.DELETED);
    });

    els.moveRunningTaskBack.addEventListener('click', function () { closeRunningTaskMove(true); });
    els.moveRunningTaskConfirm.addEventListener('click', confirmRunningTaskMove);
    els.moveRunningTaskBackdrop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!els.moveRunningTaskBack.disabled) closeRunningTaskMove(true);
      } else if (e.key === 'Tab' && !els.moveRunningTaskBack.disabled) {
        e.preventDefault();
        const next = document.activeElement === els.moveRunningTaskBack ? els.moveRunningTaskConfirm : els.moveRunningTaskBack;
        next.focus();
      }
    });

    // 彻底删除任务二级确认弹窗事件
    els.purgeTaskCloseBtn.addEventListener('click', closePurgeTaskModal);
    els.purgeTaskCancelBtn.addEventListener('click', closePurgeTaskModal);
    els.purgeTaskNextBtn.addEventListener('click', function () {
      S.purgeConfirmStep = 2;
      renderPurgeStepUI();
    });
    els.purgeTaskBackBtn.addEventListener('click', function () {
      S.purgeConfirmStep = 1;
      renderPurgeStepUI();
    });
    els.purgeTaskConfirmBtn.addEventListener('click', executePermanentTaskPurge);

    // 已成功任务再次执行确认弹窗事件
    els.reexecuteCloseBtn.addEventListener('click', closeReexecuteModal);
    els.reexecuteCancelBtn.addEventListener('click', closeReexecuteModal);
    els.reexecuteConfirmBtn.addEventListener('click', function () {
      if (!pendingReexecute) return;
      const target = pendingReexecute;
      closeReexecuteModal();
      handleExecuteTask(target.taskId, target.options);
    });

    // 打回重做（审核意见）弹窗事件
    els.reworkCloseBtn.addEventListener('click', closeReworkModal);
    els.reworkCancelBtn.addEventListener('click', closeReworkModal);
    els.reworkFeedbackInput.addEventListener('input', function () {
      if (els.reworkFeedbackInput.value.trim()) {
        els.reworkFeedbackError.hidden = true;
        els.reworkFeedbackInput.classList.remove('input-invalid');
      }
    });
    els.reworkForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!pendingReworkTaskId) return;
      const feedback = els.reworkFeedbackInput.value.trim();
      if (!feedback) {
        els.reworkFeedbackError.textContent = '请输入审核意见或修改说明';
        els.reworkFeedbackError.hidden = false;
        els.reworkFeedbackInput.classList.add('input-invalid');
        els.reworkFeedbackInput.focus();
        return;
      }
      const targetId = pendingReworkTaskId;
      closeReworkModal();
      handleExecuteTask(targetId, {
        reexecuteConfirmed: true,
        reworkFeedback: feedback,
      });
    });

    els.modalCloseBtn.addEventListener('click', closeTaskModal);
    els.modalCancelBtn.addEventListener('click', closeTaskModal);

    // 审批批准 / 驳回按钮
    els.approveTaskBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const taskId = S.modalTaskId;
      const note = els.modalApprovalNote.value.trim();
      const pending = Workbench.store.getTaskById(taskId);
      if (pending && pending.approval && pending.approval.extraToolRounds) {
        handleRoundApproval(pending, 'approved', note);
        return;
      }
      const updated = Workbench.store.resolveTaskApproval(taskId, 'approved', note);
      if (updated) {
        const appr = updated.approval || {};
        const pendingPub = Array.isArray(appr.pendingPublishTasks) ? appr.pendingPublishTasks : [];
        const mgrMember = (updated.assigneeId ? Workbench.store.getMemberById(updated.assigneeId) : null) || {
          id: updated.assigneeId || null,
          name: appr.requesterName || 'AI 主管',
        };

        // 若本次审批仅用于主管向「待做事项」发布必做子任务：
        // 主任务等待必做子任务验收后，再进入本任务的验收。
        if (appr.publishApprovalOnly && pendingPub.length > 0 && Workbench.store.createPublishedTasksFromManager) {
          const isSubApproveTarget = Boolean(updated.taskLevel === 'sub' || updated.parentTaskId);
          const latestLog = getLatestExecution(updated);
          if (isSubApproveTarget) {
            if (latestLog) {
              Workbench.store.completeTaskExecution(taskId, latestLog.id, {
                output: latestLog.output || (updated.aiResult && updated.aiResult.text) || '本子任务已交付完成',
                model: latestLog.model || appr.model || '',
                assigneeName: latestLog.executorName || mgrMember.name,
                workspaceDir: latestLog.workspaceDir || '',
                folderName: latestLog.folderName || '',
                files: Array.isArray(latestLog.files) ? latestLog.files : [],
                toolSteps: Array.isArray(latestLog.toolSteps) ? latestLog.toolSteps : [],
                autoComplete: true,
                awaitingSubtasks: false,
                summary: '子任务已交付完成（系统仅保留 M/S 两级，已拦截转派三级子任务）',
              });
            }
            const refreshedSub = Workbench.store.getTaskById(taskId) || updated;
            renderAll();
            if (refreshedSub) refreshTaskModalHeaderAndLogs(refreshedSub);
            showToast('系统仅支持 M/S 两级，已拦截转派三级子任务并完结当前子任务', { undoable: false });
            return;
          }

          if (latestLog) {
            Workbench.store.completeTaskExecution(taskId, latestLog.id, {
              output: latestLog.output || (updated.aiResult && updated.aiResult.text) || ('已批准派发 ' + pendingPub.length + ' 条必做子任务'),
              model: latestLog.model || appr.model || '',
              assigneeName: latestLog.executorName || mgrMember.name,
              workspaceDir: latestLog.workspaceDir || '',
              folderName: latestLog.folderName || '',
              files: Array.isArray(latestLog.files) ? latestLog.files : [],
              toolSteps: Array.isArray(latestLog.toolSteps) ? latestLog.toolSteps : [],
              autoComplete: false,
              awaitingSubtasks: true,
              summary: '主管成果已交付，已批准派发 ' + pendingPub.length + ' 条必做子任务，等待子任务交付',
            });
          }
          const created = Workbench.store.createPublishedTasksFromManager(
            taskId,
            mgrMember,
            pendingPub,
            'appr_' + (appr.id || Date.now())
          );
          if (created.length === 0 && Workbench.store.syncParentMainTaskProgress) {
            Workbench.store.syncParentMainTaskProgress(taskId);
          }
          const refreshedParent = Workbench.store.getTaskById(taskId) || updated;
          renderAll();
          if (refreshedParent) refreshTaskModalHeaderAndLogs(refreshedParent);
          showToast(
            created.length > 0
              ? ('✓ 已批准派发 ' + created.length + ' 条必做子任务，主任务留在「进行中」待子任务全部交付后自动完成')
              : '✓ 无新增待派子任务，已自动同步主任务状态',
            { undoable: true }
          );
          return;
        }

        if (pendingPub.length > 0 && !updated.parentTaskId && updated.taskLevel !== 'sub' && Workbench.store.createPublishedTasksFromManager) {
          Workbench.store.createPublishedTasksFromManager(
            taskId,
            mgrMember,
            pendingPub,
            'appr_' + (appr.id || Date.now())
          );
        }

        renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        showToast('已批准权限申请，正在派发 AI 员工继续执行...', { undoable: false });
        handleExecuteTask(taskId, Object.assign({}, updated.approval.reportRetry, {
          approvalBypass: true, approvalNote: note,
        }));
      }
    });

    els.rejectTaskBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const note = els.modalApprovalNote.value.trim();
      const pending = Workbench.store.getTaskById(S.modalTaskId);
      if (pending && pending.approval && pending.approval.extraToolRounds) {
        handleRoundApproval(pending, 'rejected', note);
        return;
      }
      const updated = Workbench.store.resolveTaskApproval(S.modalTaskId, 'rejected', note);
      if (updated) {
        renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        showToast('已驳回本次审批申请', { undoable: true });
      }
    });

    // 报错人工处理按钮
    els.resolveErrorManualBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const note = els.modalErrorNote.value.trim();
      const updated = Workbench.store.resolveTaskError(S.modalTaskId, 'resolved', note);
      if (updated) {
        renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        showToast('已标记由人工接手处理', { undoable: true });
      }
    });

    // 从断点重新执行：选一步作为新起点
    els.resolveErrorRewindBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const task = Workbench.store.getTaskById(S.modalTaskId);
      if (!task || !task.isGroup) return;
      openGroupRewindDialog(task);
    });
    els.groupRewindList.addEventListener('change', function (e) {
      const changed = e.target;
      // 勾上一步时，它后面还没动过的已完成步骤默认跟着勾上（通常要一起更新），可以再单独取消
      if (changed && changed.checked && changed.dataset.done === '1') {
        let after = false;
        els.groupRewindList.querySelectorAll('input[type="checkbox"]').forEach(function (input) {
          if (input === changed) { after = true; return; }
          if (after && !input.disabled && !input.dataset.touched) input.checked = true;
        });
      }
      if (changed) changed.dataset.touched = '1';
      refreshGroupRewindDialog();
    });
    els.groupRewindDialog.addEventListener('close', function () {
      const choice = els.groupRewindDialog.returnValue;
      const taskId = els.groupRewindDialog.dataset.taskId;
      const picked = groupRewindPickedIds();
      if ((choice !== 'edit' && choice !== 'run') || !taskId || !picked.length) return;
      const note = els.modalErrorNote.value.trim();
      const updated = Workbench.store.rewindTaskGroup(taskId, picked, note);
      if (!updated) {
        showToast('当前步骤正在执行或等待审批，暂时不能从断点重新执行。', { undoable: false });
        return;
      }
      const step = Workbench.store.getGroupActiveItem(updated);
      const stepIndex = updated.groupItems.indexOf(step);
      const stepLabel = '第 ' + (stepIndex + 1) + ' 步「' + step.title + '」';
      const keptNums = [];
      updated.groupItems.forEach(function (item, i) { if (item.kept && i > stepIndex) keptNums.push(i + 1); });
      const keptText = keptNums.length ? '（沿用第 ' + keptNums.join('、') + ' 步）' : '';
      renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(updated);
        renderModalGroupSteps(updated);
      }
      if (choice === 'edit') {
        const modalOpen = S.modalTaskId === taskId && !els.taskModalBackdrop.hidden;
        if (modalOpen) selectTaskModalTab('edit', true);
        // 从步骤列表的「编辑」进来的：回退后直接打开这一步的编辑窗
        if (modalOpen && els.groupRewindDialog.dataset.openEditor === '1') {
          U.openGroupItemEditor(updated, stepIndex);
        }
        showToast('已回到' + stepLabel + keptText + '，改好后点「▶ 继续下一步」从这一步开始执行', { undoable: true });
        return;
      }
      showToast('已回到' + stepLabel + keptText + '，开始重新执行', { undoable: false });
      handleExecuteTask(taskId, {});
    });

    els.resolveErrorRetryBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const taskId = S.modalTaskId;
      const note = els.modalErrorNote.value.trim();
      const task = Workbench.store.getTaskById(taskId);
      if (!task || !task.errorReport || task.errorReport.status !== 'open') return;
      const failedRun = getLatestExecution(task);
      handleExecuteTask(taskId, {
        retryError: true,
        errorNote: note,
        resumeFolderName: failedRun && failedRun.status === 'failed' ? failedRun.folderName : '',
      });
    });
  }

  // 列出全部步骤：已完成的步骤可勾选是否重新执行，还没完成的步骤一定会执行（勾上且不可取消）。
  // presetItemId 预先勾选这一步和它后面的已完成步骤；openEditor 为 true 时，「先修改」会直接打开第一个重跑步骤的编辑窗。
  function openGroupRewindDialog(task, presetItemId, openEditor) {
    const latest = getLatestExecution(task);
    if ((latest && latest.status === 'running') || (task.approval && task.approval.status === 'pending')) {
      showToast('当前步骤正在执行或等待审批，暂时不能回到之前的步骤。', { undoable: false });
      return;
    }
    const items = task.groupItems || [];
    const presetIndex = items.findIndex(function (item) { return item.id === presetItemId; });
    els.groupRewindList.textContent = '';
    items.forEach(function (item, index) {
      const done = item.status === 'done';
      const label = document.createElement('label');
      label.className = 'group-rewind-option' + (done ? '' : ' is-locked');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = item.id;
      input.dataset.done = done ? '1' : '';
      input.checked = !done || (presetIndex >= 0 && index >= presetIndex);
      input.disabled = !done;
      const main = document.createElement('span');
      main.className = 'group-rewind-main';
      const title = document.createElement('span');
      title.className = 'group-rewind-title';
      title.textContent = (index + 1) + '. ' + item.title;
      const meta = document.createElement('span');
      meta.className = 'group-rewind-meta';
      const warn = document.createElement('span');
      warn.className = 'group-rewind-warn';
      warn.hidden = true;
      main.appendChild(title);
      main.appendChild(meta);
      main.appendChild(warn);
      label.appendChild(input);
      label.appendChild(main);
      els.groupRewindList.appendChild(label);
    });
    els.groupRewindDialog.dataset.taskId = task.id;
    els.groupRewindDialog.dataset.openEditor = openEditor ? '1' : '';
    els.groupRewindDialog.returnValue = '';
    refreshGroupRewindDialog();
    els.groupRewindDialog.showModal();
  }

  function groupRewindPickedIds() {
    return Array.from(els.groupRewindList.querySelectorAll('input[type="checkbox"]:checked'))
      .map(function (input) { return input.value; });
  }

  // 勾选变化后：更新每一步的说明、按钮可用状态，以及「保留的步骤用的是旧产出」提醒
  function refreshGroupRewindDialog() {
    const task = Workbench.store.getTaskById(els.groupRewindDialog.dataset.taskId);
    if (!task) return;
    const items = task.groupItems || [];
    const active = Workbench.store.getGroupActiveItem(task);
    const hasError = Boolean(task.errorReport && task.errorReport.status === 'open');
    const picked = groupRewindPickedIds();
    const pickedSet = new Set(picked);
    const firstIndex = items.findIndex(function (item) { return pickedSet.has(item.id); });
    const stale = picked.length ? Workbench.store.getGroupRewindStaleSteps(task, picked) : {};
    els.groupRewindList.querySelectorAll('.group-rewind-option').forEach(function (label) {
      const input = label.querySelector('input');
      const index = items.findIndex(function (item) { return item.id === input.value; });
      const item = items[index];
      const kept = input.dataset.done === '1' && !input.checked && firstIndex >= 0 && index > firstIndex;
      label.classList.toggle('is-checked', input.checked);
      label.classList.toggle('is-kept', kept);
      let stateText;
      if (input.dataset.done !== '1') {
        stateText = item === active ? (hasError ? '当前步骤（报错）· 会执行' : '当前步骤 · 会执行') : '还没执行 · 会执行';
      } else if (input.checked) {
        stateText = '已完成 · 重新执行';
      } else {
        stateText = kept ? '已完成 · 保留，执行时跳过' : '已完成 · 保持不变';
      }
      const member = item && item.assigneeId ? Workbench.store.getMemberById(item.assigneeId) : null;
      label.querySelector('.group-rewind-meta').textContent = stateText + (member ? ' · ' + member.name : '');
      const warn = label.querySelector('.group-rewind-warn');
      const sources = kept ? (stale[input.value] || []) : [];
      warn.hidden = !sources.length;
      warn.textContent = sources.length
        ? '⚠ 它用到了' + sources.map(function (id) {
          return '第 ' + (items.findIndex(function (s) { return s.id === id; }) + 1) + ' 步';
        }).join('、') + '的产出，保留的话仍是按旧版做的'
        : '';
    });
    els.groupRewindEditBtn.disabled = !picked.length;
    els.groupRewindRunBtn.disabled = !picked.length;
  }

  Object.assign(U, {
    bindModalEvents: bindModalEvents,
    closeTaskModal: closeTaskModal,
    openReexecuteModal: openReexecuteModal,
    openGroupRewindDialog: openGroupRewindDialog,
    openReworkModal: openReworkModal,
    openTaskModal: openTaskModal,
    refreshTaskModalHeaderAndLogs: refreshTaskModalHeaderAndLogs,
    renderModalTaskInfo: renderModalTaskInfo,
    selectTaskModalTab: selectTaskModalTab,
    setExecLogExpanded: setExecLogExpanded,
  });
})(window);

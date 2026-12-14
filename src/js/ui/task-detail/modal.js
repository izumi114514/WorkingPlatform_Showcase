// 任务详情弹窗：任务信息、AI 产出、审批、报错、打回重做、再次执行、验收确认。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自 core.js 的共享常量
  const expandedHistoryRounds = U.expandedHistoryRounds;

  let pendingReexecute = null;
  let pendingReworkTaskId = null;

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
        els.modalTaskLevelBadge.appendChild(U.createSubtaskIconSvg(13));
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

    const latestExec = U.getLatestExecution(task);
    if (latestExec && task.status !== Workbench.STATUS.TODO) {
      U.fillExecStatusPill(els.modalExecStatusPill, latestExec);
      els.modalExecStatusPill.hidden = false;
    } else {
      els.modalExecStatusPill.hidden = true;
    }

    if (task.status === Workbench.STATUS.ARCHIVED) {
      els.modalTimestamp.textContent = '归档于 ' + U.formatTime(task.archivedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.DONE) {
      els.modalTimestamp.textContent = '完成于 ' + U.formatTime(task.completedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.REVIEW) {
      els.modalTimestamp.textContent = '提交于 ' + U.formatTime(task.updatedAt);
    } else if (task.status === Workbench.STATUS.DELETED) {
      els.modalTimestamp.textContent = '删除于 ' + U.formatTime(task.deletedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.IN_PROGRESS && task.startedAt) {
      els.modalTimestamp.textContent = '开始于 ' + U.formatTime(task.startedAt);
    } else {
      els.modalTimestamp.textContent = '创建于 ' + U.formatTime(task.createdAt);
    }

    els.modalDeleteBtn.textContent =
      task.status === Workbench.STATUS.DELETED ? '彻底删除该任务' : '删除事项';

    U.renderModalTaskInfo(task);
    U.renderModalActionButtons(task);
    U.renderModalApproval(task);
    U.renderModalQuality(task);
    U.renderModalErrorReport(task);
    U.renderModalRework(task);
    U.renderModalAiOutput(task);
    U.renderModalExecLogs(task);
    U.renderModalHistoryTab(task);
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
    const previous = U.getLastSuccessfulExecution(task);
    const delivery = U.resolveRunDelivery(task, previous);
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
    els.modalApprovalNote.value = '';
    els.modalErrorNote.value = '';
    delete els.modalErrorNote.dataset.recordId;

    U.initTaskEdit(task);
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
      U.renderModalGroupSteps(task);
    }

    els.taskModalBackdrop.hidden = false;
    selectTaskModalTab(opts.focusError ? 'error' : opts.focusApproval ? 'approval' : 'info', true);
  }

  function closeTaskModal() {
    U.endTaskEdit();
    U.closeMoreActionsMenu(false);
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
      ? ('上次已于 ' + U.formatTimeWithSeconds(lastTime) + ' 成功完成（用时 ' + U.formatDuration(completedLog.durationMs) + '）')
      : (task.isGroup ? '尚无已完成的步骤' : '该任务已成功执行完成');
    els.reexecuteModalBackdrop.hidden = false;
  }

  function closeReexecuteModal() {
    pendingReexecute = null;
    els.reexecuteModalBackdrop.hidden = true;
  }

  function bindModalEvents() {
    U.bindMoreActionsMenu();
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
        U.showToast('任务状态已变化，请重新查看交付。', { undoable: false });
        return;
      }
      U.noteCardMove(task.id, { extra: '验收通过', undoable: true });
      closeTaskModal();
      U.renderAll();
      if (action === 'accept-sync') U.openProjectSync(task.id);
    });

    // ---------- 任务弹窗事件 ----------
    U.bindTaskEdit();

    // 弹窗 10：视频提示词素材多选器事件
    if (els.promptAssetModalCloseBtn) {
      els.promptAssetModalCloseBtn.addEventListener('click', U.closePromptAssetModal);
    }
    if (els.promptAssetCancelBtn) {
      els.promptAssetCancelBtn.addEventListener('click', U.closePromptAssetModal);
    }
    if (els.promptAssetModalBackdrop) {
      els.promptAssetModalBackdrop.addEventListener('click', function (e) {
        if (e.target === els.promptAssetModalBackdrop) U.closePromptAssetModal();
      });
    }
    if (els.promptAssetSearchInput) {
      els.promptAssetSearchInput.addEventListener('input', U.renderPromptAssetGroups);
    }
    if (els.promptAssetRefreshBtn) {
      els.promptAssetRefreshBtn.addEventListener('click', U.loadAndRenderPromptAssetGroups);
    }
    if (els.promptAssetClearAllBtn) {
      els.promptAssetClearAllBtn.addEventListener('click', function () {
        S.draftPromptAssets = [];
        U.renderPromptAssetGroups();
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
            U.toggleDraftPromptAsset({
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
        U.renderPromptAssetGroups();
        U.showToast('已导入 ' + added + ' 个本地提示词文件', { undoable: false });
      });
    }
    if (els.promptAssetConfirmBtn) {
      els.promptAssetConfirmBtn.addEventListener('click', function () {
        U.setPromptAssetsState(S.promptAssetPickerTarget, S.draftPromptAssets);
        U.renderPromptAssetsSection(S.promptAssetPickerTarget);
        U.closePromptAssetModal();
        U.showToast('已选定 ' + S.draftPromptAssets.length + ' 个提示词素材', { undoable: false });
      });
    }

    els.copyAiOutputBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      const text = els.modalAiOutputText.textContent || '';
      if (!text) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          U.showToast('已复制 AI 执行结果', { undoable: false });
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
          if (task) U.renderModalHistoryTab(task);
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

    if (els.modalSaveTemplateBtn) {
      els.modalSaveTemplateBtn.addEventListener('click', function () {
        if (!S.modalTaskId) return;
        U.openSaveTemplateModal(S.modalTaskId);
      });
    }

    els.modalDeleteBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const curTask = Workbench.store.getTaskById(S.modalTaskId);
      if (!curTask) return;
      if (curTask.status === Workbench.STATUS.DELETED) {
        U.openPurgeTaskModal(curTask.id);
        return;
      }
      U.handleMoveTask(curTask.id, Workbench.STATUS.DELETED);
    });

    els.moveRunningTaskBack.addEventListener('click', function () { U.closeRunningTaskMove(true); });
    els.moveRunningTaskConfirm.addEventListener('click', U.confirmRunningTaskMove);
    els.moveRunningTaskBackdrop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!els.moveRunningTaskBack.disabled) U.closeRunningTaskMove(true);
      } else if (e.key === 'Tab' && !els.moveRunningTaskBack.disabled) {
        e.preventDefault();
        const next = document.activeElement === els.moveRunningTaskBack ? els.moveRunningTaskConfirm : els.moveRunningTaskBack;
        next.focus();
      }
    });

    // 彻底删除任务二级确认弹窗事件
    els.purgeTaskCloseBtn.addEventListener('click', U.closePurgeTaskModal);
    els.purgeTaskCancelBtn.addEventListener('click', U.closePurgeTaskModal);
    els.purgeTaskNextBtn.addEventListener('click', function () {
      S.purgeConfirmStep = 2;
      U.renderPurgeStepUI();
    });
    els.purgeTaskBackBtn.addEventListener('click', function () {
      S.purgeConfirmStep = 1;
      U.renderPurgeStepUI();
    });
    els.purgeTaskConfirmBtn.addEventListener('click', U.executePermanentTaskPurge);

    // 已成功任务再次执行确认弹窗事件
    els.reexecuteCloseBtn.addEventListener('click', closeReexecuteModal);
    els.reexecuteCancelBtn.addEventListener('click', closeReexecuteModal);
    els.reexecuteConfirmBtn.addEventListener('click', function () {
      if (!pendingReexecute) return;
      const target = pendingReexecute;
      closeReexecuteModal();
      U.handleExecuteTask(target.taskId, target.options);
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
      U.handleExecuteTask(targetId, {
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
        U.handleRoundApproval(pending, 'approved', note);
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
          const latestLog = U.getLatestExecution(updated);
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
            U.renderAll();
            if (refreshedSub) refreshTaskModalHeaderAndLogs(refreshedSub);
            U.showToast('系统仅支持 M/S 两级，已拦截转派三级子任务并完结当前子任务', { undoable: false });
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
          U.renderAll();
          if (refreshedParent) refreshTaskModalHeaderAndLogs(refreshedParent);
          U.showToast(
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

        U.renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        U.showToast('已批准权限申请，正在派发 AI 员工继续执行...', { undoable: false });
        U.handleExecuteTask(taskId, Object.assign({}, updated.approval.reportRetry, {
          approvalBypass: true, approvalNote: note,
        }));
      }
    });

    els.rejectTaskBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const note = els.modalApprovalNote.value.trim();
      const pending = Workbench.store.getTaskById(S.modalTaskId);
      if (pending && pending.approval && pending.approval.extraToolRounds) {
        U.handleRoundApproval(pending, 'rejected', note);
        return;
      }
      const updated = Workbench.store.resolveTaskApproval(S.modalTaskId, 'rejected', note);
      if (updated) {
        U.renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        U.showToast('已驳回本次审批申请', { undoable: true });
      }
    });

    // 报错人工处理按钮
    els.resolveErrorManualBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const note = els.modalErrorNote.value.trim();
      const updated = Workbench.store.resolveTaskError(S.modalTaskId, 'resolved', note);
      if (updated) {
        U.renderAll();
        refreshTaskModalHeaderAndLogs(updated);
        U.showToast('已标记由人工接手处理', { undoable: true });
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
        U.showToast('当前步骤正在执行或等待审批，暂时不能从断点重新执行。', { undoable: false });
        return;
      }
      const step = Workbench.store.getGroupActiveItem(updated);
      const stepIndex = updated.groupItems.indexOf(step);
      const stepLabel = '第 ' + (stepIndex + 1) + ' 步「' + step.title + '」';
      const keptNums = [];
      updated.groupItems.forEach(function (item, i) { if (item.kept && i > stepIndex) keptNums.push(i + 1); });
      const keptText = keptNums.length ? '（沿用第 ' + keptNums.join('、') + ' 步）' : '';
      U.renderAll();
      if (S.modalTaskId === taskId && !els.taskModalBackdrop.hidden) {
        refreshTaskModalHeaderAndLogs(updated);
        U.renderModalGroupSteps(updated);
      }
      if (choice === 'edit') {
        const modalOpen = S.modalTaskId === taskId && !els.taskModalBackdrop.hidden;
        if (modalOpen) selectTaskModalTab('edit', true);
        // 从步骤列表的「编辑」进来的：回退后直接打开这一步的编辑窗
        if (modalOpen && els.groupRewindDialog.dataset.openEditor === '1') {
          U.openGroupItemEditor(updated, stepIndex);
        }
        U.showToast('已回到' + stepLabel + keptText + '，改好后点「▶ 继续下一步」从这一步开始执行', { undoable: true });
        return;
      }
      U.showToast('已回到' + stepLabel + keptText + '，开始重新执行', { undoable: false });
      U.handleExecuteTask(taskId, {});
    });

    els.resolveErrorRetryBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      const taskId = S.modalTaskId;
      const note = els.modalErrorNote.value.trim();
      const task = Workbench.store.getTaskById(taskId);
      if (!task || !task.errorReport || task.errorReport.status !== 'open') return;
      const failedRun = U.getLatestExecution(task);
      U.handleExecuteTask(taskId, {
        retryError: true,
        errorNote: note,
        resumeFolderName: failedRun && failedRun.status === 'failed' ? failedRun.folderName : '',
        qualityLogId: (Workbench.store.getQualityPendingLog(task) || {}).id || '',
      });
    });
  }

  // 列出全部步骤：已完成的步骤可勾选是否重新执行，还没完成的步骤一定会执行（勾上且不可取消）。
  // presetItemId 预先勾选这一步和它后面的已完成步骤；openEditor 为 true 时，「先修改」会直接打开第一个重跑步骤的编辑窗。
  function openGroupRewindDialog(task, presetItemId, openEditor) {
    const latest = U.getLatestExecution(task);
    if ((latest && latest.status === 'running') || (task.approval && task.approval.status === 'pending')) {
      U.showToast('当前步骤正在执行或等待审批，暂时不能回到之前的步骤。', { undoable: false });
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
    setAiOutputExpanded: setAiOutputExpanded,
    setTaskTabNotice: setTaskTabNotice,
    bindModalEvents: bindModalEvents,
    closeTaskModal: closeTaskModal,
    openReexecuteModal: openReexecuteModal,
    openGroupRewindDialog: openGroupRewindDialog,
    openReworkModal: openReworkModal,
    openTaskModal: openTaskModal,
    refreshTaskModalHeaderAndLogs: refreshTaskModalHeaderAndLogs,
    selectTaskModalTab: selectTaskModalTab,
    setExecLogExpanded: setExecLogExpanded,
  });
})(window);

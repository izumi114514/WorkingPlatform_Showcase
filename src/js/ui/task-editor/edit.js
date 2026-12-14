// 任务详情里的编辑表单：普通任务的全部字段，任务组的名称。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  let modalPriority = 'normal';
  let editSession = null;

  function readTaskEditFields(quiet) {
    const schRes = U.readScheduleFromControls('modal', quiet);
    if (!schRes.ok) return null;
    const noteBinding = typeof U.readTaskNoteBinding === 'function'
      ? U.readTaskNoteBinding('modal')
      : { note: els.modalNoteInput.value, noteMode: 'manual', promptTemplateFile: '' };
    return {
      title: els.modalTitleInput.value.trim(),
      note: noteBinding.note,
      noteMode: noteBinding.noteMode,
      promptTemplateFile: noteBinding.promptTemplateFile,
      taskLevel: S.modalTaskLevel,
      parentTaskId: (S.modalTaskLevel === 'sub' && els.modalParentTaskSelect && els.modalParentTaskSelect.value) || null,
      priority: modalPriority,
      categoryId: els.modalCategorySelect.value || null,
      audioOutputMode: U.readAudioOutputMode('modal'),
      remotionMode: U.readRemotionMode('modal'),
      reasoningEffort: els.modalReasoningEffortSelect ? els.modalReasoningEffortSelect.value : '',
      deliveryContract: U.readDeliveryContractFields(els.modalDeliveryContract),
      qualityCheck: U.readQualityCheckFields(els.modalQualityCheck),
      ...Workbench.taskInputs.fields('modal'),
      videoPromptAssets: S.modalPromptAssets.slice(),
      assigneeId: els.modalAssigneeSelect.value || null,
      schedule: schRes.schedule,
    };
  }

  function fillTaskEdit(task) {
    modalPriority = task.priority || 'normal';
    S.modalTaskLevel = task.taskLevel === 'sub' ? 'sub' : 'main';
    els.modalTitleError.hidden = true;
    els.modalTitleInput.classList.remove('input-invalid');
    els.modalTitleInput.value = task.title;
    if (typeof U.loadTaskNoteBinding === 'function') U.loadTaskNoteBinding('modal', task);
    else els.modalNoteInput.value = task.note || '';
    U.setChipGroupActive(els.modalPriorityPicker, 'priority', modalPriority);
    U.populateParentTaskSelect(els.modalParentTaskSelect, task.parentTaskId || '', task.id);
    U.syncTaskLevelControls('modal');

    U.populateCategorySelect(els.modalCategorySelect, task.categoryId || '', '未选择类别');
    U.syncAudioOutputModeRow('modal', task.audioOutputMode || 'separate');
    U.syncRemotionModeRow('modal', task.remotionMode || 'template');
    U.populateTaskReasoningSelect(els.modalReasoningEffortSelect, task.assigneeId, task.reasoningEffort || '');
    U.renderDeliveryContractFields(els.modalDeliveryContract, task.deliveryContract || null);
    Workbench.taskInputs.load('modal', task);
    U.populateAssigneeSelect(els.modalAssigneeSelect, task.assigneeId || '');
    U.renderQualityCheckFields(els.modalQualityCheck, task.qualityCheck || null, { assignee: els.modalAssigneeSelect, contract: els.modalDeliveryContract });
    S.modalPromptAssets = Array.isArray(task.videoPromptAssets)
      ? task.videoPromptAssets.map(function (a) { return Object.assign({}, a); })
      : [];
    U.renderPromptAssetsSection('modal');
    els.modalScheduleRecurCheck.closest('.schedule-panel').hidden = Boolean(task.sourceTemplateId || task.cycleClosed);
    U.applyScheduleToControls('modal', task.schedule || null);
  }

  function initTaskEdit(task) {
    endTaskEdit();
    if (task.isGroup) {
      editSession = U.openModalGroupTitle(task);
      return;
    }
    fillTaskEdit(task);
    editSession = U.openEditSession({
      kind: 'task', id: task.id, root: els.modalEditForm, read: readTaskEditFields, fill: fillTaskEdit,
    });
  }

  function endTaskEdit() {
    if (editSession) editSession.close();
    editSession = null;
  }

  function bindTaskEdit() {
    els.modalTitleInput.addEventListener('input', function () {
      if (els.modalTitleInput.value.trim()) {
        els.modalTitleError.hidden = true;
        els.modalTitleInput.classList.remove('input-invalid');
      }
    });

    els.modalPriorityPicker.querySelectorAll('.priority-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        modalPriority = chip.dataset.priority || 'normal';
        U.setChipGroupActive(els.modalPriorityPicker, 'priority', modalPriority);
      });
    });

    if (els.modalTaskLevelPicker) {
      els.modalTaskLevelPicker.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          S.modalTaskLevel = btn.dataset.taskLevel === 'sub' ? 'sub' : 'main';
          U.syncTaskLevelControls('modal');
        });
      });
    }

    els.modalAssigneeSelect.addEventListener('change', function () {
      U.renderPromptAssetsSection('modal');
      U.populateTaskReasoningSelect(els.modalReasoningEffortSelect, els.modalAssigneeSelect.value, els.modalReasoningEffortSelect.value);
    });
    els.modalCategorySelect.addEventListener('change', function () {
      U.syncAudioOutputModeRow('modal');
      U.syncRemotionModeRow('modal');
      U.renderPromptAssetsSection('modal');
    });
    if (els.modalSelectPromptAssetsBtn) {
      els.modalSelectPromptAssetsBtn.addEventListener('click', function () {
        U.openPromptAssetModal('modal');
      });
    }
    if (els.modalClearPromptAssetsBtn) {
      els.modalClearPromptAssetsBtn.addEventListener('click', function () {
        S.modalPromptAssets = [];
        U.renderPromptAssetsSection('modal');
      });
    }

    els.modalEditForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!S.modalTaskId) return;
      if (!editSession) {
        U.showToast('任务已删除，恢复后才能修改。', { undoable: false });
        return;
      }
      if (!els.modalTitleInput.value.trim()) {
        els.modalTitleError.textContent = '请输入事项标题';
        els.modalTitleError.hidden = false;
        els.modalTitleInput.classList.add('input-invalid');
        els.modalTitleInput.focus();
        return;
      }
      const result = await editSession.submit();
      if (!result) return;
      U.closeTaskModal();
      U.renderAll();
      U.showToast(result.changed ? '已保存事项修改' : '没有新的修改', { undoable: result.changed });
    });
  }

  Object.assign(U, {
    initTaskEdit: initTaskEdit,
    bindTaskEdit: bindTaskEdit,
    endTaskEdit: endTaskEdit,
  });
})(window);

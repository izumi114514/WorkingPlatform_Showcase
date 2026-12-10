// 任务组编辑器：组内步骤的添加、排序、引用设置与保存。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function applyScheduleToControls() { return U.applyScheduleToControls.apply(this, arguments); }
  function closeTemplatePickerModal() { return U.closeTemplatePickerModal.apply(this, arguments); }
  function getLatestExecution() { return U.getLatestExecution.apply(this, arguments); }
  function openCreateEntryModal() { return U.openCreateEntryModal.apply(this, arguments); }
  function openTaskModal() { return U.openTaskModal.apply(this, arguments); }
  function openTemplateManager() { return U.openTemplateManager.apply(this, arguments); }
  function openTemplatePickerModal() { return U.openTemplatePickerModal.apply(this, arguments); }
  function populateAssigneeSelect() { return U.populateAssigneeSelect.apply(this, arguments); }
  function populateCategorySelect() { return U.populateCategorySelect.apply(this, arguments); }
  function populateParentTaskSelect() { return U.populateParentTaskSelect.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function renderPromptAssetsSection() { return U.renderPromptAssetsSection.apply(this, arguments); }
  function selectTaskModalTab() { return U.selectTaskModalTab.apply(this, arguments); }
  function setChipGroupActive() { return U.setChipGroupActive.apply(this, arguments); }
  function openStepResultFolder() { return U.openStepResultFolder.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function syncAudioOutputModeRow() { return U.syncAudioOutputModeRow.apply(this, arguments); }
  function syncRemotionModeRow() { return U.syncRemotionModeRow.apply(this, arguments); }
  function syncTaskLevelControls() { return U.syncTaskLevelControls.apply(this, arguments); }

  // -------------------- 任务组编辑器 --------------------

  S.groupDraft = { title: '', items: [], editingTaskId: null };
  S.groupItemEditIndex = -1;   // -1 表示新增，>=0 表示编辑第几项
  S.creatingGroupItem = false;
  let groupDragIndex = -1;   // task | group-item
  S.groupItemReturnTo = 'editor';  // editor | modal：编辑完回到哪个界面

  function addGroupItemFromTemplate(tpl) {
    S.groupDraft.items.push({
      id: 'gitem_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: tpl.title || tpl.name,
      note: tpl.note || '',
      noteMode: tpl.noteMode === 'template' && tpl.promptTemplateFile ? 'template' : 'manual',
      promptTemplateFile: tpl.noteMode === 'template' ? (tpl.promptTemplateFile || '') : '',
      priority: tpl.priority || 'normal',
      categoryId: tpl.categoryId || null,
      assigneeId: tpl.assigneeId || null,
      inputs: tpl.inputs || [],
      videoPromptAssets: Array.isArray(tpl.videoPromptAssets) ? tpl.videoPromptAssets : [],
      audioOutputMode: tpl.audioOutputMode || 'separate',
      remotionMode: tpl.remotionMode || '',
      reasoningEffort: tpl.reasoningEffort || '',
      deliveryContract: tpl.deliveryContract || null,
      groupRefMode: S.groupDraft.items.length ? 'previous' : 'none',
      status: 'pending',
      logId: null,
    });
    closeTemplatePickerModal();
    if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = false;
    renderGroupItems();
  }

  function renderGroupRefOptions(item) {
    if (!els.groupRefList) return;
    els.groupRefList.textContent = '';
    const items = S.groupDraft.items || [];
    const steps = S.groupItemEditIndex >= 0 ? items.slice(0, S.groupItemEditIndex) : items.slice();
    const mode = item ? item.groupRefMode : (steps.length ? 'previous' : 'none');
    els.groupRefMode.value = mode || 'none';
    els.groupRefList.hidden = els.groupRefMode.value !== 'selected';
    if (!steps.length) {
      const empty = document.createElement('span');
      empty.className = 'helper-text';
      empty.textContent = '本组还没有更早的步骤可引用';
      els.groupRefList.appendChild(empty);
      return;
    }
    const selected = item && Array.isArray(item.groupRefs) ? item.groupRefs : [];
    steps.forEach(function (step, idx) {
      const label = document.createElement('label');
      label.className = 'group-ref-option' + (selected.indexOf(step.id) >= 0 ? ' is-checked' : '');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = step.id;
      input.checked = selected.indexOf(step.id) >= 0;
      input.addEventListener('change', function () {
        label.classList.toggle('is-checked', input.checked);
      });
      label.appendChild(input);
      label.appendChild(document.createTextNode((idx + 1) + '. ' + step.title));
      els.groupRefList.appendChild(label);
    });
  }

  function collectGroupRefs() {
    if (!els.groupRefList || els.groupRefMode.value !== 'selected') return [];
    return Array.prototype.slice.call(els.groupRefList.querySelectorAll('input[type="checkbox"]'))
      .filter(function (input) { return input.checked; })
      .map(function (input) { return input.value; });
  }

  function groupInputSummary(item, items) {
    if (item.groupRefMode === 'none') return '不接力';
    if (item.groupRefMode !== 'selected') return items[0] === item ? '首步无需接力' : '继承上一步';
    const names = item.groupRefs.map(function (id) {
      const source = items.find(function (step) { return step.id === id; });
      return source ? source.title : '来源已移除';
    });
    return names.length ? '引用 ' + names.join('、') : '待选择前序步骤';
  }

  function renderGroupTemplatePicker() {
    const list = els.groupTemplateList;
    if (!list) return;
    list.textContent = '';
    const templates = Workbench.store.getGroupTemplates();
    if (!templates.length) {
      const empty = document.createElement('div');
      empty.className = 'group-items-empty';
      empty.textContent = '还没有模板组。先在任务组编辑器里点「💾 存为模板组」。';
      list.appendChild(empty);
      return;
    }
    templates.forEach(function (tpl) {
      const row = document.createElement('div');
      row.className = 'group-item-row';

      const main = document.createElement('div');
      main.className = 'group-item-main';
      const titleEl = document.createElement('div');
      titleEl.className = 'group-item-title';
      titleEl.textContent = tpl.name;
      main.appendChild(titleEl);
      const metaEl = document.createElement('div');
      metaEl.className = 'group-item-meta';
      metaEl.textContent = tpl.items.length + ' 个步骤 · ' +
        tpl.items.map(function (item) { return item.title; }).join(' / ').slice(0, 60);
      main.appendChild(metaEl);
      row.appendChild(main);

      const actions = document.createElement('div');
      actions.className = 'group-item-actions';

      const existing = S.groupTemplateFrom === 'editor' && S.groupDraft.editingTaskId &&
        Workbench.store.getTaskById(S.groupDraft.editingTaskId);
      function useTemplate(editingTaskId) {
        const materialized = Workbench.store.materializeGroupTemplate(tpl);
        if (!materialized) return;
        if (els.groupTemplateBackdrop) els.groupTemplateBackdrop.hidden = true;
        // 先按新建 / 编辑打开编辑器（标题、按钮文字随之设好），再换成模板里的内容
        openGroupEditor(editingTaskId ? Workbench.store.getTaskById(editingTaskId) : null);
        S.groupDraft.title = materialized.title;
        S.groupDraft.items = materialized.items;
        if (els.groupTitleInput) els.groupTitleInput.value = materialized.title;
        if (els.groupAutoWorkflowInput) els.groupAutoWorkflowInput.checked = Boolean(materialized.autoWorkflow);
        renderGroupItems();
        showToast('已套用模板组「' + tpl.name + '」', { undoable: false });
      }
      if (canApplyGroupTemplate(existing)) {
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-secondary btn-sm';
        applyBtn.textContent = '套用到当前组';
        applyBtn.addEventListener('click', function () { useTemplate(existing.id); });
        actions.appendChild(applyBtn);
      }
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn btn-primary btn-sm';
      useBtn.textContent = existing ? '另建新组' : '用这个新建';
      useBtn.addEventListener('click', function () { useTemplate(null); });
      actions.appendChild(useBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary btn-sm';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', function () {
        Workbench.store.deleteGroupTemplate(tpl.id);
        renderGroupTemplatePicker();
      });
      actions.appendChild(delBtn);

      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  // 还没开始执行的待做任务组，才能把模板组内容套用进去
  function canApplyGroupTemplate(task) {
    return Boolean(task && task.isGroup && !task.executionLogs.length && task.status === Workbench.STATUS.TODO);
  }

  // 打开模板组选择：from = 'entry'（新建入口）或 'editor'（编辑已有任务组时套用）
  function openGroupTemplatePicker(from) {
    S.groupTemplateFrom = from === 'editor' ? 'editor' : 'entry';
    const fromEditor = S.groupTemplateFrom === 'editor';
    if (!fromEditor) S.groupDraft = { title: '', items: [], editingTaskId: null };
    if (els.groupTemplateHeading) els.groupTemplateHeading.textContent = fromEditor ? '套用模板组' : '从模板组新建';
    if (els.groupTemplateBackBtn) els.groupTemplateBackBtn.hidden = fromEditor;
    if (els.groupTemplateHelp) {
      els.groupTemplateHelp.textContent = fromEditor
        ? '「套用到当前组」会替换这个任务组的步骤；「另建新组」会打开一份新的任务组草稿。'
        : '选一个模板组，会打开一份新的任务组草稿，确认新建后才生成组卡。';
    }
    renderGroupTemplatePicker();
    if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = true;
    if (els.groupTemplateBackdrop) els.groupTemplateBackdrop.hidden = false;
  }

  function closeGroupTemplatePicker() {
    if (els.groupTemplateBackdrop) els.groupTemplateBackdrop.hidden = true;
    if (S.groupTemplateFrom === 'editor' && els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = false;
  }

  function groupItemSummary(item) {    const parts = [];
    const member = item.assigneeId
      ? Workbench.store.getMembers().find(function (m) { return m.id === item.assigneeId; })
      : null;
    parts.push(member ? member.name : '未指派');
    const category = item.categoryId
      ? Workbench.store.getCategories().find(function (c) { return c.id === item.categoryId; })
      : null;
    if (category) parts.push(category.name);
    const priorityMeta = Workbench.PRIORITY_META[item.priority] || {};
    parts.push(priorityMeta.label || '普通');
    return parts.join(' · ');
  }

  function openGroupEditor(task, template) {
    const items = template ? template.items : (task && task.groupItems);
    S.groupDraft = {
      title: template ? template.name : (task ? task.title : ''),
      items: (items || []).map(function (item) { return Object.assign({}, item); }),
      editingTaskId: task ? task.id : null,
      editingTemplateId: template ? template.id : null,
    };
    if (els.groupAutoWorkflowInput) {
      els.groupAutoWorkflowInput.checked = Boolean(template ? template.autoWorkflow : (task && task.autoWorkflow));
    }
    if (els.groupTitleInput) els.groupTitleInput.value = S.groupDraft.title;
    if (els.groupEditorHeading) {
      els.groupEditorHeading.textContent = template ? '编辑模板组' : (task ? '编辑任务组' : '新建任务组');
    }
    if (els.groupEditorSaveBtn) {
      els.groupEditorSaveBtn.textContent = template ? '保存模板修改' : (task ? '保存修改' : '确认新建');
    }
    els.groupTitleLabel.textContent = template ? '模板组名称' : '任务组名称';
    els.groupEditorHelp.hidden = Boolean(template);
    els.groupUseTemplateBtn.hidden = Boolean(template) || !canApplyGroupTemplate(task);
    els.groupSaveTemplateBtn.hidden = Boolean(template);
    if (els.groupTitleError) els.groupTitleError.hidden = true;
    if (els.groupTitleInput) els.groupTitleInput.classList.remove('input-invalid');
    renderGroupItems();
    if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = false;
    if (els.groupTitleInput) els.groupTitleInput.focus();
  }

  function closeGroupEditor() {
    if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = true;
    S.creatingGroupItem = false;
    S.groupItemEditIndex = -1;
    groupDragIndex = -1;
    if (S.groupDraft.editingTemplateId) openTemplateManager();
  }

  function renderGroupItems() {
    const list = els.groupItemsList;
    if (!list) return;
    list.textContent = '';
    if (els.groupItemsCount) {
      els.groupItemsCount.textContent = S.groupDraft.items.length + ' 个步骤';
    }
    if (!S.groupDraft.items.length) {
      const empty = document.createElement('div');
      empty.className = 'group-items-empty';
      empty.textContent = '还没有任务，点下面的「＋ 添加任务」开始编排';
      list.appendChild(empty);
      return;
    }
    S.groupDraft.items.forEach(function (item, index) {
      const row = document.createElement('div');
      row.className = 'group-item-row';
      const locked = item.status === 'done';
      row.draggable = !locked;
      row.dataset.index = String(index);

      const badge = document.createElement('span');
      badge.className = 'group-item-index';
      badge.textContent = String(index + 1);
      row.appendChild(badge);

      const main = document.createElement('div');
      main.className = 'group-item-main';
      const titleEl = document.createElement('div');
      titleEl.className = 'group-item-title';
      titleEl.textContent = item.title;
      main.appendChild(titleEl);
      const metaEl = document.createElement('div');
      metaEl.className = 'group-item-meta';
      metaEl.textContent = groupItemSummary(item) + ' · ' + groupInputSummary(item, S.groupDraft.items);
      main.appendChild(metaEl);
      row.appendChild(main);

      const actions = document.createElement('div');
      actions.className = 'group-item-actions';
      if (item.status === 'done' && S.groupDraft.editingTaskId && Workbench.store.getGroupStepFolder) {
        const editingTask = Workbench.store.getTaskById(S.groupDraft.editingTaskId);
        const stepFolder = editingTask ? Workbench.store.getGroupStepFolder(editingTask, item.id) : null;
        if (stepFolder) {
          const viewBtn = document.createElement('button');
          viewBtn.type = 'button';
          viewBtn.className = 'btn btn-secondary btn-sm';
          viewBtn.textContent = '📂 查看本步结果';
          viewBtn.title = '打开第 ' + (index + 1) + ' 步产出文件夹';
          viewBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            openStepResultFolder(stepFolder);
          });
          actions.appendChild(viewBtn);
        }
      }
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = '编辑';
      editBtn.disabled = locked;
      editBtn.addEventListener('click', function () {
        S.groupItemEditIndex = index;
        S.creatingGroupItem = true;
        if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = true;
        openCreateTaskModal(item, 'group', 'group-item');
      });
      actions.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary btn-sm';
      delBtn.textContent = '移除';
      delBtn.disabled = locked;
      delBtn.addEventListener('click', function () {
        S.groupDraft.items.splice(index, 1);
        renderGroupItems();
      });
      actions.appendChild(delBtn);
      row.appendChild(actions);

      row.addEventListener('dragstart', function (event) {
        if (locked) return;
        groupDragIndex = index;
        row.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          try { event.dataTransfer.setData('text/plain', String(index)); } catch (err) { /* ignore */ }
        }
      });
      row.addEventListener('dragend', function () {
        groupDragIndex = -1;
        row.classList.remove('is-dragging');
        list.querySelectorAll('.group-item-row').forEach(function (node) {
          node.classList.remove('drop-target');
        });
      });
      row.addEventListener('dragover', function (event) {
        event.preventDefault();
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', function () { row.classList.remove('drop-target'); });
      row.addEventListener('drop', function (event) {
        event.preventDefault();
        row.classList.remove('drop-target');
        const dragged = S.groupDraft.items[groupDragIndex];
        if (locked || !dragged || groupDragIndex === index || dragged.status === 'done') return;
        const moved = S.groupDraft.items.splice(groupDragIndex, 1)[0];
        S.groupDraft.items.splice(index, 0, moved);
        groupDragIndex = -1;
        renderGroupItems();
      });

      list.appendChild(row);
    });
  }

  function saveGroupDraft() {
    const templateId = S.groupDraft.editingTemplateId;
    const title = (els.groupTitleInput ? els.groupTitleInput.value : '').trim();
    if (!title) {
      if (els.groupTitleError) {
        els.groupTitleError.textContent = templateId ? '请输入模板组名称' : '请输入任务组名称';
        els.groupTitleError.hidden = false;
      }
      if (els.groupTitleInput) els.groupTitleInput.classList.add('input-invalid');
      return;
    }
    if (!S.groupDraft.items.length) {
      showToast('请至少添加一个组内任务', { undoable: false });
      return;
    }
    let saved;
    try {
      const payload = {
        title: title, items: S.groupDraft.items,
        autoWorkflow: Boolean(els.groupAutoWorkflowInput && els.groupAutoWorkflowInput.checked),
      };
      if (templateId) {
        saved = Workbench.store.saveGroupTemplate(payload, templateId);
        if (!saved) {
          showToast('该模板组已被删除', { undoable: false });
          closeGroupEditor();
          return;
        }
      } else {
        saved = S.groupDraft.editingTaskId
          ? Workbench.store.updateTaskGroup(S.groupDraft.editingTaskId, payload)
          : Workbench.store.createTaskGroup(payload);
      }
    } catch (err) {
      showToast(err.message, { undoable: false });
      return;
    }
    if (!saved) return;
    closeGroupEditor();
    if (templateId) {
      showToast('已保存模板组「' + title + '」的修改', { undoable: false });
      return;
    }
    renderAll();
    showToast(
      (S.groupDraft.editingTaskId ? '已保存任务组「' : '已新建任务组「') + title + '」（' + S.groupDraft.items.length + ' 个步骤）',
      { undoable: true }
    );
  }

  // 打开任务组某一步的编辑窗，改完回到任务详情
  function openGroupItemEditor(task, index) {
    const items = task.groupItems || [];
    if (!items[index]) return;
    S.groupDraft = {
      title: task.title,
      items: items.map(function (x) { return Object.assign({}, x); }),
      editingTaskId: task.id,
    };
    S.groupItemEditIndex = index;
    S.creatingGroupItem = true;
    S.groupItemReturnTo = 'modal';
    els.taskModalBackdrop.hidden = true;
    openCreateTaskModal(items[index], 'group', 'group-item');
  }

  function renderModalGroupSteps(task) {
    const list = els.modalGroupStepsList;
    if (!list) return;
    list.textContent = '';
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    if (els.modalGroupStepsCount) els.modalGroupStepsCount.textContent = items.length + ' 步';
    if (els.modalGroupAutoWorkflowInput) els.modalGroupAutoWorkflowInput.checked = Boolean(task.autoWorkflow);
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'group-items-empty';
      empty.textContent = '这个任务组还没有步骤';
      list.appendChild(empty);
      return;
    }
    const active = Workbench.store.getGroupActiveItem(task);
    const latest = getLatestExecution(task);
    const locked = (latest && latest.status === 'running') || (task.approval && task.approval.status === 'pending');
    items.forEach(function (item, index) {
      const row = document.createElement('div');
      row.className = 'group-item-row';

      const badge = document.createElement('span');
      badge.className = 'group-item-index';
      badge.textContent = String(index + 1);
      row.appendChild(badge);

      const main = document.createElement('div');
      main.className = 'group-item-main';
      const titleEl = document.createElement('div');
      titleEl.className = 'group-item-title';
      titleEl.textContent = item.title;
      main.appendChild(titleEl);
      const metaEl = document.createElement('div');
      metaEl.className = 'group-item-meta';
      const stateText = item.status === 'done' ? (item.kept ? '已完成 · 本次沿用' : '已完成') : (item === active ? '当前步骤' : '待执行');
      metaEl.textContent = stateText + ' · ' + groupItemSummary(item) + ' · ' + groupInputSummary(item, items);
      main.appendChild(metaEl);
      row.appendChild(main);

      const actions = document.createElement('div');
      actions.className = 'group-item-actions';
      if (item.status === 'done' && Workbench.store.getGroupStepFolder) {
        const stepFolder = Workbench.store.getGroupStepFolder(task, item.id);
        if (stepFolder) {
          const viewBtn = document.createElement('button');
          viewBtn.type = 'button';
          viewBtn.className = 'btn btn-secondary btn-sm';
          viewBtn.textContent = '📂 查看本步结果';
          viewBtn.title = '打开第 ' + (index + 1) + ' 步产出文件夹';
          viewBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            openStepResultFolder(stepFolder);
          });
          actions.appendChild(viewBtn);
        }
      }
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = '编辑';
      editBtn.disabled = Boolean(locked);
      if (item.status === 'done') editBtn.title = '这一步已完成，要先选它重新执行才能修改（后面已完成的步骤可以选择保留）';
      editBtn.addEventListener('click', function () {
        // 已完成的步骤不能直接改：先确认回到这一步，回退后再打开编辑
        if (item.status === 'done') {
          U.openGroupRewindDialog(task, item.id, true);
          return;
        }
        openGroupItemEditor(task, index);
      });
      actions.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary btn-sm';
      delBtn.textContent = '移除';
      delBtn.disabled = Boolean(locked);
      delBtn.addEventListener('click', function () {
        if (items.length <= 1) {
          showToast('任务组至少保留一个步骤', { undoable: false });
          return;
        }
        const nextItems = items.filter(function (x, i) { return i !== index; });
        let updated;
        try {
          updated = Workbench.store.updateTaskGroup(task.id, { title: task.title, items: nextItems });
        } catch (err) {
          showToast(err && err.message ? err.message : '移除失败', { undoable: false });
          return;
        }
        if (!updated) return;
        renderAll();
        openTaskModal(updated.id);
        selectTaskModalTab('edit', false);
        showToast('已移除组内步骤：' + item.title, { undoable: true });
      });
      actions.appendChild(delBtn);
      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  function openCreateTaskModal(templateData, backTarget, mode) {
    const tpl = templateData && typeof templateData === 'object' ? templateData : null;
    S.editingTemplateId = null;
    S.createModalBackTarget = backTarget === 'template' ? 'template' : 'entry';

    if (els.createModalHeading) {
      els.createModalHeading.textContent = tpl
        ? ('从模板新建：' + (tpl.name || tpl.title || '待做事项'))
        : '手动新建待做事项';
    }
    if (els.createModalSubmitBtn) {
      els.createModalSubmitBtn.textContent = '确认新建';
    }

    if (mode === 'group-item') {
      S.createModalBackTarget = 'group';
      if (els.createModalHeading) {
        els.createModalHeading.textContent = S.groupItemEditIndex >= 0 ? '编辑组内任务' : '添加到任务组';
      }
      if (els.createModalSubmitBtn) {
        els.createModalSubmitBtn.textContent = S.groupItemEditIndex >= 0 ? '保存修改' : '加入任务组';
      }
      if (els.groupRefRow) els.groupRefRow.hidden = false;
      const editingItem = S.groupItemEditIndex >= 0 ? S.groupDraft.items[S.groupItemEditIndex] : null;
      renderGroupRefOptions(editingItem);
    } else if (els.groupRefRow) {
      els.groupRefRow.hidden = true;
    }
    if (els.createTemplateNameGroup) {
      els.createTemplateNameGroup.hidden = true;
    }
    if (els.createModalBackBtn) {
      els.createModalBackBtn.hidden = false;
    }

    els.newTaskTitle.value = tpl ? (tpl.title || tpl.name || '') : '';
    if (typeof U.loadTaskNoteBinding === 'function') U.loadTaskNoteBinding('create', tpl);
    else els.newTaskNote.value = tpl ? (tpl.note || '') : '';
    els.newTaskError.hidden = true;
    els.newTaskTitle.classList.remove('input-invalid');
    S.createPriority = (tpl && Workbench.PRIORITY_META[tpl.priority]) ? tpl.priority : 'normal';
    S.createTaskLevel = (tpl && tpl.taskLevel === 'sub') ? 'sub' : 'main';
    S.createPromptAssets = (tpl && Array.isArray(tpl.videoPromptAssets))
      ? tpl.videoPromptAssets.map(function (a) { return Object.assign({}, a); })
      : [];
    setChipGroupActive(els.createPriorityPicker, 'priority', S.createPriority);
    populateParentTaskSelect(els.newTaskParentTask, (tpl && tpl.parentTaskId) || '', null);
    syncTaskLevelControls('create');
    populateCategorySelect(els.newTaskCategory, (tpl && tpl.categoryId) || '', '未选择类别');
    syncAudioOutputModeRow('create', (tpl && tpl.audioOutputMode) || 'separate');
    syncRemotionModeRow('create', (tpl && tpl.remotionMode) || 'template');
    U.populateTaskReasoningSelect(els.newTaskReasoningEffort, (tpl && tpl.assigneeId) || '', (tpl && tpl.reasoningEffort) || '');
    U.renderDeliveryContractFields(els.newTaskDeliveryContract, (tpl && tpl.deliveryContract) || null);
    Workbench.taskInputs.load('create', tpl);
    populateAssigneeSelect(els.newTaskAssignee, (tpl && tpl.assigneeId) || '');
    renderPromptAssetsSection('create');
    applyScheduleToControls('create', tpl ? tpl.schedule : null);
    els.createTaskModalBackdrop.hidden = false;
    els.newTaskTitle.focus();
  }

  function closeCreateTaskModal() {
    const returningToManager = S.editingTemplateId && S.createModalBackTarget === 'manager';
    S.editingTemplateId = null;
    els.createTaskModalBackdrop.hidden = true;
    if (returningToManager) {
      openTemplateManager();
      return;
    }
    // 从任务详情进入的步骤编辑：取消后回到任务详情
    if (S.creatingGroupItem && S.groupItemReturnTo === 'modal') {
      S.creatingGroupItem = false;
      S.groupItemEditIndex = -1;
      S.groupItemReturnTo = 'editor';
      const backTask = S.groupDraft.editingTaskId ? Workbench.store.getTaskById(S.groupDraft.editingTaskId) : null;
      if (backTask) {
        openTaskModal(backTask.id);
        selectTaskModalTab('edit', false);
      }
    } else if (S.creatingGroupItem) {
      S.creatingGroupItem = false;
      S.groupItemEditIndex = -1;
      els.groupEditorBackdrop.hidden = false;
      renderGroupItems();
    }
  }

  function bindGroupEvents() {
    if (els.modalGroupAutoWorkflowInput) {
      els.modalGroupAutoWorkflowInput.addEventListener('change', function () {
        const updated = Workbench.store.setTaskGroupAutoWorkflow(S.modalTaskId, els.modalGroupAutoWorkflowInput.checked);
        if (!updated) return;
        renderAll();
        openTaskModal(updated.id);
        selectTaskModalTab('edit', false);
        showToast(updated.autoWorkflow ? '已开启自动工作流：一步完成后自动执行下一步' : '已改为手动推进：每步完成后等你点「继续下一步」',
          { undoable: true });
      });
    }

    // 任务组编辑器事件
    if (els.modalGroupTitleSaveBtn) {
      els.modalGroupTitleSaveBtn.addEventListener('click', function () {
        const task = Workbench.store.getTaskById(S.modalTaskId);
        if (!task || !task.isGroup) return;
        const title = (els.modalGroupTitleInput ? els.modalGroupTitleInput.value : '').trim();
        if (!title) {
          if (els.modalGroupTitleError) {
            els.modalGroupTitleError.textContent = '任务组名称不能为空';
            els.modalGroupTitleError.hidden = false;
          }
          if (els.modalGroupTitleInput) els.modalGroupTitleInput.classList.add('input-invalid');
          return;
        }
        const updated = Workbench.store.updateTaskGroup(task.id, { title: title, items: task.groupItems });
        if (!updated) return;
        renderAll();
        openTaskModal(updated.id);
        selectTaskModalTab('edit', false);
        showToast('任务组名称已更新', { undoable: true });
      });
    }
    if (els.groupSaveTemplateBtn) {
      els.groupSaveTemplateBtn.addEventListener('click', function () {
        const name = (els.groupTitleInput ? els.groupTitleInput.value : '').trim() || (S.groupDraft && S.groupDraft.title) || '';
        if (!name) {
          showToast('请先填写任务组名称，再存为模板组', { undoable: false });
          return;
        }
        const items = (S.groupDraft && Array.isArray(S.groupDraft.items)) ? S.groupDraft.items : [];
        if (!items.length) {
          showToast('任务组还没有步骤，无法存为模板组', { undoable: false });
          return;
        }
        let saved;
        try {
          saved = Workbench.store.saveGroupTemplate({
            name: name, items: items, taskId: S.groupDraft.editingTaskId,
            autoWorkflow: Boolean(els.groupAutoWorkflowInput && els.groupAutoWorkflowInput.checked),
          });
        } catch (err) {
          showToast(err.message, { undoable: false });
          return;
        }
        if (!saved) {
          showToast('保存模板组失败', { undoable: false });
          return;
        }
        showToast('已存为模板组「' + saved.name + '」（' + saved.items.length + ' 个步骤）', { undoable: false });
      });
    }
    els.groupRefMode.addEventListener('change', function () {
      els.groupRefList.hidden = els.groupRefMode.value !== 'selected';
    });
    if (els.groupUseTemplateBtn) {
      els.groupUseTemplateBtn.addEventListener('click', function () {
        openGroupTemplatePicker('editor');
      });
    }
    if (els.groupTemplateCloseBtn) els.groupTemplateCloseBtn.addEventListener('click', closeGroupTemplatePicker);
    if (els.groupTemplateBackBtn) {
      els.groupTemplateBackBtn.addEventListener('click', function () {
        closeGroupTemplatePicker();
        openCreateEntryModal();
      });
    }
    if (els.groupAddItemBtn) {
      els.groupAddItemBtn.addEventListener('click', function () {
        S.groupItemEditIndex = -1;
        S.creatingGroupItem = true;
        if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = true;
        openCreateTaskModal(null, 'group', 'group-item');
      });
    }
    if (els.groupAddFromTemplateBtn) {
      els.groupAddFromTemplateBtn.addEventListener('click', function () {
        openTemplatePickerModal('group-item');
      });
    }
    if (els.groupEditorSaveBtn) els.groupEditorSaveBtn.addEventListener('click', saveGroupDraft);
    if (els.groupEditorCancelBtn) els.groupEditorCancelBtn.addEventListener('click', closeGroupEditor);
    if (els.groupEditorCloseBtn) els.groupEditorCloseBtn.addEventListener('click', closeGroupEditor);
    if (els.groupEditorBackBtn) {
      els.groupEditorBackBtn.addEventListener('click', function () {
        closeGroupEditor();
        if (!S.groupDraft.editingTemplateId) openCreateEntryModal();
      });
    }
  }

  Object.assign(U, {
    addGroupItemFromTemplate: addGroupItemFromTemplate,
    bindGroupEvents: bindGroupEvents,
    closeCreateTaskModal: closeCreateTaskModal,
    collectGroupRefs: collectGroupRefs,
    openCreateTaskModal: openCreateTaskModal,
    openGroupEditor: openGroupEditor,
    openGroupTemplatePicker: openGroupTemplatePicker,
    renderGroupItems: renderGroupItems,
    renderModalGroupSteps: renderModalGroupSteps,
    openGroupItemEditor: openGroupItemEditor,
  });
})(window);

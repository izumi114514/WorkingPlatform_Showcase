// 新建任务：新建入口、新建任务弹窗、提示词素材、模板挑选 / 保存 / 管理。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;


 // 'create' | 'modal'
  let promptAssetGroupsCache = [];

  // -------------------- 新建待做弹窗逻辑 --------------------

  function getPromptAssetKey(item) {
    if (!item) return '';
    return item.relPath || ('inline:' + (item.name || '') + ':' + String(item.content || '').slice(0, 40));
  }

  function getPromptAssetsState(prefix) {
    return prefix === 'modal' ? S.modalPromptAssets : S.createPromptAssets;
  }

  function setPromptAssetsState(prefix, list) {
    if (prefix === 'modal') {
      S.modalPromptAssets = Array.isArray(list) ? list.slice() : [];
    } else {
      S.createPromptAssets = Array.isArray(list) ? list.slice() : [];
    }
  }

  function isDubbingCategoryId(catId) {
    if (!catId) return false;
    const catObj = Workbench.store.getCategoryById(catId);
    return Boolean(catObj && /配音|语音|播音|tts|audio/i.test(String(catObj.name || '')));
  }

  function isRemotionCategoryId(catId) {
    if (!catId) return false;
    const catObj = Workbench.store.getCategoryById(catId);
    if (catObj && catObj.id === 'cat_remotion') return true;
    return Boolean(catObj && /动效视频|remotion/i.test(String(catObj.name || '')));
  }

  function syncRemotionModeRow(prefix, explicitValue) {
    const isModal = prefix === 'modal';
    const catSelect = isModal ? els.modalCategorySelect : els.newTaskCategory;
    const rowEl = isModal ? els.modalRemotionModeRow : els.createRemotionModeRow;
    const modeSelect = isModal ? els.modalRemotionModeSelect : els.newTaskRemotionMode;
    if (!rowEl || !modeSelect) return;
    if (explicitValue === 'freeform' || explicitValue === 'template' || explicitValue === 'briefing' || explicitValue === 'briefing2') {
      modeSelect.value = explicitValue;
    }
    rowEl.hidden = !isRemotionCategoryId(catSelect ? catSelect.value : '');
  }

  function readRemotionMode(prefix) {
    const isModal = prefix === 'modal';
    const catSelect = isModal ? els.modalCategorySelect : els.newTaskCategory;
    const modeSelect = isModal ? els.modalRemotionModeSelect : els.newTaskRemotionMode;
    if (!isRemotionCategoryId(catSelect ? catSelect.value : '') || !modeSelect) {
      return '';
    }
    return (modeSelect.value === 'freeform' || modeSelect.value === 'briefing' || modeSelect.value === 'briefing2')
      ? modeSelect.value : 'template';
  }

  function syncAudioOutputModeRow(prefix, explicitValue) {
    const isModal = prefix === 'modal';
    const catSelect = isModal ? els.modalCategorySelect : els.newTaskCategory;
    const rowEl = isModal ? els.modalAudioOutputModeRow : els.createAudioOutputModeRow;
    const modeSelect = isModal ? els.modalAudioOutputModeSelect : els.newTaskAudioOutputMode;
    if (!rowEl || !modeSelect) return;
    if (explicitValue !== undefined) {
      modeSelect.value = explicitValue === 'merged' ? 'merged' : 'separate';
    }
    const visible = isDubbingCategoryId(catSelect ? catSelect.value : '');
    rowEl.hidden = !visible;
  }

  function readAudioOutputMode(prefix) {
    const isModal = prefix === 'modal';
    const catSelect = isModal ? els.modalCategorySelect : els.newTaskCategory;
    const modeSelect = isModal ? els.modalAudioOutputModeSelect : els.newTaskAudioOutputMode;
    if (!isDubbingCategoryId(catSelect ? catSelect.value : '') || !modeSelect) {
      return '';
    }
    return modeSelect.value === 'merged' ? 'merged' : 'separate';
  }

  function shouldShowPromptAssetsRow(prefix) {
    const catSelect = prefix === 'modal' ? els.modalCategorySelect : els.newTaskCategory;
    const assigneeSelect = prefix === 'modal' ? els.modalAssigneeSelect : els.newTaskAssignee;
    const assets = getPromptAssetsState(prefix);
    if (assets.length > 0) return true;
    const catId = catSelect ? catSelect.value : '';
    const catObj = catId ? Workbench.store.getCategoryById(catId) : null;
    if (catObj && /视频|video|万相|分镜/i.test(String(catObj.name || ''))) {
      return true;
    }
    const assigneeId = assigneeSelect ? assigneeSelect.value : '';
    const member = assigneeId ? Workbench.store.getMemberById(assigneeId) : null;
    if (member && member.type === 'ai' && member.modelMode === 'video') {
      return true;
    }
    return false;
  }

  function renderPromptAssetsSection(prefix) {
    const rowEl = prefix === 'modal' ? els.modalPromptAssetsRow : els.createPromptAssetsRow;
    const summaryEl = prefix === 'modal' ? els.modalPromptAssetsSummary : els.createPromptAssetsSummary;
    const chipsEl = prefix === 'modal' ? els.modalPromptAssetsChips : els.createPromptAssetsChips;
    const clearBtn = prefix === 'modal' ? els.modalClearPromptAssetsBtn : els.createClearPromptAssetsBtn;
    const assigneeSelect = prefix === 'modal' ? els.modalAssigneeSelect : els.newTaskAssignee;
    if (!rowEl || !summaryEl || !chipsEl) return;

    const visible = shouldShowPromptAssetsRow(prefix);
    rowEl.hidden = !visible;

    const assets = getPromptAssetsState(prefix);
    if (clearBtn) clearBtn.hidden = assets.length === 0;
    chipsEl.innerHTML = '';

    if (assets.length === 0) {
      summaryEl.textContent = '未选择提示词素材（点击右上角「选择提示词素材」，可从员工产出目录一键全选或勾选多条 .txt 提示词）。';
      return;
    }

    const member = (assigneeSelect && assigneeSelect.value) ? Workbench.store.getMemberById(assigneeSelect.value) : null;
    const durEach = (member && Number(member.videoDuration)) ? Number(member.videoDuration) : 5;
    const totalSec = assets.length * durEach;
    summaryEl.textContent =
      '已选 ' + assets.length + ' 个提示词素材（按单条 ' + durEach + ' 秒计，预计批量生成约 ' + totalSec + ' 秒视频；波动不重试，防重复扣费）。';

    const maxChips = 8;
    assets.slice(0, maxChips).forEach(function (item) {
      const chip = document.createElement('span');
      chip.className = 'prompt-asset-chip';
      chip.title = item.relPath || item.name;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'prompt-asset-chip-name';
      nameSpan.textContent = item.name;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'prompt-asset-chip-del';
      delBtn.title = '移除：' + item.name;
      delBtn.textContent = '×';
      delBtn.addEventListener('click', function () {
        const key = getPromptAssetKey(item);
        const next = getPromptAssetsState(prefix).filter(function (a) { return getPromptAssetKey(a) !== key; });
        setPromptAssetsState(prefix, next);
        renderPromptAssetsSection(prefix);
      });

      chip.append(nameSpan, delBtn);
      chipsEl.appendChild(chip);
    });

    if (assets.length > maxChips) {
      const more = document.createElement('span');
      more.className = 'prompt-asset-chip';
      more.textContent = '+ 还有 ' + (assets.length - maxChips) + ' 个…';
      chipsEl.appendChild(more);
    }
  }

  function updatePromptAssetModalSummary() {
    if (!els.promptAssetSelectedSummary) return;
    const assigneeSelect = S.promptAssetPickerTarget === 'modal' ? els.modalAssigneeSelect : els.newTaskAssignee;
    const member = (assigneeSelect && assigneeSelect.value) ? Workbench.store.getMemberById(assigneeSelect.value) : null;
    const durEach = (member && Number(member.videoDuration)) ? Number(member.videoDuration) : 5;
    const n = S.draftPromptAssets.length;
    els.promptAssetSelectedSummary.textContent = n > 0
      ? ('已选 ' + n + ' 个素材（预计 ' + n + ' 条视频，约 ' + (n * durEach) + ' 秒）')
      : '已选 0 个素材';
  }

  function isDraftPromptSelected(item) {
    const k = getPromptAssetKey(item);
    return S.draftPromptAssets.some(function (a) { return getPromptAssetKey(a) === k; });
  }

  function toggleDraftPromptAsset(item, forceChecked) {
    const k = getPromptAssetKey(item);
    const exists = S.draftPromptAssets.some(function (a) { return getPromptAssetKey(a) === k; });
    const shouldAdd = typeof forceChecked === 'boolean' ? forceChecked : !exists;
    if (shouldAdd && !exists) {
      S.draftPromptAssets.push({
        relPath: item.relPath || '',
        name: item.name || 'prompt.txt',
        chars: Number(item.chars) || 0,
        preview: item.preview || '',
        content: item.content || '',
      });
    } else if (!shouldAdd && exists) {
      S.draftPromptAssets = S.draftPromptAssets.filter(function (a) { return getPromptAssetKey(a) !== k; });
    }
  }

  function renderPromptAssetGroups() {
    if (!els.promptAssetGroupsList) return;
    const q = (els.promptAssetSearchInput ? els.promptAssetSearchInput.value : '').trim().toLowerCase();
    els.promptAssetGroupsList.innerHTML = '';

    const localInlineItems = S.draftPromptAssets.filter(function (a) { return !a.relPath && a.content; });
    const allGroups = [];
    if (localInlineItems.length > 0) {
      allGroups.push({
        groupId: '__local_import__',
        memberName: '电脑本地导入',
        taskFolder: '本次导入的 .txt 文件',
        subFolder: '本地文件',
        isVideoPromptHint: true,
        files: localInlineItems,
      });
    }
    promptAssetGroupsCache.forEach(function (g) { allGroups.push(g); });

    const filteredGroups = [];
    allGroups.forEach(function (group) {
      const groupHay = ((group.memberName || '') + ' ' + (group.taskFolder || '') + ' ' + (group.subFolder || '')).toLowerCase();
      const matchedFiles = !q || groupHay.indexOf(q) !== -1
        ? (group.files || [])
        : (group.files || []).filter(function (f) {
          return ((f.name || '') + ' ' + (f.preview || '')).toLowerCase().indexOf(q) !== -1;
        });
      if (matchedFiles.length > 0) {
        filteredGroups.push(Object.assign({}, group, { files: matchedFiles }));
      }
    });

    if (filteredGroups.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'helper-text';
      empty.textContent = promptAssetGroupsCache.length === 0
        ? '未在员工产出目录扫描到 .txt 提示词文件（请确认本地服务 server.py 正在运行，或点击右上角「+ 从电脑导入 .txt」）。'
        : '没有匹配搜索条件的提示词文件。';
      els.promptAssetGroupsList.appendChild(empty);
      updatePromptAssetModalSummary();
      return;
    }

    const fragment = document.createDocumentFragment();
    filteredGroups.forEach(function (group) {
      const box = document.createElement('div');
      box.className = 'prompt-asset-group';

      const head = document.createElement('div');
      head.className = 'prompt-asset-group-head';

      const info = document.createElement('div');
      info.className = 'prompt-asset-group-info';
      const titleEl = document.createElement('span');
      titleEl.className = 'prompt-asset-group-title';
      titleEl.textContent = (group.isVideoPromptHint ? '🎬 ' : '📄 ') + group.memberName + ' / ' + group.subFolder + '（' + group.files.length + ' 个）';
      const subEl = document.createElement('span');
      subEl.className = 'prompt-asset-group-sub';
      subEl.textContent = group.taskFolder;
      info.append(titleEl, subEl);

      const allSelected = group.files.every(function (f) { return isDraftPromptSelected(f); });
      const toggleGroupBtn = document.createElement('button');
      toggleGroupBtn.type = 'button';
      toggleGroupBtn.className = 'btn btn-secondary btn-sm';
      toggleGroupBtn.textContent = allSelected ? '取消本组全选' : ('一键全选本组 (' + group.files.length + ')');
      toggleGroupBtn.addEventListener('click', function () {
        const nextChecked = !allSelected;
        group.files.forEach(function (f) {
          toggleDraftPromptAsset(f, nextChecked);
        });
        renderPromptAssetGroups();
      });

      head.append(info, toggleGroupBtn);
      box.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'prompt-asset-group-files';
      group.files.forEach(function (fileItem) {
        const checked = isDraftPromptSelected(fileItem);
        const label = document.createElement('label');
        label.className = 'prompt-asset-item' + (checked ? ' is-selected' : '');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', function () {
          toggleDraftPromptAsset(fileItem, cb.checked);
          label.classList.toggle('is-selected', cb.checked);
          updatePromptAssetModalSummary();
          const nowAll = group.files.every(function (f) { return isDraftPromptSelected(f); });
          toggleGroupBtn.textContent = nowAll ? '取消本组全选' : ('一键全选本组 (' + group.files.length + ')');
        });

        const body = document.createElement('div');
        body.className = 'prompt-asset-item-body';
        const nameEl = document.createElement('span');
        nameEl.className = 'prompt-asset-item-name';
        nameEl.textContent = fileItem.name + (fileItem.chars ? (' · ' + fileItem.chars + '字') : '');
        const prevEl = document.createElement('span');
        prevEl.className = 'prompt-asset-item-preview';
        prevEl.textContent = fileItem.preview || '';
        body.append(nameEl, prevEl);

        label.append(cb, body);
        grid.appendChild(label);
      });

      box.appendChild(grid);
      fragment.appendChild(box);
    });

    els.promptAssetGroupsList.appendChild(fragment);
    updatePromptAssetModalSummary();
  }

  async function loadAndRenderPromptAssetGroups() {
    if (els.promptAssetGroupsList) {
      els.promptAssetGroupsList.innerHTML = '<p class="helper-text">正在扫描员工产出目录中的提示词文件…</p>';
    }
    const res = await Workbench.workspace.listPromptAssets();
    if (res && res.ok) {
      promptAssetGroupsCache = res.groups || [];
    } else {
      promptAssetGroupsCache = [];
      if (res && res.error) {
        U.showToast(res.error, { undoable: false });
      }
    }
    renderPromptAssetGroups();
  }

  function openPromptAssetModal(target) {
    S.promptAssetPickerTarget = target === 'modal' ? 'modal' : 'create';
    S.draftPromptAssets = getPromptAssetsState(S.promptAssetPickerTarget).map(function (a) {
      return Object.assign({}, a);
    });
    if (els.promptAssetSearchInput) els.promptAssetSearchInput.value = '';
    if (els.promptAssetModalBackdrop) els.promptAssetModalBackdrop.hidden = false;
    loadAndRenderPromptAssetGroups();
  }

  function closePromptAssetModal() {
    if (els.promptAssetModalBackdrop) els.promptAssetModalBackdrop.hidden = true;
  }

  S.createModalBackTarget = 'entry';
  S.editingTemplateId = null;
  let saveTemplateTaskId = null;
  let templateManagerKind = 'task';
  let pendingTemplateDeleteId = null;

  function openTemplateManager(options) {
    if (options && options.cycleId) {
      templateManagerKind = 'cycle';
      S.cycleHistoryId = options.cycleId;
    }
    pendingTemplateDeleteId = null;
    renderTemplateManagerList();
    els.templateManagerBackdrop.hidden = false;
    els.templateManagerKinds.querySelector('[aria-pressed="true"]').focus();
    if (options?.cycleId) els.templateManagerList.querySelector('.cycle-history')?.closest('.template-manager-row').scrollIntoView({block: 'nearest'});
  }

  function closeTemplateManager() {
    els.templateManagerBackdrop.hidden = true;
    els.openTemplateManagerBtn.focus();
  }

  function renderTemplateManagerList(focusId) {
    const group = templateManagerKind === 'group';
    const templates = group ? Workbench.store.getGroupTemplates() : Workbench.store.getTaskTemplates().filter(tpl =>
      templateManagerKind === 'task' || (templateManagerKind === 'cycle') === (tpl.schedule?.type === 'recurring'));
    const list = els.templateManagerList;
    const filters = els.templateManagerKinds.querySelectorAll('[data-template-kind]');
    filters.forEach(function (button) {
      const active = button.dataset.templateKind === templateManagerKind;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    list.textContent = '';
    if (!templates.length) {
      const empty = document.createElement('div');
      empty.className = 'group-items-empty';
      empty.textContent = group ? '还没有模板组' : '还没有任务模板';
      list.appendChild(empty);
      return;
    }

    templates.forEach(function (tpl) {
      const row = document.createElement('div');
      row.className = 'group-item-row template-manager-row';
      const main = document.createElement('div');
      main.className = 'group-item-main';
      const name = document.createElement('div');
      name.className = 'group-item-title';
      name.textContent = tpl.name;
      const meta = document.createElement('div');
      meta.className = 'group-item-meta';
      meta.textContent = group
        ? tpl.items.length + ' 个步骤 · ' + tpl.items.map(function (step) { return step.title; }).join(' → ')
        : (tpl.title === tpl.name ? '' : tpl.title + ' · ') + buildTemplateMetaChips(tpl).join(' · ');
      meta.title = meta.textContent;
      main.append(name, meta);
      row.appendChild(main);
      const actions = document.createElement('div');
      actions.className = 'group-item-actions';
      const confirming = tpl.id === pendingTemplateDeleteId;
      if (!group && tpl.schedule?.type === 'recurring') U.renderCycleControls(tpl, row, actions, confirming);

      const secondary = document.createElement('button');
      secondary.type = 'button';
      secondary.className = 'btn btn-secondary btn-sm';
      secondary.textContent = confirming ? '取消' : '编辑';
      secondary.addEventListener('click', function () {
        if (confirming) {
          pendingTemplateDeleteId = null;
          renderTemplateManagerList(tpl.id);
          return;
        }
        els.templateManagerBackdrop.hidden = true;
        if (group) U.openGroupEditor(null, tpl);
        else openEditTemplateModal(tpl, 'manager');
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-sm ' + (confirming ? 'btn-danger-solid' : 'btn-danger-ghost');
      remove.textContent = confirming ? '确认删除' : '删除';
      remove.setAttribute('aria-label', remove.textContent + '「' + tpl.name + '」');
      remove.addEventListener('click', function () {
        if (!confirming) {
          pendingTemplateDeleteId = tpl.id;
          renderTemplateManagerList(tpl.id);
          return;
        }
        const deleted = group ? Workbench.store.deleteGroupTemplate(tpl.id) : Workbench.store.deleteTaskTemplate(tpl.id);
        openTemplateManager();
        if (deleted) U.showToast('已删除「' + tpl.name + '」', { undoable: !group });
      });
      actions.append(secondary, remove);
      row.appendChild(actions);
      list.appendChild(row);
      if (tpl.id === focusId) {
        if (confirming) secondary.focus();
        else remove.focus();
      }
    });
  }

  function openCreateEntryModal() {
    const tpls = Workbench.store.getTaskTemplates();
    if (els.entryTemplateCountBadge) {
      els.entryTemplateCountBadge.textContent = tpls.length + ' 个模板';
    }
    if (els.entryGroupTemplateCountBadge) {
      els.entryGroupTemplateCountBadge.textContent = Workbench.store.getGroupTemplates().length + ' 个模板组';
    }
    if (els.createEntryModalBackdrop) {
      els.createEntryModalBackdrop.hidden = false;
    }
  }

  function closeCreateEntryModal() {
    if (els.createEntryModalBackdrop) {
      els.createEntryModalBackdrop.hidden = true;
    }
  }

  function buildTemplateMetaChips(tpl) {
    const chips = [];
    const prioInfo = Workbench.PRIORITY_META[tpl.priority] || Workbench.PRIORITY_META.normal;
    chips.push('优先级：' + prioInfo.label);
    if (tpl.categoryId) {
      const cat = Workbench.store.getCategoryById(tpl.categoryId);
      if (cat) chips.push('类别：' + cat.name);
    }
    if (tpl.assigneeId) {
      const mem = Workbench.store.getMemberById(tpl.assigneeId);
      if (mem) chips.push('指派：' + mem.name);
    }
    const schedLabel = Workbench.store.formatScheduleLabel(tpl.schedule);
    if (schedLabel) chips.push(schedLabel + (Workbench.store.isScheduleOverdue(tpl.schedule) ? '（已过）' : ''));
    const fixed = Workbench.taskInputs.normalize(tpl.inputs);
    if (fixed.length) {
      chips.push('引用 ' + fixed.length + ' 份文件');
    } else if (tpl.sourceTaskId) {
      const srcTask = Workbench.store.getTaskById(tpl.sourceTaskId);
      if (srcTask) chips.push('引用：' + srcTask.title);
    }
    return chips;
  }

  function renderTemplatePickerList() {
    if (!els.templatePickerList) return;
    const allTemplates = Workbench.store.getTaskTemplates();
    const kw = (els.templateSearchInput ? els.templateSearchInput.value : '').trim().toLowerCase();
    const filtered = kw
      ? allTemplates.filter(function (tpl) {
        return (
          String(tpl.name || '').toLowerCase().indexOf(kw) !== -1 ||
          String(tpl.title || '').toLowerCase().indexOf(kw) !== -1 ||
          String(tpl.note || '').toLowerCase().indexOf(kw) !== -1
        );
      })
      : allTemplates;

    if (els.templatePickerSummary) {
      els.templatePickerSummary.textContent = kw
        ? ('匹配 ' + filtered.length + ' / 共 ' + allTemplates.length + ' 个模板')
        : ('共 ' + allTemplates.length + ' 个模板');
    }

    els.templatePickerList.textContent = '';
    if (allTemplates.length === 0) {
      if (els.templatePickerEmpty) els.templatePickerEmpty.hidden = false;
      return;
    }
    if (els.templatePickerEmpty) els.templatePickerEmpty.hidden = true;

    if (filtered.length === 0) {
      const noMatch = document.createElement('p');
      noMatch.className = 'helper-text';
      noMatch.textContent = '没有匹配关键词「' + kw + '」的任务模板。';
      els.templatePickerList.appendChild(noMatch);
      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach(function (tpl) {
      const card = document.createElement('article');
      card.className = 'template-card';

      const head = document.createElement('div');
      head.className = 'template-card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'template-card-title-wrap';
      const nameEl = document.createElement('span');
      nameEl.className = 'template-card-name';
      nameEl.textContent = tpl.name;
      titleWrap.appendChild(nameEl);

      if (tpl.title && tpl.title !== tpl.name) {
        const subEl = document.createElement('span');
        subEl.className = 'template-card-subtitle';
        subEl.textContent = '任务标题：' + tpl.title;
        titleWrap.appendChild(subEl);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'category-delete-btn';
      delBtn.title = '删除模板：' + tpl.name;
      delBtn.setAttribute('aria-label', '删除模板：' + tpl.name);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', function () {
        if (tpl.autoRunEnabled && !delBtn.dataset.confirm) {
          delBtn.dataset.confirm = 'yes';
          delBtn.className = 'btn btn-sm btn-danger-ghost';
          delBtn.textContent = '确认删除并停止自动执行';
          return;
        }
        const removed = Workbench.store.deleteTaskTemplate(tpl.id);
        if (removed) {
          renderTemplatePickerList();
          U.showToast('已删除模板「' + removed.name + '」', { undoable: true });
        }
      });

      head.append(titleWrap, delBtn);
      card.appendChild(head);

      if (tpl.note) {
        const noteEl = document.createElement('p');
        noteEl.className = 'template-card-note';
        noteEl.textContent = tpl.note;
        card.appendChild(noteEl);
      }

      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'template-card-meta';
      buildTemplateMetaChips(tpl).forEach(function (txt) {
        const chip = document.createElement('span');
        chip.className = 'template-meta-chip';
        chip.textContent = txt;
        chipsWrap.appendChild(chip);
      });
      card.appendChild(chipsWrap);

      const actions = document.createElement('div');
      actions.className = 'template-card-actions';

      const editTplBtn = document.createElement('button');
      editTplBtn.type = 'button';
      editTplBtn.className = 'btn btn-secondary btn-sm';
      editTplBtn.textContent = '✏️ 编辑模板';
      editTplBtn.addEventListener('click', function () {
        closeTemplatePickerModal();
        openEditTemplateModal(tpl);
      });

      const instantBtn = document.createElement('button');
      instantBtn.type = 'button';
      instantBtn.className = 'btn btn-secondary btn-sm';
      instantBtn.textContent = templatePickerMode === 'group-item' ? '⚡ 直接加入组' : '⚡ 直接创建';
      if (tpl.schedule?.type === 'recurring' && templatePickerMode !== 'group-item') {
        instantBtn.textContent = '仅创建一次';
        instantBtn.title = '创建独立待做事项，不影响周期模板和期号';
      }
      instantBtn.addEventListener('click', function () {
        if (templatePickerMode === 'group-item') {
          U.addGroupItemFromTemplate(tpl);
          U.showToast('已把模板「' + tpl.name + '」加入任务组', { undoable: false });
          return;
        }
        const created = Workbench.store.createTask(Workbench.store.getTemplateTaskInput(tpl));
        if (created) {
          closeTemplatePickerModal();
          U.renderAll();
          U.showToast('已按模板「' + tpl.name + '」直接新建待做事项' +
            (Workbench.store.isScheduleOverdue(tpl.schedule) ? '。模板里的定时已过，没有带入，需要定时请在任务里重新设置' : ''), { undoable: true });
        }
      });

      const editUseBtn = document.createElement('button');
      editUseBtn.type = 'button';
      editUseBtn.className = 'btn btn-primary btn-sm';
      editUseBtn.textContent = templatePickerMode === 'group-item' ? '选用并编辑' : '选用并新建';
      editUseBtn.addEventListener('click', function () {
        closeTemplatePickerModal();
        if (templatePickerMode === 'group-item') {
          S.groupItemEditId = '';
          S.creatingGroupItem = true;
          if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = true;
          openCreateTaskModal(tpl, 'group', 'group-item');
          return;
        }
        openCreateTaskModal(tpl, 'template');
      });

      if (templatePickerMode !== 'group-item') actions.appendChild(editTplBtn);
      actions.append(instantBtn, editUseBtn);
      card.appendChild(actions);
      fragment.appendChild(card);
    });

    els.templatePickerList.appendChild(fragment);
  }

  function openTemplatePickerModal(mode) {
    templatePickerMode = mode === 'group-item' ? 'group-item' : 'task';
    if (els.templatePickerHeading) {
      els.templatePickerHeading.textContent = templatePickerMode === 'group-item'
        ? '从模板添加组内任务'
        : '从模板新建';
    }
    if (els.templateSearchInput) els.templateSearchInput.value = '';
    renderTemplatePickerList();
    if (els.templatePickerModalBackdrop) {
      els.templatePickerModalBackdrop.hidden = false;
    }
    if (els.templateSearchInput && Workbench.store.getTaskTemplates().length > 0) {
      els.templateSearchInput.focus();
    }
  }

  function closeTemplatePickerModal() {
    if (els.templatePickerModalBackdrop) {
      els.templatePickerModalBackdrop.hidden = true;
    }
  }

  function openSaveTemplateModal(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return;
    saveTemplateTaskId = task.id;
    if (els.saveTemplateNameInput) {
      els.saveTemplateNameInput.value = task.title || '';
      els.saveTemplateNameInput.classList.remove('input-invalid');
    }
    if (els.saveTemplateError) {
      els.saveTemplateError.hidden = true;
      els.saveTemplateError.textContent = '';
    }
    if (els.saveTemplatePreview) {
      els.saveTemplatePreview.textContent = '';
      const heading = document.createElement('strong');
      heading.textContent = '将保存该卡片的以下内容为模板：';
      els.saveTemplatePreview.appendChild(heading);

      const chipRow = document.createElement('div');
      chipRow.className = 'template-card-meta';
      buildTemplateMetaChips(task).forEach(function (txt) {
        const sp = document.createElement('span');
        sp.className = 'template-meta-chip';
        sp.textContent = txt;
        chipRow.appendChild(sp);
      });
      els.saveTemplatePreview.appendChild(chipRow);

      if (task.note) {
        const notePreview = document.createElement('p');
        notePreview.className = 'template-card-note';
        notePreview.textContent = '正文预览：' + task.note;
        els.saveTemplatePreview.appendChild(notePreview);
      }
    }
    if (els.saveTemplateModalBackdrop) {
      els.saveTemplateModalBackdrop.hidden = false;
    }
    if (els.saveTemplateNameInput) {
      els.saveTemplateNameInput.focus();
      els.saveTemplateNameInput.select();
    }
  }

  function closeSaveTemplateModal() {
    saveTemplateTaskId = null;
    if (els.saveTemplateModalBackdrop) {
      els.saveTemplateModalBackdrop.hidden = true;
    }
  }

  let createSession = null;

  // 「新建 / 编辑」弹窗的表单，新建任务、任务模板和组内步骤共用
  function fillCreateForm(source) {
    const src = source || {};
    if (els.createTemplateNameInput) els.createTemplateNameInput.value = src.name || src.title || '';
    if (S.creatingGroupItem) U.renderGroupRefOptions(S.groupItemEditId ? src : null);
    if (S.creatingGroupItem) U.renderLibraryCheckOptions(S.groupItemEditId ? src : null);
    els.newTaskTitle.value = src.title || src.name || '';
    if (typeof U.loadTaskNoteBinding === 'function') U.loadTaskNoteBinding('create', source);
    else els.newTaskNote.value = src.note || '';
    els.newTaskError.hidden = true;
    els.newTaskTitle.classList.remove('input-invalid');
    S.createPriority = Workbench.PRIORITY_META[src.priority] ? src.priority : 'normal';
    S.createTaskLevel = src.taskLevel === 'sub' ? 'sub' : 'main';
    S.createPromptAssets = Array.isArray(src.videoPromptAssets)
      ? src.videoPromptAssets.map(function (a) { return Object.assign({}, a); })
      : [];
    U.setChipGroupActive(els.createPriorityPicker, 'priority', S.createPriority);
    U.populateParentTaskSelect(els.newTaskParentTask, src.parentTaskId || '', null);
    U.syncTaskLevelControls('create');
    U.populateCategorySelect(els.newTaskCategory, src.categoryId || '', '未选择类别');
    U.syncLibraryCheckRow();
    syncAudioOutputModeRow('create', src.audioOutputMode || 'separate');
    syncRemotionModeRow('create', src.remotionMode || 'template');
    U.populateTaskReasoningSelect(els.newTaskReasoningEffort, src.assigneeId || '', src.reasoningEffort || '');
    U.renderDeliveryContractFields(els.newTaskDeliveryContract, src.deliveryContract || null);
    Workbench.taskInputs.load('create', source);
    U.populateAssigneeSelect(els.newTaskAssignee, src.assigneeId || '');
    U.renderQualityCheckFields(els.newTaskQualityCheck, src.qualityCheck || null, { assignee: els.newTaskAssignee, contract: els.newTaskDeliveryContract });
    renderPromptAssetsSection('create');
    U.applyScheduleToControls('create', S.creatingGroupItem ? null : (src.schedule || null));
  }

  function readCreateForm(quiet) {
    const schRes = U.readScheduleFromControls('create', quiet);
    if (!schRes.ok) return null;
    const title = els.newTaskTitle.value.trim();
    const noteBinding = typeof U.readTaskNoteBinding === 'function'
      ? U.readTaskNoteBinding('create')
      : { note: els.newTaskNote.value, noteMode: 'manual', promptTemplateFile: '' };
    const fields = {
      title: title,
      note: noteBinding.note,
      noteMode: noteBinding.noteMode,
      promptTemplateFile: noteBinding.promptTemplateFile,
      priority: S.createPriority,
      categoryId: els.newTaskCategory.value || null,
      audioOutputMode: readAudioOutputMode('create'),
      remotionMode: readRemotionMode('create'),
      reasoningEffort: els.newTaskReasoningEffort ? els.newTaskReasoningEffort.value : '',
      deliveryContract: U.readDeliveryContractFields(els.newTaskDeliveryContract),
      qualityCheck: U.readQualityCheckFields(els.newTaskQualityCheck),
      videoPromptAssets: S.createPromptAssets.slice(),
      assigneeId: els.newTaskAssignee.value || null,
    };
    if (S.creatingGroupItem) {
      return Object.assign(fields, {
        inputs: Workbench.taskInputs.fields('create').inputs || [],
        groupRefMode: els.groupRefMode.value,
        groupRefs: U.collectGroupRefs(),
        libraryCheck: U.collectLibraryCheck(),
      });
    }
    if (S.editingTemplateId) fields.name = els.createTemplateNameInput.value.trim() || title;
    return Object.assign(fields, Workbench.taskInputs.fields('create'), {
      taskLevel: S.createTaskLevel,
      parentTaskId: (S.createTaskLevel === 'sub' && els.newTaskParentTask && els.newTaskParentTask.value) || null,
      schedule: schRes.schedule,
    });
  }

  function endCreateSession() {
    if (createSession) createSession.close();
    createSession = null;
  }

  // 组内步骤：在编辑器里改的是组草稿，从任务详情进来的直接改任务
  function openStepSession() {
    const stepId = S.groupItemEditId;
    const options = { kind: 'groupStep', root: els.createTaskForm, read: readCreateForm, fill: fillCreateForm };
    if (S.groupItemReturnTo === 'modal') {
      const taskId = S.groupDraft.editingTaskId;
      options.id = { taskId: taskId, stepId: stepId };
      options.fill = function (view) {
        S.groupDraft.items = Workbench.store.getTaskById(taskId).groupItems;
        fillCreateForm(view);
      };
    } else {
      options.get = function () { return S.groupDraft.items[U.editingGroupItemIndex()] || null; };
      options.save = function (patch) { return Object.assign(options.get(), patch); };
    }
    createSession = U.openEditSession(options);
  }

  function openEditTemplateModal(templateData, backTarget) {
    const tpl = templateData && typeof templateData === 'object' ? templateData : null;
    if (!tpl || !tpl.id) return;
    S.editingTemplateId = tpl.id;
    S.createModalBackTarget = backTarget === 'manager' ? 'manager' : 'template';
    els.groupRefRow.hidden = true;
    S.libraryCheckAvailable = false;
    if (els.libraryCheckRow) els.libraryCheckRow.hidden = true;

    if (els.createModalHeading) {
      els.createModalHeading.textContent = '✏️ 编辑任务模板';
    }
    if (els.createModalSubmitBtn) {
      els.createModalSubmitBtn.textContent = '保存模板修改';
    }
    if (els.createModalBackBtn) {
      els.createModalBackBtn.hidden = false;
    }
    if (els.createTemplateNameGroup) {
      els.createTemplateNameGroup.hidden = false;
    }
    if (els.createTemplateNameInput) {
      els.createTemplateNameInput.classList.remove('input-invalid');
    }
    if (els.createTemplateNameError) {
      els.createTemplateNameError.hidden = true;
      els.createTemplateNameError.textContent = '';
    }

    S.creatingGroupItem = false;
    fillCreateForm(tpl);
    endCreateSession();
    createSession = U.openEditSession({
      kind: 'taskTemplate', id: tpl.id, root: els.createTaskForm, read: readCreateForm, fill: fillCreateForm,
    });
    els.createTaskModalBackdrop.hidden = false;
    if (els.createTemplateNameInput) {
      els.createTemplateNameInput.focus();
    }
  }
  let templatePickerMode = 'task';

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

    S.libraryCheckAvailable = mode === 'group-item';
    if (mode === 'group-item') {
      S.createModalBackTarget = 'group';
      if (els.createModalHeading) {
        els.createModalHeading.textContent = S.groupItemEditId ? '编辑组内任务' : '添加到任务组';
      }
      if (els.createModalSubmitBtn) {
        els.createModalSubmitBtn.textContent = S.groupItemEditId ? '保存修改' : '加入任务组';
      }
      if (els.groupRefRow) els.groupRefRow.hidden = false;
    } else {
      if (els.groupRefRow) els.groupRefRow.hidden = true;
      if (els.libraryCheckRow) els.libraryCheckRow.hidden = true;
    }
    if (els.createTemplateNameGroup) {
      els.createTemplateNameGroup.hidden = true;
    }
    if (els.createModalBackBtn) {
      els.createModalBackBtn.hidden = false;
    }

    S.creatingGroupItem = mode === 'group-item';
    endCreateSession();
    // 从周期模板手工套用只创建一次，避免再次注册同一份排程。
    fillCreateForm(tpl && tpl.schedule?.type === 'recurring' ? Workbench.store.getTemplateTaskInput(tpl) : tpl);
    const overdue = Boolean(tpl && Workbench.store.isScheduleOverdue(tpl.schedule));
    if (overdue && mode !== 'group-item') {
      const c = U.getScheduleControls('create');
      c.onceInput.value = '';
      c.error.textContent = '模板里的定时（' + Workbench.store.formatScheduleLabel(tpl.schedule).replace(/^\D+/, '') +
        '）已过。请重新选时间，或取消勾选「单次定时执行」。';
      c.error.hidden = false;
    }
    if (mode === 'group-item' && S.groupItemEditId) openStepSession();
    els.createTaskModalBackdrop.hidden = false;
    els.newTaskTitle.focus();
  }

  function closeCreateTaskModal() {
    endCreateSession();
    const returningToManager = S.editingTemplateId && S.createModalBackTarget === 'manager';
    S.editingTemplateId = null;
    els.createTaskModalBackdrop.hidden = true;
    if (returningToManager) {
      openTemplateManager();
      return;
    }
    if (!S.creatingGroupItem) return;
    const backToTask = S.groupItemReturnTo === 'modal' ? S.groupDraft.editingTaskId : '';
    S.creatingGroupItem = false;
    S.groupItemEditId = '';
    S.groupItemReturnTo = 'editor';
    if (!backToTask) {
      els.groupEditorBackdrop.hidden = false;
      U.renderGroupItems();
    } else if (Workbench.store.getTaskById(backToTask)) {
      U.openTaskModal(backToTask);
      U.selectTaskModalTab('edit', false);
    }
  }

  function bindCreateEvents() {

    // 点击「+ 新建」先弹出【手动新建 / 从模板新建】选择弹窗
    els.focusNewTaskBtn.addEventListener('click', openCreateEntryModal);
    if (els.createEntryCloseBtn) els.createEntryCloseBtn.addEventListener('click', closeCreateEntryModal);
    if (els.createEntryCancelBtn) els.createEntryCancelBtn.addEventListener('click', closeCreateEntryModal);
    if (els.chooseManualCreateBtn) {
      els.chooseManualCreateBtn.addEventListener('click', function () {
        closeCreateEntryModal();
        openCreateTaskModal(null, 'entry');
      });
    }
    if (els.chooseTemplateCreateBtn) {
      els.chooseTemplateCreateBtn.addEventListener('click', function () {
        closeCreateEntryModal();
        openTemplatePickerModal();
      });
    }
    if (els.chooseGroupCreateBtn) {
      els.chooseGroupCreateBtn.addEventListener('click', function () {
        closeCreateEntryModal();
        U.openGroupEditor(null);
      });
    }
    if (els.chooseGroupTemplateCreateBtn) {
      els.chooseGroupTemplateCreateBtn.addEventListener('click', function () {
        closeCreateEntryModal();
        U.openGroupTemplatePicker('entry');
      });
    }

    els.openTemplateManagerBtn.addEventListener('click', openTemplateManager);
    els.templateManagerCloseBtn.addEventListener('click', closeTemplateManager);
    els.templateManagerKinds.addEventListener('click', function (event) {
      const button = event.target.closest('[data-template-kind]');
      if (!button || button.dataset.templateKind === templateManagerKind) return;
      templateManagerKind = button.dataset.templateKind;
      S.cycleHistoryId = null;
      pendingTemplateDeleteId = null;
      renderTemplateManagerList();
    });
    els.templateManagerBackdrop.addEventListener('click', function (event) {
      if (event.target === els.templateManagerBackdrop) closeTemplateManager();
    });
    els.templateManagerBackdrop.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeTemplateManager();
      }
    });

    // 模板挑选弹窗事件
    if (els.templatePickerBackBtn) {
      els.templatePickerBackBtn.addEventListener('click', function () {
        closeTemplatePickerModal();
        if (templatePickerMode === 'group-item') {
          if (els.groupEditorBackdrop) els.groupEditorBackdrop.hidden = false;
          U.renderGroupItems();
          return;
        }
        openCreateEntryModal();
      });
    }
    if (els.templatePickerCloseBtn) els.templatePickerCloseBtn.addEventListener('click', function () {
      closeTemplatePickerModal();
      if (templatePickerMode === 'group-item' && els.groupEditorBackdrop) {
        els.groupEditorBackdrop.hidden = false;
        U.renderGroupItems();
      }
    });
    if (els.templatePickerCancelBtn) els.templatePickerCancelBtn.addEventListener('click', function () {
      closeTemplatePickerModal();
      if (templatePickerMode === 'group-item' && els.groupEditorBackdrop) {
        els.groupEditorBackdrop.hidden = false;
        U.renderGroupItems();
      }
    });
    if (els.templateSearchInput) els.templateSearchInput.addEventListener('input', renderTemplatePickerList);
    if (els.templateEmptyManualBtn) {
      els.templateEmptyManualBtn.addEventListener('click', function () {
        closeTemplatePickerModal();
        openCreateTaskModal(null, 'entry');
      });
    }

    // 保存为模板弹窗事件
    if (els.saveTemplateCloseBtn) els.saveTemplateCloseBtn.addEventListener('click', closeSaveTemplateModal);
    if (els.saveTemplateCancelBtn) els.saveTemplateCancelBtn.addEventListener('click', closeSaveTemplateModal);
    if (els.saveTemplateNameInput) {
      els.saveTemplateNameInput.addEventListener('input', function () {
        if (els.saveTemplateNameInput.value.trim()) {
          els.saveTemplateError.hidden = true;
          els.saveTemplateNameInput.classList.remove('input-invalid');
        }
      });
    }
    if (els.saveTemplateForm) {
      els.saveTemplateForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!saveTemplateTaskId) return;
        const tplName = (els.saveTemplateNameInput.value || '').trim();
        if (!tplName) {
          els.saveTemplateError.textContent = '请输入模板名称';
          els.saveTemplateError.hidden = false;
          els.saveTemplateNameInput.classList.add('input-invalid');
          els.saveTemplateNameInput.focus();
          return;
        }
        const saved = Workbench.store.createTaskTemplateFromTask(saveTemplateTaskId, tplName);
        if (saved) {
          closeSaveTemplateModal();
          U.showToast('已保存为任务模板「' + saved.name + '」', { undoable: true });
        }
      });
    }

    // 二级新建弹窗事件（返回上一级 / 关闭）
    if (els.createModalBackBtn) {
      els.createModalBackBtn.addEventListener('click', function () {
        closeCreateTaskModal();
        if (S.createModalBackTarget === 'manager' || S.createModalBackTarget === 'group') return;
        if (S.createModalBackTarget === 'template') {
          openTemplatePickerModal();
        } else {
          openCreateEntryModal();
        }
      });
    }
    els.createModalCloseBtn.addEventListener('click', closeCreateTaskModal);
    els.createModalCancelBtn.addEventListener('click', closeCreateTaskModal);

    // 输入标题时自动清除错误提示
    els.newTaskTitle.addEventListener('input', function () {
      if (els.newTaskTitle.value.trim()) {
        els.newTaskError.hidden = true;
        els.newTaskTitle.classList.remove('input-invalid');
      }
    });

    // 新建区优先级（绿/橙/红圈）
    els.createPriorityPicker.querySelectorAll('.priority-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        S.createPriority = chip.dataset.priority || 'normal';
        U.setChipGroupActive(els.createPriorityPicker, 'priority', S.createPriority);
      });
    });

    if (els.createTaskLevelPicker) {
      els.createTaskLevelPicker.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          S.createTaskLevel = btn.dataset.taskLevel === 'sub' ? 'sub' : 'main';
          U.syncTaskLevelControls('create');
        });
      });
    }

    // 新建区指派、任务类别与提示词素材区联动
    els.newTaskAssignee.addEventListener('change', function () {
      renderPromptAssetsSection('create');
      U.populateTaskReasoningSelect(els.newTaskReasoningEffort, els.newTaskAssignee.value, els.newTaskReasoningEffort.value);
    });
    els.newTaskCategory.addEventListener('change', function () {
      U.syncLibraryCheckRow();
      syncAudioOutputModeRow('create');
      syncRemotionModeRow('create');
      renderPromptAssetsSection('create');
    });
    if (els.createSelectPromptAssetsBtn) {
      els.createSelectPromptAssetsBtn.addEventListener('click', function () {
        openPromptAssetModal('create');
      });
    }
    if (els.createClearPromptAssetsBtn) {
      els.createClearPromptAssetsBtn.addEventListener('click', function () {
        S.createPromptAssets = [];
        renderPromptAssetsSection('create');
      });
    }

    // 绑定「单次定时执行」与「周期性任务」互斥开关（新建弹窗 + 详情弹窗共用）
    ['create', 'modal'].forEach(function (prefix) {
      const c = U.getScheduleControls(prefix);
      c.onceCheck.addEventListener('change', function () {
        if (c.onceCheck.checked) {
          c.recurCheck.checked = false;
          if (!c.onceInput.value) {
            c.onceInput.value = U.formatDatetimeLocalValue(Date.now() + 10 * 60 * 1000);
          }
        }
        U.syncScheduleControls(prefix);
      });
      c.recurCheck.addEventListener('change', function () {
        if (c.recurCheck.checked) {
          c.onceCheck.checked = false;
        }
        U.syncScheduleControls(prefix);
      });
      c.freq.addEventListener('change', function () {
        U.syncScheduleControls(prefix);
      });
      c.onceInput.addEventListener('input', function () {
        c.error.hidden = true;
      });
    });

    // 提交新建待做事项
    if (els.createTemplateNameInput) {
      els.createTemplateNameInput.addEventListener('input', function () {
        if (els.createTemplateNameInput.value.trim()) {
          els.createTemplateNameError.hidden = true;
          els.createTemplateNameInput.classList.remove('input-invalid');
        }
      });
    }

    els.createTaskForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      const title = els.newTaskTitle.value.trim();
      if (S.editingTemplateId && els.createTemplateNameInput) {
        const tplName = els.createTemplateNameInput.value.trim();
        if (!tplName) {
          els.createTemplateNameError.textContent = '请输入模板名称';
          els.createTemplateNameError.hidden = false;
          els.createTemplateNameInput.classList.add('input-invalid');
          els.createTemplateNameInput.focus();
          return;
        }
      }
      if (!title) {
        els.newTaskError.textContent = '请输入事项标题';
        els.newTaskError.hidden = false;
        els.newTaskTitle.classList.add('input-invalid');
        els.newTaskTitle.focus();
        return;
      }

      // 任务组内新增/编辑一步：不建任务卡，只回填到组草稿；从任务详情进来的直接保存
      if (S.creatingGroupItem) {
        const item = readCreateForm();
        if (item.groupRefMode === 'selected' && !item.groupRefs.length) {
          U.showToast('请选择要引用的前序步骤，或更改接力方式。', { undoable: false });
          return;
        }
        if (!S.groupItemEditId) {
          S.groupDraft.items.push(Object.assign(item, {
            id: 'gitem_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            status: 'pending', logId: null, delivery: null,
          }));
          closeCreateTaskModal();
          return;
        }
        const fromModal = S.groupItemReturnTo === 'modal';
        const result = createSession && await createSession.submit();
        if (!result) return;
        closeCreateTaskModal();
        if (fromModal) {
          U.renderAll();
          U.showToast(result.changed ? '已保存组内步骤的修改' : '没有新的修改', { undoable: result.changed });
        }
        return;
      }

      if (S.editingTemplateId) {
        const result = createSession && await createSession.submit();
        if (!result) return;
        closeCreateTaskModal();
        if (S.createModalBackTarget !== 'manager') openTemplatePickerModal();
        U.showToast(result.changed ? '已保存模板「' + result.record.name + '」的修改' : '没有新的修改', { undoable: result.changed });
        return;
      }

      const fields = readCreateForm();
      if (!fields) return;
      if (fields.schedule?.type === 'recurring') {
        const first = document.getElementById('createCycleStart').valueAsNumber;
        const immediate = document.getElementById('createCycleNow').checked;
        const tpl = Workbench.store.createRecurringTemplate(fields, first, immediate);
        if (!tpl) {
          U.showToast('请输入 1 到 99999999 之间的起始期号');
          return;
        }
        closeCreateTaskModal();
        U.renderAll();
        await U.saveCycleChange(tpl.id, immediate ? '已创建周期模板，等待派发首期' : '已创建周期模板，可在模板管理中查看', true);
        return;
      }
      const created = Workbench.store.createTask(fields);

      if (created) {
        closeCreateTaskModal();
        U.renderAll();
        const schHint = created.schedule ? ('（' + Workbench.store.formatScheduleLabel(created.schedule) + '）') : '';
        U.showToast('已新建待做事项' + schHint, { undoable: true });
      }
    });
  }

  Object.assign(U, {
    closeCreateTaskModal: closeCreateTaskModal,
    openCreateTaskModal: openCreateTaskModal,
    bindCreateEvents: bindCreateEvents,
    closePromptAssetModal: closePromptAssetModal,
    closeTemplatePickerModal: closeTemplatePickerModal,
    isDubbingCategoryId: isDubbingCategoryId,
    isRemotionCategoryId: isRemotionCategoryId,
    loadAndRenderPromptAssetGroups: loadAndRenderPromptAssetGroups,
    openCreateEntryModal: openCreateEntryModal,
    openPromptAssetModal: openPromptAssetModal,
    openSaveTemplateModal: openSaveTemplateModal,
    openTemplateManager: openTemplateManager,
    openTemplatePickerModal: openTemplatePickerModal,
    readAudioOutputMode: readAudioOutputMode,
    readRemotionMode: readRemotionMode,
    renderPromptAssetGroups: renderPromptAssetGroups,
    renderPromptAssetsSection: renderPromptAssetsSection,
    renderTemplateManagerList: renderTemplateManagerList,
    renderTemplatePickerList: renderTemplatePickerList,
    setPromptAssetsState: setPromptAssetsState,
    syncAudioOutputModeRow: syncAudioOutputModeRow,
    syncRemotionModeRow: syncRemotionModeRow,
    toggleDraftPromptAsset: toggleDraftPromptAsset,
  });
})(window);

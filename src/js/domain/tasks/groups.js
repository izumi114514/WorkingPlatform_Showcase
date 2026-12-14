window.Workbench.storeModules.groups = function (state, domain, Workbench) {
  'use strict';
  const { TASKS_KEY, STATUS, PRIORITY_META } = domain.constants;

  function normalizeGroupItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const groupRefs = Array.isArray(raw.groupRefs)
      ? Array.from(new Set(raw.groupRefs.filter(function (id) { return typeof id === 'string' && id; }))) : [];
    const promptTemplateFile = domain.fields.normalizePromptTemplateFile(raw.promptTemplateFile);
    const noteMode = domain.fields.normalizeNoteMode(raw.noteMode, promptTemplateFile);
    return {
      id: raw.id || domain.storage.generateId('gitem'),
      title: title,
      note: String(raw.note || ''),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      priority: PRIORITY_META[raw.priority] ? raw.priority : 'normal',
      categoryId: raw.categoryId || null,
      assigneeId: raw.assigneeId || null,
      inputs: Workbench.taskInputs.normalize(raw.inputs),
      videoPromptAssets: domain.fields.normalizeVideoPromptAssets(raw.videoPromptAssets),
      audioOutputMode: domain.fields.normalizeAudioOutputMode(raw.audioOutputMode),
      reasoningEffort: domain.reasoning.normalizeReasoningEffort(raw.reasoningEffort),
      deliveryContract: domain.delivery.normalizeDeliveryContract(raw.deliveryContract),
      qualityCheck: domain.quality.normalizeQualityCheck(raw.qualityCheck),
      libraryCheck: domain.delivery.normalizeLibraryCheck(raw.libraryCheck),
      remotionMode: domain.fields.normalizeRemotionMode(raw.remotionMode),
      status: raw.status === 'done' ? 'done' : (raw.status === 'failed' ? 'failed' : 'pending'),
      logId: raw.logId || null,
      // 预先声明要引用组内哪些前序步骤的产出（存步骤 id）
      groupRefMode: ['none', 'previous', 'selected'].includes(raw.groupRefMode)
        ? raw.groupRefMode : (groupRefs.length ? 'selected' : 'previous'),
      groupRefs: groupRefs,
      // 本步完成时的交付快照：后续步骤引用它时不依赖执行日志
      delivery: (raw.delivery && typeof raw.delivery === 'object') ? {
        workspaceDir: String(raw.delivery.workspaceDir || ''),
        folderName: String(raw.delivery.folderName || ''),
        files: Array.isArray(raw.delivery.files)
          ? raw.delivery.files.filter(function (p) { return typeof p === 'string'; })
          : [],
        fileGroups: raw.delivery.fileGroups || {},
      } : null,
      // 「从断点重新执行」时没勾选、原样保留的已完成步骤；staleFrom 是它引用到的、这次会更新的步骤
      kept: (raw.status === 'done' && raw.kept && typeof raw.kept === 'object') ? {
        at: Number(raw.kept.at) || 0,
        staleFrom: Array.isArray(raw.kept.staleFrom)
          ? raw.kept.staleFrom.filter(function (id) { return typeof id === 'string' && id; }) : [],
      } : null,
    };
  }

  function normalizeGroupItems(raw, taskId) {
    return (Array.isArray(raw) ? raw : []).map(normalizeGroupItem).filter(Boolean).map(function (item) {
      // Older groups saved the generated relay alongside hand-picked inputs.
      item.inputs = item.inputs.filter(function (ref) { return !taskId || ref.taskId !== taskId; });
      return item;
    });
  }

  function groupRefIds(items, index) {
    const item = items[index];
    if (item.groupRefMode === 'none') return [];
    if (item.groupRefMode === 'previous') return index > 0 ? [items[index - 1].id] : [];
    if (!item.groupRefs.length) throw new Error('步骤「' + item.title + '」请选择要引用的前序步骤。');
    item.groupRefs.forEach(function (id) {
      const source = items.findIndex(function (step) { return step.id === id; });
      if (source < 0) throw new Error('步骤「' + item.title + '」引用的来源已移除，请重新选择。');
      if (source >= index) throw new Error('步骤「' + item.title + '」只能引用前序步骤，请调整顺序或引用。');
    });
    return item.groupRefs;
  }

  function validateGroupItems(items) {
    if (!items.length) throw new Error('请至少添加一个组内步骤。');
    if (new Set(items.map(function (item) { return item.id; })).size !== items.length) {
      throw new Error('模板包含重复步骤，请重新保存模板。');
    }
    items.forEach(function (item, index) { groupRefIds(items, index); });
  }

  function groupStepFields(item) {
    const promptTemplateFile = domain.fields.normalizePromptTemplateFile(item.promptTemplateFile);
    const noteMode = domain.fields.normalizeNoteMode(item.noteMode, promptTemplateFile);
    return {
      runTitle: item.title, note: item.note, noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      priority: item.priority, categoryId: item.categoryId,
      audioOutputMode: item.audioOutputMode, remotionMode: item.remotionMode, reasoningEffort: item.reasoningEffort,
      deliveryContract: domain.delivery.normalizeDeliveryContract(item.deliveryContract),
      qualityCheck: domain.quality.normalizeQualityCheck(item.qualityCheck),
      libraryCheck: domain.delivery.groupStepLibraryCheck(item),
      assigneeId: item.assigneeId, videoPromptAssets: item.videoPromptAssets,
      inputs: item.inputs, sourceTaskId: null, sourceFile: '',
    };
  }

  function syncGroupStep(task) {
    const item = getGroupActiveItem(task);
    task.groupIndex = item ? task.groupItems.indexOf(item) : task.groupItems.length;
    const display = item || task.groupItems[task.groupItems.length - 1];
    if (display) Object.assign(task, groupStepFields(display));
  }

  // 新建任务组：一张组卡承载有先后顺序的多个步骤，逐步手动推进
  function createTaskGroup(payload) {
    const title = String((payload && payload.title) || '').trim();
    if (!title) return null;
    const items = normalizeGroupItems(payload && payload.items).map(resetGroupItem);
    validateGroupItems(items);
    const now = Date.now();
    const alloc = domain.numbering.allocateTaskCode({
      taskLevel: 'group', parentTaskId: null, assigneeId: null, publisherId: null, createdAt: now,
    });
    const first = items[0] || null;
    const task = {
      id: domain.storage.generateId('task'),
      taskCode: alloc.taskCode,
      taskLevel: 'group',
      subIndex: alloc.subIndex,
      numberingRule: 'delivery',
      isGroup: true,
      groupItems: items,
      groupIndex: 0,
      groupRunId: domain.storage.generateId('grun'),
      awaitingNextStep: false,
      autoWorkflow: Boolean(payload && payload.autoWorkflow),
      autoWorkflowHold: false,
      runTitle: first ? first.title : '',
      title: title,
      note: '',
      noteMode: first ? domain.fields.normalizeNoteMode(first.noteMode, first.promptTemplateFile) : 'manual',
      promptTemplateFile: first && domain.fields.normalizeNoteMode(first.noteMode, first.promptTemplateFile) === 'template'
        ? domain.fields.normalizePromptTemplateFile(first.promptTemplateFile) : '',
      status: STATUS.TODO,
      priority: first ? first.priority : 'normal',
      categoryId: first ? first.categoryId : null,
      audioOutputMode: 'separate',
      reasoningEffort: first ? first.reasoningEffort : '',
      deliveryContract: first ? domain.delivery.normalizeDeliveryContract(first.deliveryContract) : null,
      qualityCheck: first ? domain.quality.normalizeQualityCheck(first.qualityCheck) : null,
      remotionMode: first ? first.remotionMode : '',
      assigneeId: first ? first.assigneeId : null,
      sourceTaskId: null,
      sourceFile: '',
      inputs: first ? first.inputs : [],
      videoPromptAssets: first ? first.videoPromptAssets : [],
      publisherType: 'human',
      publisherId: null,
      publisherName: '我',
      parentTaskId: null,
      awaitingSubtasks: false,
      subtaskEvents: [],
      publishedFromKey: null,
      aiResult: null,
      approval: null,
      errorReport: null,
      schedule: null,
      executionLogs: [],
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
      previousStatus: null,
      lastCompletedSignature: null,
      modifiedSinceLastSuccess: false,
    };
    syncGroupStep(task);
    domain.undo.trackUndo(TASKS_KEY, null, task);
    state.tasks.unshift(task);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(task));
  }

  function getGroupActiveItem(task) {
    if (!task || !task.isGroup) return null;
    return (task.groupItems || []).find(function (item) { return item.status !== 'done'; }) || null;
  }

  function resetGroupItem(item) {
    return Object.assign({}, item, { status: 'pending', logId: null, delivery: null, kept: null });
  }

  function resetTaskGroup(taskId) {
    const target = state.tasks.find(function (task) { return task.id === taskId && task.isGroup; });
    if (!target || !target.executionLogs.length || target.executionLogs[0].status === 'running' ||
        (target.approval && target.approval.status === 'pending')) return null;
    domain.undo.trackUndo(TASKS_KEY, target);
    target.groupItems = target.groupItems.map(resetGroupItem);
    target.groupRunId = domain.storage.generateId('grun');
    target.groupRestartPending = true;
    target.status = STATUS.TODO;
    target.startedAt = null;
    target.completedAt = null;
    target.archivedAt = null;
    target.approval = null;
    target.errorReport = null;
    target.aiResult = null;
    target.awaitingNextStep = false;
    target.updatedAt = Date.now();
    syncGroupStep(target);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // -------------------- 任务组模板 --------------------

  const GROUP_TEMPLATES_KEY = 'workbench_group_templates_v1';

  function normalizeGroupTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || raw.title || '').trim();
    if (!name) return null;
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .map(function (item) {
        if (!item) return null;
        return normalizeGroupItem(Object.assign({}, item, {
          // 模板只保留"怎么配"，不保留"跑到哪了"
          status: 'pending',
          logId: null,
          delivery: null,
          // 输入文件引用指向的是原任务那一次的目录，套到新组里会悬空；模板也不记「需要什么素材」，套用后按需重新挂
          inputs: [],
        }));
      })
      .filter(Boolean);
    return {
      id: raw.id || domain.storage.generateId('gtpl'),
      name: name,
      items: items,
      autoWorkflow: Boolean(raw.autoWorkflow),
      createdAt: Number(raw.createdAt) || Date.now(),
    };
  }

  function getGroupTemplates() {    try {
      const raw = JSON.parse(domain.storage.storage().getItem(GROUP_TEMPLATES_KEY) || '[]');
      return (Array.isArray(raw) ? raw : []).map(normalizeGroupTemplate).filter(Boolean);
    } catch (err) {
      return [];
    }
  }

  function saveGroupTemplate(payload, templateId) {
    const list = getGroupTemplates();
    const index = templateId ? list.findIndex(function (tpl) { return tpl.id === templateId; }) : -1;
    if (templateId && index < 0) return null;
    const previous = list[index];
    const next = Object.assign({}, previous && { items: previous.items }, payload);
    const tpl = normalizeGroupTemplate(Object.assign({}, next, {
      name: next.name || next.title || (previous && previous.name),
      id: previous ? previous.id : null,
      createdAt: previous ? previous.createdAt : null,
      // 没传开关（比如从旧入口另存）时沿用模板原来的设置
      autoWorkflow: typeof (payload && payload.autoWorkflow) === 'boolean'
        ? payload.autoWorkflow : Boolean(previous && previous.autoWorkflow),
      items: normalizeGroupItems(next.items, next.taskId),
    }));
    if (!tpl) return null;
    validateGroupItems(tpl.items);
    if (previous) list[index] = tpl;
    else list.unshift(tpl);
    domain.storage.writeStorage(GROUP_TEMPLATES_KEY, list);
    return tpl;
  }

  // 用模板生成一组全新的步骤：id 重新编号，组内引用按「旧 id → 新 id」重映射
  function materializeGroupTemplate(template) {
    const tpl = normalizeGroupTemplate(template);
    if (!tpl) return null;
    const idMap = new Map();
    tpl.items.forEach(function (item) {
      idMap.set(item.id, domain.storage.generateId('gitem'));
    });
    const items = tpl.items.map(function (item) {
      return Object.assign({}, item, {
        id: idMap.get(item.id),
        groupRefs: (item.groupRefs || [])
          .map(function (refId) { return idMap.get(refId) || refId; }),
        status: 'pending',
        logId: null,
        delivery: null,
        inputs: [],
      });
    });
    return { title: tpl.name, items: items, autoWorkflow: tpl.autoWorkflow };
  }

  function deleteGroupTemplate(id) {
    const list = getGroupTemplates();
    const index = list.findIndex(function (tpl) { return tpl.id === id; });
    if (index < 0) return null;
    list.splice(index, 1);
    domain.storage.writeStorage(GROUP_TEMPLATES_KEY, list);
    return id;
  }

  function updateTaskGroup(taskId, payload) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.isGroup) return null;
    // 只传改过的部分，没传的保持最新内容
    const next = Object.assign({ title: target.title, items: target.groupItems }, payload);
    const title = String(next.title || '').trim();
    if (!title) return null;
    const items = normalizeGroupItems(next.items, taskId);
    const savedItems = normalizeGroupItems(target.groupItems, taskId);
    const changed = JSON.stringify(items) !== JSON.stringify(savedItems);
    if (changed) {
      if ((target.executionLogs[0] && target.executionLogs[0].status === 'running') ||
          (target.approval && target.approval.status === 'pending')) {
        throw new Error('任务组正在执行或等待审批，请处理当前步骤后再修改。');
      }
      savedItems.forEach(function (item, i) {
        if (item.status === 'done' && JSON.stringify(items[i]) !== JSON.stringify(item)) {
          throw new Error('已完成的步骤不能改动或调整顺序。');
        }
      });
      if (!getGroupActiveItem(target)) throw new Error('这组已完成，可以从模板新建另一组。');
      validateGroupItems(items);
    }
    domain.undo.trackUndo(TASKS_KEY, target);
    target.title = title;
    target.groupItems = items;
    if (typeof (payload && payload.autoWorkflow) === 'boolean') setAutoWorkflowFlag(target, payload.autoWorkflow);
    syncGroupStep(target);
    target.updatedAt = Date.now();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function setAutoWorkflowFlag(target, on) {
    if (Boolean(target.autoWorkflow) === Boolean(on)) return;
    target.autoWorkflow = Boolean(on);
    // 刚打开时如果正停在「待继续」，由本地服务接着跑；关掉就回到手动推进
    target.autoWorkflowHold = false;
  }

  // 任务详情里单独切换工作流模式（不改步骤）
  function setTaskGroupAutoWorkflow(taskId, on) {
    const target = state.tasks.find(function (t) { return t.id === taskId && t.isGroup; });
    if (!target) return null;
    if (Boolean(target.autoWorkflow) !== Boolean(on)) {
      domain.undo.trackUndo(TASKS_KEY, target);
      setAutoWorkflowFlag(target, on);
      target.updatedAt = Date.now();
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }
    return JSON.parse(JSON.stringify(target));
  }

  // 自动工作流为什么在这一步停下：返回空字符串表示可以自动执行下一步
  function autoWorkflowBlocker(task) {
    if (!task || !task.isGroup || !task.autoWorkflow) return '未开启自动工作流';
    if (task.autoWorkflowHold) return '已从断点重排步骤，请手动继续';
    const latest = (task.executionLogs || [])[0];
    if (task.status === STATUS.IN_PROGRESS && latest && latest.status === 'cancelled' && latest.cancelledBy === 'manual_stop') {
      return '当前步骤已手动切断，请手动重试后再继续';
    }
    if (task.status !== STATUS.IN_PROGRESS || !task.awaitingNextStep) return '当前不在「待继续」';
    if (task.approval && task.approval.status === 'pending') return '等待审批';
    if (task.errorReport && task.errorReport.status === 'open') return '有未处理的报错';
    if (!latest || latest.status !== 'completed') return '上一步没有成功完成';
    if (latest.groupRunId && latest.groupRunId !== task.groupRunId) return '上一步不属于本轮';
    const finished = (task.groupItems || []).find(function (item) { return item.id === latest.groupStepId; });
    if (!finished || finished.status !== 'done') return '上一步没有成功完成';
    const next = getGroupActiveItem(task);
    if (!next) return '全部步骤已完成';
    const member = next.assigneeId ? domain.members.getMemberById(next.assigneeId) : null;
    if (!member) return '下一步还没有指派执行人';
    if (member.type !== 'ai') return '下一步由「' + member.name + '」人工处理';
    if (domain.launch.needsLaunchApproval(member)) {
      return '下一步员工「' + member.name + '」的权限是「向我申请」，需要你确认后执行';
    }
    return '';
  }

  // 把「预先声明的前序步骤」解析成实际交付文件（步骤跑完才知道目录与文件名）
  function buildGroupRefInputs(task, item) {
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const refs = [];
    const index = items.findIndex(function (step) { return step.id === item.id; });
    if (index < 0) throw new Error('找不到本次执行的步骤。');
    const refIds = groupRefIds(items, index);
    refIds.forEach(function (stepId) {
      const step = items.find(function (s) { return s.id === stepId; });
      const log = logs.find(function (entry) {
        return entry.id === step.logId && entry.status === 'completed' &&
          (!entry.groupRunId || entry.groupRunId === task.groupRunId);
      });
      const delivery = step.delivery || log;
      const files = delivery && Array.isArray(delivery.files) ? delivery.files : [];
      const countBefore = refs.length;
      if (step.status !== 'done' || !delivery || !delivery.workspaceDir || !delivery.folderName) {
        throw new Error('步骤「' + item.title + '」需要「' + step.title + '」本轮的已交付文件。');
      }
      files.forEach(function (path) {
        if (typeof path !== 'string' || path.indexOf('结果展示/') !== 0) return;
        if (!Workbench.taskInputs.fileType(path)) return;
        refs.push({
          kind: 'task_file',
          taskId: task.id,
          workspaceDir: delivery.workspaceDir,
          folderName: delivery.folderName,
          relativePath: path,
          group: (delivery.fileGroups && delivery.fileGroups[path]) || '',
        });
      });
      if (refs.length === countBefore) throw new Error('步骤「' + step.title + '」没有可引用的本轮交付文件。');
    });
    return refs;
  }

  // 这一步会不会收到组内前序步骤的交付（接力）
  function groupStepRelays(items, index) {
    const item = items[index];
    if (!item || item.groupRefMode === 'none') return false;
    if (item.groupRefMode === 'previous') return index > 0;
    return Array.isArray(item.groupRefs) && item.groupRefs.length > 0;
  }

  function prepareGroupExecution(task) {
    const item = getGroupActiveItem(task);
    if (!item) throw new Error('任务组没有待执行的步骤。');
    const relayRefs = buildGroupRefInputs(task, item);
    const projected = groupStepFields(item);
    projected.inputs = Workbench.taskInputs.normalize(item.inputs.concat(relayRefs));
    return Object.assign({}, task, projected, { groupStepId: item.id, groupIndex: task.groupItems.indexOf(item) });
  }

  // 推进任务组：当前步骤完成 → 标记 done 并把运行参数切到下一步
  function advanceGroupStep(task, current, logId, payload) {
    current.status = 'done';
    current.logId = logId;
    const delivered = Array.isArray(payload.files) ? payload.files : [];
    current.delivery = {
      workspaceDir: String(payload.workspaceDir || ''),
      folderName: String(payload.folderName || ''),
      files: delivered.filter(function (path) {
        return typeof path === 'string' && path.indexOf('结果展示/') === 0;
      }),
      fileGroups: payload.fileGroups || {},
    };
    syncGroupStep(task);
    return Boolean(getGroupActiveItem(task));
  }

  // 要重新执行的步骤：勾选的已完成步骤 + 所有还没完成的步骤（没跑完的一定要跑）。
  // 传一个步骤 id（旧用法）表示这一步和它后面的步骤全部重跑。
  function groupRerunIds(items, selection) {
    const picked = new Set();
    if (typeof selection === 'string') {
      const start = items.findIndex(function (item) { return item.id === selection; });
      if (start < 0) return null;
      items.slice(start).forEach(function (item) { picked.add(item.id); });
    } else if (Array.isArray(selection)) {
      selection.forEach(function (id) { picked.add(id); });
      if (items.filter(function (item) { return picked.has(item.id); }).length !== picked.size) return null;
    } else {
      return null;
    }
    items.forEach(function (item) { if (item.status !== 'done') picked.add(item.id); });
    return picked;
  }

  // 重跑一部分步骤时，保留下来的已完成步骤里，哪些用的是会被重跑步骤的旧产出（含间接：引用了另一个沿用旧产出的步骤）。
  // 返回 { 步骤 id: [它引用到的、会更新或本身是旧产出的步骤 id] }，供选步窗提醒。
  function getGroupRewindStaleSteps(task, selection) {
    const items = (task && Array.isArray(task.groupItems)) ? task.groupItems : [];
    const rerun = groupRerunIds(items, selection);
    const result = {};
    if (!rerun) return result;
    items.forEach(function (item, index) {
      if (rerun.has(item.id) || item.status !== 'done') return;
      let refs = [];
      try { refs = groupRefIds(items, index); } catch (e) { refs = []; }
      const sources = refs.filter(function (id) { return rerun.has(id) || result[id]; });
      if (sources.length) result[item.id] = sources;
    });
    return result;
  }

  // 从断点重新执行：勾选的步骤回到「待执行」，没勾的已完成步骤和交付保持不变（第一个重跑步骤之后保留的标为「本次沿用」）。
  // 执行时自动跳过保留的步骤；仍在本轮里接着记步数。未处理的报错记为「已重新执行」。
  function rewindTaskGroup(taskId, selection, note) {
    const target = state.tasks.find(function (t) { return t.id === taskId && t.isGroup; });
    if (!target) return null;
    const latest = (target.executionLogs || [])[0];
    if ((latest && latest.status === 'running') || (target.approval && target.approval.status === 'pending')) return null;
    const items = target.groupItems || [];
    const rerun = groupRerunIds(items, selection);
    if (!rerun || !rerun.size) return null;
    const index = items.findIndex(function (item) { return rerun.has(item.id); });
    const stale = getGroupRewindStaleSteps(target, Array.from(rerun));
    const now = Date.now();
    const kept = [];

    domain.undo.trackUndo(TASKS_KEY, target);
    target.groupItems = items.map(function (item, i) {
      if (rerun.has(item.id)) return resetGroupItem(item);
      if (i < index) return item;
      kept.push(i + 1);
      return Object.assign({}, item, { kept: { at: now, staleFrom: stale[item.id] || [] } });
    });
    if (target.errorReport && target.errorReport.status === 'open') {
      const text = String(note || '').trim();
      const head = '从第 ' + (index + 1) + ' 步「' + items[index].title + '」重新执行' +
        (kept.length ? '，沿用第 ' + kept.join('、') + ' 步' : '');
      domain.errors.settleErrorReport(target, 'retried', head + (text ? '：' + text : ''));
    }
    target.status = STATUS.IN_PROGRESS;
    target.completedAt = null;
    target.archivedAt = null;
    target.approval = null;
    target.awaitingNextStep = true;
    target.autoWorkflowHold = true;
    target.updatedAt = Date.now();
    syncGroupStep(target);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  return {
    normalizeGroupItems, syncGroupStep, createTaskGroup, getGroupActiveItem, resetTaskGroup,
    GROUP_TEMPLATES_KEY, getGroupTemplates, saveGroupTemplate, materializeGroupTemplate,
    deleteGroupTemplate, updateTaskGroup, setTaskGroupAutoWorkflow, autoWorkflowBlocker,
    buildGroupRefInputs, groupStepRelays, prepareGroupExecution, advanceGroupStep,
    getGroupRewindStaleSteps, rewindTaskGroup
  };
};

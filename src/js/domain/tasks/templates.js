window.Workbench.storeModules.templates = function (state, domain, Workbench) {
  'use strict';
  const { TASK_TEMPLATES_KEY, PRIORITY_META } = domain.constants;

  // -------------------- 任务模板 CRUD --------------------

  // 一条任务「要做什么」的全部设置。从任务、模板或上一期复制时都按这份清单取，
  // 新增设置只需加在这里，各入口只另外说明自己要重置的内容（标题、排程、发布人等）
  const TASK_INPUT_FIELDS = [
    'title', 'note', 'noteMode', 'promptTemplateFile', 'taskLevel', 'parentTaskId', 'priority', 'categoryId',
    'audioOutputMode', 'remotionMode', 'reasoningEffort', 'deliveryContract', 'qualityCheck', 'assigneeId',
    'sourceTaskId', 'sourceFile', 'inputs', 'videoPromptAssets',
  ];

  function pickTaskInput(source) {
    const input = {};
    TASK_INPUT_FIELDS.forEach(function (key) { input[key] = source[key]; });
    return JSON.parse(JSON.stringify(input));
  }

  // 按模板直接创建任务时交给 createTask 的内容
  // 单次定时的时间已经过了就不带入，否则新任务会在下一轮巡检时马上执行
  function getTemplateTaskInput(template) {
    const tpl = normalizeTaskTemplate(template);
    return tpl && Object.assign(pickTaskInput(tpl), {
      schedule: isScheduleOverdue(tpl.schedule) || tpl.schedule?.type === 'recurring' ? null : tpl.schedule,
      parentTaskId: tpl.schedule?.type === 'recurring' ? null : tpl.parentTaskId,
    });
  }

  function isScheduleOverdue(schedule) {
    const s = domain.recurring.normalizeSchedule(schedule);
    return Boolean(s && s.type === 'once' && s.runAt <= Date.now());
  }

  function normalizeTemplateSchedule(raw) {
    const s = domain.recurring.normalizeSchedule(raw);
    if (!s) return null;
    if (s.type === 'once') {
      return { type: 'once', runAt: s.runAt, lastTriggeredAt: null };
    }
    if (s.type === 'recurring') {
      return {
        type: 'recurring',
        frequency: s.frequency,
        weekday: s.weekday,
        dayOfMonth: s.dayOfMonth,
        hour: s.hour,
        minute: s.minute,
        configuredAt: null,
        lastTriggeredSlot: '',
        lastTriggeredAt: null,
      };
    }
    return null;
  }

  function normalizeTaskTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    const name = String(raw.name || title || '').trim();
    if (!name && !title) return null;
    const createdAt = Number(raw.createdAt) || Date.now();
    const schedule = normalizeTemplateSchedule(raw.schedule);
    const promptTemplateFile = domain.fields.normalizePromptTemplateFile(raw.promptTemplateFile);
    const noteMode = domain.fields.normalizeNoteMode(raw.noteMode, promptTemplateFile);
    return {
      id: raw.id || domain.storage.generateId('tpl'),
      name: name || title,
      title: title || name,
      note: String(raw.note || '').trim(),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      taskLevel: raw.taskLevel === 'sub' ? 'sub' : 'main',
      parentTaskId: typeof raw.parentTaskId === 'string' && raw.parentTaskId.trim() ? raw.parentTaskId.trim() : null,
      priority: PRIORITY_META[raw.priority] ? raw.priority : 'normal',
      categoryId: typeof raw.categoryId === 'string' && raw.categoryId.trim() ? raw.categoryId.trim() : null,
      audioOutputMode: domain.fields.normalizeAudioOutputMode(raw.audioOutputMode),
      reasoningEffort: domain.reasoning.normalizeReasoningEffort(raw.reasoningEffort),
      deliveryContract: domain.delivery.normalizeDeliveryContract(raw.deliveryContract),
      qualityCheck: domain.quality.normalizeQualityCheck(raw.qualityCheck),
      remotionMode: domain.fields.normalizeRemotionMode(raw.remotionMode),
      assigneeId: typeof raw.assigneeId === 'string' && raw.assigneeId.trim() ? raw.assigneeId.trim() : null,
      sourceTaskId: typeof raw.sourceTaskId === 'string' && raw.sourceTaskId.trim() ? raw.sourceTaskId.trim() : null,
      sourceFile: typeof raw.sourceFile === 'string' ? raw.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(raw.inputs),
      videoPromptAssets: domain.fields.normalizeVideoPromptAssets(raw.videoPromptAssets),
      schedule,
      ...domain.templateCycles.cycleFields(raw, schedule),
      createdAt: createdAt,
      updatedAt: Number(raw.updatedAt) || createdAt,
    };
  }

  function getTaskTemplates() {
    return domain.storage.cloneList(state.taskTemplates);
  }

  function getTaskTemplateById(id) {
    const found = state.taskTemplates.find(function (tpl) { return tpl.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createTaskTemplate(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const now = Date.now();
    const tpl = normalizeTaskTemplate(Object.assign({}, payload, {
      id: domain.storage.generateId('tpl'),
      createdAt: now,
      updatedAt: now,
    }));
    if (!tpl) return null;
    domain.templateCycles.configure(tpl, null, now);
    domain.undo.trackUndo(TASK_TEMPLATES_KEY, null, tpl);
    state.taskTemplates.unshift(tpl);
    domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    return JSON.parse(JSON.stringify(tpl));
  }

  function createTaskTemplateFromTask(taskId, customName) {
    const task = state.tasks.find(function (t) { return t.id === taskId; });
    if (!task) return null;
    const name = String(customName || '').trim() || task.title;
    return createTaskTemplate(Object.assign(pickTaskInput(task), {
      name: name,
      schedule: task.schedule || null,
    }));
  }

  function updateTaskTemplate(id, payload) {
    const idx = state.taskTemplates.findIndex(function (tpl) { return tpl.id === id; });
    if (idx === -1 || !payload || typeof payload !== 'object') return null;
    const prev = state.taskTemplates[idx];
    const now = Date.now();
    const updated = normalizeTaskTemplate(Object.assign({}, prev, payload, {
      id: prev.id,
      createdAt: prev.createdAt,
      updatedAt: now,
    }));
    if (!updated) return null;
    domain.templateCycles.configure(updated, prev, now);
    domain.undo.trackUndo(TASK_TEMPLATES_KEY, prev, updated);
    state.taskTemplates[idx] = updated;
    domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    return JSON.parse(JSON.stringify(updated));
  }

  function deleteTaskTemplate(id) {
    const idx = state.taskTemplates.findIndex(function (tpl) { return tpl.id === id; });
    if (idx === -1) return null;
    domain.undo.trackUndo(TASK_TEMPLATES_KEY, state.taskTemplates[idx], null, idx);
    const removed = state.taskTemplates.splice(idx, 1)[0];
    domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    return JSON.parse(JSON.stringify(removed));
  }

  return {
    pickTaskInput, getTemplateTaskInput, isScheduleOverdue, normalizeTemplateSchedule,
    normalizeTaskTemplate, getTaskTemplates, getTaskTemplateById, createTaskTemplate,
    createTaskTemplateFromTask, updateTaskTemplate, deleteTaskTemplate
  };
};

window.Workbench.storeModules.tasks = function (state, domain, Workbench) {
  'use strict';
  const { TASKS_KEY, STATUS, PRIORITY_META } = domain.constants;

  // -------------------- 任务 CRUD --------------------

  function getTasks() {
    return domain.storage.cloneList(state.tasks);
  }

  function getTaskById(id) {
    const found = state.tasks.find(function (t) { return t.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function resolveAssigneeId(assigneeId) {
    return state.members.some(function (m) { return m.id === assigneeId; }) ? assigneeId : null;
  }

  function resolveCategoryId(categoryId) {
    if (!categoryId) return null;
    const exists = state.categories.some(function (c) { return c.id === categoryId; });
    return exists ? categoryId : null;
  }

  function createTask(payload) {
    const title = (payload.title || '').trim();
    if (!title) return null;    const now = Date.now();
    const priority = PRIORITY_META[payload.priority] ? payload.priority : 'normal';
    const assigneeId = resolveAssigneeId(payload.assigneeId);

    const createdSchedule = domain.recurring.normalizeSchedule(payload.schedule);
    if (createdSchedule && createdSchedule.type === 'recurring' && !createdSchedule.configuredAt) {
      createdSchedule.configuredAt = now;
    }

    const owner = domain.members.getOwnerMember();
    const publisherType = payload.publisherType === 'ai' ? 'ai' : 'human';
    const publisherId = typeof payload.publisherId === 'string' && payload.publisherId.trim()
      ? payload.publisherId.trim()
      : (publisherType === 'human' && owner ? owner.id : null);
    const publisherName = typeof payload.publisherName === 'string' && payload.publisherName.trim()
      ? payload.publisherName.trim()
      : (publisherType === 'ai' ? 'AI 主管' : ((owner && owner.name) || '我'));

    const parentTaskId = typeof payload.parentTaskId === 'string' && payload.parentTaskId.trim()
      ? payload.parentTaskId.trim()
      : null;
    const taskLevel = payload.taskLevel === 'sub' ? 'sub' : 'main';
    // 层级约束：仅保留 M（主任务）→ S（子任务）两级，禁止在 S 级子任务下创建三级子任务
    if (taskLevel === 'sub' && parentTaskId) {
      const parentObj = state.tasks.find(function (t) { return t && t.id === parentTaskId; });
      if (domain.supervisor.isSubtaskRecord(parentObj)) {
        return null;
      }
    }
    const alloc = domain.numbering.allocateTaskCode({
      taskLevel: taskLevel,
      parentTaskId: taskLevel === 'sub' ? parentTaskId : null,
      assigneeId: assigneeId,
      publisherId: publisherId,
      createdAt: now,
    });

    const createdPromptFile = domain.fields.normalizePromptTemplateFile(payload.promptTemplateFile);
    const createdNoteMode = domain.fields.normalizeNoteMode(payload.noteMode, createdPromptFile);
    const task = {
      id: domain.storage.generateId('task'),
      taskCode: alloc.taskCode,
      taskLevel: taskLevel,
      subIndex: alloc.subIndex,
      numberingRule: payload.numberingRule === 'legacy' ? 'legacy' : 'delivery',
      title: title,
      note: (payload.note || '').trim(),
      noteMode: createdNoteMode,
      promptTemplateFile: createdNoteMode === 'template' ? createdPromptFile : '',
      status: STATUS.TODO,
      priority: priority,
      categoryId: resolveCategoryId(payload.categoryId),
      audioOutputMode: domain.fields.normalizeAudioOutputMode(payload.audioOutputMode),
      reasoningEffort: domain.reasoning.normalizeReasoningEffort(payload.reasoningEffort),
      deliveryContract: domain.delivery.normalizeDeliveryContract(payload.deliveryContract),
      qualityCheck: domain.quality.normalizeQualityCheck(payload.qualityCheck),
      remotionMode: domain.fields.normalizeRemotionMode(payload.remotionMode),
      assigneeId: assigneeId,
      sourceTaskId: typeof payload.sourceTaskId === 'string' && payload.sourceTaskId.trim() ? payload.sourceTaskId.trim() : null,
      sourceFile: typeof payload.sourceFile === 'string' ? payload.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(payload.inputs),
      videoPromptAssets: domain.fields.normalizeVideoPromptAssets(payload.videoPromptAssets),
      publisherType: publisherType,
      publisherId: publisherId,
      publisherName: publisherName,
      parentTaskId: taskLevel === 'sub' ? parentTaskId : null,
      awaitingSubtasks: false,
      subtaskEvents: [],
      publishedFromKey: typeof payload.publishedFromKey === 'string' && payload.publishedFromKey.trim() ? payload.publishedFromKey.trim() : null,
      aiResult: null,
      approval: null,
      errorReport: null,
      schedule: createdSchedule,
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

    domain.undo.trackUndo(TASKS_KEY, null, task);
    state.tasks.unshift(task);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (task.taskLevel === 'sub' && task.parentTaskId) {
      domain.review.syncParentMainTaskProgress(task.parentTaskId, {
        type: 'dispatched',
        subtaskId: task.id,
        subtaskTitle: task.title,
        message: '新增关联必做子任务「' + task.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(task));
  }

  function updateTask(id, updates) {
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    if (target.isGroup && 'assigneeId' in updates &&
        ((target.executionLogs[0] && target.executionLogs[0].status === 'running') ||
         (target.approval && target.approval.status === 'pending'))) return null;

    const title = 'title' in updates ? (updates.title || '').trim() : target.title;
    if (!title) return null;

    domain.undo.trackUndo(TASKS_KEY, target);
    const beforeSig = domain.fields.buildTaskContentSignature(target);
    const beforeParentId = target.parentTaskId || null;
    target.title = title;
    if ('note' in updates) target.note = (updates.note || '').trim();
    if ('noteMode' in updates || 'promptTemplateFile' in updates) {
      const nextPromptFile = domain.fields.normalizePromptTemplateFile(
        'promptTemplateFile' in updates ? updates.promptTemplateFile : target.promptTemplateFile
      );
      const nextNoteMode = domain.fields.normalizeNoteMode(
        'noteMode' in updates ? updates.noteMode : target.noteMode,
        nextPromptFile
      );
      target.noteMode = nextNoteMode;
      target.promptTemplateFile = nextNoteMode === 'template' ? nextPromptFile : '';
    }
    if (PRIORITY_META[updates.priority]) {
      target.priority = updates.priority;
    }
    if (!target.isGroup && ('taskLevel' in updates || 'parentTaskId' in updates)) {
      const prevLevel = target.taskLevel === 'sub' ? 'sub' : 'main';
      const prevParent = target.parentTaskId || null;
      const nextLevel = 'taskLevel' in updates
        ? (updates.taskLevel === 'sub' ? 'sub' : 'main')
        : prevLevel;
      let nextParent = prevParent;
      if (nextLevel === 'main') {
        nextParent = null;
      } else if ('parentTaskId' in updates) {
        const rawPar = typeof updates.parentTaskId === 'string' ? updates.parentTaskId.trim() : '';
        nextParent = rawPar && rawPar !== target.id ? rawPar : null;
      }
      target.taskLevel = nextLevel;
      target.parentTaskId = nextParent;
      if (nextLevel !== prevLevel || nextParent !== prevParent || !target.taskCode) {
        const reAlloc = domain.numbering.allocateTaskCode({
          taskLevel: nextLevel,
          parentTaskId: nextParent,
          assigneeId: ('assigneeId' in updates ? updates.assigneeId : target.assigneeId),
          publisherId: target.publisherId,
          createdAt: target.createdAt,
        });
        target.taskCode = reAlloc.taskCode;
        target.subIndex = reAlloc.subIndex;
      }
    }
    if ('categoryId' in updates) {
      target.categoryId = resolveCategoryId(updates.categoryId);
    }
    if ('audioOutputMode' in updates) {
      target.audioOutputMode = domain.fields.normalizeAudioOutputMode(updates.audioOutputMode);
    }
    if ('remotionMode' in updates) {
      target.remotionMode = domain.fields.normalizeRemotionMode(updates.remotionMode);
    }
    if ('reasoningEffort' in updates) {
      target.reasoningEffort = domain.reasoning.normalizeReasoningEffort(updates.reasoningEffort);
    }
    if ('deliveryContract' in updates) {
      target.deliveryContract = domain.delivery.normalizeDeliveryContract(updates.deliveryContract);
    }
    if ('qualityCheck' in updates) {
      target.qualityCheck = domain.quality.normalizeQualityCheck(updates.qualityCheck);
    }
    if ('sourceTaskId' in updates) {
      const rawSrc = typeof updates.sourceTaskId === 'string' ? updates.sourceTaskId.trim() : '';
      target.sourceTaskId = rawSrc && rawSrc !== target.id ? rawSrc : null;
    }
    if ('sourceFile' in updates) {
      target.sourceFile = String(updates.sourceFile || '').trim();
    }
    if ('inputs' in updates) {
      target.inputs = Workbench.taskInputs.normalize(updates.inputs);
    }
    if ('videoPromptAssets' in updates) {
      target.videoPromptAssets = domain.fields.normalizeVideoPromptAssets(updates.videoPromptAssets);
    }
    if ('assigneeId' in updates) {
      target.assigneeId = resolveAssigneeId(updates.assigneeId);
      // 任务组：卡片上的指派只是当前步骤的镜像，改卡片时同步写回当前步骤，
      // 否则推进到下一步就会被步骤自身的指派覆盖，"改了人却不生效"。
      if (target.isGroup) {
        const activeStep = domain.groups.getGroupActiveItem(target);
        if (activeStep) {
          activeStep.assigneeId = target.assigneeId;
        }
      }
    }
    if ('schedule' in updates && !target.sourceTemplateId && !target.cycleClosed) {
      const nextSchedule = domain.recurring.normalizeSchedule(updates.schedule);
      // 若重新调整了单次定时时间，重置触发标记使其可按新时间触发
      if (
        nextSchedule &&
        nextSchedule.type === 'once' &&
        target.schedule &&
        target.schedule.type === 'once' &&
        target.schedule.runAt === nextSchedule.runAt
      ) {
        nextSchedule.lastTriggeredAt = target.schedule.lastTriggeredAt || null;
      } else if (
        nextSchedule &&
        nextSchedule.type === 'recurring' &&
        target.schedule &&
        target.schedule.type === 'recurring'
      ) {
        const sameRecurringRule = (
          target.schedule.frequency === nextSchedule.frequency &&
          target.schedule.weekday === nextSchedule.weekday &&
          target.schedule.dayOfMonth === nextSchedule.dayOfMonth &&
          target.schedule.hour === nextSchedule.hour &&
          target.schedule.minute === nextSchedule.minute
        );
        if (sameRecurringRule) {
          nextSchedule.configuredAt = target.schedule.configuredAt || target.createdAt || Date.now();
          nextSchedule.lastTriggeredSlot = target.schedule.lastTriggeredSlot || '';
          nextSchedule.lastTriggeredAt = target.schedule.lastTriggeredAt || null;
        } else {
          nextSchedule.configuredAt = Date.now();
          nextSchedule.lastTriggeredSlot = '';
          nextSchedule.lastTriggeredAt = null;
        }
      } else if (nextSchedule && nextSchedule.type === 'recurring') {
        nextSchedule.configuredAt = nextSchedule.configuredAt || Date.now();
      }
      target.schedule = nextSchedule;
      if (nextSchedule?.type === 'recurring') domain.templateCycles.adoptLegacy(target, Date.now());
    }
    if (domain.fields.buildTaskContentSignature(target) !== beforeSig) {
      target.modifiedSinceLastSuccess = true;
    }
    target.updatedAt = Date.now();

    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    // 子任务换了主任务：原来的主任务不再等它，新的主任务开始等它，两边的进度和状态都要重算
    if ((target.parentTaskId || null) !== beforeParentId) {
      if (beforeParentId) {
        domain.review.syncParentMainTaskProgress(beforeParentId, {
          type: 'subtask_detached', subtaskId: target.id, subtaskTitle: target.title,
          message: '子任务「' + target.title + '」已移出本任务，不再等待',
        });
      }
      if (target.parentTaskId) {
        domain.review.syncParentMainTaskProgress(target.parentTaskId, {
          type: 'dispatched', subtaskId: target.id, subtaskTitle: target.title,
          message: '新增关联必做子任务「' + target.title + '」',
        });
      }
    }
    return JSON.parse(JSON.stringify(target));
  }

  // 星标收藏开关。只记收藏时间，不改 updatedAt（不影响排序和归档时间），也不占用撤销记录；
  // 复制、周期新卡都通过 createTask 新建，不会带上收藏。
  function setTaskStarred(id, starred) {
    const target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    const next = Boolean(starred);
    if (Boolean(target.starred) !== next) {
      target.starred = next;
      target.starredAt = next ? Date.now() : null;
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }
    return JSON.parse(JSON.stringify(target));
  }

  return {
    getTasks, getTaskById, createTask, updateTask, setTaskStarred
  };
};

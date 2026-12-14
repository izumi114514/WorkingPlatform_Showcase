window.Workbench.storeModules.fields = function (state, domain, Workbench) {
  'use strict';
  const { TASKS_KEY, TASK_TEMPLATES_KEY, STATUS, STATUS_META, PRIORITY_META } = domain.constants;

  function normalizeVideoPromptAssets(list) {
    if (!Array.isArray(list)) return [];
    const seen = {};
    const out = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const relPath = typeof item.relPath === 'string' ? item.relPath.trim() : '';
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      const name = typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : (relPath ? relPath.split('/').pop() : '');
      if (!name || (!relPath && !content)) return;
      const dedupeKey = relPath || ('inline:' + name + ':' + content.slice(0, 40));
      if (seen[dedupeKey]) return;
      seen[dedupeKey] = true;
      const clean = {
        relPath: relPath,
        name: name,
        chars: Number(item.chars) || (content ? content.length : 0),
        preview: typeof item.preview === 'string' ? item.preview.slice(0, 80) : (content ? content.replace(/\s+/g, ' ').slice(0, 72) : ''),
      };
      if (content) clean.content = content;
      out.push(clean);
    });
    return out;
  }

  function normalizeAudioOutputMode(val) {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'merged' || s === 'merge') return 'merged';
    if (s === 'separate' || s === 'split') return 'separate';
    return '';
  }

  function normalizeRemotionMode(val) {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'freeform' || s === 'free' || s === 'tsx') return 'freeform';
    if (s === 'briefing2' || s === 'newsbriefing2' || s === 'news_briefing_2') return 'briefing2';
    if (s === 'briefing' || s === 'newsbriefing') return 'briefing';
    if (s === 'template' || s === 'newsflash') return 'template';
    return '';
  }

  function normalizePromptTemplateFile(val) {
    const s = String(val || '').trim();
    if (!s || /[\\:\x00-\x1f]/.test(s) || s.startsWith('/') || s.endsWith('/')) return '';
    const parts = s.split('/');
    if (parts.length > 6 || parts.some(function (p) { return !p || p === '.' || p === '..'; })) return '';
    return parts.join('/').slice(0, 200);
  }

  function normalizeNoteMode(val, file) {
    const cleanFile = normalizePromptTemplateFile(file);
    return String(val || '').trim().toLowerCase() === 'template' && cleanFile ? 'template' : 'manual';
  }

  // 当提示词库里的 .txt 文件被重命名或拖拽进/出子文件夹时，同步更新所有已绑定任务、模板和任务组步骤的引用路径
  function rebindPromptTemplateFile(oldPath, newPath) {
    const from = normalizePromptTemplateFile(oldPath);
    const to = normalizePromptTemplateFile(newPath);
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) return 0;
    const match = function (val) { return String(val || '').toLowerCase() === from.toLowerCase(); };
    let changedTasks = false;
    let changedTemplates = false;
    let changedGroupTemplates = false;
    let count = 0;

    state.tasks.forEach(function (t) {
      let touched = false;
      if (t.noteMode === 'template' && match(t.promptTemplateFile)) {
        t.promptTemplateFile = to;
        touched = true;
        count += 1;
      }
      if (Array.isArray(t.groupItems)) {
        t.groupItems.forEach(function (item) {
          if (item && item.noteMode === 'template' && match(item.promptTemplateFile)) {
            item.promptTemplateFile = to;
            touched = true;
            count += 1;
          }
        });
      }
      if (touched) changedTasks = true;
    });
    state.taskTemplates.forEach(function (tpl) {
      if (tpl && tpl.noteMode === 'template' && match(tpl.promptTemplateFile)) {
        tpl.promptTemplateFile = to;
        changedTemplates = true;
        count += 1;
      }
    });
    const groupTplList = domain.groups.getGroupTemplates();
    groupTplList.forEach(function (gt) {
      if (gt && Array.isArray(gt.items)) {
        gt.items.forEach(function (item) {
          if (item && item.noteMode === 'template' && match(item.promptTemplateFile)) {
            item.promptTemplateFile = to;
            changedGroupTemplates = true;
            count += 1;
          }
        });
      }
    });

    if (changedTasks) domain.storage.writeStorage(TASKS_KEY, state.tasks);
    if (changedTemplates) domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    if (changedGroupTemplates) domain.storage.writeStorage(domain.groups.GROUP_TEMPLATES_KEY, groupTplList);
    return count;
  }

  function buildTaskContentSignature(task) {
    if (!task) return '';
    const assignee = task.assigneeId
      ? state.members.find(function (m) { return m.id === task.assigneeId; })
      : null;
    const effectiveModel = domain.providers.getMemberModelId(assignee) || null;
    const assets = normalizeVideoPromptAssets(task.videoPromptAssets).map(function (a) {
      return a.relPath || a.name;
    });
    const inputs = Workbench.taskInputs.normalize(task.inputs);
    const tplFile = normalizePromptTemplateFile(task.promptTemplateFile);
    const noteMode = normalizeNoteMode(task.noteMode, tplFile);
    return JSON.stringify({
      title: String(task.title || '').trim(),
      note: String(task.note || '').trim(),
      noteMode: noteMode === 'template' ? 'template' : undefined,
      promptTemplateFile: noteMode === 'template' ? tplFile : undefined,
      priority: PRIORITY_META[task.priority] ? task.priority : 'normal',
      categoryId: task.categoryId || null,
      audioOutputMode: normalizeAudioOutputMode(task.audioOutputMode),
      reasoningEffort: domain.reasoning.normalizeReasoningEffort(task.reasoningEffort),
      deliveryContract: domain.delivery.normalizeDeliveryContract(task.deliveryContract) || undefined,
      remotionMode: normalizeRemotionMode(task.remotionMode),
      assigneeId: task.assigneeId || null,
      sourceTaskId: task.sourceTaskId || null,
      inputs: inputs.length ? inputs : undefined,
      videoPromptAssets: assets,
      modelId: effectiveModel,
    });
  }

  function hasUnmodifiedSuccessfulExecution(task) {
    if (!task || !Array.isArray(task.executionLogs)) return false;
    const hasCompletedRun = task.executionLogs.some(function (l) {
      return l && l.status === 'completed';
    });
    if (!hasCompletedRun) return false;
    if (task.modifiedSinceLastSuccess) return false;
    const curSig = buildTaskContentSignature(task);
    if (task.lastCompletedSignature) {
      return task.lastCompletedSignature === curSig;
    }
    return true;
  }

  function normalizeTask(t) {
    const status = STATUS_META[t.status] ? t.status : STATUS.TODO;
    const createdAt = t.createdAt || Date.now();
    const updatedAt = t.updatedAt || createdAt;

    // 兼容旧版：旧版「已完成」把完成时间写在 archivedAt，迁移为 completedAt
    let completedAt = t.completedAt || null;
    let archivedAt = t.archivedAt || null;
    if (status === STATUS.DONE && !completedAt) {
      completedAt = archivedAt || updatedAt;
      archivedAt = null;
    } else if (status === STATUS.ARCHIVED && !archivedAt) {
      archivedAt = updatedAt;
    }

    const owner = domain.members.getOwnerMember();
    const publisherType = t.publisherType === 'ai' ? 'ai' : 'human';
    const publisherId = typeof t.publisherId === 'string' && t.publisherId.trim()
      ? t.publisherId.trim()
      : (publisherType === 'human' && owner ? owner.id : null);
    const publisherName = typeof t.publisherName === 'string' && t.publisherName.trim()
      ? t.publisherName.trim()
      : (publisherType === 'ai' ? 'AI 主管' : ((owner && owner.name) || '我'));

    const parentTaskId = typeof t.parentTaskId === 'string' && t.parentTaskId.trim() ? t.parentTaskId.trim() : null;
    const taskLevel = (t.taskLevel === 'group' || t.isGroup)
      ? 'group'
      : ((t.taskLevel === 'sub' || (!t.taskLevel && Boolean(parentTaskId))) ? 'sub' : 'main');
    let taskCode = typeof t.taskCode === 'string' ? t.taskCode.trim() : '';
    // 旧的任务组编号是 M0，归一成 G0
    if (taskLevel === 'group' && /_M\d+$/i.test(taskCode)) {
      taskCode = taskCode.replace(/_M(\d+)$/i, '_G$1');
    }
    const rawSubIdx = parseInt(t.subIndex, 10);
    const parsedFromCode = taskCode.match(/_[MSG](\d+)$/i);
    const subIndex = Number.isFinite(rawSubIdx) && rawSubIdx >= 0
      ? rawSubIdx
      : (parsedFromCode ? parseInt(parsedFromCode[1], 10) : (taskLevel === 'sub' ? 1 : 0));

    const logs = Array.isArray(t.executionLogs) ? t.executionLogs : [];
    const promptTemplateFile = normalizePromptTemplateFile(t.promptTemplateFile);
    const noteMode = normalizeNoteMode(t.noteMode, promptTemplateFile);
    const normalized = {
      id: t.id || domain.storage.generateId('task'),
      taskCode: taskCode,
      taskLevel: taskLevel,
      subIndex: subIndex,
      title: String(t.title || ''),
      note: String(t.note || ''),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      status: status,
      priority: PRIORITY_META[t.priority] ? t.priority : 'normal',
      categoryId: t.categoryId || null,
      audioOutputMode: normalizeAudioOutputMode(t.audioOutputMode),
      reasoningEffort: domain.reasoning.normalizeReasoningEffort(t.reasoningEffort),
      deliveryContract: domain.delivery.normalizeDeliveryContract(t.deliveryContract),
      qualityCheck: domain.quality.normalizeQualityCheck(t.qualityCheck),
      ...(t.qualityFollowUp && typeof t.qualityFollowUp === 'object' ? { qualityFollowUp: t.qualityFollowUp } : {}),
      remotionMode: normalizeRemotionMode(t.remotionMode),
      assigneeId: t.assigneeId || null,
      sourceTaskId: typeof t.sourceTaskId === 'string' && t.sourceTaskId.trim() ? t.sourceTaskId.trim() : null,
      sourceFile: typeof t.sourceFile === 'string' ? t.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(t.inputs),
      videoPromptAssets: normalizeVideoPromptAssets(t.videoPromptAssets),
      publisherType: publisherType,
      publisherId: publisherId,
      publisherName: publisherName,
      parentTaskId: parentTaskId,
      awaitingSubtasks: Boolean(t.awaitingSubtasks),
      subtaskEvents: Array.isArray(t.subtaskEvents) ? t.subtaskEvents : [],
      publishedFromKey: typeof t.publishedFromKey === 'string' && t.publishedFromKey.trim() ? t.publishedFromKey.trim() : null,
      autoDelegated: t.autoDelegated === true,
      // 这里只整理格式，不改评议结论：同步数据时也会走到这里，评议可能正在进行。中断的评议由 expireSupervisorReview 处理
      supervisorReviews: (Array.isArray(t.supervisorReviews) ? t.supervisorReviews : []).filter(Boolean),
      aiResult: t.aiResult || null,
      approval: t.approval || null,
      errorReport: t.errorReport || null,
      schedule: domain.recurring.normalizeSchedule(t.schedule),
      executionLogs: logs,
      createdAt: createdAt,
      updatedAt: updatedAt,
      startedAt: t.startedAt || null,
      completedAt: completedAt,
      archivedAt: archivedAt,
      deletedAt: status === STATUS.DELETED ? (t.deletedAt || updatedAt) : null,
      ...(t.outputsClearedAt ? { outputsClearedAt: t.outputsClearedAt } : {}),
      previousStatus: t.previousStatus || null,
      lastCompletedSignature: typeof t.lastCompletedSignature === 'string' ? t.lastCompletedSignature : null,
      modifiedSinceLastSuccess: Boolean(t.modifiedSinceLastSuccess),
      numberingRule: t.numberingRule === 'delivery' ? 'delivery' : 'legacy',
      ...(t.sourceTemplateId ? { sourceTemplateId: t.sourceTemplateId,
        plannedAt: Number(t.plannedAt) || null, cyclePending: t.cyclePending === true } : {}),
      cycleIndex: Number(t.cycleIndex) >= 1 ? Math.floor(Number(t.cycleIndex)) : null,
      cycleLabel: typeof t.cycleLabel === 'string' ? t.cycleLabel : '',
      cycleStartedAt: Number(t.cycleStartedAt) > 0 ? Number(t.cycleStartedAt) : null,
      spawnedFromTaskId: typeof t.spawnedFromTaskId === 'string' && t.spawnedFromTaskId ? t.spawnedFromTaskId : null,
      archivedReason: typeof t.archivedReason === 'string' ? t.archivedReason : '',
      cycleClosed: Boolean(t.cycleClosed),
      archivedFromStatus: STATUS_META[t.archivedFromStatus] ? t.archivedFromStatus : null,
      isGroup: Boolean(t.isGroup),
      groupItems: domain.groups.normalizeGroupItems(t.groupItems, t.id),
      groupRunId: t.isGroup ? (t.groupRunId || domain.storage.generateId('grun')) : '',
      groupRestartPending: Boolean(t.groupRestartPending),
      groupIndex: Number(t.groupIndex) >= 0 ? Math.floor(Number(t.groupIndex)) : 0,
      awaitingNextStep: Boolean(t.awaitingNextStep),
      // 自动工作流：一步完成后由本地服务自动执行下一步；出错、待审批或下一步需要人处理时停下
      autoWorkflow: Boolean(t.isGroup && t.autoWorkflow),
      autoWorkflowHold: Boolean(t.isGroup && t.autoWorkflowHold),
      runTitle: typeof t.runTitle === 'string' ? t.runTitle : '',
      // 星标收藏：只是用户自己的标记，不算修改任务内容
      starred: t.starred === true,
      starredAt: t.starred === true ? (Number(t.starredAt) > 0 ? Number(t.starredAt) : updatedAt) : null,
    };

    if (normalized.isGroup) {
      domain.groups.syncGroupStep(normalized);
      if ((status === STATUS.DONE || status === STATUS.REVIEW) && domain.groups.getGroupActiveItem(normalized)) {
        normalized.status = STATUS.IN_PROGRESS;
        normalized.completedAt = null;
        const latest = logs[0];
        normalized.awaitingNextStep = !latest || latest.status === 'completed' || latest.status === 'cancelled';
      }
    }

    // 兼容此前已成功完成但尚无内容签名的旧任务
    if (!normalized.lastCompletedSignature && logs.some(function (l) { return l && l.status === 'completed'; })) {
      normalized.lastCompletedSignature = buildTaskContentSignature(normalized);
      normalized.modifiedSinceLastSuccess = false;
    }

    return normalized;
  }

  return {
    normalizeVideoPromptAssets, normalizeAudioOutputMode, normalizeRemotionMode,
    normalizePromptTemplateFile, normalizeNoteMode, rebindPromptTemplateFile,
    buildTaskContentSignature, hasUnmodifiedSuccessfulExecution, normalizeTask
  };
};

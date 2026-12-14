window.Workbench.storeModules.quality = function (state, domain, Workbench) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  // AI 质检：AI 员工交付后，由另一位 AI 员工对照任务要求检查成品。没选质检员返回 null（不质检）。
  // onFail：human 报错给负责人处理 / retry 带着修改意见自动重做，最多 maxRetries 次，用完仍不合格再报错给负责人。
  const QUALITY_RETRY_DEFAULT = 2;
  const QUALITY_RETRY_MAX = 3;
  const QUALITY_FOCUS_MAX = 500;

  function normalizeQualityCheck(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const memberId = typeof src.memberId === 'string' ? src.memberId.trim() : '';
    if (!memberId) return null;
    const out = { memberId: memberId, onFail: src.onFail === 'retry' ? 'retry' : 'human' };
    if (out.onFail === 'retry') {
      const count = Math.floor(Number(src.maxRetries));
      out.maxRetries = count >= 1 ? Math.min(count, QUALITY_RETRY_MAX) : QUALITY_RETRY_DEFAULT;
    }
    const focus = String(src.focus || '').trim().slice(0, QUALITY_FOCUS_MAX);
    if (focus) out.focus = focus;
    return out;
  }

  // 质检员能看懂什么，查模型信息表；没登记的模型、以及登记为「未确认」的能力都当作不支持，不按名字猜
  function getQualityReviewerAbilities(member) {
    const reasoning = domain.reasoning.resolveReasoning({}, member);
    const modelId = reasoning.modelId || domain.providers.getMemberModelId(member);
    const entry = Workbench.modelCatalog.get(modelId) || Workbench.modelCatalog.get(domain.providers.getMemberModelId(member));
    return {
      modelId: modelId,
      provider: modelId ? domain.providers.getModelProvider(modelId) : '',
      reasoningEffort: reasoning.effort || '',
      known: Boolean(entry),
      kind: entry ? entry.kind : '',
      input: entry ? entry.input.slice() : ['text'],
    };
  }

  // 这位员工为什么不能当质检员；可以则返回空字符串
  function getQualityReviewerIssue(member) {
    if (!member) return '质检员已不在人员列表中，请重新选择';
    if (member.type !== 'ai') return '质检员需要是 AI 员工';
    const mode = member.modelMode || (member.isImageModel ? 'image' : 'text');
    if (mode !== 'text' || member.isImageModel) return '「' + member.name + '」绑定的是生图、配音或视频模型，不能做质检';
    if (!domain.providers.getMemberModelId(member)) return '「' + member.name + '」还没有绑定模型';
    const abilities = getQualityReviewerAbilities(member);
    if (abilities.known && abilities.kind !== 'chat') return '「' + member.name + '」绑定的模型不能按要求评判内容，不能做质检';
    if (['gemini', 'deepseek', 'openai', 'aliyun', 'agy_cli'].indexOf(abilities.provider) === -1) {
      return '「' + member.name + '」绑定的模型服务商暂不支持质检';
    }
    return '';
  }

  // 这位质检员会怎么检查某种成品；空字符串表示可以直接看，不需要提醒
  function getQualityCoverageNote(member, formatId) {
    const input = getQualityReviewerAbilities(member).input;
    const can = function (kind) { return input.indexOf(kind) !== -1; };
    if (formatId === 'image' && !can('image')) return '该模型看不了图片，有图片成品时会转给你处理';
    if (formatId === 'audio' && !can('audio')) return '该模型听不了音频，会先在本机转成文字再核对，听不出音色和音质';
    if (formatId === 'video' && !can('video')) {
      return can('image')
        ? '该模型看不了完整视频，会抽取画面截图、并把声音转成文字来核对'
        : '该模型看不了画面，有视频成品时会转给你处理';
    }
    if (['docx', 'pptx', 'xlsx'].indexOf(formatId) !== -1) return '只核对文件里的文字内容，不检查排版';
    if (formatId === 'pdf' && !can('document')) return '只核对文件里的文字内容，不检查排版';
    return '';
  }

  // 带进执行请求的完整版本：质检员用哪个模型、能看什么都在这里定好，服务端照着执行
  function resolveQualityCheck(task) {
    const check = normalizeQualityCheck(task && task.qualityCheck);
    if (!check) return null;
    const member = state.members.find(function (m) { return m.id === check.memberId; }) || null;
    const issue = getQualityReviewerIssue(member);
    if (issue) return Object.assign({}, check, { issue: issue });
    const abilities = getQualityReviewerAbilities(member);
    return Object.assign({}, check, {
      issue: '',
      memberName: member.name,
      systemPrompt: String(member.systemPrompt || ''),
      model: abilities.modelId,
      provider: abilities.provider,
      reasoningEffort: abilities.reasoningEffort,
      input: abilities.input,
    });
  }

  // 一句话说明，例如「由「小检」质检 · 不合格自动重做，最多 2 次」
  function describeQualityCheck(raw) {
    const check = normalizeQualityCheck(raw);
    if (!check) return '';
    const member = state.members.find(function (m) { return m.id === check.memberId; });
    return '由「' + (member ? member.name : '已移除的员工') + '」质检 · ' + (check.onFail === 'retry'
      ? '不合格自动重做，最多 ' + check.maxRetries + ' 次'
      : '不合格报错给我');
  }

  // -------------------- AI 质检：记录、重做、放行 --------------------

  // 把服务端返回的质检结果整理成执行记录里的快照。没拿到有效结果一律记为「没有完成」，不能当作通过。
  function buildQualityRecord(raw, plan) {
    const src = raw && typeof raw === 'object' ? raw : null;
    const reviewer = state.members.find(function (m) { return plan && m.id === plan.memberId; });
    const text = function (value, max) { return String(value || '').trim().slice(0, max); };
    const list = function (value) { return Array.isArray(value) ? value.filter(Boolean) : []; };
    const status = src && ['passed', 'failed', 'error'].includes(src.status) ? src.status : 'error';
    const record = {
      id: domain.storage.generateId('qc'),
      status: status,
      summary: text(src && src.summary, 1000) || (status === 'passed' ? '符合任务要求'
        : '没有收到质检结果，请' + Workbench.host.restart + '后再重新质检'),
      issues: list(src && src.issues).slice(0, 30).map(function (issue) {
        return {
          basis: text(issue.basis, 500), file: text(issue.file, 300),
          problem: text(issue.problem, 1000), suggestion: text(issue.suggestion, 1000),
        };
      }).filter(function (issue) { return issue.problem; }),
      advice: text(src && src.advice, 3000),
      notes: text(src && src.notes, 1000),
      checkedFiles: list(src && src.checkedFiles).map(function (f) { return { name: text(f.name, 300), method: text(f.method, 200) }; }),
      uncheckedFiles: list(src && src.uncheckedFiles).map(function (f) { return { name: text(f.name, 300), reason: text(f.reason, 300) }; }),
      reviewerId: (plan && plan.memberId) || '',
      reviewerName: text(src && src.reviewerName, 100) || (reviewer ? reviewer.name : '质检员'),
      model: text(src && src.model, 200),
      reportFile: text(src && src.reportFile, 300),
      checkedAt: Number(src && src.checkedAt) || Date.now(),
      durationMs: Number(src && src.durationMs) || 0,
      action: status === 'passed' ? 'passed' : 'human',
    };
    // 还有成品没查到时不算通过
    if (record.status === 'passed' && record.uncheckedFiles.length) {
      record.status = 'error';
      record.action = 'human';
    }
    return record;
  }

  // 发给执行人的修改意见，也是报错面板里的详细说明
  function composeQualityNote(record) {
    const lines = record.issues.map(function (issue, i) {
      return (i + 1) + '. ' + (issue.file ? '【' + issue.file + '】' : '') + issue.problem +
        (issue.basis ? '（要求：' + issue.basis + '）' : '') + (issue.suggestion ? '。改法：' + issue.suggestion : '');
    });
    if (record.advice) lines.push('整体修改意见：' + record.advice);
    return lines.join('\n');
  }

  // 这次执行之前，同一步已经连续自动重做过几次（人工重新执行后重新计数）
  function countQualityRetries(task, log) {
    const logs = task.executionLogs || [];
    let count = 0;
    for (let i = logs.indexOf(log); i >= 0 && i < logs.length; i += 1) {
      const entry = logs[i];
      if ((entry.groupStepId || '') !== (log.groupStepId || '') || (entry.groupRunId || '') !== (log.groupRunId || '')) break;
      if (entry.triggerType === 'quality_retry') count += 1;
      else if (!['quality_recheck', 'approval_resume'].includes(entry.triggerType)) break;
    }
    return count;
  }

  // 质检没通过（或没做成）：成品保留在执行记录里。
  // 设了自动重做且次数没用完时登记待办，由本地服务派发；否则报错给负责人。返回 'retry' 或 'human'。
  function settleQualityFailure(taskId, payload) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    const log = target && (target.executionLogs || []).find(function (l) { return l.id === payload.logId; });
    if (!log || log.status === 'cancelled') return null;
    const record = payload.qualityCheck;
    const plan = normalizeQualityCheck(log.qualityPlan) || {};
    const used = countQualityRetries(target, log);
    const failed = record.status === 'failed';
    const retry = failed && plan.onFail === 'retry' && used < plan.maxRetries && !payload.retryBlocker;
    const detail = composeQualityNote(record);
    let humanAction = '成品已保留。请查看后选择：「仍然放行」「只重新质检」，或按下方意见重新执行。';
    if (failed && plan.onFail === 'retry' && !retry) {
      humanAction = (payload.retryBlocker || '已自动重做 ' + used + ' 次仍未通过。') + humanAction;
    }
    const missed = record.uncheckedFiles.map(function (f) { return f.name + '（' + f.reason + '）'; }).join('、');
    const reported = domain.errors.reportTaskError(taskId, Object.assign({}, payload, {
      title: failed ? 'AI 质检未通过' : 'AI 质检没有完成',
      reason: record.summary + (detail ? '\n' + detail : '') + (missed ? '\n没有查到的成品：' + missed : ''),
      humanAction: humanAction,
      source: 'quality',
    }));
    if (!reported) return null;
    record.action = retry ? 'retry' : 'human';
    log.qualityCheck = record;
    log.qualityDelivery = {
      fileGroups: payload.fileGroups || {},
      publishedTasks: Array.isArray(payload.publishedTasks) ? payload.publishedTasks : [],
      relativePath: String(payload.relativePath || ''),
    };
    log.summary = failed ? '质检未通过' : '质检没有完成';
    if (retry) {
      // 已经安排重做，不再作为未处理的报错提醒
      record.retryNumber = used + 1;
      record.maxRetries = plan.maxRetries;
      domain.errors.settleErrorReport(target, 'retried', '已把质检意见发给执行人自动重做（第 ' + (used + 1) + '/' + plan.maxRetries + ' 次）');
      target.errorReport = null;
      target.qualityFollowUp = { kind: 'retry', logId: log.id, at: Date.now() };
    }
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return record.action;
  }

  // 等着处理的那份质检不合格的成品；只重新质检时被切断或没启动成功的记录不算新成品，往前找原来那份
  function getQualityPendingLog(task) {
    if (!task || task.status !== STATUS.IN_PROGRESS || task.qualityFollowUp ||
      (task.approval && task.approval.status === 'pending')) return null;
    const log = (task.executionLogs || []).find(function (entry) {
      return !(entry.recheckOfLogId && !entry.qualityCheck && ['failed', 'cancelled'].includes(entry.status));
    });
    if (!log || log.status !== 'failed' || !log.qualityCheck || log.qualityCheck.status === 'passed' ||
      !log.workspaceDir || !log.folderName) return null;
    if (task.isGroup) {
      const step = domain.groups.getGroupActiveItem(task);
      if (!step || log.groupStepId !== step.id || log.groupRunId !== task.groupRunId) return null;
    }
    return log;
  }

  // 自动重做或重新质检排上之后执行人换成了真人：不再自动处理，把质检意见交回负责人
  function handBackQualityFailure(taskId, reason) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    const follow = getQualityFollowUp(target);
    if (!follow) return null;
    const record = follow.log.qualityCheck;
    delete target.qualityFollowUp;
    const reported = domain.errors.reportTaskError(taskId, {
      logId: follow.log.id,
      title: record.status === 'failed' ? 'AI 质检未通过' : 'AI 质检没有完成',
      reason: record.summary + '\n' + composeQualityNote(record),
      humanAction: reason,
      source: 'quality',
      reporterName: record.reviewerName,
      reporterRole: '质检员',
      endedAt: follow.log.endedAt,
    });
    const log = target.executionLogs.find(function (entry) { return entry.id === follow.log.id; });
    log.qualityCheck.action = 'human';
    log.summary = record.status === 'failed' ? '质检未通过' : '质检没有完成';
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return reported;
  }

  // 仍然放行：负责人看过成品后认可，按正常交付继续（单任务进「待验收」，任务组可以走下一步）
  function releaseQualityFailure(taskId, note) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    const log = getQualityPendingLog(target);
    if (!log) return null;
    const delivery = log.qualityDelivery || {};
    const member = state.members.find(function (m) { return m.id === target.assigneeId; }) ||
      { id: target.assigneeId || '', name: log.executorName || 'AI 员工' };
    const published = !target.isGroup && target.taskLevel !== 'sub' && !target.parentTaskId ? (delivery.publishedTasks || []) : [];
    const now = Date.now();
    domain.undo.trackUndo(TASKS_KEY, target);
    // 放在最前面，后续步骤和验收都以这一份为准
    target.executionLogs.splice(target.executionLogs.indexOf(log), 1);
    target.executionLogs.unshift(log);
    log.status = 'running';
    const text = String(note || '').trim();
    const completed = domain.execution.completeTaskExecution(taskId, log.id, {
      output: log.output || '',
      model: log.model || '',
      assigneeName: log.executorName || '',
      workspaceDir: log.workspaceDir,
      folderName: log.folderName,
      files: log.files || [],
      fileGroups: delivery.fileGroups || {},
      toolSteps: log.toolSteps || [],
      autoComplete: !published.length,
      awaitingSubtasks: published.length > 0,
      logEndedAt: log.endedAt,
      summary: '质检未通过，负责人仍然放行',
    });
    if (!completed) {
      log.status = 'failed';
      return null;
    }
    Object.assign(log.qualityCheck, { action: 'released', releasedAt: now, releaseNote: text });
    if (log.errorSnapshot) {
      Object.assign(log.errorSnapshot, {
        status: 'resolved', resolvedAt: now, resolutionNote: '负责人仍然放行' + (text ? '：' + text : ''),
      });
    }
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    domain.members.addMemberOutput(log.workspaceDir, {
      taskId: target.id, taskTitle: target.title, folderName: log.folderName, fileName: 'output.md',
      relativePath: delivery.relativePath || ('workspaces/' + log.workspaceDir + '/outputs/' + log.folderName + '/结果展示/'),
      model: log.model || '', content: log.output || '', savedToDisk: true,
    });
    if (published.length) {
      const created = domain.supervisor.createPublishedTasksFromManager(taskId, member, published, 'pub_' + log.id);
      if (!created.length) domain.review.syncParentMainTaskProgress(taskId);
    }
    return domain.tasks.getTaskById(taskId);
  }

  // 只重新质检：不重做成品，登记后由本地服务再查一遍。不能查时抛出原因。
  function requestQualityRecheck(taskId) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    const log = getQualityPendingLog(target);
    if (!log) return null;
    const check = resolveQualityCheck(target);
    if (!check) throw new Error('请先在「修改」里选择质检员。');
    if (check.issue) throw new Error(check.issue + '。');
    if (target.errorReport && target.errorReport.status === 'open') domain.errors.settleErrorReport(target, 'retried', '只重新质检，不重做成品');
    log.qualityCheck.action = 'recheck';
    target.qualityFollowUp = { kind: 'recheck', logId: log.id, at: Date.now() };
    target.updatedAt = Date.now();
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // 按质检意见重做时，告诉执行人上一版在哪；不是质检不合格的记录返回 null
  function getQualityPreviousVersion(task, logId) {
    const log = ((task && task.executionLogs) || []).find(function (entry) { return entry.id === logId; });
    if (!log || !log.qualityCheck || log.qualityCheck.status !== 'failed' || !log.folderName) return null;
    return {
      fromQuality: true,
      resumeFolderName: log.folderName,
      previousFolderName: log.folderName,
      previousFiles: (log.files || []).filter(function (path) { return String(path).indexOf('结果展示/') === 0; }),
    };
  }

  // 待派发的质检后续（自动重做 / 只重新质检）。任务已被移走、改由人处理或重新执行过的，返回 null。
  function getQualityFollowUp(task) {
    const follow = task && task.qualityFollowUp;
    if (!follow || task.status !== STATUS.IN_PROGRESS || (task.approval && task.approval.status === 'pending')) return null;
    const log = getQualityPendingLog(Object.assign({}, task, { qualityFollowUp: null }));
    return log && log.id === follow.logId ? { kind: follow.kind, log: log } : null;
  }

  function clearQualityFollowUp(taskId) {
    const target = state.tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.qualityFollowUp) return;
    delete target.qualityFollowUp;
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
  }

  // 质检页签用：从新到旧列出每次质检，nth 是同一步（单个任务是同一轮）里的第几次
  function listQualityRecords(task) {
    const logs = task && Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const parsed = domain.execution.resolveLogsRoundSteps(logs);
    const items = task && task.isGroup ? (task.groupItems || []) : [];
    const counts = {};
    return parsed.chrono.filter(function (entry) { return entry.log && entry.log.qualityCheck; }).map(function (entry) {
      const log = entry.log;
      const key = entry.roundNumber + ':' + (log.groupStepId || '');
      counts[key] = (counts[key] || 0) + 1;
      const stepIndex = items.findIndex(function (item) { return item.id === log.groupStepId; });
      return {
        log: log,
        record: log.qualityCheck,
        nth: counts[key],
        roundNumber: entry.roundNumber,
        groupStepNumber: stepIndex >= 0 ? stepIndex + 1 : 0,
        groupStepTitle: stepIndex >= 0 ? (items[stepIndex].title || '') : '',
      };
    }).reverse();
  }

  return {
    QUALITY_RETRY_DEFAULT, QUALITY_RETRY_MAX, normalizeQualityCheck, getQualityReviewerAbilities,
    getQualityReviewerIssue, getQualityCoverageNote, resolveQualityCheck,
    describeQualityCheck, buildQualityRecord, composeQualityNote, settleQualityFailure,
    getQualityPendingLog, releaseQualityFailure, requestQualityRecheck,
    getQualityPreviousVersion, getQualityFollowUp, clearQualityFollowUp, handBackQualityFailure,
    listQualityRecords
  };
};

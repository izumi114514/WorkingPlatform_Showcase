window.Workbench.storeModules.supervisor = function (state, domain) {
  'use strict';
  const { TASKS_KEY, STATUS } = domain.constants;

  function findMemberByNameOrId(idOrName) {
    const raw = String(idOrName || '').trim();
    if (!raw) return null;
    const byId = state.members.find(function (m) { return m.id === raw; });
    if (byId) return byId;
    const low = raw.toLowerCase();
    const exact = state.members.find(function (m) { return String(m.name || '').trim().toLowerCase() === low; });
    if (exact) return exact;
    return state.members.find(function (m) {
      const n = String(m.name || '').trim().toLowerCase();
      return n && (n.indexOf(low) !== -1 || low.indexOf(n) !== -1);
    }) || null;
  }

  function findCategoryByNameOrId(idOrName) {
    const raw = String(idOrName || '').trim();
    if (!raw) return null;
    const byId = state.categories.find(function (c) { return c.id === raw; });
    if (byId) return byId;
    const low = raw.toLowerCase();
    const exact = state.categories.find(function (c) { return String(c.name || '').trim().toLowerCase() === low; });
    if (exact) return exact;
    return state.categories.find(function (c) {
      const n = String(c.name || '').trim().toLowerCase();
      return n && (n.indexOf(low) !== -1 || low.indexOf(n) !== -1);
    }) || null;
  }

  function normalizePublishTaskProposals(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    rawList.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const title = String(item.title || '').trim();
      if (!title) return;
      const priRaw = String(item.priority || 'normal').trim().toLowerCase();
      let priority = 'normal';
      if (priRaw === 'urgent' || priRaw === '紧急') priority = 'urgent';
      else if (priRaw === 'high' || priRaw === '重要') priority = 'high';
      out.push({
        title: title.slice(0, 120),
        note: String(item.note || '').trim().slice(0, 2000),
        priority: priority,
        assigneeId: typeof item.assigneeId === 'string' ? item.assigneeId.trim() : '',
        assigneeName: String(item.assigneeName || item.assignee_name || '').trim(),
        categoryId: typeof item.categoryId === 'string' ? item.categoryId.trim() : '',
        categoryName: String(item.categoryName || item.category_name || '').trim(),
        sourceFile: String(item.sourceFile || item.source_file || '').trim().slice(0, 180),
      });
    });
    return out;
  }

  function isSubtaskRecord(task) {
    return Boolean(task && (task.taskLevel === 'sub' || task.parentTaskId));
  }

  function createPublishedTasksFromManager(parentTaskId, managerMember, rawTaskList, dedupeKey) {
    const proposals = normalizePublishTaskProposals(rawTaskList);
    if (proposals.length === 0) return [];

    // 硬防线：仅保留 M → S 两级，若父任务本身已是 S 级子任务，严禁再转派三级子任务
    if (parentTaskId) {
      const parentCheck = state.tasks.find(function (t) { return t && t.id === parentTaskId; });
      if (parentCheck && parentCheck.isGroup) return [];
      if (isSubtaskRecord(parentCheck)) {
        domain.review.syncParentMainTaskProgress(parentTaskId);
        return [];
      }
    }

    const baseKey = String(dedupeKey || '').trim();
    const created = [];
    const now = Date.now();
    const pubId = (managerMember && managerMember.id) ? managerMember.id : null;
    const pubName = (managerMember && managerMember.name) ? managerMember.name : 'AI 主管';
    const autoDelegated = Boolean(managerMember && managerMember.type === 'ai' &&
      managerMember.rank === 'manager' && managerMember.publishPermission === 'auto_execute');

    const toInsert = [];
    // 正序分配子任务编号 S1、S2、S3...，再按逆序 unshift 保持 S1 在最上方
    for (let i = 0; i < proposals.length; i += 1) {
      const item = proposals[i];
      const itemKey = baseKey ? (baseKey + ':' + i) : null;
      if (itemKey && state.tasks.some(function (t) { return t.publishedFromKey === itemKey; })) {
        continue;
      }
      let matchedMember = findMemberByNameOrId(item.assigneeId || item.assigneeName);
      // 禁止主管将子任务指派给自己，避免自我循环派活
      if (matchedMember && pubId && matchedMember.id === pubId) {
        matchedMember = null;
      }
      const matchedCat = findCategoryByNameOrId(item.categoryId || item.categoryName);
      const assigneeId = matchedMember ? matchedMember.id : null;
      const ts = now + (proposals.length - i);
      const alloc = domain.numbering.allocateTaskCode({
        taskLevel: 'sub',
        parentTaskId: parentTaskId || null,
        assigneeId: assigneeId,
        publisherId: pubId,
        createdAt: ts,
      });
      const newTask = {
        id: itemKey ? 'task_published_' + encodeURIComponent(itemKey) : domain.storage.generateId('task'),
        taskCode: alloc.taskCode,
        taskLevel: 'sub',
        subIndex: alloc.subIndex,
        title: item.title,
        note: item.note,
        status: STATUS.TODO,
        priority: item.priority,
        categoryId: matchedCat ? matchedCat.id : null,
        assigneeId: assigneeId,
        sourceTaskId: parentTaskId || null,
        sourceFile: item.sourceFile || '',
        inputs: [],
        videoPromptAssets: [],
        publisherType: 'ai',
        publisherId: pubId,
        publisherName: pubName,
        parentTaskId: parentTaskId || null,
        awaitingSubtasks: false,
        subtaskEvents: [],
        publishedFromKey: itemKey,
        autoDelegated: autoDelegated,
        supervisorReviews: [],
        aiResult: null,
        approval: null,
        errorReport: null,
        schedule: null,
        executionLogs: [],
        createdAt: ts,
        updatedAt: ts,
        startedAt: null,
        completedAt: null,
        archivedAt: null,
        deletedAt: null,
        previousStatus: null,
        lastCompletedSignature: null,
        modifiedSinceLastSuccess: false,
      };
      domain.undo.trackUndo(TASKS_KEY, null, newTask);
      toInsert.push(newTask);
      created.push(JSON.parse(JSON.stringify(newTask)));
    }

    for (let j = toInsert.length - 1; j >= 0; j -= 1) {
      state.tasks.unshift(toInsert[j]);
    }

    // 派发必做子任务后，主任务留在「进行中」并标记 awaitingSubtasks=true，等所有子任务全部交付后再完成
    if (created.length > 0 && parentTaskId) {
      const parentTask = state.tasks.find(function (t) { return t.id === parentTaskId; });
      if (parentTask && parentTask.status !== STATUS.DELETED) {
        domain.undo.trackUndo(TASKS_KEY, parentTask);
        parentTask.awaitingSubtasks = true;
        parentTask.status = STATUS.IN_PROGRESS;
        parentTask.completedAt = null;
        parentTask.archivedAt = null;
        if (!Array.isArray(parentTask.subtaskEvents)) parentTask.subtaskEvents = [];
        parentTask.subtaskEvents.unshift({
          at: now,
          type: 'dispatched',
          message: (autoDelegated ? '已自动派发 ' : '已建卡 ') + created.length + ' 条必做子任务，等待全部子任务通过验收',
        });
        parentTask.updatedAt = now;
      }
    }

    if (created.length > 0) {
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    } else if (parentTaskId) {
      // 若全部被去重跳过或拦截导致未新建任何子任务，立即核对父任务避免悬空在「进行中」
      domain.review.syncParentMainTaskProgress(parentTaskId);
    }
    return created;
  }

  function getDelegationIssue(task) {
    if (!task || !task.autoDelegated || !task.publisherId || task.status !== STATUS.IN_PROGRESS) return null;
    if (task.approval && task.approval.status === 'pending') {
      const approval = task.approval;
      const signature = JSON.stringify([approval.title, approval.scope, approval.proposedAction]);
      return { kind: 'approval', item: approval, signature: signature };
    }
    // 质检没通过而转给人的，由负责人决定放行还是重做，主管不再自动重试
    if (task.errorReport && task.errorReport.status === 'open' && task.errorReport.source !== 'quality') {
      return { kind: 'error', item: task.errorReport };
    }
    return null;
  }

  function beginSupervisorReview(taskId, kind, incidentId) {
    const task = state.tasks.find(function (item) { return item.id === taskId; });
    const issue = getDelegationIssue(task);
    if (!issue || issue.kind !== kind || issue.item.id !== incidentId) return false;
    const manager = state.members.find(function (item) { return item.id === task.publisherId; });
    if (!manager || manager.type !== 'ai' || manager.rank !== 'manager' ||
      manager.managerApprovalPermission !== 'auto_approve') return false;
    if (!Array.isArray(task.supervisorReviews)) task.supervisorReviews = [];
    if (task.supervisorReviews.some(function (review) { return review.incidentId === incidentId; })) return false;
    task.supervisorReviews.unshift({
      kind: kind, incidentId: incidentId, managerId: manager.id, managerName: manager.name,
      signature: issue.signature || '', decision: 'pending', note: '', at: Date.now(),
    });
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return true;
  }

  function finishSupervisorReview(taskId, incidentId, decision, note) {
    const task = state.tasks.find(function (item) { return item.id === taskId; });
    const issue = getDelegationIssue(task);
    if (!issue || issue.item.id !== incidentId) return false;
    const review = (task.supervisorReviews || []).find(function (item) { return item.incidentId === incidentId; });
    const allowed = issue.kind === 'approval' ? ['approve', 'reject', 'human'] : ['retry', 'human'];
    if (!review || review.decision !== 'pending' || !allowed.includes(decision)) return false;
    const manager = state.members.find(function (item) { return item.id === review.managerId; });
    if (!manager || manager.type !== 'ai' || manager.rank !== 'manager' ||
      manager.managerApprovalPermission !== 'auto_approve') {
      decision = 'human';
      note = '主管审批设置已变化，请人工处理。';
    }
    review.decision = decision;
    review.note = String(note || '').trim();
    review.resolvedAt = Date.now();
    const labels = { approve: '批准继续', reject: '驳回申请', retry: '给出重试意见', human: '转交人类处理' };
    const parent = state.tasks.find(function (item) { return item.id === task.parentTaskId && item.status !== STATUS.DELETED; });
    if (parent) {
      if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
      parent.subtaskEvents.unshift({
        at: review.resolvedAt, type: 'supervision', subtaskId: task.id, subtaskTitle: task.title,
        message: 'AI 主管「' + review.managerName + '」对子任务「' + task.title + '」' + labels[decision] +
          (review.note ? '。' + review.note : ''),
      });
    }
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return decision;
  }

  // 评议的模型调用最长 45 秒。超过 2 分钟仍没有结论，说明评议的页面已关闭或出错，转给负责人处理
  const SUPERVISOR_REVIEW_TIMEOUT_MS = 2 * 60 * 1000;

  function expireSupervisorReview(taskId, now) {
    const task = state.tasks.find(function (item) { return item.id === taskId; });
    const issue = getDelegationIssue(task);
    const review = issue && (task.supervisorReviews || []).find(function (item) { return item.incidentId === issue.item.id; });
    if (!review || review.decision !== 'pending' ||
      (now || Date.now()) - (Number(review.at) || 0) < SUPERVISOR_REVIEW_TIMEOUT_MS) return false;
    return Boolean(finishSupervisorReview(taskId, issue.item.id, 'human', '主管评议中断或超时，请人工处理。'));
  }

  return {
    normalizePublishTaskProposals, isSubtaskRecord, createPublishedTasksFromManager,
    getDelegationIssue, beginSupervisorReview, finishSupervisorReview, expireSupervisorReview
  };
};

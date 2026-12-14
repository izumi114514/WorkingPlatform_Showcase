// 详情页的任务要求、父子任务和进度。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 基础信息里显示本次实际会用的推理强度：任务没选时注明来自员工；选了但当前模型不支持时说明按什么执行
  function reasoningEffortText(task, member) {
    const store = Workbench.store;
    const r = store.resolveReasoning(task, member);
    const fallback = r.level ? '按员工设置：' + store.reasoningLabel(r.level) : '由模型决定';
    if (r.from === 'task') return store.reasoningLabel(r.level);
    if (task.reasoningEffort) return store.reasoningLabel(task.reasoningEffort) + '（当前模型不支持，' + fallback + '）';
    return '默认（' + fallback + '）';
  }


  function workflowModeText(task) {
    if (!task.autoWorkflow) return '手动（每步完成后点「继续下一步」）';
    const blocker = Workbench.store.autoWorkflowBlocker(task);
    const waiting = task.awaitingNextStep && blocker && blocker !== '当前不在「待继续」' && blocker !== '全部步骤已完成';
    return '自动（一步完成后自动执行下一步）' + (waiting ? '，当前暂停：' + blocker : '');
  }

  function renderModalTaskInfo(task) {
    const assignee = task.assigneeId ? Workbench.store.getMemberById(task.assigneeId) : null;
    const category = task.categoryId ? Workbench.store.getCategoryById(task.categoryId) : null;
    const modelId = Workbench.store.getMemberModelId(assignee);
    const rawScheduleText = Workbench.store.formatScheduleLabel(task.schedule) || '未设置';
    const planState = Workbench.store.getRecurringPlanState(task);
    const scheduleInfoText = rawScheduleText + (
      planState === 'next' ? '（本期已结束，下一期仍按计划执行）'
        : planState === 'ended' ? '（本期已结束，没有等待执行的下一期）'
          : planState === 'active' && task.status === Workbench.STATUS.ARCHIVED ? '（已归档暂停，移回待做恢复）' : '');
    const publisherName = (task.publisherName && String(task.publisherName).trim()) || (task.publisherType === 'ai' ? 'AI 主管' : '我');
    const isSub = task.taskLevel === 'sub';
    const isGroupLevel = task.taskLevel === 'group' || task.isGroup;
    const levelLabel = isSub
      ? ('子任务（S' + ((typeof task.subIndex === 'number' && task.subIndex >= 1) ? task.subIndex : '') + '）')
      : (isGroupLevel ? '任务组（G）' : '主任务（M）');
    const fields = [
      { label: '任务编号', value: task.taskCode || '未编号' },
      { label: '任务级别', value: levelLabel },
      ...(isGroupLevel ? [{ label: '工作流模式', value: workflowModeText(task) }] : []),
      { label: '发布人', value: publisherName, isAiPublisher: task.publisherType === 'ai' },
      { label: '优先级', value: (Workbench.PRIORITY_META[task.priority] || Workbench.PRIORITY_META.normal).label },
      { label: '任务类别', value: category ? category.name : '未分类' },
      { label: '推理强度', value: reasoningEffortText(task, assignee) },
      { label: '交付要求', value: Workbench.store.describeDeliveryContract(task.deliveryContract) || '不限（按任务正文判断）' },
      { label: 'AI 质检', value: Workbench.store.describeQualityCheck(task.qualityCheck) || '不质检' },
      { label: '指派角色', value: assignee ? assignee.name : '未指派' },
      task.sourceTemplateId
        ? { label: '周期模板', cycle: true, value: '第 ' + task.cycleIndex + ' 期' +
          (task.plannedAt ? ' · 计划 ' + U.formatDatetimeLocalValue(task.plannedAt).replace('T', ' ') : '') }
        : { label: '定时执行', value: scheduleInfoText },
    ];
    if (isSub && task.parentTaskId) {
      const parentTask = Workbench.store.getTaskById(task.parentTaskId);
      fields.splice(2, 0, {
        label: '所属主任务',
        value: parentTask
          ? ((parentTask.taskCode ? ('[' + parentTask.taskCode + '] ') : '') + parentTask.title)
          : '（主任务已删除）',
      });
    }
    if (U.isDubbingCategoryId(task.categoryId)) {
      const catIdx = fields.findIndex(function (f) { return f.label === '任务类别'; });
      const modeItem = {
        label: '音频输出方式',
        value: task.audioOutputMode === 'merged' ? '合并输出' : '单独输出',
      };
      if (catIdx >= 0) fields.splice(catIdx + 1, 0, modeItem);
      else fields.push(modeItem);
    }
    if (U.isRemotionCategoryId(task.categoryId)) {
      const catIdx = fields.findIndex(function (f) { return f.label === '任务类别'; });
      const modeItem = {
        label: '动效模式',
        value: task.remotionMode === 'freeform' ? '自由（自写 TSX）'
          : task.remotionMode === 'briefing2' ? '模板(新闻简讯2.0)'
          : task.remotionMode === 'briefing' ? '模板(新闻简报)' : '模板(新闻快讯·旧版)',
      };
      if (catIdx >= 0) fields.splice(catIdx + 1, 0, modeItem);
      else fields.push(modeItem);
    }
    const fixedInputs = Workbench.taskInputs.normalize(task.inputs);
    if (fixedInputs.length) {
      fields.push({ label: '引用输入', value: fixedInputs.map(function (item) {
        return Workbench.taskInputs.displayName(item) + (item.group ? '（' + item.group + '）' : '');
      }).join('、') });
    } else if (task.sourceTaskId) {
      const srcTask = Workbench.store.getTaskById(task.sourceTaskId);
      fields.push({ label: '旧引用待重新选择', value: srcTask ? srcTask.title : '（关联任务已删除）' });
    }
    if (!fixedInputs.length && task.sourceFile) {
      fields.push({ label: '绑定输入文件', value: '📄 ' + task.sourceFile });
    }
    const logsList = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    if (logsList.length > 0) {
      fields.push({
        label: '执行历程',
        value: U.describeTaskHistory(task).text + '（详见「历程」页签）',
      });
    }
    if (assignee && assignee.type === 'ai') {
      fields.push({ label: '员工绑定模型', value: modelId ? Workbench.store.getModelDisplayMeta(modelId).shortName : '未配置' });
    }
    const boundPromptFile = task.noteMode === 'template' && task.promptTemplateFile ? task.promptTemplateFile : '';
    if (els.modalInfoPromptBadge) {
      els.modalInfoPromptBadge.hidden = !boundPromptFile;
      els.modalInfoPromptBadge.textContent = boundPromptFile ? ('📄 固定提示词模板：' + boundPromptFile) : '';
    }
    els.modalInfoNote.textContent = task.note || '暂无正文';
    els.modalInfoNotePreview.textContent = (boundPromptFile ? '[' + boundPromptFile + '] ' : '')
      + String(task.note || '暂无正文').replace(/\s+/g, ' ').trim();
    if (boundPromptFile && typeof U.fetchBoundPromptText === 'function') {
      const targetTaskId = task.id;
      U.fetchBoundPromptText(boundPromptFile).then(function (liveText) {
        if (S.modalTaskId !== targetTaskId || typeof liveText !== 'string') return;
        els.modalInfoNote.textContent = liveText || '暂无正文';
        els.modalInfoNotePreview.textContent = '[' + boundPromptFile + '] '
          + String(liveText || '暂无正文').replace(/\s+/g, ' ').trim();
      }).catch(function () {});
    }
    els.modalInfoFieldsPreview.textContent = [
      levelLabel.replace(/（.*）$/, ''),
      assignee ? assignee.name : '未指派',
      (Workbench.PRIORITY_META[task.priority] || Workbench.PRIORITY_META.normal).label,
      category ? category.name : '未分类',
    ].join(' · ');
    const openCards = S.taskInfoCardsOpen || {};
    els.modalInfoNoteCard.open = Boolean(openCards.note);
    els.modalInfoFieldsCard.open = Boolean(openCards.fields);
    els.modalInfoFields.replaceChildren();
    fields.forEach(function (field) {
      const item = document.createElement('div');
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = field.label;
      if (field.cycle) {
        U.renderCycleSource(task, value, field.value);
      } else if (field.isAiPublisher) {
        value.className = 'info-publisher-value';
        value.appendChild(document.createTextNode(field.value));
        const badge = document.createElement('span');
        badge.className = 'ai-published-badge';
        badge.textContent = 'AI发布';
        value.appendChild(badge);
      } else {
        value.textContent = field.value;
      }
      item.append(label, value);
      els.modalInfoFields.appendChild(item);
    });

    // 若为主任务且有关联必做子任务或子任务流转记录，展示子任务清单与一键跳转
    if (els.modalSubtasksWrap && els.modalSubtasksList) {
      const subs = Workbench.store.getSubtasksOf ? Workbench.store.getSubtasksOf(task.id) : [];
      const evts = Array.isArray(task.subtaskEvents) ? task.subtaskEvents : [];
      if (subs.length === 0 && evts.length === 0) {
        els.modalSubtasksWrap.hidden = true;
      } else {
        els.modalSubtasksWrap.hidden = false;
        const prog = Workbench.store.getParentTaskProgress ? Workbench.store.getParentTaskProgress(task.id) : { completed: 0, total: subs.length };
        if (els.modalSubtasksProgress) {
          els.modalSubtasksProgress.textContent = subs.length > 0
            ? ('已完成 ' + prog.completed + ' / ' + prog.total + (prog.failedCount > 0 ? (' · ' + prog.failedCount + ' 报错') : ''))
            : '已无待执行子任务';
        }
        els.modalSubtasksList.textContent = '';
        subs.forEach(function (sub) {
          const btn = document.createElement('button');
          btn.type = 'button';
          const isErr = Boolean(sub.errorReport && sub.errorReport.status === 'open');
          const isAppr = Boolean(sub.approval && sub.approval.status === 'pending');
          const isDone = Workbench.store.isTaskAccepted(sub);
          btn.className = 'modal-subtask-item' + (isErr ? ' is-error' : '');

          const mainCol = document.createElement('div');
          mainCol.className = 'modal-subtask-main';
          const tEl = document.createElement('span');
          tEl.className = 'modal-subtask-title';
          const subTag = (typeof sub.subIndex === 'number' && sub.subIndex >= 1) ? ('[S' + sub.subIndex + '] ') : '';
          tEl.textContent = subTag + sub.title;
          const mEl = document.createElement('span');
          mEl.className = 'modal-subtask-meta';
          const subAssignee = sub.assigneeId ? Workbench.store.getMemberById(sub.assigneeId) : null;
          mEl.textContent =
            (sub.taskCode ? (sub.taskCode + ' · ') : '') +
            '指派：' + (subAssignee ? subAssignee.name : '未指派') +
            (sub.sourceFile ? (' · 文件：' + sub.sourceFile) : '');
          mainCol.append(tEl, mEl);

          const pill = document.createElement('span');
          if (isErr) {
            pill.className = 'modal-subtask-pill is-error';
            pill.textContent = '⛔ 报错';
          } else if (isAppr) {
            pill.className = 'modal-subtask-pill is-approval';
            pill.textContent = '⚠ 待审批';
          } else if (isDone) {
            pill.className = 'modal-subtask-pill is-done';
            pill.textContent = '✓ 已完成';
          } else if (sub.status === Workbench.STATUS.ARCHIVED) {
            pill.className = 'modal-subtask-pill is-approval';
            pill.textContent = '未验收已归档';
          } else {
            pill.className = 'modal-subtask-pill';
            pill.textContent = (Workbench.STATUS_META[sub.status] && Workbench.STATUS_META[sub.status].short) || '待做';
          }

          btn.append(mainCol, pill);
          btn.addEventListener('click', function () {
            U.openTaskModal(sub.id, isErr ? { focusError: true } : (isAppr ? { focusApproval: true } : {}));
          });
          els.modalSubtasksList.appendChild(btn);
        });

        if (els.modalSubtasksEvents) {
          els.modalSubtasksEvents.textContent = '';
          if (evts.length > 0) {
            els.modalSubtasksEvents.hidden = false;
            evts.slice(0, 6).forEach(function (ev) {
              const row = document.createElement('div');
              row.textContent = (ev.at ? (U.formatTime(ev.at) + ' · ') : '') + (ev.message || '');
              els.modalSubtasksEvents.appendChild(row);
            });
          } else {
            els.modalSubtasksEvents.hidden = true;
          }
        }
      }
    }
  }

  Object.assign(U, {
    renderModalTaskInfo: renderModalTaskInfo,
  });
})(window);

// 任务卡片渲染、快捷操作和交付入口。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  function resolveRunDelivery(task, log) {
    return Workbench.store.getRunDelivery(task, log);
  }

  async function openRunDelivery(loc) {
    const res = await Workbench.workspace.openFolder(loc.workspaceDir, 'outputs', loc.folderName, { requireShowcase: true });
    if (!res || !res.ok) {
      U.showToast((res && res.error) || '暂时无法打开交付文件夹', { undoable: false });
    }
  }

  async function openStepResultFolder(loc) {
    if (!loc || !loc.workspaceDir || !loc.folderName) {
      U.showToast('本步暂无可打开的产出文件夹', { undoable: false });
      return;
    }
    const res = await Workbench.workspace.openFolder(loc.workspaceDir, 'outputs', loc.folderName, {
      requireShowcase: Boolean(loc.hasShowcase),
    });
    if (res && res.ok) return;
    if (loc.hasShowcase) {
      const fallback = await Workbench.workspace.openFolder(loc.workspaceDir, 'outputs', loc.folderName);
      if (fallback && fallback.ok) return;
    }
    U.showToast((res && res.error) || '暂时无法打开本步结果文件夹', { undoable: false });
  }

  function handleOpenTaskOutput(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    const loc = resolveRunDelivery(task, U.getCurrentSuccessfulExecution(task));
    if (loc) return openRunDelivery(loc);
    U.showToast('本次任务暂无可打开的交付文件', { undoable: false });
  }

  // 「重跑整组 / 打回重做」：任务组整组重跑，普通任务打回重做
  function reworkButton(task) {
    return task.isGroup
      ? { label: '🔄 重跑整组', action: 'restartGroup', cls: 'to-rework' }
      : { label: '🔄 打回重做', action: 'rework', cls: 'to-rework' };
  }

  // 卡片右侧的操作按钮。「移入待做」不放按钮：把卡片拖到左侧「待做事项」即可
  function buildQuickMoveButtons(task) {
    const wrap = document.createElement('div');
    wrap.className = 'task-quick-actions';

    const STATUS = Workbench.STATUS;
    const buttons = [];

    if (task.isGroup && task.status !== STATUS.DELETED) {
      buttons.push({ label: '✏️ 编辑组', action: 'editGroup', cls: 'to-todo' });
    }

    if (task.status === STATUS.TODO) {
      buttons.push({ label: '▶️ 执行任务', action: 'execute', cls: 'to-progress' });
      if (Workbench.store.canSubmitTaskForReview(task)) buttons.push({ label: '提交验收', next: STATUS.REVIEW, cls: 'to-done' });
      buttons.push({ label: '📦 归档', next: STATUS.ARCHIVED, cls: 'to-archived' });
    } else if (task.status === STATUS.IN_PROGRESS) {
      const canStop = (Workbench.store.canStopTaskExecution && Workbench.store.canStopTaskExecution(task)) ||
        U.isTaskAiRunning(task.id) || Workbench.store.isTaskStopping(task);
      const latestExec = U.getLatestExecution(task);
      const pendingApproval = task.approval && task.approval.status === 'pending';
      if (canStop) {
        buttons.push({ label: Workbench.store.isTaskStopping(task) ? '⏳ 切断中' : '⏹ 切断', action: 'stopExecution', cls: 'to-danger' });
      } else if (task.isGroup && task.awaitingNextStep) {
        const stepFolder = Workbench.store.getGroupStepFolder ? Workbench.store.getGroupStepFolder(task) : null;
        if (stepFolder) {
          buttons.push({ label: '📂 查看本步结果', action: 'openStepFolder', stepFolder: stepFolder, cls: 'to-done' });
        }
        if (!task.autoWorkflow || Workbench.store.autoWorkflowBlocker(task)) {
          buttons.push({ label: '▶️ 下一步', action: 'execute', cls: 'to-progress' });
        }
      } else if (!pendingApproval && !U.isGroupHumanStepRunning(task) && latestExec && latestExec.status === 'cancelled') {
        buttons.push({ label: task.isGroup ? '▶️ 重试本步' : '▶️ 重新执行', action: 'execute', cls: 'to-progress' });
      }
      if (U.isGroupHumanStepRunning(task)) buttons.push({ label: '完成本步', action: 'completeGroupStep', cls: 'to-done' });
      if (Workbench.store.canSubmitTaskForReview(task)) buttons.push({ label: '提交验收', next: STATUS.REVIEW, cls: 'to-done' });
    } else if (task.status === STATUS.REVIEW) {
      buttons.push({ label: '✅ 验收通过', next: STATUS.DONE, cls: 'to-done' });
      const hasExecution = U.getCurrentSuccessfulExecution(task);
      if (hasExecution) buttons.push(reworkButton(task));
    } else if (task.status === STATUS.DONE) {
      buttons.push(reworkButton(task));
      buttons.push({ label: '📦 归档', next: STATUS.ARCHIVED, cls: 'to-archived' });
    } else if (task.status === STATUS.ARCHIVED) {
      buttons.push(reworkButton(task));
      if (Workbench.store.isTaskAccepted(task) && !Workbench.store.getReviewBlocker(task.id) &&
        (!task.isGroup || !Workbench.store.getGroupActiveItem(task))) {
        buttons.push({ label: '移回已完成', next: STATUS.DONE, cls: 'to-done' });
      }
    } else if (task.status === STATUS.DELETED) {
      buttons.push({ label: '恢复任务', action: 'restore', cls: 'to-todo' });
    }

    if (task.status !== STATUS.DELETED) {
      buttons.push({ label: '🗑️ 删除', next: STATUS.DELETED, cls: 'to-danger' });
    }

    buttons.forEach(function (cfg) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-move-btn ' + cfg.cls;
      btn.textContent = cfg.label;
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (cfg.action === 'execute') {
          U.handleExecuteTask(task.id);
        } else if (cfg.action === 'stopExecution') {
          U.handleStopRunningTask(task.id);
        } else if (cfg.action === 'openStepFolder') {
          const fresh = Workbench.store.getTaskById(task.id);
          const loc = (Workbench.store.getGroupStepFolder && Workbench.store.getGroupStepFolder(fresh)) || cfg.stepFolder;
          openStepResultFolder(loc);
        } else if (cfg.action === 'completeGroupStep') {
          U.handleCompleteGroupStep(task.id);
        } else if (cfg.action === 'restartGroup') {
          U.handleExecuteTask(task.id, { restartGroup: true });
        } else if (cfg.action === 'editGroup') {
          const latestLog = (task.executionLogs || [])[0];
          if (latestLog && latestLog.status === 'running') {
            U.showToast('任务组正在执行，结束后再编辑', { undoable: false });
            return;
          }
          U.openGroupEditor(Workbench.store.getTaskById(task.id));
        } else if (cfg.action === 'rework') {
          U.openReworkModal(task.id);
        } else if (cfg.action === 'restore') {
          U.handleRestoreTask(task.id);
        } else {
          U.handleMoveTask(task.id, cfg.next);
        }
      });
      wrap.appendChild(btn);
    });

    return wrap;
  }

  // 列表式卡片：一张卡占一行，主体分三栏「标题与正文 | 标签与执行状态 | 时间与按钮」，
  // 提醒条（报错、审批、子任务进度、主管意见）排在这一行下面，占满整行。
  function arrangeCardAsRow(card) {
    const take = function (selector) {
      return Array.prototype.filter.call(card.children, function (el) { return el.matches(selector); });
    };
    const makeCol = function (className, parts) {
      const col = document.createElement('div');
      col.className = className;
      parts.forEach(function (el) { col.appendChild(el); });
      return col;
    };
    const main = makeCol('task-row-main', take('.subtask-card-strip, .task-top, .task-note, .group-step-progress'));
    const tags = makeCol('task-row-tags', take('.task-assignee-row, .exec-status-row'));
    const side = makeCol('task-row-side', take('.task-meta, .deleted-card-actions'));
    const line = document.createElement('div');
    line.className = 'task-row-line';
    line.appendChild(main);
    line.appendChild(tags);
    line.appendChild(side);
    card.insertBefore(line, card.firstChild);
  }

  // 任务组的分段进度条：一步一格（绿=完成，紫=当前，红=出错，灰=未开始），右边写当前到哪一步
  function createGroupStepProgress(task) {
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    if (!items.length) return null;
    const STATUS = Workbench.STATUS;
    const activeIndex = items.findIndex(function (item) { return item.status !== 'done'; });
    const active = activeIndex >= 0 ? items[activeIndex] : null;
    const latest = (task.executionLogs || [])[0];
    const running = task.status === STATUS.IN_PROGRESS && latest && latest.status === 'running';
    const started = items.some(function (item) { return item.status !== 'pending'; }) || running;

    let text;
    let state = 'idle';
    if (!active) {
      text = '已完成全部步骤';
      state = 'done';
    } else {
      const stepName = '第 ' + (activeIndex + 1) + ' 步：' + (active.title || '未命名步骤');
      if (active.status === 'failed') {
        text = '出错 · ' + stepName;
        state = 'failed';
      } else if (running) {
        text = (Workbench.store.isRunStopping(latest) ? '切断中 · ' : '进行中 · ') + stepName;
        state = 'running';
      } else if (task.awaitingNextStep) {
        const autoNext = task.autoWorkflow && !Workbench.store.autoWorkflowBlocker(task);
        text = (autoNext ? '即将自动执行 · ' : '待继续 · ') + stepName;
        state = autoNext ? 'running' : 'waiting';
      } else if (!started) {
        text = '未开始 · ' + stepName;
      } else {
        text = '下一步 · ' + stepName;
      }
    }

    const wrap = document.createElement('div');
    wrap.className = 'group-step-progress is-' + state;
    wrap.title = items.map(function (item, i) {
      const mark = item.status === 'done' ? '✓' : (item.status === 'failed' ? '✕' : (i === activeIndex ? '▶' : '·'));
      return mark + ' 第 ' + (i + 1) + ' 步：' + (item.title || '未命名步骤');
    }).join('\n');

    const bar = document.createElement('span');
    // 步骤多时每格变窄，进度条不至于太长
    bar.className = 'group-step-bar' + (items.length > 6 ? ' is-dense' : '');
    bar.setAttribute('aria-hidden', 'true');
    items.forEach(function (item, i) {
      const seg = document.createElement('span');
      seg.className = 'group-step-seg' +
        (item.status === 'done' ? ' is-done' : '') +
        (item.status === 'failed' ? ' is-failed' : '') +
        (i === activeIndex && item.status !== 'failed' ? ' is-current' : '');
      bar.appendChild(seg);
    });
    wrap.appendChild(bar);

    const label = document.createElement('span');
    label.className = 'group-step-text';
    label.textContent = text;
    wrap.appendChild(label);
    return wrap;
  }

  function createTaskCard(task, memberMap, categoryMap) {
    const card = document.createElement('article');
    const stateCls =
      task.status === Workbench.STATUS.DONE
        ? ' is-done'
        : task.status === Workbench.STATUS.ARCHIVED
          ? ' is-archived'
          : task.status === Workbench.STATUS.DELETED
            ? ' is-deleted'
            : '';
    const isSubtask = task.taskLevel === 'sub';
    card.className = 'task-card' + stateCls + (isSubtask ? ' is-subtask' : '') + (task.isGroup ? ' is-group' : '');
    card.dataset.id = task.id;
    card.setAttribute('draggable', 'true');
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');

    // 任务组卡片顶部：叠层图标 +「任务组」，和子任务标识放在同一位置
    if (task.isGroup) {
      const groupStrip = document.createElement('div');
      groupStrip.className = 'subtask-card-strip';
      const groupFlag = document.createElement('span');
      groupFlag.className = 'group-flag-badge' + (task.autoWorkflow ? ' is-auto' : '');
      groupFlag.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 3 7.5l9 4.5 9-4.5z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg>';
      groupFlag.appendChild(document.createTextNode(task.autoWorkflow ? '自动任务组' : '任务组'));
      if (task.taskCode) groupFlag.title = '任务编号：' + task.taskCode;
      groupStrip.appendChild(groupFlag);
      card.appendChild(groupStrip);
    }

    // 子任务卡片顶部显示显眼的专属标识条（主任务保持原样）
    if (isSubtask) {
      const subStrip = document.createElement('div');
      subStrip.className = 'subtask-card-strip';

      const subFlag = document.createElement('span');
      subFlag.className = 'subtask-flag-badge';
      const subSuffix = (typeof task.subIndex === 'number' && task.subIndex >= 1) ? ('S' + task.subIndex) : 'S';
      subFlag.appendChild(U.createSubtaskIconSvg(13));
      subFlag.appendChild(document.createTextNode('子任务 · ' + subSuffix));
      if (task.parentTaskId) {
        const parentTask = Workbench.store.getTaskById(task.parentTaskId);
        if (parentTask) {
          subFlag.title = '所属主任务：' + (parentTask.taskCode ? ('[' + parentTask.taskCode + '] ') : '') + parentTask.title;
        }
      }
      // 任务编号不在卡片上显示，悬停「子任务」标识可看，完整信息在详情里
      if (task.taskCode) {
        subFlag.title = (subFlag.title ? subFlag.title + '；' : '') + '任务编号：' + task.taskCode;
      }
      subStrip.appendChild(subFlag);
      card.appendChild(subStrip);
    }

    const prioKey = Workbench.PRIORITY_META[task.priority] ? task.priority : 'normal';
    const prioInfo = Workbench.PRIORITY_META[prioKey];

    // 顶部：标题 + 绿/橙/红圈优先级标签
    const top = document.createElement('div');
    top.className = 'task-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'task-title-wrap';

    if (task.status === Workbench.STATUS.DONE) {
      const check = document.createElement('span');
      check.className = 'task-done-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
      titleWrap.appendChild(check);
    }

    const titleEl = document.createElement('h4');
    titleEl.className = 'task-title';
    titleEl.textContent = task.title;
    titleEl.title = task.title;
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(U.createStarButton(task));
    top.appendChild(titleWrap);

    const prioGroup = document.createElement('div');
    prioGroup.className = 'task-priority-group';

    const prioPill = document.createElement('span');
    prioPill.className = 'priority-pill ' + prioKey;
    const prioDot = document.createElement('span');
    prioDot.className = 'priority-dot ' + prioKey;
    prioDot.setAttribute('aria-hidden', 'true');
    prioPill.appendChild(prioDot);
    prioPill.appendChild(document.createTextNode(prioInfo.label));
    prioGroup.appendChild(prioPill);
    top.appendChild(prioGroup);

    card.appendChild(top);

    // 正文摘要
    if (task.note) {
      const noteEl = document.createElement('p');
      noteEl.className = 'task-note';
      noteEl.textContent = task.note;
      card.appendChild(noteEl);
    }

    if (task.isGroup) {
      const progress = createGroupStepProgress(task);
      if (progress) card.appendChild(progress);
    }

    // 任务类别 + 指派角色与 AI 模型 + 定时/周期标签
    const category = task.categoryId ? categoryMap[task.categoryId] : null;
    const assignee = task.assigneeId ? memberMap[task.assigneeId] : null;
    const scheduleLabel = task.schedule ? Workbench.store.formatScheduleLabel(task.schedule) : '';
    const cycleText = task.cycleIndex
      ? ('第 ' + task.cycleIndex + ' 期' + (task.cycleLabel ? ' · ' + task.cycleLabel : ''))
      : '';
    const currentRun = U.getCurrentSuccessfulExecution(task);
    const aiPublisher = task.publisherType === 'ai' ? (task.publisherName || 'AI 主管') : '';
    if (category || assignee || scheduleLabel || cycleText || aiPublisher) {
      const assignRow = document.createElement('div');
      assignRow.className = 'task-assignee-row';

      if (category) {
        const catTag = document.createElement('span');
        catTag.className = 'category-tag';
        const catDot = document.createElement('span');
        catDot.className = 'category-dot';
        catDot.style.background = category.color || '#4f46e5';
        catTag.appendChild(catDot);
        catTag.appendChild(document.createTextNode(category.name));
        assignRow.appendChild(catTag);
      }

      if (assignee) {
        const pill = document.createElement('span');
        pill.className = 'assignee-pill' + (assignee.type === 'ai' ? ' is-ai' : '');

        const miniAvatar = document.createElement('span');
        miniAvatar.className = 'mini-avatar';
        U.renderAvatarContent(
          miniAvatar,
          assignee.avatarImage,
          assignee.avatarColor,
          assignee.type === 'ai' ? 'AI' : U.getAvatarInitial(assignee.name)
        );
        pill.appendChild(miniAvatar);
        pill.appendChild(document.createTextNode(assignee.name));
        assignRow.appendChild(pill);

        // 员工已绑定模型时不再重复显示模型名，只在未绑定时提醒
        if (assignee.type === 'ai' && !Workbench.store.getMemberModelId(assignee)) {
          const tierTag = document.createElement('span');
          tierTag.className = 'model-tier-tag is-missing';
          tierTag.textContent = '未配置模型';
          assignRow.appendChild(tierTag);
        }
      }

      // AI 主管发布的任务：和其他标签放在一起，不再挤在优先级旁边
      if (aiPublisher) {
        const pubTag = document.createElement('span');
        pubTag.className = 'publisher-tag';
        pubTag.textContent = aiPublisher + ' 发布';
        pubTag.title = '由 AI 主管「' + aiPublisher + '」发布';
        assignRow.appendChild(pubTag);
      }

      if (currentRun && currentRun.executorType === 'ai' && currentRun.output) {
        const aiDone = document.createElement('span');
        aiDone.className = 'ai-done-tag';
        aiDone.textContent = '已产出';
        assignRow.appendChild(aiDone);
      }

      if (scheduleLabel) {
        const isPausedRecurring = task.schedule.type === 'recurring' && task.status === Workbench.STATUS.ARCHIVED;
        const schTag = document.createElement('span');
        schTag.className = 'schedule-tag' + (task.schedule.type === 'recurring' ? ' is-recurring' : '');
        schTag.textContent = isPausedRecurring ? (scheduleLabel + '（已暂停）') : scheduleLabel;
        assignRow.appendChild(schTag);
      }

      if (cycleText) {
        const cycleTag = document.createElement(task.sourceTemplateId ? 'button' : 'span');
        if (task.sourceTemplateId) {
          cycleTag.type = 'button';
          cycleTag.title = '查看周期模板与往期记录';
          cycleTag.addEventListener('keydown', e => e.stopPropagation());
          cycleTag.addEventListener('click', function (e) {
            e.stopPropagation();
            if (!Workbench.store.getTaskTemplateById(task.sourceTemplateId)) {
              U.showToast('来源模板已删除，本期任务仍可查看');
              return;
            }
            U.openTemplateManager({ cycleId: task.sourceTemplateId });
          });
        }
        cycleTag.className = 'schedule-tag is-cycle';
        cycleTag.textContent = cycleText + (task.cyclePending ? ' · 等待派发' : '');
        assignRow.appendChild(cycleTag);
      }


      const logsForBadge = Array.isArray(task.executionLogs) ? task.executionLogs : [];
      if (logsForBadge.length >= 2) {
        const parsedRs = Workbench.store.resolveLogsRoundSteps(logsForBadge);
        const totalRounds = parsedRs.maxRound;
        const reworkCount = logsForBadge.filter(function (l) { return Boolean(U.getRework(task, l)); }).length;
        const roundBadge = document.createElement('span');
        roundBadge.className = 'task-round-badge';
        if (totalRounds >= 2) {
          roundBadge.textContent = reworkCount > 0
            ? ('共 ' + totalRounds + ' 轮 · ' + reworkCount + ' 退回')
            : ('共 ' + totalRounds + ' 轮 · ' + logsForBadge.length + ' Step');
        } else {
          roundBadge.textContent = '第 1 轮 · ' + logsForBadge.length + ' Step';
        }
        roundBadge.title = '点开卡片切换至「历程」页签查看按轮次（Round）与步骤（Step）拆分的明细';
        assignRow.appendChild(roundBadge);
      }

      card.appendChild(assignRow);
    }

    // 非待做卡片显示执行状态及对应交付。
    const latestExec = U.getLatestExecution(task);
    const outputLoc = resolveRunDelivery(task, currentRun);
    const canSync = Boolean(Workbench.store.getProjectDelivery(task));
    if ((latestExec && task.status !== Workbench.STATUS.TODO) || outputLoc || canSync) {
      const execRow = document.createElement('div');
      execRow.className = 'exec-status-row';

      if (latestExec && task.status !== Workbench.STATUS.TODO) {
        const execPill = document.createElement('span');
        U.fillExecStatusPill(execPill, latestExec);
        execRow.appendChild(execPill);
      }

      if (outputLoc) {
        const outBtn = document.createElement('button');
        outBtn.type = 'button';
        outBtn.className = 'view-output-btn';
        outBtn.textContent = '📂 查看本次交付 · ' + outputLoc.files.length;
        outBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          handleOpenTaskOutput(task.id);
        });
        execRow.appendChild(outBtn);
      }

      if (canSync) {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'view-output-btn';
        syncBtn.textContent = '同步到项目库';
        syncBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          U.openProjectSync(task.id);
        });
        execRow.appendChild(syncBtn);
      }

      card.appendChild(execRow);
    }

    // 主任务关联了必做子任务时，在主卡上实时同步展示子任务进度 / 子任务报错 / 待审批联动提醒
    if (task.taskLevel !== 'sub' && Workbench.store.getParentTaskProgress) {
      const subProg = Workbench.store.getParentTaskProgress(task.id);
      if (subProg.total > 0) {
        const subBar = document.createElement('div');
        const barText = document.createElement('span');
        let actionBtn = null;

        if (subProg.failedCount > 0) {
          subBar.className = 'parent-subtask-bar is-error';
          barText.textContent = '⛔ 子任务报错（' + subProg.failedCount + '/' + subProg.total + '）· 主任务等待处理';
          actionBtn = document.createElement('button');
          actionBtn.type = 'button';
          actionBtn.className = 'parent-subtask-bar-action';
          actionBtn.textContent = '去处理';
          actionBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            const firstErr = subProg.failedTasks[0];
            if (firstErr) U.openTaskModal(firstErr.id, { focusError: true });
          });
        } else if (subProg.pendingApprovalCount > 0) {
          subBar.className = 'parent-subtask-bar is-approval';
          barText.textContent = '⚠ 子任务待审批（' + subProg.pendingApprovalCount + ' 条）· 已完成 ' + subProg.completed + '/' + subProg.total;
          actionBtn = document.createElement('button');
          actionBtn.type = 'button';
          actionBtn.className = 'parent-subtask-bar-action';
          actionBtn.textContent = '去审批';
          actionBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            const firstAppr = subProg.pendingApprovalTasks[0];
            if (firstAppr) U.openTaskModal(firstAppr.id, { focusApproval: true });
          });
        } else if (subProg.archivedUnaccepted.length > 0) {
          subBar.className = 'parent-subtask-bar is-approval';
          barText.textContent = '⚠ 有 ' + subProg.archivedUnaccepted.length + ' 条子任务未验收就归档了 · 已完成 ' +
            subProg.completed + '/' + subProg.total;
          subBar.title = '主任务会继续等待。请把子任务移回待做继续做，或删除不再等待。';
          actionBtn = document.createElement('button');
          actionBtn.type = 'button';
          actionBtn.className = 'parent-subtask-bar-action';
          actionBtn.textContent = '去处理';
          actionBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            U.openTaskModal(subProg.archivedUnaccepted[0].id);
          });
        } else if (!subProg.allDone) {
          subBar.className = 'parent-subtask-bar';
          if (task.awaitingSubtasks) {
            barText.textContent = '⏳ 主管成果已交付 · 等待必做子任务（' + subProg.completed + '/' + subProg.total + '）';
          } else {
            barText.appendChild(U.createSubtaskIconSvg(13));
            barText.appendChild(document.createTextNode(' 关联子任务进度：' + subProg.completed + '/' + subProg.total));
          }
        } else {
          subBar.className = 'parent-subtask-bar is-done';
          barText.textContent = '✓ 必做子任务已全部交付（' + subProg.total + '/' + subProg.total + '）';
        }

        subBar.appendChild(barText);
        if (actionBtn) subBar.appendChild(actionBtn);
        card.appendChild(subBar);
      }
    }

    // 「进行中」卡片：存在待审批申请时，下方新增「需要审批提醒 + 查看」
    if (task.status === Workbench.STATUS.IN_PROGRESS && task.approval && task.approval.status === 'pending') {
      card.classList.add('needs-approval');

      const alertBar = document.createElement('div');
      alertBar.className = 'approval-alert-bar';

      const left = document.createElement('div');
      left.className = 'approval-alert-left';

      const label = document.createElement('span');
      label.className = 'approval-alert-label';
      label.textContent = '⚠ 需要审批';
      left.appendChild(label);

      if (task.approval.outsideSandbox) {
        const sb = document.createElement('span');
        sb.className = 'approval-alert-sandbox';
        sb.textContent = '沙盒外';
        left.appendChild(sb);
      }

      const summaryText = document.createElement('span');
      summaryText.className = 'approval-alert-text';
      summaryText.textContent = U.supervisorIsHandling(task, 'approval')
        ? 'AI 主管正在评议 · ' + task.approval.title
        : (task.approval.title || 'AI 员工提交了权限申请');
      left.appendChild(summaryText);

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'approval-view-btn';
      viewBtn.textContent = '查看';
      viewBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        U.openTaskModal(task.id, { focusApproval: true });
      });

      alertBar.appendChild(left);
      alertBar.appendChild(viewBtn);
      card.appendChild(alertBar);
    }

    // 「进行中」卡片：遇到无法解决的报错/阻塞时，下方新增红色「执行报错 + 查看」提醒条
    if (task.status === Workbench.STATUS.IN_PROGRESS && task.errorReport && task.errorReport.status === 'open') {
      card.classList.add('has-error');

      const errBar = document.createElement('div');
      errBar.className = 'error-alert-bar';

      const errLeft = document.createElement('div');
      errLeft.className = 'approval-alert-left';

      const errLabel = document.createElement('span');
      errLabel.className = 'error-alert-label';
      errLabel.textContent = task.errorReport.source === 'quality' ? '⛔ 需要处理' : '⛔ 执行报错';
      errLeft.appendChild(errLabel);

      const errSummary = document.createElement('span');
      errSummary.className = 'approval-alert-text';
      errSummary.textContent = U.supervisorIsHandling(task, 'error')
        ? 'AI 主管正在处理 · ' + task.errorReport.title
        : (task.errorReport.title || '遇到无法解决的问题，需人工介入');
      errLeft.appendChild(errSummary);

      const errBtn = document.createElement('button');
      errBtn.type = 'button';
      errBtn.className = 'error-view-btn';
      errBtn.textContent = '查看处理';
      errBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        U.openTaskModal(task.id, { focusError: true });
      });

      errBar.appendChild(errLeft);
      errBar.appendChild(errBtn);
      card.appendChild(errBar);
    }

    const supervisorReview = (task.supervisorReviews || [])[0];
    if (supervisorReview && supervisorReview.decision !== 'pending') {
      const decisionLabels = { approve: '批准继续', reject: '驳回', retry: '建议重试', human: '转交人工' };
      const reviewLine = document.createElement('p');
      reviewLine.className = 'helper-text';
      reviewLine.textContent = 'AI 主管「' + supervisorReview.managerName + '」' +
        (decisionLabels[supervisorReview.decision] || '') + ' · ' + supervisorReview.note;
      card.appendChild(reviewLine);
    }

    // 底部：时间戳 + 悬浮快捷流转
    const meta = document.createElement('div');
    meta.className = 'task-meta';

    const timeEl = document.createElement('span');
    timeEl.className = 'task-time';
    if (task.status === Workbench.STATUS.ARCHIVED) {
      timeEl.textContent = '归档于 ' + U.formatTime(task.archivedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.DONE) {
      timeEl.textContent = '完成于 ' + U.formatTime(task.completedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.REVIEW) {
      timeEl.textContent = '提交于 ' + U.formatTime(task.updatedAt);
    } else if (task.status === Workbench.STATUS.DELETED) {
      const delTs = task.deletedAt || task.updatedAt || task.createdAt;
      const remainMs = Math.max(0, Workbench.store.getDeletedRetentionMs() - (Date.now() - delTs));
      const remainDays = Math.max(1, Math.ceil(remainMs / (24 * 60 * 60 * 1000)));
      timeEl.textContent = '删除于 ' + U.formatTime(delTs) + ' · 表盘保留剩余 ' + remainDays + ' 天';
    } else if (task.status === Workbench.STATUS.IN_PROGRESS && task.startedAt) {
      timeEl.textContent = '开始于 ' + U.formatTime(task.startedAt);
    } else {
      timeEl.textContent = '创建于 ' + U.formatTime(task.createdAt);
    }
    meta.appendChild(timeEl);
    if (task.status !== Workbench.STATUS.DELETED) {
      meta.appendChild(buildQuickMoveButtons(task));
    }
    card.appendChild(meta);

    // 【已删除】卡片：始终展示「恢复任务」与「彻底删除该任务」按钮
    if (task.status === Workbench.STATUS.DELETED) {
      const delActions = document.createElement('div');
      delActions.className = 'deleted-card-actions';

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'quick-move-btn to-todo';
      restoreBtn.textContent = '恢复任务';
      restoreBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        U.handleRestoreTask(task.id);
      });
      delActions.appendChild(restoreBtn);

      const purgeBtn = document.createElement('button');
      purgeBtn.type = 'button';
      purgeBtn.className = 'purge-task-btn';
      purgeBtn.textContent = '彻底删除该任务';
      purgeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        U.openPurgeTaskModal(task.id);
      });
      delActions.appendChild(purgeBtn);

      card.appendChild(delActions);
    }

    arrangeCardAsRow(card);

    card.addEventListener('click', function () {
      U.openTaskModal(task.id);
    });

    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        U.openTaskModal(task.id);
      }
    });

    card.addEventListener('dragstart', function (e) {
      S.draggingTaskId = task.id;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', task.id);
      }
    });

    card.addEventListener('dragend', function () {
      S.draggingTaskId = null;
      card.classList.remove('dragging');
      els.columns.forEach(function (col) { col.classList.remove('drag-over'); });
      if (els.taskNav) {
        els.taskNav.querySelectorAll('.drag-over').forEach(function (btn) { btn.classList.remove('drag-over'); });
      }
    });

    return card;
  }

  Object.assign(U, {
    openRunDelivery, openStepResultFolder,
    resolveRunDelivery: resolveRunDelivery,
    handleOpenTaskOutput: handleOpenTaskOutput,
    createTaskCard: createTaskCard,
  });
})(window);

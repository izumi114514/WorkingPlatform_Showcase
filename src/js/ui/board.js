// 任务看板：四栏任务卡片、历史任务、已删除、筛选与拖拽。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function createSubtaskIconSvg() { return U.createSubtaskIconSvg.apply(this, arguments); }
  function fillExecStatusPill() { return U.fillExecStatusPill.apply(this, arguments); }
  function formatTime() { return U.formatTime.apply(this, arguments); }
  function getAvatarInitial() { return U.getAvatarInitial.apply(this, arguments); }
  function getCurrentSuccessfulExecution() { return U.getCurrentSuccessfulExecution.apply(this, arguments); }
  function getLatestExecution() { return U.getLatestExecution.apply(this, arguments); }
  function getRework() { return U.getRework.apply(this, arguments); }
  function handleCompleteGroupStep() { return U.handleCompleteGroupStep.apply(this, arguments); }
  function handleExecuteTask() { return U.handleExecuteTask.apply(this, arguments); }
  function handleMoveTask() { return U.handleMoveTask.apply(this, arguments); }
  function handleRestoreTask() { return U.handleRestoreTask.apply(this, arguments); }
  function handleStopRunningTask() { return U.handleStopRunningTask.apply(this, arguments); }
  function isGroupHumanStepRunning() { return U.isGroupHumanStepRunning.apply(this, arguments); }
  function isTaskAiRunning() { return U.isTaskAiRunning.apply(this, arguments); }
  function openGroupEditor() { return U.openGroupEditor.apply(this, arguments); }
  function openPurgeTaskModal() { return U.openPurgeTaskModal.apply(this, arguments); }
  function openReworkModal() { return U.openReworkModal.apply(this, arguments); }
  function openTaskModal() { return U.openTaskModal.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function renderAvatarContent() { return U.renderAvatarContent.apply(this, arguments); }
  function showMoveNotice() { return U.showMoveNotice.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function supervisorIsHandling() { return U.supervisorIsHandling.apply(this, arguments); }

  let searchQuery = '';
  // 历史任务 / 已删除共用的时间筛选：range 为 'all' | 'today' | 'week' | 'month' | 'custom'，custom 时 date 为 'YYYY-MM-DD'
  const timeFilters = {
    archived: { range: 'all', date: '' },
    deleted: { range: 'all', date: '' },
  };
  const TIME_FILTER_META = {
    archived: { prefix: 'archived', label: '历史任务', verb: '归档', status: 'archived' },
    deleted: { prefix: 'deleted', label: '已删除任务', verb: '删除', status: 'deleted' },
  };
  let dateModalTarget = 'archived';
  let taskSpaceRequest = 0;
  const sectionSpaceState = {
    deleted: { req: 0, sig: '', bytes: null },
    archived: { req: 0, sig: '', bytes: null },
  };
  let clearOutputsSection = 'deleted';
  let deletedOutputSelection = [];
  let clearingDeletedOutputs = false;
  const DONE_FILTER_STORAGE_KEY = 'workbench_done_filter_v1';
  const DONE_FILTER_LABELS = { recent5: '最近5条', today: '今日', all: '全部' };
  let doneFilter = (function () {
    try {
      const saved = global.localStorage.getItem(DONE_FILTER_STORAGE_KEY);
      if (saved === 'recent5' || saved === 'today' || saved === 'all') return saved;
    } catch (e) {}
    return 'recent5';
  })();

  let draggingTaskId = null;

  // 任务区左侧导航：当前查看哪一类卡片（只是界面偏好，存在浏览器里）
  const TASK_VIEW_STORAGE_KEY = 'workbench_task_view_v1';
  // 'starred'（已收藏）不是任务状态，而是跨状态的视图：收藏的任务仍留在原来的分类里
  const STARRED_VIEW = 'starred';
  const TASK_VIEWS = ['todo', 'in_progress', 'awaiting_review', 'done', STARRED_VIEW, 'archived', 'deleted'];
  const STATUS_INDICATOR = {
    todo: 'indicator-todo',
    in_progress: 'indicator-progress',
    awaiting_review: 'indicator-review',
    done: 'indicator-done',
    archived: 'indicator-archived',
    deleted: 'indicator-deleted',
  };
  const STAR_PATH = 'M12 2.8l2.83 5.73 6.32.92-4.57 4.46 1.08 6.3L12 17.24l-5.66 2.97 1.08-6.3L2.85 9.45l6.32-.92z';

  // 星标开关：点一下收藏，再点一下取消
  function handleToggleStar(id, force) {
    const task = Workbench.store.getTaskById(id);
    if (!task) return;
    const next = typeof force === 'boolean' ? force : !task.starred;
    if (Boolean(task.starred) === next) return;
    Workbench.store.setTaskStarred(id, next);
    renderBoard();
    // 卡片从当前列表里消失（在「已收藏」里取消），或拖进「已收藏」时，用提示告诉结果
    if (activeTaskView === STARRED_VIEW || typeof force === 'boolean') {
      showToast(next ? ('已收藏「' + task.title + '」') : ('已取消收藏「' + task.title + '」'), { undoable: false });
    }
  }

  function createStarButton(task) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'task-star-btn' + (task.starred ? ' is-on' : '');
    btn.setAttribute('aria-pressed', task.starred ? 'true' : 'false');
    const label = task.starred ? '取消收藏' : '加入收藏';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.draggable = false;
    btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="' + STAR_PATH + '"/></svg>';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      handleToggleStar(task.id);
    });
    // 回车 / 空格只切换星标，不触发卡片打开详情
    btn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
    return btn;
  }
  let activeTaskView = (function () {
    try {
      const saved = global.localStorage.getItem(TASK_VIEW_STORAGE_KEY);
      if (TASK_VIEWS.indexOf(saved) !== -1) return saved;
    } catch (e) {}
    return 'todo';
  })();

  function applyTaskView() {
    els.columns.forEach(function (col) {
      col.classList.toggle('is-active', col.dataset.status === activeTaskView);
    });
    fitTaskLists();
    if (!els.taskNav) return;
    els.taskNav.querySelectorAll('[data-task-view]').forEach(function (btn) {
      const active = btn.dataset.taskView === activeTaskView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    });
    if (activeTaskView === Workbench.STATUS.DELETED || activeTaskView === Workbench.STATUS.ARCHIVED) {
      refreshSectionOutputsSpace(activeTaskView);
    }
  }

  // 列表最多露出 6 张卡片，再多就在列表里滚动查看。卡片高度不一（有提醒条的更高），
  // 所以按第 6 张卡片的实际底边算高度；看不见的列表（未选中、板块折叠）先不算。
  const LIST_VISIBLE_CARDS = 6;
  const listWidths = new WeakMap();

  function fitTaskList(container) {
    if (!container) return;
    const cards = container.querySelectorAll(':scope > .task-card');
    // 重新渲染会清空列表，滚动位置由 renderColumn 先记下来
    const savedScroll = container._keepScroll != null ? container._keepScroll : container.scrollTop;
    container._keepScroll = null;
    container.style.maxHeight = '';
    container.classList.remove('is-capped');
    if (cards.length <= LIST_VISIBLE_CARDS || container.offsetWidth === 0) return;
    const top = container.getBoundingClientRect().top;
    const sixth = cards[LIST_VISIBLE_CARDS - 1];
    // 任务组卡片下面露出叠层边缘，占用的是卡片的下外边距，要一起算进来
    const bottom = sixth.getBoundingClientRect().bottom + (parseFloat(global.getComputedStyle(sixth).marginBottom) || 0);
    const padBottom = parseFloat(global.getComputedStyle(container).paddingBottom) || 0;
    container.style.maxHeight = Math.ceil(bottom - top + padBottom) + 'px';
    container.classList.add('is-capped');
    container.scrollTop = savedScroll;
  }

  function fitTaskLists() {
    els.columns.forEach(function (col) {
      if (col.classList.contains('is-active')) fitTaskList(col.querySelector('.column-body'));
    });
  }

  // 列表宽度变化（窗口缩放、从隐藏变为可见）会改变卡片高度，需要重新计算
  const listResizeObserver = typeof global.ResizeObserver === 'function'
    ? new global.ResizeObserver(function (entries) {
      entries.forEach(function (entry) {
        const width = Math.round(entry.contentRect.width);
        if (listWidths.get(entry.target) === width) return;
        listWidths.set(entry.target, width);
        fitTaskList(entry.target);
      });
    })
    : null;

  function setTaskView(view) {
    if (TASK_VIEWS.indexOf(view) === -1) return;
    activeTaskView = view;
    try {
      global.localStorage.setItem(TASK_VIEW_STORAGE_KEY, view);
    } catch (e) {}
    applyTaskView();
  }

  function archiveRuleText(prefs) {
    return prefs.autoArchiveDays > 0 ? ('已完成超过 ' + prefs.autoArchiveDays + ' 天自动归档') : '不自动归档';
  }

  // 左侧导航上的数字；列里有报错或待审批的卡片时亮红点
  function updateTaskNav(counts) {
    if (!els.taskNav) return;
    els.taskNav.querySelectorAll('[data-task-view]').forEach(function (btn) {
      const view = btn.dataset.taskView;
      const countEl = btn.querySelector('.task-nav-count');
      const n = counts[view] || 0;
      if (countEl) countEl.textContent = String(n);
      btn.classList.toggle('has-items', n > 0);
      const col = els.columns.find(function (c) { return c.dataset.status === view; });
      const alert = Boolean(col && col.querySelector('.task-card.has-error, .task-card.needs-approval'));
      btn.classList.toggle('needs-attention', alert);
      btn.title = alert ? '有报错或待审批的任务' : '';
    });
  }

  // -------------------- 【任务】卡片渲染 --------------------

  function createEmptyState(status, isSearching) {
    const box = document.createElement('div');
    box.className = 'empty-state';

    const title = document.createElement('p');
    title.className = 'empty-state-title';

    const desc = document.createElement('p');
    desc.className = 'empty-state-desc';
    const prefs = Workbench.store.getPreferences();

    if (isSearching) {
      title.textContent = '没有匹配的任务';
      desc.textContent = '试试更换关键词或清空搜索';
    } else if (status === Workbench.STATUS.TODO) {
      title.textContent = '暂无待做事项';
      desc.textContent = '点击左侧「+ 新建事项」添加一条待做事项';
    } else if (status === Workbench.STATUS.IN_PROGRESS) {
      title.textContent = '暂无进行中的事项';
      desc.textContent = '点击待做事项的「执行任务」，将派发给对应员工开始执行';
    } else if (status === Workbench.STATUS.REVIEW) {
      title.textContent = '暂无待验收事项';
      desc.textContent = '交付的任务会在这里等候人工验收';
    } else if (status === Workbench.STATUS.DONE) {
      title.textContent = '暂无已完成事项';
      desc.textContent = '验收通过的事项会在这里展示，' + archiveRuleText(prefs);
    } else if (status === STARRED_VIEW) {
      title.textContent = '暂无收藏的任务';
      desc.textContent = '点任务标题后面的星星即可收藏，也可以把卡片拖到左侧「已收藏」';
    } else if (status === Workbench.STATUS.ARCHIVED) {
      title.textContent = '暂无历史任务';
      desc.textContent = prefs.autoArchiveDays > 0
        ? ('手动归档或已完成超过 ' + prefs.autoArchiveDays + ' 天的任务会收纳于此')
        : '手动归档的任务会收纳于此';
    } else {
      title.textContent = '暂无已删除任务';
      desc.textContent = '删除的任务会在表盘保留 ' + prefs.deletedRetentionDays + ' 天（到期隐藏但保留在本地数据库）';
    }

    box.appendChild(title);
    box.appendChild(desc);
    return box;
  }

  function resolveRunDelivery(task, log) {
    return Workbench.store.getRunDelivery(task, log);
  }

  async function openRunDelivery(loc) {
    const res = await Workbench.workspace.openFolder(loc.workspaceDir, 'outputs', loc.folderName, { requireShowcase: true });
    if (!res || !res.ok) {
      showToast((res && res.error) || '暂时无法打开交付文件夹', { undoable: false });
    }
  }

  async function openStepResultFolder(loc) {
    if (!loc || !loc.workspaceDir || !loc.folderName) {
      showToast('本步暂无可打开的产出文件夹', { undoable: false });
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
    showToast((res && res.error) || '暂时无法打开本步结果文件夹', { undoable: false });
  }

  function handleOpenTaskOutput(taskId) {
    const task = Workbench.store.getTaskById(taskId);
    const loc = resolveRunDelivery(task, getCurrentSuccessfulExecution(task));
    if (loc) return openRunDelivery(loc);
    showToast('本次任务暂无可打开的交付文件', { undoable: false });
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
      const canStop = (Workbench.store.canStopTaskExecution && Workbench.store.canStopTaskExecution(task)) || isTaskAiRunning(task.id);
      const latestExec = getLatestExecution(task);
      const pendingApproval = task.approval && task.approval.status === 'pending';
      if (canStop) {
        buttons.push({ label: '⏹ 切断', action: 'stopExecution', cls: 'to-danger' });
      } else if (task.isGroup && task.awaitingNextStep) {
        const stepFolder = Workbench.store.getGroupStepFolder ? Workbench.store.getGroupStepFolder(task) : null;
        if (stepFolder) {
          buttons.push({ label: '📂 查看本步结果', action: 'openStepFolder', stepFolder: stepFolder, cls: 'to-done' });
        }
        if (!task.autoWorkflow || Workbench.store.autoWorkflowBlocker(task)) {
          buttons.push({ label: '▶️ 下一步', action: 'execute', cls: 'to-progress' });
        }
      } else if (!pendingApproval && !isGroupHumanStepRunning(task) && latestExec && latestExec.status === 'cancelled') {
        buttons.push({ label: task.isGroup ? '▶️ 重试本步' : '▶️ 重新执行', action: 'execute', cls: 'to-progress' });
      }
      if (isGroupHumanStepRunning(task)) buttons.push({ label: '完成本步', action: 'completeGroupStep', cls: 'to-done' });
      if (Workbench.store.canSubmitTaskForReview(task)) buttons.push({ label: '提交验收', next: STATUS.REVIEW, cls: 'to-done' });
    } else if (task.status === STATUS.REVIEW) {
      buttons.push({ label: '✅ 验收通过', next: STATUS.DONE, cls: 'to-done' });
      const hasExecution = getCurrentSuccessfulExecution(task);
      if (hasExecution) buttons.push(reworkButton(task));
    } else if (task.status === STATUS.DONE) {
      buttons.push(reworkButton(task));
      buttons.push({ label: '📦 归档', next: STATUS.ARCHIVED, cls: 'to-archived' });
    } else if (task.status === STATUS.ARCHIVED) {
      buttons.push(reworkButton(task));
      if ((!task.archivedFromStatus || task.archivedFromStatus === STATUS.DONE) &&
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
          handleExecuteTask(task.id);
        } else if (cfg.action === 'stopExecution') {
          handleStopRunningTask(task.id);
        } else if (cfg.action === 'openStepFolder') {
          const fresh = Workbench.store.getTaskById(task.id);
          const loc = (Workbench.store.getGroupStepFolder && Workbench.store.getGroupStepFolder(fresh)) || cfg.stepFolder;
          openStepResultFolder(loc);
        } else if (cfg.action === 'completeGroupStep') {
          handleCompleteGroupStep(task.id);
        } else if (cfg.action === 'restartGroup') {
          handleExecuteTask(task.id, { restartGroup: true });
        } else if (cfg.action === 'editGroup') {
          const latestLog = (task.executionLogs || [])[0];
          if (latestLog && latestLog.status === 'running') {
            showToast('任务组正在执行，结束后再编辑', { undoable: false });
            return;
          }
          openGroupEditor(Workbench.store.getTaskById(task.id));
        } else if (cfg.action === 'rework') {
          openReworkModal(task.id);
        } else if (cfg.action === 'restore') {
          handleRestoreTask(task.id);
        } else {
          handleMoveTask(task.id, cfg.next);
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
        text = '进行中 · ' + stepName;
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
      subFlag.appendChild(createSubtaskIconSvg(13));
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
    titleWrap.appendChild(createStarButton(task));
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
    const currentRun = getCurrentSuccessfulExecution(task);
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
        renderAvatarContent(
          miniAvatar,
          assignee.avatarImage,
          assignee.avatarColor,
          assignee.type === 'ai' ? 'AI' : getAvatarInitial(assignee.name)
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
        const cycleTag = document.createElement('span');
        cycleTag.className = 'schedule-tag is-cycle';
        cycleTag.textContent = cycleText;
        assignRow.appendChild(cycleTag);
      }


      const logsForBadge = Array.isArray(task.executionLogs) ? task.executionLogs : [];
      if (logsForBadge.length >= 2) {
        const parsedRs = Workbench.store.resolveLogsRoundSteps(logsForBadge);
        const totalRounds = parsedRs.maxRound;
        const reworkCount = logsForBadge.filter(function (l) { return Boolean(getRework(task, l)); }).length;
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
    const latestExec = getLatestExecution(task);
    const outputLoc = resolveRunDelivery(task, currentRun);
    const canSync = Boolean(Workbench.store.getProjectDelivery(task));
    if ((latestExec && task.status !== Workbench.STATUS.TODO) || outputLoc || canSync) {
      const execRow = document.createElement('div');
      execRow.className = 'exec-status-row';

      if (latestExec && task.status !== Workbench.STATUS.TODO) {
        const execPill = document.createElement('span');
        fillExecStatusPill(execPill, latestExec);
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
            if (firstErr) openTaskModal(firstErr.id, { focusError: true });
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
            if (firstAppr) openTaskModal(firstAppr.id, { focusApproval: true });
          });
        } else if (!subProg.allDone) {
          subBar.className = 'parent-subtask-bar';
          if (task.awaitingSubtasks) {
            barText.textContent = '⏳ 主管成果已交付 · 等待必做子任务（' + subProg.completed + '/' + subProg.total + '）';
          } else {
            barText.appendChild(createSubtaskIconSvg(13));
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
      summaryText.textContent = supervisorIsHandling(task, 'approval')
        ? 'AI 主管正在评议 · ' + task.approval.title
        : (task.approval.title || 'AI 员工提交了权限申请');
      left.appendChild(summaryText);

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'approval-view-btn';
      viewBtn.textContent = '查看';
      viewBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openTaskModal(task.id, { focusApproval: true });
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
      errLabel.textContent = '⛔ 执行报错';
      errLeft.appendChild(errLabel);

      const errSummary = document.createElement('span');
      errSummary.className = 'approval-alert-text';
      errSummary.textContent = supervisorIsHandling(task, 'error')
        ? 'AI 主管正在处理 · ' + task.errorReport.title
        : (task.errorReport.title || '遇到无法解决的问题，需人工介入');
      errLeft.appendChild(errSummary);

      const errBtn = document.createElement('button');
      errBtn.type = 'button';
      errBtn.className = 'error-view-btn';
      errBtn.textContent = '查看处理';
      errBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openTaskModal(task.id, { focusError: true });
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
      timeEl.textContent = '归档于 ' + formatTime(task.archivedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.DONE) {
      timeEl.textContent = '完成于 ' + formatTime(task.completedAt || task.updatedAt);
    } else if (task.status === Workbench.STATUS.REVIEW) {
      timeEl.textContent = '提交于 ' + formatTime(task.updatedAt);
    } else if (task.status === Workbench.STATUS.DELETED) {
      const delTs = task.deletedAt || task.updatedAt || task.createdAt;
      const remainMs = Math.max(0, Workbench.store.getDeletedRetentionMs() - (Date.now() - delTs));
      const remainDays = Math.max(1, Math.ceil(remainMs / (24 * 60 * 60 * 1000)));
      timeEl.textContent = '删除于 ' + formatTime(delTs) + ' · 表盘保留剩余 ' + remainDays + ' 天';
    } else if (task.status === Workbench.STATUS.IN_PROGRESS && task.startedAt) {
      timeEl.textContent = '开始于 ' + formatTime(task.startedAt);
    } else {
      timeEl.textContent = '创建于 ' + formatTime(task.createdAt);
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
        handleRestoreTask(task.id);
      });
      delActions.appendChild(restoreBtn);

      const purgeBtn = document.createElement('button');
      purgeBtn.type = 'button';
      purgeBtn.className = 'purge-task-btn';
      purgeBtn.textContent = '彻底删除该任务';
      purgeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openPurgeTaskModal(task.id);
      });
      delActions.appendChild(purgeBtn);

      card.appendChild(delActions);
    }

    arrangeCardAsRow(card);

    card.addEventListener('click', function () {
      openTaskModal(task.id);
    });

    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openTaskModal(task.id);
      }
    });

    card.addEventListener('dragstart', function (e) {
      draggingTaskId = task.id;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', task.id);
      }
    });

    card.addEventListener('dragend', function () {
      draggingTaskId = null;
      card.classList.remove('dragging');
      els.columns.forEach(function (col) { col.classList.remove('drag-over'); });
      if (els.taskNav) {
        els.taskNav.querySelectorAll('.drag-over').forEach(function (btn) { btn.classList.remove('drag-over'); });
      }
    });

    return card;
  }

  function renderColumn(container, items, status, isSearching, memberMap, categoryMap) {
    if (container._keepScroll == null) container._keepScroll = container.scrollTop;
    container.innerHTML = '';
    if (items.length === 0) {
      container.appendChild(createEmptyState(status, isSearching));
      return;
    }
    const fragment = document.createDocumentFragment();
    items.forEach(function (task, index) {
      const card = createTaskCard(task, memberMap, categoryMap);
      // 左侧序号：这张卡片在当前列表里从上往下的位置（不是任务编号，排序变化时会跟着变）
      const line = card.querySelector('.task-row-line');
      if (line) {
        const num = document.createElement('span');
        num.className = 'task-row-index';
        num.textContent = String(index + 1);
        num.setAttribute('aria-hidden', 'true');
        line.insertBefore(num, line.firstChild);
      }
      // 「已收藏」里的卡片来自不同分类，在右侧标出它现在在哪一类
      if (status === STARRED_VIEW) {
        const side = card.querySelector('.task-row-side');
        const meta = Workbench.STATUS_META[task.status];
        if (side && meta) {
          const where = document.createElement('span');
          where.className = 'starred-status-tag';
          where.title = '这条任务现在在「' + meta.label + '」';
          const dot = document.createElement('span');
          dot.className = 'column-indicator ' + (STATUS_INDICATOR[task.status] || '');
          where.appendChild(dot);
          where.appendChild(document.createTextNode(meta.label));
          side.insertBefore(where, side.firstChild);
        }
      }
      fragment.appendChild(card);
    });
    container.appendChild(fragment);
  }

  function toLocalDateKey(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function getArchivedTaskTimestamp(task) {
    return (task && (task.archivedAt || task.completedAt || task.updatedAt || task.createdAt)) || 0;
  }

  function getDeletedTaskTimestamp(task) {
    return Workbench.store.getDeletedTaskTimestamp(task);
  }

  function getTimeFilterTimestamp(target, task) {
    return target === 'deleted' ? getDeletedTaskTimestamp(task) : getArchivedTaskTimestamp(task);
  }

  function timeFilterEl(target, suffix) {
    return document.getElementById(TIME_FILTER_META[target].prefix + suffix);
  }

  function matchesTimeFilter(ts, range, customDateKey, nowDate) {
    if (!range || range === 'all') return true;
    if (!ts) return false;
    const d = new Date(ts);
    if (isNaN(d.getTime())) return false;
    const ref = nowDate || new Date();

    if (range === 'today') {
      return toLocalDateKey(ts) === toLocalDateKey(ref.getTime());
    }
    if (range === 'week') {
      const day = ref.getDay() === 0 ? 7 : ref.getDay(); // 周一=1 .. 周日=7
      const start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - (day - 1), 0, 0, 0, 0).getTime();
      const end = start + 7 * 24 * 60 * 60 * 1000 - 1;
      return ts >= start && ts <= end;
    }
    if (range === 'month') {
      return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
    }
    if (range === 'custom') {
      return Boolean(customDateKey) && toLocalDateKey(ts) === customDateKey;
    }
    return true;
  }

  // 按当前时间筛选过滤，并更新筛选按钮上的数字和「指定日期」横幅
  function applyTimeFilter(target, baseItems, nowDate) {
    const state = timeFilters[target];
    const tsOf = function (t) { return getTimeFilterTimestamp(target, t); };
    const countFor = function (range) {
      return baseItems.filter(function (t) { return matchesTimeFilter(tsOf(t), range, '', nowDate); }).length;
    };
    const items = baseItems.filter(function (t) {
      return matchesTimeFilter(tsOf(t), state.range, state.date, nowDate);
    });
    const setCount = function (suffix, n) {
      const el = timeFilterEl(target, suffix);
      if (el) el.textContent = String(n);
    };
    setCount('CountAll', baseItems.length);
    setCount('CountToday', countFor('today'));
    setCount('CountWeek', countFor('week'));
    setCount('CountMonth', countFor('month'));
    const nav = timeFilterEl(target, 'TimeNav');
    if (nav) {
      nav.querySelectorAll('[data-time-range]').forEach(function (btn) {
        btn.classList.toggle('active', btn.dataset.timeRange === state.range);
      });
    }
    const banner = timeFilterEl(target, 'DateBanner');
    const bannerText = timeFilterEl(target, 'DateBannerText');
    if (banner && bannerText) {
      if (state.range === 'custom' && state.date) {
        bannerText.textContent = '📅 ' + state.date + ' 的' + TIME_FILTER_META[target].label + '（' + items.length + ' 条）';
        banner.hidden = false;
      } else {
        banner.hidden = true;
      }
    }
    return items;
  }

  function fillTimeFilterEmptyState(target, listEl, items) {
    const state = timeFilters[target];
    if (!listEl || items.length !== 0 || state.range === 'all') return;
    const rangeLabels = { today: '今日', week: '本周', month: '本月', custom: state.date || '所选日期' };
    const titleEl = listEl.querySelector('.empty-state-title');
    const descEl = listEl.querySelector('.empty-state-desc');
    if (titleEl) titleEl.textContent = (rangeLabels[state.range] || '该时间段') + '暂无' + TIME_FILTER_META[target].label;
    if (descEl) descEl.textContent = '可点击上方「全部」或其他时间范围查看其他记录';
  }

  function countTasksOnDate(target, dateKey) {
    const meta = TIME_FILTER_META[target];
    return Workbench.store.getTasks().filter(function (t) {
      return t.status === meta.status && toLocalDateKey(getTimeFilterTimestamp(target, t)) === dateKey;
    }).length;
  }

  function updateArchivedDateModalHint(dateKey) {
    if (!els.archivedDateHint) return;
    const meta = TIME_FILTER_META[dateModalTarget];
    if (!dateKey) {
      els.archivedDateHint.textContent = '请选择一个日期，确认后将展示该日' + meta.verb + '的' + meta.label + '。';
      return;
    }
    const matched = countTasksOnDate(dateModalTarget, dateKey);
    els.archivedDateHint.textContent = matched > 0
      ? (dateKey + ' 共有 ' + matched + ' 条' + meta.label + '，点击确认即可打开查看。')
      : (dateKey + ' 暂无' + meta.label + '记录（仍可确认切换查看）。');
  }

  // 「📅 时间筛选」弹窗：历史任务和已删除共用，target 决定筛哪一类
  function openDateFilterModal(target) {
    if (!els.archivedDateModalBackdrop) return;
    dateModalTarget = target;
    const meta = TIME_FILTER_META[target];
    const titleEl = document.getElementById('archivedDateModalTitle');
    if (titleEl) titleEl.textContent = '📅 ' + meta.label + '时间筛选';
    const quickLabel = document.getElementById('archivedQuickDatesLabel');
    if (quickLabel) quickLabel.textContent = '近期有' + meta.verb + '记录的日期';
    const initialDate = timeFilters[target].date || toLocalDateKey(Date.now());
    els.archivedDateInput.value = initialDate;
    els.archivedDateError.hidden = true;
    els.archivedDateInput.classList.remove('input-invalid');
    updateArchivedDateModalHint(initialDate);

    // 汇总近期有记录的日期作为快捷选项
    const dateCounts = {};
    Workbench.store.getTasks().forEach(function (t) {
      if (t.status !== meta.status) return;
      const key = toLocalDateKey(getTimeFilterTimestamp(target, t));
      if (key) dateCounts[key] = (dateCounts[key] || 0) + 1;
    });
    const recentDates = Object.keys(dateCounts).sort().reverse().slice(0, 8);
    if (els.archivedQuickDatesWrap && els.archivedQuickDatesList) {
      els.archivedQuickDatesList.innerHTML = '';
      if (recentDates.length > 0) {
        recentDates.forEach(function (dk) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'archived-quick-date-chip' + (dk === initialDate ? ' active' : '');
          chip.textContent = dk + ' (' + dateCounts[dk] + ')';
          chip.addEventListener('click', function () {
            els.archivedDateInput.value = dk;
            els.archivedDateError.hidden = true;
            els.archivedDateInput.classList.remove('input-invalid');
            updateArchivedDateModalHint(dk);
            els.archivedQuickDatesList.querySelectorAll('.archived-quick-date-chip').forEach(function (c) {
              c.classList.toggle('active', c === chip);
            });
          });
          els.archivedQuickDatesList.appendChild(chip);
        });
        els.archivedQuickDatesWrap.hidden = false;
      } else {
        els.archivedQuickDatesWrap.hidden = true;
      }
    }

    els.archivedDateModalBackdrop.hidden = false;
    els.archivedDateInput.focus();
  }

  function closeArchivedDateModal() {
    if (!els.archivedDateModalBackdrop) return;
    els.archivedDateModalBackdrop.hidden = true;
  }

  // 上一次渲染时每张卡片所在的列。和这次对比，换了列就弹出移动提醒。
  // 手动拖动、按钮操作、自动归档、子任务推动主任务、后台结算、其他页面的修改都会经过这里，
  // 因此一处对比就能覆盖所有卡片移动的情况。首次渲染只记录、不提醒；新建和彻底删除不算移动。
  // 一次移动只弹一条提醒：操作入口不再自己弹「已移入 xx」，而是在渲染前用 noteCardMove()
  // 登记补充说明和是否可撤销，由这里并进移动提醒。登记只对紧接着的这一次渲染有效。
  let lastCardColumns = null;
  let cardMoveNotes = new Map();
  let undoPending = false;
  U.cardMoveCount = 0;

  function noteCardMove(taskIds, info) {
    (Array.isArray(taskIds) ? taskIds : [taskIds]).forEach(function (id) {
      if (id) cardMoveNotes.set(id, info || {});
    });
  }

  function noteUndo() {
    undoPending = true;
  }

  // 完成提醒（提示音 + 通知）：和换列提醒一样，在每次渲染时对比上一次的结果。
  // 页面自己推进的、本地服务结算后同步过来的都会经过这里。只有本页打开之后才完成的才提醒，
  // 首次渲染只记录；同一次完成（同一个 key）在本页只提醒一次；同时开着多个页面时都弹通知，提示音只响一次。
  const PAGE_OPENED_AT = Date.now();
  const COMPLETION_SEEN_KEY = 'workbench_completion_notified_v1';
  let lastCompletionKeys = null;
  const announcedCompletions = new Set();

  // 本页没提醒过就弹通知；提示音只在第一个能出声的页面响（返回 false 表示本页静音）。
  // 本页还不能出声（没点过页面或关了提示音）就不占位，留给其他页面响。
  function claimCompletionSound(key) {
    if (!U.canPlayCompletionChime()) return false;
    try {
      const now = Date.now();
      const seen = JSON.parse(global.localStorage.getItem(COMPLETION_SEEN_KEY) || '{}') || {};
      if (seen[key]) return false;
      seen[key] = now;
      Object.keys(seen).forEach(function (k) { if (now - seen[k] > 24 * 60 * 60 * 1000) delete seen[k]; });
      global.localStorage.setItem(COMPLETION_SEEN_KEY, JSON.stringify(seen));
    } catch (err) {
      // 浏览器存储不可用时只按本页去重
    }
    return true;
  }

  function collectCompletionEvents(allTasks) {
    const nextKeys = new Map();
    const fresh = new Map();
    allTasks.forEach(function (task) {
      const event = Workbench.store.getCompletionEvent(task);
      if (!event) return;
      nextKeys.set(task.id, event.key);
      if (!lastCompletionKeys || lastCompletionKeys.get(task.id) === event.key) return;
      if (event.endedAt && event.endedAt < PAGE_OPENED_AT - 5000) return;
      if (announcedCompletions.has(event.key)) return;
      announcedCompletions.add(event.key);
      event.silent = !claimCompletionSound(event.key);
      fresh.set(task.id, event);
    });
    lastCompletionKeys = nextKeys;
    return fresh;
  }

  function announceCardMoves(allTasks) {
    const completions = collectCompletionEvents(allTasks);
    const nextColumns = new Map();
    const movedByColumn = new Map();
    allTasks.forEach(function (task) {
      nextColumns.set(task.id, task.status);
      const before = lastCardColumns && lastCardColumns.get(task.id);
      // 刚完成的任务由完成提醒说明去向，不再另弹换列提醒
      if (completions.has(task.id)) {
        const note = cardMoveNotes.get(task.id);
        completions.get(task.id).extra = (before && before !== task.status && note && note.extra) || '';
        if (before && before !== task.status) U.cardMoveCount += 1;
        return;
      }
      if (before && before !== task.status) {
        if (!movedByColumn.has(task.status)) movedByColumn.set(task.status, []);
        movedByColumn.get(task.status).push(task);
      }
    });
    lastCardColumns = nextColumns;
    const notes = cardMoveNotes;
    const fromUndo = undoPending;
    cardMoveNotes = new Map();
    undoPending = false;
    movedByColumn.forEach(function (moved, status) {
      // 有登记说明的卡片排在前面，提醒里显示它的标题
      moved.sort(function (a, b) { return (notes.has(b.id) ? 1 : 0) - (notes.has(a.id) ? 1 : 0); });
      const noted = moved.map(function (task) { return notes.get(task.id); }).filter(Boolean);
      const extra = fromUndo
        ? '已撤销上一步操作'
        : ((noted.find(function (info) { return info.extra; }) || {}).extra || '');
      showMoveNotice(moved[0].title || '未命名任务', status, moved.length, {
        extra: extra,
        undoable: !fromUndo && noted.some(function (info) { return info.undoable; }),
      });
      U.cardMoveCount += moved.length;
    });
    // 同一次渲染里有多条完成：各弹一条通知，提示音只响一次（有全部完成的就响两声）
    const events = Array.from(completions.values());
    const audible = events.filter(function (event) { return !event.silent; });
    const loudest = audible.find(function (event) { return event.kind === 'final'; }) || audible[0];
    events.forEach(function (event) {
      U.showCompletionNotice(event, fromUndo ? '' : event.extra, { silent: event !== loudest });
    });
  }

  function renderBoard() {
    // 每次渲染前检查「已完成超过设定天数」自动归档进「历史任务」
    Workbench.store.sweepAutoArchive();

    const allTasks = Workbench.store.getTasks();
    announceCardMoves(allTasks);
    const members = Workbench.store.getMembers();
    const categories = Workbench.store.getCategories();
    const memberMap = {};
    const categoryMap = {};
    members.forEach(function (m) { memberMap[m.id] = m; });
    categories.forEach(function (c) { categoryMap[c.id] = c; });

    const STATUS = Workbench.STATUS;
    const now = Date.now();
    const totalTodo = allTasks.filter(function (t) { return t.status === STATUS.TODO; }).length;
    const totalProgress = allTasks.filter(function (t) { return t.status === STATUS.IN_PROGRESS; }).length;
    const totalReview = allTasks.filter(function (t) { return t.status === STATUS.REVIEW; }).length;
    const totalDone = allTasks.filter(function (t) { return t.status === STATUS.DONE; }).length;
    const totalArchived = allTasks.filter(function (t) { return t.status === STATUS.ARCHIVED; }).length;

    if (els.statTodo) els.statTodo.textContent = String(totalTodo);
    if (els.statProgress) els.statProgress.textContent = String(totalProgress);
    if (els.statDone) els.statDone.textContent = String(totalDone);
    if (els.statReview) els.statReview.textContent = String(totalReview);
    if (els.statArchived) els.statArchived.textContent = String(totalArchived);
    els.archiveAllDoneBtn.hidden = totalDone === 0;
    const prefs = Workbench.store.getPreferences();
    if (els.archivedRuleHint) {
      els.archivedRuleHint.textContent = prefs.autoArchiveDays > 0
        ? ('已完成超过 ' + prefs.autoArchiveDays + ' 天自动归档至此')
        : '已关闭自动归档，可手动归档至此';
    }
    if (els.deletedRuleHint) {
      els.deletedRuleHint.textContent = '保留 ' + prefs.deletedRetentionDays + ' 天后从表盘隐藏（保留数据库）';
    }

    const kw = searchQuery.trim().toLowerCase();
    const isFiltering = kw.length > 0 || Boolean(S.categoryFilter);
    const filtered = allTasks.filter(function (t) {
      if (S.categoryFilter && t.categoryId !== S.categoryFilter) return false;
      if (!kw) return true;
      const assignee = t.assigneeId ? memberMap[t.assigneeId] : null;
      const category = t.categoryId ? categoryMap[t.categoryId] : null;
      return (
        t.title.toLowerCase().indexOf(kw) !== -1 ||
        (t.taskCode && t.taskCode.toLowerCase().indexOf(kw) !== -1) ||
        (t.note && t.note.toLowerCase().indexOf(kw) !== -1) ||
        (t.publisherName && t.publisherName.toLowerCase().indexOf(kw) !== -1) ||
        (assignee && assignee.name.toLowerCase().indexOf(kw) !== -1) ||
        (category && category.name.toLowerCase().indexOf(kw) !== -1)
      );
    });

    const sortByRecent = function (a, b) {
      return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt);
    };
    const sortByCompleted = function (a, b) {
      return (b.completedAt || b.updatedAt || b.createdAt) - (a.completedAt || a.updatedAt || a.createdAt);
    };

    const todoItems = filtered.filter(function (t) { return t.status === STATUS.TODO; }).sort(sortByRecent);
    const progressItems = filtered.filter(function (t) { return t.status === STATUS.IN_PROGRESS; }).sort(sortByRecent);
    const reviewItems = filtered.filter(function (t) { return t.status === STATUS.REVIEW; }).sort(sortByRecent);
    els.countReview.textContent = String(reviewItems.length);
    const baseDoneItems = filtered.filter(function (t) { return t.status === STATUS.DONE; }).sort(sortByCompleted);
    const todayKey = toLocalDateKey(now);
    const todayDoneItems = baseDoneItems.filter(function (t) {
      const ts = t.completedAt || t.updatedAt || t.createdAt;
      return ts && toLocalDateKey(ts) === todayKey;
    });
    const doneItems = doneFilter === 'recent5'
      ? baseDoneItems.slice(0, 5)
      : (doneFilter === 'today' ? todayDoneItems : baseDoneItems);

    if (els.doneFilterLabel) {
      els.doneFilterLabel.textContent = DONE_FILTER_LABELS[doneFilter] || '最近5条';
    }
    if (els.doneFilterBtn) {
      els.doneFilterBtn.classList.toggle('is-filtered', doneFilter !== 'all');
    }
    if (els.doneFilterCountRecent5) els.doneFilterCountRecent5.textContent = String(Math.min(5, baseDoneItems.length));
    if (els.doneFilterCountToday) els.doneFilterCountToday.textContent = String(todayDoneItems.length);
    if (els.doneFilterCountAll) els.doneFilterCountAll.textContent = String(baseDoneItems.length);
    if (els.doneFilterMenu) {
      els.doneFilterMenu.querySelectorAll('[data-done-filter]').forEach(function (optBtn) {
        const active = optBtn.dataset.doneFilter === doneFilter;
        optBtn.classList.toggle('active', active);
        optBtn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }

    const allArchived = allTasks.filter(function (t) { return t.status === STATUS.ARCHIVED; });
    if (els.clearArchivedOutputsBtn) {
      els.clearArchivedOutputsBtn.disabled = allArchived.length === 0;
      updateClearOutputsButton('archived');
    }
    const baseArchivedItems = filtered.filter(function (t) { return t.status === STATUS.ARCHIVED; }).sort(sortByRecent);
    const nowDate = new Date(now);
    const archivedItems = applyTimeFilter('archived', baseArchivedItems, nowDate);

    // 已删除任务：仅在表盘展示设定天数内的记录；到期从表盘隐藏，但不清理数据库
    const allDeleted = allTasks.filter(function (t) { return t.status === STATUS.DELETED; });
    const expiredDeletedCount = allDeleted.filter(function (t) {
      return !Workbench.store.isDeletedTaskVisible(t, now);
    }).length;
    els.clearDeletedOutputsBtn.disabled = allDeleted.length === expiredDeletedCount;
    updateClearOutputsButton('deleted');
    const deletedVisibleItems = filtered
      .filter(function (t) { return Workbench.store.isDeletedTaskVisible(t, now); })
      .sort(sortByRecent);
    const deletedItems = applyTimeFilter('deleted', deletedVisibleItems, nowDate);

    els.countTodo.textContent = String(todoItems.length);
    els.countProgress.textContent = String(progressItems.length);
    if (doneItems.length < baseDoneItems.length) {
      els.countDone.textContent = doneItems.length + '/' + baseDoneItems.length;
      els.countDone.title = '当前展示 ' + doneItems.length + ' 条，共 ' + baseDoneItems.length + ' 条已完成事项';
    } else {
      els.countDone.textContent = String(doneItems.length);
      els.countDone.title = '共 ' + doneItems.length + ' 条已完成事项';
    }
    els.countArchived.textContent = String(archivedItems.length);
    els.countDeleted.textContent = String(deletedItems.length);

    if (expiredDeletedCount > 0) {
      els.deletedDbNotice.textContent =
        '另有 ' + expiredDeletedCount + ' 条已删除任务超过 ' + prefs.deletedRetentionDays + ' 天，已从表盘清理（仍保留在本地数据库中）。';
      els.deletedDbNotice.hidden = false;
    } else {
      els.deletedDbNotice.hidden = true;
    }

    renderColumn(els.listTodo, todoItems, STATUS.TODO, isFiltering, memberMap, categoryMap);
    renderColumn(els.listProgress, progressItems, STATUS.IN_PROGRESS, isFiltering, memberMap, categoryMap);
    renderColumn(els.listReview, reviewItems, STATUS.REVIEW, isFiltering, memberMap, categoryMap);
    renderColumn(els.listDone, doneItems, STATUS.DONE, isFiltering || doneFilter !== 'all', memberMap, categoryMap);
    if (doneItems.length === 0 && doneFilter === 'today' && baseDoneItems.length > 0 && els.listDone) {
      const doneTitleEl = els.listDone.querySelector('.empty-state-title');
      const doneDescEl = els.listDone.querySelector('.empty-state-desc');
      if (doneTitleEl) doneTitleEl.textContent = '今日暂无已完成事项';
      if (doneDescEl) doneDescEl.textContent = '可点击右上角筛选切换为「最近5条」或「全部」查看其他记录';
    }
    renderColumn(els.listArchived, archivedItems, STATUS.ARCHIVED, isFiltering || timeFilters.archived.range !== 'all', memberMap, categoryMap);
    fillTimeFilterEmptyState('archived', els.listArchived, archivedItems);
    renderColumn(els.listDeleted, deletedItems, STATUS.DELETED, isFiltering || timeFilters.deleted.range !== 'all', memberMap, categoryMap);
    fillTimeFilterEmptyState('deleted', els.listDeleted, deletedItems);

    // 已收藏：除已删除外各分类里点过星标的任务，最近收藏的在前
    const starredItems = filtered.filter(function (t) {
      return t.starred && t.status !== STATUS.DELETED;
    }).sort(function (a, b) {
      return (b.starredAt || 0) - (a.starredAt || 0);
    });
    if (els.countStarred) els.countStarred.textContent = String(starredItems.length);
    if (els.listStarred) renderColumn(els.listStarred, starredItems, STARRED_VIEW, isFiltering, memberMap, categoryMap);

    updateTaskNav({
      todo: todoItems.length,
      in_progress: progressItems.length,
      awaiting_review: reviewItems.length,
      done: baseDoneItems.length,
      starred: starredItems.length,
      archived: baseArchivedItems.length,
      deleted: deletedVisibleItems.length,
    });
    applyTaskView();
  }

  function getArchivedTaskTimestamp(task) {
    return Number((task && (task.archivedAt || task.completedAt || task.updatedAt || task.createdAt)) || 0);
  }

  function getClearOutputsBtn(section) {
    return section === 'archived' ? els.clearArchivedOutputsBtn : els.clearDeletedOutputsBtn;
  }

  function formatReclaimableSpace(bytes) {
    const n = Number(bytes) || 0;
    const GB = 1024 * 1024 * 1024;
    const MB = 1024 * 1024;
    if (n >= GB) {
      const gb = (n / GB).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
      return gb + 'G空间';
    }
    if (n <= 0) return '0M空间';
    const mb = n / MB;
    if (mb < 0.1) return '<0.1M空间';
    return mb.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + 'M空间';
  }

  function updateClearOutputsButton(section) {
    const btn = getClearOutputsBtn(section);
    const state = sectionSpaceState[section];
    if (!btn || !state) return;
    if (btn.disabled || state.bytes === null) {
      btn.textContent = '一键清空任务产出';
      return;
    }
    btn.textContent =
      '一键清空任务产出（预计释放' + formatReclaimableSpace(state.bytes) + '）';
  }

  async function refreshSectionOutputsSpace(section, force) {
    const btn = getClearOutputsBtn(section);
    const state = sectionSpaceState[section];
    if (!btn || !state) return;
    const now = Date.now();
    const isArchived = section === 'archived';
    const targets = Workbench.store.getTasks().filter(function (task) {
      return isArchived
        ? task.status === Workbench.STATUS.ARCHIVED
        : Workbench.store.isDeletedTaskVisible(task, now);
    });
    if (!targets.length) {
      state.req++;
      state.sig = '';
      state.bytes = null;
      updateClearOutputsButton(section);
      return;
    }
    const sig = targets.map(function (t) {
      return t.id + ':' + (t.updatedAt || 0) + ':' + ((t.executionLogs && t.executionLogs.length) || 0);
    }).sort().join('|');
    if (!force && sig === state.sig && state.bytes !== null) {
      updateClearOutputsButton(section);
      return;
    }
    state.sig = sig;
    const req = ++state.req;
    try {
      const response = await fetch('/api/tasks/space-usage?section=' + encodeURIComponent(section), { cache: 'no-store' });
      const result = await response.json();
      if (req !== state.req) return;
      if (!response.ok || !result.ok || !Array.isArray(result.items)) return;
      state.bytes = result.items.reduce(function (sum, item) {
        return sum + (Number(item && item.bytes) || 0);
      }, 0);
      updateClearOutputsButton(section);
      if (
        els.clearDeletedOutputsDialog &&
        els.clearDeletedOutputsDialog.open &&
        clearOutputsSection === section &&
        !els.clearDeletedOutputsNext.hidden
      ) {
        showDeletedOutputConfirmation(false);
      }
    } catch (e) {
      // 忽略静默统计错误，保持按钮基础文案可用
    }
  }

  function formatTaskSpace(bytes) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      unit++;
    }
    return bytes.toLocaleString('zh-CN', { maximumFractionDigits: unit ? 1 : 0 }) + ' ' + units[unit];
  }

  function buildTaskSpaceCard(item, dateLabel) {
    const card = document.createElement('li');
    card.className = 'task-space-card';
    const title = document.createElement('h4');
    title.textContent = item.title;
    title.title = item.title;
    const date = document.createElement('time');
    date.className = 'task-space-date';
    date.textContent = dateLabel + ' ' + (formatTime(item.timestamp) || '—');
    if (item.timestamp) {
      const recordedAt = new Date(item.timestamp);
      date.dateTime = recordedAt.toISOString();
      date.title = dateLabel + ' ' + recordedAt.toLocaleString('zh-CN');
    }
    const priority = document.createElement('span');
    priority.className = 'priority-pill ' + item.priority;
    priority.textContent = Workbench.PRIORITY_META[item.priority].label;
    const size = document.createElement('strong');
    size.className = 'task-space-size';
    const visibleSize = formatTaskSpace(item.bytes);
    size.textContent = item.partial ? (item.bytes ? '已统计 ' + visibleSize : '暂无法统计') :
      (item.approximate ? '约 ' + visibleSize : visibleSize);
    size.title = size.textContent + (item.bytes ? ' · ' + item.bytes.toLocaleString('zh-CN') + ' 字节' : '');
    card.append(title, date, priority, size);
    return card;
  }

  async function openTaskSpace(section) {
    const request = ++taskSpaceRequest;
    const sectionLabel = section === 'deleted' ? '已删除' : (section === 'archived' ? '历史任务' : '已完成');
    const dateLabel = section === 'deleted' ? '删除' : (section === 'archived' ? '归档' : '完成');
    els.taskSpaceTitle.textContent = sectionLabel + ' · 占用空间';
    els.taskSpaceStatus.textContent = '正在统计本地产出…';
    els.taskSpaceStatus.hidden = false;
    els.taskSpaceGrid.hidden = true;
    els.taskSpaceGrid.replaceChildren();
    els.taskSpaceDialog.showModal();
    try {
      await Workbench.stateSync.flush();
      if (request !== taskSpaceRequest) return;
      const response = await fetch('/api/tasks/space-usage?section=' + encodeURIComponent(section), { cache: 'no-store' });
      const result = await response.json();
      if (request !== taskSpaceRequest) return;
      if (response.status === 404) throw new Error('请重启本地服务后再查看占用空间。');
      if (!response.ok || !result.ok) throw new Error((result.error && result.error.message) || '暂时无法统计占用空间。');
      if (sectionSpaceState[section]) {
        sectionSpaceState[section].bytes = result.items.reduce(function (sum, item) {
          return sum + (Number(item && item.bytes) || 0);
        }, 0);
        updateClearOutputsButton(section);
      }
      if (result.items.length) {
        const cards = result.items.map(function (item) { return buildTaskSpaceCard(item, dateLabel); });
        els.taskSpaceGrid.replaceChildren(...cards);
        els.taskSpaceGrid.hidden = false;
        els.taskSpaceStatus.hidden = true;
      } else {
        els.taskSpaceStatus.textContent = '当前板块暂无任务。';
      }
    } catch (error) {
      if (request === taskSpaceRequest) els.taskSpaceStatus.textContent = error.message;
    }
  }

  function showDeletedOutputConfirmation(finalStep) {
    const sectionLabel = clearOutputsSection === 'archived' ? '历史任务' : '已删除';
    const spaceState = sectionSpaceState[clearOutputsSection];
    els.clearDeletedOutputsStep.className = 'purge-step-badge ' + (finalStep ? 'step-2' : 'step-1');
    els.clearDeletedOutputsStep.textContent = finalStep ? '第 2 步 / 共 2 步 · 最终确认' : '第 1 步 / 共 2 步';
    const releaseNote = spaceState && spaceState.bytes !== null
      ? '预计释放' + formatReclaimableSpace(spaceState.bytes) + '。'
      : '';
    els.clearDeletedOutputsMessage.textContent = finalStep
      ? '是否要清除「' + sectionLabel + '」板块所有任务产出？该操作不可逆。'
      : '将清除「' + sectionLabel + '」板块内 ' + deletedOutputSelection.length + ' 个任务的产出，保留任务卡。' + releaseNote + '清理范围包含被筛选暂时隐藏的任务。';
    els.clearDeletedOutputsBack.hidden = !finalStep;
    els.clearDeletedOutputsNext.hidden = finalStep;
    els.clearDeletedOutputsConfirm.hidden = !finalStep;
    els.clearDeletedOutputsError.hidden = true;
  }

  async function confirmDeletedOutputClear() {
    if (clearingDeletedOutputs || els.clearDeletedOutputsConfirm.hidden || !deletedOutputSelection.length) return;
    clearingDeletedOutputs = true;
    const buttons = [els.clearDeletedOutputsCancel, els.clearDeletedOutputsBack, els.clearDeletedOutputsConfirm];
    buttons.forEach(function (button) { button.disabled = true; });
    els.clearDeletedOutputsConfirm.textContent = '正在清除…';
    els.clearDeletedOutputsError.hidden = true;
    try {
      await Workbench.stateSync.flush();
      const response = await fetch('/api/tasks/clear-deleted-outputs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, section: clearOutputsSection, tasks: deletedOutputSelection }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error((result.error && result.error.message) || '产出清理未完成，请重试。');
      Workbench.store.discardUndo();
      if (sectionSpaceState[clearOutputsSection]) {
        sectionSpaceState[clearOutputsSection].sig = '';
        sectionSpaceState[clearOutputsSection].bytes = null;
        updateClearOutputsButton(clearOutputsSection);
      }
      Workbench.stateSync.pollNow();
      const summary = '已清理 ' + result.clearedTasks + ' 个任务的产出，移除 ' + result.foldersRemoved + ' 个产出目录。' +
        (result.skipped ? '另有 ' + result.skipped + ' 个任务状态已变更，已跳过。' : '');
      if (result.failures.length) {
        els.clearDeletedOutputsError.textContent = [summary].concat(result.failures.map(function (failure) {
          return '「' + failure.title + '」' + failure.message;
        })).join('\n');
        els.clearDeletedOutputsError.hidden = false;
      } else {
        els.clearDeletedOutputsDialog.close();
        showToast(summary, { undoable: false });
      }
    } catch (error) {
      els.clearDeletedOutputsError.textContent = error.message;
      els.clearDeletedOutputsError.hidden = false;
      Workbench.stateSync.pollNow();
    } finally {
      clearingDeletedOutputs = false;
      els.clearDeletedOutputsConfirm.textContent = '确认清除产出';
      buttons.forEach(function (button) { button.disabled = false; });
    }
  }

  function bindBoardEvents() {
    els.taskSpaceButtons.forEach(function (button) {
      button.addEventListener('click', function () { openTaskSpace(button.dataset.taskSpace); });
    });
    els.taskSpaceDialog.addEventListener('close', function () { taskSpaceRequest++; });
    function openClearOutputsDialog(section) {
      const now = Date.now();
      const isArchived = section === 'archived';
      clearOutputsSection = isArchived ? 'archived' : 'deleted';
      deletedOutputSelection = Workbench.store.getTasks().filter(function (task) {
        return isArchived
          ? task.status === Workbench.STATUS.ARCHIVED
          : Workbench.store.isDeletedTaskVisible(task, now);
      }).map(function (task) {
        return { id: task.id, deletedAt: isArchived ? getArchivedTaskTimestamp(task) : getDeletedTaskTimestamp(task) };
      });
      if (!deletedOutputSelection.length) return;
      showDeletedOutputConfirmation(false);
      els.clearDeletedOutputsDialog.showModal();
    }
    if (els.clearArchivedOutputsBtn) {
      els.clearArchivedOutputsBtn.addEventListener('click', function () {
        openClearOutputsDialog('archived');
      });
    }
    els.clearDeletedOutputsBtn.addEventListener('click', function () {
      openClearOutputsDialog('deleted');
    });
    els.clearDeletedOutputsCancel.addEventListener('click', function () { els.clearDeletedOutputsDialog.close(); });
    els.clearDeletedOutputsBack.addEventListener('click', function () { showDeletedOutputConfirmation(false); });
    els.clearDeletedOutputsNext.addEventListener('click', function () {
      showDeletedOutputConfirmation(true);
      els.clearDeletedOutputsCancel.focus();
    });
    els.clearDeletedOutputsConfirm.addEventListener('click', confirmDeletedOutputClear);
    els.clearDeletedOutputsDialog.addEventListener('cancel', function (event) {
      if (clearingDeletedOutputs) event.preventDefault();
    });
    if (listResizeObserver) {
      els.columns.forEach(function (col) {
        const body = col.querySelector('.column-body');
        if (body) listResizeObserver.observe(body);
      });
    }
    let fitTimer = null;
    global.addEventListener('resize', function () {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(fitTaskLists, 120);
    });

    // 类别筛选
    els.categoryFilterSelect.addEventListener('change', function () {
      S.categoryFilter = els.categoryFilterSelect.value;
      renderBoard();
    });

    // 搜索过滤
    els.searchInput.addEventListener('input', function () {
      searchQuery = els.searchInput.value;
      els.searchClearBtn.hidden = searchQuery.length === 0;
      renderBoard();
    });

    els.searchClearBtn.addEventListener('click', function () {
      searchQuery = '';
      els.searchInput.value = '';
      els.searchClearBtn.hidden = true;
      renderBoard();
      els.searchInput.focus();
    });

    // 「已完成」栏下拉筛选（最近5条 / 今日 / 全部）
    function setDoneFilterMenuOpen(open) {
      if (!els.doneFilterMenu || !els.doneFilterBtn) return;
      els.doneFilterMenu.hidden = !open;
      els.doneFilterBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    if (els.doneFilterBtn && els.doneFilterMenu) {
      els.doneFilterBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        setDoneFilterMenuOpen(els.doneFilterMenu.hidden);
      });
      els.doneFilterMenu.addEventListener('click', function (e) {
        const opt = e.target.closest('[data-done-filter]');
        if (!opt) return;
        e.stopPropagation();
        const nextFilter = opt.dataset.doneFilter;
        if (nextFilter === 'recent5' || nextFilter === 'today' || nextFilter === 'all') {
          doneFilter = nextFilter;
          try {
            global.localStorage.setItem(DONE_FILTER_STORAGE_KEY, doneFilter);
          } catch (err) {}
          renderBoard();
        }
        setDoneFilterMenuOpen(false);
      });
      document.addEventListener('click', function (e) {
        if (!els.doneFilterMenu || els.doneFilterMenu.hidden) return;
        if (els.doneFilterDropdown && els.doneFilterDropdown.contains(e.target)) return;
        setDoneFilterMenuOpen(false);
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && els.doneFilterMenu && !els.doneFilterMenu.hidden) {
          setDoneFilterMenuOpen(false);
          if (els.doneFilterBtn) els.doneFilterBtn.focus();
        }
      });
    }

    // 将全部「已完成」任务一键归档至「历史任务」（周期性任务豁免历史归档，自动移回「待做事项」继续等待下次触发）
    els.archiveAllDoneBtn.addEventListener('click', function () {
      const doneTasks = Workbench.store.getTasks().filter(function (t) { return t.status === Workbench.STATUS.DONE; });
      const res = Workbench.store.archiveAllDone();
      if (res && res.total > 0) {
        // 移动提醒会分别显示归档进「历史任务」的和移回「待做事项」的周期任务
        doneTasks.forEach(function (t) {
          noteCardMove(t.id, {
            undoable: true,
            extra: Workbench.store.isRecurringTask(t) ? '周期任务不归档，等待下次执行' : '',
          });
        });
        renderAll();
      }
    });

    // 历史任务 / 已删除的时间筛选按钮与二级日期选择弹窗
    ['archived', 'deleted'].forEach(function (target) {
      const nav = timeFilterEl(target, 'TimeNav');
      if (nav) {
        nav.querySelectorAll('[data-time-range]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const range = btn.dataset.timeRange || 'all';
            if (range === 'custom') {
              openDateFilterModal(target);
              return;
            }
            timeFilters[target].range = range;
            renderBoard();
          });
        });
      }
      const changeBtn = timeFilterEl(target, 'ChangeDateBtn');
      if (changeBtn) changeBtn.addEventListener('click', function () { openDateFilterModal(target); });
      const clearBtn = timeFilterEl(target, 'ClearDateBtn');
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          timeFilters[target].range = 'all';
          renderBoard();
        });
      }
    });
    if (els.archivedDateCloseBtn) {
      els.archivedDateCloseBtn.addEventListener('click', closeArchivedDateModal);
    }
    if (els.archivedDateCancelBtn) {
      els.archivedDateCancelBtn.addEventListener('click', closeArchivedDateModal);
    }
    if (els.archivedDateInput) {
      els.archivedDateInput.addEventListener('input', function () {
        els.archivedDateError.hidden = true;
        els.archivedDateInput.classList.remove('input-invalid');
        updateArchivedDateModalHint(els.archivedDateInput.value);
      });
    }
    if (els.archivedDateForm) {
      els.archivedDateForm.addEventListener('submit', function (e) {
        e.preventDefault();
        const picked = (els.archivedDateInput.value || '').trim();
        if (!picked) {
          els.archivedDateError.textContent = '请先选择一个日期';
          els.archivedDateError.hidden = false;
          els.archivedDateInput.classList.add('input-invalid');
          els.archivedDateInput.focus();
          return;
        }
        const target = dateModalTarget;
        timeFilters[target].date = picked;
        timeFilters[target].range = 'custom';
        closeArchivedDateModal();
        renderBoard();
        const listEl = target === 'deleted' ? els.listDeleted : els.listArchived;
        const shownCount = listEl ? listEl.querySelectorAll('.task-card').length : 0;
        showToast('📅 已打开 ' + picked + ' 的' + TIME_FILTER_META[target].label + '（共 ' + shownCount + ' 条）', { undoable: false });
      });
    }

    // 左侧导航切换要看的那一类卡片
    if (els.taskNav) {
      els.taskNav.querySelectorAll('[data-task-view]').forEach(function (btn) {
        btn.addEventListener('click', function () { setTaskView(btn.dataset.taskView); });
      });
    }
    applyTaskView();

    // 拖拽投放：可以放进右侧当前列，也可以拖到左侧导航的某一项上
    const dropTargets = els.columns.map(function (col) {
      return { el: col, status: col.dataset.status };
    });
    if (els.taskNav) {
      els.taskNav.querySelectorAll('[data-task-view]').forEach(function (btn) {
        dropTargets.push({ el: btn, status: btn.dataset.taskView });
      });
    }
    dropTargets.forEach(function (target) {
      const el = target.el;
      const targetStatus = target.status;
      el.addEventListener('dragover', function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        el.classList.add('drag-over');
      });
      el.addEventListener('dragleave', function (e) {
        if (!el.contains(e.relatedTarget)) el.classList.remove('drag-over');
      });
      el.addEventListener('drop', function (e) {
        e.preventDefault();
        el.classList.remove('drag-over');
        const id = draggingTaskId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
        if (!id || !targetStatus) return;
        // 拖到「已收藏」等于点亮星标，任务留在原来的分类
        if (targetStatus === STARRED_VIEW) {
          handleToggleStar(id, true);
          return;
        }
        const current = Workbench.store.getTaskById(id);
        if (current && current.status === targetStatus) return;
        if (targetStatus === Workbench.STATUS.IN_PROGRESS) {
          handleExecuteTask(id);
        } else {
          handleMoveTask(id, targetStatus);
        }
      });
    });
  }

  Object.assign(U, {
    bindBoardEvents: bindBoardEvents,
    fitTaskLists: fitTaskLists,
    handleOpenTaskOutput: handleOpenTaskOutput,
    noteCardMove: noteCardMove,
    noteUndo: noteUndo,
    openRunDelivery: openRunDelivery,
    openStepResultFolder: openStepResultFolder,
    renderBoard: renderBoard,
    resolveRunDelivery: resolveRunDelivery,
    setTaskView: setTaskView,
  });
})(window);

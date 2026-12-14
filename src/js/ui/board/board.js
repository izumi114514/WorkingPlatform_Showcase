// 任务看板：四栏任务卡片、历史任务、已删除、筛选与拖拽。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;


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

  S.draggingTaskId = null;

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
      U.showToast(next ? ('已收藏「' + task.title + '」') : ('已取消收藏「' + task.title + '」'), { undoable: false });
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

  function renderColumn(container, items, status, isSearching, memberMap, categoryMap) {
    if (container._keepScroll == null) container._keepScroll = container.scrollTop;
    container.innerHTML = '';
    if (items.length === 0) {
      container.appendChild(createEmptyState(status, isSearching));
      return;
    }
    const fragment = document.createDocumentFragment();
    items.forEach(function (task, index) {
      const card = U.createTaskCard(task, memberMap, categoryMap);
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
  function renderBoard() {
    // 每次渲染前检查「已完成超过设定天数」自动归档进「历史任务」
    Workbench.store.sweepAutoArchive();

    const allTasks = Workbench.store.getTasks();
    U.announceCardMoves(allTasks);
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
    date.textContent = dateLabel + ' ' + (U.formatTime(item.timestamp) || '—');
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
      await Workbench.stateSync.ensureSaved();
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
        U.showToast(summary, { undoable: false });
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

    // 将全部「已完成」任务一键归档至「历史任务」（周期任务归档的是本期，下一期是另一张卡）
    els.archiveAllDoneBtn.addEventListener('click', function () {
      const doneTasks = Workbench.store.getTasks().filter(function (t) { return t.status === Workbench.STATUS.DONE; });
      const res = Workbench.store.archiveAllDone();
      if (res && res.total > 0) {
        doneTasks.forEach(function (t) {
          U.noteCardMove(t.id, {
            undoable: true,
            extra: U.recurringNotice(Workbench.store.getTaskById(t.id), 'archived'),
          });
        });
        U.renderAll();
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
        U.showToast('📅 已打开 ' + picked + ' 的' + TIME_FILTER_META[target].label + '（共 ' + shownCount + ' 条）', { undoable: false });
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
        const id = S.draggingTaskId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
        if (!id || !targetStatus) return;
        // 拖到「已收藏」等于点亮星标，任务留在原来的分类
        if (targetStatus === STARRED_VIEW) {
          handleToggleStar(id, true);
          return;
        }
        const current = Workbench.store.getTaskById(id);
        if (current && current.status === targetStatus) return;
        if (targetStatus === Workbench.STATUS.IN_PROGRESS) {
          U.handleExecuteTask(id);
        } else {
          U.handleMoveTask(id, targetStatus);
        }
      });
    });
  }

  Object.assign(U, {
    createStarButton: createStarButton,
    bindBoardEvents: bindBoardEvents,
    fitTaskLists: fitTaskLists,
    renderBoard: renderBoard,
    setTaskView: setTaskView,
  });
})(window);

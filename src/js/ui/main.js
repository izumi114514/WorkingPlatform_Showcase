// 界面入口：汇总各板块的事件绑定、模块折叠、数据同步提示与初始化，对外提供 Workbench.ui。必须最后加载。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function applyTheme() { return U.applyTheme.apply(this, arguments); }
  function applyView() { return U.applyView.apply(this, arguments); }
  function cacheElements() { return U.cacheElements.apply(this, arguments); }
  function fetchDashboardWeather() { return U.fetchDashboardWeather.apply(this, arguments); }
  function formatDuration() { return U.formatDuration.apply(this, arguments); }
  function formatHeaderDate() { return U.formatHeaderDate.apply(this, arguments); }
  function getLatestExecution() { return U.getLatestExecution.apply(this, arguments); }
  function openCreateEntryModal() { return U.openCreateEntryModal.apply(this, arguments); }
  function openGeminiModal() { return U.openGeminiModal.apply(this, arguments); }
  function openMemberModal() { return U.openMemberModal.apply(this, arguments); }
  function openTaskModal() { return U.openTaskModal.apply(this, arguments); }
  function pollBackgroundJobs() { return U.pollBackgroundJobs.apply(this, arguments); }
  function populateScheduleDropdowns() { return U.populateScheduleDropdowns.apply(this, arguments); }
  function refreshDashboardBalances() { return U.refreshDashboardBalances.apply(this, arguments); }
  function refreshTaskModalHeaderAndLogs() { return U.refreshTaskModalHeaderAndLogs.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function renderCategoryColorPicker() { return U.renderCategoryColorPicker.apply(this, arguments); }
  function renderDashboardVisual() { return U.renderDashboardVisual.apply(this, arguments); }
  function noteCardMove() { return U.noteCardMove.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function startLiveTimerTicker() { return U.startLiveTimerTicker.apply(this, arguments); }
  function supervisorIsHandling() { return U.supervisorIsHandling.apply(this, arguments); }
  function updateDashboardClock() { return U.updateDashboardClock.apply(this, arguments); }

  // 先绑定各板块的事件，再绑定全局快捷键
  function bindEvents() {
    U.bindModalEvents();
    U.bindToolsEvents();
    U.bindCoreEvents();
    U.bindMarketEvents();
    U.bindCreateEvents();
    U.bindGroupEvents();
    U.bindBoardEvents();
    U.bindMembersEvents();
    U.bindSettingsEvents();
    U.bindDashboardEvents();
    U.bindMemoEvents();
    U.bindProjectEvents();
    if (typeof U.bindPromptLibraryEvents === 'function') U.bindPromptLibraryEvents();

    // 全局快捷键
    document.addEventListener('keydown', function (e) {
      const hasOpenModal =
        (els.createEntryModalBackdrop && !els.createEntryModalBackdrop.hidden) ||
        els.narrationVoiceDialog.open ||
        els.environmentDialog.open ||
        (els.imageGenSettingsDialog && els.imageGenSettingsDialog.open) ||
        els.taskReviewDialog.open ||
        els.taskSpaceDialog.open ||
        els.clearDeletedOutputsDialog.open ||
        els.projectSetupDialog.open || els.projectSyncDialog.open ||
        (els.promptEditorDialog && els.promptEditorDialog.open) ||
        (els.promptPickerDialog && els.promptPickerDialog.open) ||
        (els.promptFolderDialog && els.promptFolderDialog.open) ||
        els.groupRewindDialog.open ||
        els.remotionTemplateDialog.open ||
        !els.templateManagerBackdrop.hidden ||
        !els.groupEditorBackdrop.hidden ||
        (els.groupTemplateBackdrop && !els.groupTemplateBackdrop.hidden) ||
        (els.templatePickerModalBackdrop && !els.templatePickerModalBackdrop.hidden) ||
        (els.saveTemplateModalBackdrop && !els.saveTemplateModalBackdrop.hidden) ||
        !els.createTaskModalBackdrop.hidden ||
        !els.taskModalBackdrop.hidden ||
        !els.moveRunningTaskBackdrop.hidden ||
        !els.memberModalBackdrop.hidden ||
        !els.geminiModalBackdrop.hidden ||
        !els.bgCropModalBackdrop.hidden ||
        !els.deleteMemberModalBackdrop.hidden ||
        !els.purgeTaskModalBackdrop.hidden ||
        !els.reexecuteModalBackdrop.hidden ||
        !els.reworkModalBackdrop.hidden ||
        (els.archivedDateModalBackdrop && !els.archivedDateModalBackdrop.hidden) ||
        (els.promptAssetModalBackdrop && !els.promptAssetModalBackdrop.hidden);

      const tag = (e.target && e.target.tagName) || '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
      if (isTyping || hasOpenModal) return;

      if (e.key === '/') {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        if (S.currentView !== 'all' && S.currentView !== 'tasks') applyView('all');
        openCreateEntryModal();
      }
    });
  }


  const MODULE_COLLAPSE_KEY = 'workbench_collapsed_modules_v1';
  const MODULE_COLLAPSE_META = {
    tasks: { cardId: 'taskModuleCard', label: '任务' },
    members: { cardId: 'memberModuleCard', label: '人员' },
    settings: { cardId: 'settingsModuleCard', label: '设置管理' },
  };
  let collapsedModules = { tasks: false, members: false, settings: false };

  function loadCollapsedModules() {
    try {
      const raw = global.localStorage.getItem(MODULE_COLLAPSE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.keys(MODULE_COLLAPSE_META).forEach(function (key) {
          collapsedModules[key] = Boolean(parsed[key]);
        });
      }
    } catch (err) {
      // ignore storage errors
    }
  }

  function saveCollapsedModules() {
    try {
      global.localStorage.setItem(MODULE_COLLAPSE_KEY, JSON.stringify(collapsedModules));
    } catch (err) {
      // ignore storage errors
    }
  }

  function applyModuleCollapseState() {
    Object.keys(MODULE_COLLAPSE_META).forEach(function (key) {
      const meta = MODULE_COLLAPSE_META[key];
      const card = document.getElementById(meta.cardId);
      const btn = document.querySelector('[data-collapse-module="' + key + '"]');
      const isCollapsed = Boolean(collapsedModules[key]);
      if (card) {
        card.classList.toggle('is-collapsed', isCollapsed);
      }
      if (btn) {
        btn.setAttribute('aria-expanded', String(!isCollapsed));
        btn.title = (isCollapsed ? '展开' : '折叠') + meta.label + '板块';
      }
    });
    // 任务板块展开后，列表「露出 6 张」的高度要按可见时的尺寸重算
    if (typeof U.fitTaskLists === 'function') U.fitTaskLists();
  }

  function bindModuleCollapseButtons() {
    document.querySelectorAll('[data-collapse-module]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.dataset.collapseModule;
        if (!MODULE_COLLAPSE_META[key]) return;
        collapsedModules[key] = !collapsedModules[key];
        saveCollapsedModules();
        applyModuleCollapseState();
      });
    });
  }

  // 数据存放在本地服务：接收其他页面/后台的改动，提示冲突与服务离线
  function setSyncBanner(text) {
    let bar = document.getElementById('stateSyncBanner');
    if (!text) {
      if (bar) bar.hidden = true;
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'stateSyncBanner';
      bar.className = 'state-sync-banner';
      bar.setAttribute('role', 'alert');
      document.body.appendChild(bar);
    }
    bar.textContent = text;
    bar.hidden = false;
  }

  function remoteTaskState(task) {
    const latest = getLatestExecution(task);
    return {
      status: task.status,
      logId: latest ? latest.id : '',
      logStatus: latest ? latest.status : '',
      approval: Boolean(task.approval && task.approval.status === 'pending'),
      error: Boolean(task.errorReport && task.errorReport.status === 'open'),
    };
  }

  // 后台（本地服务）推进了任务：给出与过去浏览器结算时相同的提示
  function announceRemoteTransition(prev, task) {
    const now = remoteTaskState(task);
    const latest = getLatestExecution(task);
    const name = (latest && latest.executorName) || 'AI 员工';
    const schedulePrefix = latest && latest.triggerType === 'schedule' ? '⏰ 后台定时任务' : '';
    if (now.approval && !(prev && prev.approval)) {
      if (!supervisorIsHandling(task, 'approval')) {
        showToast('⚠ 「' + name + '」在执行中提交了审批申请，请点击「查看」', { undoable: false });
      }
      return;
    }
    if (now.error && !(prev && prev.error)) {
      if (!supervisorIsHandling(task, 'error')) {
        showToast('⛔ ' + ((task.errorReport && task.errorReport.title) || '任务执行报错'), { errorTaskId: task.id });
      }
      return;
    }
    if (!prev) return;
    // 卡片换了列：说明并进移动提醒（需在渲染看板前登记）；没换列才单独提示
    const moved = prev.status !== now.status;
    if (now.logStatus === 'running' && now.logId !== prev.logId && latest && latest.triggerType === 'schedule') {
      if (moved) noteCardMove(task.id, { extra: schedulePrefix + '，由「' + name + '」执行' });
      else showToast(schedulePrefix + '「' + task.title + '」已开始，由「' + name + '」执行', { undoable: false });
      return;
    }
    if (prev.logStatus === 'running' && now.logId === prev.logId && now.logStatus === 'completed') {
      if (task.awaitingSubtasks) {
        showToast((schedulePrefix ? schedulePrefix + '：' : '') + '「' + name + '」已交付阶段成果并派发子任务，主任务等待子任务完成', { undoable: false });
      } else if (task.status === Workbench.STATUS.REVIEW) {
        const delivered = (schedulePrefix ? schedulePrefix + '完成：' : '') + '「' + name + '」已交付（用时' +
          formatDuration(latest.durationMs) + '）';
        if (moved) noteCardMove(task.id, { extra: delivered });
        else showToast(delivered, { undoable: false });
      }
    }
  }

  function bindStateSyncEvents() {
    Workbench.onStorageError = function () {
      setSyncBanner('⚠️ 数据保存失败，请确认本地服务（start.bat 黑窗口）仍在运行。');
    };
    const sync = Workbench.stateSync;
    if (!sync) return;
    sync.on('remote', function (change) {
      const before = {};
      (change.tasks || []).forEach(function (raw) {
        const prev = raw && Workbench.store.getTaskById(raw.id);
        if (prev) before[prev.id] = remoteTaskState(prev);
      });
      if (!Workbench.store.applyRemoteChanges(change)) return;
      // 先登记提示，再渲染看板，换列说明才能并进移动提醒
      (change.tasks || []).forEach(function (raw) {
        const task = raw && Workbench.store.getTaskById(raw.id);
        if (task) announceRemoteTransition(before[task.id] || null, task);
      });
      renderAll();
      if (S.currentView === 'projects' && typeof U.refreshProjectLibrary === 'function') {
        U.refreshProjectLibrary();
        if (typeof U.refreshPromptLibrary === 'function') U.refreshPromptLibrary(true);
      }
      if (S.modalTaskId && !els.taskModalBackdrop.hidden) {
        const modalTask = Workbench.store.getTaskById(S.modalTaskId);
        if (modalTask) refreshTaskModalHeaderAndLogs(modalTask);
      }
    });
    sync.on('conflict', function () {
      showToast('这次修改没有保存：任务已被其他页面或后台更新，已显示最新内容，请重新操作。', { undoable: false });
    });
    sync.on('status', function (state) {
      setSyncBanner(state.online ? '' : '⚠️ 本地服务未响应，最近的修改暂未保存。请保持 start.bat 黑窗口开启，恢复后会自动补存。');
    });
  }

  function init() {
    cacheElements();
    loadCollapsedModules();
    applyModuleCollapseState();
    els.currentDate.textContent = formatHeaderDate();
    applyTheme(Workbench.store.getTheme());
    populateScheduleDropdowns();
    renderCategoryColorPicker();
    renderDashboardVisual();
    updateDashboardClock();
    applyView('all');
    bindEvents();
    Workbench.taskInputs.bind();
    bindModuleCollapseButtons();
    renderAll();
    startLiveTimerTicker();
    fetchDashboardWeather(Workbench.store.getWeatherCity());
    refreshDashboardBalances();

    // 静默同步全部成员的本地工作目录并合并磁盘历史编号注册表（保证已删除员工编号绝不复用）
    if (Workbench.workspace && typeof Workbench.workspace.fetchMemberIdRegistry === 'function') {
      Workbench.workspace.fetchMemberIdRegistry().then(function (res) {
        if (res && res.ok && res.registry && Workbench.store.mergeExternalMemberIdRegistry) {
          Workbench.store.mergeExternalMemberIdRegistry(res.registry);
        }
      });
    }
    Workbench.store.getMembers().forEach(function (m) {
      Workbench.workspace.syncMember(m, null);
    });

    bindStateSyncEvents();

    // 先与本地后台服务（server.py）对账正在运行/刚完成的后台与定时任务，再同步最新的定时配置
    pollBackgroundJobs();
  }

  Workbench.ui = {
    init: init,
    renderAll: renderAll,
    openTaskModal: openTaskModal,
    openMemberModal: openMemberModal,
    openGeminiModal: openGeminiModal,
  };
})(window);

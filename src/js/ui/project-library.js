// 项目库：紧凑小卡片网格（宽屏一行 10 个），仅展示文件夹图标、名称、位置与文件数，
// 点击卡片直接打开系统文件资源管理器对应目录；以及新建/关联与「同步到项目库」弹窗。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const els = U.els;

  const projectStats = new Map(); // projectId -> { handle, exists, error, fileCount, folderCount, totalBytes, latestModifiedAt }
  let confirmRemoveId = '';
  let confirmRemoveTimer = null;

  let inspectRequest = 0;
  let previewRequest = 0;
  let folderRequest = 0;

  let syncTaskId = '';
  let syncPlan = null;
  let syncBusy = false;
  let lastSyncProjectId = '';
  let setupMode = 'create';

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null && text !== '') el.textContent = text;
    return el;
  }

  function button(label, className, onClick) {
    const el = node('button', className, label);
    el.type = 'button';
    if (onClick) el.addEventListener('click', onClick);
    return el;
  }

  function setMessage(el, text) {
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GiB';
    if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MiB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KiB';
    return n + ' B';
  }

  function dateInputValue(time) {
    const date = new Date(time || Date.now());
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function pathBasename(rawPath) {
    const cleaned = String(rawPath || '').trim().replace(/[\\/]+$/, '');
    if (!cleaned) return '';
    const parts = cleaned.split(/[\\/]/);
    return parts[parts.length - 1] || '';
  }

  async function request(action, body) {
    const response = await fetch('/api/project-library/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body || {}),
    });
    const result = await response.json().catch(function () { return {}; });
    if (response.status === 404) throw new Error('请重启工作台本地服务后再使用项目库。');
    if (!response.ok || !result.ok) {
      const error = new Error((result.error && result.error.message) || '项目库请求失败，请重试。');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function getStoredProjects() {
    return Workbench.store.getProjects();
  }

  function getProjectById(id) {
    return getStoredProjects().find(function (p) { return p.id === id; }) || null;
  }

  function getProjectHandle(project) {
    if (!project) return '';
    const stat = projectStats.get(project.id);
    return (stat && stat.handle) || '';
  }

  function clearConfirmRemove() {
    confirmRemoveId = '';
    if (confirmRemoveTimer) {
      clearTimeout(confirmRemoveTimer);
      confirmRemoveTimer = null;
    }
  }

  async function openFolderInExplorer(project) {
    if (!project) return;
    try {
      await request('open-folder', {
        handle: getProjectHandle(project),
        path: project.path,
        subpath: '',
      });
    } catch (error) {
      U.showToast(error.message || '无法打开文件夹', { undoable: false });
    }
  }

  // -------------------- 项目紧凑卡片网格（宽屏一行 10 个） --------------------

  function renderProjectCards() {
    const list = getStoredProjects();
    if (els.projectCountStat) els.projectCountStat.textContent = String(list.length);
    if (!els.projectCardsGrid || !els.projectEmpty) return;

    els.projectEmpty.hidden = list.length > 0;
    els.projectCardsGrid.hidden = list.length === 0;
    els.projectCardsGrid.replaceChildren();
    if (!list.length) return;

    list.forEach(function (project) {
      const stat = projectStats.get(project.id);
      const missing = stat && stat.exists === false;
      const card = node('article', 'project-card' + (missing ? ' is-missing' : ''));
      card.setAttribute('role', 'listitem');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', '在资源管理器中打开 ' + project.name);
      card.title = project.name + '\n' + project.path + '\n点击打开对应文件夹';

      card.addEventListener('click', function () {
        clearConfirmRemove();
        openFolderInExplorer(project);
      });
      card.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          clearConfirmRemove();
          openFolderInExplorer(project);
        }
      });

      const iconEl = node('span', 'project-card-icon', missing ? '⚠️' : '📁');
      iconEl.setAttribute('aria-hidden', 'true');

      const nameEl = node('h3', 'project-card-name', project.name);
      nameEl.title = project.name;

      const pathEl = node('p', 'project-card-path', project.path);
      pathEl.title = project.path;

      let countText = '读取中…';
      let countClass = 'project-card-count';
      if (stat) {
        if (missing) {
          countText = '目录不可用';
          countClass += ' is-missing';
        } else {
          countText = stat.fileCount + ' 个文件';
          if (stat.fileCount > 0) countClass += ' is-ready';
        }
      }
      const countEl = node('span', countClass, countText);

      // 悬停才出现的极简移除按钮（静态隐藏，保持卡片纯净；二次点击解除关联、不删磁盘文件）
      const isConfirming = confirmRemoveId === project.id;
      const removeBtn = button(
        isConfirming ? '确认移除' : '×',
        'project-card-remove' + (isConfirming ? ' is-confirming' : ''),
        function (event) {
          event.stopPropagation();
          if (confirmRemoveId !== project.id) {
            clearConfirmRemove();
            confirmRemoveId = project.id;
            confirmRemoveTimer = setTimeout(function () {
              confirmRemoveId = '';
              renderProjectCards();
            }, 3500);
            renderProjectCards();
            return;
          }
          clearConfirmRemove();
          Workbench.store.removeProject(project.id);
          projectStats.delete(project.id);
          renderProjectCards();
          U.showToast('已从项目库移除「' + project.name + '」（本地文件夹已保留）', { undoable: false });
        }
      );
      removeBtn.setAttribute('aria-label', isConfirming ? '确认移除 ' + project.name : '从项目库移除 ' + project.name);
      removeBtn.title = isConfirming ? '再次点击确认移除（不删除本地文件）' : '从项目库移除（不删除本地文件）';

      card.append(removeBtn, iconEl, nameEl, pathEl, countEl);
      els.projectCardsGrid.append(card);
    });
  }

  async function inspectAllProjects() {
    const list = getStoredProjects();
    renderProjectCards();
    if (!list.length) return;
    const reqId = ++inspectRequest;
    try {
      const result = await request('inspect', {
        projects: list.map(function (p) { return { id: p.id, path: p.path }; }),
      });
      if (reqId !== inspectRequest) return;
      (result.items || []).forEach(function (item) {
        projectStats.set(item.id, item);
      });
      renderProjectCards();
    } catch (error) {
      if (reqId !== inspectRequest) return;
      // 保持已有列表显示，避免打断页面
    }
  }

  function refreshProjectLibrary() {
    inspectAllProjects();
  }

  // -------------------- 新建项目 / 打开已有文件夹 弹窗 --------------------

  function openSetup(mode) {
    setupMode = mode;
    const isCreate = mode === 'create';
    const fromSync = Boolean(els.projectSyncDialog && els.projectSyncDialog.open);
    els.projectSetupForm.reset();
    els.projectSetupTitle.textContent = isCreate ? (fromSync ? '新建并存入项目' : '新建项目') : '打开已有文件夹';
    els.projectSetupConfirm.textContent = isCreate ? (fromSync ? '创建并选择' : '创建并添加') : '添加到项目库';
    els.projectPathLabel.textContent = isCreate ? '父文件夹地址' : '项目文件夹';
    els.projectSetupPath.placeholder = isCreate ? '选择父文件夹，也可粘贴绝对路径' : '选择文件夹，也可粘贴绝对路径';
    els.projectSetupName.required = isCreate;
    els.projectSetupName.placeholder = isCreate ? '例如：全球经济速览' : '选填，留空则直接使用文件夹名称';
    els.projectSetupHint.textContent = isCreate
      ? (fromSync
        ? '将在所选父文件夹下以「项目名称」新建同名文件夹，并选中它用于本次归档（任务组按任务卡名称分子文件夹存放，不生成额外记录或配置文件）。'
        : '将在所选父文件夹下以「项目名称」新建同名空文件夹。之后同步交付时按日期归档（任务组按任务卡名称分子文件夹），不生成任何额外记录或配置文件。')
      : '可关联电脑上任意本地文件夹。名称仅用于在工作台展示，不会新建或重命名磁盘文件夹；工作台不会在目录内写入任何额外说明或配置文件。';
    setMessage(els.projectSetupError, '');
    els.projectSetupDialog.showModal();
    (isCreate ? els.projectSetupName : els.projectSetupPath).focus();
  }

  async function pickSetupFolder() {
    const reqId = ++folderRequest;
    els.projectPickFolder.disabled = true;
    setMessage(els.projectSetupError, '');
    try {
      const result = await request('pick-folder', { path: els.projectSetupPath.value.trim() });
      if (reqId !== folderRequest || !els.projectSetupDialog.open) return;
      if (result.path) {
        els.projectSetupPath.value = result.path;
        if (setupMode === 'open' && !els.projectSetupName.value.trim()) {
          els.projectSetupName.value = pathBasename(result.path);
        }
        els.projectSetupPath.focus();
      }
    } catch (error) {
      if (reqId === folderRequest && els.projectSetupDialog.open) {
        setMessage(els.projectSetupError, error.message);
      }
    } finally {
      els.projectPickFolder.disabled = false;
    }
  }

  // -------------------- 同步到项目库弹窗 --------------------

  function setProjectChoices(select, preferredId) {
    const list = getStoredProjects();
    select.replaceChildren();
    list.forEach(function (project) {
      const option = new Option(project.name, project.id);
      option.title = project.path;
      select.add(option);
    });
    const chosen = list.find(function (p) { return p.id === preferredId; }) ||
      list.find(function (p) { return p.id === lastSyncProjectId; }) ||
      list[0];
    if (chosen) select.value = chosen.id;
  }

  function getSelectedSyncProject() {
    return getProjectById(els.projectSyncTarget.value);
  }

  function syncArguments() {
    const project = getSelectedSyncProject();
    return {
      project: project,
      taskId: syncTaskId,
      handle: getProjectHandle(project),
      path: project ? project.path : '',
      scope: els.projectSyncScope.value,
      date: els.projectSyncDate.value,
    };
  }

  async function loadSyncPreview() {
    const reqId = ++previewRequest;
    const args = syncArguments();
    syncPlan = null;
    els.projectSyncConfirm.disabled = true;
    els.projectSyncFiles.replaceChildren();
    els.projectSyncFiles.hidden = true;
    setMessage(els.projectSyncError, '');

    if (!args.project || !args.date) {
      setMessage(els.projectSyncStatus, args.project ? '请选择归档日期。' : '请先新建项目或关联一个本地文件夹。');
      return;
    }

    setMessage(els.projectSyncStatus, '正在核对交付文件…');
    try {
      const result = await request('preview', {
        taskId: args.taskId,
        handle: args.handle,
        path: args.path,
        scope: args.scope,
        date: args.date,
      });
      if (reqId !== previewRequest || !els.projectSyncDialog.open) return;
      els.projectSyncDate.value = result.date;
      syncPlan = result;

      if (result.addedCount > 0) {
        const skipNote = result.skippedCount ? ' · 跳过 ' + result.skippedCount + ' 个已存在文件' : '';
        setMessage(
          els.projectSyncStatus,
          '将复制到「' + args.project.name + ' / ' + result.targetFolder + '」 · 新增 ' +
            result.addedCount + ' 个文件（' + formatBytes(result.addedBytes) + '）' + skipNote
        );
      } else {
        setMessage(
          els.projectSyncStatus,
          '目标目录「' + result.targetFolder + '」中已存在全部相同交付文件，无需重复复制。'
        );
      }

      result.files.forEach(function (file) {
        const item = node('li', file.added ? '' : 'is-skipped');
        const pathSpan = node('span', 'project-sync-file-path', file.targetPath);
        pathSpan.title = args.project.path + '\\' + file.targetPath.replace(/\//g, '\\');
        const sizeEl = node(
          'small',
          file.added ? 'project-sync-file-size' : 'project-sync-file-skip',
          file.added ? formatBytes(file.bytes) : '已存在 · 跳过'
        );
        item.append(pathSpan, sizeEl);
        els.projectSyncFiles.append(item);
      });
      els.projectSyncFiles.hidden = false;
      els.projectSyncConfirm.disabled = result.addedCount === 0;
    } catch (error) {
      if (reqId !== previewRequest) return;
      setMessage(els.projectSyncStatus, '');
      setMessage(els.projectSyncError, error.message);
    }
  }

  function refreshSyncChoices(preferredProjectId) {
    const list = getStoredProjects();
    const hasProject = list.length > 0;
    els.projectSyncOptions.hidden = !hasProject;
    els.projectSyncEmpty.hidden = hasProject;
    if (els.projectSyncAddProjectBtn) els.projectSyncAddProjectBtn.hidden = !hasProject;
    setProjectChoices(els.projectSyncTarget, preferredProjectId);
    loadSyncPreview();
  }

  async function openProjectSync(id) {
    const task = Workbench.store.getTaskById(id);
    const delivery = Workbench.store.getProjectDelivery(task);
    if (!delivery) {
      U.showToast('这个任务没有可同步的已验收交付。', { undoable: false });
      return;
    }
    syncTaskId = id;
    els.projectSyncTask.textContent = delivery.title;
    els.projectSyncDate.value = dateInputValue(delivery.deliveryAt);
    els.projectSyncScopeField.hidden = !task.isGroup;
    els.projectSyncScope.value = task.isGroup ? 'all' : 'final';
    syncPlan = null;
    els.projectSyncConfirm.disabled = true;
    els.projectSyncEmpty.hidden = true;
    els.projectSyncOptions.hidden = true;
    els.projectSyncFiles.hidden = true;
    if (els.projectSyncAddProjectBtn) els.projectSyncAddProjectBtn.hidden = true;
    setMessage(els.projectSyncError, '');
    setMessage(els.projectSyncStatus, '正在核对验收状态…');
    els.projectSyncDialog.showModal();
    await Workbench.stateSync.flush();
    if (els.projectSyncDialog.open && syncTaskId === id) {
      refreshSyncChoices(lastSyncProjectId);
    }
  }

  // -------------------- 事件绑定 --------------------

  function bindProjectEvents() {
    document.querySelectorAll('[data-project-setup]').forEach(function (el) {
      el.addEventListener('click', function () {
        openSetup(el.dataset.projectSetup);
      });
    });

    if (els.projectListRefreshBtn) {
      els.projectListRefreshBtn.addEventListener('click', function () {
        inspectAllProjects();
      });
    }

    // 点击卡片外取消移除确认态
    document.addEventListener('click', function () {
      if (confirmRemoveId) {
        clearConfirmRemove();
        if (els.projectModuleCard && !els.projectModuleCard.hidden) renderProjectCards();
      }
    });

    // 新建/关联项目弹窗
    els.projectSetupCancel.addEventListener('click', function () { els.projectSetupDialog.close(); });
    if (els.projectSetupCloseBtn) {
      els.projectSetupCloseBtn.addEventListener('click', function () { els.projectSetupDialog.close(); });
    }
    els.projectSetupDialog.addEventListener('close', function () { folderRequest++; });
    els.projectPickFolder.addEventListener('click', pickSetupFolder);
    els.projectSetupForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      els.projectSetupConfirm.disabled = true;
      setMessage(els.projectSetupError, '');
      try {
        const customName = els.projectSetupName.value.trim();
        const rawPath = els.projectSetupPath.value.trim();
        const result = await request(setupMode, { name: customName, path: rawPath });
        const info = result.project;
        const saved = Workbench.store.upsertProject(customName || info.name, info.path);
        if (saved) {
          projectStats.set(saved.id, {
            id: saved.id,
            handle: info.handle,
            path: info.path,
            exists: true,
            fileCount: info.fileCount || 0,
            folderCount: info.folderCount || 0,
            totalBytes: info.totalBytes || 0,
            latestModifiedAt: info.latestModifiedAt || null,
          });
        }
        if (els.projectSetupDialog.open) els.projectSetupDialog.close();
        if (els.projectSyncDialog.open && saved) {
          refreshSyncChoices(saved.id);
        } else {
          renderProjectCards();
          if (saved) {
            U.showToast((setupMode === 'create' ? '已新建项目「' : '已关联项目「') + saved.name + '」', { undoable: false });
          }
        }
      } catch (error) {
        setMessage(els.projectSetupError, error.message);
      } finally {
        els.projectSetupConfirm.disabled = false;
      }
    });

    // 同步弹窗
    [els.projectSyncTarget, els.projectSyncDate, els.projectSyncScope].forEach(function (el) {
      el.addEventListener('change', function () {
        if (el === els.projectSyncTarget) lastSyncProjectId = els.projectSyncTarget.value;
        loadSyncPreview();
      });
    });
    els.projectSyncCancel.addEventListener('click', function () { els.projectSyncDialog.close(); });
    if (els.projectSyncCloseBtn) {
      els.projectSyncCloseBtn.addEventListener('click', function () { els.projectSyncDialog.close(); });
    }
    els.projectSyncDialog.addEventListener('cancel', function (event) {
      if (syncBusy) event.preventDefault();
    });
    els.projectSyncDialog.addEventListener('close', function () { previewRequest++; });
    els.projectSyncForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!syncPlan || syncBusy) return;
      const args = syncArguments();
      if (!args.project) return;
      lastSyncProjectId = args.project.id;

      const controls = [
        els.projectSyncTarget, els.projectSyncDate, els.projectSyncScope,
        els.projectSyncConfirm, els.projectSyncCancel,
      ];
      if (els.projectSyncCloseBtn) controls.push(els.projectSyncCloseBtn);
      controls.forEach(function (el) { el.disabled = true; });
      syncBusy = true;
      setMessage(els.projectSyncError, '');
      setMessage(els.projectSyncStatus, '正在复制并校验交付文件…');

      try {
        const result = await request('sync', {
          taskId: args.taskId,
          handle: args.handle,
          path: args.path,
          scope: args.scope,
          date: args.date,
          token: syncPlan.token,
        });
        els.projectSyncDialog.close();
        U.showToast(
          '已归档到「' + args.project.name + ' / ' + result.date + '」' +
            (result.added ? ' · 复制 ' + result.added + ' 个文件' : ' · 文件已存在'),
          { undoable: false }
        );
        if (U.state.currentView === 'projects') {
          refreshProjectLibrary();
        } else {
          projectStats.delete(args.project.id);
        }
      } catch (error) {
        if (error.status === 409) await loadSyncPreview();
        setMessage(els.projectSyncError, error.message);
      } finally {
        syncBusy = false;
        controls.forEach(function (el) { el.disabled = false; });
        els.projectSyncConfirm.disabled = !syncPlan || syncPlan.addedCount === 0;
      }
    });
  }

  Object.assign(U, {
    bindProjectEvents: bindProjectEvents,
    closeProjectPreview: function () {},
    openProjectSync: openProjectSync,
    refreshProjectLibrary: refreshProjectLibrary,
  });
})(window);

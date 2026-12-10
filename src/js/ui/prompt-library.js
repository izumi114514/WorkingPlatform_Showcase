// 提示词库（位于项目库下方）：以独立 .txt 文件固定保存提示词，支持真实子文件夹整理与拖拽移入/移出，
// 并支持任务「事项正文」下方的【手动输入】/【固定模板】切换与弹窗绑定。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const els = U.els;

  let promptItems = [];
  let promptFolders = [];
  let currentFolder = ''; // '' = 提示词库根目录，否则如 '新闻类' 或 '新闻类/每日速览'
  let listRequestId = 0;

  let confirmDeleteKey = ''; // 'file:<rel>' | 'folder:<rel>'
  let confirmDeleteTimer = null;

  // 拖拽状态
  let draggingPromptName = '';

  // 编辑弹窗状态
  let editorOriginalName = '';
  let editorTargetFolder = '';
  let editorOnSaved = null;

  // 选择绑定弹窗状态
  let pickerTargetPrefix = ''; // 'create' | 'modal'
  let pickerSelectedName = '';
  let pickerFolderFilter = '__all__'; // '__all__' | '' (root) | '<folderPath>'

  // 事项正文两个表单（create / modal）的绑定状态
  const noteBindings = {
    create: { mode: 'manual', file: '', missing: false },
    modal: { mode: 'manual', file: '', missing: false },
  };

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null && text !== '') el.textContent = text;
    return el;
  }

  function setMsg(el, text) {
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' '
      + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function parentOfFolder(folderPath) {
    const s = String(folderPath || '');
    const idx = s.lastIndexOf('/');
    return idx >= 0 ? s.slice(0, idx) : '';
  }

  function clearConfirmDelete() {
    confirmDeleteKey = '';
    if (confirmDeleteTimer) {
      clearTimeout(confirmDeleteTimer);
      confirmDeleteTimer = null;
    }
  }

  async function api(action, body) {
    const response = await fetch('/api/prompt-library/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body || {}),
    });
    const result = await response.json().catch(function () { return {}; });
    if (response.status === 404) throw new Error('请重启工作台本地服务后再使用提示词库。');
    if (!response.ok || !result.ok) {
      throw new Error((result.error && result.error.message) || '提示词库请求失败，请重试。');
    }
    return result;
  }

  function findCachedPrompt(filename) {
    const key = String(filename || '').trim().toLowerCase();
    if (!key) return null;
    return promptItems.find(function (item) {
      return String(item.name || '').toLowerCase() === key;
    }) || null;
  }

  function syncBindingsAfterRelocate(oldName, newItem) {
    if (!oldName || !newItem || !newItem.name) return;
    if (oldName.toLowerCase() !== newItem.name.toLowerCase()) {
      if (Workbench.store && typeof Workbench.store.rebindPromptTemplateFile === 'function') {
        Workbench.store.rebindPromptTemplateFile(oldName, newItem.name);
      }
    }
    ['create', 'modal'].forEach(function (prefix) {
      const state = noteBindings[prefix];
      if (state.mode === 'template'
          && (state.file.toLowerCase() === oldName.toLowerCase() || state.file.toLowerCase() === newItem.name.toLowerCase())) {
        state.file = newItem.name;
        state.missing = false;
        applyNoteBindingUI(prefix, newItem.content);
      }
    });
  }

  // -------------------- 拖拽目标绑定工具 --------------------

  function attachDropTarget(el, targetFolder, label) {
    let dragDepth = 0;
    el.addEventListener('dragenter', function (event) {
      if (!draggingPromptName) return;
      event.preventDefault();
      dragDepth += 1;
      el.classList.add('is-drop-target');
    });
    el.addEventListener('dragover', function (event) {
      if (!draggingPromptName) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      el.classList.add('is-drop-target');
    });
    el.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) el.classList.remove('is-drop-target');
    });
    el.addEventListener('drop', function (event) {
      event.preventDefault();
      dragDepth = 0;
      el.classList.remove('is-drop-target');
      const sourceName = draggingPromptName || (event.dataTransfer && event.dataTransfer.getData('text/plain')) || '';
      draggingPromptName = '';
      if (!sourceName) return;
      movePromptToFolder(sourceName, targetFolder, label);
    });
  }

  async function movePromptToFolder(sourceName, targetFolder, targetLabel) {
    try {
      const res = await api('move', { name: sourceName, targetFolder: targetFolder });
      if (!res.moved) return;
      if (res.item) syncBindingsAfterRelocate(res.from || sourceName, res.item);
      await refreshPromptLibrary(true);
      const destText = targetLabel || (targetFolder ? '文件夹「' + targetFolder + '」' : '提示词库根目录');
      U.showToast('已将「' + (res.item ? res.item.filename : sourceName) + '」移至' + destText, { undoable: false });
    } catch (error) {
      U.showToast(error.message || '移动提示词失败', { undoable: false });
    }
  }

  // -------------------- 面包屑与目录/卡片网格 --------------------

  function renderBreadcrumb() {
    if (!els.promptBreadcrumbBar) return;
    if (!currentFolder) {
      els.promptBreadcrumbBar.hidden = true;
      els.promptBreadcrumbBar.replaceChildren();
      return;
    }
    els.promptBreadcrumbBar.hidden = false;
    els.promptBreadcrumbBar.replaceChildren();

    const parentPath = parentOfFolder(currentFolder);
    const backBtn = node('button', 'btn btn-secondary btn-sm prompt-crumb-back', '← 返回上一级');
    backBtn.type = 'button';
    backBtn.title = '返回上一级（也可将 .txt 卡片拖拽到此按钮移回上一级）';
    backBtn.addEventListener('click', function () {
      clearConfirmDelete();
      currentFolder = parentPath;
      renderPromptCards();
    });
    attachDropTarget(backBtn, parentPath, parentPath ? '文件夹「' + parentPath + '」' : '提示词库根目录');
    els.promptBreadcrumbBar.append(backBtn);

    const trail = node('div', 'prompt-crumb-trail');
    const rootCrumb = node('button', 'prompt-crumb-btn', '提示词库');
    rootCrumb.type = 'button';
    rootCrumb.title = '返回根目录（也可拖拽 .txt 到此移回根目录）';
    rootCrumb.addEventListener('click', function () {
      clearConfirmDelete();
      currentFolder = '';
      renderPromptCards();
    });
    attachDropTarget(rootCrumb, '', '提示词库根目录');
    trail.append(rootCrumb);

    const parts = currentFolder.split('/');
    parts.forEach(function (part, idx) {
      trail.append(node('span', 'prompt-crumb-sep', '/'));
      const pathSoFar = parts.slice(0, idx + 1).join('/');
      const isCurrent = idx === parts.length - 1;
      if (isCurrent) {
        trail.append(node('span', 'prompt-crumb-current', part));
      } else {
        const segBtn = node('button', 'prompt-crumb-btn', part);
        segBtn.type = 'button';
        segBtn.addEventListener('click', function () {
          clearConfirmDelete();
          currentFolder = pathSoFar;
          renderPromptCards();
        });
        attachDropTarget(segBtn, pathSoFar, '文件夹「' + pathSoFar + '」');
        trail.append(segBtn);
      }
    });

    const dragTip = node('span', 'helper-text prompt-drag-tip', '可将 .txt 卡片拖拽到文件夹或「返回上一级」移动存放位置');
    els.promptBreadcrumbBar.append(trail, dragTip);
  }

  function buildFolderCard(folder) {
    const card = node('article', 'prompt-folder-card');
    card.setAttribute('role', 'listitem');
    card.setAttribute('tabindex', '0');
    card.title = '点击进入「' + folder.name + '」，或将 .txt 提示词拖拽到此文件夹移入';

    const openDir = function () {
      clearConfirmDelete();
      currentFolder = folder.path;
      renderPromptCards();
    };
    card.addEventListener('click', openDir);
    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDir();
      }
    });
    attachDropTarget(card, folder.path, '文件夹「' + folder.name + '」');

    const delKey = 'folder:' + folder.path;
    const isConfirming = confirmDeleteKey === delKey;
    const removeBtn = node(
      'button',
      'project-card-remove' + (isConfirming ? ' is-confirming' : ''),
      isConfirming ? '确认删除' : '×'
    );
    removeBtn.type = 'button';
    removeBtn.setAttribute('aria-label', isConfirming ? '确认删除文件夹 ' + folder.name : '删除文件夹 ' + folder.name);
    removeBtn.title = isConfirming ? '再次点击删除此空文件夹' : '删除空文件夹';
    removeBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (confirmDeleteKey !== delKey) {
        clearConfirmDelete();
        confirmDeleteKey = delKey;
        confirmDeleteTimer = setTimeout(function () {
          confirmDeleteKey = '';
          renderPromptCards();
        }, 3500);
        renderPromptCards();
        return;
      }
      clearConfirmDelete();
      deletePromptFolder(folder.path, folder.name);
    });

    const head = node('div', 'prompt-card-head');
    const icon = node('span', 'prompt-folder-icon', '📁');
    icon.setAttribute('aria-hidden', 'true');
    const title = node('h3', 'prompt-card-name', folder.name);
    title.title = folder.name;
    head.append(icon, title);

    const hint = node('p', 'prompt-folder-hint', '拖拽 .txt 提示词到此处即可移入');
    const meta = node('div', 'prompt-card-meta');
    meta.append(
      node('span', 'prompt-folder-count', (folder.count || 0) + ' 个提示词'),
      node('span', 'prompt-card-time', '文件夹')
    );

    card.append(removeBtn, head, hint, meta);
    return card;
  }

  function buildPromptCard(item, showFolderBadge) {
    const card = node('article', 'prompt-card');
    card.setAttribute('role', 'listitem');
    card.setAttribute('tabindex', '0');
    card.draggable = true;
    card.title = item.name + '\n点击查看或编辑内容，按住可拖拽到文件夹';

    card.addEventListener('dragstart', function (event) {
      draggingPromptName = item.name;
      card.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', item.name);
      }
    });
    card.addEventListener('dragend', function () {
      draggingPromptName = '';
      card.classList.remove('is-dragging');
      document.querySelectorAll('.is-drop-target').forEach(function (el) {
        el.classList.remove('is-drop-target');
      });
    });

    const openThis = function () {
      clearConfirmDelete();
      openPromptEditor(item, null);
    };
    card.addEventListener('click', openThis);
    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openThis();
      }
    });

    const delKey = 'file:' + item.name;
    const isConfirming = confirmDeleteKey === delKey;
    const removeBtn = node(
      'button',
      'project-card-remove' + (isConfirming ? ' is-confirming' : ''),
      isConfirming ? '确认删除' : '×'
    );
    removeBtn.type = 'button';
    removeBtn.setAttribute('aria-label', isConfirming ? '确认删除 ' + item.name : '删除 ' + item.name);
    removeBtn.title = isConfirming ? '再次点击永久删除此 .txt 提示词文件' : '删除此提示词文件';
    removeBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      if (confirmDeleteKey !== delKey) {
        clearConfirmDelete();
        confirmDeleteKey = delKey;
        confirmDeleteTimer = setTimeout(function () {
          confirmDeleteKey = '';
          renderPromptCards();
        }, 3500);
        renderPromptCards();
        return;
      }
      clearConfirmDelete();
      deletePromptFile(item.name);
    });

    const head = node('div', 'prompt-card-head');
    const icon = node('span', 'prompt-card-icon', 'TXT');
    icon.setAttribute('aria-hidden', 'true');
    const title = node('h3', 'prompt-card-name', item.filename || item.name);
    title.title = item.name;
    head.append(icon, title);

    const preview = node('p', 'prompt-card-preview', item.preview || '（空文件）');
    const meta = node('div', 'prompt-card-meta');
    const leftMeta = showFolderBadge && item.folder
      ? node('span', 'prompt-card-folder-tag', '📁 ' + item.folder)
      : node('span', 'prompt-card-chars', (item.chars || 0) + ' 字');
    meta.append(leftMeta, node('span', 'prompt-card-time', formatTime(item.updatedAt)));

    card.append(removeBtn, head, preview, meta);
    return card;
  }

  function renderPromptCards() {
    if (els.promptCountStat) els.promptCountStat.textContent = String(promptItems.length);
    if (!els.promptCardsGrid || !els.promptEmpty) return;

    // 若当前进入的文件夹已不存在，回到根目录
    if (currentFolder && !promptFolders.some(function (f) { return f.path === currentFolder; })) {
      currentFolder = '';
    }
    renderBreadcrumb();

    const query = String((els.promptSearchInput && els.promptSearchInput.value) || '').trim().toLowerCase();
    const hasAnythingAtAll = promptItems.length > 0 || promptFolders.length > 0;

    els.promptEmpty.hidden = hasAnythingAtAll;
    els.promptCardsGrid.hidden = !hasAnythingAtAll;
    els.promptCardsGrid.replaceChildren();
    if (!hasAnythingAtAll) return;

    if (query) {
      const matched = promptItems.filter(function (item) {
        return String(item.name || '').toLowerCase().includes(query)
          || String(item.content || '').toLowerCase().includes(query);
      });
      if (!matched.length) {
        els.promptCardsGrid.append(node('p', 'helper-text prompt-no-match', '没有匹配「' + query + '」的提示词文件。'));
        return;
      }
      matched.forEach(function (item) {
        els.promptCardsGrid.append(buildPromptCard(item, true));
      });
      return;
    }

    const childFolders = promptFolders.filter(function (f) { return (f.parent || '') === currentFolder; });
    const curFiles = promptItems.filter(function (it) { return (it.folder || '') === currentFolder; });

    if (!childFolders.length && !curFiles.length) {
      els.promptCardsGrid.append(
        node('p', 'helper-text prompt-no-match', '当前文件夹还是空的，点击「+ 新建 .txt 提示词」或从外面拖拽提示词移入。')
      );
      return;
    }

    childFolders.forEach(function (folder) {
      els.promptCardsGrid.append(buildFolderCard(folder));
    });
    curFiles.forEach(function (item) {
      els.promptCardsGrid.append(buildPromptCard(item, false));
    });
  }

  async function refreshPromptLibrary(silent) {
    const reqId = ++listRequestId;
    try {
      const result = await api('list', {});
      if (reqId !== listRequestId) return promptItems;
      promptItems = Array.isArray(result.items) ? result.items : [];
      promptFolders = Array.isArray(result.folders) ? result.folders : [];
      renderPromptCards();
      if (els.promptPickerDialog && els.promptPickerDialog.open) {
        renderPromptPickerFolders();
        renderPromptPickerList();
      }
      return promptItems;
    } catch (error) {
      if (!silent) {
        U.showToast(error.message || '读取提示词库失败', { undoable: false });
      }
      return promptItems;
    }
  }

  async function deletePromptFile(filename) {
    try {
      await api('delete', { name: filename });
      await refreshPromptLibrary(true);
      U.showToast('已删除提示词「' + filename + '」', { undoable: false });
    } catch (error) {
      U.showToast(error.message || '删除提示词失败', { undoable: false });
    }
  }

  async function deletePromptFolder(folderPath, displayName) {
    try {
      await api('delete-folder', { path: folderPath });
      if (currentFolder === folderPath || currentFolder.startsWith(folderPath + '/')) {
        currentFolder = parentOfFolder(folderPath);
      }
      await refreshPromptLibrary(true);
      U.showToast('已删除文件夹「' + displayName + '」', { undoable: false });
    } catch (error) {
      U.showToast(error.message || '删除文件夹失败', { undoable: false });
    }
  }

  // -------------------- 新建文件夹弹窗 --------------------

  function openFolderDialog() {
    if (!els.promptFolderDialog) return;
    if (els.promptFolderName) els.promptFolderName.value = '';
    if (els.promptFolderParentHint) {
      els.promptFolderParentHint.textContent = currentFolder
        ? '将创建在：提示词库 / ' + currentFolder + ' /'
        : '将创建在：提示词库根目录';
    }
    setMsg(els.promptFolderError, '');
    els.promptFolderDialog.showModal();
    if (els.promptFolderName) els.promptFolderName.focus();
  }

  async function submitFolderDialog(event) {
    event.preventDefault();
    const rawName = String((els.promptFolderName && els.promptFolderName.value) || '').trim();
    if (!rawName) {
      setMsg(els.promptFolderError, '请输入文件夹名称。');
      if (els.promptFolderName) els.promptFolderName.focus();
      return;
    }
    if (els.promptFolderSaveBtn) els.promptFolderSaveBtn.disabled = true;
    setMsg(els.promptFolderError, '');
    try {
      const res = await api('create-folder', { name: rawName, parent: currentFolder });
      await refreshPromptLibrary(true);
      if (els.promptFolderDialog.open) els.promptFolderDialog.close();
      U.showToast('已创建文件夹「' + (res.folder ? res.folder.name : rawName) + '」', { undoable: false });
    } catch (error) {
      setMsg(els.promptFolderError, error.message || '创建文件夹失败');
    } finally {
      if (els.promptFolderSaveBtn) els.promptFolderSaveBtn.disabled = false;
    }
  }

  // -------------------- 新建 / 编辑 .txt 提示词弹窗 --------------------

  function updateEditorCharCount() {
    if (!els.promptEditorCharCount || !els.promptEditorContent) return;
    els.promptEditorCharCount.textContent = els.promptEditorContent.value.length + ' 字';
  }

  function openPromptEditor(item, onSaved, targetFolderOverride) {
    if (!els.promptEditorDialog) return;
    editorOriginalName = item ? item.name : '';
    editorTargetFolder = item
      ? (item.folder || '')
      : (typeof targetFolderOverride === 'string' ? targetFolderOverride : currentFolder);
    editorOnSaved = typeof onSaved === 'function' ? onSaved : null;
    if (els.promptEditorTitle) {
      const folderNote = editorTargetFolder ? (' · 📁 ' + editorTargetFolder) : '';
      els.promptEditorTitle.textContent = (item ? '编辑提示词（.txt）' : '新建 .txt 提示词') + folderNote;
    }
    if (els.promptEditorName) {
      els.promptEditorName.value = item ? item.title : '';
    }
    if (els.promptEditorContent) {
      els.promptEditorContent.value = item ? (item.content || '') : '';
    }
    setMsg(els.promptEditorError, '');
    updateEditorCharCount();
    els.promptEditorDialog.showModal();
    (item ? els.promptEditorContent : els.promptEditorName).focus();
  }

  async function submitPromptEditor(event) {
    event.preventDefault();
    const rawName = String((els.promptEditorName && els.promptEditorName.value) || '').trim();
    const content = String((els.promptEditorContent && els.promptEditorContent.value) || '');
    if (!rawName) {
      setMsg(els.promptEditorError, '请输入提示词文件名。');
      if (els.promptEditorName) els.promptEditorName.focus();
      return;
    }
    if (els.promptEditorSaveBtn) els.promptEditorSaveBtn.disabled = true;
    setMsg(els.promptEditorError, '');
    try {
      const prevName = editorOriginalName;
      const result = await api('save', {
        name: rawName,
        content: content,
        folder: editorTargetFolder,
        originalName: prevName,
      });
      const saved = result.item;
      await refreshPromptLibrary(true);
      if (els.promptEditorDialog.open) els.promptEditorDialog.close();
      syncBindingsAfterRelocate(prevName || saved.name, saved);
      U.showToast('已保存提示词「' + saved.name + '」', { undoable: false });
      if (editorOnSaved) {
        const cb = editorOnSaved;
        editorOnSaved = null;
        cb(saved);
      }
    } catch (error) {
      setMsg(els.promptEditorError, error.message || '保存失败，请重试。');
    } finally {
      if (els.promptEditorSaveBtn) els.promptEditorSaveBtn.disabled = false;
    }
  }

  // -------------------- 任务「事项正文」绑定控制（手动输入 / 固定模板） --------------------

  function noteElements(prefix) {
    const isModal = prefix === 'modal';
    return {
      textarea: isModal ? els.modalNoteInput : els.newTaskNote,
      manualBtn: isModal ? els.modalNoteModeManualBtn : els.createNoteModeManualBtn,
      templateBtn: isModal ? els.modalNoteModeTemplateBtn : els.createNoteModeTemplateBtn,
      badge: isModal ? els.modalNoteBindingBadge : els.createNoteBindingBadge,
      badgeName: isModal ? els.modalNoteBindingName : els.createNoteBindingName,
      changeBtn: isModal ? els.modalNoteChangeTemplateBtn : els.createNoteChangeTemplateBtn,
      editBtn: isModal ? els.modalNoteEditTemplateBtn : els.createNoteEditTemplateBtn,
    };
  }

  function applyNoteBindingUI(prefix, overrideText) {
    const state = noteBindings[prefix];
    const refs = noteElements(prefix);
    const isTemplate = state.mode === 'template' && Boolean(state.file);

    if (refs.manualBtn) {
      refs.manualBtn.classList.toggle('active', !isTemplate);
      refs.manualBtn.setAttribute('aria-pressed', String(!isTemplate));
    }
    if (refs.templateBtn) {
      refs.templateBtn.classList.toggle('active', isTemplate);
      refs.templateBtn.setAttribute('aria-pressed', String(isTemplate));
    }
    if (refs.badge) {
      refs.badge.hidden = !isTemplate;
      refs.badge.classList.toggle('is-missing', Boolean(state.missing));
    }
    if (refs.badgeName) {
      refs.badgeName.textContent = isTemplate
        ? (state.missing
          ? '⚠️ 已绑定：' + state.file + '（文件已移除，当前展示缓存内容）'
          : '📄 已绑定固定模板：' + state.file)
        : '';
    }
    if (refs.editBtn) {
      refs.editBtn.hidden = !isTemplate || Boolean(state.missing);
    }
    if (refs.textarea) {
      if (typeof overrideText === 'string') {
        refs.textarea.value = overrideText;
      }
      refs.textarea.readOnly = isTemplate;
      refs.textarea.classList.toggle('is-template-bound', isTemplate);
      refs.textarea.placeholder = isTemplate
        ? '已绑定固定提示词模板（修改提示词库源文件会自动同步）'
        : '请输入事项正文';
    }
  }

  function loadTaskNoteBinding(prefix, source) {
    const src = source && typeof source === 'object' ? source : null;
    const file = src && typeof src.promptTemplateFile === 'string' ? src.promptTemplateFile.trim() : '';
    const isTemplate = Boolean(src && src.noteMode === 'template' && file);
    const state = noteBindings[prefix];
    state.mode = isTemplate ? 'template' : 'manual';
    state.file = isTemplate ? file : '';
    state.missing = false;
    applyNoteBindingUI(prefix, src ? String(src.note || '') : '');

    if (isTemplate) {
      const boundFile = file;
      api('get', { name: boundFile }).then(function (res) {
        if (noteBindings[prefix].mode !== 'template' || noteBindings[prefix].file !== boundFile) return;
        const item = res.item;
        if (item && item.name) noteBindings[prefix].file = item.name;
        noteBindings[prefix].missing = false;
        applyNoteBindingUI(prefix, item ? item.content : undefined);
      }).catch(function () {
        if (noteBindings[prefix].mode !== 'template' || noteBindings[prefix].file !== boundFile) return;
        noteBindings[prefix].missing = true;
        applyNoteBindingUI(prefix);
      });
    }
  }

  function readTaskNoteBinding(prefix) {
    const state = noteBindings[prefix];
    const refs = noteElements(prefix);
    const note = refs.textarea ? refs.textarea.value : '';
    if (state.mode === 'template' && state.file) {
      return {
        note: note,
        noteMode: 'template',
        promptTemplateFile: state.file,
      };
    }
    return {
      note: note,
      noteMode: 'manual',
      promptTemplateFile: '',
    };
  }

  // -------------------- 选择绑定提示词模板弹窗 --------------------

  function renderPromptPickerFolders() {
    if (!els.promptPickerFolderBar) return;
    if (!promptFolders.length) {
      els.promptPickerFolderBar.hidden = true;
      els.promptPickerFolderBar.replaceChildren();
      pickerFolderFilter = '__all__';
      return;
    }
    els.promptPickerFolderBar.hidden = false;
    els.promptPickerFolderBar.replaceChildren();

    const chips = [
      { key: '__all__', label: '全部 (' + promptItems.length + ')' },
      {
        key: '',
        label: '根目录 (' + promptItems.filter(function (it) { return !it.folder; }).length + ')',
      },
    ].concat(promptFolders.map(function (f) {
      return { key: f.path, label: '📁 ' + f.path + ' (' + (f.count || 0) + ')' };
    }));

    if (!chips.some(function (c) { return c.key === pickerFolderFilter; })) {
      pickerFolderFilter = '__all__';
    }

    chips.forEach(function (chip) {
      const btn = node('button', 'prompt-folder-chip' + (pickerFolderFilter === chip.key ? ' active' : ''), chip.label);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        pickerFolderFilter = chip.key;
        renderPromptPickerFolders();
        renderPromptPickerList();
      });
      els.promptPickerFolderBar.append(btn);
    });
  }

  function renderPromptPickerPreview() {
    const selected = findCachedPrompt(pickerSelectedName);
    if (els.promptPickerPreviewName) {
      els.promptPickerPreviewName.textContent = selected ? selected.name : '请选择左侧提示词文件';
    }
    if (els.promptPickerPreviewMeta) {
      els.promptPickerPreviewMeta.textContent = selected
        ? ((selected.chars || 0) + ' 字 · 更新于 ' + formatTime(selected.updatedAt))
        : '';
    }
    if (els.promptPickerPreviewBody) {
      els.promptPickerPreviewBody.textContent = selected
        ? (selected.content || '（空提示词文件）')
        : '点击左侧列表中的 .txt 提示词即可预览完整内容，确认后将绑定到当前任务的事项正文。';
    }
    if (els.promptPickerConfirmBtn) {
      els.promptPickerConfirmBtn.disabled = !selected;
    }
  }

  function renderPromptPickerList() {
    if (!els.promptPickerList) return;
    const query = String((els.promptPickerSearch && els.promptPickerSearch.value) || '').trim().toLowerCase();
    const filtered = promptItems.filter(function (item) {
      if (pickerFolderFilter === '' && item.folder) return false;
      if (pickerFolderFilter !== '__all__' && pickerFolderFilter !== '') {
        const f = item.folder || '';
        if (f !== pickerFolderFilter && !f.startsWith(pickerFolderFilter + '/')) return false;
      }
      if (!query) return true;
      return String(item.name || '').toLowerCase().includes(query)
        || String(item.content || '').toLowerCase().includes(query);
    });

    els.promptPickerList.replaceChildren();
    if (els.promptPickerEmpty) {
      els.promptPickerEmpty.hidden = promptItems.length > 0;
    }
    if (!promptItems.length) {
      pickerSelectedName = '';
      renderPromptPickerPreview();
      return;
    }
    if (!filtered.length) {
      els.promptPickerList.append(node('p', 'helper-text prompt-no-match', '当前筛选下没有提示词文件。'));
      pickerSelectedName = '';
      renderPromptPickerPreview();
      return;
    }
    if (!filtered.some(function (it) { return it.name === pickerSelectedName; })) {
      pickerSelectedName = filtered[0].name;
    }

    filtered.forEach(function (item) {
      const btn = node('button', 'prompt-picker-item' + (item.name === pickerSelectedName ? ' is-selected' : ''));
      btn.type = 'button';
      btn.addEventListener('click', function () {
        pickerSelectedName = item.name;
        renderPromptPickerList();
      });
      btn.addEventListener('dblclick', function () {
        pickerSelectedName = item.name;
        confirmPromptPicker();
      });
      const nameRow = node('div', 'prompt-picker-item-name', item.filename || item.name);
      const previewRow = node('div', 'prompt-picker-item-preview', item.preview || '（空文件）');
      const metaText = (item.folder ? ('📁 ' + item.folder + ' · ') : '') + (item.chars || 0) + ' 字';
      const charsRow = node('div', 'prompt-picker-item-meta', metaText);
      btn.append(nameRow, previewRow, charsRow);
      els.promptPickerList.append(btn);
    });
    renderPromptPickerPreview();
  }

  async function openPromptPicker(prefix) {
    if (!els.promptPickerDialog) return;
    pickerTargetPrefix = prefix;
    pickerSelectedName = noteBindings[prefix] && noteBindings[prefix].file ? noteBindings[prefix].file : '';
    pickerFolderFilter = '__all__';
    if (els.promptPickerSearch) els.promptPickerSearch.value = '';
    els.promptPickerDialog.showModal();
    renderPromptPickerFolders();
    renderPromptPickerList();
    await refreshPromptLibrary(true);
    renderPromptPickerFolders();
    renderPromptPickerList();
    if (els.promptPickerSearch) els.promptPickerSearch.focus();
  }

  function confirmPromptPicker() {
    const selected = findCachedPrompt(pickerSelectedName);
    if (!selected || !pickerTargetPrefix) return;
    const state = noteBindings[pickerTargetPrefix];
    state.mode = 'template';
    state.file = selected.name;
    state.missing = false;
    applyNoteBindingUI(pickerTargetPrefix, selected.content || '');
    if (els.promptPickerDialog && els.promptPickerDialog.open) {
      els.promptPickerDialog.close();
    }
    U.showToast('已绑定固定模板「' + selected.name + '」', { undoable: false });
  }

  function bindNoteModeControls(prefix) {
    const refs = noteElements(prefix);
    if (refs.manualBtn) {
      refs.manualBtn.addEventListener('click', function () {
        const state = noteBindings[prefix];
        state.mode = 'manual';
        state.file = '';
        state.missing = false;
        applyNoteBindingUI(prefix);
        if (refs.textarea) refs.textarea.focus();
      });
    }
    if (refs.templateBtn) {
      refs.templateBtn.addEventListener('click', function () {
        openPromptPicker(prefix);
      });
    }
    if (refs.changeBtn) {
      refs.changeBtn.addEventListener('click', function () {
        openPromptPicker(prefix);
      });
    }
    if (refs.editBtn) {
      refs.editBtn.addEventListener('click', async function () {
        const file = noteBindings[prefix].file;
        if (!file) return;
        try {
          const res = await api('get', { name: file });
          if (res.item) openPromptEditor(res.item, null);
        } catch (error) {
          U.showToast(error.message || '无法读取提示词文件', { undoable: false });
        }
      });
    }
  }

  function fetchBoundPromptText(filename) {
    return api('get', { name: filename }).then(function (res) {
      return res && res.item ? res.item.content : null;
    });
  }

  function bindPromptLibraryEvents() {
    if (els.promptListRefreshBtn) {
      els.promptListRefreshBtn.addEventListener('click', function () {
        refreshPromptLibrary(false);
      });
    }
    if (els.promptSearchInput) {
      els.promptSearchInput.addEventListener('input', renderPromptCards);
    }
    if (els.promptOpenFolderBtn) {
      els.promptOpenFolderBtn.addEventListener('click', async function () {
        try {
          await api('open-folder', { folder: currentFolder });
        } catch (error) {
          U.showToast(error.message || '无法打开提示词库文件夹', { undoable: false });
        }
      });
    }
    if (els.promptCreateFolderBtn) {
      els.promptCreateFolderBtn.addEventListener('click', openFolderDialog);
    }
    if (els.promptCreateBtn) {
      els.promptCreateBtn.addEventListener('click', function () {
        openPromptEditor(null, null, currentFolder);
      });
    }
    if (els.promptEmptyCreateBtn) {
      els.promptEmptyCreateBtn.addEventListener('click', function () {
        openPromptEditor(null, null, currentFolder);
      });
    }

    // 新建文件夹弹窗事件
    if (els.promptFolderForm) {
      els.promptFolderForm.addEventListener('submit', submitFolderDialog);
    }
    if (els.promptFolderCloseBtn) {
      els.promptFolderCloseBtn.addEventListener('click', function () { els.promptFolderDialog.close(); });
    }
    if (els.promptFolderCancelBtn) {
      els.promptFolderCancelBtn.addEventListener('click', function () { els.promptFolderDialog.close(); });
    }

    // 编辑弹窗事件
    if (els.promptEditorForm) {
      els.promptEditorForm.addEventListener('submit', submitPromptEditor);
    }
    if (els.promptEditorContent) {
      els.promptEditorContent.addEventListener('input', updateEditorCharCount);
    }
    if (els.promptEditorCloseBtn) {
      els.promptEditorCloseBtn.addEventListener('click', function () { els.promptEditorDialog.close(); });
    }
    if (els.promptEditorCancelBtn) {
      els.promptEditorCancelBtn.addEventListener('click', function () { els.promptEditorDialog.close(); });
    }

    // 选择弹窗事件
    if (els.promptPickerSearch) {
      els.promptPickerSearch.addEventListener('input', renderPromptPickerList);
    }
    if (els.promptPickerRefreshBtn) {
      els.promptPickerRefreshBtn.addEventListener('click', function () {
        refreshPromptLibrary(false);
      });
    }
    if (els.promptPickerNewBtn) {
      els.promptPickerNewBtn.addEventListener('click', function () {
        const destFolder = pickerFolderFilter && pickerFolderFilter !== '__all__' ? pickerFolderFilter : '';
        openPromptEditor(null, function (saved) {
          pickerSelectedName = saved.name;
          renderPromptPickerFolders();
          renderPromptPickerList();
        }, destFolder);
      });
    }
    if (els.promptPickerCloseBtn) {
      els.promptPickerCloseBtn.addEventListener('click', function () { els.promptPickerDialog.close(); });
    }
    if (els.promptPickerCancelBtn) {
      els.promptPickerCancelBtn.addEventListener('click', function () { els.promptPickerDialog.close(); });
    }
    if (els.promptPickerConfirmBtn) {
      els.promptPickerConfirmBtn.addEventListener('click', confirmPromptPicker);
    }

    bindNoteModeControls('create');
    bindNoteModeControls('modal');
  }

  U.refreshPromptLibrary = refreshPromptLibrary;
  U.loadTaskNoteBinding = loadTaskNoteBinding;
  U.readTaskNoteBinding = readTaskNoteBinding;
  U.openPromptPicker = openPromptPicker;
  U.fetchBoundPromptText = fetchBoundPromptText;
  U.bindPromptLibraryEvents = bindPromptLibraryEvents;
})(window);

// 简单备忘录：左侧列表（新建、删除、拖拽换序），右侧纯文本输入，停笔片刻自动保存。
// 数据规则在 domain/utilities/memos.js，由 store 对外提供。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;


  const SAVE_DELAY_MS = 600;
  S.activeMemoId = null;
  let saveTimer = null;
  let editorBase = '';
  let pendingSave = null;
  const drafts = new Map(); // 仅保留本页尚未收到确认的正文，冲突时供用户复制
  let dragMemoId = null;
  const el = {};

  function $(id) { return document.getElementById(id); }

  function cacheElements() {
    el.card = $('memoModuleCard');
    el.list = $('memoList');
    el.createBtn = $('memoCreateBtn');
    el.count = $('memoCountText');
    el.navCount = $('utilitiesNavMemoCount');
    el.textarea = $('memoTextarea');
    el.textarea.maxLength = Workbench.store.MEMO_MAX_CHARS;
    el.empty = $('memoEmpty');
    el.title = $('memoEditorTitle');
    el.meta = $('memoEditorMeta');
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function formatMemoTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
    const md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return (d.getFullYear() === now.getFullYear() ? md : d.getFullYear() + '年' + md) + ' ' + hm;
  }

  function memoDisplayTitle(memo) {
    return Workbench.store.memoTitle(memo) || '新备忘录';
  }

  // 把还没保存的输入写进数据（切换、删除、离开页面前都会先调一次）
  function flushPendingSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!pendingSave) return;
    const job = pendingSave;
    pendingSave = null;
    drafts.set(job.id, job.content);
    Workbench.store.updateMemoContent(job.id, job.content, job.baseContent);
    el.meta.textContent = '保存中…';
  }

  function scheduleSave() {
    if (!S.activeMemoId) return;
    pendingSave = { id: S.activeMemoId, content: el.textarea.value,
      baseContent: pendingSave ? pendingSave.baseContent : editorBase };
    if (saveTimer) clearTimeout(saveTimer);
    el.meta.textContent = '正在输入…';
    saveTimer = setTimeout(function () {
      flushPendingSave();
      renderMemos();
    }, SAVE_DELAY_MS);
  }

  function selectMemo(id) {
    if (id === S.activeMemoId) return;
    flushPendingSave();
    S.activeMemoId = id;
    renderMemos({ forceText: true });
    el.textarea.focus();
  }

  function createMemo() {
    flushPendingSave();
    const memo = Workbench.store.createMemo();
    S.activeMemoId = memo.id;
    renderMemos({ forceText: true });
    el.textarea.focus();
  }

  function deleteMemo(id) {
    flushPendingSave();
    const list = Workbench.store.getMemos();
    const index = list.findIndex(function (m) { return m.id === id; });
    const removed = Workbench.store.deleteMemo(id);
    if (!removed) return;
    if (S.activeMemoId === id) {
      const rest = list.filter(function (m) { return m.id !== id; });
      const next = rest[Math.min(index, rest.length - 1)];
      S.activeMemoId = next ? next.id : null;
    }
    renderMemos({ forceText: true });
    U.showToast('已删除备忘录「' + memoDisplayTitle(removed) + '」', { undoable: true });
  }

  function buildMemoItem(memo, index) {
    const li = document.createElement('li');
    li.className = 'memo-item' + (memo.id === S.activeMemoId ? ' is-active' : '');
    li.draggable = true;
    li.dataset.memoId = memo.id;
    li.dataset.index = String(index);
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.setAttribute('aria-current', memo.id === S.activeMemoId ? 'true' : 'false');

    const main = document.createElement('div');
    main.className = 'memo-item-main';
    const title = document.createElement('div');
    title.className = 'memo-item-title' + (Workbench.store.memoTitle(memo) ? '' : ' is-placeholder');
    title.textContent = memoDisplayTitle(memo);
    const time = document.createElement('div');
    time.className = 'memo-item-time';
    time.textContent = formatMemoTime(memo.updatedAt);
    main.appendChild(title);
    main.appendChild(time);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'memo-item-delete';
    del.textContent = '×';
    del.title = '删除这条备忘录';
    del.setAttribute('aria-label', '删除备忘录「' + memoDisplayTitle(memo) + '」');
    del.draggable = false;

    li.appendChild(main);
    li.appendChild(del);
    return li;
  }

  function displayedMemo(memo) {
    if (pendingSave && pendingSave.id === memo.id) return pendingSave;
    return drafts.has(memo.id) ? { content: drafts.get(memo.id) } : memo;
  }

  function renderSaveStatus(memos) {
    const states = Workbench.store.getMemoSaveStates(memos);
    const active = memos.find(m => m.id === S.activeMemoId);
    memos.forEach(function (memo) {
      if (states.get(memo.id) === 'saved' && drafts.get(memo.id) === memo.content) drafts.delete(memo.id);
    });
    if (!active) return;
    const status = states.get(active.id);
    if (pendingSave && pendingSave.id === active.id) el.meta.textContent = '正在输入…';
    else if (drafts.has(active.id) && drafts.get(active.id) !== active.content) {
      el.meta.textContent = '未保存 · 其他页面已修改，请先复制草稿';
    } else if (status === 'saved') {
      el.meta.textContent = '已保存 · ' + formatMemoTime(active.updatedAt) + ' · ' + active.content.replace(/\s/g, '').length + ' 字';
    } else {
      el.meta.textContent = status === 'saving' ? '保存中…' : '未保存 · 等待自动重试';
    }
  }

  function renderMemos(options) {
    if (!el.card) return;
    const opts = options || {};
    const memos = Workbench.store.getMemos();
    drafts.forEach(function (_, id) {
      if (!memos.some(m => m.id === id)) drafts.delete(id);
    });
    if (!memos.some(function (m) { return m.id === S.activeMemoId; })) {
      S.activeMemoId = memos.length ? memos[0].id : null;
      opts.forceText = true;
    }
    el.count.textContent = memos.length + ' 条';
    if (el.navCount) el.navCount.textContent = String(memos.length);

    el.list.textContent = '';
    memos.forEach(function (memo, index) {
      // 正在输入的那条，列表标题跟着输入框走
      const shown = Object.assign({}, memo, { content: displayedMemo(memo).content });
      el.list.appendChild(buildMemoItem(shown, index));
    });

    const active = memos.find(function (m) { return m.id === S.activeMemoId; }) || null;
    el.textarea.hidden = !active;
    el.empty.hidden = Boolean(active);
    if (!active) {
      el.textarea.value = '';
      el.title.textContent = '';
      el.meta.textContent = '';
      return;
    }
    const shown = displayedMemo(active);
    editorBase = active.content;
    if (opts.forceText || el.textarea.value !== shown.content) {
      el.textarea.value = shown.content;
    }
    el.title.textContent = memoDisplayTitle(shown);
    renderSaveStatus(memos);
  }

  function clearDropMarks() {
    el.list.querySelectorAll('.memo-item.drop-before, .memo-item.drop-after, .memo-item.is-dragging')
      .forEach(function (item) { item.classList.remove('drop-before', 'drop-after', 'is-dragging'); });
  }

  function bindMemoEvents() {
    cacheElements();
    if (!el.card) return;

    el.createBtn.addEventListener('click', createMemo);
    el.textarea.addEventListener('input', scheduleSave);
    el.textarea.addEventListener('blur', function () {
      if (!pendingSave) return;
      flushPendingSave();
      renderMemos();
    });
    Workbench.store.onMemoSync(function () {
      renderSaveStatus(Workbench.store.getMemos());
    });
    // 捕获阶段先收下最后一次输入，再由同步器提交。
    global.addEventListener('beforeunload', flushPendingSave, true);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && pendingSave) {
        flushPendingSave();
        renderMemos();
      }
    }, true);

    el.list.addEventListener('click', function (e) {
      const item = e.target.closest('.memo-item');
      if (!item) return;
      if (e.target.closest('.memo-item-delete')) {
        deleteMemo(item.dataset.memoId);
        return;
      }
      selectMemo(item.dataset.memoId);
    });
    el.list.addEventListener('keydown', function (e) {
      const item = e.target.closest('.memo-item');
      if (!item || e.target !== item) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectMemo(item.dataset.memoId);
      } else if (e.key === 'Delete') {
        e.preventDefault();
        deleteMemo(item.dataset.memoId);
      }
    });

    // 拖拽换序：放在目标的上半部分就插到它前面，下半部分插到后面
    el.list.addEventListener('dragstart', function (e) {
      const item = e.target.closest('.memo-item');
      if (!item) return;
      flushPendingSave();
      dragMemoId = item.dataset.memoId;
      item.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', dragMemoId); } catch (err) {}
    });
    el.list.addEventListener('dragover', function (e) {
      if (!dragMemoId) return;
      const item = e.target.closest('.memo-item');
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      el.list.querySelectorAll('.drop-before, .drop-after').forEach(function (n) {
        n.classList.remove('drop-before', 'drop-after');
      });
      if (!item || item.dataset.memoId === dragMemoId) return;
      const rect = item.getBoundingClientRect();
      item.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drop-before' : 'drop-after');
    });
    el.list.addEventListener('drop', function (e) {
      if (!dragMemoId) return;
      e.preventDefault();
      const item = e.target.closest('.memo-item');
      const ids = Workbench.store.getMemos().map(function (m) { return m.id; });
      let target;
      if (item && item.dataset.memoId !== dragMemoId) {
        const rect = item.getBoundingClientRect();
        const after = e.clientY >= rect.top + rect.height / 2;
        const rest = ids.filter(function (id) { return id !== dragMemoId; });
        target = rest.indexOf(item.dataset.memoId) + (after ? 1 : 0);
      } else if (!item) {
        target = ids.length - 1;   // 拖到列表空白处：放到最后
      }
      const moved = dragMemoId;
      dragMemoId = null;
      clearDropMarks();
      if (target !== undefined && Workbench.store.moveMemo(moved, target)) renderMemos();
    });
    el.list.addEventListener('dragend', function () {
      dragMemoId = null;
      clearDropMarks();
    });

    renderMemos({ forceText: true });
  }

  Object.assign(U, {
    bindMemoEvents: bindMemoEvents,
    renderMemos: renderMemos,
    flushMemoSave: flushPendingSave,
  });
})(window);

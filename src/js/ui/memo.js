// 简单备忘录：左侧列表（新建、删除、拖拽换序），右侧纯文本输入，停笔片刻自动保存。
// 数据规则在 store.js（getMemos / createMemo / updateMemoContent / deleteMemo / moveMemo），这里只管界面。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;

  function showToast() { return U.showToast.apply(this, arguments); }

  const SAVE_DELAY_MS = 600;
  S.activeMemoId = null;
  let saveTimer = null;
  let pendingSave = null;   // { id, content }：还没写进数据的输入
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
    Workbench.store.updateMemoContent(job.id, job.content);
  }

  function scheduleSave() {
    if (!S.activeMemoId) return;
    pendingSave = { id: S.activeMemoId, content: el.textarea.value };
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
    showToast('已删除备忘录「' + memoDisplayTitle(removed) + '」', { undoable: true });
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

  // options.forceText：切换或新建后用数据里的正文覆盖输入框；平时正在输入时不动输入框
  function renderMemos(options) {
    if (!el.card) return;
    const opts = options || {};
    const memos = Workbench.store.getMemos();
    if (!memos.some(function (m) { return m.id === S.activeMemoId; })) {
      S.activeMemoId = memos.length ? memos[0].id : null;
      opts.forceText = true;
    }
    el.count.textContent = memos.length + ' 条';
    if (el.navCount) el.navCount.textContent = String(memos.length);

    el.list.textContent = '';
    memos.forEach(function (memo, index) {
      // 正在输入的那条，列表标题跟着输入框走
      const shown = pendingSave && pendingSave.id === memo.id
        ? Object.assign({}, memo, { content: pendingSave.content }) : memo;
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
    const typing = pendingSave && pendingSave.id === active.id;
    if (opts.forceText || (!typing && document.activeElement !== el.textarea && el.textarea.value !== active.content)) {
      el.textarea.value = active.content;
    }
    el.title.textContent = memoDisplayTitle(typing ? { content: pendingSave.content } : active);
    el.meta.textContent = typing ? '正在输入…'
      : '已保存 · ' + formatMemoTime(active.updatedAt) + ' · ' + active.content.replace(/\s/g, '').length + ' 字';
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
    global.addEventListener('beforeunload', flushPendingSave);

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

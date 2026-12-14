// 看板移动和完成提醒。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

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
      U.showMoveNotice(moved[0].title || '未命名任务', status, moved.length, {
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

  Object.assign(U, {
    noteCardMove: noteCardMove,
    noteUndo: noteUndo,
    announceCardMoves: announceCardMoves,
    collectCompletionEvents: collectCompletionEvents,
  });
})(window);

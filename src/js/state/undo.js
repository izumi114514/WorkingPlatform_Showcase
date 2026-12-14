window.Workbench.storeModules.undo = function (state, domain) {
  'use strict';
  const { TASKS_KEY, TASK_TEMPLATES_KEY, MEMBERS_KEY, CATEGORIES_KEY } = domain.constants;

  let undoDraft = null;
  let lastUndo = null;
  let undoSequence = 0;

  function discardUndo() {
    lastUndo = null;
  }

  // -------------------- 撤销 / 配置 / 主题 --------------------

  // 以一次同步的业务调用为界，子任务联动、周期新卡和批量操作共用同一条撤销记录。
  // 只保存实际触及的条目，结束时冻结预期值，避免后续原地修改也改掉判断依据。
  function undoable(action) {
    return function () {
      if (undoDraft) return action.apply(this, arguments);
      undoDraft = new Map();
      try {
        const result = action.apply(this, arguments);
        if (undoDraft.size) {
          const changes = [];
          undoDraft.forEach(function (item) {
            const after = undoText(item, item.current);
            if (after !== item.before) {
              changes.push({ key: item.key, id: item.id, index: item.index, before: item.before, after: after });
            }
          });
          lastUndo = changes.length ? { token: ++undoSequence, changes: changes } : null;
        }
        return result;
      } finally {
        undoDraft = null;
      }
    };
  }

  function undoText(item, record) {
    if (!record) return null;
    // 星标独立于任务流转。撤销新建则须确认整条记录未被使用或收藏。
    if (item.key === TASKS_KEY && item.before !== null) {
      record = Object.assign({}, record, { starred: undefined, starredAt: undefined });
    }
    return JSON.stringify(record);
  }

  // 新建传入空的 before，删除传入空的 current 和原位置，原地修改只需传入旧记录。
  function trackUndo(key, before, current = before, index) {
    if (!undoDraft) return;
    const id = (before || current).id;
    const ref = key + ':' + id;
    if (undoDraft.has(ref)) return;
    const item = { key: key, id: id, current: current, index: index };
    item.before = undoText(item, before);
    undoDraft.set(ref, item);
  }

  function getUndoToken() {
    return lastUndo ? lastUndo.token : null;
  }

  function undo(token = getUndoToken()) {
    if (!lastUndo || lastUndo.token !== token) return false;
    const changes = lastUndo.changes;
    discardUndo();
    const lists = new Map();
    const indexes = new Map();
    // 先检查整批，任何一条已有进展、被删除或恢复，都不能只撤销剩下的一半。
    for (const item of changes) {
      const key = item.key;
      if (!lists.has(key)) {
        const list = key === TASKS_KEY ? state.tasks : key === MEMBERS_KEY ? state.members :
          key === TASK_TEMPLATES_KEY ? state.taskTemplates : key === CATEGORIES_KEY ? state.categories : domain.memos.readMemos();
        lists.set(key, list);
        indexes.set(key, new Map(list.map(function (entry, i) { return [entry.id, i]; })));
      }
      const index = indexes.get(key).get(item.id);
      const actual = undoText(item, lists.get(key)[index]);
      if (actual === item.after) continue;
      // 产出、人员等集合随轮询更新时，load 会给未改动的新卡补默认字段。
      // 只对预期值模拟同一轮加载，不对当前值裁剪，避免忽略额外的后台进展。
      if (key !== TASKS_KEY || !item.after ||
          actual !== undoText(item, domain.fields.normalizeTask(JSON.parse(item.after)))) return false;
    }

    // 先还原修改，再移除新增记录，最后按原位置插回被删记录。其他记录保留当前值和相对顺序。
    changes.forEach(function (item) {
      if (!item.before || !item.after) return;
      const list = lists.get(item.key);
      const index = indexes.get(item.key).get(item.id);
      const restored = JSON.parse(item.before);
      if (item.key === TASKS_KEY) {
        const current = list[index];
        if ('starred' in current) restored.starred = current.starred;
        if ('starredAt' in current) restored.starredAt = current.starredAt;
      }
      list[index] = restored;
    });
    changes.filter(function (item) { return !item.before; }).forEach(function (item) {
      const list = lists.get(item.key);
      list.splice(list.findIndex(function (entry) { return entry.id === item.id; }), 1);
      if (item.key === TASKS_KEY) domain.storage.requestTaskRemoval(item.id);
    });
    changes.filter(function (item) { return !item.after; }).forEach(function (item) {
      lists.get(item.key).splice(item.index, 0, JSON.parse(item.before));
    });
    changes.forEach(function (item) {
      if (item.key === MEMBERS_KEY) {
        domain.registry.upsertMemberIdRecord(JSON.parse(item.before || item.after), item.before ? 'active' : 'deleted');
      }
    });
    lists.forEach(function (list, key) {
      const ids = key === TASKS_KEY
        ? changes.filter(function (item) { return item.key === key; }).map(function (item) { return item.id; })
        : null;
      domain.storage.writeStorage(key, list, ids);
    });
    return true;
  }

  return {
    discardUndo, undoable, trackUndo, getUndoToken, undo
  };
};

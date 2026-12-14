window.Workbench.storeModules.storage = function (state, domain, Workbench, global) {
  'use strict';
  const { TASKS_KEY } = domain.constants;

  function generateId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return (prefix ? prefix + '_' : '') + global.crypto.randomUUID();
    }
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function cloneList(list) {
    return list.map(function (item) {
      return JSON.parse(JSON.stringify(item));
    });
  }

  // 数据保存在本地服务（state-sync.js）；未接入时（如单元测试）退回 localStorage。
  function storage() {
    const sync = Workbench.stateSync;
    return sync && sync.ready ? sync : global.localStorage;
  }

  function requestTaskRemoval(id) {
    const sync = Workbench.stateSync;
    if (sync && sync.ready) sync.requestTaskRemoval(id);
  }

  function writeStorage(key, value, taskIds) {
    const sync = Workbench.stateSync;
    if (key === TASKS_KEY && sync && sync.ready) {
      sync.saveTasks(taskIds);
      return;
    }
    try {
      storage().setItem(key, JSON.stringify(value));
    } catch (err) {
      console.error('数据保存失败:', err);
      if (typeof Workbench.onStorageError === 'function') Workbench.onStorageError(err);
    }
  }

  // 其他页面或后台改了数据：把服务端最新内容并入当前内存
  function applyRemoteChanges(change) {
    const payload = change || {};
    let changed = false;
    (payload.tasks || []).forEach(function (raw) {
      const next = domain.fields.normalizeTask(raw);
      const idx = state.tasks.findIndex(function (t) { return t.id === next.id; });
      if (next.outputsClearedAt && (idx === -1 || next.outputsClearedAt !== state.tasks[idx].outputsClearedAt)) {
        domain.undo.discardUndo();
      }
      if (idx === -1) state.tasks.unshift(next); else state.tasks[idx] = next;
      domain.numbering.registerExistingTaskCode(next.taskCode);
      changed = true;
    });
    if ((payload.removedTasks || []).length) {
      const gone = {};
      payload.removedTasks.forEach(function (id) { gone[id] = true; });
      state.tasks = state.tasks.filter(function (t) { return !gone[t.id]; });
      changed = true;
    }
    if (Array.isArray(payload.order) && payload.order.length) {
      const pos = {};
      payload.order.forEach(function (id, i) { pos[id] = i; });
      state.tasks = state.tasks.slice().sort(function (a, b) {
        const pa = Object.prototype.hasOwnProperty.call(pos, a.id) ? pos[a.id] : -1;
        const pb = Object.prototype.hasOwnProperty.call(pos, b.id) ? pos[b.id] : -1;
        return pa - pb;
      });
      changed = true;
    }
    if ((payload.collections || []).length) {
      // 人员、类别、模型配置等改动较少，直接按服务端内容重新载入
      domain.migration.load();
      changed = true;
    }
    return changed;
  }

  return {
    generateId, cloneList, storage, requestTaskRemoval, writeStorage, applyRemoteChanges
  };
};

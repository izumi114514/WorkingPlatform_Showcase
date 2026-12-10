(function (global) {
  'use strict';

  // 工作台数据统一保存在本地服务，每个账号一份数据库（管理员 izumi 是 workspaces/.runtime/workbench.db，
  // 其他账号在 accounts/<账号名>/workspaces/.runtime/workbench.db）。请求由 account.js 带上账号名。
  // 本模块替代 localStorage：启动时整体读取，修改后带着「我看到的版本号」提交，
  // 并定时拉取其他页面或后台写入的变化。版本号对不上时以服务端为准，并提示用户。

  const Workbench = (global.Workbench = global.Workbench || {});

  const TASKS_KEY = 'workbench_tasks_v1';
  const MIGRATED_FLAG = 'workbench_migrated_to_server_v1';
  // 仅属于这台浏览器的界面偏好，留在 localStorage。
  const LOCAL_ONLY_KEYS = [MIGRATED_FLAG];

  let ready = false;
  let revision = 0;
  const cols = {};          // key -> 当前值（文本）
  const colSynced = {};     // key -> 服务端已确认的值
  const colVersions = {};   // key -> 服务端版本
  const dirtyCols = new Set();
  let tasksGetter = null;   // 返回 store.js 当前 tasks 数组
  let tasksDirty = false;
  const taskSynced = {};    // id -> 服务端已确认内容（规范化 JSON）
  const taskVersions = {};  // id -> 服务端版本
  let serverTaskOrder = []; // 服务端已知顺序
  let syncedOrderSig = '';
  let flushTimer = null;
  let flushing = null;
  let pollTimer = null;
  let polling = false;
  const listeners = { remote: [], conflict: [], status: [] };
  let online = true;

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map(function (v) { return v === undefined ? 'null' : stableStringify(v); }).join(',') + ']';
    }
    const keys = Object.keys(value).filter(function (k) { return value[k] !== undefined; }).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + stableStringify(value[k]); }).join(',') + '}';
  }

  function emit(kind, payload) {
    listeners[kind].forEach(function (fn) {
      try { fn(payload); } catch (err) { console.error(err); }
    });
  }

  function setOnline(value, message) {
    if (online === value) return;
    online = value;
    emit('status', { online: value, message: message || '' });
  }

  async function request(method, path, body) {
    const opts = { method: method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const resp = await fetch(path, opts);
    let data = null;
    try { data = await resp.json(); } catch (err) { data = null; }
    return { status: resp.status, data: data };
  }

  function adoptSnapshot(snap) {
    revision = Number(snap.revision || 0);
    Object.keys(snap.collections || {}).forEach(function (key) {
      const entry = snap.collections[key];
      cols[key] = entry.value;
      colSynced[key] = entry.value;
      colVersions[key] = entry.version;
    });
    serverTaskOrder = [];
    (snap.tasks || []).forEach(function (entry) {
      const id = entry.data && entry.data.id;
      if (!id) return;
      taskSynced[id] = stableStringify(entry.data);
      taskVersions[id] = entry.version;
      serverTaskOrder.push(id);
    });
    syncedOrderSig = serverTaskOrder.join('|');
    cols[TASKS_KEY] = JSON.stringify((snap.tasks || []).map(function (e) { return e.data; }));
  }

  function collectLegacyLocalStorage() {
    const collections = {};
    let tasks = [];
    try {
      for (let i = 0; i < global.localStorage.length; i += 1) {
        const key = global.localStorage.key(i);
        if (!key || key.indexOf('workbench_') !== 0 || LOCAL_ONLY_KEYS.indexOf(key) !== -1) continue;
        const value = global.localStorage.getItem(key);
        if (key === TASKS_KEY) {
          try { tasks = JSON.parse(value) || []; } catch (err) { tasks = []; }
        } else {
          collections[key] = value;
        }
      }
    } catch (err) {
      // 无法读取 localStorage 时按全新工作台处理
    }
    return { collections: collections, tasks: Array.isArray(tasks) ? tasks : [] };
  }

  async function init() {
    const first = await request('GET', '/api/state');
    if (first.status !== 200 || !first.data || !first.data.ok) {
      throw new Error('无法连接本地服务');
    }
    let snap = first.data;
    const migrated = (function () {
      try { return Boolean(global.localStorage.getItem(MIGRATED_FLAG)); } catch (err) { return true; }
    })();
    const legacy = migrated ? null : collectLegacyLocalStorage();
    if (legacy && (!snap.initialized || legacy.tasks.length)) {
      // 首次使用新版本：把这台浏览器里的旧数据搬到本地服务（浏览器里的旧数据保留不删，作为备份）。
      // 是否导入由服务端决定：只导入第一个带着任务数据的浏览器。
      const imported = await request('POST', '/api/state/import', legacy);
      if (imported.status !== 200 || !imported.data || !imported.data.ok) {
        throw new Error('旧数据迁移失败');
      }
      snap = imported.data;
      if (!imported.data.imported && legacy.tasks.length) {
        console.warn('本地服务已导入过其他浏览器的数据，这个浏览器里的旧数据未导入（仍保留在浏览器中）。');
      }
    }
    if (!migrated) {
      try {
        global.localStorage.setItem(MIGRATED_FLAG, String(Date.now()));
      } catch (err) {
        // 迁移标记写不进去不影响使用
      }
    }
    adoptSnapshot(snap);
    ready = true;
    global.addEventListener('beforeunload', function () { flushNow(true); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') schedulePoll(50);
      else flushNow(false);
    });
    schedulePoll(3000);
  }

  // ---- localStorage 兼容接口 ----

  function getItem(key) {
    if (key === TASKS_KEY && tasksGetter) return JSON.stringify(tasksGetter());
    return Object.prototype.hasOwnProperty.call(cols, key) ? cols[key] : null;
  }

  function setItem(key, value) {
    const text = String(value);
    cols[key] = text;
    if (key === TASKS_KEY) {
      saveTasks();
      return;
    }
    dirtyCols.add(key);
    scheduleFlush();
  }

  function removeItem(key) {
    if (!Object.prototype.hasOwnProperty.call(cols, key)) return;
    cols[key] = null;
    dirtyCols.add(key);
    scheduleFlush();
  }

  function saveTasks() {
    tasksDirty = true;
    scheduleFlush();
  }

  function bindTasks(getter) {
    tasksGetter = getter;
  }

  // ---- 提交 ----

  function scheduleFlush(delay) {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(function () {
      flushTimer = null;
      flushNow(false);
    }, typeof delay === 'number' ? delay : 300);
  }

  function buildBatch() {
    const batch = { collections: [], tasks: [], taskOrder: undefined, sent: { cols: {}, tasks: {}, order: null } };
    dirtyCols.forEach(function (key) {
      const value = cols[key] === undefined ? null : cols[key];
      if (value === (colSynced[key] === undefined ? null : colSynced[key])) return;
      batch.collections.push({ key: key, value: value, baseVersion: colVersions[key] || 0 });
      batch.sent.cols[key] = value;
    });
    const localTasks = tasksDirty && tasksGetter ? tasksGetter() : null;
    if (Array.isArray(localTasks)) {
      const seen = {};
      const ids = [];
      localTasks.forEach(function (task) {
        if (!task || !task.id || seen[task.id]) return;
        seen[task.id] = true;
        ids.push(task.id);
        const text = stableStringify(task);
        if (text === taskSynced[task.id]) return;
        batch.tasks.push({ id: task.id, data: JSON.parse(text), baseVersion: taskVersions[task.id] || 0 });
        batch.sent.tasks[task.id] = text;
      });
      Object.keys(taskSynced).forEach(function (id) {
        if (seen[id] || taskSynced[id] === null) return;
        batch.tasks.push({ id: id, data: null, baseVersion: taskVersions[id] || 0 });
        batch.sent.tasks[id] = null;
      });
      const orderSig = ids.join('|');
      if (orderSig !== syncedOrderSig) {
        batch.taskOrder = ids;
        batch.sent.order = orderSig;
      }
    }
    return batch;
  }

  function flushNow(isUnload) {
    if (!ready) return Promise.resolve();
    if (flushing) {
      return flushing.then(function () { return flushNow(isUnload); });
    }
    const batch = buildBatch();
    const hadTasks = tasksDirty;
    dirtyCols.clear();
    tasksDirty = false;
    if (!batch.collections.length && !batch.tasks.length && batch.taskOrder === undefined) {
      return Promise.resolve();
    }
    const body = { collections: batch.collections, tasks: batch.tasks };
    if (batch.taskOrder !== undefined) body.taskOrder = batch.taskOrder;
    if (isUnload) {
      // 页面关闭时尽力提交；结果无法处理，下次打开时以服务端为准
      try {
        fetch('/api/state/commit', {
          method: 'POST', keepalive: true,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
      } catch (err) { /* ignore */ }
      return Promise.resolve();
    }
    flushing = request('POST', '/api/state/commit', body)
      .then(function (res) {
        if (res.status === 200 && res.data && res.data.ok) {
          setOnline(true);
          const versions = res.data.versions || { collections: {}, tasks: {} };
          Object.keys(batch.sent.cols).forEach(function (key) {
            colSynced[key] = batch.sent.cols[key];
            colVersions[key] = versions.collections[key];
          });
          Object.keys(batch.sent.tasks).forEach(function (id) {
            taskSynced[id] = batch.sent.tasks[id];
            taskVersions[id] = versions.tasks[id];
          });
          if (batch.sent.order !== null) syncedOrderSig = batch.sent.order;
          return;
        }
        if (res.status === 409 && res.data && Array.isArray(res.data.conflicts)) {
          handleConflicts(res.data.conflicts);
          // 其余没冲突的改动还在，重新提交
          Object.keys(batch.sent.cols).forEach(function (key) { dirtyCols.add(key); });
          if (hadTasks) tasksDirty = true;
          scheduleFlush(50);
          return;
        }
        throw new Error((res.data && res.data.error && res.data.error.message) || ('HTTP ' + res.status));
      })
      .catch(function (err) {
        // 服务不可达：保留改动，稍后重试
        Object.keys(batch.sent.cols).forEach(function (key) { dirtyCols.add(key); });
        if (hadTasks) tasksDirty = true;
        setOnline(false, (err && err.message) || '本地服务未响应');
        scheduleFlush(3000);
      })
      .finally(function () { flushing = null; });
    return flushing;
  }

  // 三方合并：base 为上次与服务端一致的内容，mine 为本页改动，theirs 为服务端最新内容。
  // 两边改的是不同字段（或同一条执行记录的不同字段）时自动合并；改到同一处才算真冲突。
  const CONFLICT = { conflict: true };

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isIdList(list) {
    return Array.isArray(list) && list.every(function (item) { return isPlainObject(item) && item.id; });
  }

  // 两边都会顺手更新的时间戳：取较晚的一个，不算冲突
  const TIMESTAMP_KEYS = { updatedAt: true };

  function merge3(base, mine, theirs, key) {
    const sb = stableStringify(base);
    const sm = stableStringify(mine);
    const st = stableStringify(theirs);
    if (sm === st || sm === sb) return theirs;
    if (st === sb) return mine;
    if (key && TIMESTAMP_KEYS[key] && typeof mine === 'number' && typeof theirs === 'number') {
      return Math.max(mine, theirs);
    }
    if (isPlainObject(mine) && isPlainObject(theirs)) {
      const b = isPlainObject(base) ? base : {};
      const out = {};
      const keys = {};
      Object.keys(mine).concat(Object.keys(theirs), Object.keys(b)).forEach(function (k) { keys[k] = true; });
      for (const k of Object.keys(keys)) {
        const v = merge3(b[k], mine[k], theirs[k], k);
        if (v === CONFLICT) return CONFLICT;
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (isIdList(mine) && isIdList(theirs) && (base === undefined || isIdList(base))) {
      const index = function (list) {
        const map = {};
        (list || []).forEach(function (item) { map[item.id] = item; });
        return map;
      };
      const bm = index(base);
      const mm = index(mine);
      const tm = index(theirs);
      const order = [];
      const seen = {};
      const push = function (id) { if (!seen[id]) { seen[id] = true; order.push(id); } };
      mine.forEach(function (item) { if (!bm[item.id]) push(item.id); }); // 本页新增（执行记录在最前）
      theirs.forEach(function (item) { push(item.id); });
      mine.forEach(function (item) { push(item.id); });
      const out = [];
      for (const id of order) {
        const v = merge3(bm[id], mm[id], tm[id]);
        if (v === CONFLICT) return CONFLICT;
        if (v !== undefined) out.push(v);
      }
      return out;
    }
    return CONFLICT;
  }

  function currentLocalTask(id) {
    const list = tasksGetter ? tasksGetter() : [];
    return (list || []).find(function (t) { return t && t.id === id; }) || null;
  }

  function handleConflicts(conflicts) {
    const changedTasks = [];
    const removedTasks = [];
    const changedCols = [];
    let lost = 0;
    conflicts.forEach(function (c) {
      if (c.kind === 'task') {
        const baseText = taskSynced[c.id];
        const mine = currentLocalTask(c.id);
        taskVersions[c.id] = c.version;
        if (!c.data) {
          taskSynced[c.id] = null;
          removedTasks.push(c.id);
          if (mine) lost += 1;
          return;
        }
        taskSynced[c.id] = stableStringify(c.data);
        let next = c.data;
        if (mine && baseText) {
          const merged = merge3(JSON.parse(baseText), JSON.parse(stableStringify(mine)), c.data);
          if (merged === CONFLICT) lost += 1;
          else next = merged;
        } else if (mine) {
          lost += 1;
        }
        if (next !== c.data) tasksDirty = true; // 合并结果还要再提交
        changedTasks.push(next);
      } else if (c.kind === 'collection') {
        const baseText = colSynced[c.key];
        const mineText = cols[c.key];
        colVersions[c.key] = c.version;
        colSynced[c.key] = c.value;
        let next = c.value;
        if (mineText !== baseText && mineText !== c.value) {
          let merged = CONFLICT;
          try {
            merged = merge3(JSON.parse(baseText), JSON.parse(mineText), JSON.parse(c.value));
          } catch (err) {
            merged = CONFLICT; // 非 JSON 文本（如主题、背景图）：以服务端为准
          }
          if (merged === CONFLICT) {
            lost += 1;
          } else {
            next = JSON.stringify(merged);
            if (next !== c.value) dirtyCols.add(c.key);
          }
        }
        cols[c.key] = next;
        changedCols.push(c.key);
      }
    });
    emit('remote', { tasks: changedTasks, removedTasks: removedTasks, collections: changedCols, order: null });
    if (lost) emit('conflict', { count: lost });
  }

  // ---- 拉取其他页面 / 后台的改动 ----

  function schedulePoll(delay) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, typeof delay === 'number' ? delay : 3000);
  }

  async function poll() {
    pollTimer = null;
    if (polling || !ready) { schedulePoll(); return; }
    polling = true;
    try {
      await flushNow(false);
      const res = await request('GET', '/api/state/changes?since=' + revision);
      if (res.status !== 200 || !res.data || !res.data.ok) throw new Error('HTTP ' + res.status);
      setOnline(true);
      applyChanges(res.data);
    } catch (err) {
      setOnline(false, (err && err.message) || '本地服务未响应');
    } finally {
      polling = false;
      schedulePoll(document.visibilityState === 'visible' ? 3000 : 10000);
    }
  }

  function applyChanges(data) {
    const changedTasks = [];
    const removedTasks = [];
    const changedCols = [];
    (data.tasks || []).forEach(function (entry) {
      const id = entry.data && entry.data.id;
      if (!id || (taskVersions[id] || 0) >= entry.version) return; // 自己刚提交的回声
      taskVersions[id] = entry.version;
      taskSynced[id] = stableStringify(entry.data);
      changedTasks.push(entry.data);
    });
    (data.removedTasks || []).forEach(function (entry) {
      if ((taskVersions[entry.id] || 0) >= entry.version) return;
      taskVersions[entry.id] = entry.version;
      taskSynced[entry.id] = null;
      removedTasks.push(entry.id);
    });
    Object.keys(data.collections || {}).forEach(function (key) {
      const entry = data.collections[key];
      if ((colVersions[key] || 0) >= entry.version) return;
      colVersions[key] = entry.version;
      colSynced[key] = entry.value;
      cols[key] = entry.value;
      changedCols.push(key);
    });
    if (Array.isArray(data.taskOrder)) {
      serverTaskOrder = data.taskOrder;
      syncedOrderSig = data.taskOrder.join('|');
    }
    revision = Math.max(revision, Number(data.revision || 0));
    if (changedTasks.length || removedTasks.length || changedCols.length) {
      emit('remote', {
        tasks: changedTasks,
        removedTasks: removedTasks,
        collections: changedCols,
        order: Array.isArray(data.taskOrder) ? data.taskOrder : null,
      });
    }
  }

  Workbench.stateSync = {
    get ready() { return ready; },
    get online() { return online; },
    init: init,
    getItem: getItem,
    setItem: setItem,
    removeItem: removeItem,
    saveTasks: saveTasks,
    bindTasks: bindTasks,
    flush: function () { return flushNow(false); },
    pollNow: function () { schedulePoll(0); },
    on: function (kind, fn) { if (listeners[kind]) listeners[kind].push(fn); },
    stableStringify: stableStringify,
    _merge3: function (base, mine, theirs) {
      const v = merge3(base, mine, theirs);
      return v === CONFLICT ? { conflict: true } : { value: v };
    },
  };
})(window);

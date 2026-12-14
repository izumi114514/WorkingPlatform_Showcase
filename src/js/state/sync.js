(function (global) {
  'use strict';

  // 工作台数据统一保存在本地服务，每个账号一份数据库（管理员是 workspaces/.runtime/workbench.db，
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
  let tasksDirty = false; // 普通改动检查整份列表的差异
  const dirtyTaskIds = new Set(); // 撤销和补存只需检查指定记录
  const taskRemovals = new Set(); // 必须明确登记删除意图，列表缺项本身不能删除数据库记录
  const taskSynced = {};    // id -> 服务端已确认内容（规范化 JSON）
  const taskVersions = {};  // id -> 服务端版本
  let serverTaskOrder = []; // 服务端已知顺序
  let syncedOrderSig = '';
  let flushTimer = null;
  let flushing = null;
  let pollTimer = null;
  let polling = false;
  let pulling = null;
  const listeners = { remote: [], conflict: [], status: [], collectionsSettled: [] };
  let sendingCols = {};
  let online = true;

  const { stableStringify, merge3, CONFLICT } = Workbench.stateMerge;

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
    let migrationSettled = true;
    if (legacy && (!snap.initialized || legacy.tasks.length)) {
      // 首次使用新版本：把这台浏览器里的旧数据搬到本地服务（浏览器里的旧数据保留不删，作为备份）。
      // 是否导入由服务端决定：只导入第一个带着任务数据的浏览器。
      const imported = await request('POST', '/api/state/import', legacy);
      if (imported.status !== 200 || !imported.data || !imported.data.ok) {
        throw new Error('旧数据迁移失败');
      }
      snap = imported.data;
      // 普通账号不能导入旧数据，这时不能记成「已迁移」，否则管理员之后登录就不会再发起迁移
      migrationSettled = Boolean(imported.data.imported || imported.data.alreadyImported);
      if (imported.data.alreadyImported && legacy.tasks.length) {
        console.warn('本地服务已导入过其他浏览器的数据，这个浏览器里的旧数据未导入（仍保留在浏览器中）。');
      }
    }
    if (!migrated && migrationSettled) {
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

  // 内存值包含尚未提交的修改。展示保存状态时要区分服务端已确认的值和正在送出的版本。
  function getCollectionReceipt(key) {
    return { confirmed: colSynced[key], sending: sendingCols[key], online: online };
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

  function saveTasks(ids) {
    if (ids) ids.forEach(function (id) { dirtyTaskIds.add(id); });
    else tasksDirty = true;
    scheduleFlush();
  }

  function requestTaskRemoval(id) {
    taskRemovals.add(id);
    saveTasks([id]);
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
    const localTasks = (tasksDirty || dirtyTaskIds.size) && tasksGetter ? tasksGetter() : null;
    if (Array.isArray(localTasks)) {
      const seen = {};
      const ids = [];
      localTasks.forEach(function (task) {
        if (!task || !task.id || seen[task.id]) return;
        seen[task.id] = true;
        ids.push(task.id);
        if (!tasksDirty && !dirtyTaskIds.has(task.id)) return;
        const text = stableStringify(task);
        if (text === taskSynced[task.id]) return;
        batch.tasks.push({ id: task.id, data: JSON.parse(text), baseVersion: taskVersions[task.id] || 0 });
        batch.sent.tasks[task.id] = text;
      });
      taskRemovals.forEach(function (id) {
        if (seen[id] || !taskSynced[id]) {
          taskRemovals.delete(id);
          return;
        }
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

  // 返回 true 表示调用时的改动都已写入数据库；冲突或失败返回 false，改动留着稍后自动重交
  function flushNow(isUnload) {
    if (!ready) return Promise.resolve(false);
    if (flushing) {
      return flushing.then(function () { return flushNow(isUnload); });
    }
    const batch = buildBatch();
    const retry = function () {
      Object.keys(batch.sent.cols).forEach(function (key) { dirtyCols.add(key); });
      Object.keys(batch.sent.tasks).forEach(function (id) { dirtyTaskIds.add(id); });
      if (batch.sent.order !== null && !batch.tasks.length) tasksDirty = true;
    };
    dirtyCols.clear();
    dirtyTaskIds.clear();
    tasksDirty = false;
    if (!batch.collections.length && !batch.tasks.length && batch.taskOrder === undefined) {
      return Promise.resolve(true);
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
      return Promise.resolve(false);
    }
    sendingCols = batch.sent.cols;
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
            if (batch.sent.tasks[id] === null) taskRemovals.delete(id);
          });
          if (batch.sent.order !== null) syncedOrderSig = batch.sent.order;
          return true;
        }
        if (res.status === 409 && res.data && Array.isArray(res.data.conflicts)) {
          // 其余没冲突的改动还在，重新提交
          retry();
          mergeIncoming(res.data.conflicts, null);
          scheduleFlush(50);
          return false;
        }
        throw new Error((res.data && res.data.error && res.data.error.message) || ('HTTP ' + res.status));
      })
      .catch(function (err) {
        // 服务不可达：保留改动，稍后重试
        retry();
        setOnline(false, (err && err.message) || '本地服务未响应');
        scheduleFlush(3000);
        return false;
      })
      .finally(function () {
        flushing = null;
        sendingCols = {};
        if (batch.collections.length) emit('collectionsSettled', Object.keys(batch.sent.cols));
      });
    return flushing;
  }

  // 后面的动作依赖「已经存好」时用这个（启动后台任务、备份、退出）：没存上就抛错，不要继续往下做。
  // 冲突时合并后马上重交；同一处改动以先保存的为准，所以调用方还要确认自己需要的记录仍在。
  async function ensureSaved() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (await flushNow(false)) return;
    }
    throw new Error('最近的改动还没有保存到本地服务，请确认' + Workbench.host.service + '仍在运行，稍后重试。');
  }

  // 409 和轮询都可能遇到未提交的本地编辑。先用旧基线合并，再推进版本。
  let conflictVersion = 0;

  function mergeIncoming(records, order) {
    const changedTasks = [];
    const removedTasks = [];
    const changedCols = [];
    const local = (tasksDirty || dirtyTaskIds.size) && tasksGetter
      ? new Map(tasksGetter().map(function (task) { return [task.id, task]; })) : null;
    let lost = 0;
    records.forEach(function (c) {
      if (c.kind === 'task') {
        if ((taskVersions[c.id] || 0) >= c.version) return;
        const baseText = taskSynced[c.id];
        const mine = local && (tasksDirty || dirtyTaskIds.has(c.id)) && local.get(c.id);
        const mineText = mine ? stableStringify(mine) : null;
        const edited = mine ? mineText !== baseText : taskRemovals.has(c.id);
        taskRemovals.delete(c.id);
        taskVersions[c.id] = c.version;
        if (!c.data) {
          taskSynced[c.id] = null;
          removedTasks.push(c.id);
          if (edited && mine) lost += 1;
          return;
        }
        taskSynced[c.id] = stableStringify(c.data);
        let next = c.data;
        if (edited && mine && baseText) {
          const merged = merge3(JSON.parse(baseText), JSON.parse(mineText), c.data);
          if (merged === CONFLICT) lost += 1;
          else next = merged;
        } else if (edited && mineText !== taskSynced[c.id]) {
          lost += 1;
        }
        if (next !== c.data) dirtyTaskIds.add(c.id); // 合并结果还要再提交
        changedTasks.push(next);
      } else if (c.kind === 'collection') {
        if ((colVersions[c.key] || 0) >= c.version) return;
        const baseText = colSynced[c.key];
        const mineText = cols[c.key];
        colVersions[c.key] = c.version;
        colSynced[c.key] = c.value;
        let next = c.value;
        if (dirtyCols.has(c.key) && mineText !== baseText && mineText !== c.value) {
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
    if (changedTasks.length || removedTasks.length || changedCols.length) {
      emit('remote', { tasks: changedTasks, removedTasks: removedTasks, collections: changedCols, order: order });
    }
    if (lost) {
      conflictVersion += 1;
      emit('conflict', { count: lost });
    }
  }

  // ---- 拉取其他页面 / 后台的改动 ----

  function schedulePoll(delay) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, typeof delay === 'number' ? delay : 3000);
  }

  // 立即取回服务端最新内容。已有一次拉取在途时，等它结束后再拉一次，保证看得到调用之前的全部写入
  async function pullLatest() {
    while (pulling) await pulling.catch(function () {});
    pulling = pullOnce();
    try {
      await pulling;
    } finally {
      pulling = null;
    }
  }

  async function pullOnce() {
    await flushNow(false);
    const res = await request('GET', '/api/state/changes?since=' + revision);
    if (res.status !== 200 || !res.data || !res.data.ok) throw new Error('HTTP ' + res.status);
    // GET 在途时可能又发起了保存，先让回执更新基线，避免旧回执覆盖新版。
    while (flushing) await flushing;
    if (!tasksDirty && !dirtyTaskIds.size && !dirtyCols.size) setOnline(true);
    applyChanges(res.data);
  }

  async function poll() {
    pollTimer = null;
    if (polling || !ready) { schedulePoll(); return; }
    polling = true;
    try {
      await pullLatest();
    } catch (err) {
      setOnline(false, (err && err.message) || '本地服务未响应');
    } finally {
      polling = false;
      schedulePoll(document.visibilityState === 'visible' ? 3000 : 10000);
    }
  }

  function applyChanges(data) {
    const records = [];
    (data.tasks || []).forEach(function (entry) {
      const id = entry.data && entry.data.id;
      if (id) records.push({ kind: 'task', id: id, data: entry.data, version: entry.version });
    });
    (data.removedTasks || []).forEach(function (entry) {
      records.push({ kind: 'task', id: entry.id, data: null, version: entry.version });
    });
    Object.keys(data.collections || {}).forEach(function (key) {
      const entry = data.collections[key];
      records.push({ kind: 'collection', key: key, value: entry.value, version: entry.version });
    });
    if (Array.isArray(data.taskOrder)) {
      serverTaskOrder = data.taskOrder;
      syncedOrderSig = data.taskOrder.join('|');
    }
    mergeIncoming(records, Array.isArray(data.taskOrder) ? data.taskOrder : null);
    revision = Math.max(revision, Number(data.revision || 0));
  }

  Workbench.stateSync = {
    get ready() { return ready; },
    get online() { return online; },
    init: init,
    getItem: getItem,
    getCollectionReceipt: getCollectionReceipt,
    setItem: setItem,
    removeItem: removeItem,
    saveTasks: saveTasks,
    requestTaskRemoval: requestTaskRemoval,
    bindTasks: bindTasks,
    flush: function () { return flushNow(false); },
    ensureSaved: ensureSaved,
    get conflictVersion() { return conflictVersion; },
    pullLatest: pullLatest,
    pollNow: function () { schedulePoll(0); },
    on: function (kind, fn) { if (listeners[kind]) listeners[kind].push(fn); },
    stableStringify: stableStringify,
    _merge3: function (base, mine, theirs) {
      const v = merge3(base, mine, theirs);
      return v === CONFLICT ? { conflict: true } : { value: v };
    },
  };
})(window);

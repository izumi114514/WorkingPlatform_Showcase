(function (global) {
  'use strict';
  const Workbench = global.Workbench = global.Workbench || {};

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map(function (v) { return v === undefined ? 'null' : stableStringify(v); }).join(',') + ']';
    }
    const keys = Object.keys(value).filter(function (k) { return value[k] !== undefined; }).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + stableStringify(value[k]); }).join(',') + '}';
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

  Workbench.stateMerge = { stableStringify, merge3, CONFLICT };
})(window);

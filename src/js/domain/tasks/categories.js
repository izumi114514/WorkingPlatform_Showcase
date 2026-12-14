window.Workbench.storeModules.categories = function (state, domain) {
  'use strict';
  const { TASKS_KEY, CATEGORIES_KEY, CATEGORY_COLORS, BUILTIN_CATEGORIES } = domain.constants;

  function createSeedCategories() {
    const now = Date.now();
    return [
      { id: 'cat_product', name: '产品规划', color: '#4f46e5', createdAt: now - 1000 * 60 * 200 },
      { id: 'cat_dev', name: '技术开发', color: '#0284c7', createdAt: now - 1000 * 60 * 195 },
      { id: 'cat_research', name: '调研分析', color: '#7c3aed', createdAt: now - 1000 * 60 * 190 },
      { id: 'cat_daily', name: '日常事务', color: '#059669', createdAt: now - 1000 * 60 * 185 },
      { id: 'cat_remotion', name: '动效视频', color: '#d97706', builtin: true, createdAt: now - 1000 * 60 * 180 },
      { id: 'cat_info_research', name: '信息搜集与调研', color: '#d97706', builtin: true, createdAt: now - 1000 * 60 * 175 },
    ];
  }

  function createSeedTasks() {
    return [];
  }

  function ensureBuiltinCategories() {
    let dirty = false;
    BUILTIN_CATEGORIES.forEach(function (b) {
      // 兼容用户已手动创建的同名类别：按 ID 或名称匹配并原地升级为内置，不重复新建、不破坏已有任务引用
      const found = state.categories.find(function (c) { return c && (c.id === b.id || c.name === b.name); });
      if (!found) {
        state.categories.push(Object.assign({}, b, { builtin: true, createdAt: Date.now() }));
        dirty = true;
      } else {
        if (found.builtin !== true) {
          found.builtin = true;
          dirty = true;
        }
        if (!found.name) {
          found.name = b.name;
          dirty = true;
        }
        if (!found.color) {
          found.color = b.color;
          dirty = true;
        }
      }
    });
    if (dirty) {
      domain.storage.writeStorage(CATEGORIES_KEY, state.categories);
    }
  }

  // -------------------- 任务类别 CRUD --------------------

  function getCategories() {
    return domain.storage.cloneList(state.categories);
  }

  function getCategoryById(id) {
    const found = state.categories.find(function (c) { return c.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createCategory(payload) {
    const name = (payload.name || '').trim();
    if (!name) return { error: '请输入任务类别名称' };

    const dup = state.categories.some(function (c) {
      return c.name.toLowerCase() === name.toLowerCase();
    });
    if (dup) return { error: '该任务类别已存在' };

    const color = (payload.color || CATEGORY_COLORS[state.categories.length % CATEGORY_COLORS.length].hex).trim();
    const cat = {
      id: domain.storage.generateId('cat'),
      name: name,
      color: color,
      createdAt: Date.now(),
    };

    domain.undo.trackUndo(CATEGORIES_KEY, null, cat);
    state.categories.push(cat);
    domain.storage.writeStorage(CATEGORIES_KEY, state.categories);
    return { data: JSON.parse(JSON.stringify(cat)) };
  }

  function isBuiltinCategory(id) {
    const found = state.categories.find(function (c) { return c && c.id === id; });
    return Boolean(found && found.builtin);
  }

  function deleteCategory(id) {
    const index = state.categories.findIndex(function (c) { return c.id === id; });
    if (index === -1) return null;
    if (state.categories[index].builtin) return null; // 系统内置类别不可删除

    domain.undo.trackUndo(CATEGORIES_KEY, state.categories[index], null, index);
    const removed = state.categories.splice(index, 1)[0];

    state.tasks.forEach(function (t) {
      if (t.categoryId === id) {
        domain.undo.trackUndo(TASKS_KEY, t);
        t.categoryId = null;
      }
    });

    domain.storage.writeStorage(CATEGORIES_KEY, state.categories);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return removed;
  }

  return {
    createSeedCategories, createSeedTasks, ensureBuiltinCategories, getCategories,
    getCategoryById, createCategory, isBuiltinCategory, deleteCategory
  };
};

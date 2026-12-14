window.Workbench.storeModules.projects = function (state, domain) {
  'use strict';

  const PROJECTS_KEY = 'workbench_projects_v1';
  const PROJECT_NAME_MAX = 60;

  // -------------------- 项目库目录清单 --------------------
  // 只保存项目名称与本机目录路径，不在用户的项目目录里写任何 json 或记录文件。
  function normalizeProjectPathKey(rawPath) {
    return String(rawPath || '').trim().replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  }

  function normalizeProject(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
    const path = typeof raw.path === 'string' ? raw.path.trim() : '';
    if (!id || !path) return null;
    const fallbackName = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '未命名项目';
    const name = String(raw.name || fallbackName).trim().slice(0, PROJECT_NAME_MAX) || fallbackName;
    return {
      id: id,
      name: name,
      path: path,
      createdAt: Number(raw.createdAt) || Date.now(),
    };
  }

  function getProjects() {
    try {
      const raw = domain.storage.storage().getItem(PROJECTS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return (Array.isArray(list) ? list : []).map(normalizeProject).filter(Boolean);
    } catch (err) {
      return [];
    }
  }

  function upsertProject(name, path) {
    const cleanPath = String(path || '').trim();
    if (!cleanPath) return null;
    const fallbackName = cleanPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '未命名项目';
    const cleanName = String(name || fallbackName).trim().slice(0, PROJECT_NAME_MAX) || fallbackName;
    const key = normalizeProjectPathKey(cleanPath);
    const list = getProjects();
    const existing = list.find(function (item) { return normalizeProjectPathKey(item.path) === key; });
    if (existing) {
      existing.name = cleanName;
      existing.path = cleanPath;
      domain.storage.writeStorage(PROJECTS_KEY, list);
      return Object.assign({}, existing);
    }
    const created = {
      id: domain.storage.generateId('proj'),
      name: cleanName,
      path: cleanPath,
      createdAt: Date.now(),
    };
    list.unshift(created);
    domain.storage.writeStorage(PROJECTS_KEY, list);
    return Object.assign({}, created);
  }

  function renameProject(id, name) {
    const cleanName = String(name || '').trim().slice(0, PROJECT_NAME_MAX);
    if (!cleanName) return null;
    const list = getProjects();
    const target = list.find(function (item) { return item.id === id; });
    if (!target) return null;
    target.name = cleanName;
    domain.storage.writeStorage(PROJECTS_KEY, list);
    return Object.assign({}, target);
  }

  function removeProject(id) {
    const list = getProjects();
    const index = list.findIndex(function (item) { return item.id === id; });
    if (index < 0) return null;
    const removed = list.splice(index, 1)[0];
    domain.storage.writeStorage(PROJECTS_KEY, list);
    return removed;
  }

  return {
    getProjects, upsertProject, renameProject, removeProject
  };
};

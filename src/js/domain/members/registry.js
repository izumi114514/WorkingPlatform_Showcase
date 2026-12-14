window.Workbench.storeModules.registry = function (state, domain) {
  'use strict';
  const { MEMBERS_KEY, MEMBER_ID_REGISTRY_KEY, EMPLOYEE_ID_MIN, EMPLOYEE_ID_MAX, MEMBER_RANKS } = domain.constants;

  function sanitizeDirSegment(str, fallback) {
    const cleaned = String(str || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/^[._]+|[._]+$/g, '');
    return (cleaned && cleaned !== '.' && cleaned !== '..') ? cleaned.slice(0, 42) : (fallback || 'member');
  }

  function formatEmployeeId(num) {
    const n = parseInt(num, 10);
    if (!Number.isFinite(n) || n < EMPLOYEE_ID_MIN || n > EMPLOYEE_ID_MAX) return '';
    return String(n).padStart(4, '0');
  }

  function normalizeEmployeeId(raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    const cleaned = String(raw).trim().replace(/^#/, '');
    if (!/^\d{1,4}$/.test(cleaned)) return '';
    return formatEmployeeId(parseInt(cleaned, 10));
  }

  function isEmployeeIdTaken(empId, excludeMemberId) {
    const norm = normalizeEmployeeId(empId);
    if (!norm) return true;
    const rec = state.memberIdRegistry && state.memberIdRegistry.records ? state.memberIdRegistry.records[norm] : null;
    if (rec && (!excludeMemberId || rec.memberId !== excludeMemberId)) {
      return true;
    }
    return state.members.some(function (m) {
      return m && m.employeeId === norm && (!excludeMemberId || m.id !== excludeMemberId);
    });
  }

  function peekNextEmployeeId() {
    const start = Math.max(EMPLOYEE_ID_MIN, parseInt(state.memberIdRegistry.nextId, 10) || 0);
    for (let n = start; n <= EMPLOYEE_ID_MAX; n += 1) {
      const candidate = formatEmployeeId(n);
      if (!isEmployeeIdTaken(candidate)) return candidate;
    }
    for (let n = EMPLOYEE_ID_MIN; n < start; n += 1) {
      const candidate = formatEmployeeId(n);
      if (!isEmployeeIdTaken(candidate)) return candidate;
    }
    return '';
  }

  function allocateEmployeeId(preferredId, excludeMemberId) {
    const pref = normalizeEmployeeId(preferredId);
    if (pref && !isEmployeeIdTaken(pref, excludeMemberId)) {
      const n = parseInt(pref, 10);
      state.memberIdRegistry.nextId = Math.max(parseInt(state.memberIdRegistry.nextId, 10) || 0, n + 1);
      return pref;
    }
    const nextStr = peekNextEmployeeId();
    if (!nextStr) return '';
    const n = parseInt(nextStr, 10);
    state.memberIdRegistry.nextId = Math.max(parseInt(state.memberIdRegistry.nextId, 10) || 0, n + 1);
    return nextStr;
  }

  function upsertMemberIdRecord(member, statusOverride) {
    if (!member) return;
    const empId = normalizeEmployeeId(member.employeeId);
    if (!empId) return;
    if (!state.memberIdRegistry || typeof state.memberIdRegistry !== 'object') {
      state.memberIdRegistry = { nextId: 0, records: {} };
    }
    if (!state.memberIdRegistry.records || typeof state.memberIdRegistry.records !== 'object') {
      state.memberIdRegistry.records = {};
    }
    const prev = state.memberIdRegistry.records[empId];
    const now = Date.now();
    const history = Array.isArray(prev && prev.nameHistory) ? prev.nameHistory.slice() : [];
    const curName = String(member.name || '').trim();
    if (curName && history.indexOf(curName) === -1) {
      history.push(curName);
    }
    const nextStatus = statusOverride || (prev && prev.status) || 'active';
    state.memberIdRegistry.records[empId] = {
      employeeId: empId,
      memberId: member.id || (prev && prev.memberId) || '',
      name: curName || (prev && prev.name) || '',
      nameHistory: history,
      type: member.type === 'ai' ? 'ai' : 'human',
      rank: MEMBER_RANKS[member.rank] ? member.rank : domain.members.inferMemberRank(member),
      workspaceDir: member.workspaceDir || (prev && prev.workspaceDir) || '',
      status: nextStatus === 'deleted' ? 'deleted' : 'active',
      createdAt: member.createdAt || (prev && prev.createdAt) || now,
      updatedAt: now,
      deletedAt: nextStatus === 'deleted' ? ((prev && prev.deletedAt) || now) : null,
    };
    const num = parseInt(empId, 10);
    if (Number.isFinite(num)) {
      state.memberIdRegistry.nextId = Math.max(parseInt(state.memberIdRegistry.nextId, 10) || 0, num + 1);
    }
    domain.storage.writeStorage(MEMBER_ID_REGISTRY_KEY, state.memberIdRegistry);
  }

  function ensureMemberEmployeeIds() {
    let membersMutated = false;
    // 先把已有合法 employeeId 的成员登记进永久编号簿
    state.members.forEach(function (m) {
      const existing = normalizeEmployeeId(m.employeeId);
      if (existing) {
        if (m.employeeId !== existing) {
          m.employeeId = existing;
          membersMutated = true;
        }
        upsertMemberIdRecord(m, 'active');
      }
    });

    // 为尚未分配编号的旧档案按创建时间顺序分配永久 4 位编号（member_owner 优先 0000）
    const unassigned = state.members
      .filter(function (m) { return !normalizeEmployeeId(m.employeeId); })
      .sort(function (a, b) {
        if (a.id === 'member_owner') return -1;
        if (b.id === 'member_owner') return 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

    unassigned.forEach(function (m) {
      const preferred = m.id === 'member_owner' ? '0000' : '';
      const assigned = allocateEmployeeId(preferred, m.id);
      if (assigned) {
        m.employeeId = assigned;
        upsertMemberIdRecord(m, 'active');
        membersMutated = true;
      }
    });

    if (membersMutated) {
      domain.storage.writeStorage(MEMBERS_KEY, state.members);
    }
    domain.storage.writeStorage(MEMBER_ID_REGISTRY_KEY, state.memberIdRegistry);
  }

  function getMemberIdRegistry() {
    return JSON.parse(JSON.stringify(state.memberIdRegistry || { nextId: 0, records: {} }));
  }

  function findMemberRecordByEmployeeId(empId) {
    const norm = normalizeEmployeeId(empId);
    if (!norm) return null;
    const rec = state.memberIdRegistry && state.memberIdRegistry.records ? state.memberIdRegistry.records[norm] : null;
    return rec ? JSON.parse(JSON.stringify(rec)) : null;
  }

  function mergeExternalMemberIdRegistry(diskRegistry) {
    if (!diskRegistry || typeof diskRegistry !== 'object') return false;
    let changed = false;
    const diskNext = parseInt(diskRegistry.nextId, 10);
    if (Number.isFinite(diskNext) && diskNext > (parseInt(state.memberIdRegistry.nextId, 10) || 0)) {
      state.memberIdRegistry.nextId = Math.min(EMPLOYEE_ID_MAX + 1, diskNext);
      changed = true;
    }
    const diskRecs = diskRegistry.records && typeof diskRegistry.records === 'object' ? diskRegistry.records : {};
    Object.keys(diskRecs).forEach(function (k) {
      const norm = normalizeEmployeeId(k);
      if (!norm) return;
      const dRec = diskRecs[k];
      if (!dRec || typeof dRec !== 'object') return;
      if (!state.memberIdRegistry.records[norm]) {
        state.memberIdRegistry.records[norm] = Object.assign({}, dRec, { employeeId: norm });
        const num = parseInt(norm, 10);
        state.memberIdRegistry.nextId = Math.max(parseInt(state.memberIdRegistry.nextId, 10) || 0, num + 1);
        changed = true;
      }
    });
    if (changed) {
      domain.storage.writeStorage(MEMBER_ID_REGISTRY_KEY, state.memberIdRegistry);
    }
    return changed;
  }

  function buildWorkspaceDir(name, id, employeeId) {
    const namePart = sanitizeDirSegment(name, 'member');
    const empId = normalizeEmployeeId(employeeId);
    if (empId) {
      return empId + '_' + namePart;
    }
    const rawId = String(id || '').replace(/^member_/, '');
    const suffix = sanitizeDirSegment(rawId, '').slice(0, 12);
    return suffix ? (namePart + '_' + suffix) : namePart;
  }

  return {
    sanitizeDirSegment, normalizeEmployeeId, peekNextEmployeeId, allocateEmployeeId,
    upsertMemberIdRecord, ensureMemberEmployeeIds, getMemberIdRegistry,
    findMemberRecordByEmployeeId, mergeExternalMemberIdRegistry, buildWorkspaceDir
  };
};

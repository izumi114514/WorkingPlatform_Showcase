window.Workbench.storeModules.members = function (state, domain) {
  'use strict';
  const { TASKS_KEY, TASK_TEMPLATES_KEY, MEMBERS_KEY, MEMBER_GROUPS_KEY, MEMBER_GROUP_NAME_MAX,
    MEMBER_OUTPUTS_KEY, STATUS, AVATAR_COLORS, MEMBER_RANKS, PERMISSION_LEVELS } = domain.constants;

  function inferMemberRank(m) {
    if (m && MEMBER_RANKS[m.rank]) {
      return m.rank;
    }
    if (m && m.id === 'member_owner') {
      return 'manager';
    }
    const oldRole = String((m && m.role) || '').trim();
    if (/主管|负责人|总监|经理|manager|lead|director/i.test(oldRole)) {
      return 'manager';
    }
    return 'specialist';
  }

  function getOwnerMember() {
    return (
      state.members.find(function (m) { return m.id === 'member_owner'; }) ||
      state.members.find(function (m) { return m.type === 'human'; }) ||
      null
    );
  }

  function createSeedMembers() {
    const now = Date.now();
    const pool = domain.providers.getEnabledModels();
    const firstModel = pool[0] || null;
    return [
      {
        id: 'member_owner',
        employeeId: '0000',
        name: '我',
        rank: 'manager',
        role: MEMBER_RANKS.manager.label,
        type: 'human',
        bio: '统筹工作台事项拆解、进度推进与最终验收。',
        defaultModel: null,
        permissionLevel: null,
        publishPermission: null,
        systemPrompt: '',
        avatarColor: '#4f46e5',
        avatarImage: '',
        workspaceDir: domain.registry.buildWorkspaceDir('我', 'member_owner', '0000'),
        createdAt: now - 1000 * 60 * 180,
        updatedAt: now - 1000 * 60 * 180,
      },
      {
        id: 'member_ai_fast',
        employeeId: '0001',
        name: 'AI 速记助手',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长快速提炼要点、列清单、改写文本与日常轻量处理。',
        defaultModel: firstModel,
        permissionLevel: 'full_in_sandbox',
        publishPermission: 'auto_create',
        systemPrompt: '你是高效的 AI 速记助手。请用简洁清晰的中文输出核心要点、可执行步骤和注意事项，避免冗长客套。',
        avatarColor: '#10b981',
        avatarImage: '',
        workspaceDir: domain.registry.buildWorkspaceDir('AI 速记助手', 'member_ai_fast', '0001'),
        createdAt: now - 1000 * 60 * 170,
        updatedAt: now - 1000 * 60 * 170,
      },
      {
        id: 'member_ai_research',
        employeeId: '0002',
        name: 'AI 调研专员',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长资料结构化分析、竞品对比、产品文档与工作方案起草。',
        defaultModel: firstModel,
        permissionLevel: 'ask_important',
        publishPermission: 'auto_create',
        systemPrompt: '你是严谨的 AI 调研专员。请结合任务标题和正文，产出结构清晰、论据充分、可直接落地的中文分析与方案。',
        avatarColor: '#0ea5e9',
        avatarImage: '',
        workspaceDir: domain.registry.buildWorkspaceDir('AI 调研专员', 'member_ai_research', '0002'),
        createdAt: now - 1000 * 60 * 160,
        updatedAt: now - 1000 * 60 * 160,
      },
      {
        id: 'member_ai_architect',
        employeeId: '0003',
        name: 'AI 架构师',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长复杂问题拆解、技术架构评估、风险排查与高阶决策支持。',
        defaultModel: firstModel,
        permissionLevel: 'ask_all',
        publishPermission: 'auto_create',
        systemPrompt: '你是资深的 AI 架构师与策略顾问。请深入思考任务目标与约束，给出多维度权衡、清晰架构建议和分阶段行动路线。',
        avatarColor: '#8b5cf6',
        avatarImage: '',
        workspaceDir: domain.registry.buildWorkspaceDir('AI 架构师', 'member_ai_architect', '0003'),
        createdAt: now - 1000 * 60 * 150,
        updatedAt: now - 1000 * 60 * 150,
      },
    ];
  }

  function normalizeMember(m) {
    const type = m.type === 'ai' ? 'ai' : 'human';
    const pool = domain.providers.getEnabledModels();
    let perm = null;
    let defaultModel = null;

    if (type === 'ai') {
      if (PERMISSION_LEVELS[m.permissionLevel]) {
        perm = m.permissionLevel;
      } else if (m.id === 'member_ai_fast') {
        perm = 'full_in_sandbox';
      } else if (m.id === 'member_ai_architect') {
        perm = 'ask_all';
      } else {
        perm = 'ask_important';
      }

      if (typeof m.defaultModel === 'string' && m.defaultModel.trim() && pool.indexOf(m.defaultModel.trim()) !== -1) {
        defaultModel = m.defaultModel.trim();
      }
    }

    const modelMode = type === 'ai'
      ? (m.modelMode === 'image' || m.modelMode === 'tts' || m.modelMode === 'local_tts' || m.modelMode === 'cloud_tts' || m.modelMode === 'video'
        ? m.modelMode
        : (m.isImageModel ? 'image' : 'text'))
      : 'text';
    const ttsVoice = (type === 'ai' && typeof m.ttsVoice === 'string' && m.ttsVoice.trim())
      ? m.ttsVoice.trim()
      : 'Kore';
    const videoSize = (type === 'ai' && typeof m.videoSize === 'string' && m.videoSize.trim())
      ? m.videoSize.trim()
      : '1280*720';
    const parsedDur = parseInt(m.videoDuration, 10);
    const videoDuration = (type === 'ai' && Number.isFinite(parsedDur) && parsedDur >= 2 && parsedDur <= 15)
      ? parsedDur
      : 5;

    const rank = inferMemberRank(m);
    const publishPermission = type === 'ai' ? domain.permissions.normalizePublishPermission(m.publishPermission) : null;

    const empId = domain.registry.normalizeEmployeeId(m.employeeId);
    const cleaned = Object.assign({}, m, {
      employeeId: empId,
      type: type,
      rank: rank,
      role: MEMBER_RANKS[rank].label,
      defaultModel: defaultModel,
      reasoningEffort: type === 'ai' ? domain.reasoning.normalizeReasoningEffort(m.reasoningEffort) : '',
      modelMode: modelMode,
      isImageModel: modelMode === 'image',
      ttsVoice: ttsVoice,
      videoSize: videoSize,
      videoDuration: videoDuration,
      permissionLevel: perm,
      publishPermission: publishPermission,
      managerApprovalPermission: type === 'ai' ? domain.permissions.normalizeManagerApproval(m.managerApprovalPermission) : null,
      avatarImage: typeof m.avatarImage === 'string' ? m.avatarImage : '',
      workspaceDir: typeof m.workspaceDir === 'string' && m.workspaceDir.trim()
        ? domain.registry.sanitizeDirSegment(m.workspaceDir, domain.registry.buildWorkspaceDir(m.name, m.id, empId))
        : domain.registry.buildWorkspaceDir(m.name, m.id, empId),
    });
    delete cleaned.defaultModelTier;
    return cleaned;
  }

  // -------------------- 人员档案 CRUD --------------------

  function getMembers() {
    return domain.storage.cloneList(state.members);
  }

  // -------------------- 人员分类与排序 --------------------

  function normalizeMemberGroup(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim().slice(0, MEMBER_GROUP_NAME_MAX);
    if (!name || typeof raw.id !== 'string' || !raw.id) return null;
    return { id: raw.id, name: name, createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : Date.now() };
  }

  function getMemberGroups() {
    return domain.storage.cloneList(state.memberGroups);
  }

  // 人员所在分类：分类已被删除或从未分过类，都算「未分组」（null）
  function getMemberGroupId(member) {
    const gid = member && member.groupId;
    return gid && state.memberGroups.some(function (g) { return g.id === gid; }) ? gid : null;
  }

  // 人员显示顺序：按排序号，相同时按创建时间
  function compareMemberOrder(a, b) {
    const sa = Number.isFinite(a.sortOrder) ? a.sortOrder : Infinity;
    const sb = Number.isFinite(b.sortOrder) ? b.sortOrder : Infinity;
    if (sa !== sb) return sa - sb;
    return (a.createdAt || 0) - (b.createdAt || 0);
  }

  function checkMemberGroupName(name, exceptId) {
    const clean = String(name || '').trim();
    if (!clean) return { ok: false, message: '请输入分类名称' };
    if (clean.length > MEMBER_GROUP_NAME_MAX) return { ok: false, message: '分类名称最多 ' + MEMBER_GROUP_NAME_MAX + ' 个字' };
    if (clean === '全部人员' || clean === '未分组') return { ok: false, message: '「' + clean + '」是固定分类，请换个名称' };
    if (state.memberGroups.some(function (g) { return g.id !== exceptId && g.name === clean; })) {
      return { ok: false, message: '已有同名分类「' + clean + '」' };
    }
    return { ok: true, name: clean };
  }

  function createMemberGroup(name) {
    const check = checkMemberGroupName(name, null);
    if (!check.ok) return check;
    const group = { id: domain.storage.generateId('mgrp'), name: check.name, createdAt: Date.now() };
    state.memberGroups.push(group);
    domain.storage.writeStorage(MEMBER_GROUPS_KEY, state.memberGroups);
    return { ok: true, group: Object.assign({}, group) };
  }

  function renameMemberGroup(id, name) {
    const group = state.memberGroups.find(function (g) { return g.id === id; });
    if (!group) return { ok: false, message: '分类不存在，可能已被删除' };
    const check = checkMemberGroupName(name, id);
    if (!check.ok) return check;
    group.name = check.name;
    domain.storage.writeStorage(MEMBER_GROUPS_KEY, state.memberGroups);
    return { ok: true, group: Object.assign({}, group) };
  }

  // 删除分类只删分类本身，里面的人员移到「未分组」，不会删除人员档案
  function deleteMemberGroup(id) {
    const index = state.memberGroups.findIndex(function (g) { return g.id === id; });
    if (index === -1) return { ok: false, message: '分类不存在，可能已被删除' };
    const removed = state.memberGroups.splice(index, 1)[0];
    let moved = 0;
    state.members.forEach(function (m) {
      if (m.groupId === id) {
        m.groupId = null;
        moved += 1;
      }
    });
    domain.storage.writeStorage(MEMBER_GROUPS_KEY, state.memberGroups);
    if (moved) domain.storage.writeStorage(MEMBERS_KEY, state.members);
    return { ok: true, group: Object.assign({}, removed), movedCount: moved };
  }

  // 调整分类顺序：把 id 排到 beforeId 前面；beforeId 为空或找不到时排到最后（「未分组」始终在最后，不参与排序）
  function reorderMemberGroup(id, beforeId) {
    const index = state.memberGroups.findIndex(function (g) { return g.id === id; });
    if (index === -1) return null;
    const moving = state.memberGroups.splice(index, 1)[0];
    let to = beforeId && beforeId !== id ? state.memberGroups.findIndex(function (g) { return g.id === beforeId; }) : -1;
    if (to === -1) to = state.memberGroups.length;
    state.memberGroups.splice(to, 0, moving);
    domain.storage.writeStorage(MEMBER_GROUPS_KEY, state.memberGroups);
    return getMemberGroups();
  }

  // 把人员放到某个分类（groupId 为 null 表示未分组）：排在 beforeMemberId 前面；
  // 不给或找不到 beforeMemberId 时，排在该分类最后。之后重排所有人员的排序号。
  function placeMember(memberId, groupId, beforeMemberId) {
    const target = state.members.find(function (m) { return m.id === memberId; });
    if (!target) return null;
    const gid = groupId && state.memberGroups.some(function (g) { return g.id === groupId; }) ? groupId : null;
    const ordered = state.members.slice().sort(compareMemberOrder).filter(function (m) { return m !== target; });
    let index = beforeMemberId && beforeMemberId !== memberId
      ? ordered.findIndex(function (m) { return m.id === beforeMemberId; })
      : -1;
    if (index === -1) {
      let last = -1;
      ordered.forEach(function (m, i) { if (getMemberGroupId(m) === gid) last = i; });
      index = last === -1 ? ordered.length : last + 1;
    }
    ordered.splice(index, 0, target);
    target.groupId = gid;
    ordered.forEach(function (m, i) { m.sortOrder = i; });
    domain.storage.writeStorage(MEMBERS_KEY, state.members);
    return JSON.parse(JSON.stringify(target));
  }

  function getMemberById(id) {
    const found = state.members.find(function (m) { return m.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createMember(payload) {
    const name = (payload.name || '').trim();
    if (!name) return null;

    const now = Date.now();
    const type = payload.type === 'ai' ? 'ai' : 'human';
    const rank = MEMBER_RANKS[payload.rank] ? payload.rank : 'specialist';
    const role = MEMBER_RANKS[rank].label;
    const defaultModel = type === 'ai'
      ? (String(payload.defaultModel || '').trim() || null)
      : null;
    const perm = type === 'ai'
      ? (PERMISSION_LEVELS[payload.permissionLevel] ? payload.permissionLevel : 'ask_important')
      : null;
    const publishPermission = type === 'ai' ? domain.permissions.normalizePublishPermission(payload.publishPermission) : null;
    const color = AVATAR_COLORS[state.members.length % AVATAR_COLORS.length];

    const modelMode = type === 'ai'
      ? (payload.modelMode === 'image' || payload.modelMode === 'tts' || payload.modelMode === 'local_tts' || payload.modelMode === 'cloud_tts' || payload.modelMode === 'video'
        ? payload.modelMode
        : (payload.isImageModel ? 'image' : 'text'))
      : 'text';
    const ttsVoice = (type === 'ai' && typeof payload.ttsVoice === 'string' && payload.ttsVoice.trim())
      ? payload.ttsVoice.trim()
      : 'Kore';
    const videoSize = (type === 'ai' && typeof payload.videoSize === 'string' && payload.videoSize.trim())
      ? payload.videoSize.trim()
      : '1280*720';
    const parsedVideoDur = parseInt(payload.videoDuration, 10);
    const videoDuration = (type === 'ai' && Number.isFinite(parsedVideoDur) && parsedVideoDur >= 2 && parsedVideoDur <= 15)
      ? parsedVideoDur
      : 5;

    const memberId = domain.storage.generateId('member');
    const employeeId = domain.registry.allocateEmployeeId('', memberId);
    if (!employeeId) return null;

    const member = {
      id: memberId,
      employeeId: employeeId,
      name: name,
      rank: rank,
      role: role,
      type: type,
      bio: (payload.bio || '').trim(),
      defaultModel: defaultModel,
      reasoningEffort: type === 'ai' ? domain.reasoning.normalizeReasoningEffort(payload.reasoningEffort) : '',
      modelMode: modelMode,
      isImageModel: modelMode === 'image',
      ttsVoice: ttsVoice,
      videoSize: videoSize,
      videoDuration: videoDuration,
      permissionLevel: perm,
      publishPermission: publishPermission,
      managerApprovalPermission: type === 'ai' ? domain.permissions.normalizeManagerApproval(payload.managerApprovalPermission) : null,
      systemPrompt: type === 'ai' ? (payload.systemPrompt || '').trim() : '',
      avatarColor: color,
      avatarImage: typeof payload.avatarImage === 'string' ? payload.avatarImage : '',
      workspaceDir: domain.registry.buildWorkspaceDir(name, memberId, employeeId),
      groupId: payload.groupId && state.memberGroups.some(function (g) { return g.id === payload.groupId; }) ? payload.groupId : null,
      sortOrder: state.members.reduce(function (max, m) { return Number.isFinite(m.sortOrder) ? Math.max(max, m.sortOrder) : max; }, -1) + 1,
      createdAt: now,
      updatedAt: now,
    };

    domain.undo.trackUndo(MEMBERS_KEY, null, member);
    state.members.push(member);
    domain.registry.upsertMemberIdRecord(member, 'active');
    domain.storage.writeStorage(MEMBERS_KEY, state.members);
    return JSON.parse(JSON.stringify(member));
  }

  // updates 只需包含改过的字段，没传的保持原值
  function updateMember(id, updates) {
    const target = state.members.find(function (m) { return m.id === id; });
    if (!target) return null;
    const payload = Object.assign({}, target, updates);

    const name = (payload.name || '').trim();
    if (!name) return null;

    domain.undo.trackUndo(MEMBERS_KEY, target);
    // 员工永久编号一经生成即锁定，改名或修改其他信息时严禁变更
    const lockedEmpId = domain.registry.normalizeEmployeeId(target.employeeId) || domain.registry.allocateEmployeeId('', target.id);
    target.employeeId = lockedEmpId;

    const nameChanged = name !== target.name;
    const oldWorkspaceDir = target.workspaceDir || domain.registry.buildWorkspaceDir(target.name, target.id, lockedEmpId);
    const nextWorkspaceDir = nameChanged
      ? domain.registry.buildWorkspaceDir(name, target.id, lockedEmpId)
      : oldWorkspaceDir;

    const nextRank = MEMBER_RANKS[payload.rank] ? payload.rank : inferMemberRank(target);
    target.name = name;
    target.rank = nextRank;
    target.role = MEMBER_RANKS[nextRank].label;
    target.type = payload.type === 'ai' ? 'ai' : 'human';
    target.bio = (payload.bio || '').trim();
    target.defaultModel = target.type === 'ai'
      ? (String(payload.defaultModel || '').trim() || null)
      : null;
    target.reasoningEffort = target.type === 'ai'
      ? domain.reasoning.normalizeReasoningEffort(payload.reasoningEffort)
      : '';
    const nextModelMode = target.type === 'ai'
      ? (payload.modelMode === 'image' || payload.modelMode === 'tts' || payload.modelMode === 'local_tts' || payload.modelMode === 'cloud_tts' || payload.modelMode === 'video'
        ? payload.modelMode
        : (payload.isImageModel && payload.modelMode !== 'text' ? 'image' : 'text'))
      : 'text';
    target.modelMode = nextModelMode;
    target.isImageModel = nextModelMode === 'image';
    target.ttsVoice = (target.type === 'ai' && typeof payload.ttsVoice === 'string' && payload.ttsVoice.trim())
      ? payload.ttsVoice.trim()
      : (target.ttsVoice || 'Kore');
    target.videoSize = (target.type === 'ai' && typeof payload.videoSize === 'string' && payload.videoSize.trim())
      ? payload.videoSize.trim()
      : (target.videoSize || '1280*720');
    const parsedNextVideoDur = parseInt(payload.videoDuration, 10);
    target.videoDuration = (target.type === 'ai' && Number.isFinite(parsedNextVideoDur) && parsedNextVideoDur >= 2 && parsedNextVideoDur <= 15)
      ? parsedNextVideoDur
      : (Number(target.videoDuration) || 5);
    target.permissionLevel = target.type === 'ai'
      ? (PERMISSION_LEVELS[payload.permissionLevel] ? payload.permissionLevel : 'ask_important')
      : null;
    target.publishPermission = target.type === 'ai'
      ? domain.permissions.normalizePublishPermission(payload.publishPermission)
      : null;
    target.managerApprovalPermission = target.type === 'ai'
      ? domain.permissions.normalizeManagerApproval(payload.managerApprovalPermission)
      : null;
    target.systemPrompt = target.type === 'ai' ? (payload.systemPrompt || '').trim() : '';
    target.avatarImage = typeof payload.avatarImage === 'string' ? payload.avatarImage : '';
    target.workspaceDir = nextWorkspaceDir;
    target.updatedAt = Date.now();

    let tasksDirty = false;

    // 改名时同步迁移产出索引与关联任务中的工作目录引用
    if (nextWorkspaceDir !== oldWorkspaceDir) {
      if (Array.isArray(state.memberOutputs[oldWorkspaceDir])) {
        const migrated = state.memberOutputs[oldWorkspaceDir].map(function (item) {
          const cloned = JSON.parse(JSON.stringify(item));
          if (typeof cloned.relativePath === 'string') {
            cloned.relativePath = cloned.relativePath.replace(
              'workspaces/' + oldWorkspaceDir + '/',
              'workspaces/' + nextWorkspaceDir + '/'
            );
          }
          return cloned;
        });
        state.memberOutputs[nextWorkspaceDir] = migrated.concat(state.memberOutputs[nextWorkspaceDir] || []);
        delete state.memberOutputs[oldWorkspaceDir];
        domain.storage.writeStorage(MEMBER_OUTPUTS_KEY, state.memberOutputs);
      }

      state.tasks.forEach(function (t) {
        (t.inputs || []).forEach(function (input) {
          if (input.workspaceDir === oldWorkspaceDir) {
            domain.undo.trackUndo(TASKS_KEY, t);
            input.workspaceDir = nextWorkspaceDir;
            tasksDirty = true;
          }
        });
        if (t.aiResult && t.aiResult.workspaceDir === oldWorkspaceDir) {
          domain.undo.trackUndo(TASKS_KEY, t);
          t.aiResult.workspaceDir = nextWorkspaceDir;
          tasksDirty = true;
        }
        if (Array.isArray(t.executionLogs)) {
          t.executionLogs.forEach(function (log) {
            if (log.workspaceDir === oldWorkspaceDir) {
              domain.undo.trackUndo(TASKS_KEY, t);
              log.workspaceDir = nextWorkspaceDir;
              tasksDirty = true;
            }
          });
        }
      });
      let templatesDirty = false;
      state.taskTemplates.forEach(function (tpl) {
        (tpl.inputs || []).forEach(function (input) {
          if (input.workspaceDir === oldWorkspaceDir) {
            domain.undo.trackUndo(TASK_TEMPLATES_KEY, tpl);
            input.workspaceDir = nextWorkspaceDir;
            templatesDirty = true;
          }
        });
      });
      if (templatesDirty) domain.storage.writeStorage(TASK_TEMPLATES_KEY, state.taskTemplates);
    }

    if (tasksDirty) {
      domain.storage.writeStorage(TASKS_KEY, state.tasks);
    }

    domain.registry.upsertMemberIdRecord(target, 'active');
    domain.storage.writeStorage(MEMBERS_KEY, state.members);
    return JSON.parse(JSON.stringify(target));
  }

  // 删除员工前给负责人看：哪些任务会受影响
  function getMemberDeletionImpact(id) {
    const impact = { running: 0, scheduled: 0, open: 0, shared: 0 };
    state.tasks.forEach(function (t) {
      if ([STATUS.DELETED, STATUS.ARCHIVED].indexOf(t.status) !== -1) return;
      if (t.assigneeId === id) {
        const latest = (t.executionLogs || [])[0];
        if (latest && latest.status === 'running') impact.running += 1;
        else if (t.schedule && !t.cycleClosed && (t.status === STATUS.TODO || (domain.recurring.isRecurringTask(t) && t.status === STATUS.DONE))) impact.scheduled += 1;
        else if (t.status !== STATUS.DONE) impact.open += 1;
      } else if (t.status !== STATUS.DONE && ((t.qualityCheck && t.qualityCheck.memberId === id) ||
          (t.groupItems || []).some(function (step) {
            return step && step.status !== 'done' &&
              (step.assigneeId === id || (step.qualityCheck && step.qualityCheck.memberId === id));
          }))) {
        impact.shared += 1;
      }
    });
    impact.scheduled += state.taskTemplates.filter(t => t.autoRunEnabled && t.assigneeId === id).length;
    return impact;
  }

  function deleteMember(id, options) {
    const opts = options || {};
    const index = state.members.findIndex(function (m) { return m.id === id; });
    if (index === -1) return null;

    if (opts.deleteFiles) domain.undo.discardUndo();
    else domain.undo.trackUndo(MEMBERS_KEY, state.members[index], null, index);
    const removed = state.members.splice(index, 1)[0];
    // 删除后永久保留该员工编号与历史档案记录，绝不复用
    domain.registry.upsertMemberIdRecord(removed, 'deleted');

    // 解除相关任务的指派引用
    state.tasks.forEach(function (t) {
      if (t.assigneeId === id) {
        if (!opts.deleteFiles) domain.undo.trackUndo(TASKS_KEY, t);
        t.assigneeId = null;
      }
    });

    if (opts.deleteFiles && removed.workspaceDir && state.memberOutputs[removed.workspaceDir]) {
      delete state.memberOutputs[removed.workspaceDir];
      domain.storage.writeStorage(MEMBER_OUTPUTS_KEY, state.memberOutputs);
    }

    domain.storage.writeStorage(MEMBERS_KEY, state.members);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    return removed;
  }

  function getMemberOutputs(workspaceDir) {
    if (!workspaceDir || !Array.isArray(state.memberOutputs[workspaceDir])) {
      return [];
    }
    return domain.storage.cloneList(state.memberOutputs[workspaceDir]);
  }

  function addMemberOutput(workspaceDir, record) {
    if (!workspaceDir) return null;
    if (!Array.isArray(state.memberOutputs[workspaceDir])) {
      state.memberOutputs[workspaceDir] = [];
    }
    const item = {
      id: domain.storage.generateId('out'),
      taskId: record.taskId || '',
      taskTitle: String(record.taskTitle || '未命名任务'),
      folderName: String(record.folderName || ''),
      fileName: String(record.fileName || 'output.md'),
      relativePath: String(record.relativePath || ('workspaces/' + workspaceDir + '/outputs/output.md')),
      model: String(record.model || ''),
      content: String(record.content || ''),
      savedToDisk: Boolean(record.savedToDisk),
      createdAt: record.createdAt || Date.now(),
    };
    state.memberOutputs[workspaceDir].unshift(item);
    // 保留最近 50 份本地索引，避免 localStorage 过度膨胀
    if (state.memberOutputs[workspaceDir].length > 50) {
      state.memberOutputs[workspaceDir] = state.memberOutputs[workspaceDir].slice(0, 50);
    }
    domain.storage.writeStorage(MEMBER_OUTPUTS_KEY, state.memberOutputs);
    return JSON.parse(JSON.stringify(item));
  }

  function deleteMemberOutputs(workspaceDir) {
    if (!workspaceDir) return;
    if (state.memberOutputs[workspaceDir]) {
      delete state.memberOutputs[workspaceDir];
      domain.storage.writeStorage(MEMBER_OUTPUTS_KEY, state.memberOutputs);
    }
  }

  return {
    inferMemberRank, getOwnerMember, createSeedMembers, normalizeMember, getMembers,
    normalizeMemberGroup, getMemberGroups, getMemberGroupId, compareMemberOrder,
    createMemberGroup, renameMemberGroup, deleteMemberGroup, reorderMemberGroup, placeMember,
    getMemberById, createMember, updateMember, getMemberDeletionImpact, deleteMember,
    getMemberOutputs, addMemberOutput, deleteMemberOutputs
  };
};

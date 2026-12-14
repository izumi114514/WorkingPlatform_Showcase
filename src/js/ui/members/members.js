// 人员：人员卡片、员工档案弹窗、模型选择器、头像与工作目录。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;



  // 人员弹窗状态
  let editingMemberId = null;
  let memberFormEmployeeId = '';
  let memberFormRank = 'specialist';
  let memberFormPublishPerm = 'auto_create';
  let memberFormManagerApproval = 'human_approve';
  let memberFormModel = '';
  let memberFormModelMode = 'text'; // 'text' | 'image' | 'tts' | 'video'
  let memberFormTtsVoice = 'Kore';
  let memberFormReasoningEffort = '';
  let memberFormVideoSize = '1280*720';
  let memberFormVideoDuration = 5;
  let memberFormPermission = 'ask_important';
  let memberFormAvatarColor = '#4f46e5';
  let memberFormWorkspaceDir = '';
  let deletingMember = false;
  let pendingDeleteMemberId = null;

  let memberModelProviderFilter = 'all';

  const MODEL_PROVIDER_FILTERS = [
    ['all', '全部'],
    ['gemini', 'Gemini'],
    ['gpt', 'GPT'],
    ['aliyun', '阿里云'],
    ['deepseek', 'DeepSeek'],
    ['agy', 'AGY'],
  ];

  function modelProviderGroup(modelId) {
    const provider = Workbench.store.getModelProvider(modelId);
    if (provider === 'openai') return 'gpt';
    if (provider === 'aliyun') return 'aliyun';
    if (provider === 'deepseek') return 'deepseek';
    if (provider === 'agy_cli') return 'agy';
    return 'gemini';
  }

  function renderModelProviderFilter(filterEl, pool) {
    filterEl.innerHTML = '';
    MODEL_PROVIDER_FILTERS.forEach(function (entry) {
      const key = entry[0];
      const label = entry[1];
      const count = key === 'all' ? pool.length : pool.filter(function (m) { return modelProviderGroup(m) === key; }).length;
      if (key !== 'all' && count === 0) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'model-filter-btn' + (memberModelProviderFilter === key ? ' active' : '');
      btn.textContent = label + '（' + count + '）';
      btn.addEventListener('click', function () {
        memberModelProviderFilter = key;
        renderMemberModelPicker();
      });
      filterEl.appendChild(btn);
    });
  }

  function renderMemberModelPicker() {
    const containerEl = els.memberModelTierPicker;
    const allModels = Workbench.store.getEnabledModels();
    if (!allModels.includes(memberFormModel)) memberFormModel = '';
    if (memberModelProviderFilter !== 'all'
      && !allModels.some(function (m) { return modelProviderGroup(m) === memberModelProviderFilter; })) {
      memberModelProviderFilter = 'all';
    }
    renderModelProviderFilter(els.memberModelProviderFilter, allModels);
    const pool = memberModelProviderFilter === 'all' ? allModels
      : allModels.filter(function (m) { return modelProviderGroup(m) === memberModelProviderFilter; });
    containerEl.innerHTML = '';

    if (pool.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'helper-text';
      empty.textContent = '尚未添加可用模型，请先点击右上角「配置模型」拉取账号实际模型并添加。';
      containerEl.appendChild(empty);
      return;
    }

    pool.forEach(function (modelId) {
      const meta = Workbench.store.getModelDisplayMeta(modelId);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tier-chip' + (modelId === memberFormModel ? ' active' : '');
      btn.dataset.model = modelId;
      btn.title = '[' + meta.providerLabel + '] ' + meta.label + ' (' + modelId + ')';
      btn.textContent = meta.shortName;
      btn.addEventListener('click', function () {
        onMemberModelPicked(modelId);
        renderMemberModelPicker();
      });
      containerEl.appendChild(btn);
    });
    syncMemberSectionSummaries();
  }

  // -------------------- 【人员】卡片渲染 --------------------

  // -------------------- 人员区：左侧分类导航 + 右侧人员卡片 --------------------
  // 视图：'all' 全部人员；UNGROUPED 未分组；其他为自建分类的 id。记在浏览器里，刷新后保持。
  const MEMBER_VIEW_KEY = 'workbench_member_view_v1';
  const UNGROUPED = '__ungrouped';
  let memberView = (function () {
    try { return global.localStorage.getItem(MEMBER_VIEW_KEY) || 'all'; } catch (e) { return 'all'; }
  })();
  let draggingMemberId = null;
  let groupFormState = null; // null | { mode: 'create' } | { mode: 'rename', id }
  let pendingDeleteGroupId = null;
  let draggingGroupId = null; // 正在拖动的分类（左侧导航）

  // 分类拖拽：custom 分类可以拖动；放到另一个分类上半部分排在它前面、下半部分排在它后面；
  // 「未分组」固定在最后，放到它上面等于排到最后
  function bindGroupDragSource(el, groupId) {
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', function (e) {
      if (draggingMemberId) return;
      e.stopPropagation();
      draggingGroupId = groupId;
      el.classList.add('group-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'group:' + groupId);
      }
    });
    el.addEventListener('dragend', function () {
      draggingGroupId = null;
      el.classList.remove('group-dragging');
      clearDropMarks();
    });
  }

  function bindGroupDropTarget(el, targetKey) {
    el.addEventListener('dragover', function (e) {
      if (!draggingGroupId) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      clearDropMarks();
      if (targetKey === draggingGroupId) return;
      const rect = el.getBoundingClientRect();
      const after = targetKey !== UNGROUPED && e.clientY > rect.top + rect.height / 2;
      el.classList.add(after ? 'group-drop-after' : 'group-drop-before');
    });
    el.addEventListener('drop', function (e) {
      if (!draggingGroupId) return;
      e.preventDefault();
      e.stopPropagation();
      const movingId = draggingGroupId;
      const after = el.classList.contains('group-drop-after');
      clearDropMarks();
      draggingGroupId = null;
      if (targetKey === movingId) return;
      let beforeId = null;
      if (targetKey !== UNGROUPED) {
        if (after) {
          const order = Workbench.store.getMemberGroups().map(function (g) { return g.id; })
            .filter(function (id) { return id !== movingId; });
          const next = order[order.indexOf(targetKey) + 1];
          beforeId = next || null;
        } else {
          beforeId = targetKey;
        }
      }
      Workbench.store.reorderMemberGroup(movingId, beforeId);
      renderMembers();
    });
  }

  function setMemberView(view) {
    memberView = view;
    try { global.localStorage.setItem(MEMBER_VIEW_KEY, view); } catch (e) {}
    renderMembers();
  }

  // 视图对应的分类 id：未分组为 null；全部人员没有分类（undefined）
  function viewGroupId(view) {
    if (view === 'all') return undefined;
    return view === UNGROUPED ? null : view;
  }

  // 人员卡片底部的标签：和任务卡标签同一种胶囊，前面的小圆点表示松紧程度
  // （绿=放权 / 自动，橙=重要事项申请，红=都要申请，紫=模型，无圆点=能力类型），名称超长时省略号收尾
  function createMemberChip(label, value, tone, title) {
    const chip = document.createElement('span');
    chip.className = 'member-chip is-' + tone;
    if (label) {
      const k = document.createElement('span');
      k.className = 'member-chip-key';
      k.textContent = label;
      chip.appendChild(k);
    }
    const v = document.createElement('span');
    v.className = 'member-chip-value';
    v.textContent = value;
    chip.appendChild(v);
    chip.title = title || ((label ? label + '：' : '') + value);
    return chip;
  }

  // 「全部人员」用的精简卡片：头像、名字（主管带 👑），下面一行写模型（人类写「人类成员」）和所属分类
  function createCompactMemberCard(member) {
    const card = document.createElement('article');
    card.className = 'member-card is-compact';
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');

    const avatar = document.createElement('div');
    avatar.className = 'member-avatar';
    U.renderAvatarContent(
      avatar,
      member.avatarImage,
      member.avatarColor,
      member.type === 'ai' ? 'AI' : U.getAvatarInitial(member.name)
    );
    card.appendChild(avatar);

    const body = document.createElement('div');
    body.className = 'member-compact-body';
    const nameRow = document.createElement('div');
    nameRow.className = 'member-compact-name-row';
    const nameEl = document.createElement('h4');
    nameEl.className = 'member-name';
    nameEl.textContent = member.name;
    nameRow.appendChild(nameEl);
    const isManager = member.rank === 'manager';
    if (isManager) {
      const crown = document.createElement('span');
      crown.className = 'member-compact-crown';
      crown.textContent = '👑';
      crown.title = '主管';
      nameRow.appendChild(crown);
    }
    body.appendChild(nameRow);

    const meta = document.createElement('div');
    meta.className = 'member-compact-meta';
    let detail = '人类成员';
    const desc = [member.name, member.type === 'ai' ? 'AI 员工' : '人类成员', isManager ? '主管' : '专员'];
    if (member.type === 'ai') {
      const modelId = Workbench.store.getMemberModelId(member);
      detail = modelId ? Workbench.store.getModelDisplayMeta(modelId).shortName : '未绑定模型';
      if (!modelId) meta.classList.add('is-missing');
      desc.push(modelId ? '模型 ' + modelId : '未绑定模型');
    }
    const detailEl = document.createElement('span');
    detailEl.className = 'member-compact-detail';
    detailEl.textContent = detail;
    meta.appendChild(detailEl);
    const gid = Workbench.store.getMemberGroupId(member);
    if (Workbench.store.getMemberGroups().length) {
      const groupEl = document.createElement('span');
      groupEl.className = 'member-compact-group';
      groupEl.textContent = groupNameOf(gid);
      meta.appendChild(groupEl);
      desc.push('分类 ' + groupNameOf(gid));
    }
    body.appendChild(meta);
    card.appendChild(body);
    card.title = desc.join(' · ') + '\n点击查看档案，拖动可调整顺序';
    return finishMemberCard(card, member);
  }

  function createMemberCard(member, compact) {
    if (compact) return createCompactMemberCard(member);
    const card = document.createElement('article');
    card.className = 'member-card';
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');

    const top = document.createElement('div');
    top.className = 'member-card-top';

    const avatar = document.createElement('div');
    avatar.className = 'member-avatar';
    U.renderAvatarContent(
      avatar,
      member.avatarImage,
      member.avatarColor,
      member.type === 'ai' ? 'AI' : U.getAvatarInitial(member.name)
    );
    top.appendChild(avatar);

    const identity = document.createElement('div');
    identity.className = 'member-identity';

    const nameRow = document.createElement('div');
    nameRow.className = 'member-name-row';

    const nameEl = document.createElement('h4');
    nameEl.className = 'member-name';
    nameEl.textContent = member.name;
    nameRow.appendChild(nameEl);

    if (member.employeeId) {
      const idBadge = document.createElement('span');
      idBadge.className = 'member-id-badge';
      idBadge.textContent = 'ID ' + member.employeeId;
      idBadge.title = '员工永久编号：' + member.employeeId + '（改名与删除后均永久保留）';
      nameRow.appendChild(idBadge);
    }

    const typeBadge = document.createElement('span');
    typeBadge.className = 'member-type-badge ' + (member.type === 'ai' ? 'ai' : 'human');
    typeBadge.textContent = member.type === 'ai' ? 'AI 员工' : '人类成员';
    nameRow.appendChild(typeBadge);

    const rankKey = member.rank === 'manager' ? 'manager' : 'specialist';
    const rankMeta = (Workbench.MEMBER_RANKS && Workbench.MEMBER_RANKS[rankKey]) || {
      badge: rankKey === 'manager' ? '👑 主管' : '🎯 专员',
      label: rankKey === 'manager' ? '主管' : '专员',
    };
    const rankBadge = document.createElement('span');
    rankBadge.className = 'member-rank-badge is-' + rankKey;
    rankBadge.textContent = rankMeta.badge;
    nameRow.appendChild(rankBadge);

    identity.appendChild(nameRow);

    top.appendChild(identity);
    card.appendChild(top);

    if (member.bio) {
      const bioEl = document.createElement('p');
      bioEl.className = 'member-bio';
      bioEl.textContent = member.bio;
      card.appendChild(bioEl);
    }

    // 底部：绑定模型与权限
    const footer = document.createElement('div');
    footer.className = 'member-footer';

    const leftInfo = document.createElement('div');
    leftInfo.className = 'member-badges-wrap';
    if (member.type === 'ai') {
      const modelId = Workbench.store.getMemberModelId(member);
      const modelName = modelId ? Workbench.store.getModelDisplayMeta(modelId).shortName : '未配置';
      leftInfo.appendChild(createMemberChip('模型', modelName, modelId ? 'model' : 'missing',
        modelId ? ('绑定模型：' + modelId) : '还没有绑定模型，打开档案选择一个'));

      const mMode = member.modelMode || (member.isImageModel ? 'image' : 'text');
      const modeText = {
        image: '🎨 生图模型',
        tts: '🎙 语音合成（' + (member.ttsVoice || 'Kore') + '）',
        video: '🎬 视频生成（' + (member.videoSize || '1280*720') + ' · ' + (member.videoDuration || 5) + 's）',
        local_tts: '🎧 本地配音（Piper）',
      }[mMode];
      if (modeText) leftInfo.appendChild(createMemberChip('', modeText, 'mode', ''));

      const permKey = member.permissionLevel || 'ask_important';
      const permInfo = Workbench.PERMISSION_LEVELS[permKey] || Workbench.PERMISSION_LEVELS.ask_important;
      const permTone = { full_in_sandbox: 'free', ask_important: 'ask', ask_all: 'strict' }[permKey] || 'ask';
      leftInfo.appendChild(createMemberChip('执行', permInfo.label, permTone, ''));

      if (member.rank === 'manager') {
        const pubKey = member.publishPermission || 'auto_create';
        const pubInfo = Workbench.PUBLISH_PERMISSIONS[pubKey] || Workbench.PUBLISH_PERMISSIONS.auto_create;
        leftInfo.appendChild(createMemberChip('发任务', pubInfo.label, pubKey === 'auto_execute' ? 'free' : 'ask', ''));
        const approvalMode = Workbench.MANAGER_APPROVAL_PERMISSIONS[member.managerApprovalPermission] ||
          Workbench.MANAGER_APPROVAL_PERMISSIONS.human_approve;
        leftInfo.appendChild(createMemberChip('审批', approvalMode.label,
          member.managerApprovalPermission === 'auto_approve' ? 'free' : 'strict', ''));
      }
    } else {
      leftInfo.textContent = '成员档案';
    }
    footer.appendChild(leftInfo);

    card.appendChild(footer);
    return finishMemberCard(card, member);
  }

  // 两种卡片共用：点开档案、键盘打开、拖动排序
  function finishMemberCard(card, member) {
    card.addEventListener('click', function () {
      openMemberModal(member.id);
    });
    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMemberModal(member.id);
      }
    });

    card.dataset.memberId = member.id;
    card.setAttribute('draggable', 'true');
    bindMemberCardDrag(card, member);
    return card;
  }

  function clearDropMarks() {
    document.querySelectorAll('.member-card.drop-before, .member-card.drop-after, .member-grid.drag-over, .member-nav .drag-over, ' +
      '.group-drop-before, .group-drop-after')
      .forEach(function (el) { el.classList.remove('drop-before', 'drop-after', 'drag-over', 'group-drop-before', 'group-drop-after'); });
  }

  function groupNameOf(gid) {
    if (gid === null) return '未分组';
    const g = Workbench.store.getMemberGroups().find(function (x) { return x.id === gid; });
    return g ? g.name : '未分组';
  }

  // 放下后：换分类时提示一句，只调整顺序时不打扰
  function dropMember(memberId, gid, beforeId) {
    const before = Workbench.store.getMemberById(memberId);
    if (!before) return;
    const fromGid = Workbench.store.getMemberGroupId(before);
    const placed = Workbench.store.placeMember(memberId, gid, beforeId);
    renderMembers();
    if (placed && fromGid !== gid) {
      U.showToast('已把「' + placed.name + '」移到「' + groupNameOf(gid) + '」', { undoable: false });
    }
  }

  function bindMemberCardDrag(card, member) {
    card.addEventListener('dragstart', function (e) {
      draggingMemberId = member.id;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', member.id);
      }
    });
    card.addEventListener('dragend', function () {
      draggingMemberId = null;
      card.classList.remove('dragging');
      clearDropMarks();
    });
    // 拖到另一张卡片上：落在左半边排在它前面，右半边排在它后面
    card.addEventListener('dragover', function (e) {
      if (!draggingMemberId) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (draggingMemberId === member.id) return;
      const rect = card.getBoundingClientRect();
      const after = e.clientX > rect.left + rect.width / 2;
      clearDropMarks();
      card.classList.add(after ? 'drop-after' : 'drop-before');
    });
    card.addEventListener('drop', function (e) {
      if (!draggingMemberId) return;
      e.preventDefault();
      e.stopPropagation();
      const movingId = draggingMemberId;
      const after = card.classList.contains('drop-after');
      clearDropMarks();
      if (movingId === member.id) return;
      let beforeId = member.id;
      if (after) {
        let next = card.nextElementSibling;
        while (next && (!next.dataset.memberId || next.dataset.memberId === movingId)) next = next.nextElementSibling;
        beforeId = next ? next.dataset.memberId : null;
      }
      // 「全部人员」不分段：只调整顺序，分类不变（换分类拖到左侧分类上）
      const flat = Boolean(card.closest('.member-grid.is-flat'));
      const moving = Workbench.store.getMemberById(movingId);
      const gid = flat && moving ? Workbench.store.getMemberGroupId(moving) : Workbench.store.getMemberGroupId(member);
      dropMember(movingId, gid, beforeId);
    });
  }

  // 拖到某个分类的空白处：排到这个分类最后
  function bindGridDrop(grid, gid) {
    grid.addEventListener('dragover', function (e) {
      if (!draggingMemberId) return;
      e.preventDefault();
      clearDropMarks();
      grid.classList.add('drag-over');
    });
    grid.addEventListener('dragleave', function (e) {
      if (!grid.contains(e.relatedTarget)) grid.classList.remove('drag-over');
    });
    grid.addEventListener('drop', function (e) {
      if (!draggingMemberId) return;
      e.preventDefault();
      const movingId = draggingMemberId;
      clearDropMarks();
      dropMember(movingId, gid, null);
    });
  }

  // gid 为 undefined 时是「全部人员」：精简卡片平铺，不接受拖到空白处
  function createMemberGrid(list, gid) {
    const flat = gid === undefined;
    const grid = document.createElement('div');
    grid.className = 'member-grid' + (flat ? ' is-flat is-compact' : '');
    list.forEach(function (member) { grid.appendChild(createMemberCard(member, flat)); });
    if (!flat) bindGridDrop(grid, gid);
    return grid;
  }

  function createMemberEmpty(title, desc) {
    const empty = document.createElement('div');
    empty.className = 'empty-state member-empty';
    const t = document.createElement('p');
    t.className = 'empty-state-title';
    t.textContent = title;
    const d = document.createElement('p');
    d.className = 'empty-state-desc';
    d.textContent = desc;
    empty.appendChild(t);
    empty.appendChild(d);
    return empty;
  }

  function renderMemberNav(groups, counts, total) {
    const nav = els.memberNav;
    if (!nav) return;
    nav.innerHTML = '';

    const makeItem = function (view, label, count, extraCls) {
      const btn = document.createElement('div');
      btn.className = 'task-nav-item member-nav-item' + (extraCls ? ' ' + extraCls : '') + (memberView === view ? ' active' : '');
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.dataset.memberView = view;
      const name = document.createElement('span');
      name.className = 'task-nav-label';
      name.textContent = label;
      name.title = label;
      btn.appendChild(name);
      const c = document.createElement('span');
      c.className = 'task-nav-count';
      c.textContent = String(count);
      btn.appendChild(c);
      const open = function () { setMemberView(view); };
      btn.addEventListener('click', open);
      btn.addEventListener('keydown', function (e) {
        if (e.target === btn && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
      });
      const gid = viewGroupId(view);
      if (gid !== undefined) {
        btn.addEventListener('dragover', function (e) {
          if (!draggingMemberId) return;
          e.preventDefault();
          clearDropMarks();
          btn.classList.add('drag-over');
        });
        btn.addEventListener('dragleave', function (e) {
          if (!btn.contains(e.relatedTarget)) btn.classList.remove('drag-over');
        });
        btn.addEventListener('drop', function (e) {
          if (!draggingMemberId) return;
          e.preventDefault();
          const movingId = draggingMemberId;
          clearDropMarks();
          dropMember(movingId, gid, null);
        });
      }
      return btn;
    };

    const allGroup = document.createElement('div');
    allGroup.className = 'task-nav-group';
    allGroup.appendChild(makeItem('all', '全部人员', total, 'is-all'));
    nav.appendChild(allGroup);

    const divider = document.createElement('div');
    divider.className = 'task-nav-divider';
    divider.setAttribute('aria-hidden', 'true');
    nav.appendChild(divider);

    const list = document.createElement('div');
    list.className = 'task-nav-group';
    groups.forEach(function (g) {
      if (groupFormState && groupFormState.mode === 'rename' && groupFormState.id === g.id) {
        list.appendChild(createGroupForm(g.name));
        return;
      }
      const item = makeItem(g.id, g.name, counts[g.id] || 0, 'is-custom');
      const actions = document.createElement('span');
      actions.className = 'member-nav-actions';
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'member-nav-action';
      renameBtn.textContent = '改名';
      renameBtn.title = '修改分类名称';
      renameBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        groupFormState = { mode: 'rename', id: g.id };
        pendingDeleteGroupId = null;
        renderMembers();
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      const confirming = pendingDeleteGroupId === g.id;
      delBtn.className = 'member-nav-action is-danger' + (confirming ? ' is-confirm' : '');
      delBtn.textContent = confirming ? '确认删除' : '删除';
      delBtn.title = '删除分类，里面的人员会移到「未分组」，不会删除人员档案';
      delBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (pendingDeleteGroupId !== g.id) {
          pendingDeleteGroupId = g.id;
          renderMembers();
          return;
        }
        pendingDeleteGroupId = null;
        const res = Workbench.store.deleteMemberGroup(g.id);
        if (memberView === g.id) memberView = 'all';
        renderMembers();
        if (res && res.ok) {
          U.showToast('已删除分类「' + g.name + '」' + (res.movedCount ? '，' + res.movedCount + ' 人移到「未分组」' : ''), { undoable: false });
        }
      });
      actions.appendChild(renameBtn);
      actions.appendChild(delBtn);
      item.insertBefore(actions, item.lastChild);
      if (confirming) item.classList.add('is-confirming');
      item.title = '拖动可调整分类顺序';
      bindGroupDragSource(item, g.id);
      bindGroupDropTarget(item, g.id);
      list.appendChild(item);
    });
    const ungroupedItem = makeItem(UNGROUPED, '未分组', counts[UNGROUPED] || 0, 'is-ungrouped');
    bindGroupDropTarget(ungroupedItem, UNGROUPED);
    list.appendChild(ungroupedItem);
    nav.appendChild(list);

    if (groupFormState && groupFormState.mode === 'create') {
      nav.appendChild(createGroupForm(''));
    } else {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'member-nav-add';
      addBtn.textContent = '+ 新建分类';
      addBtn.addEventListener('click', function () {
        groupFormState = { mode: 'create' };
        pendingDeleteGroupId = null;
        renderMembers();
      });
      nav.appendChild(addBtn);
    }

    const tip = document.createElement('p');
    tip.className = 'task-nav-tip';
    tip.textContent = '拖动人员卡片可调整顺序，拖到左侧分类上即可移过去';
    nav.appendChild(tip);
  }

  // 新建 / 改名用的输入框：回车保存，Esc 取消
  function createGroupForm(initial) {
    const form = document.createElement('form');
    form.className = 'member-group-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'member-group-input';
    input.maxLength = 16;
    input.placeholder = '分类名称，如「内容组」';
    input.value = initial;
    input.setAttribute('aria-label', '分类名称');
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'member-group-save';
    save.textContent = '保存';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'member-group-cancel';
    cancel.textContent = '取消';
    const err = document.createElement('p');
    err.className = 'member-group-error';
    err.hidden = true;
    const close = function () { groupFormState = null; renderMembers(); };
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      const state = groupFormState;
      if (!state) return;
      const res = state.mode === 'rename'
        ? Workbench.store.renameMemberGroup(state.id, input.value)
        : Workbench.store.createMemberGroup(input.value);
      if (!res || !res.ok) {
        err.textContent = (res && res.message) || '保存失败，请重试';
        err.hidden = false;
        input.focus();
        return;
      }
      groupFormState = null;
      if (state.mode === 'create') memberView = res.group.id;
      try { global.localStorage.setItem(MEMBER_VIEW_KEY, memberView); } catch (e2) {}
      renderMembers();
      U.showToast(state.mode === 'rename' ? ('分类已改名为「' + res.group.name + '」') : ('已新建分类「' + res.group.name + '」'), { undoable: false });
    });
    input.addEventListener('input', function () { err.hidden = true; });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    cancel.addEventListener('click', close);
    const row = document.createElement('div');
    row.className = 'member-group-form-row';
    row.appendChild(save);
    row.appendChild(cancel);
    form.appendChild(input);
    form.appendChild(row);
    form.appendChild(err);
    setTimeout(function () { input.focus(); input.select(); }, 0);
    return form;
  }

  function renderMembers() {
    const members = Workbench.store.getMembers().sort(Workbench.store.compareMemberOrder);
    const groups = Workbench.store.getMemberGroups();

    const aiCount = members.filter(function (m) { return m.type === 'ai'; }).length;
    const humanCount = members.length - aiCount;
    renderMemberTrash();
    els.statAiMembers.textContent = String(aiCount);
    els.statHumanMembers.textContent = String(humanCount);

    // 已删除的分类不再停留
    if (memberView !== 'all' && memberView !== UNGROUPED && !groups.some(function (g) { return g.id === memberView; })) {
      memberView = 'all';
    }

    const byGroup = {};
    const counts = {};
    members.forEach(function (m) {
      const gid = Workbench.store.getMemberGroupId(m);
      const key = gid === null ? UNGROUPED : gid;
      (byGroup[key] = byGroup[key] || []).push(m);
      counts[key] = (counts[key] || 0) + 1;
    });

    renderMemberNav(groups, counts, members.length);

    const title = memberView === 'all' ? '全部人员' : groupNameOf(viewGroupId(memberView));
    if (els.memberPaneTitle) els.memberPaneTitle.textContent = title;
    if (els.memberPaneCount) {
      els.memberPaneCount.textContent = String(memberView === 'all' ? members.length : (counts[memberView] || 0));
    }

    const board = els.memberGrid;
    board.innerHTML = '';

    if (members.length === 0) {
      board.appendChild(createMemberEmpty('暂无人员档案', '点击右上角「+ 新建人员档案」创建人类成员或 AI 员工'));
      return;
    }

    if (memberView !== 'all') {
      const list = byGroup[memberView] || [];
      const gid = viewGroupId(memberView);
      const grid = createMemberGrid(list, gid);
      if (!list.length) {
        grid.appendChild(createMemberEmpty(
          memberView === UNGROUPED ? '没有未分组的人员' : '这个分类还没有人员',
          '在「全部人员」里把卡片拖到左侧这个分类上，或点「+ 新建人员档案」直接建在这里'
        ));
      }
      board.appendChild(grid);
      return;
    }

    // 全部人员：所有人的精简卡片平铺，不再按分类分段；按左侧分类查看时才显示完整卡片
    board.appendChild(createMemberGrid(members, undefined));
  }

  // -------------------- 人员档案弹窗逻辑 --------------------

  function renderMemberAvatarPreview() {
    const fallback = S.memberFormType === 'ai'
      ? 'AI'
      : U.getAvatarInitial(els.memberNameInput.value || '人');
    U.renderAvatarContent(
      els.memberAvatarPreview,
      S.memberFormAvatar,
      memberFormAvatarColor,
      fallback
    );
    els.resetMemberAvatarBtn.hidden = !S.memberFormAvatar;
  }

  // -------------------- 人员档案弹窗：分区折叠 --------------------
  // 折叠状态是界面偏好，记在浏览器里；没记过的分区按默认：模型与能力展开，其余收起
  const MEMBER_MODAL_SECTIONS_KEY = 'workbench_member_modal_sections_v1';
  const MEMBER_SECTION_DEFAULT_COLLAPSED = {
    model: false, permission: true, manager: true, prompt: true, workspace: true,
  };
  let memberSectionCollapsed = (function () {
    try {
      const raw = JSON.parse(global.localStorage.getItem(MEMBER_MODAL_SECTIONS_KEY) || '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (e) { return {}; }
  })();

  function isMemberSectionCollapsed(key) {
    if (Object.prototype.hasOwnProperty.call(memberSectionCollapsed, key)) {
      return Boolean(memberSectionCollapsed[key]);
    }
    return Boolean(MEMBER_SECTION_DEFAULT_COLLAPSED[key]);
  }

  function applyMemberSectionCollapse() {
    if (!els.memberForm) return;
    els.memberForm.querySelectorAll('.mp-section').forEach(function (section) {
      const collapsed = isMemberSectionCollapsed(section.dataset.mpSection);
      section.classList.toggle('is-collapsed', collapsed);
      const head = section.querySelector('.mp-section-head');
      if (head) head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    });
  }

  function toggleMemberSection(key) {
    if (!key) return;
    memberSectionCollapsed[key] = !isMemberSectionCollapsed(key);
    try { global.localStorage.setItem(MEMBER_MODAL_SECTIONS_KEY, JSON.stringify(memberSectionCollapsed)); } catch (e) {}
    applyMemberSectionCollapse();
  }

  function setMemberSectionSummary(key, text) {
    if (!els.memberForm) return;
    const el = els.memberForm.querySelector('[data-mp-summary="' + key + '"]');
    if (el) {
      el.textContent = text || '';
      el.title = text || '';
    }
  }

  // 分区标题右侧显示当前选择，收起时也能一眼看到
  function syncMemberSectionSummaries() {
    const modeLabels = {
      text: '常规工具', image: '原生生图', tts: '语音合成', local_tts: '本地配音',
      cloud_tts: '云端配音', video: '视频生成',
    };
    const modelText = memberFormModel ? Workbench.store.getModelDisplayMeta(memberFormModel).shortName : '未选模型';
    let modeText = modeLabels[memberFormModelMode] || '常规工具';
    if (memberFormModelMode === 'text' && memberFormReasoningEffort) {
      modeText += '（推理强度：' + Workbench.store.reasoningLabel(memberFormReasoningEffort) + '）';
    }
    if (memberFormModelMode === 'tts') modeText += '（' + (memberFormTtsVoice || 'Kore') + '）';
    if (memberFormModelMode === 'video') {
      modeText += '（' + String(memberFormVideoSize || '1280*720').replace('*', '×') + ' · ' + (memberFormVideoDuration || 5) + ' 秒）';
    }
    setMemberSectionSummary('model', modelText + ' · ' + modeText);

    const perm = Workbench.PERMISSION_LEVELS[memberFormPermission] || Workbench.PERMISSION_LEVELS.ask_important;
    setMemberSectionSummary('permission', perm.label);

    const pub = Workbench.PUBLISH_PERMISSIONS[memberFormPublishPerm] || Workbench.PUBLISH_PERMISSIONS.auto_create;
    const appr = Workbench.MANAGER_APPROVAL_PERMISSIONS[memberFormManagerApproval] ||
      Workbench.MANAGER_APPROVAL_PERMISSIONS.human_approve;
    setMemberSectionSummary('manager', pub.label + ' · ' + appr.label);

    const prompt = els.memberPromptInput ? els.memberPromptInput.value.trim().replace(/\s+/g, ' ') : '';
    setMemberSectionSummary('prompt', prompt ? (prompt.length > 28 ? prompt.slice(0, 28) + '…' : prompt) : '未填写');
  }

  function syncMemberRankAndPublishUI() {
    if (els.memberRankSelect) {
      els.memberRankSelect.value = memberFormRank || 'specialist';
    }
    if (els.memberRankDesc) {
      const rankInfo = (Workbench.MEMBER_RANKS && Workbench.MEMBER_RANKS[memberFormRank]) || {
        desc: '负责执行具体任务并交付成果。',
      };
      els.memberRankDesc.textContent = rankInfo.desc;
    }
    const showPublishBox = S.memberFormType === 'ai' && memberFormRank === 'manager';
    if (els.memberManagerSection) els.memberManagerSection.hidden = !showPublishBox;
    U.setChipGroupActive(els.memberPublishPermPicker, 'publishPermission', memberFormPublishPerm);
    U.setChipGroupActive(els.managerApprovalPermPicker, 'managerApprovalPermission', memberFormManagerApproval);
    els.memberPublishPermDesc.textContent = Workbench.PUBLISH_PERMISSIONS[memberFormPublishPerm].desc;
    els.managerApprovalPermDesc.textContent = Workbench.MANAGER_APPROVAL_PERMISSIONS[memberFormManagerApproval].desc;
    syncMemberSectionSummaries();
  }

  function syncMemberTypeUI() {
    U.setChipGroupActive(els.memberTypePicker, 'type', S.memberFormType);
    els.memberAiFields.hidden = S.memberFormType !== 'ai';
    syncMemberRankAndPublishUI();
    renderMemberAvatarPreview();
  }

  // 默认推理强度跟着当前选的模型走：只列这个模型的档位，没有档位时说明原因
  function syncMemberReasoningSelect() {
    const count = U.populateMemberReasoningSelect(els.memberReasoningEffortSelect, memberFormModel, memberFormReasoningEffort);
    if (els.memberReasoningEffortHelp) {
      els.memberReasoningEffortHelp.textContent = count
        ? '任务里没选推理强度时用这里的设置；「默认」表示不额外指定，由模型自行决定。档位名称沿用该模型厂商的叫法。'
        : (memberFormModel
          ? '这个模型没有可选的推理档位，按模型自己的默认执行。若刚更新工作台，请到「配置模型」重新拉取一次模型列表。'
          : '先选择绑定模型，再设置默认推理强度。');
    }
  }

  function syncMemberModelModeUI() {
    U.setChipGroupActive(els.memberModelModePicker, 'modelMode', memberFormModelMode);
    // 推理强度只对文本类任务的模型生效；生图、配音、视频不需要
    const showEffort = memberFormModelMode === 'text';
    if (els.memberReasoningEffortRow) els.memberReasoningEffortRow.hidden = !showEffort;
    if (els.memberReasoningEffortHelp) els.memberReasoningEffortHelp.hidden = !showEffort;
    syncMemberReasoningSelect();
    if (els.memberTtsVoiceRow) {
      els.memberTtsVoiceRow.hidden = memberFormModelMode !== 'tts';
    }
    if (els.memberTtsVoiceSelect) {
      els.memberTtsVoiceSelect.value = memberFormTtsVoice || 'Kore';
    }
    if (els.memberVideoConfigRow) {
      els.memberVideoConfigRow.hidden = memberFormModelMode !== 'video';
    }
    if (els.memberVideoSizeSelect) {
      els.memberVideoSizeSelect.value = memberFormVideoSize || '1280*720';
    }
    if (els.memberVideoDurationSelect) {
      els.memberVideoDurationSelect.value = String(memberFormVideoDuration || 5);
    }
    if (els.memberModelModeDesc) {
      if (memberFormModelMode === 'image') {
        els.memberModelModeDesc.textContent =
          '原生生图模式：支持 Gemini（如 Nano Banana）及阿里云百炼（如 qwen-image-3.0 / z-image-turbo）生图模型，不挂载代码工具，直接将成图保存至「结果展示/*.png」（打回重做自动附带上一版图片改图）。';
      } else if (memberFormModelMode === 'tts') {
        els.memberModelModeDesc.textContent =
          '语音合成 TTS 模式：传 AUDIO 模态并按所选音色生成标准音频「结果展示/*.wav」（长稿自动分段无缝拼接，可直接在任务里点播试听）。';
      } else if (memberFormModelMode === 'local_tts') {
        els.memberModelModeDesc.textContent =
          '本地配音模式：用内置 Piper（zh_CN-huayan-medium）在本机离线合成「结果展示/*.wav」，不联网、不消耗云端额度；按引用文稿逐份输出，多份时可用「音频输出方式」合并。';
      } else if (memberFormModelMode === 'cloud_tts') {
        els.memberModelModeDesc.textContent =
          '云端配音模式：调用阿里云百炼 Qwen-TTS（默认 qwen3-tts-flash · Cherry）合成「结果展示/*.wav」，使用「配置模型 → 阿里云百炼」里的 API Key 与 DashScope 原生地址；长稿自动按 550 字分段拼接。';
      } else if (memberFormModelMode === 'video') {
        els.memberModelModeDesc.textContent =
          '视频生成模式（阿里云万相）：异步提交文生视频（t2v）或图生视频（i2v，搭配「引用产出」自动读取前序成品图），轮询渲染完成后自动下载「结果展示/*.mp4」并支持弹窗直接播放。';
      } else {
        els.memberModelModeDesc.textContent =
          '常规工具模式：挂载联网搜索、沙盒文件读写与运行 Python 三大工具，适合调研、研报、数据分析与文案任务。';
      }
    }
    syncMemberSectionSummaries();
  }

  function syncMemberPermissionUI() {
    U.setChipGroupActive(els.memberPermissionPicker, 'permission', memberFormPermission);
    const info = Workbench.PERMISSION_LEVELS[memberFormPermission] || Workbench.PERMISSION_LEVELS.ask_important;
    els.memberPermissionDesc.textContent = info.desc;
    syncMemberSectionSummaries();
  }

  function downloadTextFile(filename, content) {
    try {
      const blob = new Blob([content || ''], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'output.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      U.showToast('文件导出失败，请重试', { undoable: false });
    }
  }

  function renderMemberWorkspacePanel() {
    const isExisting = Boolean(editingMemberId && memberFormWorkspaceDir);
    const liveName = els.memberNameInput.value.trim();
    const editingMember = editingMemberId ? Workbench.store.getMemberById(editingMemberId) : null;
    const isRenamed = Boolean(editingMember && liveName && liveName !== editingMember.name);
    const previewDir = isExisting
      ? (isRenamed ? Workbench.store.buildWorkspaceDir(liveName, editingMemberId, memberFormEmployeeId) : memberFormWorkspaceDir)
      : Workbench.store.buildWorkspaceDir(liveName || '新员工', 'new', memberFormEmployeeId);

    // 路径不在界面上显示，只放在「打开目录」的悬停提示里
    els.openMemberWorkspaceBtn.disabled = !isExisting;
    els.openMemberWorkspaceBtn.title = isExisting
      ? '打开 workspaces/' + previewDir + '/'
      : '保存档案后可打开';

    const outputs = isExisting ? Workbench.store.getMemberOutputs(memberFormWorkspaceDir) : [];
    setMemberSectionSummary('workspace', isExisting ? ('产出 ' + outputs.length + ' 份') : '保存后自动创建');

    els.memberOutputsList.innerHTML = '';
    if (!isExisting) {
      const tip = document.createElement('p');
      tip.className = 'helper-text';
      tip.textContent = '保存档案后将自动为该员工创建独立工作目录（含 profile/、outputs/、logs/）。';
      els.memberOutputsList.appendChild(tip);
      return;
    }

    if (outputs.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'helper-text';
      empty.textContent = '暂无任务产出文件。该员工完成任务后，产出将自动归档至 outputs/ 文件夹。';
      els.memberOutputsList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    outputs.forEach(function (out) {
      const row = document.createElement('div');
      row.className = 'workspace-output-item';

      const info = document.createElement('div');
      info.className = 'workspace-output-info';

      const title = document.createElement('span');
      title.className = 'workspace-output-title';
      title.textContent = out.taskTitle || '任务产出';
      info.appendChild(title);

      const sub = document.createElement('span');
      sub.className = 'workspace-output-sub';
      sub.textContent =
        U.formatTime(out.createdAt) +
        (out.model ? ' · ' + out.model : '') +
        (out.savedToDisk ? ' · 已落盘' : ' · 浏览器缓存');
      info.appendChild(sub);

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-secondary btn-sm';
      dlBtn.textContent = '下载 .md';
      dlBtn.addEventListener('click', function () {
        const mdHeader = '# ' + (out.taskTitle || '任务产出') + '\n\n';
        const safeName = (out.taskTitle || 'output').replace(/[<>:"/\\|?*]+/g, '_').slice(0, 40) + '.md';
        downloadTextFile(safeName, mdHeader + (out.content || ''));
      });

      row.appendChild(info);
      row.appendChild(dlBtn);
      fragment.appendChild(row);
    });
    els.memberOutputsList.appendChild(fragment);
  }

  function openDeleteMemberModal(memberId) {
    const member = Workbench.store.getMemberById(memberId);
    if (!member) return;
    pendingDeleteMemberId = member.id;
    const wsDir = member.workspaceDir || Workbench.store.buildWorkspaceDir(member.name, member.id);
    const outputsCount = Workbench.store.getMemberOutputs(wsDir).length;

    const idLabel = member.employeeId ? ('ID ' + member.employeeId + ' · ') : '';
    const keepIdTip = member.employeeId ? ('（永久编号 ' + member.employeeId + ' 将继续保留在编号档案中且不会复用）') : '';
    els.deleteMemberMessage.textContent =
      '即将删除员工「' + member.name + '」（' + idLabel + member.role + '），工作目录与档案资料要保留还是一起删除？' + keepIdTip;
    els.deleteMemberWorkspacePath.textContent = 'workspaces/' + wsDir + '/';
    els.deleteMemberWorkspaceMeta.textContent =
      'profile/（员工资料与头像） · outputs/（已记录 ' + outputsCount + ' 份产出） · logs/（执行日志）';
    els.deleteMemberImpact.textContent = describeDeletionImpact(Workbench.store.getMemberDeletionImpact(member.id));
    els.deleteMemberError.hidden = true;
    els.deleteMemberModalBackdrop.hidden = false;
  }

  function describeDeletionImpact(impact) {
    const own = [
      [impact.running, '正在执行'], [impact.scheduled, '定时或周期计划'], [impact.open, '其他未完成'],
    ].filter(function (entry) { return entry[0]; }).map(function (entry) { return entry[1] + ' ' + entry[0] + ' 个'; });
    const parts = [];
    if (own.length) parts.push(own.join('、') + '，删除后会变成未指派');
    if (impact.shared) parts.push('另有 ' + impact.shared + ' 个任务的组内步骤或质检用到 TA，需要改派');
    return parts.join('；') || '没有未完成的任务';
  }

  function setMemberDeletionBusy(busy) {
    deletingMember = busy;
    [els.deleteMemberCloseBtn, els.deleteMemberCancelBtn, els.deleteMemberKeepBtn, els.deleteMemberPurgeBtn]
      .forEach(function (button) { button.disabled = busy; });
    els.deleteMemberPurgeBtn.textContent = busy ? '正在删除…' : '删除员工和资料';
  }

  // -------------------- 员工回收站 --------------------

  let trashBusy = false;
  let trashConfirm = '';   // 等待二次确认的一项，'all' 表示清空全部

  function trashButton(text, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm ' + className;
    btn.textContent = text;
    btn.disabled = trashBusy;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderMemberTrash() {
    const list = Workbench.store.getTrashedMembers();
    els.openMemberTrashBtn.hidden = !list.length;
    els.openMemberTrashBtn.textContent = '回收站 ' + list.length;
    if (!els.memberTrashDialog.open) return;
    els.memberTrashList.replaceChildren();
    list.forEach(function (entry) {
      const row = document.createElement('div');
      row.className = 'group-item-row';
      const main = document.createElement('div');
      main.className = 'group-item-main';
      const name = document.createElement('div');
      name.className = 'group-item-title';
      name.textContent = entry.member.name + (entry.member.employeeId ? ' · ID ' + entry.member.employeeId : '');
      const meta = document.createElement('div');
      meta.className = 'group-item-meta';
      const days = Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / 86400000));
      meta.textContent = U.formatTimeWithSeconds(entry.deletedAt) + ' 删除 · ' + (days ? days + ' 天后清空' : '即将清空');
      main.append(name, meta);
      const actions = document.createElement('div');
      actions.className = 'group-item-actions';
      actions.append(
        trashButton('恢复', 'btn-secondary', function () { restoreTrashedMember(entry); }),
        trashButton(trashConfirm === entry.trashId ? '确认彻底删除？' : '彻底删除',
          trashConfirm === entry.trashId ? 'btn-danger-solid' : 'btn-secondary',
          function () { purgeTrashedMembers(entry.trashId, [entry.trashId]); })
      );
      row.append(main, actions);
      els.memberTrashList.appendChild(row);
    });
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'group-items-empty';
      empty.textContent = '回收站是空的';
      els.memberTrashList.appendChild(empty);
    }
    els.memberTrashPurgeAllBtn.hidden = !list.length;
    els.memberTrashPurgeAllBtn.disabled = trashBusy;
    els.memberTrashPurgeAllBtn.textContent = trashConfirm === 'all' ? '确认全部彻底删除？' : '清空回收站';
  }

  async function runTrashAction(busyText, action) {
    trashBusy = true;
    trashConfirm = '';
    els.memberTrashStatus.textContent = busyText;
    renderMemberTrash();
    const res = await action();
    trashBusy = false;
    els.memberTrashStatus.textContent = res && res.ok ? '' : (!res || res.offline
      ? '本地服务没有响应，请确认' + Workbench.host.service + '仍在运行，再看结果。' : res.error);
    renderMemberTrash();
    return res && res.ok ? res : null;
  }

  async function restoreTrashedMember(entry) {
    if (trashBusy) return;
    const res = await runTrashAction('正在恢复…', function () { return Workbench.workspace.restoreMember(entry.trashId); });
    if (!res) return;
    U.renderAll();
    els.memberTrashStatus.textContent = '已恢复员工「' + entry.member.name + '」' +
      (res.filesRestored ? '和全部资料。' : '。回收站里没有找到 TA 的资料文件夹。');
  }

  // 彻底删除不能恢复：第一次点只是提示确认，再点一次才删
  async function purgeTrashedMembers(key, trashIds) {
    if (trashBusy) return;
    if (trashConfirm !== key) {
      trashConfirm = key;
      els.memberTrashStatus.textContent = '彻底删除后不能恢复，再点一次确认。';
      renderMemberTrash();
      return;
    }
    const res = await runTrashAction('正在清空，文件较多时需要等一会儿…', function () { return Workbench.workspace.purgeMembers(trashIds); });
    if (!res) return;
    els.memberTrashStatus.textContent = [
      res.purged ? '已彻底删除 ' + res.purged + ' 位员工的资料。' : '',
      res.failed.length ? '「' + res.failed.join('」「') + '」有文件正被打开，没有删除，关闭后可重试。' : '',
      res.leftovers ? '还有少量文件没删掉，稍后会自动接着清。' : '',
    ].join('');
  }

  function bindMemberTrashEvents() {
    els.openMemberTrashBtn.addEventListener('click', function () {
      trashConfirm = '';
      els.memberTrashStatus.textContent = '';
      els.memberTrashDialog.showModal();
      renderMemberTrash();
    });
    els.memberTrashPurgeAllBtn.addEventListener('click', function () {
      purgeTrashedMembers('all', Workbench.store.getTrashedMembers().map(function (entry) { return entry.trashId; }));
    });
  }

  function closeDeleteMemberModal() {
    if (deletingMember) return;
    pendingDeleteMemberId = null;
    els.deleteMemberModalBackdrop.hidden = true;
  }

  async function executeMemberDeletion(deleteFiles) {
    if (!pendingDeleteMemberId || deletingMember) return;
    const member = Workbench.store.getMemberById(pendingDeleteMemberId);
    if (!member) {
      closeDeleteMemberModal();
      return;
    }

    const wsDir = member.workspaceDir || Workbench.store.buildWorkspaceDir(member.name, member.id);
    if (deleteFiles) {
      // 本地服务先把整个文件夹移进回收站，再移除员工；哪一步没成就都不动，可以原样重试
      setMemberDeletionBusy(true);
      els.deleteMemberError.hidden = true;
      const res = await Workbench.workspace.trashMember(member.id, wsDir);
      setMemberDeletionBusy(false);
      if (!res || !res.ok) {
        els.deleteMemberError.textContent = !res || res.offline
          ? '本地服务没有响应，没有收到删除结果。请确认' + Workbench.host.service + '仍在运行，再看员工是否还在名单里。'
          : '员工还没有删除：' + res.error;
        els.deleteMemberError.hidden = false;
        return;
      }
      closeDeleteMemberModal();
      closeMemberModal();
      U.renderAll();
      U.showToast('已删除员工「' + member.name + '」，资料在回收站保留 7 天，可随时恢复', { undoable: false });
      return;
    }

    const removed = Workbench.store.deleteMember(member.id);
    const undoToken = Workbench.store.getUndoToken();
    closeDeleteMemberModal();
    closeMemberModal();
    U.renderAll();
    if (!removed) return;
    const res = await Workbench.workspace.archiveWorkspace(wsDir,
      { employeeId: member.employeeId || '', id: member.id, name: member.name || '' });
    U.showToast('已删除员工「' + member.name + '」，工作目录档案资料已保留' +
      (res && res.ok ? '' : '（归档说明没有写入文件夹）'), { undoable: true, undoToken: undoToken });
  }

  function onMemberModelPicked(chosen) {
    memberFormModel = chosen;
    syncMemberReasoningSelect();
    const inferred = Workbench.modelCatalog.inferMemberMode(chosen);
    if (inferred && inferred !== memberFormModelMode) {
      memberFormModelMode = inferred;
      syncMemberModelModeUI();
    }
  }

  let memberSession = null;

  function loadMemberForm(member) {
    S.memberFormType = member.type === 'ai' ? 'ai' : 'human';
    memberFormEmployeeId = member.employeeId || '';
    memberFormRank = member.rank === 'manager' ? 'manager' : 'specialist';
    memberFormPublishPerm = member.publishPermission || 'auto_create';
    memberFormManagerApproval = member.managerApprovalPermission || 'human_approve';
    memberFormModel = member.defaultModel || '';
    memberFormModelMode = member.modelMode || (member.isImageModel ? 'image' : 'text');
    memberFormTtsVoice = member.ttsVoice || 'Kore';
    memberFormReasoningEffort = member.reasoningEffort || '';
    memberFormVideoSize = member.videoSize || '1280*720';
    memberFormVideoDuration = Number(member.videoDuration) || 5;
    memberFormPermission = member.permissionLevel || 'ask_important';
    S.memberFormAvatar = member.avatarImage || '';
    memberFormAvatarColor = member.avatarColor || '#4f46e5';
    memberFormWorkspaceDir = member.workspaceDir || Workbench.store.buildWorkspaceDir(member.name, member.id, memberFormEmployeeId);
    els.memberNameInput.value = member.name;
    els.memberBioInput.value = member.bio || '';
    els.memberPromptInput.value = member.systemPrompt || '';
  }

  function syncMemberFormUI() {
    syncMemberTypeUI();
    renderMemberWorkspacePanel();
    renderMemberModelPicker();
    syncMemberModelModeUI();
    syncMemberPermissionUI();
    syncMemberRankAndPublishUI();
  }

  function readMemberForm() {
    const rank = els.memberRankSelect && els.memberRankSelect.value === 'manager' ? 'manager' : 'specialist';
    const rankLabel = (Workbench.MEMBER_RANKS && Workbench.MEMBER_RANKS[rank] && Workbench.MEMBER_RANKS[rank].label) || (rank === 'manager' ? '主管' : '专员');

    return {
      name: els.memberNameInput.value.trim(),
      rank: rank,
      role: rankLabel,
      type: S.memberFormType,
      bio: els.memberBioInput.value,
      defaultModel: memberFormModel,
      modelMode: memberFormModelMode,
      isImageModel: memberFormModelMode === 'image',
      ttsVoice: memberFormTtsVoice,
      reasoningEffort: memberFormModelMode === 'text' ? memberFormReasoningEffort : '',
      videoSize: memberFormVideoSize,
      videoDuration: memberFormVideoDuration,
      permissionLevel: memberFormPermission,
      publishPermission: memberFormPublishPerm,
      managerApprovalPermission: memberFormManagerApproval,
      systemPrompt: els.memberPromptInput.value,
      avatarImage: S.memberFormAvatar,
    };
  }

  function openMemberModal(memberId) {
    editingMemberId = memberId || null;
    els.memberNameError.hidden = true;
    els.memberNameInput.classList.remove('input-invalid');

    if (editingMemberId) {
      const member = Workbench.store.getMemberById(editingMemberId);
      if (!member) return;
      els.memberModalTitle.textContent = '编辑人员档案';
      loadMemberForm(member);
      els.memberDeleteBtn.hidden = false;
      if (els.memberEmployeeIdBadge) {
        els.memberEmployeeIdBadge.textContent = memberFormEmployeeId ? ('ID ' + memberFormEmployeeId) : '未分配';
      }
      if (els.memberEmployeeIdBadge) {
        els.memberEmployeeIdBadge.title = '员工永久编号：改名或删除后均保留，便于日后按编号检索历史资料';
      }
    } else {
      els.memberModalTitle.textContent = '新建人员档案';
      S.memberFormType = 'ai';
      memberFormEmployeeId = Workbench.store.peekNextEmployeeId ? Workbench.store.peekNextEmployeeId() : '';
      memberFormRank = 'specialist';
      memberFormPublishPerm = 'auto_create';
      memberFormManagerApproval = 'human_approve';
      memberFormModel = Workbench.store.getEnabledModels()[0] || '';
      memberFormModelMode = 'text';
      memberFormTtsVoice = 'Kore';
      memberFormReasoningEffort = '';
      memberFormVideoSize = '1280*720';
      memberFormVideoDuration = 5;
      memberFormPermission = 'ask_important';
      S.memberFormAvatar = '';
      memberFormAvatarColor = '#4f46e5';
      memberFormWorkspaceDir = '';
      els.memberNameInput.value = '';
      els.memberBioInput.value = '';
      els.memberPromptInput.value = '';
      els.memberDeleteBtn.hidden = true;
      if (els.memberEmployeeIdBadge) {
        els.memberEmployeeIdBadge.textContent = memberFormEmployeeId ? ('ID ' + memberFormEmployeeId) : '编号已满';
      }
      if (els.memberEmployeeIdBadge) {
        els.memberEmployeeIdBadge.title = '员工编号：创建时自动分配并定死（0000~9999，改名与删除后均永久保留）';
      }
    }

    syncMemberFormUI();
    if (!editingMemberId && memberFormModel) {
      const inferredInit = Workbench.modelCatalog.inferMemberMode(memberFormModel);
      if (inferredInit) memberFormModelMode = inferredInit;
      syncMemberModelModeUI();
    }
    applyMemberSectionCollapse();
    if (memberSession) memberSession.close();
    memberSession = editingMemberId ? U.openEditSession({
      kind: 'member', id: editingMemberId, root: els.memberForm, read: readMemberForm,
      fill: function (view) { loadMemberForm(view); syncMemberFormUI(); },
    }) : null;
    els.memberModalBackdrop.hidden = false;
    els.memberNameInput.focus();
  }

  function closeMemberModal() {
    if (memberSession) memberSession.close();
    memberSession = null;
    editingMemberId = null;
    els.memberModalBackdrop.hidden = true;
  }

  function bindMembersEvents() {
    bindMemberTrashEvents();

    // ---------- 人员卡片 & 弹窗事件 ----------
    els.openCreateMemberBtn.addEventListener('click', function () {
      openMemberModal(null);
    });

    els.memberTypePicker.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        S.memberFormType = btn.dataset.type === 'human' ? 'human' : 'ai';
        syncMemberTypeUI();
      });
    });

    if (els.memberModelModePicker) {
      els.memberModelModePicker.querySelectorAll('.permission-chip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          memberFormModelMode = chip.dataset.modelMode || 'text';
          syncMemberModelModeUI();
        });
      });
    }
    if (els.memberReasoningEffortSelect) {
      els.memberReasoningEffortSelect.addEventListener('change', function () {
        memberFormReasoningEffort = els.memberReasoningEffortSelect.value || '';
        syncMemberSectionSummaries();
      });
    }
    if (els.memberTtsVoiceSelect) {
      els.memberTtsVoiceSelect.addEventListener('change', function () {
        memberFormTtsVoice = els.memberTtsVoiceSelect.value || 'Kore';
        syncMemberSectionSummaries();
      });
    }
    if (els.memberVideoSizeSelect) {
      els.memberVideoSizeSelect.addEventListener('change', function () {
        memberFormVideoSize = els.memberVideoSizeSelect.value || '1280*720';
        syncMemberSectionSummaries();
      });
    }
    if (els.memberVideoDurationSelect) {
      els.memberVideoDurationSelect.addEventListener('change', function () {
        memberFormVideoDuration = parseInt(els.memberVideoDurationSelect.value, 10) || 5;
        syncMemberSectionSummaries();
      });
    }

    els.memberPermissionPicker.querySelectorAll('.permission-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        memberFormPermission = chip.dataset.permission || 'ask_important';
        syncMemberPermissionUI();
      });
    });

    if (els.memberRankSelect) {
      els.memberRankSelect.addEventListener('change', function () {
        memberFormRank = els.memberRankSelect.value === 'manager' ? 'manager' : 'specialist';
        syncMemberRankAndPublishUI();
      });
    }

    if (els.memberPublishPermPicker) {
      els.memberPublishPermPicker.querySelectorAll('.permission-chip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          memberFormPublishPerm = chip.dataset.publishPermission || 'auto_create';
          syncMemberRankAndPublishUI();
        });
      });
    }

    els.managerApprovalPermPicker.querySelectorAll('.permission-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        memberFormManagerApproval = chip.dataset.managerApprovalPermission || 'human_approve';
        syncMemberRankAndPublishUI();
      });
    });

    els.memberForm.querySelectorAll('.mp-section').forEach(function (section) {
      const head = section.querySelector('.mp-section-head');
      if (!head) return;
      head.addEventListener('click', function () {
        toggleMemberSection(section.dataset.mpSection);
      });
    });
    els.memberPromptInput.addEventListener('input', syncMemberSectionSummaries);

    els.memberNameInput.addEventListener('input', function () {
      if (els.memberNameInput.value.trim()) {
        els.memberNameError.hidden = true;
        els.memberNameInput.classList.remove('input-invalid');
      }
      renderMemberAvatarPreview();
      renderMemberWorkspacePanel();
    });

    // 打开员工本地工作目录 / 产出文件夹
    const handleOpenMemberDir = async function (subfolder) {
      if (!editingMemberId || !memberFormWorkspaceDir) return;
      const res = await Workbench.workspace.openFolder(memberFormWorkspaceDir, subfolder);
      if (!res || !res.ok) {
        U.showToast('需要本地服务才能直接打开本地文件夹，请' + Workbench.host.restart + '', { undoable: false });
      }
    };
    els.openMemberWorkspaceBtn.addEventListener('click', function () {
      handleOpenMemberDir('');
    });

    // 人员头像上传与恢复默认
    els.uploadMemberAvatarBtn.addEventListener('click', function () {
      els.memberAvatarInput.click();
    });

    els.memberAvatarInput.addEventListener('change', function () {
      const file = els.memberAvatarInput.files && els.memberAvatarInput.files[0];
      if (file) {
        U.handleImageFileForCrop(file, 'memberAvatar');
      }
      els.memberAvatarInput.value = '';
    });

    els.resetMemberAvatarBtn.addEventListener('click', function () {
      S.memberFormAvatar = '';
      renderMemberAvatarPreview();
      U.showToast('已恢复默认头像，点击「保存档案」生效', { undoable: false });
    });

    els.memberForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      const name = els.memberNameInput.value.trim();
      if (!name) {
        els.memberNameError.textContent = '请输入姓名或 AI 代号';
        els.memberNameError.hidden = false;
        els.memberNameInput.classList.add('input-invalid');
        return;
      }

      if (editingMemberId) {
        if (!memberSession) return;
        const prevWsDir = (Workbench.store.getMemberById(editingMemberId) || {}).workspaceDir || '';
        const result = await memberSession.submit();
        if (!result) return;
        if (result.changed) Workbench.workspace.syncMember(result.record, 'profile_updated', prevWsDir);
        U.showToast(!result.changed ? '没有新的修改'
          : prevWsDir && result.record.workspaceDir !== prevWsDir
            ? '已更新档案并同步重命名工作目录为 ' + result.record.workspaceDir
            : '已更新人员档案与工作目录', { undoable: result.changed });
      } else {
        const payload = readMemberForm();
        // 在某个分类里新建，就直接放进这个分类
        const createGid = viewGroupId(memberView);
        if (createGid) payload.groupId = createGid;
        const savedMember = Workbench.store.createMember(payload);
        if (!savedMember) {
          U.showToast('员工编号池（0000~9999）已满，无法继续创建新员工', { undoable: false });
          return;
        }
        const idBit = savedMember.employeeId ? ('（ID ' + savedMember.employeeId + '）') : '';
        U.showToast('已新建人员档案' + idBit + '并分配专属工作目录', { undoable: true });
        Workbench.workspace.syncMember(savedMember, 'member_created', '');
      }

      closeMemberModal();
      U.renderAll();
    });

    els.memberDeleteBtn.addEventListener('click', function () {
      if (!editingMemberId) return;
      openDeleteMemberModal(editingMemberId);
    });

    // 删除员工确认弹窗按钮
    els.deleteMemberCloseBtn.addEventListener('click', closeDeleteMemberModal);
    els.deleteMemberCancelBtn.addEventListener('click', closeDeleteMemberModal);
    els.deleteMemberKeepBtn.addEventListener('click', function () {
      executeMemberDeletion(false);
    });
    els.deleteMemberPurgeBtn.addEventListener('click', function () {
      executeMemberDeletion(true);
    });

    els.memberModalCloseBtn.addEventListener('click', closeMemberModal);
    els.memberCancelBtn.addEventListener('click', closeMemberModal);
  }

  Object.assign(U, {
    bindMembersEvents: bindMembersEvents,
    openMemberModal: openMemberModal,
    renderMemberAvatarPreview: renderMemberAvatarPreview,
    renderMemberModelPicker: renderMemberModelPicker,
    renderMembers: renderMembers,
  });
})(window);

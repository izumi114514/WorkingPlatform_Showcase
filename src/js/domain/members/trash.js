// 员工资料回收站：记录谁被删除、留到什么时候，恢复时把员工、产出索引和任务指派还原。
// 文件夹的移动和清空在 backend/workspace/member_trash.py，两边由它按顺序执行。
window.Workbench.storeModules.trash = function (state, domain) {
  'use strict';
  const { MEMBERS_KEY, MEMBER_OUTPUTS_KEY, TASKS_KEY, STATUS } = domain.constants;
  const MEMBER_TRASH_KEY = 'workbench_member_trash_v1';
  const KEEP_DAYS = 7;

  function getTrashedMembers() {
    try {
      const raw = JSON.parse(domain.storage.storage().getItem(MEMBER_TRASH_KEY) || '[]');
      return (Array.isArray(raw) ? raw : []).filter(function (item) { return item && item.trashId && item.member; });
    } catch (err) {
      return [];
    }
  }

  function trashMember(args) {
    const member = domain.members.getMemberById(args.memberId);
    if (!member) return { error: '这位员工已经不在名单里了，请刷新页面。' };
    if (member.type === 'ai' && domain.members.getMemberDeletionImpact(member.id).running) {
      return { error: '还有任务正在由这位员工执行，请先切断或等它完成。' };
    }
    member.workspaceDir = args.workspaceDir;
    const entry = {
      trashId: args.trashId, member: member, deletedAt: args.now,
      expiresAt: args.now + KEEP_DAYS * 24 * 60 * 60 * 1000,
      outputs: state.memberOutputs[member.workspaceDir] || [],
      taskIds: state.tasks.filter(function (t) { return t.assigneeId === member.id; }).map(function (t) { return t.id; }),
    };
    domain.members.deleteMember(member.id, { deleteFiles: true });
    domain.storage.writeStorage(MEMBER_TRASH_KEY, [entry].concat(getTrashedMembers()));
    return { member: member, expiresAt: entry.expiresAt };
  }

  function restoreMember(args) {
    const list = getTrashedMembers();
    const entry = list.find(function (item) { return item.trashId === args.trashId; });
    if (!entry) return { error: '回收站里已经没有这位员工，请刷新页面。' };
    const member = Object.assign({}, entry.member, { updatedAt: Date.now() });
    if (!domain.members.getMemberById(member.id)) state.members.push(member);
    domain.registry.upsertMemberIdRecord(member, 'active');
    if (entry.outputs.length) {
      state.memberOutputs[member.workspaceDir] = entry.outputs.concat(state.memberOutputs[member.workspaceDir] || []);
      domain.storage.writeStorage(MEMBER_OUTPUTS_KEY, state.memberOutputs);
    }
    // 删除后已经改派给别人的任务不动
    state.tasks.forEach(function (task) {
      if (entry.taskIds.includes(task.id) && !task.assigneeId && task.status !== STATUS.DELETED) task.assigneeId = member.id;
    });
    domain.storage.writeStorage(MEMBERS_KEY, state.members);
    domain.storage.writeStorage(TASKS_KEY, state.tasks);
    dropTrashedMembers({ trashIds: [args.trashId] });
    return { member: member };
  }

  function dropTrashedMembers(args) {
    domain.storage.writeStorage(MEMBER_TRASH_KEY, getTrashedMembers().filter(function (item) {
      return !args.trashIds.includes(item.trashId);
    }));
    return true;
  }

  return {
    getTrashedMembers, trashMember, restoreMember, dropTrashedMembers
  };
};

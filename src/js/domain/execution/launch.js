window.Workbench.storeModules.launch = function (state, domain) {
  'use strict';

  // 启动前的判断只写在这里：页面手动执行、定时、自动工作流、质检重做和后台最后确认都用同一份。

  // 这次实际由谁执行：任务组看当前步骤，普通任务看任务本身
  function getTaskExecutor(task) {
    const step = task && task.isGroup ? domain.groups.getGroupActiveItem(task) : null;
    const id = step ? step.assigneeId : (task && task.assigneeId);
    return id ? (domain.members.getMemberById(id) || null) : null;
  }

  function needsLaunchApproval(member) {
    return Boolean(member) && member.type === 'ai' && member.permissionLevel === 'ask_all';
  }

  // run 直接启动；approval 先转审批；no_model 没绑定模型；human 交给真人（含没有指派）
  function decideLaunch(member, approved) {
    if (!member || member.type !== 'ai') return 'human';
    if (!domain.providers.getMemberModelId(member)) return 'no_model';
    if (needsLaunchApproval(member) && !approved) return 'approval';
    return 'run';
  }

  return {
    getTaskExecutor, needsLaunchApproval, decideLaunch
  };
};

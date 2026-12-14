(function (global) {
  'use strict';

  // 启动关口：后台要启动一次执行，都从这里过。只在本地服务里运行（store_ops.cjs）。
  // openRun 用同一份最新数据核对任务、执行人和权限，并在同一次保存里把结果写到卡片上：
  //   run 启动 / approval 转审批 / remind 提醒真人 / error 起不来 / skip 情况已变化，什么也不动
  // confirmLaunch 是启动模型前的最后确认：记录还在、没被切断才放行。

  const Workbench = (global.Workbench = global.Workbench || {});

  function store() { return Workbench.store; }

  // ---------- 三种自动派发各自的条件与说明 ----------

  function planSchedule(task, args) {
    if (!Workbench.settlement.canDispatchSlot(task, args.slot)) return null;
    return {
      claim: function () { store().markScheduleTriggered(task.id, args.slot); },
      remind: '⏰ 后台定时任务已到设定时间，已自动移入进行中',
      approval: {
        title: '定时任务申请执行许可',
        reason: '该 AI 员工权限设为「向我申请」，定时任务到点后需经负责人审批确认再启动执行。',
      },
      start: {
        scheduledAuto: true, scheduledSlot: args.slot,
        liveStage: '后台定时任务启动中...', summary: '⏰ 后台定时自动派发执行',
      },
      request: { scheduledSlot: args.slot },
      label: '后台定时任务启动',
    };
  }

  function planAutoWorkflow(task, args) {
    if (store().autoWorkflowBlocker(task)) return null;
    const next = store().getGroupActiveItem(task);
    if (!next || next.id !== args.stepId) return null;
    return {
      start: { triggerType: 'auto_workflow', liveStage: '自动工作流：启动下一步...', summary: '⚙ 自动工作流执行下一步' },
      request: { triggerType: 'auto_workflow' },
      label: '自动工作流启动下一步',
    };
  }

  function planQuality(task, args) {
    const follow = store().getQualityFollowUp(task);
    if (!follow || follow.log.id !== args.logId) return null;
    const source = follow.log;
    const record = source.qualityCheck;
    if (follow.kind !== 'retry') {
      return {
        approved: true, // 负责人自己点的「只重新质检」，不重做成品
        handBack: '执行人已改为真人，请人工核对成品。',
        start: {
          triggerType: 'quality_recheck', recheckOfLogId: source.id,
          liveStage: '重新质检：启动中...', summary: '只重新质检',
        },
        request: { triggerType: 'quality_recheck' },
        finishRequest: function (request) {
          request.qualityRecheck = {
            workspaceDir: source.workspaceDir, folderName: source.folderName, output: source.output || '',
          };
        },
        label: '重新质检',
      };
    }
    const note = store().composeQualityNote(record) || record.summary;
    return {
      handBack: '执行人已改为真人，请人工修改，或重新指派后再执行。',
      approval: {
        title: '按质检意见重做前申请许可',
        reason: '该 AI 员工权限设为「向我申请」，自动重做前需经负责人审批确认。',
        reportRetry: { retryError: true, errorNote: note, resumeFolderName: '', qualityLogId: source.id },
      },
      start: {
        triggerType: 'quality_retry', errorNote: note, liveStage: '按质检意见自动重做：启动中...',
        summary: '按质检意见自动重做（第 ' + record.retryNumber + '/' + record.maxRetries + ' 次）',
      },
      request: {
        triggerType: 'quality_retry',
        errorContext: Object.assign({ note: note }, store().getQualityPreviousVersion(task, source.id)),
      },
      label: '按质检意见自动重做',
    };
  }

  const PLANS = { schedule: planSchedule, auto_workflow: planAutoWorkflow, quality: planQuality };

  // ---------- 关口 ----------

  function approvalPayload(member, model, copy) {
    const perm = Workbench.PERMISSION_LEVELS[member.permissionLevel] || Workbench.PERMISSION_LEVELS.ask_all;
    return Object.assign({
      scope: '项目沙盒内（按目录规范整理产出）',
      outsideSandbox: false,
      proposedAction: '批准后将调用 ' + model + ' 启动后台执行。',
      requesterName: member.name,
      requesterRole: member.role,
      permissionLabel: perm.label,
      model: model,
    }, copy);
  }

  function openRun(args) {
    const task = store().getTaskById(args.taskId);
    const plan = task && PLANS[args.kind] ? PLANS[args.kind](task, args) : null;
    if (!plan || (task.isGroup && !store().getGroupActiveItem(task))) return { action: 'skip' };

    const member = store().getTaskExecutor(task);
    const decision = store().decideLaunch(member, plan.approved);
    const reply = function (action, more) {
      return Object.assign({ action: action, taskId: task.id, title: task.title, label: plan.label, member: member }, more);
    };
    if (decision === 'human' && plan.handBack) {
      store().handBackQualityFailure(task.id, plan.handBack);
      return reply('remind');
    }
    if (plan.claim) plan.claim();
    if (decision === 'human') {
      const reminded = store().startTaskExecution(task.id, {
        executorName: (member && member.name) || '未指派', executorRole: (member && member.role) || '',
        executorType: 'human', model: '人工执行', scheduledSlot: args.slot, skipSnapshot: true, summary: plan.remind,
      });
      return reply(reminded ? 'remind' : 'skip');
    }

    const model = store().getMemberModelId(member);
    const started = store().startTaskExecution(task.id, Object.assign({
      executorName: member.name || 'AI 员工', executorRole: member.role || '', executorType: 'ai', model: model, skipSnapshot: true,
    }, plan.start));
    if (!started) return { action: 'skip' };
    const logId = started.log.id;
    const fail = function (reason) {
      store().reportTaskError(task.id, {
        logId: logId, title: plan.label + '失败', reason: reason,
        humanAction: '请检查执行人的模型配置后，点击「按说明重新执行」。',
        source: 'runtime', reporterName: member.name, reporterRole: member.role, model: model,
      });
      return reply('error', { logId: logId, error: reason });
    };
    if (decision === 'no_model') return fail('请先在「人员」中为「' + member.name + '」绑定模型。');
    if (decision === 'approval') {
      store().requestTaskApproval(task.id, approvalPayload(member, model, Object.assign({ logId: logId }, plan.approval)));
      return reply('approval', { logId: logId });
    }

    let request;
    try {
      // 与手动执行用同一个入口拼装请求，自动执行才不会少带素材、动效模式、前序产出或任务组步骤
      request = Workbench.gemini.buildAgentRequest(store().getTaskById(task.id), member, Object.assign({
        roundNumber: started.log.roundNumber, stepNumber: started.log.stepNumber,
      }, plan.request));
    } catch (err) {
      return fail(String((err && err.message) || err));
    }
    if (plan.finishRequest) plan.finishRequest(request);
    request.logId = logId;
    store().markBackendSubmission(task.id, logId);
    return reply('run', { logId: logId, model: model, request: request });
  }

  // 启动模型前的最后确认。返回空文字表示放行，否则是没有启动的原因。
  // 页面发起的执行还要再核对执行人和权限：页面手里的可能是旧数据。自动派发刚在 openRun 里核对过。
  function confirmLaunch(args) {
    const task = store().getTaskById(args.taskId);
    if (!task || task.status === Workbench.STATUS.DELETED) return '任务已被删除，后台任务没有启动。';
    const log = (task.executionLogs || []).find(function (entry) { return entry.id === args.logId; });
    if (!log) return '执行记录还没有保存到本地服务，后台任务没有启动，请重新执行。';
    const waiting = log.status === 'running' || (args.resume && log.status === 'awaiting_approval');
    if (!waiting || log.stopRequest) return '这次执行已被切断或取代，后台任务没有启动。';
    if (!args.manual || args.resume) return '';

    const member = store().getTaskExecutor(task);
    if (((member && member.id) || '') !== (args.memberId || '')) {
      store().cancelTaskRuns(task.id, [log.id], { summary: '启动前执行人已更换，本次没有启动' });
      return '启动前执行人已更换，本次没有启动，请重新执行。';
    }
    if (store().decideLaunch(member, args.approved) === 'approval') {
      const retry = log.triggerType === 'error_retry';
      store().requestTaskApproval(task.id, approvalPayload(member, log.model, {
        logId: log.id,
        title: '申请任务执行许可',
        reason: '该 AI 员工权限已改为「向我申请」，启动执行前需经负责人审批确认。',
        reportRetry: retry ? {
          retryError: true, errorNote: (log.inputSnapshot && log.inputSnapshot.errorNote) || '',
          resumeFolderName: args.resumeFolderName || '', qualityLogId: '',
        } : null,
      }));
      return '执行人的权限已改为「向我申请」，本次已转为等待审批。';
    }
    return '';
  }

  Workbench.launchGate = { openRun: openRun, confirmLaunch: confirmLaunch };
})(typeof window !== 'undefined' ? window : globalThis);

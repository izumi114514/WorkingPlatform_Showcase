// 审批及报错记录和处理面板。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  function createRecordKvRow(labelText, valueText, isStrong) {
    const row = document.createElement('div');
    row.className = 'approval-kv';
    const k = document.createElement('span');
    k.className = 'approval-k';
    k.textContent = labelText;
    const v = document.createElement('span');
    v.className = 'approval-v' + (isStrong ? ' strong' : '');
    v.textContent = valueText;
    row.append(k, v);
    return row;
  }

  function formatRecordRoundLabel(roundNumber, stepNumber) {
    if (!roundNumber || roundNumber < 1) return '';
    return '第 ' + roundNumber + ' 轮 · Step ' + (stepNumber && stepNumber >= 1 ? stepNumber : 1);
  }

  function collectTaskApprovalRecords(task) {
    const logs = Array.isArray(task && task.executionLogs) ? task.executionLogs : [];
    const parsed = Workbench.store.resolveLogsRoundSteps(logs);
    const resolvedNewestFirst = (parsed && Array.isArray(parsed.chrono)) ? parsed.chrono.slice().reverse() : [];
    const entries = [];

    resolvedNewestFirst.forEach(function (item, idx) {
      const log = item.log;
      if (!log) return;
      const snap = log.approvalSnapshot;
      if (!snap && log.status !== 'awaiting_approval') return;
      entries.push({
        id: log.id || ('appr_log_' + idx),
        roundNumber: item.roundNumber || 0,
        stepNumber: item.stepNumber || 0,
        title: (snap && snap.title) || '权限审批申请',
        reason: (snap && snap.reason) || log.summary || '按执行基准需要负责人确认',
        scope: (snap && snap.scope) || '项目工作区',
        outsideSandbox: Boolean(snap && snap.outsideSandbox),
        proposedAction: (snap && snap.proposedAction) || '获批后按规范继续执行任务',
        requesterName: (snap && snap.requesterName) || log.executorName || 'AI 员工',
        permissionLabel: (snap && snap.permissionLabel) || '',
        model: (snap && snap.model) || log.model || '',
        status: (snap && snap.status) || (log.status === 'awaiting_approval' ? 'pending' : 'approved'),
        requestedAt: (snap && snap.requestedAt) || log.startedAt || log.endedAt || 0,
        resolvedAt: (snap && snap.resolvedAt) || null,
        decisionNote: (snap && snap.decisionNote) || '',
        pendingPublishTasks: Array.isArray(snap && snap.pendingPublishTasks) ? snap.pendingPublishTasks : [],
        publishApprovalOnly: Boolean(snap && snap.publishApprovalOnly),
        isActivePending: false,
        orderIdx: idx,
      });
    });

    entries.sort(function (a, b) {
      if ((b.requestedAt || 0) !== (a.requestedAt || 0)) {
        return (b.requestedAt || 0) - (a.requestedAt || 0);
      }
      return a.orderIdx - b.orderIdx;
    });

    const cur = task && task.approval;
    if (cur) {
      const matchIdx = entries.findIndex(function (e) {
        if (cur.requestedAt && e.requestedAt && Math.abs(e.requestedAt - cur.requestedAt) <= 5000) {
          return true;
        }
        return e.title === (cur.title || '权限审批申请') && e.reason === (cur.reason || '');
      });
      if (matchIdx !== -1) {
        const target = entries[matchIdx];
        target.id = cur.id || target.id;
        target.status = cur.status || target.status;
        target.title = cur.title || target.title;
        target.reason = cur.reason || target.reason;
        target.scope = cur.scope || target.scope;
        target.outsideSandbox = Boolean(cur.outsideSandbox);
        target.proposedAction = cur.proposedAction || target.proposedAction;
        target.requesterName = cur.requesterName || target.requesterName;
        target.permissionLabel = cur.permissionLabel || target.permissionLabel;
        target.model = cur.model || target.model;
        target.requestedAt = cur.requestedAt || target.requestedAt;
        target.resolvedAt = cur.resolvedAt || target.resolvedAt;
        target.decisionNote = cur.decisionNote || target.decisionNote;
        target.pendingPublishTasks = Array.isArray(cur.pendingPublishTasks) ? cur.pendingPublishTasks : (target.pendingPublishTasks || []);
        target.publishApprovalOnly = Boolean(cur.publishApprovalOnly);
        target.isActivePending = cur.status === 'pending';
        if (matchIdx > 0 && target.isActivePending) {
          entries.splice(matchIdx, 1);
          entries.unshift(target);
        }
      } else {
        entries.unshift({
          id: cur.id || 'appr_cur',
          roundNumber: 0,
          stepNumber: 0,
          title: cur.title || '权限审批申请',
          reason: cur.reason || '按执行基准需要负责人确认',
          scope: cur.scope || '项目工作区',
          outsideSandbox: Boolean(cur.outsideSandbox),
          proposedAction: cur.proposedAction || '获批后按规范继续执行任务',
          requesterName: cur.requesterName || 'AI 员工',
          permissionLabel: cur.permissionLabel || '',
          model: cur.model || '',
          status: cur.status || 'pending',
          requestedAt: cur.requestedAt || 0,
          resolvedAt: cur.resolvedAt || null,
          decisionNote: cur.decisionNote || '',
          pendingPublishTasks: Array.isArray(cur.pendingPublishTasks) ? cur.pendingPublishTasks : [],
          publishApprovalOnly: Boolean(cur.publishApprovalOnly),
          isActivePending: cur.status === 'pending',
          orderIdx: -1,
        });
      }
    }

    return entries;
  }

  function collectTaskErrorRecords(task) {
    const logs = Array.isArray(task && task.executionLogs) ? task.executionLogs : [];
    const parsed = Workbench.store.resolveLogsRoundSteps(logs);
    const resolvedNewestFirst = (parsed && Array.isArray(parsed.chrono)) ? parsed.chrono.slice().reverse() : [];
    const entries = [];

    resolvedNewestFirst.forEach(function (item, idx) {
      const log = item.log;
      if (!log) return;
      const snap = log.errorSnapshot;
      const isRejectedApprovalOnly = Boolean(
        !snap && log.approvalSnapshot && log.approvalSnapshot.status === 'rejected'
      );
      if (isRejectedApprovalOnly) return;
      // 质检不合格、已自动重做的，记在「质检」页签，不算报错
      if (log.qualityCheck && log.qualityCheck.action === 'retry') return;
      if (!snap && log.status !== 'failed') return;

      let fallbackTitle = '遇到无法解决的阻塞问题';
      let fallbackReason = String(log.error || '').trim();
      if (!snap && fallbackReason.indexOf('：') !== -1) {
        const splitIdx = fallbackReason.indexOf('：');
        const head = fallbackReason.slice(0, splitIdx).trim();
        const tail = fallbackReason.slice(splitIdx + 1).trim();
        if (head && tail && head.length <= 28) {
          fallbackTitle = head;
          fallbackReason = tail;
        }
      }

      entries.push({
        id: log.id || ('err_log_' + idx),
        roundNumber: item.roundNumber || 0,
        stepNumber: item.stepNumber || 0,
        title: (snap && snap.title) || fallbackTitle,
        reason: (snap && snap.reason) || fallbackReason || '请查看历程执行日志了解具体报错信息',
        humanAction: (snap && snap.humanAction) || '',
        reporterName: (snap && snap.reporterName) || log.executorName || 'AI 员工',
        model: (snap && snap.model) || log.model || '',
        status: (snap && snap.status) || 'superseded',
        reportedAt: (snap && snap.reportedAt) || log.endedAt || log.startedAt || 0,
        resolvedAt: (snap && snap.resolvedAt) || null,
        resolutionNote: (snap && snap.resolutionNote) || '',
        isActiveOpen: false,
        orderIdx: idx,
      });
    });

    entries.sort(function (a, b) {
      if ((b.reportedAt || 0) !== (a.reportedAt || 0)) {
        return (b.reportedAt || 0) - (a.reportedAt || 0);
      }
      return a.orderIdx - b.orderIdx;
    });

    const cur = task && task.errorReport;
    if (cur) {
      const matchIdx = entries.findIndex(function (e) {
        if (cur.reportedAt && e.reportedAt && Math.abs(e.reportedAt - cur.reportedAt) <= 5000) {
          return true;
        }
        return e.title === (cur.title || '') && e.reason === (cur.reason || '');
      });
      if (matchIdx !== -1) {
        const target = entries[matchIdx];
        target.id = cur.id || target.id;
        target.status = cur.status || target.status;
        target.title = cur.title || target.title;
        target.reason = cur.reason || target.reason;
        target.humanAction = cur.humanAction || target.humanAction;
        target.reporterName = cur.reporterName || target.reporterName;
        target.model = cur.model || target.model;
        target.reportedAt = cur.reportedAt || target.reportedAt;
        target.resolvedAt = cur.resolvedAt || target.resolvedAt;
        target.resolutionNote = cur.resolutionNote || target.resolutionNote;
        target.isActiveOpen = cur.status === 'open';
        if (matchIdx > 0 && target.isActiveOpen) {
          entries.splice(matchIdx, 1);
          entries.unshift(target);
        }
      } else {
        entries.unshift({
          id: cur.id || 'err_cur',
          roundNumber: 0,
          stepNumber: 0,
          title: cur.title || '遇到无法解决的阻塞问题',
          reason: cur.reason || '请查看历程执行日志了解具体报错信息',
          humanAction: cur.humanAction || '',
          reporterName: cur.reporterName || 'AI 员工',
          model: cur.model || '',
          status: cur.status || 'open',
          reportedAt: cur.reportedAt || 0,
          resolvedAt: cur.resolvedAt || null,
          resolutionNote: cur.resolutionNote || '',
          isActiveOpen: cur.status === 'open',
          orderIdx: -1,
        });
      }
    }

    return entries;
  }

  function renderModalApproval(task) {
    const records = collectTaskApprovalRecords(task);
    const activePending = records.find(function (r) { return r.isActivePending; }) || null;
    const historyRecords = activePending
      ? records.filter(function (r) { return r !== activePending; })
      : records;

    U.setTaskTabNotice(els.taskTabApprovalMarker, Boolean(activePending), '审批，有待处理申请');
    if (els.taskTabApprovalCount) {
      els.taskTabApprovalCount.hidden = records.length === 0;
      els.taskTabApprovalCount.textContent = records.length > 0 ? String(records.length) : '';
    }

    els.modalApprovalEmpty.hidden = records.length > 0;
    if (els.modalApprovalSummaryBar) {
      els.modalApprovalSummaryBar.hidden = records.length === 0;
      if (records.length > 0) {
        els.modalApprovalSummaryBar.textContent =
          '共 ' + records.length + ' 条审批记录 · 按时间倒序（最新在前）';
      }
    }

    if (activePending) {
      els.modalApprovalSection.hidden = false;
      els.modalApprovalSection.classList.remove('is-handled');
      els.modalApprovalCaption.textContent = U.supervisorIsHandling(task, 'approval') ? 'AI 主管正在审批' : '⚠ 需要审批';
      if (els.modalApprovalRoundBadge) {
        const roundLbl = formatRecordRoundLabel(activePending.roundNumber, activePending.stepNumber);
        els.modalApprovalRoundBadge.hidden = !roundLbl;
        els.modalApprovalRoundBadge.textContent = roundLbl;
      }
      els.modalApprovalSandboxBadge.hidden = !activePending.outsideSandbox;
      els.modalApprovalTime.textContent = activePending.requestedAt
        ? ('申请于 ' + U.formatTimeWithSeconds(activePending.requestedAt))
        : '';
      els.modalApprovalRequester.textContent =
        activePending.requesterName +
        (activePending.permissionLabel ? '（当前权限：' + activePending.permissionLabel + '）' : '');
      els.modalApprovalTitle.textContent = activePending.title || '权限审批申请';
      els.modalApprovalReason.textContent = activePending.reason || '按执行基准需要负责人确认';
      els.modalApprovalScope.textContent = activePending.scope || '项目工作区';
      els.modalApprovalAction.textContent = activePending.proposedAction || '获批后按规范继续执行任务';

      const pubList = Array.isArray(activePending.pendingPublishTasks) ? activePending.pendingPublishTasks : [];
      if (els.modalApprovalPublishBox && els.modalApprovalPublishList) {
        els.modalApprovalPublishList.textContent = '';
        if (pubList.length > 0) {
          els.modalApprovalPublishBox.hidden = false;
          pubList.forEach(function (item, idx) {
            const card = document.createElement('div');
            card.className = 'approval-publish-item';

            const topRow = document.createElement('div');
            topRow.className = 'approval-publish-item-top';

            const titleEl = document.createElement('span');
            titleEl.className = 'approval-publish-item-title';
            titleEl.textContent = (idx + 1) + '. ' + (item.title || '未命名任务');

            const priKey = Workbench.PRIORITY_META[item.priority] ? item.priority : 'normal';
            const priPill = document.createElement('span');
            priPill.className = 'priority-pill ' + priKey;
            const priDot = document.createElement('span');
            priDot.className = 'priority-dot ' + priKey;
            priPill.appendChild(priDot);
            priPill.appendChild(document.createTextNode(Workbench.PRIORITY_META[priKey].label));

            topRow.append(titleEl, priPill);
            card.appendChild(topRow);

            const metaBits = [];
            if (item.assigneeName) metaBits.push('👤 指派：' + item.assigneeName);
            if (item.categoryName) metaBits.push('🏷 类别：' + item.categoryName);
            if (item.sourceFile) metaBits.push('📄 绑定文件：' + item.sourceFile);
            if (metaBits.length > 0) {
              const metaRow = document.createElement('div');
              metaRow.className = 'approval-publish-item-meta';
              metaRow.textContent = metaBits.join(' · ');
              card.appendChild(metaRow);
            }

            if (item.note) {
              const noteEl = document.createElement('p');
              noteEl.className = 'approval-publish-item-note';
              noteEl.textContent = item.note.length > 180 ? (item.note.slice(0, 180) + '…') : item.note;
              card.appendChild(noteEl);
            }
            els.modalApprovalPublishList.appendChild(card);
          });
        } else {
          els.modalApprovalPublishBox.hidden = true;
        }
      }
      const extraRounds = Number(task.approval && task.approval.extraToolRounds) || 0;
      els.approveTaskBtn.textContent = extraRounds
        ? ('✓ 批准追加 ' + extraRounds + ' 轮')
        : (activePending.publishApprovalOnly && pubList.length > 0)
        ? ('✓ 批准并发布任务（' + pubList.length + ' 条）')
        : '✓ 批准并继续执行';

      els.modalApprovalControls.hidden = false;
      if (els.modalApprovalNote.dataset.recordId !== activePending.id) els.modalApprovalNote.value = '';
      els.modalApprovalNote.dataset.recordId = activePending.id;
      els.modalApprovalResolvedBar.hidden = true;
    } else {
      els.modalApprovalSection.hidden = true;
    }

    if (els.modalApprovalHistoryList) {
      els.modalApprovalHistoryList.textContent = '';
      els.modalApprovalHistoryList.hidden = historyRecords.length === 0;
      historyRecords.forEach(function (rec) {
        const card = document.createElement('article');
        card.className = 'record-history-card is-approval-record';

        const head = document.createElement('div');
        head.className = 'approval-section-head';
        const titleRow = document.createElement('div');
        titleRow.className = 'approval-title-row';

        const statusPill = document.createElement('span');
        if (rec.status === 'approved') {
          statusPill.className = 'record-status-pill is-approved';
          statusPill.textContent = '✓ 已批准';
        } else if (rec.status === 'rejected') {
          statusPill.className = 'record-status-pill is-rejected';
          statusPill.textContent = '✕ 已驳回';
        } else {
          statusPill.className = 'record-status-pill';
          statusPill.textContent = '审批记录';
        }
        titleRow.appendChild(statusPill);

        const roundLbl = formatRecordRoundLabel(rec.roundNumber, rec.stepNumber);
        if (roundLbl) {
          const rb = document.createElement('span');
          rb.className = 'record-round-badge';
          rb.textContent = roundLbl;
          titleRow.appendChild(rb);
        }
        if (rec.outsideSandbox) {
          const sb = document.createElement('span');
          sb.className = 'approval-sandbox-badge';
          sb.textContent = '沙盒外改动申请';
          titleRow.appendChild(sb);
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'modal-time';
        timeEl.textContent = rec.requestedAt ? ('申请于 ' + U.formatTimeWithSeconds(rec.requestedAt)) : '';
        head.append(titleRow, timeEl);

        const box = document.createElement('div');
        box.className = 'approval-detail-box';
        const requesterText =
          rec.requesterName +
          (rec.permissionLabel ? '（当前权限：' + rec.permissionLabel + '）' : (rec.model ? '（模型：' + rec.model + '）' : ''));
        box.appendChild(createRecordKvRow('申请人', requesterText, false));
        box.appendChild(createRecordKvRow('申请事项', rec.title || '权限审批申请', true));
        box.appendChild(createRecordKvRow('触发原因', rec.reason || '按执行基准需要负责人确认', false));
        box.appendChild(createRecordKvRow('影响范围', rec.scope || '项目工作区', false));
        if (rec.proposedAction) {
          box.appendChild(createRecordKvRow('建议方案', rec.proposedAction, false));
        }

        const bar = document.createElement('div');
        bar.className = 'approval-resolved-bar ' + (rec.status === 'rejected' ? 'rejected' : 'approved');
        if (rec.status === 'approved' || rec.status === 'rejected') {
          const prefix = rec.status === 'approved' ? '✓ 已于 ' : '✕ 已于 ';
          const verdict = rec.status === 'approved' ? ' 批准执行' : ' 驳回申请';
          bar.textContent =
            (rec.resolvedAt ? (prefix + U.formatTimeWithSeconds(rec.resolvedAt) + verdict) : (rec.status === 'approved' ? '✓ 已批准执行' : '✕ 已驳回申请')) +
            (rec.decisionNote ? ' · 意见：' + rec.decisionNote : '');
        } else {
          bar.textContent = '历史审批记录（后续已重新执行）';
        }

        card.append(head, box, bar);
        els.modalApprovalHistoryList.appendChild(card);
      });
    }
  }

  function renderModalErrorReport(task) {
    const records = collectTaskErrorRecords(task);
    const activeOpen = records.find(function (r) { return r.isActiveOpen; }) || null;
    const historyRecords = activeOpen
      ? records.filter(function (r) { return r !== activeOpen; })
      : records;

    U.setTaskTabNotice(els.taskTabErrorMarker, Boolean(activeOpen), '报错，有待处理问题');
    if (els.taskTabErrorCount) {
      els.taskTabErrorCount.hidden = records.length === 0;
      els.taskTabErrorCount.textContent = records.length > 0 ? String(records.length) : '';
    }

    els.modalErrorEmpty.hidden = records.length > 0;
    if (els.modalErrorSummaryBar) {
      els.modalErrorSummaryBar.hidden = records.length === 0;
      if (records.length > 0) {
        els.modalErrorSummaryBar.textContent =
          '共 ' + records.length + ' 条报错记录 · 按时间倒序（最新在前）';
      }
    }

    if (activeOpen) {
      els.modalErrorSection.hidden = false;
      els.modalErrorSection.classList.remove('is-handled');
      const fromQuality = Boolean(task.errorReport && task.errorReport.source === 'quality');
      els.modalErrorCaption.textContent = U.supervisorIsHandling(task, 'error')
        ? '执行报错 · AI 主管处理中' : (fromQuality ? '⛔ 质检没过 · 需要你处理' : '⛔ 执行报错 · 需人工处理');
      if (els.modalErrorRoundBadge) {
        const roundLbl = formatRecordRoundLabel(activeOpen.roundNumber, activeOpen.stepNumber);
        els.modalErrorRoundBadge.hidden = !roundLbl;
        els.modalErrorRoundBadge.textContent = roundLbl;
      }
      els.modalErrorTime.textContent = activeOpen.reportedAt
        ? ('报错于 ' + U.formatTimeWithSeconds(activeOpen.reportedAt))
        : '';
      els.modalErrorReporter.textContent =
        (activeOpen.reporterName || 'AI 员工') +
        (activeOpen.model ? '（模型：' + activeOpen.model + '）' : '');
      els.modalErrorTitle.textContent = activeOpen.title || '遇到无法解决的阻塞问题';
      els.modalErrorReason.textContent = activeOpen.reason || '请查看历程执行日志了解具体报错信息';
      els.modalErrorAction.textContent = activeOpen.humanAction || '请负责人修改任务要求、补充资料或手动处理';
      els.modalErrorControls.hidden = false;
      // 任务组才有「从断点重新执行」：至少有一步能作为起点（已完成的步骤或当前报错这一步）
      if (els.resolveErrorRewindBtn) els.resolveErrorRewindBtn.hidden = !task.isGroup;
      const qualityNote = U.renderQualityErrorActions(task);
      // 质检不合格时先填好修改意见，可以改完再让执行人重做
      if (els.modalErrorNote.dataset.recordId !== activeOpen.id) els.modalErrorNote.value = qualityNote;
      els.modalErrorNote.dataset.recordId = activeOpen.id;
      els.modalErrorResolvedBar.hidden = true;
    } else {
      els.modalErrorSection.hidden = true;
    }

    if (els.modalErrorHistoryList) {
      els.modalErrorHistoryList.textContent = '';
      els.modalErrorHistoryList.hidden = historyRecords.length === 0;
      historyRecords.forEach(function (rec) {
        const card = document.createElement('article');
        card.className = 'record-history-card is-error-record';

        const head = document.createElement('div');
        head.className = 'approval-section-head';
        const titleRow = document.createElement('div');
        titleRow.className = 'approval-title-row';

        const statusPill = document.createElement('span');
        if (rec.status === 'retried') {
          statusPill.className = 'record-status-pill is-retried';
          statusPill.textContent = '↻ 已重派重试';
        } else if (rec.status === 'resolved') {
          statusPill.className = 'record-status-pill is-resolved';
          statusPill.textContent = '✓ 已人工处理';
        } else {
          statusPill.className = 'record-status-pill';
          statusPill.textContent = '历史报错';
        }
        titleRow.appendChild(statusPill);

        const roundLbl = formatRecordRoundLabel(rec.roundNumber, rec.stepNumber);
        if (roundLbl) {
          const rb = document.createElement('span');
          rb.className = 'record-round-badge';
          rb.textContent = roundLbl;
          titleRow.appendChild(rb);
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'modal-time';
        timeEl.textContent = rec.reportedAt ? ('报错于 ' + U.formatTimeWithSeconds(rec.reportedAt)) : '';
        head.append(titleRow, timeEl);

        const box = document.createElement('div');
        box.className = 'error-detail-box';
        box.appendChild(createRecordKvRow(
          '上报员工',
          (rec.reporterName || 'AI 员工') + (rec.model ? '（模型：' + rec.model + '）' : ''),
          false
        ));
        box.appendChild(createRecordKvRow('报错摘要', rec.title || '遇到无法解决的阻塞问题', true));
        box.appendChild(createRecordKvRow('原因详情', rec.reason || '请查看历程执行日志了解具体报错信息', false));
        if (rec.humanAction) {
          box.appendChild(createRecordKvRow('处理建议', rec.humanAction, false));
        }

        const bar = document.createElement('div');
        bar.className = 'approval-resolved-bar approved';
        if (rec.status === 'retried') {
          bar.textContent =
            (rec.resolvedAt ? ('✓ 已于 ' + U.formatTimeWithSeconds(rec.resolvedAt) + ' 补充指引并重新派发') : '✓ 已重新派发执行') +
            (rec.resolutionNote ? ' · 说明：' + rec.resolutionNote : '');
        } else if (rec.status === 'resolved') {
          bar.textContent =
            (rec.resolvedAt ? ('✓ 已于 ' + U.formatTimeWithSeconds(rec.resolvedAt) + ' 标记由人工接手处理') : '✓ 已标记由人工接手处理') +
            (rec.resolutionNote ? ' · 说明：' + rec.resolutionNote : '');
        } else {
          bar.textContent = '历史报错记录（后续已重新执行）';
        }

        card.append(head, box, bar);
        els.modalErrorHistoryList.appendChild(card);
      });
    }
  }

  Object.assign(U, {
    renderModalApproval: renderModalApproval,
    renderModalErrorReport: renderModalErrorReport,
  });
})(window);

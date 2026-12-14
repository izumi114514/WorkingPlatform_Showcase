// AI 质检：「交付要求」下方的质检设置、任务详情的「质检」页签、报错面板里的「仍然放行 / 只重新质检」。
// 能不能当质检员、怎么算通过、能重做几次，规则都在 store.js，这里只负责显示和收集选择。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;


  function make(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  // ---------- 质检设置：新建 / 编辑任务和任务组步骤共用 ----------

  // sources：{ assignee: 执行人下拉框, contract: 交付要求那一块 }，它们变了要重新给提醒
  function renderQualityCheckFields(box, check, sources) {
    if (!box) return;
    const store = Workbench.store;
    const current = store.normalizeQualityCheck(check) || {};
    box.innerHTML = '';

    const row = make('div', 'field-row');
    const label = make('span', 'field-label', 'AI 质检');
    label.id = box.id + 'Label';
    const reviewer = make('select', 'field-select quality-reviewer');
    reviewer.setAttribute('aria-labelledby', label.id);
    reviewer.appendChild(new Option('不质检', ''));
    let listed = false;
    store.getMembers().forEach(function (member) {
      const issue = store.getQualityReviewerIssue(member);
      if (issue && member.id !== current.memberId) return;
      reviewer.appendChild(new Option(member.name + (issue ? '（不能质检）' : ''), member.id));
      if (member.id === current.memberId) listed = true;
    });
    if (current.memberId && !listed) reviewer.appendChild(new Option('已移除的员工', current.memberId));
    reviewer.value = current.memberId || '';
    row.append(label, reviewer);

    const detail = make('div', 'quality-detail');
    const failRow = make('div', 'field-row');
    const failLabel = make('span', 'field-label', '不合格时');
    failLabel.id = box.id + 'FailLabel';
    const failBox = make('div', 'quality-fail');
    const onFail = make('select', 'field-select quality-on-fail');
    onFail.setAttribute('aria-labelledby', failLabel.id);
    onFail.append(new Option('报错给我处理', 'human'), new Option('自动提供修改意见并重做', 'retry'));
    onFail.value = current.onFail || 'human';
    const retries = make('select', 'field-select quality-retries');
    retries.setAttribute('aria-label', '最多自动重做几次');
    for (let n = 1; n <= store.QUALITY_RETRY_MAX; n += 1) retries.appendChild(new Option('最多 ' + n + ' 次', String(n)));
    retries.value = String(current.maxRetries || store.QUALITY_RETRY_DEFAULT);
    failBox.append(onFail, retries);
    failRow.append(failLabel, failBox);

    const focus = make('textarea', 'field-textarea quality-focus');
    focus.rows = 2;
    focus.maxLength = 500;
    focus.placeholder = '质检重点（选填），例如：数字要和来源一致；标题不超过 20 字';
    focus.setAttribute('aria-label', '质检重点');
    focus.value = current.focus || '';
    const notes = make('ul', 'quality-notes');
    detail.append(failRow, focus, notes);

    const help = make('p', 'helper-text');

    function sync() {
      const member = reviewer.value ? store.getMemberById(reviewer.value) : null;
      const on = Boolean(reviewer.value);
      detail.hidden = !on;
      retries.hidden = onFail.value !== 'retry';
      help.textContent = on
        ? (onFail.value === 'retry'
          ? '只重做当前这一步；次数用完仍不合格，会报错给你处理。'
          : '合格就继续往下走，不合格停下来等你处理。')
        : '选一位 AI 员工，在交付前对照任务要求检查成品。';
      notes.textContent = '';
      if (!on) return;
      const lines = [];
      const issue = store.getQualityReviewerIssue(member);
      if (issue) {
        lines.push(issue + '。');
      } else {
        if (!store.getQualityReviewerAbilities(member).known) {
          lines.push('「' + member.name + '」的模型没有登记能看哪些内容，按只能看文字处理。');
        }
        const formatSelect = sources && sources.contract && sources.contract.querySelector('.delivery-format');
        const coverage = store.getQualityCoverageNote(member, formatSelect ? formatSelect.value : '');
        if (coverage) lines.push(coverage + '。');
      }
      const doerId = sources && sources.assignee ? sources.assignee.value : '';
      const doer = doerId ? store.getMemberById(doerId) : null;
      if (doerId && doerId === reviewer.value) lines.push('质检员和执行人是同一位，自己查自己容易漏，建议换一位。');
      if (doer && doer.type !== 'ai') lines.push('执行人不是 AI 员工，人工提交的结果不做 AI 质检。');
      lines.forEach(function (line) { notes.appendChild(make('li', '', line)); });
    }

    // 执行人、交付格式的控件一直在，只绑定一次
    box.syncQuality = sync;
    if (!box.dataset.bound) {
      box.dataset.bound = '1';
      [sources && sources.assignee, sources && sources.contract].forEach(function (node) {
        if (node) node.addEventListener('change', function () { box.syncQuality(); });
      });
    }
    reviewer.addEventListener('change', sync);
    onFail.addEventListener('change', sync);
    box.append(row, detail, help);
    sync();
  }

  function readQualityCheckFields(box) {
    const pick = function (cls) { return box && box.querySelector('.' + cls); };
    if (!pick('quality-reviewer')) return null;
    return Workbench.store.normalizeQualityCheck({
      memberId: pick('quality-reviewer').value,
      onFail: pick('quality-on-fail').value,
      maxRetries: pick('quality-retries').value,
      focus: pick('quality-focus').value,
    });
  }

  // ---------- 质检记录 ----------

  const STATUS_LABELS = { passed: '质检通过', failed: '质检未通过', error: '质检没有完成' };

  function nthText(entry) {
    const where = entry.groupStepNumber
      ? '第 ' + entry.groupStepNumber + ' 步' + (entry.groupStepTitle ? '「' + entry.groupStepTitle + '」' : '')
      : '第 ' + entry.roundNumber + ' 轮';
    return where + ' · 第 ' + entry.nth + ' 次质检';
  }

  // 这次质检之后怎么处理的
  function followUpText(task, log) {
    const record = log.qualityCheck;
    if (record.status === 'passed') return '已放行';
    if (record.action === 'retry') {
      return '已把意见发给执行人自动重做（第 ' + record.retryNumber + '/' + record.maxRetries + ' 次）';
    }
    if (record.action === 'released') {
      return '你已放行' + (record.releasedAt ? '（' + U.formatTimeWithSeconds(record.releasedAt) + '）' : '') +
        (record.releaseNote ? '：' + record.releaseNote : '');
    }
    if (record.action === 'recheck') return '已安排重新质检';
    const snap = log.errorSnapshot || {};
    if (snap.status !== 'retried' && snap.status !== 'resolved') return '等你处理';
    // 之后又执行过的算重新执行；说明和质检意见一样时不重复显示
    const rerun = snap.status === 'retried' || (task.executionLogs || []).indexOf(log) > 0;
    const note = String(snap.resolutionNote || '').trim();
    const same = note === Workbench.store.composeQualityNote(record).trim();
    return (rerun ? (same ? '已按质检意见重新执行' : '已重新执行') : '已由人工处理') + (note && !same ? '：' + note : '');
  }

  function kvRow(name, value) {
    const row = make('div', 'approval-kv');
    const body = make('span', 'approval-v');
    if (typeof value === 'string') body.textContent = value;
    else body.appendChild(value);
    row.append(make('span', 'approval-k', name), body);
    return row;
  }

  function renderIssues(issues) {
    const list = make('ol', 'quality-issues');
    issues.forEach(function (issue) {
      const item = make('li', '');
      item.appendChild(make('span', '', (issue.file ? '【' + issue.file + '】' : '') + issue.problem));
      if (issue.basis) item.appendChild(make('span', 'quality-issue-extra', '依据：' + issue.basis));
      if (issue.suggestion) item.appendChild(make('span', 'quality-issue-extra', '改法：' + issue.suggestion));
      list.appendChild(item);
    });
    return list;
  }

  function reportUrl(log) {
    return '/' + ['workspaces', log.workspaceDir, 'outputs', log.folderName]
      .concat(log.qualityCheck.reportFile.split('/')).map(encodeURIComponent).join('/');
  }

  function renderRecord(task, entry) {
    const log = entry.log;
    const record = entry.record;
    const card = make('article', 'record-history-card is-quality-' + record.status);
    card.id = 'quality-record-' + log.id;
    card.tabIndex = -1;

    const head = make('div', 'approval-section-head');
    const title = make('div', 'approval-title-row');
    title.append(
      make('span', 'record-status-pill ' + (record.status === 'passed' ? 'is-approved' : 'is-rejected'), STATUS_LABELS[record.status]),
      make('span', 'record-round-badge', nthText(entry))
    );
    head.append(title, make('span', 'modal-time', U.formatTimeWithSeconds(record.checkedAt)));

    const box = make('div', 'approval-detail-box');
    box.appendChild(kvRow('质检员', record.reviewerName + (record.model ? '（模型：' + record.model + '）' : '') +
      (record.durationMs ? ' · 用时 ' + U.formatDuration(record.durationMs) : '')));
    box.appendChild(kvRow('结论', record.summary));
    if (record.issues.length) box.appendChild(kvRow('问题', renderIssues(record.issues)));
    if (record.advice) box.appendChild(kvRow('修改意见', record.advice));
    if (record.notes) box.appendChild(kvRow('小建议', record.notes));
    if (record.checkedFiles.length) {
      box.appendChild(kvRow('检查了', record.checkedFiles.map(function (f) { return f.name + '（' + f.method + '）'; }).join('\n')));
    }
    if (record.uncheckedFiles.length) {
      box.appendChild(kvRow('没查到', record.uncheckedFiles.map(function (f) { return f.name + '（' + f.reason + '）'; }).join('\n')));
    }
    box.appendChild(kvRow('后续处理', followUpText(task, log)));
    card.append(head, box);

    const bar = make('div', 'approval-btn-row');
    if (log.workspaceDir && log.folderName) {
      if (record.reportFile) {
        const report = make('a', 'btn btn-secondary btn-sm', '质检报告');
        report.href = reportUrl(log);
        report.target = '_blank';
        report.rel = 'noopener';
        bar.appendChild(report);
      }
      const folder = make('button', 'btn btn-secondary btn-sm', '查看成品');
      folder.type = 'button';
      folder.addEventListener('click', function () {
        U.openStepResultFolder({ workspaceDir: log.workspaceDir, folderName: log.folderName, hasShowcase: true });
      });
      bar.appendChild(folder);
    }
    const pending = Workbench.store.getQualityPendingLog(task);
    if (pending && pending.id === log.id && task.errorReport && task.errorReport.status === 'open') {
      const handle = make('button', 'btn btn-danger-solid btn-sm', '去处理');
      handle.type = 'button';
      handle.addEventListener('click', function () { U.selectTaskModalTab('error', true); });
      bar.appendChild(handle);
    }
    if (bar.children.length) card.appendChild(bar);
    return card;
  }

  function renderModalQuality(task) {
    const entries = Workbench.store.listQualityRecords(task);
    els.taskTabQualityCount.hidden = !entries.length;
    els.taskTabQualityCount.textContent = entries.length ? String(entries.length) : '';
    els.modalQualityEmpty.hidden = entries.length > 0;
    const planned = task.isGroup
      ? (task.groupItems || []).some(function (item) { return item.qualityCheck; })
      : Boolean(task.qualityCheck);
    els.modalQualityEmpty.textContent = planned
      ? '还没有质检记录，AI 员工交付后会自动质检。'
      : '没有设置质检。可以在「' + (task.isGroup ? '修改任务组' : '修改任务') + '」里的「交付要求」下方选择质检员。';
    els.modalQualitySummaryBar.hidden = !entries.length;
    const failed = entries.filter(function (entry) { return entry.record.status !== 'passed'; }).length;
    els.modalQualitySummaryBar.textContent = '共质检 ' + entries.length + ' 次 · 通过 ' + (entries.length - failed) +
      ' 次，没通过 ' + failed + ' 次 · 最新在前';
    els.modalQualityList.replaceChildren.apply(els.modalQualityList, entries.map(function (entry) {
      return renderRecord(task, entry);
    }));
  }

  // 从「历程」的标签跳到对应的质检记录
  function openQualityRecord(logId) {
    U.selectTaskModalTab('quality', false);
    const card = document.getElementById('quality-record-' + logId);
    if (!card) return;
    card.scrollIntoView({ block: 'start' });
    card.focus({ preventScroll: true });
  }

  function qualityChip(task, log) {
    const entry = Workbench.store.listQualityRecords(task).find(function (item) { return item.log.id === log.id; });
    if (!entry) return null;
    const record = entry.record;
    const passed = record.status === 'passed';
    const text = passed && entry.nth > 1 ? '第 ' + entry.nth + ' 次质检通过'
      : STATUS_LABELS[record.status] + (record.action === 'released' ? ' · 你已放行' : '');
    const chip = make('button', 'hist-chip is-quality ' + (passed ? 'is-passed' : 'is-retry'), text);
    chip.type = 'button';
    chip.title = '查看质检记录';
    chip.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openQualityRecord(log.id);
    });
    return chip;
  }

  // ---------- 报错面板里处理质检不合格 ----------

  function renderQualityErrorActions(task) {
    const pending = Workbench.store.getQualityPendingLog(task);
    const on = Boolean(pending && task.errorReport && task.errorReport.status === 'open');
    els.releaseQualityBtn.hidden = !on;
    els.recheckQualityBtn.hidden = !on;
    els.viewQualityOutputBtn.hidden = !on;
    return on ? Workbench.store.composeQualityNote(pending.qualityCheck) : '';
  }

  function afterHandled(updated, message) {
    U.renderAll();
    if (S.modalTaskId === updated.id && !els.taskModalBackdrop.hidden) U.refreshTaskModalHeaderAndLogs(updated);
    U.showToast(message, { undoable: false });
  }

  function bindQualityEvents() {
    els.releaseQualityBtn.addEventListener('click', function () {
      const task = S.modalTaskId && Workbench.store.getTaskById(S.modalTaskId);
      const pending = Workbench.store.getQualityPendingLog(task);
      if (!pending) return;
      // 输入框里预填的是质检意见；没改过就不当作放行说明
      const typed = els.modalErrorNote.value.trim();
      const note = typed === Workbench.store.composeQualityNote(pending.qualityCheck).trim() ? '' : typed;
      const updated = Workbench.store.releaseQualityFailure(task.id, note);
      if (!updated) {
        U.showToast('当前状态已变化，请刷新后重试', { undoable: false });
        return;
      }
      afterHandled(updated, updated.status === Workbench.STATUS.REVIEW ? '已放行，任务进入「待验收」' : '已放行，可以继续下一步');
    });

    els.recheckQualityBtn.addEventListener('click', function () {
      if (!S.modalTaskId) return;
      let updated;
      try {
        updated = Workbench.store.requestQualityRecheck(S.modalTaskId);
      } catch (err) {
        U.showToast(err.message, { undoable: false });
        return;
      }
      if (updated) afterHandled(updated, '已安排重新质检，成品不会重做');
    });

    els.viewQualityOutputBtn.addEventListener('click', function () {
      const task = S.modalTaskId && Workbench.store.getTaskById(S.modalTaskId);
      const pending = Workbench.store.getQualityPendingLog(task);
      if (pending) U.openStepResultFolder({ workspaceDir: pending.workspaceDir, folderName: pending.folderName, hasShowcase: true });
    });
  }

  Object.assign(U, {
    bindQualityEvents: bindQualityEvents,
    openQualityRecord: openQualityRecord,
    qualityChip: qualityChip,
    readQualityCheckFields: readQualityCheckFields,
    renderModalQuality: renderModalQuality,
    renderQualityCheckFields: renderQualityCheckFields,
    renderQualityErrorActions: renderQualityErrorActions,
  });
})(window);

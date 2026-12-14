// 单任务周期模板在模板管理与任务详情中的操作。
(function (global) {
  'use strict';
  const W = global.Workbench;
  const U = W.uiParts;
  const S = U.state;

  function button(text, action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = text;
    btn.addEventListener('click', action);
    return btn;
  }

  function dateText(at) {
    return U.formatDatetimeLocalValue(at).replace('T', ' ');
  }

  async function saveCycleChange(id, message, undoable) {
    const version = W.stateSync.conflictVersion;
    try {
      await W.stateSync.ensureSaved();
      if (version !== W.stateSync.conflictVersion || !W.store.getTaskTemplateById(id)) {
        U.showToast('模板已在别处改动，请核对最新设置');
        return;
      }
      U.showToast(message, { undoable: Boolean(undoable) });
    } catch (err) {
      U.showToast('模板尚未保存，正在等待本地服务重试');
    }
  }

  function renderCycleControls(tpl, row, actions, confirming) {
    row.classList.add('cycle-template-row');
    const line = document.createElement('div');
    line.className = 'group-item-meta';
    line.textContent = confirming ? '删除后停止生成新任务，已生成的各期保留。'
      : [tpl.autoRunEnabled ? '自动执行中' : '自动执行已关闭',
        tpl.runRequestedAt ? '等待派发' : tpl.nextRunAt ? '下次 ' + dateText(tpl.nextRunAt) : '',
        '下期为第 ' + (tpl.reservedTaskId ? tpl.lastCycleIndex : tpl.lastCycleIndex + 1) + ' 期'].filter(Boolean).join(' · ');
    row.querySelector('.group-item-main').appendChild(line);
    if (confirming) return;

    const enabled = tpl.autoRunEnabled;
    actions.appendChild(button(enabled ? '暂停' : '开启', async function () {
      const updated = W.store.updateTaskTemplate(tpl.id, { autoRunEnabled: !enabled });
      if (!updated) return;
      U.renderTemplateManagerList();
      await saveCycleChange(tpl.id, enabled ? '已暂停生成新任务，已生成的任务不受影响' : '已开启自动执行', true);
    }));
    const run = button('立即执行', async function () {
      if (!W.store.requestCycle(tpl.id)) return;
      U.renderTemplateManagerList();
      await saveCycleChange(tpl.id, '已请求生成一期，等待本地服务派发');
    });
    run.title = '立即生成一期，今天如有尚未执行的计划将不再重复生成';
    run.disabled = Boolean(tpl.runRequestedAt);
    actions.appendChild(run);
    const open = S.cycleHistoryId === tpl.id;
    const toggle = button(open ? '收起记录' : '往期记录', function () {
      S.cycleHistoryId = open ? null : tpl.id;
      U.renderTemplateManagerList();
    });
    toggle.setAttribute('aria-expanded', String(open));
    actions.appendChild(toggle);
    if (!open) return;
    const history = document.createElement('div');
    history.className = 'cycle-history';
    const tasks = W.store.getCycleHistory(tpl.id);
    if (!tasks.length) history.textContent = '尚未生成任务';
    tasks.forEach(task => {
      const date = task.plannedAt ? dateText(task.plannedAt) : task.cycleLabel;
      const label = task.cyclePending ? '等待派发' : W.STATUS_META[task.status]?.label;
      const link = button(['第 ' + task.cycleIndex + ' 期', date, task.title, label].filter(Boolean).join(' · '), function () {
        U.els.templateManagerBackdrop.hidden = true;
        U.openTaskModal(task.id);
      });
      history.appendChild(link);
    });
    row.appendChild(history);
  }

  function renderCycleSource(task, el, text) {
    const tpl = W.store.getTaskTemplateById(task.sourceTemplateId);
    el.textContent = text + (tpl ? '' : ' · 模板已删除');
    if (!tpl) return;
    const actions = document.createElement('div');
    actions.className = 'cycle-source-actions';
    actions.appendChild(button(tpl.name + ' · 查看模板与往期', function () {
      U.closeTaskModal();
      U.openTemplateManager({ cycleId: tpl.id });
    }));
    const sync = button('将本期设置同步至模板', async function () {
      if (!sync.dataset.confirm) {
        sync.dataset.confirm = 'yes';
        sync.textContent = '确认覆盖模板内容（保留排程）';
        return;
      }
      if (!W.store.syncCycleSettings(task.id)) return;
      sync.disabled = true;
      await saveCycleChange(tpl.id, '已更新模板，后续各期使用新设置', true);
      sync.disabled = false;
      delete sync.dataset.confirm;
      sync.textContent = '将本期设置同步至模板';
      U.renderAll();
    });
    actions.appendChild(sync);
    el.appendChild(actions);
  }

  Object.assign(U, {
    renderCycleControls, renderCycleSource, saveCycleChange,
  });
})(window);

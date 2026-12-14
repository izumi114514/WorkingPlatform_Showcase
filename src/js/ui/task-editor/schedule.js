// 新建和编辑共用的定时控件。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  function getScheduleControls(prefix) {
    return {
      onceCheck: els[prefix + 'ScheduleOnceCheck'],
      recurCheck: els[prefix + 'ScheduleRecurCheck'],
      onceBox: els[prefix + 'ScheduleOnceBox'],
      onceInput: els[prefix + 'ScheduleOnceInput'],
      recurBox: els[prefix + 'ScheduleRecurBox'],
      freq: els[prefix + 'ScheduleFreq'],
      weekday: els[prefix + 'ScheduleWeekday'],
      monthDay: els[prefix + 'ScheduleMonthDay'],
      hour: els[prefix + 'ScheduleHour'],
      minute: els[prefix + 'ScheduleMinute'],
      error: els[prefix + 'ScheduleError'],
    };
  }

  function formatDatetimeLocalValue(ts) {
    const d = new Date(ts);
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return (
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    );
  }

  function populateScheduleDropdowns() {
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    ['create', 'modal'].forEach(function (prefix) {
      const c = getScheduleControls(prefix);
      c.monthDay.innerHTML = '';
      for (let d = 1; d <= 31; d += 1) {
        const opt = document.createElement('option');
        opt.value = String(d);
        opt.textContent = d + '日';
        c.monthDay.appendChild(opt);
      }

      c.hour.innerHTML = '';
      for (let h = 0; h <= 23; h += 1) {
        const opt = document.createElement('option');
        opt.value = String(h);
        opt.textContent = pad(h) + '时';
        c.hour.appendChild(opt);
      }

      c.minute.innerHTML = '';
      for (let m = 0; m <= 59; m += 1) {
        const opt = document.createElement('option');
        opt.value = String(m);
        opt.textContent = pad(m) + '分';
        c.minute.appendChild(opt);
      }
    });
  }

  function syncScheduleControls(prefix) {
    const c = getScheduleControls(prefix);
    c.onceBox.hidden = !c.onceCheck.checked;
    c.recurBox.hidden = !c.recurCheck.checked;
    if (prefix === 'create') {
      const creating = !S.editingTemplateId && !S.creatingGroupItem;
      const options = document.getElementById('createCycleOptions');
      options.hidden = !creating;
      document.getElementById('createCycleStart').disabled = !creating || !c.recurCheck.checked;
      document.getElementById('createCycleHint').textContent = creating
        ? '自动存入周期模板，由本地服务到点创建任务。立即执行会占用今天的计划。'
        : '模板修改只影响未来生成的任务。自动执行开关在模板管理中。';
      if (creating) els.createModalSubmitBtn.textContent = c.recurCheck.checked ? '创建周期任务' : '确认新建';
    } else {
      document.getElementById('modalCycleHint').hidden = !c.recurCheck.checked;
    }
    c.error.hidden = true;
    if (c.recurCheck.checked) {
      const freq = c.freq.value || 'daily';
      c.weekday.hidden = freq !== 'weekly';
      c.monthDay.hidden = freq !== 'monthly';
    }
  }

  function applyScheduleToControls(prefix, schedule) {
    const c = getScheduleControls(prefix);
    c.error.hidden = true;
    if (prefix === 'create') {
      document.getElementById('createCycleStart').value = '1';
      document.getElementById('createCycleNow').checked = false;
      const fixed = Boolean(S.editingTemplateId && Workbench.store.getTaskTemplateById(S.editingTemplateId)?.schedule?.type === 'recurring');
      c.onceCheck.disabled = c.recurCheck.disabled = fixed;
    }
    if (schedule && schedule.type === 'once') {
      c.onceCheck.checked = true;
      c.recurCheck.checked = false;
      c.onceInput.value = formatDatetimeLocalValue(schedule.runAt);
      c.freq.value = 'daily';
      c.weekday.value = '1';
      c.monthDay.value = '1';
      c.hour.value = '9';
      c.minute.value = '0';
    } else if (schedule && schedule.type === 'recurring') {
      c.onceCheck.checked = false;
      c.recurCheck.checked = true;
      c.onceInput.value = '';
      c.freq.value = schedule.frequency || 'daily';
      c.weekday.value = String(schedule.weekday || 1);
      c.monthDay.value = String(schedule.dayOfMonth || 1);
      c.hour.value = String(Number.isFinite(schedule.hour) ? schedule.hour : 9);
      c.minute.value = String(Number.isFinite(schedule.minute) ? schedule.minute : 0);
    } else {
      c.onceCheck.checked = false;
      c.recurCheck.checked = false;
      c.onceInput.value = '';
      c.freq.value = 'daily';
      c.weekday.value = '1';
      c.monthDay.value = '1';
      c.hour.value = '9';
      c.minute.value = '0';
    }
    syncScheduleControls(prefix);
  }

  // quiet：只读内容，不弹提示也不移动光标
  function readScheduleFromControls(prefix, quiet) {
    const c = getScheduleControls(prefix);
    if (!quiet) c.error.hidden = true;
    if (c.onceCheck.checked) {
      const val = (c.onceInput.value || '').trim();
      const ts = val ? new Date(val).getTime() : NaN;
      if (!val || !Number.isFinite(ts)) {
        if (quiet) return { ok: false, schedule: null };
        c.error.textContent = '请选择单次定时执行的日期和时间';
        c.error.hidden = false;
        c.onceInput.focus();
        return { ok: false, schedule: null };
      }
      return { ok: true, schedule: { type: 'once', runAt: ts } };
    }
    if (c.recurCheck.checked) {
      return {
        ok: true,
        schedule: {
          type: 'recurring',
          frequency: c.freq.value || 'daily',
          weekday: parseInt(c.weekday.value, 10) || 1,
          dayOfMonth: parseInt(c.monthDay.value, 10) || 1,
          hour: parseInt(c.hour.value, 10) || 0,
          minute: parseInt(c.minute.value, 10) || 0,
        },
      };
    }
    return { ok: true, schedule: null };
  }

  Object.assign(U, {
    getScheduleControls: getScheduleControls,
    formatDatetimeLocalValue: formatDatetimeLocalValue,
    populateScheduleDropdowns: populateScheduleDropdowns,
    syncScheduleControls: syncScheduleControls,
    applyScheduleToControls: applyScheduleToControls,
    readScheduleFromControls: readScheduleFromControls,
  });
})(window);

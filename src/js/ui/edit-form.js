// 编辑会话：所有编辑窗口共用。窗口只提供怎么读控件、怎么填控件；比对、同步、选择和保存都在这里。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const U = Workbench.uiParts;
  const els = U.els;
  const sessions = [];   // 按打开顺序：任务组编辑器在前，叠在上面的步骤窗口在后
  let savingCount = 0;

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  // options = {
  //   kind, id       在 domain/edits.js 登记的编辑对象
  //   root           保存期间锁住的容器
  //   read(quiet)    读控件；内容不完整时返回 null，quiet 表示不要弹提示
  //   fill(view)     把内容填进控件
  //   get / save     只在改窗口里的草稿（如任务组草稿里的一步）时自带，不写数据库
  // }
  // 先由窗口自己填好控件再调用；此刻读到的控件值就是「没改过」的样子。
  function openEditSession(options) {
    const store = Workbench.store;
    const get = options.get || function () { return store.getEditTarget(options.kind, options.id); };
    const save = options.save || function (patch) { return store.saveEdit(options.kind, options.id, patch); };
    const base = get();
    const initial = options.read(true);
    if (!base || !initial) return null;
    const session = { base: copy(base), initial: copy(initial), closed: false, saving: false };

    function compare(current, draft, choices) {
      return store.compareEdit(options.kind, {
        base: session.base, initial: session.initial, draft: draft, current: current,
      }, choices);
    }

    // 采用比对结果：没动过的字段换成最新内容，动过的保留
    function adopt(result) {
      session.base = copy(result.base);
      session.initial = copy(result.initial);
      if (!result.refill) return;
      const focused = document.activeElement;
      options.fill(copy(result.view));
      if (focused && focused.isConnected && focused !== document.activeElement && options.root.contains(focused)) focused.focus();
      const shown = options.read(true);
      if (shown) result.clean.forEach(function (key) { session.initial[key] = copy({ v: shown[key] }).v; });
    }

    // 别处的修改到了：更新窗口里没动过的内容，返回更新了哪些
    session.refresh = function () {
      const current = get();
      const draft = current && options.read(true);
      if (!draft) return [];
      const result = compare(current, copy(draft));
      adopt(result);
      return result.updated;
    };

    session.close = function () {
      if (session.closed) return;
      session.closed = true;
      sessions.splice(sessions.indexOf(session), 1);
      if (session.saving && els.editConflictDialog.open) els.editConflictDialog.close('cancel');
    };

    // 保存成功返回 { changed, record }；没保存返回 null，窗口和草稿保持原样
    session.submit = async function () {
      if (session.saving || session.closed) return null;
      const sync = !options.save && Workbench.stateSync && Workbench.stateSync.ready ? Workbench.stateSync : null;
      const choices = {};
      let changed = false;
      const focused = document.activeElement;
      session.saving = true;
      savingCount += 1;
      options.root.inert = true;
      try {
        for (let round = 0; round < 5; round += 1) {
          if (sync) await sync.pullLatest();
          if (session.closed) return null;
          const draft = options.read(false);
          if (!draft) return null;
          const current = get();
          if (!current) {
            U.showToast('这项内容已在别处删除，无法保存。你填的内容还在窗口里，可以先复制。', { undoable: false });
            return null;
          }
          const result = compare(current, copy(draft), choices);
          if (result.conflicts.length) {
            const picked = await askConflicts(result.conflicts);
            if (!picked || session.closed) return null;
            Object.assign(choices, picked);
            round = -1;
            continue;
          }
          adopt(result);
          if (!result.changed) return { changed: changed, record: current };
          const seenConflicts = sync && sync.conflictVersion;
          if (!save(result.patch)) {
            U.showToast('没有保存成功，你填的内容还在窗口里。', { undoable: false });
            return null;
          }
          changed = true;
          if (sync) await sync.ensureSaved();
          if (session.closed) return null;
          // 提交那一刻又撞上别处的修改：按最新内容重新比对一次
          if (!sync || sync.conflictVersion === seenConflicts) return { changed: true, record: get() };
        }
        U.showToast('这项内容正在被频繁修改，暂时没能保存。你填的内容还在窗口里，请稍后再试。', { undoable: false });
        return null;
      } catch (err) {
        U.showToast('没有保存成功，你填的内容还在窗口里。' + ((err && err.message) || ''), { undoable: false });
        return null;
      } finally {
        session.saving = false;
        savingCount -= 1;
        options.root.inert = false;
        if (!session.closed && focused && focused.isConnected) focused.focus();
      }
    };

    sessions.push(session);
    return session;
  }

  // 收到别处的修改后，由 main.js 统一调用
  function refreshEditSessions() {
    const updated = [];
    sessions.slice().forEach(function (session) {
      if (!session.saving) session.refresh().forEach(function (label) { if (!updated.includes(label)) updated.push(label); });
    });
    if (updated.length) {
      U.showToast('别处刚修改了' + updated.slice(0, 3).join('、') + (updated.length > 3 ? '等内容' : '') +
        '，窗口已更新。你填的其他内容没有变。', { undoable: false });
    }
  }

  function isEditSaving() {
    return savingCount > 0;
  }

  // -------------------- 两边改了同一处：用我的 / 用最新的 --------------------

  const VALUE_TEXT = {
    assigneeId: function (id) { return nameOf(Workbench.store.getMembers(), id) || '未指派'; },
    categoryId: function (id) { return nameOf(Workbench.store.getCategories(), id) || '未选择类别'; },
    parentTaskId: function (id) {
      const task = id && Workbench.store.getTaskById(id);
      return task ? '主任务：' + task.title : '';
    },
    taskLevel: function (v) { return v === 'sub' ? '子任务' : '主任务'; },
    priority: function (v) { return (Workbench.PRIORITY_META[v] || {}).label || '普通'; },
    schedule: function (v) { return v ? Workbench.store.formatScheduleLabel(v) : '不定时'; },
    noteMode: function () { return ''; },
    promptTemplateFile: function (v) { return v ? '提示词模板：' + v : ''; },
    inputs: function (v) { return (v || []).length + ' 个输入文件'; },
    videoPromptAssets: function (v) { return (v || []).length + ' 组视频素材'; },
    autoWorkflow: function (v) { return v ? '开启' : '关闭'; },
    apiKey: function (v) { return v ? '已填写（不显示）' : '留空'; },
    avatarImage: function (v) { return v ? '自定义头像' : '默认头像'; },
    type: function (v) { return v === 'ai' ? 'AI 员工' : '真人'; },
    rank: function (v) { return ((Workbench.MEMBER_RANKS || {})[v] || {}).label || ''; },
    mode: function (v) { return v === 'proxy' ? '本地代理' : '浏览器直连'; },
    deliveryContract: function (v) { return v ? '已设置交付要求' : '不设交付要求'; },
    qualityCheck: function (v) { return v ? '开启质检' : '不质检'; },
    libraryCheck: function (v) { return v ? '开启往期查重' : '不查重'; },
    groupRefMode: function (v) { return { none: '不接力', previous: '继承上一步', selected: '引用指定步骤' }[v] || ''; },
    groupRefs: function (v) { return (v || []).length ? (v || []).length + ' 个步骤' : ''; },
    isImageModel: function () { return ''; },
    reasoningEffort: function (v) { return v ? '推理 ' + v : '推理默认'; },
    audioOutputMode: function (v) { return chipText('audioOutputMode', v); },
    remotionMode: function (v) { return chipText('remotionMode', v); },
    modelMode: function (v) { return chipText('modelMode', v); },
    permissionLevel: function (v) { return chipText('permission', v); },
    publishPermission: function (v) { return chipText('publishPermission', v); },
    managerApprovalPermission: function (v) { return chipText('managerApprovalPermission', v); },
  };

  function nameOf(list, id) {
    const found = list.find(function (item) { return item.id === id; });
    return found ? found.name : '';
  }

  // 用窗口里选项本身的文字，不另存一份说明
  function chipText(key, value) {
    const attr = 'data-' + key.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
    const node = Array.from(document.querySelectorAll('[' + attr + ']')).find(function (el) { return el.getAttribute(attr) === value; });
    if (node) return node.textContent.trim();
    const option = Array.from(document.querySelectorAll('select option')).find(function (el) { return value && el.value === value; });
    return option ? option.textContent.trim() : (value || '默认');
  }

  function describe(values) {
    if (typeof values.text === 'string') return values.text;
    const parts = Object.keys(values).map(function (key) {
      const value = values[key];
      if (VALUE_TEXT[key]) return VALUE_TEXT[key](value);
      return value === null || value === undefined ? '' : String(value).trim();
    }).filter(Boolean);
    const text = parts.join(' · ') || '留空';
    return text.length > 160 ? text.slice(0, 160) + '…（共 ' + text.length + ' 字）' : text;
  }

  function askConflicts(conflicts) {
    const dialog = els.editConflictDialog;
    const picks = {};
    els.editConflictList.replaceChildren();
    conflicts.forEach(function (conflict, index) {
      const box = document.createElement('fieldset');
      box.className = 'edit-conflict-item';
      const legend = document.createElement('legend');
      legend.textContent = conflict.label;
      box.appendChild(legend);
      if (conflict.locked) {
        const reason = document.createElement('p');
        reason.className = 'helper-text';
        reason.textContent = conflict.locked + '。';
        box.appendChild(reason);
      }
      [['mine', '用我的'], ['latest', '用最新的']].forEach(function ([pick, title]) {
        if (pick === 'mine' && conflict.locked) return;
        const option = document.createElement('label');
        option.className = 'edit-conflict-option';
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'editConflict' + index;
        input.value = pick;
        input.addEventListener('change', function () {
          picks[conflict.id] = { pick: pick, seen: conflict.seen };
          els.editConflictSaveBtn.disabled = Object.keys(picks).length < conflicts.length;
        });
        const name = document.createElement('strong');
        name.textContent = title;
        const value = document.createElement('span');
        value.className = 'edit-conflict-value';
        value.textContent = describe(conflict[pick]);
        option.append(input, name, value);
        box.appendChild(option);
      });
      els.editConflictList.appendChild(box);
    });
    els.editConflictSaveBtn.disabled = true;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(function (resolve) {
      // 点按钮时立即继续；close 事件要等下一帧，只用来处理按 Esc 或窗口被关掉
      dialog.querySelector('form').onsubmit = function (event) {
        resolve(event.submitter && event.submitter.value === 'save' ? picks : null);
      };
      dialog.onclose = function () { if (!dialog.open) resolve(null); };
    });
  }

  Object.assign(U, {
    openEditSession: openEditSession,
    refreshEditSessions: refreshEditSessions,
    isEditSaving: isEditSaving,
  });
})(window);

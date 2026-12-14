// 编辑底稿：所有编辑窗口共用的三方比对。只提交用户改过的字段，其余以最新数据为准。
window.Workbench.storeModules.edits = function (state, domain) {
  'use strict';

  // 每行是「名称 + 必须一起改的字段」，避免把新正文和旧模板、或模型和工作模式拼错。
  const STEP_FIELDS = [
    ['标题', 'title'], ['正文及模板', 'note', 'noteMode', 'promptTemplateFile'], ['优先级', 'priority'],
    ['类别', 'categoryId'], ['音频模式', 'audioOutputMode'], ['视频模式', 'remotionMode'], ['推理强度', 'reasoningEffort'],
    ['交付要求', 'deliveryContract'], ['质检', 'qualityCheck'], ['执行人', 'assigneeId'],
    ['输入文件', 'inputs', 'sourceTaskId', 'sourceFile'], ['视频素材', 'videoPromptAssets'],
  ];
  const TASK_FIELDS = STEP_FIELDS.concat([['任务层级', 'taskLevel', 'parentTaskId'], ['定时', 'schedule']]);
  const GROUP_STEP_FIELDS = STEP_FIELDS.concat([['接力方式', 'groupRefMode', 'groupRefs'], ['往期查重', 'libraryCheck']]);
  const GROUP_FIELDS = [['名称', 'title'], ['自动工作流', 'autoWorkflow']];

  // get 读最新内容，save 只写改过的字段。新增编辑窗口时在这里登记一行。
  const KINDS = {
    task: {
      fields: TASK_FIELDS,
      get: function (id) { return liveTask(id, false); },
      save: function (id, patch) { return domain.tasks.updateTask(id, patch); },
    },
    taskTemplate: {
      fields: [['模板名称', 'name']].concat(TASK_FIELDS),
      get: function (id) { return domain.templates.getTaskTemplateById(id); },
      save: function (id, patch) { return domain.templates.updateTaskTemplate(id, patch); },
    },
    taskGroup: {
      fields: GROUP_FIELDS,
      get: function (id) {
        const task = liveTask(id, true);
        return task && { title: task.title, autoWorkflow: Boolean(task.autoWorkflow), items: task.groupItems };
      },
      save: function (id, patch) { return domain.groups.updateTaskGroup(id, patch); },
    },
    groupTemplate: {
      fields: GROUP_FIELDS,
      get: function (id) {
        const tpl = domain.groups.getGroupTemplates().find(function (item) { return item.id === id; });
        return tpl ? { title: tpl.name, autoWorkflow: tpl.autoWorkflow, items: tpl.items } : null;
      },
      save: function (id, patch) { return domain.groups.saveGroupTemplate(patch, id); },
    },
    // id 为 { taskId, stepId }：在任务详情里直接改某一步
    groupStep: {
      fields: GROUP_STEP_FIELDS,
      get: function (id) {
        const task = liveTask(id.taskId, true);
        return (task && task.groupItems.find(function (item) { return item.id === id.stepId; })) || null;
      },
      save: function (id, patch) {
        const task = liveTask(id.taskId, true);
        return task && domain.groups.updateTaskGroup(id.taskId, {
          items: task.groupItems.map(function (item) { return item.id === id.stepId ? Object.assign(item, patch) : item; }),
        });
      },
    },
    member: {
      fields: [
        ['姓名', 'name'], ['头像', 'avatarImage'], ['职级', 'rank'], ['简介', 'bio'],
        ['成员类型、模型和工作模式', 'type', 'defaultModel', 'modelMode', 'reasoningEffort'],
        ['配音声音', 'ttsVoice'], ['视频规格', 'videoSize', 'videoDuration'],
        ['审批权限', 'permissionLevel'], ['发布权限', 'publishPermission'],
        ['主管审批权限', 'managerApprovalPermission'], ['角色设定', 'systemPrompt'],
      ],
      get: function (id) { return domain.members.getMemberById(id); },
      save: function (id, patch) { return domain.members.updateMember(id, patch); },
    },
    // id 为厂商名
    providerConfig: {
      fields: [['连接方式', 'mode'], ['API Key', 'apiKey'], ['接口地址', 'baseUrl'], ['万相接口地址', 'dashscopeUrl']],
      sets: ['enabledModels'],
      get: function (id) { return domain.providers.getProviderConfig(id); },
      save: function (id, patch) { return domain.providers.setProviderConfig(id, patch); },
    },
    imageGenSettings: {
      fields: [['批量生图模型', 'primaryModel', 'secondaryModel']],
      get: function () { return domain.media.getImageGenSettings(); },
      save: function (id, patch) { return domain.media.setImageGenSettings(patch); },
    },
  };

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function liveTask(id, isGroup) {
    const task = domain.tasks.getTaskById(id);
    return task && task.status !== domain.constants.STATUS.DELETED && Boolean(task.isGroup) === isGroup ? task : null;
  }

  function editValue(key, value) {
    if (key === 'schedule') return domain.templates.normalizeTemplateSchedule(value);
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.map(function (v) { return editValue('', v); });
    if (typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(function (k) { return [k, editValue('', value[k])]; }));
  }

  function fieldText(keys, source) {
    // 绑定提示词模板时，正文是随模板载入的预览，不算用户填写
    const fromTemplate = source.noteMode === 'template' && source.promptTemplateFile;
    return JSON.stringify(keys.map(function (key) {
      return key === 'note' && fromTemplate ? '' : editValue(key, source[key]);
    }));
  }

  function pickFor(ctx, conflict) {
    const made = ctx.choices[conflict.id];
    // 选择只对当时看到的内容有效，别处又改了就重新问
    return made && made.seen === conflict.seen ? made.pick : '';
  }

  // sides = { base 打开时的数据, initial 打开时的控件值, draft 现在的控件值, current 最新数据 }
  function mergeFields(fields, sides, ctx, prefix, locked) {
    const out = { view: {}, base: {}, initial: {}, patch: {} };
    fields.forEach(function ([label, ...all]) {
      const keys = all.filter(function (key) { return key in sides.draft; });
      if (!keys.length) return;
      const copy = function (to, from) { keys.forEach(function (key) { to[key] = clone(from[key]); }); };
      const now = fieldText(keys, sides.current);
      const draft = fieldText(keys, sides.draft);
      const mine = draft !== fieldText(keys, sides.initial) && draft !== now;
      const others = fieldText(keys, sides.base) !== now;
      const conflict = { id: prefix + label, label: prefix + label, seen: now, locked: locked || '',
        mine: {}, latest: {} };
      const pick = mine && (others || locked) ? pickFor(ctx, conflict) : 'mine';
      if (!mine || pick === 'latest') {
        if (others || mine) ctx.refill = true;
        if (others && !mine) ctx.updated.push(conflict.label);
        copy(out.view, sides.current);
        copy(out.base, sides.current);
        copy(out.initial, sides.current);
        if (!prefix) ctx.clean.push.apply(ctx.clean, keys);
        return;
      }
      copy(out.view, sides.draft);
      if (pick !== 'mine' || locked) {
        copy(conflict.mine, sides.draft);
        copy(conflict.latest, sides.current);
        ctx.conflicts.push(conflict);
        copy(out.base, sides.base);
        copy(out.initial, sides.initial);
        return;
      }
      copy(out.base, sides.current);
      copy(out.initial, sides.initial);
      copy(out.patch, sides.draft);
    });
    return out;
  }

  // 名单类字段按增减合并：两个页面各加一个模型，两个都保留
  function mergeSet(sides, key) {
    const list = function (side) { return Array.isArray(sides[side][key]) ? sides[side][key] : []; };
    const initial = list('initial');
    const draft = list('draft');
    const removed = initial.filter(function (v) { return !draft.includes(v); });
    const kept = list('current').filter(function (v) { return !removed.includes(v); });
    return kept.concat(draft.filter(function (v) { return !initial.includes(v) && !kept.includes(v); }));
  }

  function weave(first, second, keep) {
    const out = first.filter(function (id) { return keep.has(id); });
    second.forEach(function (id, i) {
      if (!keep.has(id) || out.includes(id)) return;
      let at = i - 1;
      while (at >= 0 && !out.includes(second[at])) at -= 1;
      out.splice(at < 0 ? 0 : out.indexOf(second[at]) + 1, 0, id);
    });
    return out;
  }

  // 任务组步骤：逐步按字段合并，再合并增加、移除和顺序。执行状态和交付始终用最新的。
  function mergeSteps(sides, ctx) {
    const lists = {};
    const maps = {};
    const ids = {};
    ['base', 'initial', 'draft', 'current'].forEach(function (side) {
      lists[side] = sides[side].items || [];
      maps[side] = new Map(lists[side].map(function (item) { return [item.id, item]; }));
      ids[side] = lists[side].map(function (item) { return item.id; });
    });
    const allKeys = GROUP_STEP_FIELDS.flatMap(function (row) { return row.slice(1); });
    const text = function (item) { return fieldText(allKeys, item); };
    const result = { view: new Map(), base: new Map(), initial: new Map() };
    let changed = false;
    const track = function (id, base, initial) {
      if (base) result.base.set(id, base);
      if (initial) result.initial.set(id, initial);
    };

    new Set(ids.draft.concat(ids.current)).forEach(function (id) {
      const b = maps.base.get(id);
      const i = maps.initial.get(id);
      const d = maps.draft.get(id);
      const c = maps.current.get(id);
      const name = '步骤「' + (c || d).title + '」';
      const ask = function (mine, latest, locked) {
        const conflict = { id: 'step:' + id, label: name, seen: c ? text(c) + c.status : '', locked: locked || '',
          mine: { text: mine }, latest: { text: latest } };
        const pick = pickFor(ctx, conflict);
        if (!pick || (locked && pick === 'mine')) ctx.conflicts.push(conflict);
        return locked && pick === 'mine' ? '' : pick;
      };
      if (d && c) {
        const merged = mergeFields(GROUP_STEP_FIELDS, { base: b || c, initial: i || c, draft: d, current: c }, ctx, name + '的',
          c.status === 'done' ? '这一步已经执行完，不能再改' : '');
        if (Object.keys(merged.patch).length) changed = true;
        result.view.set(id, Object.assign({}, c, merged.view));
        track(id, Object.assign({}, c, merged.base), Object.assign({}, c, merged.initial));
      } else if (d) {
        if (!i) { // 窗口里新加的
          changed = true;
          result.view.set(id, d);
        } else if (text(d) !== text(i)) { // 我改过，别处移除了
          const pick = ask('保留这一步和我的修改', '移除这一步');
          if (pick === 'latest') return;
          result.view.set(id, d);
          if (pick === 'mine') changed = true;
          else track(id, b, i);
        } else {
          ctx.updated.push(name);
        }
      } else if (!i) { // 别处新加的
        result.view.set(id, c);
        track(id, c, c);
        ctx.updated.push(name);
      } else { // 我移除了
        const done = c.status === 'done';
        const pick = (b && text(b) === text(c) && !done) ? 'mine'
          : ask('移除这一步', '保留这一步', done ? '这一步已经执行完，不能移除' : '');
        if (pick === 'latest') {
          result.view.set(id, c);
          track(id, c, c);
        } else {
          track(id, pick ? c : b, pick ? c : i);
          if (pick) changed = true;
        }
      }
    });

    const moved = function (from, to) {
      const a = ids[from].filter(function (id) { return maps[to].has(id); });
      const b = ids[to].filter(function (id) { return maps[from].has(id); });
      return a.join() !== b.join();
    };
    let order = 'current';
    if (moved('initial', 'draft') && moved('draft', 'current')) {
      const names = function (side) {
        return { text: lists[side].map(function (item) { return item.title; }).join(' → ') };
      };
      const conflict = { id: 'order', label: '步骤顺序', seen: ids.current.join(), locked: '', mine: names('draft'), latest: names('current') };
      const pick = moved('base', 'current') ? pickFor(ctx, conflict) : 'mine';
      if (pick !== 'latest') order = 'draft';
      if (!pick) ctx.conflicts.push(conflict);
      else if (pick === 'mine') changed = true;
      if (!pick) {
        ['base', 'initial'].forEach(function (side) { ids[side + 'Order'] = ids[side]; });
      }
    }
    const build = function (map, first, second) {
      return weave(first, second, map).map(function (id) { return clone(map.get(id)); });
    };
    const other = order === 'draft' ? 'current' : 'draft';
    const items = build(result.view, ids[order], ids[other]);
    if (JSON.stringify(items) !== JSON.stringify(lists.draft)) ctx.refill = true;
    return {
      changed: changed,
      view: items,
      base: build(result.base, ids.baseOrder || ids.current, ids.base),
      initial: build(result.initial, ids.initialOrder || ids.current, ids.initial),
    };
  }

  // 返回：view 窗口应显示的内容；patch 要保存的修改；conflicts 两边改了同一处、等用户选的；
  // base / initial 更新后的底稿；clean 用户没动过的字段；updated 别处改过、已带进窗口的名称。
  function compareEdit(kind, sides, choices) {
    const spec = KINDS[kind];
    const ctx = { choices: choices || {}, conflicts: [], clean: [], updated: [], refill: false };
    const out = mergeFields(spec.fields, sides, ctx, '');
    (spec.sets || []).forEach(function (key) {
      if (!(key in sides.draft)) return;
      const merged = mergeSet(sides, key);
      const current = sides.current[key] || [];
      if (merged.join() !== (sides.draft[key] || []).join()) ctx.refill = true;
      if (merged.join() !== current.join()) out.patch[key] = merged;
      out.view[key] = merged;
      out.base[key] = out.initial[key] = clone(current);
    });
    if (Array.isArray(sides.draft.items)) {
      const steps = mergeSteps(sides, ctx);
      out.view.items = steps.view;
      out.base.items = steps.base;
      out.initial.items = steps.initial;
      if (steps.changed) out.patch.items = steps.view;
    }
    return {
      view: Object.assign({}, sides.current, out.view),
      base: Object.assign({}, sides.current, out.base),
      initial: Object.assign({}, sides.initial, out.initial),
      patch: out.patch, changed: Object.keys(out.patch).length > 0,
      conflicts: ctx.conflicts, clean: ctx.clean, updated: ctx.updated, refill: ctx.refill,
    };
  }

  function getEditTarget(kind, id) {
    return clone(KINDS[kind].get(id)) || null;
  }

  function saveEdit(kind, id, patch) {
    return getEditTarget(kind, id) ? KINDS[kind].save(id, clone(patch)) : null;
  }

  return {
    compareEdit, getEditTarget, saveEdit
  };
};

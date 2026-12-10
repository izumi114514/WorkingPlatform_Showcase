(function (global) {
  'use strict';
  const Workbench = (global.Workbench = global.Workbench || {});
  const types = {
    document: ['docx', 'txt', 'md', 'pdf', 'csv', 'json', 'xlsx'],
    audio: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac'],
    image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
    video: ['mp4', 'webm', 'mov'],
  };
  const icons = { document: '📄', audio: '🎵', image: '🖼', video: '🎬' };
  const states = {};
  let active = '', draft = [], groups = [], previousFocus = null;
  let expandedGroups = new Set();
  const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });

  function fileType(path) {
    const ext = path.split('.').pop().toLowerCase();
    return Object.keys(types).find(function (type) { return types[type].includes(ext); }) || '';
  }

  function displayName(item) {
    return item.relativePath.split('/').pop();
  }

  function key(item) {
    return JSON.stringify([item.taskId, item.workspaceDir, item.folderName, item.relativePath]);
  }

  function normalize(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter(function (item) {
      if (!item || item.kind !== 'task_file' ||
          !['taskId', 'workspaceDir', 'folderName', 'relativePath'].every(k => typeof item[k] === 'string' && item[k].trim()) ||
          !item.relativePath.startsWith('结果展示/') || !fileType(item.relativePath) || seen.has(key(item))) return false;
      seen.add(key(item));
      return true;
    }).map(function (item) {
      return {
        kind: 'task_file', taskId: item.taskId, workspaceDir: item.workspaceDir, folderName: item.folderName,
        relativePath: item.relativePath, group: String(item.group || '').trim().slice(0, 100),
      };
    });
  }

  function catalog(tasks, excludeId) {
    const seen = new Set();
    return tasks.filter(t => t && t.id !== excludeId && t.status !== 'deleted').flatMap(function (task) {
      const runs = (task.executionLogs || []).filter(function (run) {
        return run && ['completed', 'awaiting_approval'].includes(run.status) && run.workspaceDir && run.folderName;
      }).map(function (run) {
        const refs = normalize((run.files || []).map(relativePath => ({
          kind: 'task_file', taskId: task.id, workspaceDir: run.workspaceDir, folderName: run.folderName, relativePath,
        }))).filter(function (item) {
          const id = key(item);
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        return { member: run.executorName || '', folderName: run.folderName,
          round: run.roundNumber, step: run.stepNumber, startedAt: run.startedAt, refs };
      }).filter(run => run.refs.length);
      return runs.length ? [{ id: task.id, title: task.title, runs }] : [];
    });
  }

  function migrateExact(record, sourceTasks) {
    const selected = normalize(record.inputs);
    if (selected.length || !record.sourceTaskId || !record.sourceFile) return selected;
    const name = record.sourceFile.replace(/\\/g, '/').trim();
    const candidates = catalog(sourceTasks.filter(t => t.id === record.sourceTaskId), record.id)
      .flatMap(t => t.runs.flatMap(r => r.refs))
      .filter(item => name.includes('/') ? item.relativePath === name : displayName(item) === name);
    return candidates.length === 1 ? candidates : [];
  }

  function suggestPairs(list) {
    const byStem = new Map();
    list.forEach(function (item) {
      const name = displayName(item);
      const stem = name.replace(/\.[^.]+$/, '').toLowerCase();
      if (!byStem.has(stem)) byStem.set(stem, []);
      byStem.get(stem).push(item);
    });
    return [...byStem.values()].filter(function (pair) {
      return pair.length === 2 && pair.every(item => !item.group) &&
        pair.some(item => /\.(docx|md|txt)$/i.test(item.relativePath)) &&
        pair.some(item => fileType(item.relativePath) === 'audio');
    });
  }

  function elem(tag, classes, text) {
    const node = document.createElement(tag);
    if (classes) node.className = classes;
    if (text) node.textContent = text;
    return node;
  }

  function renderSelected(prefix) {
    const state = states[prefix];
    const root = document.getElementById(prefix + 'FixedInputs');
    if (!root || !state) return;
    const list = root.querySelector('.task-input-list');
    const notice = root.querySelector('.task-input-legacy');
    list.replaceChildren();
    const hasLegacy = Boolean(state.sourceTaskId || state.sourceFile) && !state.inputs.length;
    notice.hidden = !hasLegacy;
    root.querySelector('.task-input-remove-legacy').hidden = !hasLegacy;
    const source = hasLegacy && state.sourceTaskId && Workbench.store.getTaskById(state.sourceTaskId);
    notice.textContent = hasLegacy
      ? '旧引用待重新选择' + (source ? ' · ' + source.title : '') + (state.sourceFile ? ' · ' + state.sourceFile : '') : '';
    if (!state.inputs.length && !hasLegacy) list.appendChild(elem('p', 'helper-text', '未选择交付文件'));
    state.inputs.forEach(function (item) {
      const row = elem('div', 'task-input-row');
      const name = displayName(item);
      const label = elem('span', 'task-input-name', icons[fileType(item.relativePath)] + ' ' + name);
      label.title = item.folderName + '/' + item.relativePath;
      const group = elem('input', 'field-input task-input-group');
      group.value = item.group;
      group.placeholder = '分组（可选）';
      group.maxLength = 100;
      group.setAttribute('aria-label', name + ' 分组');
      group.addEventListener('input', function () { item.group = group.value; });
      const remove = elem('button', 'text-btn', '移除');
      remove.type = 'button';
      remove.setAttribute('aria-label', '移除 ' + name);
      remove.addEventListener('click', function () {
        state.inputs = state.inputs.filter(i => key(i) !== key(item));
        renderSelected(prefix);
      });
      row.append(label, group, remove);
      list.appendChild(row);
    });
  }

  function load(prefix, value) {
    const record = value || {};
    const inputs = migrateExact(record, Workbench.store.getTasks());
    states[prefix] = {
      inputs, id: record.id || '',
      sourceTaskId: inputs.length ? null : (record.sourceTaskId || null),
      sourceFile: inputs.length ? '' : (record.sourceFile || ''),
    };
    renderSelected(prefix);
  }

  function fields(prefix) {
    const state = states[prefix];
    return state ? { inputs: normalize(state.inputs), sourceTaskId: state.sourceTaskId, sourceFile: state.sourceFile } : { inputs: [] };
  }

  function renderPairs() {
    document.getElementById('inputPickerCount').textContent = '已选 ' + draft.length + ' 份';
    const names = suggestPairs(draft).map(pair => displayName(pair[0]).replace(/\.[^.]+$/, ''));
    const hint = document.getElementById('inputPickerPairs');
    hint.hidden = !names.length;
    hint.textContent = names.length ? '应用后将同名文稿与音轨配对：' + names.join('、') : '';
  }

  function renderPicker() {
    const q = document.getElementById('inputPickerSearch').value.trim().toLowerCase();
    const filter = document.getElementById('inputPickerType').value;
    const list = document.getElementById('inputPickerList');
    list.replaceChildren();
    groups.forEach(function (task) {
      const runs = task.runs.map(function (run) {
        const refs = run.refs.filter(function (item) {
          return (!filter || fileType(item.relativePath) === filter) &&
            [task.title, run.member, run.folderName, item.relativePath].join(' ').toLowerCase().includes(q);
        });
        return { ...run, refs };
      }).filter(run => run.refs.length);
      if (!runs.length) return;
      const group = elem('details', 'prompt-asset-group');
      group.open = Boolean(q || filter || groups.length === 1 || expandedGroups.has(task.id));
      if (!q && !filter) {
        group.addEventListener('toggle', function () {
          if (group.open) expandedGroups.add(task.id);
          else expandedGroups.delete(task.id);
        });
      }
      const heading = elem('summary', 'prompt-asset-group-head');
      const count = runs.reduce((total, run) => total + run.refs.length, 0);
      heading.append(elem('span', 'input-picker-task-name', task.title), elem('span', 'input-picker-file-count', count + ' 份'));
      group.appendChild(heading);
      runs.forEach(function (run) {
        const rowSection = elem('div', 'input-picker-run');
        const files = elem('div', 'prompt-asset-group-files');
        const version = run.round ? '第 ' + run.round + ' 轮' + (run.step ? ' / 第 ' + run.step + ' 步' : '') : '历史交付';
        const date = new Date(run.startedAt);
        const time = run.startedAt && Number.isFinite(date.getTime()) ? dateFormatter.format(date) : run.folderName;
        const caption = elem('p', 'input-picker-version', [run.member, version, time].filter(Boolean).join(' · '));
        caption.title = run.folderName;
        rowSection.appendChild(caption);
        run.refs.forEach(function (item) {
          const row = elem('label', 'prompt-asset-item');
          const check = elem('input');
          check.type = 'checkbox';
          check.checked = draft.some(i => key(i) === key(item));
          row.classList.toggle('is-selected', check.checked);
          const label = elem('span', 'task-input-name', icons[fileType(item.relativePath)] + ' ' + item.relativePath.slice('结果展示/'.length));
          check.addEventListener('change', function () {
            if (check.checked && draft.length >= 64) {
              check.checked = false;
              return;
            }
            draft = check.checked ? draft.concat({...item}) : draft.filter(i => key(i) !== key(item));
            row.classList.toggle('is-selected', check.checked);
            renderPairs();
          });
          row.append(check, label);
          files.appendChild(row);
        });
        rowSection.appendChild(files);
        group.appendChild(rowSection);
      });
      list.appendChild(group);
    });
    if (!list.children.length) list.appendChild(elem('p', 'helper-text', '没有符合条件的交付文件。'));
    list.scrollTop = 0;
    renderPairs();
  }

  function open(prefix, button) {
    active = prefix;
    previousFocus = button;
    draft = normalize(states[prefix].inputs);
    expandedGroups = new Set(draft.map(item => item.taskId));
    groups = catalog(Workbench.store.getTasks(), prefix === 'modal' ? states[prefix].id : '');
    document.getElementById('inputPickerSearch').value = '';
    document.getElementById('inputPickerType').value = '';
    document.getElementById('inputPickerBackdrop').hidden = false;
    renderPicker();
    document.getElementById('inputPickerSearch').focus();
  }

  function close() {
    document.getElementById('inputPickerBackdrop').hidden = true;
    if (previousFocus) previousFocus.focus();
    previousFocus = null;
    active = '';
  }

  function bind() {
    ['create', 'modal'].forEach(function (prefix) {
      const root = document.getElementById(prefix + 'FixedInputs');
      const button = root.querySelector('.task-input-add');
      button.addEventListener('click', function () { open(prefix, button); });
      root.querySelector('.task-input-remove-legacy').addEventListener('click', function () {
        states[prefix].sourceTaskId = null;
        states[prefix].sourceFile = '';
        renderSelected(prefix);
      });
    });
    document.getElementById('inputPickerSearch').addEventListener('input', renderPicker);
    document.getElementById('inputPickerType').addEventListener('change', renderPicker);
    document.getElementById('inputPickerClose').addEventListener('click', close);
    document.getElementById('inputPickerCancel').addEventListener('click', close);
    document.getElementById('inputPickerBackdrop').addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    });
    document.getElementById('inputPickerApply').addEventListener('click', function () {
      if (!active) return;
      suggestPairs(draft).forEach(function (pair) {
        const group = displayName(pair[0]).replace(/\.[^.]+$/, '');
        pair.forEach(item => { item.group = group; });
      });
      const state = states[active];
      if (draft.length) {
        state.sourceTaskId = null;
        state.sourceFile = '';
      }
      state.inputs = normalize(draft);
      renderSelected(active);
      close();
    });
  }

  Workbench.taskInputs = { normalize, migrateExact, load, fields, bind, displayName, fileType };
})(window);

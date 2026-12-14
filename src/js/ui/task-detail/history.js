// 任务历程：任务弹窗里的「历程」页签（任务组按步骤、单个任务按版本，一行一条，点开看详情）与执行日志。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自 core.js 的共享常量
  const expandedHistoryRounds = U.expandedHistoryRounds;


  function renderModalRework(task) {
    const latest = U.getLatestExecution(task);
    const rework = task.status === Workbench.STATUS.IN_PROGRESS && latest && latest.status !== 'completed'
      ? U.getRework(task, latest) : null;
    els.modalReworkSection.hidden = !rework;
    if (!rework) return;
    els.modalReworkFeedback.textContent = rework.feedback;

    const previous = (task.executionLogs || []).find(function (run) { return run.id === rework.previousLogId; });
    const delivery = U.resolveRunDelivery(task, previous);
    const canReadPrevious = previous && previous.output;
    els.modalRejectedOutputBtn.hidden = !delivery && !canReadPrevious;
    els.modalRejectedOutputBtn.onclick = function () {
      if (delivery) {
        U.openRunDelivery(delivery);
      } else if (canReadPrevious) {
        U.setExecLogExpanded(true);
        const version = document.getElementById('run-output-' + previous.id);
        if (version) {
          version.open = true;
          version.scrollIntoView({ block: 'nearest' });
        }
      }
    };
  }

  function extractRoundChangeHighlights(outputText) {
    const text = String(outputText || '').trim();
    if (!text) return '';
    const match = text.match(/【本轮修改要点】[\s:：]*([\s\S]{1,600}?)(?:\n\s*\n|\n#{1,3}\s|$)/);
    if (match && match[1]) {
      return match[1].trim();
    }
    return '';
  }

  function groupLogsIntoRounds(task) {
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const parsed = Workbench.store.resolveLogsRoundSteps(logs);
    const currentRun = U.getCurrentSuccessfulExecution(task);
    const rejectedIds = new Set(logs.map(function (log) {
      const rw = U.getRework(task, log);
      return rw && rw.previousLogId;
    }).filter(Boolean));

    const roundMap = {};
    const roundOrder = [];
    parsed.chrono.forEach(function (entry) {
      const rn = entry.roundNumber;
      if (!roundMap[rn]) {
        roundMap[rn] = {
          roundNumber: rn,
          steps: [],
          approvalCount: 0,
          errorCount: 0,
          totalDurationMs: 0,
          hasReworkTrigger: false,
          isRejectedRound: false,
          isCurrentDeliveryRound: false,
          status: 'running',
        };
        roundOrder.push(roundMap[rn]);
      }
      const group = roundMap[rn];
      const l = entry.log;
      group.steps.push({ log: l, roundNumber: rn, stepNumber: entry.stepNumber });
      if (typeof l.durationMs === 'number' && l.durationMs > 0) group.totalDurationMs += l.durationMs;
      if (U.getRework(task, l)) group.hasReworkTrigger = true;
      if (rejectedIds.has(l.id)) group.isRejectedRound = true;
      if (currentRun && currentRun.id === l.id) group.isCurrentDeliveryRound = true;
      if (l.approvalSnapshot || l.status === 'awaiting_approval') group.approvalCount += 1;
      if (l.errorSnapshot || l.status === 'failed') group.errorCount += 1;
    });

    roundOrder.forEach(function (group) {
      group.startedAt = group.steps[0].log.startedAt;
      group.status = group.steps[group.steps.length - 1].log.status;
    });

    return { rounds: roundOrder, byLogId: parsed.byId, totalSteps: logs.length };
  }

  // ---------- 历程页：小工具 ----------

  const RUN_STATE_LABELS = {
    running: '执行中',
    completed: '已交付',
    failed: '执行报错',
    awaiting_approval: '等待审批',
    cancelled: '已取消',
  };

  // 成品做出来了，但没通过 AI 质检
  function isQualityFailed(log) {
    return Boolean(log && log.status === 'failed' && log.qualityCheck);
  }

  function runStateLabel(log) {
    if (!log) return '';
    if (Workbench.store.isRunStopping(log)) return '切断中';
    if (log.status === 'cancelled' && log.cancelledBy === 'manual_stop') return '已手动切断';
    if (isQualityFailed(log)) return log.qualityCheck.status === 'failed' ? '质检未通过' : '质检没有完成';
    return RUN_STATE_LABELS[log.status] || log.status;
  }

  function make(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function fileUrl(log, relFile) {
    const origin = (global.location && global.location.protocol === 'file:') ? 'http://127.0.0.1:8765' : '';
    return origin + '/' + ['workspaces', log.workspaceDir, 'outputs', log.folderName]
      .concat(String(relFile).split('/'))
      .map(function (seg) { return encodeURIComponent(seg); })
      .join('/');
  }

  function shortFileName(relFile) {
    return String(relFile || '').replace(/^结果展示\//, '').replace(/^过程资料\//, '');
  }

  function baseName(relFile) {
    const parts = String(relFile || '').split('/');
    return parts[parts.length - 1];
  }

  function showcaseFilesOf(log) {
    return (Array.isArray(log && log.files) ? log.files : []).filter(function (fp) {
      return String(fp || '').indexOf('结果展示/') === 0;
    });
  }

  function inputFilesOf(log) {
    return (Array.isArray(log && log.files) ? log.files : []).filter(function (fp) {
      return /^过程资料\/inputs\/\d+\//.test(String(fp || ''));
    });
  }

  function processFilesOf(log) {
    return (Array.isArray(log && log.files) ? log.files : []).filter(function (fp) {
      const s = String(fp || '');
      return s.indexOf('结果展示/') !== 0 && !/^过程资料\/inputs\//.test(s);
    });
  }

  function runDurationText(log) {
    if (log.status === 'running') return '已用时 ' + U.formatDuration(Date.now() - (log.startedAt || Date.now()));
    return U.formatDuration(log.durationMs);
  }

  function shortTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function isFailedRun(log) {
    return log.status === 'failed' || Boolean(log.errorSnapshot && log.status !== 'completed');
  }

  function sumDuration(logs) {
    return logs.reduce(function (acc, log) {
      return acc + (typeof log.durationMs === 'number' && log.durationMs > 0 ? log.durationMs : 0);
    }, 0);
  }

  // ---------- 历程页：整理成一行一行 ----------

  // 任务组：每个组内步骤（T1、T2…）一行；这一步历次执行里，当前有效的那次放在行上，其余收进「之前的尝试」
  function buildGroupHistoryRows(task) {
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const active = Workbench.store.getGroupActiveItem(task);
    const rows = items.map(function (item, index) {
      const itemLogs = logs.filter(function (log) { return log.groupStepId === item.id; });
      let main = null;
      if (item.status === 'done' && item.logId) {
        main = itemLogs.find(function (log) { return log.id === item.logId; }) || null;
      }
      const latest = itemLogs[0];
      if (!main && latest && active && active.id === item.id &&
          ['running', 'failed', 'awaiting_approval'].indexOf(latest.status) !== -1) {
        main = latest;
      }
      let state = 'pending';
      let stateLabel = '未开始';
      if (main && main.status === 'completed') {
        state = 'done';
        stateLabel = '✓ 已交付';
      } else if (main) {
        state = main.status;
        stateLabel = runStateLabel(main);
      } else if (active && active.id === item.id && task.status === Workbench.STATUS.IN_PROGRESS) {
        state = 'next';
        stateLabel = '等待开始';
      }
      const earlier = itemLogs.filter(function (log) { return log !== main; });
      const completedLogs = itemLogs.filter(function (log) { return log.status === 'completed'; });
      const version = main && main.status === 'completed'
        ? completedLogs.filter(function (log) { return (log.startedAt || 0) <= (main.startedAt || 0); }).length
        : 0;
      return {
        key: 'item-' + item.id,
        badge: 'T' + (index + 1),
        title: item.title || ('第 ' + (index + 1) + ' 步'),
        item: item,
        index: index,
        main: main,
        earlier: earlier,
        allLogs: itemLogs,
        state: state,
        stateLabel: stateLabel,
        version: version > 1 ? version : 0,
        failedCount: itemLogs.filter(isFailedRun).length,
        delivered: Boolean(main && main.status === 'completed'),
        kept: item.status === 'done' && item.kept ? item.kept : null,
      };
    });

    // 早期没有记录步骤编号的执行，单独放一行，避免丢记录
    const known = new Set(items.map(function (item) { return item.id; }));
    const orphan = logs.filter(function (log) { return !log.groupStepId || !known.has(log.groupStepId); });
    if (orphan.length) {
      rows.push({
        key: 'orphan',
        badge: '…',
        title: '未对应到步骤的执行记录',
        item: null,
        main: null,
        earlier: orphan,
        allLogs: orphan,
        state: 'pending',
        stateLabel: orphan.length + ' 条',
        version: 0,
        failedCount: orphan.filter(isFailedRun).length,
        delivered: false,
      });
    }
    return rows;
  }

  // 单个任务：每一轮（一次交付周期）算一版，最新的放最上面
  function buildVersionHistoryRows(task) {
    const rounds = groupLogsIntoRounds(task).rounds;
    const feedbackByPrevious = {};
    (task.executionLogs || []).forEach(function (log) {
      const rw = U.getRework(task, log);
      if (rw && rw.previousLogId && rw.feedback) feedbackByPrevious[rw.previousLogId] = rw.feedback;
    });
    return rounds.map(function (round, idx) {
      const logs = round.steps.map(function (step) { return step.log; });
      const completed = logs.filter(function (log) { return log.status === 'completed'; });
      const main = completed.length ? completed[completed.length - 1] : logs[logs.length - 1];
      const earlier = logs.filter(function (log) { return log !== main; }).reverse();
      let rejectFeedback = '';
      logs.forEach(function (log) { if (feedbackByPrevious[log.id]) rejectFeedback = feedbackByPrevious[log.id]; });
      const rework = U.getRework(task, logs[0]);
      let state = main.status;
      let stateLabel = runStateLabel(main);
      if (round.isRejectedRound) {
        state = 'rejected';
        stateLabel = '已打回';
      } else if (main.status === 'completed') {
        state = 'done';
        stateLabel = '✓ 已交付';
        if (round.isCurrentDeliveryRound && task.status === Workbench.STATUS.REVIEW) {
          state = 'review';
          stateLabel = '等你验收';
        } else if (round.isCurrentDeliveryRound &&
            (task.status === Workbench.STATUS.DONE || task.status === Workbench.STATUS.ARCHIVED)) {
          stateLabel = '✓ 已通过';
        }
      }
      return {
        key: 'round-' + round.roundNumber,
        badge: '第 ' + round.roundNumber + ' 版',
        title: shortTime(main.startedAt) + (main.status === 'completed' ? ' 交付' : ' 开始'),
        main: main,
        earlier: earlier,
        allLogs: logs,
        state: state,
        stateLabel: stateLabel,
        version: 0,
        failedCount: logs.filter(isFailedRun).length,
        delivered: completed.length > 0,
        rejectFeedback: rejectFeedback,
        reworkFeedback: rework && rework.feedback ? rework.feedback : '',
        previousVersion: idx > 0 ? rounds[idx - 1].roundNumber : 0,
      };
    }).reverse();
  }

  function describeTaskHistory(task) {
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const totalMs = sumDuration(logs);
    const isGroup = Boolean(task.isGroup && Array.isArray(task.groupItems) && task.groupItems.length);
    const rows = isGroup ? buildGroupHistoryRows(task) : buildVersionHistoryRows(task);
    const qualityFailed = logs.filter(isQualityFailed).length;
    const errorCount = logs.filter(isFailedRun).length - qualityFailed;
    const unresolved = rows.filter(function (row) { return row.state === 'failed' && !isQualityFailed(row.main); }).length;
    const parts = [];
    let count = '';
    if (isGroup) {
      const done = rows.filter(function (row) { return row.item && row.delivered; }).length;
      parts.push('共 ' + task.groupItems.length + ' 步', '已完成 ' + done + ' 步');
      count = done + '/' + task.groupItems.length;
    } else {
      const delivered = rows.filter(function (row) { return row.delivered; }).length;
      const rejected = rows.filter(function (row) { return row.state === 'rejected'; }).length;
      parts.push(delivered > 0 ? ('交了 ' + delivered + ' 版') : ('执行 ' + rows.length + ' 轮，还没交付'));
      if (rejected) parts.push('打回 ' + rejected + ' 次');
      count = rows.length ? (rows.length + ' 版') : '';
    }
    if (qualityFailed) parts.push('质检没过 ' + qualityFailed + ' 次');
    if (logs.length) parts.push('累计用时 ' + U.formatDuration(totalMs));
    return {
      isGroup: isGroup,
      rows: rows,
      parts: parts,
      errorCount: errorCount,
      unresolvedErrors: unresolved,
      count: logs.length ? count : '',
      text: parts.join(' · ') + (errorCount
        ? (' · 报错 ' + errorCount + ' 次' + (unresolved ? ('（' + unresolved + ' 处未解决）') : '（都已解决）'))
        : ''),
    };
  }

  // ---------- 历程页：渲染 ----------

  function chevron() {
    const c = make('span', 'hist-chev', '›');
    c.setAttribute('aria-hidden', 'true');
    return c;
  }

  function makeFold(id, title, fillBody) {
    const fold = make('details', 'hist-fold');
    fold.id = id;
    const sum = make('summary', 'hist-fold-sum');
    sum.append(chevron(), make('span', '', title));
    fold.appendChild(sum);
    const body = make('div', 'hist-fold-body');
    fillBody(body);
    fold.appendChild(body);
    return fold;
  }

  // 交了成品文件：最后那段回复只是执行汇报，收进折叠区；没交文件：那段回复就是交付正文，放进「交付成果」
  function isTextDelivery(log) {
    return log.status === 'completed' && Boolean(log.output) && showcaseFilesOf(log).length === 0;
  }

  function renderDeliverySection(log) {
    const showcase = showcaseFilesOf(log);
    const hasDir = Boolean(log.workspaceDir && log.folderName);
    const textDelivery = isTextDelivery(log);
    if (!showcase.length && !textDelivery && !(log.status === 'completed' && hasDir)) return null;
    const sec = make('section', 'hist-sec');
    sec.appendChild(make('h4', 'hist-sec-title', textDelivery ? '交付成果（文字交付）' : '交付成果'));
    if (textDelivery) sec.appendChild(make('pre', 'ai-output-body hist-text-delivery', log.output));

    if (hasDir) {
      const images = showcase.filter(function (fp) { return /\.(?:png|jpe?g|webp|gif)$/i.test(fp); });
      if (images.length) {
        const row = make('div', 'hist-thumbs');
        images.forEach(function (fp) {
          const a = make('a', 'hist-thumb');
          a.href = fileUrl(log, fp);
          a.target = '_blank';
          a.rel = 'noopener';
          const im = document.createElement('img');
          im.src = a.href;
          im.alt = shortFileName(fp);
          im.loading = 'lazy';
          a.appendChild(im);
          row.appendChild(a);
        });
        sec.appendChild(row);
      }
      showcase.filter(function (fp) { return /\.(?:wav|mp3|ogg|m4a)$/i.test(fp); }).forEach(function (fp) {
        const player = make('audio', 'hist-media');
        player.controls = true;
        player.preload = 'none';
        player.src = fileUrl(log, fp);
        player.setAttribute('aria-label', shortFileName(fp));
        sec.appendChild(player);
      });
      showcase.filter(function (fp) { return /\.(?:mp4|webm|mov)$/i.test(fp); }).forEach(function (fp) {
        const player = make('video', 'hist-media is-video');
        player.controls = true;
        player.preload = 'metadata';
        player.src = fileUrl(log, fp);
        sec.appendChild(player);
      });
    }

    const bar = make('div', 'hist-file-bar');
    showcase.forEach(function (fp) {
      if (hasDir) {
        const link = make('a', 'hist-file', shortFileName(fp));
        link.href = fileUrl(log, fp);
        link.target = '_blank';
        link.rel = 'noopener';
        link.title = fp;
        bar.appendChild(link);
      } else {
        bar.appendChild(make('span', 'hist-file', shortFileName(fp)));
      }
    });
    if (!showcase.length && !textDelivery) bar.appendChild(make('span', 'hist-muted', '没有成品文件'));
    if (hasDir) {
      const openBtn = make('button', 'hist-dir-btn', '打开目录');
      openBtn.type = 'button';
      openBtn.title = 'workspaces/' + log.workspaceDir + '/outputs/' + log.folderName;
      openBtn.addEventListener('click', function () {
        U.openRunDelivery({ workspaceDir: log.workspaceDir, folderName: log.folderName });
      });
      bar.appendChild(openBtn);
    }
    if (bar.children.length) sec.appendChild(bar);
    return sec;
  }

  function renderSourcesSection(log, ctx) {
    const inputs = inputFilesOf(log);
    if (!inputs.length) return null;
    const sec = make('section', 'hist-sec');
    sec.appendChild(make('h4', 'hist-sec-title', '引用源'));
    const list = make('ul', 'hist-sources');
    inputs.forEach(function (fp) {
      const name = baseName(fp);
      const from = ctx.sourceOf ? ctx.sourceOf(name, log) : '';
      const li = make('li', '');
      li.appendChild(make('span', 'hist-source-from', from ? ('来自 ' + from) : '手动添加'));
      if (log.workspaceDir && log.folderName) {
        const link = make('a', 'hist-source-name', name);
        link.href = fileUrl(log, fp);
        link.target = '_blank';
        link.rel = 'noopener';
        li.appendChild(link);
      } else {
        li.appendChild(make('span', 'hist-source-name', name));
      }
      list.appendChild(li);
    });
    sec.appendChild(list);
    return sec;
  }

  function renderRunBody(task, log, ctx) {
    const wrap = make('div', 'hist-run');

    if (ctx.changes) wrap.appendChild(ctx.changes);

    if (isFailedRun(log)) {
      const err = log.errorSnapshot || {};
      const box = make('div', 'hist-alert is-error');
      box.appendChild(make('strong', '', err.title || '执行报错'));
      box.appendChild(make('span', '', err.reason || log.error || log.summary || ''));
      if (err.resolutionNote) box.appendChild(make('span', 'hist-muted', '处理说明：' + err.resolutionNote));
      wrap.appendChild(box);
    }

    if (log.approvalSnapshot || log.status === 'awaiting_approval') {
      const appr = log.approvalSnapshot || { title: log.summary || '请求权限审批', status: 'pending' };
      const map = { pending: '待处理', approved: '已批准', rejected: '已驳回' };
      const box = make('div', 'hist-alert is-approval');
      box.appendChild(make('strong', '', '审批 · ' + (map[appr.status] || appr.status)));
      box.appendChild(make('span', '', (appr.title || '权限审批') + (appr.reason ? ('：' + appr.reason) : '')));
      if (appr.decisionNote) box.appendChild(make('span', 'hist-muted', '审批意见：' + appr.decisionNote));
      wrap.appendChild(box);
    }

    if (log.requirementChangedDuringRun) {
      const box = make('div', 'hist-alert is-approval');
      box.appendChild(make('strong', '', '执行期间任务要求被修改过'));
      box.appendChild(make('span', '', '这份成果按开始执行时的要求完成，可能不符合现在的要求；验收时请留意，需要时重新执行。'));
      wrap.appendChild(box);
    }

    if (log.status === 'running' && log.liveStage) {
      wrap.appendChild(make('p', 'hist-muted', '正在：' + log.liveStage));
    }

    const delivery = renderDeliverySection(log);
    if (delivery) wrap.appendChild(delivery);
    const sources = renderSourcesSection(log, ctx);
    if (sources) wrap.appendChild(sources);

    const folds = make('div', 'hist-folds');
    const idBase = 'hist-' + log.id + '-';
    const diffs = Workbench.store.getRunInputDiff(task, log);
    if (diffs.length) {
      folds.appendChild(makeFold(idBase + 'diff', '任务要求的变化 ' + diffs.length + ' 处', function (body) {
        const ul = make('ul', 'hist-plain-list');
        diffs.forEach(function (line) { ul.appendChild(make('li', '', line)); });
        body.appendChild(ul);
      }));
    }
    if (log.output && !isTextDelivery(log)) {
      const label = log.executorType === 'ai' ? 'AI 的执行汇报' : '提交说明';
      folds.appendChild(makeFold(idBase + 'output', label, function (body) {
        body.appendChild(make('pre', 'ai-output-body', log.output));
      }));
    }
    const tools = Array.isArray(log.toolSteps) ? log.toolSteps : [];
    if (tools.length) {
      folds.appendChild(makeFold(idBase + 'tools', '工具调用 ' + tools.length + ' 次', function (body) {
        const ol = make('ol', 'hist-tools');
        tools.forEach(function (st) {
          const li = make('li', st.ok ? '' : 'is-fail');
          li.appendChild(make('span', 'hist-tool-name', st.tool || 'tool'));
          if (st.args) li.appendChild(make('span', 'hist-tool-arg', st.args));
          li.appendChild(make('span', 'hist-tool-res', (st.ok ? '✓ ' : '✕ ') + (st.summary || '') +
            (st.durationMs ? (' · ' + (st.durationMs >= 1000 ? (st.durationMs / 1000).toFixed(1) + 's' : st.durationMs + 'ms')) : '')));
          ol.appendChild(li);
        });
        body.appendChild(ol);
      }));
    }
    const process = processFilesOf(log);
    if (process.length && log.workspaceDir && log.folderName) {
      folds.appendChild(makeFold(idBase + 'process', '过程资料 ' + process.length + ' 个', function (body) {
        const bar = make('div', 'hist-file-bar');
        process.forEach(function (fp) {
          const link = make('a', 'hist-file is-process', shortFileName(fp));
          link.href = fileUrl(log, fp);
          link.target = '_blank';
          link.rel = 'noopener';
          link.title = fp;
          bar.appendChild(link);
        });
        body.appendChild(bar);
      }));
    }
    if (ctx.attempts) folds.appendChild(ctx.attempts);
    if (folds.children.length) wrap.appendChild(folds);
    return wrap;
  }

  function attemptLabel(log, chronoLogs) {
    if (log.status === 'completed') {
      const nth = chronoLogs.filter(function (l) {
        return l.status === 'completed' && (l.startedAt || 0) <= (log.startedAt || 0);
      }).length;
      return { text: '第 ' + nth + ' 版 · 已交付', cls: 'is-done' };
    }
    if (isFailedRun(log)) {
      const fixedLater = chronoLogs.some(function (l) {
        return l.status === 'completed' && (l.startedAt || 0) > (log.startedAt || 0);
      });
      return { text: (isQualityFailed(log) ? runStateLabel(log) : '执行报错') + (fixedLater ? ' · 之后已解决' : ''), cls: 'is-failed' };
    }
    return { text: runStateLabel(log), cls: 'is-' + log.status };
  }

  function renderAttempts(task, row, ctx, title) {
    if (!row.earlier.length) return null;
    return makeFold('hist-' + row.key + '-earlier', title.replace('{n}', row.earlier.length), function (body) {
      const list = make('div', 'hist-attempts');
      row.earlier.forEach(function (log) {
        const label = attemptLabel(log, row.allLogs);
        const item = make('details', 'hist-attempt ' + label.cls);
        item.id = 'hist-' + log.id + '-attempt';
        const sum = make('summary', 'hist-attempt-sum');
        const head = make('span', 'hist-attempt-head');
        head.append(
          make('span', 'hist-attempt-title', shortTime(log.startedAt) + ' · ' + (log.executorName || '未指派') + ' · ' + runDurationText(log)),
          make('span', 'hist-attempt-state', label.text)
        );
        const showcase = showcaseFilesOf(log).map(shortFileName);
        const line = isFailedRun(log)
          ? ((log.errorSnapshot && log.errorSnapshot.reason) || log.error || '')
          : (showcase.length ? showcase.join('、') : (log.summary || ''));
        sum.append(chevron(), head);
        if (line) sum.appendChild(make('span', 'hist-attempt-line', line));
        item.appendChild(sum);
        const body = make('div', 'hist-attempt-body');
        const chip = U.qualityChip(task, log);
        if (chip) body.appendChild(chip);
        body.appendChild(renderRunBody(task, log, { sourceOf: ctx.sourceOf }));
        item.appendChild(body);
        list.appendChild(item);
      });
      body.appendChild(list);
    });
  }

  function renderChangesSection(row, log) {
    const highlights = extractRoundChangeHighlights(log.output);
    if (!row.reworkFeedback && !highlights) return null;
    const sec = make('section', 'hist-sec');
    sec.appendChild(make('h4', 'hist-sec-title', row.reworkFeedback && row.previousVersion
      ? ('这次改了什么（回应第 ' + row.previousVersion + ' 版的意见）')
      : '这次改了什么'));
    if (row.reworkFeedback) sec.appendChild(make('p', 'hist-feedback', '你的意见：' + row.reworkFeedback));
    if (highlights) sec.appendChild(make('pre', 'hist-highlights', highlights.replace(/\*\*(.+?)\*\*/g, '$1')));
    return sec;
  }

  function renderHistoryRow(task, row, ctx) {
    const hasBody = Boolean(row.main || row.earlier.length);
    const box = make(hasBody ? 'details' : 'div', 'hist-row is-' + row.state);
    box.id = 'hist-row-' + row.key;
    const head = make(hasBody ? 'summary' : 'div', 'hist-row-sum');

    const badge = make('span', 'hist-badge' + (ctx.isGroup ? '' : ' is-wide'), row.badge);
    const main = make('span', 'hist-row-main');
    const titleLine = make('span', 'hist-row-title', row.title);
    const meta = [];
    const member = !row.main && row.item && row.item.assigneeId ? Workbench.store.getMemberById(row.item.assigneeId) : null;
    const who = row.main ? row.main.executorName : (member ? member.name : '');
    if (who) meta.push(who);
    if (row.main) meta.push(runDurationText(row.main));
    if (row.version) meta.push('第 ' + row.version + ' 版');
    if (meta.length) titleLine.appendChild(make('span', 'hist-row-meta', ' · ' + meta.join(' · ')));
    main.appendChild(titleLine);

    if (row.rejectFeedback) main.appendChild(make('span', 'hist-feedback', '你的意见：' + row.rejectFeedback));

    const chips = make('span', 'hist-chips');
    if (row.main) {
      showcaseFilesOf(row.main).forEach(function (fp) {
        chips.appendChild(make('span', 'hist-chip', shortFileName(fp)));
      });
    }
    // 从断点重新执行时没勾选、原样保留的步骤
    if (row.kept) {
      chips.appendChild(make('span', 'hist-chip is-note', '本次沿用'));
      const staleNums = (row.kept.staleFrom || []).map(function (id) {
        const at = (task.groupItems || []).findIndex(function (item) { return item.id === id; });
        return at >= 0 ? '第 ' + (at + 1) + ' 步' : '';
      }).filter(Boolean);
      if (staleNums.length) {
        chips.appendChild(make('span', 'hist-chip is-retry', '基于' + staleNums.join('、') + '的旧产出'));
      }
    }
    const chip = row.main && U.qualityChip(task, row.main);
    if (chip) chips.appendChild(chip);
    const retried = row.earlier.filter(isFailedRun);
    const redone = retried.filter(isQualityFailed).length;
    if (retried.length > redone) chips.appendChild(make('span', 'hist-chip is-retry', '↻ 报错重试 ' + (retried.length - redone) + ' 次'));
    if (redone) chips.appendChild(make('span', 'hist-chip is-retry', '↻ 质检没过重做 ' + redone + ' 次'));
    if (!row.main && row.earlier.length && row.item) {
      const delivered = row.earlier.filter(function (log) { return log.status === 'completed'; }).length;
      chips.appendChild(make('span', 'hist-chip is-note', delivered
        ? ('之前交过 ' + delivered + ' 版（任务组改动前）')
        : ('之前尝试过 ' + row.earlier.length + ' 次')));
    }
    if (chips.children.length) main.appendChild(chips);

    const right = make('span', 'hist-row-right');
    if (ctx.isGroup && row.delivered && row.item && Workbench.store.getGroupStepFolder) {
      const stepFolder = Workbench.store.getGroupStepFolder(task, row.item.id);
      if (stepFolder) {
        const viewBtn = make('button', 'hist-dir-btn hist-step-folder-btn', '📂 查看本步结果');
        viewBtn.type = 'button';
        viewBtn.title = 'workspaces/' + stepFolder.workspaceDir + '/outputs/' + stepFolder.folderName;
        viewBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          U.openStepResultFolder(stepFolder);
        });
        right.appendChild(viewBtn);
      }
    }
    right.appendChild(make('span', 'hist-state is-' + row.state, row.stateLabel));
    if (hasBody) right.appendChild(chevron());
    head.append(badge, main, right);
    box.appendChild(head);

    if (hasBody) {
      const body = make('div', 'hist-row-body');
      const attempts = renderAttempts(task, row, ctx, ctx.isGroup ? '之前的 {n} 次尝试' : '这一版之前的 {n} 次尝试');
      if (row.main) {
        body.appendChild(renderRunBody(task, row.main, {
          sourceOf: ctx.sourceOf,
          changes: ctx.isGroup ? null : renderChangesSection(row, row.main),
          attempts: attempts,
        }));
      } else if (attempts) {
        attempts.open = true;
        body.appendChild(attempts);
      }
      box.appendChild(body);
    }
    return box;
  }

  // 任务组里「引用源」标注来自哪一步：按文件名对照各步骤交过的成品
  function makeGroupSourceResolver(task) {
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    return function (name, log) {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        if (log && log.groupStepId === items[i].id) continue;
        const delivered = logs.some(function (l) {
          return l.groupStepId === items[i].id && l.status === 'completed' &&
            showcaseFilesOf(l).some(function (fp) { return baseName(fp) === name; });
        });
        if (delivered) return 'T' + (i + 1);
      }
      return '';
    };
  }

  function rememberOpenDetails() {
    const timeline = els.modalHistoryTimeline;
    timeline.querySelectorAll('details[id]').forEach(function (d) {
      if (d.open) expandedHistoryRounds.add(d.id);
      else expandedHistoryRounds.delete(d.id);
    });
  }

  function restoreOpenDetails() {
    els.modalHistoryTimeline.querySelectorAll('details[id]').forEach(function (d) {
      if (expandedHistoryRounds.has(d.id)) d.open = true;
    });
  }

  function renderModalHistoryTab(task) {
    const info = describeTaskHistory(task);
    const rows = info.rows;
    const hasLogs = Array.isArray(task.executionLogs) && task.executionLogs.length > 0;
    if (els.taskTabHistoryCount) {
      els.taskTabHistoryCount.textContent = info.count;
      els.taskTabHistoryCount.hidden = !info.count;
    }
    if (!els.modalHistoryEmpty || !els.modalHistoryContent) return;

    if (!hasLogs && !info.isGroup) {
      els.modalHistoryEmpty.hidden = false;
      els.modalHistoryContent.hidden = true;
      els.modalHistoryTimeline.replaceChildren();
      expandedHistoryRounds.clear();
      return;
    }
    els.modalHistoryEmpty.hidden = true;
    els.modalHistoryContent.hidden = false;

    if (els.modalHistorySummary) {
      els.modalHistorySummary.replaceChildren();
      els.modalHistorySummary.appendChild(document.createTextNode(info.parts.join(' · ')));
      if (info.errorCount) {
        els.modalHistorySummary.appendChild(document.createTextNode(' · '));
        els.modalHistorySummary.appendChild(make('span', 'hist-summary-error', '报错 ' + info.errorCount + ' 次'));
        els.modalHistorySummary.appendChild(make('span', 'hist-muted', info.unresolvedErrors
          ? ('（' + info.unresolvedErrors + ' 处未解决）') : '（都已解决）'));
      }
    }

    const filter = ['all', 'delivered', 'error'].indexOf(S.historyFilter) !== -1 ? S.historyFilter : 'all';
    if (els.modalHistoryFilters) {
      els.modalHistoryFilters.querySelectorAll('[data-history-filter]').forEach(function (b) {
        const on = b.dataset.historyFilter === filter;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    const shown = rows.filter(function (row) {
      if (filter === 'delivered') return row.delivered;
      if (filter === 'error') return row.failedCount > 0;
      return true;
    });

    const focused = document.activeElement && els.modalHistoryTimeline.contains(document.activeElement)
      ? document.activeElement.closest('details[id]') : null;
    const focusedId = focused ? focused.id : '';
    rememberOpenDetails();

    // 第一次打开：任务组展开最近动过的那一步，单个任务展开最新一版
    if (!expandedHistoryRounds.has('__defaults__')) {
      expandedHistoryRounds.add('__defaults__');
      const latest = (task.executionLogs || [])[0];
      const target = info.isGroup
        ? rows.find(function (row) { return latest && row.item && row.item.id === latest.groupStepId; })
        : rows[0];
      if (target && (target.main || target.earlier.length)) expandedHistoryRounds.add('hist-row-' + target.key);
    }

    els.modalHistoryTimeline.replaceChildren();
    if (!shown.length) {
      els.modalHistoryTimeline.appendChild(make('p', 'task-panel-empty',
        filter === 'error' ? '没有报错记录' : (filter === 'delivered' ? '还没有交付记录' : '暂无执行记录')));
      return;
    }

    const ctx = {
      isGroup: info.isGroup,
      sourceOf: info.isGroup ? makeGroupSourceResolver(task) : null,
    };
    const frag = document.createDocumentFragment();
    shown.forEach(function (row) { frag.appendChild(renderHistoryRow(task, row, ctx)); });
    if (!info.isGroup && shown.length > 1) {
      frag.appendChild(make('p', 'hist-foot', '最新的版本在最上面，旧版本点开能看当时的成果和说明'));
    }
    els.modalHistoryTimeline.appendChild(frag);
    restoreOpenDetails();

    if (focusedId) {
      const again = document.getElementById(focusedId);
      if (again && again.firstElementChild) again.firstElementChild.focus({ preventScroll: true });
    }
  }

  function renderModalExecLogs(task) {
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    if (logs.length === 0) {
      els.modalExecLogWrap.hidden = true;
      return;
    }

    els.modalExecLogWrap.hidden = false;
    els.modalExecLogCount.textContent = '共 ' + logs.length + ' 条执行记录';
    els.modalExecLogList.innerHTML = '';

    const stateLabels = {
      running: '执行中',
      completed: '已完成',
      failed: '执行失败',
      awaiting_approval: '等待审批',
      cancelled: '已取消',
    };

    const currentRun = U.getCurrentSuccessfulExecution(task);
    const rejectedIds = new Set(logs.map(function (log) {
      const rework = U.getRework(task, log);
      return rework && rework.previousLogId;
    }).filter(Boolean));
    const parsedExecRs = Workbench.store.resolveLogsRoundSteps(logs);
    const fragment = document.createDocumentFragment();
    logs.forEach(function (log, idx) {
      const rsEntry = parsedExecRs.byId[log.id];
      const rNum = rsEntry ? rsEntry.roundNumber : (logs.length - idx);
      const sNum = rsEntry ? rsEntry.stepNumber : 1;
      const card = document.createElement('div');
      card.className = 'exec-log-card';

      const top = document.createElement('div');
      top.className = 'exec-log-top';

      const title = document.createElement('span');
      title.className = 'exec-log-title';
      title.textContent = '第 ' + rNum + ' 轮 · Step ' + sNum + ' · ' + (log.executorType === 'ai' ? '🤖 ' : '👤 ') + log.executorName;
      top.appendChild(title);

      const stateEl = document.createElement('span');
      const rejected = rejectedIds.has(log.id);
      stateEl.className = 'exec-log-state ' + (rejected ? 'awaiting_approval' : log.status);
      stateEl.textContent = rejected ? '已退回' : isQualityFailed(log) || Workbench.store.isRunStopping(log) ? runStateLabel(log) : (log.status === 'cancelled' && log.cancelledBy === 'manual_stop' ? '已手动切断' : (stateLabels[log.status] || log.status));
      top.appendChild(stateEl);
      card.appendChild(top);

      const grid = document.createElement('div');
      grid.className = 'exec-log-grid';

      const addKv = function (label, value, options) {
        const opts = options || {};
        const item = document.createElement('div');
        item.className = 'exec-log-kv';

        const k = document.createElement('span');
        k.className = 'exec-log-k';
        k.textContent = label + '：';
        item.appendChild(k);

        const v = document.createElement('span');
        v.className = 'exec-log-v' + (opts.mono ? ' mono' : '');
        if (opts.liveStart) {
          v.dataset.liveStart = String(opts.liveStart);
          v.textContent = U.formatDuration(Date.now() - opts.liveStart);
        } else {
          v.textContent = value;
        }
        item.appendChild(v);
        grid.appendChild(item);
      };

      addKv('开始时间', U.formatTimeWithSeconds(log.startedAt));
      addKv('结束时间', log.endedAt ? U.formatTimeWithSeconds(log.endedAt) : '执行中...');
      if (log.status === 'running') {
        addKv('已用时', '', { liveStart: log.startedAt });
      } else {
        addKv('总用时', U.formatDuration(log.durationMs));
      }

      const modelText = log.executorType === 'ai'
        ? log.model
        : '人工执行';
      addKv('使用模型', modelText, { mono: log.executorType === 'ai' });

      card.appendChild(grid);

      const rework = U.getRework(task, log);
      if (rework && (idx > 0 || log.status === 'completed')) {
        const review = document.createElement('p');
        review.className = 'rework-feedback';
        review.textContent = '审核意见：' + rework.feedback;
        card.appendChild(review);
      }

      if (log.status === 'completed' && log !== currentRun && log.output) {
        const version = document.createElement('details');
        version.id = 'run-output-' + log.id;
        const label = document.createElement('summary');
        label.textContent = rejected ? '查看被退回的正文' : '查看该次交付正文';
        const content = document.createElement('pre');
        content.className = 'ai-output-body';
        content.textContent = log.output;
        version.appendChild(label);
        version.appendChild(content);
        card.appendChild(version);
      }

      // 工具调用轨迹默认收起，按需展开该次执行的明细。
      if (Array.isArray(log.toolSteps) && log.toolSteps.length > 0) {
        const toolIcons = {
          web_search: '🌐',
          fetch_url: '🔗',
          write_file: '📝',
          read_file: '📖',
          list_files: '📂',
          export_word_docx: '📄',
          transcribe_narration: '🎙️',
          render_remotion_video: '🎞️',
          run_python: '🐍',
          publish_todo_task: '📋',
        };
        const toolsBox = document.createElement('details');
        toolsBox.className = 'exec-tools-box';

        const toolsHead = document.createElement('summary');
        toolsHead.className = 'exec-tools-head';
        toolsHead.textContent = '🔧 工具调用轨迹（共 ' + log.toolSteps.length + ' 步）';
        toolsBox.appendChild(toolsHead);

        log.toolSteps.forEach(function (st) {
          const line = document.createElement('div');
          line.className = 'exec-tool-step ' + (st.ok ? 'ok' : 'err');
          const icon = toolIcons[st.tool] || '⚙️';
          const secText = st.durationMs >= 1000
            ? ((st.durationMs / 1000).toFixed(1) + 's')
            : ((st.durationMs || 0) + 'ms');
          line.textContent =
            st.step + '. ' + icon + ' ' + st.tool +
            (st.args ? '(' + st.args + ')' : '') +
            ' — ' + (st.ok ? '✓ ' : '✕ ') + (st.summary || '') +
            ' [' + secText + ']';
          toolsBox.appendChild(line);
        });
        card.appendChild(toolsBox);
      }

      // 真实产出文件快捷打开列表（结果展示高亮置顶，过程资料次级收纳）
      const delivery = U.resolveRunDelivery(task, log);
      const loggedFiles = Array.isArray(log.files) && log.files.length ? log.files : (delivery ? delivery.files : []);
      if (loggedFiles.length > 0 && log.workspaceDir && log.folderName) {
        const baseOrigin = (global.location && global.location.protocol === 'file:')
          ? 'http://127.0.0.1:8765'
          : '';
        const makeFileLink = function (relFile, isSecondary) {
          const link = document.createElement('a');
          link.className = 'exec-file-chip' + (isSecondary ? ' is-process' : '');
          const encodedPath = ['workspaces', log.workspaceDir, 'outputs', log.folderName]
            .concat(String(relFile).split('/'))
            .map(function (seg) { return encodeURIComponent(seg); })
            .join('/');
          link.href = baseOrigin + '/' + encodedPath;
          link.target = '_blank';
          link.rel = 'noopener';
          const shortLabel = String(relFile).replace(/^结果展示\//, '').replace(/^过程资料\//, '');
          link.title = relFile;
          link.textContent = (isSecondary ? '📎 ' : '📄 ') + shortLabel;
          return link;
        };

        const showcaseFiles = loggedFiles.filter(function (f) { return String(f).startsWith('结果展示/'); });
        const processFiles = loggedFiles.filter(function (f) { return !String(f).startsWith('结果展示/'); });

        if (showcaseFiles.length > 0) {
          const showcaseBox = document.createElement('div');
          showcaseBox.className = 'exec-files-box';
          const showcaseLabel = document.createElement('span');
          showcaseLabel.className = 'exec-files-label is-showcase';
          showcaseLabel.textContent = rejected ? '被退回的版本：' : '结果展示：';
          showcaseBox.appendChild(showcaseLabel);
          showcaseFiles.forEach(function (f) { showcaseBox.appendChild(makeFileLink(f, false)); });
          card.appendChild(showcaseBox);
        }

        if (processFiles.length > 0) {
          const procBox = document.createElement('div');
          procBox.className = 'exec-files-box';
          const procLabel = document.createElement('span');
          procLabel.className = 'exec-files-label';
          procLabel.textContent = '📦 过程资料：';
          procBox.appendChild(procLabel);
          processFiles.forEach(function (f) { procBox.appendChild(makeFileLink(f, showcaseFiles.length > 0)); });
          card.appendChild(procBox);
        }
      }

      if (log.error) {
        const errEl = document.createElement('p');
        errEl.className = 'exec-log-error';
        errEl.textContent = log.error;
        card.appendChild(errEl);
      }

      fragment.appendChild(card);
    });

    els.modalExecLogList.appendChild(fragment);
  }

  Object.assign(U, {
    describeTaskHistory: describeTaskHistory,
    groupLogsIntoRounds: groupLogsIntoRounds,
    renderModalExecLogs: renderModalExecLogs,
    renderModalHistoryTab: renderModalHistoryTab,
    renderModalRework: renderModalRework,
  });
})(window);

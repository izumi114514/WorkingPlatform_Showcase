window.Workbench.storeModules.delivery = function (state, domain) {
  'use strict';
  const { STATUS } = domain.constants;

  // 交付要求（交付契约）：选了格式就按这里逐项检查成品，不再从任务正文里猜；不填时仍按正文判断。
  // 格式对应的扩展名只在这里定义，执行时由 resolveDeliveryContract 带进请求，服务端照着检查。
  const DELIVERY_FORMATS = Object.freeze([
    { id: 'docx', label: 'Word 文档', unit: '份', exts: ['.docx'] },
    { id: 'pptx', label: 'PPT', unit: '份', exts: ['.pptx'] },
    { id: 'xlsx', label: 'Excel 表格', unit: '份', exts: ['.xlsx'] },
    { id: 'pdf', label: 'PDF', unit: '份', exts: ['.pdf'] },
    { id: 'md', label: 'Markdown 文档', unit: '份', exts: ['.md'] },
    { id: 'image', label: '图片', unit: '张', exts: ['.png', '.jpg', '.jpeg', '.webp', '.gif'] },
    { id: 'video', label: '视频', unit: '个', exts: ['.mp4', '.webm', '.mov'], timed: true },
    { id: 'audio', label: '音频', unit: '段', exts: ['.wav', '.mp3', '.ogg', '.m4a'], timed: true },
  ]);
  const DELIVERY_MAX_COUNT = 50;
  const DELIVERY_MAX_DURATION_SEC = 7200;

  function getDeliveryFormat(id) {
    return DELIVERY_FORMATS.find(function (f) { return f.id === id; }) || null;
  }

  // 往期查重：步骤绑定账号下的一个项目库，执行时 AI 用 check_library_duplicates 对比今天之前最近 days 天的稿件。
  // folder 为空表示用步骤标题（与同步到项目库时的步骤文件夹同名）。未绑定返回 null。
  const LIBRARY_CHECK_DAYS_DEFAULT = 2;
  const LIBRARY_CHECK_DAYS_MAX = 14;

  // 往期查重只给「信息搜集与调研」类别的步骤用：认内置类别 id，也认用户自建的同名类别（与 agent/execution.py 一致）
  function isInfoResearchCategory(categoryId) {
    if (!categoryId) return false;
    if (categoryId === 'cat_info_research') return true;
    const cat = state.categories.find(function (c) { return c.id === categoryId; });
    return Boolean(cat && String(cat.name || '').trim() === '信息搜集与调研');
  }

  // 步骤实际生效的查重绑定：换成别的类别后不再带进执行请求
  function groupStepLibraryCheck(item) {
    return item && isInfoResearchCategory(item.categoryId) ? normalizeLibraryCheck(item.libraryCheck) : null;
  }

  function normalizeLibraryCheck(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    if (!projectId) return null;
    const folder = String(raw.folder || '').trim().replace(/[\\/]+/g, '/').replace(/^\/+|\/+$/g, '').slice(0, 120);
    const days = Math.round(Number(raw.days));
    return {
      projectId: projectId,
      folder: folder,
      days: days >= 1 ? Math.min(days, LIBRARY_CHECK_DAYS_MAX) : LIBRARY_CHECK_DAYS_DEFAULT,
    };
  }

  // 只保留有效的几项；什么都没填返回 null（不写进任务，老任务的内容签名也不变）
  function normalizeDeliveryContract(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const fmt = getDeliveryFormat(String(src.format || ''));
    const out = {};
    if (fmt) {
      out.format = fmt.id;
      const count = Math.floor(Number(src.minCount));
      if (count > 1) out.minCount = Math.min(count, DELIVERY_MAX_COUNT);
      const seconds = Math.floor(Number(src.minDurationSec));
      if (fmt.timed && seconds > 0) out.minDurationSec = Math.min(seconds, DELIVERY_MAX_DURATION_SEC);
    }
    if (src.requireWebSearch === true) out.requireWebSearch = true;
    return Object.keys(out).length ? out : null;
  }

  // 带进执行请求的完整版本：补上名称、单位和扩展名，服务端不用再维护一份对照表
  function resolveDeliveryContract(task) {
    const contract = normalizeDeliveryContract(task && task.deliveryContract);
    if (!contract) return null;
    const fmt = contract.format ? getDeliveryFormat(contract.format) : null;
    return Object.assign({}, contract, fmt ? {
      minCount: contract.minCount || 1,
      label: fmt.label,
      unit: fmt.unit,
      exts: fmt.exts.slice(),
    } : {});
  }

  // 一句话说明，用于任务详情和执行提示词，例如「PPT 至少 1 份 · 必须联网查证」
  function describeDeliveryContract(raw) {
    const contract = normalizeDeliveryContract(raw);
    if (!contract) return '';
    const parts = [];
    const fmt = contract.format ? getDeliveryFormat(contract.format) : null;
    if (fmt) {
      let text = fmt.label + ' 至少 ' + (contract.minCount || 1) + ' ' + fmt.unit;
      if (contract.minDurationSec) text += '，每' + fmt.unit + '不少于 ' + contract.minDurationSec + ' 秒';
      parts.push(text);
    }
    if (contract.requireWebSearch) parts.push('必须联网查证');
    return parts.join(' · ');
  }

  function getRunDelivery(task, log) {
    if (!log || log.status !== 'completed' || !log.workspaceDir || !log.folderName) return null;
    const recorded = Array.isArray(log.files) ? log.files : [];
    const files = recorded.filter(function (path) {
      return typeof path === 'string' && path.startsWith('结果展示/');
    });
    if (!recorded.length) {
      // 旧版纯文字交付只写入产出索引，按本次执行的目录精确匹配。
      const prefix = 'workspaces/' + log.workspaceDir + '/outputs/' + log.folderName + '/结果展示/';
      const saved = domain.members.getMemberOutputs(log.workspaceDir).find(function (item) {
        return item.taskId === task.id && item.savedToDisk && item.folderName === log.folderName &&
          String(item.relativePath || '').startsWith(prefix) && item.relativePath.length > prefix.length;
      });
      if (saved) files.push('结果展示/' + saved.relativePath.slice(prefix.length));
    }
    return files.length ? { workspaceDir: log.workspaceDir, folderName: log.folderName, files: files } : null;
  }

  // 解析任务组某一步（未传 stepId 时取本轮最近完成的步骤）的产出文件夹定位
  function getGroupStepFolder(task, stepId) {
    if (!task || !task.isGroup) return null;
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    if (!items.length) return null;
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];

    let targetIndex = -1;
    if (stepId) {
      targetIndex = items.findIndex(function (item) { return item && item.id === stepId; });
    } else {
      const latestDone = logs.find(function (entry) {
        return entry && entry.status === 'completed' && entry.groupStepId &&
          (!entry.groupRunId || !task.groupRunId || entry.groupRunId === task.groupRunId);
      });
      if (latestDone) {
        targetIndex = items.findIndex(function (item) { return item && item.id === latestDone.groupStepId && item.status === 'done'; });
      }
      if (targetIndex < 0) {
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (items[i] && items[i].status === 'done') {
            targetIndex = i;
            break;
          }
        }
      }
    }
    if (targetIndex < 0) return null;
    const item = items[targetIndex];
    if (!item || item.status !== 'done') return null;

    const matchedLog = logs.find(function (entry) {
      if (!entry || entry.status !== 'completed') return false;
      if (item.logId && entry.id === item.logId) return true;
      return entry.groupStepId === item.id &&
        (!entry.groupRunId || !task.groupRunId || entry.groupRunId === task.groupRunId);
    });

    const snap = item.delivery && typeof item.delivery === 'object' ? item.delivery : null;
    const workspaceDir = String((snap && snap.workspaceDir) || (matchedLog && matchedLog.workspaceDir) || '').trim();
    const folderName = String((snap && snap.folderName) || (matchedLog && matchedLog.folderName) || '').trim();
    if (!workspaceDir || !folderName) return null;

    const delivery = (snap && getRunDelivery(task, Object.assign({ status: 'completed' }, snap))) ||
      getRunDelivery(task, matchedLog);
    return {
      stepId: item.id,
      stepIndex: targetIndex,
      stepTitle: item.title || '',
      workspaceDir: workspaceDir,
      folderName: folderName,
      hasShowcase: Boolean(delivery && Array.isArray(delivery.files) && delivery.files.length > 0),
    };
  }

  function getProjectDelivery(task, scope, includePendingReview) {
    if (!task) return null;
    if (!domain.review.isTaskAccepted(task) && !(includePendingReview && task.status === STATUS.REVIEW)) return null;
    const logs = task.executionLogs || [];
    const items = task.isGroup ? task.groupItems || [] : [];
    if (task.isGroup && (!items.length || items.some(function (item) { return item.status !== 'done'; }))) return null;
    const stages = (task.isGroup ? items : [null]).map(function (item, index) {
      const log = item ? logs.find(function (entry) {
        return entry && entry.id === item.logId && entry.status === 'completed' &&
          (!entry.groupRunId || !task.groupRunId || entry.groupRunId === task.groupRunId);
      }) : logs[0];
      const snapshot = item && item.delivery;
      const persisted = snapshot && getRunDelivery(task, Object.assign({ status: 'completed' }, snapshot));
      const delivery = persisted || getRunDelivery(task, log);
      const completed = log && log.status === 'completed';
      return {
        number: index + 1,
        title: item ? item.title : '最终交付',
        recording: (completed && (log.id || log.folderName)) || (delivery && delivery.folderName) || '',
        delivery: delivery,
        text: !delivery && completed ? String(log.output || '').trim() : '',
      };
    });
    if (!stages.some(function (stage) { return stage.delivery || stage.text; })) return null;
    return {
      title: (task.isGroup && task.groupTitle) || task.title || '未命名任务',
      isGroup: Boolean(task.isGroup),
      taskId: task.id,
      taskCode: task.taskCode || '',
      acceptedAt: task.completedAt || null,
      deliveryAt: (logs[0] && logs[0].endedAt) || task.completedAt || task.updatedAt,
      run: JSON.stringify([task.groupRunId || '', stages.map(function (stage) { return stage.recording; })]),
      stages: scope === 'final' ? stages.slice(-1) : stages,
    };
  }

  return {
    DELIVERY_FORMATS, LIBRARY_CHECK_DAYS_DEFAULT, LIBRARY_CHECK_DAYS_MAX, isInfoResearchCategory,
    groupStepLibraryCheck, normalizeLibraryCheck, normalizeDeliveryContract,
    resolveDeliveryContract, describeDeliveryContract, getRunDelivery, getGroupStepFolder,
    getProjectDelivery
  };
};

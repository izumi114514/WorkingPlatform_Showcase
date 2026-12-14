window.Workbench.storeModules.reasoning = function (state, domain, Workbench) {
  'use strict';
  const { MODEL_REASONING_KEY } = domain.constants;

  // 推理强度：存的是各家模型自己的取值（如 DeepSeek 的 low / high / max），不做统一换算。
  // 每个模型有哪些档位，在「配置模型」拉取时记下来（DeepSeek 接口自带、OpenAI 探测、Antigravity 看同名不同档的模型），
  // 拉不到的按模型信息表（model-catalog.js）里的官方对照表补（Gemini、通义）。空串 = 默认：任务跟随员工，员工跟随模型自己的默认。
  const REASONING_VALUE_RE = /^(?:none|off|on|minimal|low|medium|high|xhigh|max|budget:-?\d{1,6})$/;
  const REASONING_LEVEL_ORDER = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'on'];
  const REASONING_LEVEL_NAMES = {
    minimal: '极少', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高',
  };
  const AGY_LEVEL_SUFFIX = /-(minimal|low|medium|high|xhigh|max)$/;

  function normalizeReasoningEffort(val) {
    const s = String(val || '').trim().toLowerCase();
    return REASONING_VALUE_RE.test(s) ? s : '';
  }

  function reasoningLabel(value) {
    const v = normalizeReasoningEffort(value);
    if (!v) return '默认';
    if (v === 'none' || v === 'off' || v === 'budget:0') return '关闭思考';
    if (v === 'on') return '开启思考';
    if (v === 'budget:-1') return '自动（模型自己决定思考多少）';
    if (v.indexOf('budget:') === 0) return '思考上限 ' + v.slice(7) + ' tokens';
    return v + '（' + REASONING_LEVEL_NAMES[v] + '）';
  }

  function normalizeReasoningInfo(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) return null;
    const levels = [];
    raw.levels.forEach(function (lv) {
      const v = normalizeReasoningEffort(lv);
      if (v && levels.indexOf(v) === -1) levels.push(v);
    });
    const defaultLevel = normalizeReasoningEffort(raw.defaultLevel);
    return {
      levels: levels,
      defaultLevel: levels.indexOf(defaultLevel) !== -1 ? defaultLevel : '',
      source: ['api', 'probe'].indexOf(raw.source) !== -1 ? raw.source : 'api',
    };
  }

  function readModelReasoningMap() {
    try {
      const parsed = JSON.parse(domain.storage.storage().getItem(MODEL_REASONING_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  // 记下某厂商若干模型的档位（来自拉取接口或探测）；传 null 表示删掉记录、回到对照表
  function setModelReasoning(provider, entries) {
    const map = readModelReasoningMap();
    const bucket = Object.assign({}, map[provider] || {});
    Object.keys(entries || {}).forEach(function (id) {
      const info = normalizeReasoningInfo(entries[id]);
      if (info) bucket[id] = info;
      else delete bucket[id];
    });
    map[provider] = bucket;
    domain.storage.writeStorage(MODEL_REASONING_KEY, map);
  }

  function recordFetchedReasoning(provider, modelsList) {
    const entries = {};
    (modelsList || []).forEach(function (m) {
      if (!m || typeof m.id !== 'string') return;
      if (m.reasoning) entries[m.id] = Object.assign({ source: 'api' }, m.reasoning);
      else if (m.thinking === false) entries[m.id] = { levels: [], source: 'api' };
    });
    if (Object.keys(entries).length) setModelReasoning(provider, entries);
  }

  function agyReasoning(modelId) {
    const match = AGY_LEVEL_SUFFIX.exec(modelId);
    if (!match) return null;
    const base = modelId.slice(0, match.index);
    const variants = {};
    ((state.agyCliConfig && state.agyCliConfig.fetchedModels) || []).forEach(function (m) {
      const hit = AGY_LEVEL_SUFFIX.exec(m.id);
      if (hit && m.id.slice(0, hit.index) === base) variants[hit[1]] = m.id;
    });
    const levels = REASONING_LEVEL_ORDER.filter(function (lv) { return variants[lv]; });
    if (levels.length < 2) return null;
    return { levels: levels, defaultLevel: match[1], source: 'variants', variants: variants };
  }

  // 这个模型能选哪些推理档位：拉取 / 探测记录优先，其次按厂商规则或官方对照表；不知道就返回 null（只显示「默认」）
  function getModelReasoning(modelId) {
    const id = String(modelId || '').trim();
    if (!id) return null;
    const provider = domain.providers.getModelProvider(id);
    if (provider === 'agy_cli') return agyReasoning(id);
    const recorded = normalizeReasoningInfo((readModelReasoningMap()[provider] || {})[id]);
    if (recorded) return recorded.levels.length ? recorded : null;
    const known = Workbench.modelCatalog.getThinking(provider, id);
    return known ? Object.assign(known, { source: 'table' }) : null;
  }

  // 下拉选项：第一项「默认」，其余是这个模型真有的档位；已存的值当前模型不支持时保留显示，执行时按默认
  function getReasoningOptions(modelId, currentValue, defaultHint) {
    const info = getModelReasoning(modelId);
    const options = [{
      value: '',
      label: defaultHint || ('默认' + (info && info.defaultLevel ? '（模型默认：' + reasoningLabel(info.defaultLevel) + '）' : '')),
    }];
    (info ? info.levels : []).forEach(function (lv) {
      options.push({ value: lv, label: reasoningLabel(lv) });
    });
    const current = normalizeReasoningEffort(currentValue);
    if (current && !options.some(function (o) { return o.value === current; })) {
      options.push({ value: current, label: reasoningLabel(current) + ' · 当前模型不支持，执行时按默认', unsupported: true });
    }
    return options;
  }

  // 本次执行用哪个推理档位：任务选了且模型支持就用任务的；否则用员工的；都没有就不传，由模型自己决定。
  // Antigravity 的档位体现在模型名上（如 xxx-high），选了档位就换成同名的那一档模型，不另传参数。
  function resolveReasoning(task, member) {
    const modelId = domain.providers.getMemberModelId(member);
    const info = getModelReasoning(modelId);
    const levels = info ? info.levels : [];
    let level = '';
    let from = '';
    [['task', task && task.reasoningEffort], ['member', member && member.reasoningEffort]].some(function (pair) {
      const v = normalizeReasoningEffort(pair[1]);
      if (v && levels.indexOf(v) !== -1) {
        level = v;
        from = pair[0];
        return true;
      }
      return false;
    });
    if (level && info.variants) {
      return { level: level, from: from, effort: '', modelId: info.variants[level] };
    }
    return { level: level, from: from, effort: level, modelId: modelId };
  }

  return {
    normalizeReasoningEffort, reasoningLabel, setModelReasoning, recordFetchedReasoning,
    getModelReasoning, getReasoningOptions, resolveReasoning
  };
};

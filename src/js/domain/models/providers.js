window.Workbench.storeModules.providers = function (state, domain, Workbench) {
  'use strict';
  const { MEMBERS_KEY, GEMINI_KEY, DEEPSEEK_KEY, OPENAI_KEY, ALIYUN_KEY, FAL_KEY, AGY_CLI_KEY } = domain.constants;

  function normalizeFetchedModels(list) {
    const seen = {};
    const out = [];
    (list || []).forEach(function (item) {
      const id = item && typeof item.id === 'string' ? item.id.trim() : '';
      if (id && !seen[id]) {
        seen[id] = true;
        const label = item.label && typeof item.label === 'string' ? item.label.trim() : id;
        out.push({ id: id, label: label || id });
      }
    });
    return out;
  }

  function getModelProvider(modelId) {
    const id = (modelId || '').trim();
    if (!id) return 'gemini';
    // 名字能明确判定厂商时优先按名字走：
    // 阿里云的模型列表里也会出现 deepseek-* 这类第三方模型，不能因为"在阿里云列表里"就归给阿里云。
    const named = Workbench.modelCatalog.providerFromName(id);
    if (named) return named;
    if (state.agyCliConfig) {
      if (Array.isArray(state.agyCliConfig.enabledModels) && state.agyCliConfig.enabledModels.indexOf(id) !== -1) {
        return 'agy_cli';
      }
      if (Array.isArray(state.agyCliConfig.fetchedModels) && state.agyCliConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'agy_cli';
      }
    }
    if (state.falConfig) {
      if (Array.isArray(state.falConfig.enabledModels) && state.falConfig.enabledModels.indexOf(id) !== -1) {
        return 'fal';
      }
      if (Array.isArray(state.falConfig.fetchedModels) && state.falConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'fal';
      }
    }
    if (state.aliyunConfig) {
      if (Array.isArray(state.aliyunConfig.enabledModels) && state.aliyunConfig.enabledModels.indexOf(id) !== -1) {
        return 'aliyun';
      }
      if (Array.isArray(state.aliyunConfig.fetchedModels) && state.aliyunConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'aliyun';
      }
    }
    if (state.openaiConfig) {
      if (Array.isArray(state.openaiConfig.enabledModels) && state.openaiConfig.enabledModels.indexOf(id) !== -1) {
        return 'openai';
      }
      if (Array.isArray(state.openaiConfig.fetchedModels) && state.openaiConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'openai';
      }
    }
    if (state.deepseekConfig) {
      if (Array.isArray(state.deepseekConfig.enabledModels) && state.deepseekConfig.enabledModels.indexOf(id) !== -1) {
        return 'deepseek';
      }
      if (Array.isArray(state.deepseekConfig.fetchedModels) && state.deepseekConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'deepseek';
      }
    }
    if (state.geminiConfig) {
      if (Array.isArray(state.geminiConfig.enabledModels) && state.geminiConfig.enabledModels.indexOf(id) !== -1) {
        return 'gemini';
      }
      if (Array.isArray(state.geminiConfig.fetchedModels) && state.geminiConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'gemini';
      }
    }
    return Workbench.modelCatalog.fallbackProvider(id);
  }

  function getModelDisplayMeta(modelId) {
    const id = (modelId || '').trim();
    if (id === 'local_piper') {
      return { id: id, shortName: '本地配音（Piper）', label: '本地配音（Piper）', provider: 'local', providerLabel: '本地' };
    }
    const provider = getModelProvider(id);
    const providerLabel = Workbench.modelCatalog.PROVIDER_LABELS[provider] || 'Gemini';
    if (!id) {
      return { id: '', shortName: '未指定模型', label: '未指定模型', provider: 'gemini', providerLabel: 'Gemini' };
    }
    const fetchedPools = []
      .concat((state.agyCliConfig && state.agyCliConfig.fetchedModels) || [])
      .concat((state.geminiConfig && state.geminiConfig.fetchedModels) || [])
      .concat((state.deepseekConfig && state.deepseekConfig.fetchedModels) || [])
      .concat((state.openaiConfig && state.openaiConfig.fetchedModels) || [])
      .concat((state.aliyunConfig && state.aliyunConfig.fetchedModels) || [])
      .concat((state.falConfig && state.falConfig.fetchedModels) || []);
    for (let i = 0; i < fetchedPools.length; i += 1) {
      if (fetchedPools[i].id === id) {
        return {
          id: id,
          shortName: id,
          label: fetchedPools[i].label || id,
          provider: provider,
          providerLabel: providerLabel,
        };
      }
    }
    return { id: id, shortName: id, label: id, provider: provider, providerLabel: providerLabel };
  }

  function dedupeModelList(list) {
    const seen = {};
    const out = [];
    (list || []).forEach(function (item) {
      const id = typeof item === 'string' ? item.trim() : '';
      if (id && !seen[id]) {
        seen[id] = true;
        out.push(id);
      }
    });
    return out;
  }

  function getDefaultGeminiConfig() {
    return {
      mode: 'direct', // 'direct' | 'proxy'
      apiKey: '',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      proxyUrl: '/api/gemini',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getDefaultDeepSeekConfig() {
    return {
      mode: 'direct', // 'direct' | 'proxy'
      apiKey: '',
      baseUrl: 'https://api.deepseek.com',
      proxyUrl: '/api/deepseek',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getDefaultAliyunConfig() {
    return {
      mode: 'direct', // 'direct' | 'proxy'
      apiKey: '',
      baseUrl: 'https://dashscope.aliyuncs.com',
      // 原生接口（语音合成 / 万相视频等非对话能力）用的地址，可与对话 Base URL 不同
      dashscopeUrl: 'https://dashscope.aliyuncs.com',
      proxyUrl: '/api/aliyun',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getDefaultOpenAIConfig() {
    return {
      mode: 'direct', // 'direct' | 'proxy'
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      proxyUrl: '/api/openai',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getDefaultFalConfig() {
    return {
      mode: 'proxy', // 默认经本地 server.py 转发，避免浏览器跨域限制
      apiKey: '',
      baseUrl: 'https://fal.run',
      proxyUrl: '/api/fal',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getDefaultAgyCliConfig() {
    return {
      mode: 'proxy', // 固定经本地 server.py 调用本机 agy CLI
      apiKey: '',
      baseUrl: '', // 留空自动检测 agy.exe，也可填入自定义完整路径
      proxyUrl: '/api/agy-cli',
      enabledModels: [],
      fetchedModels: [],
    };
  }

  function getEnabledModels() {
    const agyList = state.agyCliConfig && Array.isArray(state.agyCliConfig.enabledModels)
      ? state.agyCliConfig.enabledModels
      : [];
    const geminiList = state.geminiConfig && Array.isArray(state.geminiConfig.enabledModels)
      ? state.geminiConfig.enabledModels
      : [];
    const dsList = state.deepseekConfig && Array.isArray(state.deepseekConfig.enabledModels)
      ? state.deepseekConfig.enabledModels
      : [];
    const aliList = state.aliyunConfig && Array.isArray(state.aliyunConfig.enabledModels)
      ? state.aliyunConfig.enabledModels
      : [];
    const openaiList = state.openaiConfig && Array.isArray(state.openaiConfig.enabledModels)
      ? state.openaiConfig.enabledModels
      : [];
    const falList = state.falConfig && Array.isArray(state.falConfig.enabledModels)
      ? state.falConfig.enabledModels
      : [];
    return dedupeModelList(agyList.concat(geminiList, dsList, aliList, openaiList, falList));
  }

  function getMemberModelId(member) {
    if (!member || member.type !== 'ai') return '';
    if (member.modelMode === 'local_tts') return 'local_piper';
    const modelId = String(member.defaultModel || '').trim();
    if (member.modelMode === 'cloud_tts') {
      const ttsModel = String(member.dashscopeModel || modelId).trim();
      return /tts/i.test(ttsModel) ? ttsModel : 'qwen3-tts-flash';
    }
    return modelId;
  }

  function getGeminiConfig() {
    return JSON.parse(JSON.stringify(state.geminiConfig || getDefaultGeminiConfig()));
  }

  function syncMembersWithModelPool() {
    const pool = getEnabledModels();
    let memberChanged = false;
    state.members.forEach(function (m) {
      if (m.type === 'ai' && m.defaultModel && !pool.includes(m.defaultModel)) {
        m.defaultModel = null;
        memberChanged = true;
      }
    });
    if (memberChanged) {
      domain.storage.writeStorage(MEMBERS_KEY, state.members);
    }
  }

  function setGeminiConfig(next) {
    const defaults = getDefaultGeminiConfig();
    const prevFetched = (state.geminiConfig && state.geminiConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    state.geminiConfig = {
      mode: next.mode === 'proxy' ? 'proxy' : 'direct',
      apiKey: typeof next.apiKey === 'string' ? next.apiKey.trim() : '',
      baseUrl: typeof next.baseUrl === 'string' && next.baseUrl.trim()
        ? next.baseUrl.trim().replace(/\/+$/, '')
        : defaults.baseUrl,
      proxyUrl: typeof next.proxyUrl === 'string' && next.proxyUrl.trim()
        ? next.proxyUrl.trim()
        : defaults.proxyUrl,
      enabledModels: dedupeModelList(next.enabledModels),
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(GEMINI_KEY, state.geminiConfig);
    syncMembersWithModelPool();
    return getGeminiConfig();
  }

  function getDeepSeekConfig() {
    return JSON.parse(JSON.stringify(state.deepseekConfig || getDefaultDeepSeekConfig()));
  }

  function setDeepSeekConfig(next) {
    const defaults = getDefaultDeepSeekConfig();
    const prevFetched = (state.deepseekConfig && state.deepseekConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    state.deepseekConfig = {
      mode: next.mode === 'proxy' ? 'proxy' : 'direct',
      apiKey: typeof next.apiKey === 'string' ? next.apiKey.trim() : '',
      baseUrl: typeof next.baseUrl === 'string' && next.baseUrl.trim()
        ? next.baseUrl.trim().replace(/\/+$/, '')
        : defaults.baseUrl,
      proxyUrl: typeof next.proxyUrl === 'string' && next.proxyUrl.trim()
        ? next.proxyUrl.trim()
        : defaults.proxyUrl,
      enabledModels: dedupeModelList(next.enabledModels),
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(DEEPSEEK_KEY, state.deepseekConfig);
    syncMembersWithModelPool();
    return getDeepSeekConfig();
  }

  function getOpenAIConfig() {
    return JSON.parse(JSON.stringify(state.openaiConfig || getDefaultOpenAIConfig()));
  }

  function setOpenAIConfig(next) {
    const defaults = getDefaultOpenAIConfig();
    const prevFetched = (state.openaiConfig && state.openaiConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    state.openaiConfig = {
      mode: next.mode === 'proxy' ? 'proxy' : 'direct',
      apiKey: typeof next.apiKey === 'string' ? next.apiKey.trim() : '',
      baseUrl: typeof next.baseUrl === 'string' && next.baseUrl.trim()
        ? next.baseUrl.trim().replace(/\/+$/, '')
        : defaults.baseUrl,
      proxyUrl: typeof next.proxyUrl === 'string' && next.proxyUrl.trim()
        ? next.proxyUrl.trim()
        : defaults.proxyUrl,
      enabledModels: dedupeModelList(next.enabledModels),
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(OPENAI_KEY, state.openaiConfig);
    syncMembersWithModelPool();
    return getOpenAIConfig();
  }

  function getFalConfig() {
    return JSON.parse(JSON.stringify(state.falConfig || getDefaultFalConfig()));
  }

  function setFalConfig(next) {
    const defaults = getDefaultFalConfig();
    const prevFetched = (state.falConfig && state.falConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    state.falConfig = {
      mode: next.mode === 'direct' ? 'direct' : 'proxy',
      apiKey: typeof next.apiKey === 'string' ? next.apiKey.trim().replace(/^(?:Key|Bearer)\s+/i, '').trim() : '',
      baseUrl: typeof next.baseUrl === 'string' && next.baseUrl.trim()
        ? next.baseUrl.trim().replace(/\/+$/, '')
        : defaults.baseUrl,
      proxyUrl: typeof next.proxyUrl === 'string' && next.proxyUrl.trim()
        ? next.proxyUrl.trim()
        : defaults.proxyUrl,
      enabledModels: dedupeModelList(next.enabledModels),
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(FAL_KEY, state.falConfig);
    syncMembersWithModelPool();
    return getFalConfig();
  }

  function getAliyunConfig() {
    return JSON.parse(JSON.stringify(state.aliyunConfig || getDefaultAliyunConfig()));
  }

  function setAliyunConfig(next) {
    const defaults = getDefaultAliyunConfig();
    const prevFetched = (state.aliyunConfig && state.aliyunConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    state.aliyunConfig = {
      mode: next.mode === 'proxy' ? 'proxy' : 'direct',
      apiKey: typeof next.apiKey === 'string' ? next.apiKey.trim() : '',
      baseUrl: typeof next.baseUrl === 'string' && next.baseUrl.trim()
        ? next.baseUrl.trim().replace(/\/+$/, '')
        : defaults.baseUrl,
      proxyUrl: typeof next.proxyUrl === 'string' && next.proxyUrl.trim()
        ? next.proxyUrl.trim()
        : defaults.proxyUrl,
      dashscopeUrl: typeof next.dashscopeUrl === 'string' && next.dashscopeUrl.trim()
        ? next.dashscopeUrl.trim().replace(/\/+$/, '')
        : defaults.dashscopeUrl,
      enabledModels: dedupeModelList(next.enabledModels),
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(ALIYUN_KEY, state.aliyunConfig);
    syncMembersWithModelPool();
    return getAliyunConfig();
  }

  function getAgyCliConfig() {
    return JSON.parse(JSON.stringify(state.agyCliConfig || getDefaultAgyCliConfig()));
  }

  function setAgyCliConfig(next) {
    const defaults = getDefaultAgyCliConfig();
    const prevFetched = (state.agyCliConfig && state.agyCliConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;
    const normalizedEnabled = dedupeModelList((next.enabledModels || []).map(function (m) {
      const raw = typeof m === 'string' ? m.trim() : '';
      if (!raw) return '';
      return raw.toLowerCase().indexOf('agy:') === 0 ? raw : ('agy:' + raw);
    }));

    state.agyCliConfig = {
      mode: 'proxy',
      apiKey: '',
      baseUrl: typeof next.baseUrl === 'string' ? next.baseUrl.trim() : '',
      proxyUrl: defaults.proxyUrl,
      enabledModels: normalizedEnabled,
      fetchedModels: fetched,
    };
    domain.storage.writeStorage(AGY_CLI_KEY, state.agyCliConfig);
    syncMembersWithModelPool();
    return getAgyCliConfig();
  }

  function providerAccess(provider) {
    return {
      agy_cli: [getAgyCliConfig, setAgyCliConfig], deepseek: [getDeepSeekConfig, setDeepSeekConfig],
      openai: [getOpenAIConfig, setOpenAIConfig], fal: [getFalConfig, setFalConfig],
      aliyun: [getAliyunConfig, setAliyunConfig],
    }[provider] || [getGeminiConfig, setGeminiConfig];
  }

  function getProviderConfig(provider) {
    return providerAccess(provider)[0]();
  }

  // updates 只需包含改过的字段，没传的保持原值
  function setProviderConfig(provider, updates) {
    return providerAccess(provider)[1](Object.assign(getProviderConfig(provider), updates));
  }

  function setProviderFetchedModels(provider, modelsList) {
    const normalized = normalizeFetchedModels(modelsList);
    domain.reasoning.recordFetchedReasoning(provider, modelsList);
    if (provider === 'agy_cli') {
      if (!state.agyCliConfig) state.agyCliConfig = getDefaultAgyCliConfig();
      state.agyCliConfig.fetchedModels = normalized;
      domain.storage.writeStorage(AGY_CLI_KEY, state.agyCliConfig);
      return getAgyCliConfig();
    }
    if (provider === 'deepseek') {
      if (!state.deepseekConfig) state.deepseekConfig = getDefaultDeepSeekConfig();
      state.deepseekConfig.fetchedModels = normalized;
      domain.storage.writeStorage(DEEPSEEK_KEY, state.deepseekConfig);
      return getDeepSeekConfig();
    }
    if (provider === 'openai') {
      if (!state.openaiConfig) state.openaiConfig = getDefaultOpenAIConfig();
      state.openaiConfig.fetchedModels = normalized;
      domain.storage.writeStorage(OPENAI_KEY, state.openaiConfig);
      return getOpenAIConfig();
    }
    if (provider === 'fal') {
      if (!state.falConfig) state.falConfig = getDefaultFalConfig();
      state.falConfig.fetchedModels = normalized;
      domain.storage.writeStorage(FAL_KEY, state.falConfig);
      return getFalConfig();
    }
    if (provider === 'aliyun') {
      if (!state.aliyunConfig) state.aliyunConfig = getDefaultAliyunConfig();
      state.aliyunConfig.fetchedModels = normalized;
      domain.storage.writeStorage(ALIYUN_KEY, state.aliyunConfig);
      return getAliyunConfig();
    }
    if (!state.geminiConfig) state.geminiConfig = getDefaultGeminiConfig();
    state.geminiConfig.fetchedModels = normalized;
    domain.storage.writeStorage(GEMINI_KEY, state.geminiConfig);
    return getGeminiConfig();
  }

  return {
    normalizeFetchedModels, getModelProvider, getModelDisplayMeta, dedupeModelList,
    getDefaultGeminiConfig, getDefaultDeepSeekConfig, getDefaultAliyunConfig,
    getDefaultOpenAIConfig, getDefaultFalConfig, getDefaultAgyCliConfig, getEnabledModels,
    getMemberModelId, getGeminiConfig, setGeminiConfig, getDeepSeekConfig, setDeepSeekConfig,
    getOpenAIConfig, setOpenAIConfig, getFalConfig, setFalConfig, getAliyunConfig,
    setAliyunConfig, getAgyCliConfig, setAgyCliConfig, getProviderConfig, setProviderConfig, setProviderFetchedModels
  };
};

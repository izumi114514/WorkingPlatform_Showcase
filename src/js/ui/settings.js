// 设置管理与配置模型：任务类别管理、模型池概览、多厂商「配置模型」弹窗。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function getProviderConfigFromStore() { return U.getProviderConfigFromStore.apply(this, arguments); }
  function getProviderMeta() { return U.getProviderMeta.apply(this, arguments); }
  function populateAssigneeSelect() { return U.populateAssigneeSelect.apply(this, arguments); }
  function populateCategorySelect() { return U.populateCategorySelect.apply(this, arguments); }
  function queueManagerAutomation() { return U.queueManagerAutomation.apply(this, arguments); }
  function refreshDashboardBalances() { return U.refreshDashboardBalances.apply(this, arguments); }
  function renderBoard() { return U.renderBoard.apply(this, arguments); }
  function renderDashboardModels() { return U.renderDashboardModels.apply(this, arguments); }
  function renderDashboardSummaryAndApprovals() { return U.renderDashboardSummaryAndApprovals.apply(this, arguments); }
  function renderGeminiStatusBadge() { return U.renderGeminiStatusBadge.apply(this, arguments); }
  function renderMemberModelPicker() { return U.renderMemberModelPicker.apply(this, arguments); }
  function renderMembers() { return U.renderMembers.apply(this, arguments); }
  function renderModalTaskInfo() { return U.renderModalTaskInfo.apply(this, arguments); }
  function renderTemplatePickerList() { return U.renderTemplatePickerList.apply(this, arguments); }
  function setChipGroupActive() { return U.setChipGroupActive.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function applyTheme() { return U.applyTheme.apply(this, arguments); }

  // 设置管理 - 新建类别色标
  let newCategoryColor = '#4f46e5';

  // 配置模型弹窗状态（多厂商：gemini / deepseek / aliyun / agy_cli）
  let activeModelProvider = null; // null = 厂商方块首页 | 'gemini' | 'deepseek' | 'aliyun' | 'agy_cli'
  let geminiFormMode = 'direct';
  let draftEnabledModels = [];
  const CUSTOM_MODEL_VALUE = '__custom__';

  // -------------------- 【设置管理】卡片渲染 --------------------

  function renderCategoryColorPicker() {
    els.categoryColorPicker.innerHTML = '';
    Workbench.CATEGORY_COLORS.forEach(function (item) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch' + (item.hex === newCategoryColor ? ' active' : '');
      btn.style.background = item.hex;
      btn.style.color = item.hex;
      btn.title = item.label;
      btn.setAttribute('aria-label', '选择色标：' + item.label);
      btn.addEventListener('click', function () {
        newCategoryColor = item.hex;
        renderCategoryColorPicker();
      });
      els.categoryColorPicker.appendChild(btn);
    });
  }

  function renderSettingsCard() {
    renderPreferenceControls();
    const categories = Workbench.store.getCategories();
    const allTasks = Workbench.store.getTasks();
    if (els.statCategories) els.statCategories.textContent = String(categories.length);
    const navCountCategories = document.getElementById('settingsNavCountCategories');
    if (navCountCategories) navCountCategories.textContent = String(categories.length);
    const navCountModels = document.getElementById('settingsNavCountModels');
    if (navCountModels) navCountModels.textContent = String(Workbench.store.getEnabledModels().length);

    els.categoryList.innerHTML = '';
    if (categories.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.width = '100%';
      const t = document.createElement('p');
      t.className = 'empty-state-title';
      t.textContent = '暂无任务类别';
      const d = document.createElement('p');
      d.className = 'empty-state-desc';
      d.textContent = '在上方输入名称即可新建任务类别';
      empty.appendChild(t);
      empty.appendChild(d);
      els.categoryList.appendChild(empty);
    } else {
      const fragment = document.createDocumentFragment();
      categories.forEach(function (cat) {
        const count = allTasks.filter(function (t) { return t.categoryId === cat.id; }).length;
        const item = document.createElement('div');
        item.className = 'category-item';

        const dot = document.createElement('span');
        dot.className = 'category-dot';
        dot.style.background = cat.color || '#4f46e5';
        item.appendChild(dot);

        const nameEl = document.createElement('span');
        nameEl.className = 'category-item-name';
        nameEl.textContent = cat.name;
        item.appendChild(nameEl);

        const countEl = document.createElement('span');
        countEl.className = 'category-item-count';
        countEl.textContent = count + ' 项';
        item.appendChild(countEl);

        if (cat.builtin) {
          const lock = document.createElement('span');
          lock.className = 'category-item-lock';
          lock.textContent = '内置';
          lock.title = '系统内置任务类别，不可删除';
          item.appendChild(lock);
        } else {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'category-delete-btn';
          delBtn.title = '删除类别：' + cat.name;
          delBtn.setAttribute('aria-label', '删除类别：' + cat.name);
          delBtn.textContent = '×';
          delBtn.addEventListener('click', function () {
            const removed = Workbench.store.deleteCategory(cat.id);
            if (removed) {
              if (S.categoryFilter === removed.id) S.categoryFilter = '';
              renderAll();
              showToast('已删除任务类别：' + removed.name, { undoable: true });
            }
          });
          item.appendChild(delBtn);
        }

        fragment.appendChild(item);
      });
      els.categoryList.appendChild(fragment);
    }

    // 工作台可用模型池概览（汇总 Antigravity CLI + Gemini + DeepSeek + 阿里云百炼）
    const pool = Workbench.store.getEnabledModels();
    const agyReady = Workbench.gemini.isProviderReady('agy_cli') ? '已就绪' : '未配置';
    const gReady = Workbench.gemini.isProviderReady('gemini') ? '已就绪' : '未配置';
    const dsReady = Workbench.gemini.isProviderReady('deepseek') ? '已就绪' : '未配置';
    const aliReady = Workbench.gemini.isProviderReady('aliyun') ? '已就绪' : '未配置';
    const falReady = Workbench.gemini.isProviderReady('fal') ? '已就绪' : '未配置';
    els.settingsGeminiSummary.textContent =
      '反重力 CLI：' + agyReady + ' · Gemini：' + gReady + ' · DeepSeek：' + dsReady + ' · 阿里云：' + aliReady + ' · fal.ai：' + falReady + ' · 全局可用模型池共 ' + pool.length + ' 个';

    els.settingsTierList.innerHTML = '';
    if (pool.length === 0) {
      const emptyPool = document.createElement('p');
      emptyPool.className = 'helper-text';
      emptyPool.textContent = '暂未添加任何可用模型，请点击右上角「配置模型」填入 API Key 并拉取账号实际可用模型。';
      els.settingsTierList.appendChild(emptyPool);
    } else {
      pool.forEach(function (modelId) {
        const meta = Workbench.store.getModelDisplayMeta(modelId);
        const row = document.createElement('div');
        row.className = 'settings-tier-item';

        const name = document.createElement('span');
        name.className = 'settings-tier-name';
        name.textContent = '[' + meta.providerLabel + '] ' + meta.shortName;
        row.appendChild(name);

        const model = document.createElement('span');
        model.className = 'settings-tier-model';
        model.textContent = modelId;
        row.appendChild(model);

        els.settingsTierList.appendChild(row);
      });
    }
  }

  function renderAll() {
    const currentCreateAssignee = els.newTaskAssignee.value;
    const currentCreateCategory = els.newTaskCategory.value;
    populateAssigneeSelect(els.newTaskAssignee, currentCreateAssignee);
    populateCategorySelect(els.newTaskCategory, currentCreateCategory, '未选择类别');
    populateCategorySelect(els.categoryFilterSelect, S.categoryFilter, '全部类别');
    S.categoryFilter = els.categoryFilterSelect.value;
    if (S.modalTaskId && !els.taskModalBackdrop.hidden) {
      populateAssigneeSelect(els.modalAssigneeSelect, els.modalAssigneeSelect.value);
      const modalTask = Workbench.store.getTaskById(S.modalTaskId);
      if (modalTask) renderModalTaskInfo(modalTask);
    }
    renderBoard();
    renderMembers();
    renderSettingsCard();
    renderDashboardModels();
    renderDashboardSummaryAndApprovals();
    renderGeminiStatusBadge();
    if (typeof U.renderMemos === 'function') U.renderMemos();
    if (els.templatePickerModalBackdrop && !els.templatePickerModalBackdrop.hidden) {
      renderTemplatePickerList();
    }
    queueManagerAutomation();
  }

  // -------------------- 配置模型弹窗逻辑（多厂商方块入口 + 详情） --------------------

  function renderProviderTileChips(containerEl, modelIds) {
    containerEl.innerHTML = '';
    if (!modelIds || modelIds.length === 0) {
      const chip = document.createElement('span');
      chip.className = 'provider-mini-chip';
      chip.textContent = '暂未启用模型';
      containerEl.appendChild(chip);
      return;
    }
    modelIds.slice(0, 4).forEach(function (id) {
      const chip = document.createElement('span');
      chip.className = 'provider-mini-chip';
      chip.textContent = Workbench.store.getModelDisplayMeta(id).shortName;
      containerEl.appendChild(chip);
    });
    if (modelIds.length > 4) {
      const more = document.createElement('span');
      more.className = 'provider-mini-chip';
      more.textContent = '+' + (modelIds.length - 4);
      containerEl.appendChild(more);
    }
  }

  function renderModelHubTiles() {
    const gCfg = Workbench.store.getGeminiConfig();
    const dsCfg = Workbench.store.getDeepSeekConfig();
    const aliCfg = Workbench.store.getAliyunConfig();
    const agyCfg = Workbench.store.getAgyCliConfig();
    const gReady = Workbench.gemini.isProviderReady('gemini');
    const dsReady = Workbench.gemini.isProviderReady('deepseek');
    const aliReady = Workbench.gemini.isProviderReady('aliyun');
    const agyReady = Workbench.gemini.isProviderReady('agy_cli');

    els.tileGeminiStatus.className = 'provider-status-pill ' + (gReady ? 'ready' : 'unconfigured');
    els.tileGeminiStatus.textContent = gReady
      ? (gCfg.mode === 'proxy' ? '代理已就绪' : '已配置') + ' · ' + gCfg.enabledModels.length + ' 模型'
      : '未配置';
    renderProviderTileChips(els.tileGeminiModels, gCfg.enabledModels);

    els.tileDeepSeekStatus.className = 'provider-status-pill ' + (dsReady ? 'ready' : 'unconfigured');
    els.tileDeepSeekStatus.textContent = dsReady
      ? (dsCfg.mode === 'proxy' ? '代理已就绪' : '已配置') + ' · ' + dsCfg.enabledModels.length + ' 模型'
      : '未配置';
    renderProviderTileChips(els.tileDeepSeekModels, dsCfg.enabledModels);

    if (els.providerTileOpenAI && els.tileOpenAIStatus) {
      const oaCfg = Workbench.store.getOpenAIConfig();
      const oaReady = Boolean(oaCfg.apiKey && oaCfg.apiKey.trim()) || oaCfg.mode === 'proxy';
      els.tileOpenAIStatus.className = 'provider-status-pill ' + (oaReady ? 'ready' : 'unconfigured');
      els.tileOpenAIStatus.textContent = oaReady
        ? (oaCfg.mode === 'proxy' ? '代理已就绪' : '已配置') + ' · ' + oaCfg.enabledModels.length + ' 模型'
        : '未配置';
      renderProviderTileChips(els.tileOpenAIModels, oaCfg.enabledModels);
    }

    if (els.tileAliyunStatus && els.tileAliyunModels) {
      els.tileAliyunStatus.className = 'provider-status-pill ' + (aliReady ? 'ready' : 'unconfigured');
      els.tileAliyunStatus.textContent = aliReady
        ? (aliCfg.mode === 'proxy' ? '代理已就绪' : '已配置') + ' · ' + aliCfg.enabledModels.length + ' 模型'
        : '未配置';
      renderProviderTileChips(els.tileAliyunModels, aliCfg.enabledModels);
    }

    if (els.providerTileFal && els.tileFalStatus && els.tileFalModels) {
      const falCfg = Workbench.store.getFalConfig();
      const falReady = Workbench.gemini.isProviderReady('fal');
      els.tileFalStatus.className = 'provider-status-pill ' + (falReady ? 'ready' : 'unconfigured');
      els.tileFalStatus.textContent = falReady
        ? (falCfg.mode === 'proxy' ? '代理已就绪' : '已配置') + ' · ' + falCfg.enabledModels.length + ' 模型'
        : '未配置';
      renderProviderTileChips(els.tileFalModels, falCfg.enabledModels);
    }

    if (els.tileAgyCliStatus && els.tileAgyCliModels) {
      els.tileAgyCliStatus.className = 'provider-status-pill ' + (agyReady ? 'ready' : 'unconfigured');
      els.tileAgyCliStatus.textContent = agyReady
        ? '本机 CLI 就绪 · ' + agyCfg.enabledModels.length + ' 模型'
        : '未添加模型';
      renderProviderTileChips(els.tileAgyCliModels, agyCfg.enabledModels);
    }

    const totalPool = Workbench.store.getEnabledModels().length;
    els.modelHubPoolSummary.textContent = '当前全局可用模型池共 ' + totalPool + ' 个模型';
  }

  function showModelHubHome() {
    activeModelProvider = null;
    els.geminiModalTitle.textContent = '配置模型';
    els.modelHubBackBtn.hidden = true;
    els.modelHubGridView.hidden = false;
    els.geminiForm.hidden = true;
    renderModelHubTiles();
  }

  const REASONING_SOURCE_TEXT = {
    api: '拉取时由接口提供',
    probe: '添加时探测得到',
    table: '按官方文档对照表',
    variants: '按 CLI 里同名不同档的模型',
  };

  // 可用池每个模型下面写明能选哪些推理档位、从哪里来的，方便核对
  function reasoningSummary(modelId) {
    const info = Workbench.store.getModelReasoning(modelId);
    if (!info) return '推理档位：无可选（按模型自己的默认）';
    return '推理档位：' + info.levels.map(Workbench.store.reasoningLabel).join(' / ')
      + '（' + (REASONING_SOURCE_TEXT[info.source] || '') + '）';
  }

  // OpenAI 的列表不带档位，对可用池里的模型逐个探测一次
  async function probeOpenAIModels(modelIds, vals, leadText) {
    if (!modelIds.length) return;
    const lead = leadText ? leadText + ' ' : '';
    els.geminiTestResult.hidden = false;
    els.geminiTestResult.textContent = lead + '正在探测 ' + modelIds.length + ' 个模型支持的推理档位…';
    const found = await Workbench.gemini.probeOpenAIReasoning(modelIds, vals);
    els.geminiTestResult.textContent = lead + '推理档位探测完成：' + Object.keys(found).length + ' / ' + modelIds.length
      + ' 个模型有结果，没结果的只能用「默认」。';
    renderEnabledModelsList();
  }

  function renderEnabledModelsList() {
    els.enabledModelsList.innerHTML = '';
    if (draftEnabledModels.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'helper-text';
      empty.textContent = activeModelProvider === 'agy_cli'
        ? '尚未添加模型。请点击上方「🔄 拉取本机 CLI 可用模型」，从你反重力套餐可用模型中选择添加。'
        : '尚未添加模型。请先填入 API Key 并点击上方「🔄 拉取账号可用模型」，再从下拉列表选择添加。';
      els.enabledModelsList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    draftEnabledModels.forEach(function (modelId) {
      const meta = Workbench.store.getModelDisplayMeta(modelId);
      const item = document.createElement('div');
      item.className = 'enabled-model-item';

      const info = document.createElement('div');
      info.className = 'enabled-model-info';

      const name = document.createElement('span');
      name.className = 'enabled-model-name';
      name.textContent = meta.label;
      info.appendChild(name);

      if (meta.label !== modelId) {
        const idEl = document.createElement('span');
        idEl.className = 'enabled-model-id';
        idEl.textContent = modelId;
        info.appendChild(idEl);
      }

      const reasoningEl = document.createElement('span');
      reasoningEl.className = 'enabled-model-id';
      reasoningEl.textContent = reasoningSummary(modelId);
      info.appendChild(reasoningEl);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'category-delete-btn';
      delBtn.title = '从该厂商可用池移除：' + meta.shortName;
      delBtn.setAttribute('aria-label', '移除模型：' + modelId);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', function () {
        draftEnabledModels = draftEnabledModels.filter(function (id) { return id !== modelId; });
        renderEnabledModelsList();
        populateAddModelSelect();
      });

      item.appendChild(info);
      item.appendChild(delBtn);
      fragment.appendChild(item);
    });

    els.enabledModelsList.appendChild(fragment);
  }

  function populateAddModelSelect() {
    const selectEl = els.addGeminiModelSelect;
    selectEl.innerHTML = '';
    const provider = getProviderMeta(activeModelProvider).key;
    const cfg = getProviderConfigFromStore(provider);
    const remoteList = Array.isArray(cfg.fetchedModels) ? cfg.fetchedModels : [];

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = remoteList.length > 0
      ? (provider === 'agy_cli' ? '请选择本机 CLI 套餐可用模型...' : '请选择账号实际拉取到的模型...')
      : (provider === 'agy_cli' ? '请点击上方「🔄 拉取本机 CLI 可用模型」...' : '请先填入 API Key 并点击「🔄 拉取账号可用模型」...');
    selectEl.appendChild(placeholder);

    if (remoteList.length > 0) {
      const keyword = (els.modelSearchInput && els.modelSearchInput.value || '').trim().toLowerCase();
      const filtered = keyword
        ? remoteList.filter(function (m) {
            return String(m.id || '').toLowerCase().indexOf(keyword) !== -1
              || String(m.label || '').toLowerCase().indexOf(keyword) !== -1;
          })
        : remoteList;
      const remoteGroup = document.createElement('optgroup');
      remoteGroup.label = keyword
        ? '匹配「' + keyword + '」的模型（' + filtered.length + ' / ' + remoteList.length + '）'
        : '账号实际可用模型（共 ' + remoteList.length + ' 个）';
      if (!filtered.length) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.disabled = true;
        emptyOpt.textContent = '没有匹配「' + keyword + '」的模型';
        remoteGroup.appendChild(emptyOpt);
      }
      filtered.forEach(function (m) {
        const opt = document.createElement('option');
        opt.value = m.id;
        const added = draftEnabledModels.indexOf(m.id) !== -1;
        const display = m.label && m.label !== m.id ? (m.label + ' — ' + m.id) : m.id;
        opt.textContent = display + (added ? '（已添加）' : '');
        if (added) opt.disabled = true;
        remoteGroup.appendChild(opt);
      });
      selectEl.appendChild(remoteGroup);
    }

    const customOpt = document.createElement('option');
    customOpt.value = CUSTOM_MODEL_VALUE;
    customOpt.textContent = '自定义模型 ID...';
    selectEl.appendChild(customOpt);

    selectEl.value = '';
    els.addGeminiModelCustom.value = '';
    els.addGeminiModelCustom.hidden = true;
  }

  function syncGeminiModeHint() {
    setChipGroupActive(els.geminiModePicker, 'mode', geminiFormMode);
    const meta = getProviderMeta(activeModelProvider);

    if (meta.isCli) {
      els.geminiModeHint.textContent =
        '本机套餐渠道：由本地 server.py 自动调用已登录的 Antigravity CLI（agy），直接消耗你账号的 Google AI / 反重力订阅套餐额度，无需 API Key（请保持 start.bat 开启）。适合文本/研报/代码/工具类任务，生图与配音仍请使用 Gemini API。';
    } else if (geminiFormMode === 'proxy') {
      els.geminiModeHint.textContent =
        '本地代理模式：通过运行 start.bat（server.py）转发至 ' + meta.route + '，优先读取服务端 .env 中的 ' + meta.envName + '。';
    } else if (meta.key === 'aliyun') {
      els.geminiModeHint.textContent =
        '浏览器直连模式：Key 仅保存在你本机浏览器中；万相视频生成将由本地工作台引擎异步提交与轮询下载 MP4（请保持 start.bat 开启）。';
    } else {
      els.geminiModeHint.textContent =
        '浏览器直连模式：直接从本地网页请求 ' + meta.brand + ' API，Key 仅保存在你本机浏览器中；使用官方 Key 时 Base URL 保持默认即可。';
    }
  }

  function openProviderConfigView(provider) {
    const meta = getProviderMeta(provider);
    activeModelProvider = meta.key;
    const cfg = getProviderConfigFromStore(activeModelProvider);

    geminiFormMode = meta.isCli ? 'proxy' : (cfg.mode || 'direct');
    draftEnabledModels = (cfg.enabledModels || []).slice();

    els.geminiModalTitle.textContent = meta.title;
    els.modelHubBackBtn.hidden = false;
    els.modelHubGridView.hidden = true;
    els.geminiForm.hidden = false;

    if (els.geminiModeRow) els.geminiModeRow.hidden = Boolean(meta.isCli);
    if (els.geminiApiKeyGroup) els.geminiApiKeyGroup.hidden = Boolean(meta.isCli);
    if (els.providerBaseUrlLabel) els.providerBaseUrlLabel.textContent = meta.baseLabel || 'API Base URL（可选中转地址）';
    if (els.fetchGeminiModelsBtn) {
      els.fetchGeminiModelsBtn.textContent = meta.isCli ? '🔄 拉取本机 CLI 可用模型' : '🔄 拉取账号可用模型';
    }

    els.providerApiKeyLabel.textContent = meta.keyLabel;
    els.geminiApiKeyInput.placeholder = meta.keyPlaceholder;
    els.geminiBaseUrlInput.placeholder = meta.basePlaceholder;
    els.geminiApiKeyInput.type = 'password';
    els.apiKeyEyeShow.hidden = false;
    els.apiKeyEyeHide.hidden = true;
    els.geminiApiKeyInput.value = cfg.apiKey || '';
    els.geminiBaseUrlInput.value = cfg.baseUrl || '';
    if (els.modelSearchInput) els.modelSearchInput.value = '';
    if (els.dashscopeUrlRow) els.dashscopeUrlRow.hidden = activeModelProvider !== 'aliyun';
    if (els.dashscopeUrlInput) {
      els.dashscopeUrlInput.value = cfg.dashscopeUrl || 'https://dashscope.aliyuncs.com';
    }

    renderEnabledModelsList();
    populateAddModelSelect();
    els.geminiTestResult.hidden = true;
    els.geminiTestResult.textContent = '';
    els.geminiTestResult.className = 'helper-text';
    syncGeminiModeHint();
  }

  function openGeminiModal(directProvider) {
    els.geminiModalBackdrop.hidden = false;
    if (directProvider === 'gemini' || directProvider === 'deepseek' || directProvider === 'openai' || directProvider === 'aliyun' || directProvider === 'fal' || directProvider === 'agy_cli') {
      openProviderConfigView(directProvider);
    } else {
      showModelHubHome();
    }
  }

  function closeGeminiModal() {
    els.geminiModalBackdrop.hidden = true;
  }

  function readGeminiFormValues() {
    const meta = getProviderMeta(activeModelProvider);
    const currentCfg = getProviderConfigFromStore(meta.key);
    return {
      mode: geminiFormMode,
      apiKey: els.geminiApiKeyInput.value.trim(),
      baseUrl: els.geminiBaseUrlInput.value.trim(),
      dashscopeUrl: els.dashscopeUrlInput ? els.dashscopeUrlInput.value.trim() : '',
      proxyUrl: meta.route,
      enabledModels: draftEnabledModels.slice(),
      fetchedModels: Array.isArray(currentCfg.fetchedModels) ? currentCfg.fetchedModels : [],
    };
  }


  // -------------------- 设置管理：任务规则 / 显示与提醒 --------------------

  const FONT_SCALE_NAMES = { 90: '小', 100: '标准', 110: '大', 125: '特大' };
  const fontScaleLabel = function (n) { return (FONT_SCALE_NAMES[n] || '') + ' ' + n + '%'; };
  const PREF_LABELS = {
    autoArchiveDays: function (n) { return n === 0 ? '不自动归档' : (n + ' 天后'); },
    deletedRetentionDays: function (n) { return n + ' 天'; },
    toastSeconds: function (n) { return n + ' 秒'; },
    toastUndoSeconds: function (n) { return n + ' 秒'; },
    fontScaleCards: fontScaleLabel,
    fontScaleModal: fontScaleLabel,
    fontScaleLog: fontScaleLabel,
    fontScaleMembers: fontScaleLabel,
    completionSound: function (n) { return n ? '开启' : '关闭'; },
  };
  const PREF_SAVED_TEXT = {
    autoArchiveDays: function (n) {
      return n === 0 ? '已关闭自动归档' : ('已完成的任务将在 ' + n + ' 天后自动归档');
    },
    deletedRetentionDays: function (n) { return '已删除的任务将在表盘保留 ' + n + ' 天'; },
    toastSeconds: function (n) { return '普通提示将显示 ' + n + ' 秒'; },
    toastUndoSeconds: function (n) { return '带「撤销」的提示将显示 ' + n + ' 秒'; },
    fontScaleCards: function (n) { return '任务卡片字号：' + fontScaleLabel(n); },
    fontScaleModal: function (n) { return '弹窗字号：' + fontScaleLabel(n); },
    fontScaleLog: function (n) { return '执行记录与交付内容字号：' + fontScaleLabel(n); },
    fontScaleMembers: function (n) { return '人员卡片字号：' + fontScaleLabel(n); },
    completionSound: function (n) { return n ? '已开启任务完成提示音' : '已关闭任务完成提示音，完成通知照常显示'; },
  };

  // 字号通过 CSS 变量下发，样式表里按区域用 zoom 缩放（文字和间距一起变）
  function applyFontScales(prefs) {
    const root = document.documentElement.style;
    root.setProperty('--fs-cards', String(prefs.fontScaleCards / 100));
    root.setProperty('--fs-modal', String(prefs.fontScaleModal / 100));
    root.setProperty('--fs-log', String(prefs.fontScaleLog / 100));
    root.setProperty('--fs-members', String(prefs.fontScaleMembers / 100));
    // 卡片字号变了，列表「露出 6 张」的高度要重算
    if (typeof U.fitTaskLists === 'function') U.fitTaskLists();
  }

  // 设置页左侧导航：当前查看哪一类（界面偏好，存在浏览器里）
  const SETTINGS_VIEW_KEY = 'workbench_settings_view_v1';
  const SETTINGS_VIEWS = ['categories', 'models', 'tools', 'rules', 'display', 'fonts', 'data'];
  let activeSettingsView = (function () {
    try {
      const saved = global.localStorage.getItem(SETTINGS_VIEW_KEY);
      if (SETTINGS_VIEWS.indexOf(saved) !== -1) return saved;
    } catch (e) {}
    return 'categories';
  })();

  function applySettingsView() {
    document.querySelectorAll('[data-settings-section]').forEach(function (panel) {
      panel.classList.toggle('is-active', panel.dataset.settingsSection === activeSettingsView);
    });
    document.querySelectorAll('#settingsNav [data-settings-view]').forEach(function (btn) {
      const active = btn.dataset.settingsView === activeSettingsView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    });
  }

  function setSettingsView(view) {
    if (SETTINGS_VIEWS.indexOf(view) === -1) return;
    activeSettingsView = view;
    try {
      global.localStorage.setItem(SETTINGS_VIEW_KEY, view);
    } catch (e) {}
    applySettingsView();
    if (view === 'data') loadDataInfo();
  }

  function renderPreferenceControls() {
    const prefs = Workbench.store.getPreferences();
    document.querySelectorAll('select[data-pref]').forEach(function (select) {
      const key = select.dataset.pref;
      const choices = Workbench.PREFERENCE_CHOICES[key] || [];
      if (select.options.length !== choices.length) {
        select.innerHTML = '';
        choices.forEach(function (value) {
          const opt = document.createElement('option');
          opt.value = String(value);
          opt.textContent = PREF_LABELS[key] ? PREF_LABELS[key](value) : String(value);
          if (value === Workbench.PREFERENCE_DEFAULTS[key]) opt.textContent += '（默认）';
          select.appendChild(opt);
        });
      }
      select.value = String(prefs[key]);
    });
    applyFontScales(prefs);
    const themeSelect = document.getElementById('prefTheme');
    if (themeSelect) themeSelect.value = Workbench.store.getTheme();
  }

  function bindPreferenceControls() {
    document.querySelectorAll('select[data-pref]').forEach(function (select) {
      select.addEventListener('change', function () {
        const key = select.dataset.pref;
        const patch = {};
        patch[key] = Number(select.value);
        const saved = Workbench.store.setPreferences(patch);
        renderAll();
        showToast(PREF_SAVED_TEXT[key] ? PREF_SAVED_TEXT[key](saved[key]) : '设置已保存', { undoable: false });
      });
    });
    const themeSelect = document.getElementById('prefTheme');
    if (themeSelect) {
      themeSelect.addEventListener('change', function () {
        applyTheme(Workbench.store.setTheme(themeSelect.value));
      });
    }
    const fontResetBtn = document.getElementById('fontScaleResetBtn');
    if (fontResetBtn) {
      fontResetBtn.addEventListener('click', function () {
        Workbench.store.setPreferences({
          fontScaleCards: Workbench.PREFERENCE_DEFAULTS.fontScaleCards,
          fontScaleModal: Workbench.PREFERENCE_DEFAULTS.fontScaleModal,
          fontScaleLog: Workbench.PREFERENCE_DEFAULTS.fontScaleLog,
          fontScaleMembers: Workbench.PREFERENCE_DEFAULTS.fontScaleMembers,
        });
        renderAll();
        showToast('已恢复默认字号', { undoable: false });
      });
    }
    document.querySelectorAll('#settingsNav [data-settings-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { setSettingsView(btn.dataset.settingsView); });
    });
    applySettingsView();
  }

  // -------------------- 设置管理：数据与备份 --------------------

  let restoreTarget = null;
  let lastDataInfo = null;

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function formatDateTime(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatBytes(bytes) {
    if (typeof bytes !== 'number') return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function setDataInfo(id, main, sub) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = main;
    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'data-info-sub';
      subEl.textContent = sub;
      el.appendChild(subEl);
    }
  }

  async function requestJson(method, path, body) {
    const resp = await fetch(path, {
      method: method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await resp.json(); } catch (err) { data = null; }
    if (!resp.ok || !data || data.ok === false) {
      const msg = data && data.error && data.error.message;
      throw new Error(msg || ('本地服务没有响应（' + resp.status + '）'));
    }
    return data;
  }

  function renderBackupList(info) {
    const list = document.getElementById('backupList');
    if (!list) return;
    list.innerHTML = '';
    const backups = (info && info.backups) || [];
    if (!backups.length) {
      const empty = document.createElement('p');
      empty.className = 'backup-list-empty';
      empty.textContent = '还没有备份。点右上角「立即备份」备份一份，本地服务也会在每天第一次运行时自动备份。';
      list.appendChild(empty);
      return;
    }
    const SHOWN = 10;
    backups.slice(0, SHOWN).forEach(function (item) {
      const row = document.createElement('div');
      row.className = 'backup-row';
      const time = document.createElement('span');
      time.className = 'backup-row-time';
      time.textContent = formatDateTime(item.createdAt);
      const kind = document.createElement('span');
      kind.className = 'backup-row-kind' + (item.kind === 'manual' ? ' is-manual' : '');
      kind.textContent = item.kindLabel;
      const size = document.createElement('span');
      size.className = 'backup-row-size';
      size.textContent = formatBytes(item.size);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = '恢复';
      btn.addEventListener('click', function () { openRestoreModal(item); });
      row.appendChild(time);
      row.appendChild(kind);
      row.appendChild(size);
      row.appendChild(btn);
      list.appendChild(row);
    });
    if (backups.length > SHOWN) {
      const more = document.createElement('p');
      more.className = 'backup-list-more';
      more.textContent = '共 ' + backups.length + ' 份备份，这里显示最近 ' + SHOWN + ' 份；更早的可在备份文件夹里找到。';
      list.appendChild(more);
    }
  }

  async function loadDataInfo() {
    try {
      const info = await requestJson('GET', '/api/data/info');
      lastDataInfo = info;
      setDataInfo('dataInfoDb', formatBytes(info.dbSize), info.dbPath);
      setDataInfo(
        'dataInfoWorkspaces',
        typeof info.workspacesSize === 'number' ? formatBytes(info.workspacesSize) : '文件较多，未统计完',
        info.workspacesPath
      );
      setDataInfo(
        'dataInfoLastBackup',
        info.lastBackupAt ? formatDateTime(info.lastBackupAt) : '还没有备份',
        '共 ' + (info.backups || []).length + ' 份'
      );
      renderBackupList(info);
    } catch (err) {
      ['dataInfoDb', 'dataInfoWorkspaces', 'dataInfoLastBackup'].forEach(function (id) {
        setDataInfo(id, '读取失败', err.message);
      });
    }
  }

  async function flushPendingChanges() {
    if (Workbench.stateSync && Workbench.stateSync.ready && typeof Workbench.stateSync.flush === 'function') {
      await Workbench.stateSync.flush();
    }
  }

  async function handleBackupNow(btn) {
    btn.disabled = true;
    try {
      await flushPendingChanges();
      await requestJson('POST', '/api/data/backup', {});
      await loadDataInfo();
      showToast('已备份当前数据', { undoable: false });
    } catch (err) {
      showToast('备份失败：' + err.message, { undoable: false });
    } finally {
      btn.disabled = false;
    }
  }

  function csvCell(value) {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  // 导出任务清单：表格文件（Excel 可直接打开），不含模型配置等敏感设置
  function exportTaskList() {
    const store = Workbench.store;
    const memberMap = {};
    store.getMembers().forEach(function (m) { memberMap[m.id] = m.name; });
    const categoryMap = {};
    store.getCategories().forEach(function (c) { categoryMap[c.id] = c.name; });
    const timeText = function (ts) { return ts ? formatDateTime(ts) : ''; };
    const header = ['任务编号', '标题', '状态', '级别', '类别', '负责人', '发布人', '优先级', '创建时间', '开始时间', '完成时间', '备注'];
    const rows = store.getTasks().map(function (t) {
      const statusMeta = Workbench.STATUS_META[t.status];
      const levelMeta = t.isGroup ? Workbench.TASK_LEVELS.group : Workbench.TASK_LEVELS[t.taskLevel];
      const priorityMeta = Workbench.PRIORITY_META[t.priority];
      return [
        t.taskCode || '',
        t.title || '',
        statusMeta ? statusMeta.label : (t.status || ''),
        levelMeta ? levelMeta.short : '',
        categoryMap[t.categoryId] || '',
        memberMap[t.assigneeId] || '',
        t.publisherName || '',
        priorityMeta ? priorityMeta.label : '',
        timeText(t.createdAt),
        timeText(t.startedAt),
        timeText(t.completedAt),
        t.note || '',
      ];
    });
    const csv = '\ufeff' + [header].concat(rows).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    const now = new Date();
    const stamp = now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' + pad2(now.getHours()) + pad2(now.getMinutes());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '工作台任务清单-' + stamp + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('已导出 ' + rows.length + ' 条任务', { undoable: false });
  }

  function openRestoreModal(item) {
    restoreTarget = item;
    document.getElementById('restoreBackupTime').textContent = formatDateTime(item.createdAt);
    document.getElementById('restoreBackupKind').textContent = item.kindLabel + ' · ' + formatBytes(item.size);
    const warn = document.getElementById('restoreBackupWarning');
    const running = lastDataInfo ? lastDataInfo.runningJobs : 0;
    warn.hidden = !running;
    warn.textContent = running
      ? ('现在有 ' + running + ' 个任务正在后台执行，恢复后它们的结果可能对不上。建议等执行结束再恢复。')
      : '';
    document.getElementById('restoreBackupError').hidden = true;
    document.getElementById('restoreBackupConfirmBtn').disabled = false;
    document.getElementById('restoreBackupBackdrop').hidden = false;
  }

  function closeRestoreModal() {
    restoreTarget = null;
    document.getElementById('restoreBackupBackdrop').hidden = true;
  }

  async function confirmRestore() {
    if (!restoreTarget) return;
    const btn = document.getElementById('restoreBackupConfirmBtn');
    const errorEl = document.getElementById('restoreBackupError');
    btn.disabled = true;
    errorEl.hidden = true;
    try {
      await flushPendingChanges();
      await requestJson('POST', '/api/data/restore', { name: restoreTarget.name });
      global.location.reload();
    } catch (err) {
      errorEl.textContent = '恢复失败：' + err.message;
      errorEl.hidden = false;
      btn.disabled = false;
    }
  }

  function bindDataBackupControls() {
    const backupBtn = document.getElementById('dataBackupBtn');
    if (!backupBtn) return;
    backupBtn.addEventListener('click', function () { handleBackupNow(backupBtn); });
    document.getElementById('dataExportBtn').addEventListener('click', exportTaskList);
    document.getElementById('dataOpenBackupsBtn').addEventListener('click', function () {
      requestJson('POST', '/api/data/open-backups', {}).catch(function (err) {
        showToast('打开备份文件夹失败：' + err.message, { undoable: false });
      });
    });
    document.getElementById('restoreBackupCloseBtn').addEventListener('click', closeRestoreModal);
    document.getElementById('restoreBackupCancelBtn').addEventListener('click', closeRestoreModal);
    document.getElementById('restoreBackupConfirmBtn').addEventListener('click', confirmRestore);
    document.getElementById('restoreBackupBackdrop').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeRestoreModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && restoreTarget) closeRestoreModal();
    });
    // 切到设置页时刷新数据大小和备份列表
    document.querySelectorAll('.view-tab[data-view]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        setTimeout(function () {
          const card = document.getElementById('settingsModuleCard');
          if (card && !card.hidden) loadDataInfo();
        }, 0);
      });
    });
    loadDataInfo();
  }

  function bindSettingsEvents() {
    bindPreferenceControls();
    bindDataBackupControls();

    // ---------- 【设置管理】卡片事件 ----------
    els.settingsOpenGeminiBtn.addEventListener('click', function () {
      openGeminiModal();
    });

    els.newCategoryName.addEventListener('input', function () {
      if (els.newCategoryName.value.trim()) {
        els.newCategoryError.hidden = true;
        els.newCategoryName.classList.remove('input-invalid');
      }
    });

    els.createCategoryForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const name = els.newCategoryName.value.trim();
      const result = Workbench.store.createCategory({
        name: name,
        color: newCategoryColor,
      });
      if (result.error) {
        els.newCategoryError.textContent = result.error;
        els.newCategoryError.hidden = false;
        els.newCategoryName.classList.add('input-invalid');
        els.newCategoryName.focus();
        return;
      }
      els.newCategoryName.value = '';
      els.newCategoryError.hidden = true;
      els.newCategoryName.classList.remove('input-invalid');
      renderAll();
      els.newCategoryName.focus();
      showToast('已新建任务类别：' + result.data.name, { undoable: true });
    });

    // ---------- 配置模型弹窗事件（多厂商方块入口 + Gemini / DeepSeek） ----------
    els.openGeminiSettingsBtn.addEventListener('click', function () {
      openGeminiModal();
    });
    els.geminiModalCloseBtn.addEventListener('click', closeGeminiModal);
    els.modelHubCloseFooterBtn.addEventListener('click', closeGeminiModal);
    els.modelHubBackBtn.addEventListener('click', showModelHubHome);
    els.geminiCancelBtn.addEventListener('click', showModelHubHome);

    els.providerTileGemini.addEventListener('click', function () {
      openProviderConfigView('gemini');
    });
    els.providerTileDeepSeek.addEventListener('click', function () {
      openProviderConfigView('deepseek');
    });
    if (els.providerTileOpenAI) {
      els.providerTileOpenAI.addEventListener('click', function () {
        openProviderConfigView('openai');
      });
    }
    if (els.providerTileAliyun) {
      els.providerTileAliyun.addEventListener('click', function () {
        openProviderConfigView('aliyun');
      });
    }
    if (els.providerTileFal) {
      els.providerTileFal.addEventListener('click', function () {
        openProviderConfigView('fal');
      });
    }
    if (els.providerTileAgyCli) {
      els.providerTileAgyCli.addEventListener('click', function () {
        openProviderConfigView('agy_cli');
      });
    }

    // API Key 眼睛按钮：切换明文 / 密文显示
    els.toggleApiKeyVisibilityBtn.addEventListener('click', function () {
      const showing = els.geminiApiKeyInput.type === 'text';
      els.geminiApiKeyInput.type = showing ? 'password' : 'text';
      els.apiKeyEyeShow.hidden = !showing;
      els.apiKeyEyeHide.hidden = showing;
    });

    els.geminiModePicker.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        geminiFormMode = btn.dataset.mode === 'proxy' ? 'proxy' : 'direct';
        syncGeminiModeHint();
      });
    });

    // 可用模型池：切换自定义模型与添加按钮
    els.addGeminiModelSelect.addEventListener('change', function () {
      const isCustom = els.addGeminiModelSelect.value === CUSTOM_MODEL_VALUE;
      els.addGeminiModelCustom.hidden = !isCustom;
      if (isCustom) els.addGeminiModelCustom.focus();
    });

    els.addGeminiModelBtn.addEventListener('click', function () {
      const selected = els.addGeminiModelSelect.value;
      let modelId = '';
      if (selected === CUSTOM_MODEL_VALUE) {
        modelId = els.addGeminiModelCustom.value.trim();
        if (!modelId) {
          showToast('请输入自定义模型 ID', { undoable: false });
          els.addGeminiModelCustom.focus();
          return;
        }
        if (activeModelProvider === 'agy_cli' && modelId.toLowerCase().indexOf('agy:') !== 0) {
          modelId = 'agy:' + modelId;
        }
      } else {
        modelId = selected;
      }

      if (!modelId) {
        showToast('请先在下拉菜单里选择一个模型', { undoable: false });
        return;
      }

      if (draftEnabledModels.indexOf(modelId) !== -1) {
        showToast('该模型已在当前厂商可用池中', { undoable: false });
        return;
      }

      draftEnabledModels.push(modelId);
      renderEnabledModelsList();
      populateAddModelSelect();
      if (activeModelProvider === 'openai') probeOpenAIModels([modelId], readGeminiFormValues());
      showToast('已加入模型：' + Workbench.store.getModelDisplayMeta(modelId).shortName, { undoable: false });
    });

    // 从当前厂商 API Key 拉取账号实际可用模型并持久化到配置
    if (els.modelSearchInput) {
      els.modelSearchInput.addEventListener('input', function () {
        populateAddModelSelect();
      });
    }
    els.fetchGeminiModelsBtn.addEventListener('click', async function () {
      const meta = getProviderMeta(activeModelProvider);
      const provider = meta.key;
      const brand = meta.brand;
      const currentVals = readGeminiFormValues();
      els.fetchGeminiModelsBtn.disabled = true;
      els.geminiTestResult.hidden = false;
      els.geminiTestResult.className = 'helper-text';
      els.geminiTestResult.textContent = '正在从 ' + brand + ' 接口拉取账号实际可用模型列表...';
      try {
        const list = await Workbench.gemini.fetchAvailableModels(provider, currentVals);
        Workbench.store.setProviderFetchedModels(provider, list);
        renderEnabledModelsList();
        populateAddModelSelect();
        els.geminiTestResult.className = 'helper-text success';
        els.geminiTestResult.textContent = '已从 ' + brand + ' 拉取到 ' + list.length + ' 个可用模型' + (provider === 'aliyun' ? '（含万相视频模型）' : (provider === 'agy_cli' ? '（走本机套餐额度，带 agy: 前缀）' : '')) + '，可在下方下拉菜单中选择添加。';
        if (provider === 'openai') {
          await probeOpenAIModels(draftEnabledModels.slice(), currentVals, els.geminiTestResult.textContent);
        }
      } catch (err) {
        els.geminiTestResult.className = 'helper-text error';
        els.geminiTestResult.textContent = err && err.message ? err.message : '拉取模型列表失败，请检查配置或网络';
      } finally {
        els.fetchGeminiModelsBtn.disabled = false;
      }
    });

    els.geminiForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const meta = getProviderMeta(activeModelProvider);
      const provider = meta.key;

      if (provider === 'agy_cli') {
        Workbench.store.setAgyCliConfig(readGeminiFormValues());
      } else if (provider === 'deepseek') {
        Workbench.store.setDeepSeekConfig(readGeminiFormValues());
      } else if (provider === 'openai') {
        Workbench.store.setOpenAIConfig(readGeminiFormValues());
      } else if (provider === 'fal') {
        Workbench.store.setFalConfig(readGeminiFormValues());
      } else if (provider === 'aliyun') {
        Workbench.store.setAliyunConfig(readGeminiFormValues());
      } else {
        Workbench.store.setGeminiConfig(readGeminiFormValues());
      }

      renderAll();
      refreshDashboardBalances();
      if (!els.memberModalBackdrop.hidden && S.memberFormType === 'ai') {
        renderMemberModelPicker();
      }
      showModelHubHome();
      showToast('已保存 ' + meta.brand + ' 配置', { undoable: false });
    });

    els.testGeminiBtn.addEventListener('click', async function () {
      const meta = getProviderMeta(activeModelProvider);
      const provider = meta.key;
      const brand = meta.brand;
      const testCfg = readGeminiFormValues();
      els.testGeminiBtn.disabled = true;
      els.geminiTestResult.hidden = false;
      els.geminiTestResult.className = 'helper-text';
      els.geminiTestResult.textContent = '正在测试 ' + brand + ' 接口连接...';
      try {
        const res = await Workbench.gemini.testConnection(provider, testCfg);
        els.geminiTestResult.className = 'helper-text success';
        els.geminiTestResult.textContent = '连接成功（模型 ' + res.model + '）：' + res.text;
      } catch (err) {
        els.geminiTestResult.className = 'helper-text error';
        els.geminiTestResult.textContent = err && err.message ? err.message : '连接失败，请检查配置或网络';
      } finally {
        els.testGeminiBtn.disabled = false;
      }
    });
  }

  Object.assign(U, {
    bindSettingsEvents: bindSettingsEvents,
    openGeminiModal: openGeminiModal,
    renderAll: renderAll,
    renderCategoryColorPicker: renderCategoryColorPicker,
  });
})(window);

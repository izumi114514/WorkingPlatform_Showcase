window.Workbench.storeModules.media = function (state, domain, Workbench) {
  'use strict';
  const { NARRATION_VOICES_KEY, IMAGE_GEN_SETTINGS_KEY, BRIEFING_MOTION_KEY, BRIEFING_TYPE_KEY } = domain.constants;

  // 分段配音选定的音色：每个配音引擎（gemini / qwen / piper）最多选一个，没选的执行时用引擎默认音色。
  // 本地服务执行「分段配音」工具时读同一份设置（server.py 的 store_narration_voices）。
  const NARRATION_ENGINES = ['gemini', 'qwen', 'piper'];

  function getNarrationVoices() {
    let saved = null;
    try {
      const raw = domain.storage.storage().getItem(NARRATION_VOICES_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (err) {
      saved = null;
    }
    const voices = {};
    NARRATION_ENGINES.forEach(function (engine) {
      const voice = saved && typeof saved[engine] === 'string' ? saved[engine].trim() : '';
      if (voice && voice.length <= 100) voices[engine] = voice;
    });
    return voices;
  }

  // voice 为空表示取消选择，回到默认音色
  function setNarrationVoice(engine, voice) {
    if (NARRATION_ENGINES.indexOf(engine) === -1) return getNarrationVoices();
    const next = getNarrationVoices();
    const clean = String(voice || '').trim();
    if (clean && clean.length <= 100) next[engine] = clean;
    else delete next[engine];
    domain.storage.writeStorage(NARRATION_VOICES_KEY, next);
    return next;
  }

  // AI 批量生图设置（设置管理 → 工具设置 → AI 批量生图 →「生图设置」）：优先模型与次优先模型
  function isSupportedBatchImageModel(modelId) {
    const text = String(modelId || '').trim();
    if (!text) return false;
    if (state.falConfig && Array.isArray(state.falConfig.enabledModels) && state.falConfig.enabledModels.indexOf(text) !== -1) {
      return true;
    }
    return Workbench.modelCatalog.isBatchImageModel(text);
  }

  function getAvailableBatchImageModels() {
    const falList = state.falConfig && Array.isArray(state.falConfig.enabledModels) ? state.falConfig.enabledModels : [];
    const aliList = state.aliyunConfig && Array.isArray(state.aliyunConfig.enabledModels) ? state.aliyunConfig.enabledModels : [];
    const seen = new Set();
    const result = [];
    falList.forEach(function (raw) {
      const id = String(raw || '').trim();
      const key = id.toLowerCase();
      if (!id || seen.has(key)) return;
      seen.add(key);
      result.push(id);
    });
    aliList.forEach(function (raw) {
      const id = String(raw || '').trim();
      const key = id.toLowerCase();
      if (!id || seen.has(key) || !isSupportedBatchImageModel(id)) return;
      seen.add(key);
      result.push(id);
    });
    return result;
  }

  function normalizeImageGenSettings(raw) {
    const clean = function (val) {
      const text = typeof val === 'string' ? val.trim() : '';
      return text && text.length <= 100 && isSupportedBatchImageModel(text) ? text : '';
    };
    const primaryModel = clean(raw && raw.primaryModel);
    let secondaryModel = clean(raw && raw.secondaryModel);
    if (primaryModel && secondaryModel && primaryModel.toLowerCase() === secondaryModel.toLowerCase()) {
      secondaryModel = '';
    }
    return { primaryModel: primaryModel, secondaryModel: secondaryModel };
  }

  function getImageGenSettings() {
    try {
      const raw = domain.storage.storage().getItem(IMAGE_GEN_SETTINGS_KEY);
      return normalizeImageGenSettings(raw ? JSON.parse(raw) : null);
    } catch (err) {
      return { primaryModel: '', secondaryModel: '' };
    }
  }

  function setImageGenSettings(patch) {
    const current = getImageGenSettings();
    const merged = Object.assign({}, current, patch && typeof patch === 'object' ? patch : {});
    const next = normalizeImageGenSettings(merged);
    domain.storage.writeStorage(IMAGE_GEN_SETTINGS_KEY, next);
    return next;
  }

  function resolveBatchImageModelPriority(availableModels, settings) {
    const available = Array.isArray(availableModels) ? availableModels : getAvailableBatchImageModels();
    const cfg = settings ? normalizeImageGenSettings(settings) : getImageGenSettings();
    const findEnabled = function (target) {
      if (!target) return '';
      const low = target.toLowerCase();
      return available.find(function (m) { return m.toLowerCase() === low; }) || '';
    };
    const order = [];
    const pushUnique = function (id) {
      if (!id) return;
      if (!order.some(function (m) { return m.toLowerCase() === id.toLowerCase(); })) order.push(id);
    };
    const activePrimary = findEnabled(cfg.primaryModel);
    const activeSecondary = findEnabled(cfg.secondaryModel);
    pushUnique(activePrimary);
    pushUnique(activeSecondary);
    Workbench.modelCatalog.BATCH_IMAGE_DEFAULT_ORDER.forEach(function (id) { pushUnique(findEnabled(id)); });
    available.forEach(pushUnique);
    return {
      primary: order[0] || '',
      secondary: order[1] || '',
      order: order,
      configuredPrimary: cfg.primaryModel,
      configuredSecondary: cfg.secondaryModel,
      primaryUnavailable: Boolean(cfg.primaryModel && !activePrimary),
      secondaryUnavailable: Boolean(cfg.secondaryModel && !activeSecondary),
    };
  }

  // 新闻简报视频的动画与音效设置（设置管理 → 工具设置 → 新闻简报 →「动画与音效」）。
  // 本地服务渲染 NewsBriefing 时把这份设置原样带给模板（props.motion）；模板按同样的范围再夹一次，填错也不会出坏片。
  // 默认值必须和 remotion_studio/src/newsbrief/theme.ts 的 MOTION 一致（测试会核对）。
  const BRIEFING_MOTION_FIELDS = [
    { key: 'pace', label: '动画速度倍数', help: '入场、要点、图表、片尾回顾一起变；越大越慢，1 = 原速', min: 0.5, max: 2.5, step: 0.1, defaultValue: 1.6, unit: '倍' },
    { key: 'exitSec', label: '换页离场时长', help: '每页结束前旧内容淡出上移的时间，0 = 直接切走', min: 0, max: 1, step: 0.05, defaultValue: 0.4, unit: '秒' },
    { key: 'sfx', label: '换页音效', help: '换页时的「嗖」声', type: 'toggle', defaultValue: true },
    { key: 'sfxVolume', label: '音效音量', help: '相对音效原声，配音音量不变', min: 0, max: 100, step: 5, defaultValue: 35, unit: '%' },
    { key: 'openingMinSec', label: '开场最短时长', help: '配音里开场白不够长时，在前面补足的开场时间', min: 1, max: 6, step: 0.1, defaultValue: 2.6, unit: '秒' },
    { key: 'closingMinSec', label: '片尾最短时长', help: '配音结束后片尾回顾至少停留的时间', min: 2, max: 8, step: 0.1, defaultValue: 4.5, unit: '秒' },
    // scope: 'narration' 不是视频模板参数，作用在「配音时间轴」拼接分段配音时
    // tab: 'defaults' 的几项显示在「默认设置」页，不在「动画与音效」页；同样作为 props.motion 传给模板
    { key: 'portrait', tab: 'defaults', template: 'NewsBriefing2', label: '竖屏模式（9:16）', help: '开启后按 1080×1920 竖屏版式渲染（适合手机端短视频）；关闭为 1920×1080 横屏', type: 'toggle', defaultValue: false },
    { key: 'interstitial', tab: 'defaults', label: '新闻过场页', help: '每条新闻正文前先放一页「序号 + 标题（+ 插图）」，标题那句读完再切正文；拆成两段的同一条新闻只放一次', type: 'toggle', defaultValue: true },
    { key: 'interstitialImage', tab: 'defaults', label: '过场页放插图', help: '过场页下方放这条新闻的配图（视频任务要引用生图步骤，并给每条新闻填上 image）；关掉或没有配图时只放序号和标题', type: 'toggle', defaultValue: true },
    { key: 'interstitialMaxSec', tab: 'defaults', label: '过场最长停留', help: '有字幕时标题那句读完就切正文，最长不超过这里；没有字幕时按这个时长停', min: 1.5, max: 6, step: 0.1, defaultValue: 3.5, unit: '秒' },
    { key: 'interstitialAiLabel', tab: 'defaults', label: '插图标注「AI 生成示意图」', help: '在插图右下角加一行小字，避免观众把 AI 插图当成新闻现场照片', type: 'toggle', defaultValue: true },
    { key: 'narrationPauseSec', label: '配音段间停顿', help: '分段配音拼成一整条时每段之间留的空白，影响之后新拼的配音（所有用分段配音的任务）；试看没有配音，听不出来', min: 0, max: 1.5, step: 0.05, defaultValue: 0.25, unit: '秒', scope: 'narration' },
    // scope: 'postprocess' 不是视频模板参数，作用在 Remotion 渲染出片后用 ffmpeg 整体变速（画面与配音同速不变调）
    { key: 'playbackSpeed', label: '成片倍速', help: '渲染完成后自动对整条视频做倍速处理（画面与配音同速不变调）；1 = 原速，任务里明确指定倍速时优先按任务执行', min: 0.5, max: 2.5, step: 0.05, defaultValue: 1.25, unit: 'x', scope: 'postprocess' },
  ];

  function getBriefingMotionFields() {
    return BRIEFING_MOTION_FIELDS.map(function (field) { return Object.assign({}, field); });
  }

  function normalizeBriefingMotionValue(field, value) {
    if (field.type === 'toggle') return typeof value === 'boolean' ? value : field.defaultValue;
    const num = Number(value);
    if (value === null || value === '' || !Number.isFinite(num)) return field.defaultValue;
    const clamped = Math.min(field.max, Math.max(field.min, num));
    const steps = Math.round((clamped - field.min) / field.step);
    return Number((field.min + steps * field.step).toFixed(2));
  }

  function getBriefingMotion() {
    let saved = null;
    try {
      const raw = domain.storage.storage().getItem(BRIEFING_MOTION_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (err) {
      saved = null;
    }
    const motion = {};
    BRIEFING_MOTION_FIELDS.forEach(function (field) {
      motion[field.key] = normalizeBriefingMotionValue(field, saved && typeof saved === 'object' ? saved[field.key] : undefined);
    });
    return motion;
  }

  // 只改传入的几项；返回保存后的完整设置
  function setBriefingMotion(patch) {
    const next = getBriefingMotion();
    BRIEFING_MOTION_FIELDS.forEach(function (field) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, field.key)) {
        next[field.key] = normalizeBriefingMotionValue(field, patch[field.key]);
      }
    });
    domain.storage.writeStorage(BRIEFING_MOTION_KEY, next);
    return next;
  }

  function resetBriefingMotion() {
    const defaults = {};
    BRIEFING_MOTION_FIELDS.forEach(function (field) { defaults[field.key] = field.defaultValue; });
    domain.storage.writeStorage(BRIEFING_MOTION_KEY, defaults);
    return defaults;
  }

  // 新闻简报视频的字体与字幕设置（设置管理 → 工具设置 → 新闻简报 →「字体与字幕」），渲染时作为 props.typography 带给模板。
  // 默认值和范围必须和 remotion_studio/src/newsbrief/theme.ts 的 TYPE / TYPE_RANGES 一致（测试会核对）。
  const BRIEFING_TYPE_FIELDS = [
    { key: 'headline', label: '新闻标题', help: '左栏每条新闻的大标题；标题超过两行或一行超过 17 字时自动再小 8 像素', min: 36, max: 76, step: 1, defaultValue: 52, unit: 'px' },
    { key: 'subheadline', label: '副标题', help: '标题下面带色条的一两句说明', min: 18, max: 40, step: 1, defaultValue: 24, unit: 'px' },
    { key: 'point', label: '要点', help: '左栏依次滑入的 3 条要点', min: 16, max: 40, step: 1, defaultValue: 22, unit: 'px' },
    { key: 'badge', label: '编号与分类', help: '左上角的「01 / 05」编号牌和分类标签', min: 14, max: 32, step: 1, defaultValue: 20, unit: 'px' },
    { key: 'keyValue', label: '关键数字', help: '右栏最上面的大数字；没有图表时再大 24 像素', min: 40, max: 100, step: 1, defaultValue: 64, unit: 'px' },
    { key: 'keyLabel', label: '关键数字标题', help: '关键数字上方的小标题', min: 14, max: 32, step: 1, defaultValue: 18, unit: 'px' },
    { key: 'keyNote', label: '关键数字说明', help: '关键数字下方的一句说明', min: 14, max: 32, step: 1, defaultValue: 20, unit: 'px' },
    { key: 'chartScale', label: '图表文字', help: '右栏图表里所有文字一起放大缩小，100% = 原样', min: 70, max: 160, step: 5, defaultValue: 100, unit: '%' },
    { key: 'caption', label: '字幕', help: '底部字幕条；每条字幕最多 40 字，36 像素时一行约放 42 字', min: 24, max: 52, step: 1, defaultValue: 36, unit: 'px' },
    { key: 'captionOffsetY', label: '字幕位置', help: '控制字幕条的上下位置：0 = 当前默认位置，正数上移、负数下移', min: -24, max: 200, step: 2, defaultValue: 0, unit: 'px', signed: true },
    { key: 'openingTitle', label: '开场标题', help: '片头的节目大标题', min: 56, max: 128, step: 1, defaultValue: 88, unit: 'px' },
    { key: 'closingTitle', label: '片尾标题', help: '片尾「播报完毕」那行', min: 36, max: 84, step: 1, defaultValue: 56, unit: 'px' },
  ];

  function getBriefingTypeFields() {
    return BRIEFING_TYPE_FIELDS.map(function (field) { return Object.assign({}, field); });
  }

  function getBriefingType() {
    let saved = null;
    try {
      const raw = domain.storage.storage().getItem(BRIEFING_TYPE_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (err) {
      saved = null;
    }
    const type = {};
    BRIEFING_TYPE_FIELDS.forEach(function (field) {
      type[field.key] = normalizeBriefingMotionValue(field, saved && typeof saved === 'object' ? saved[field.key] : undefined);
    });
    return type;
  }

  // 只改传入的几项；返回保存后的完整设置
  function setBriefingType(patch) {
    const next = getBriefingType();
    BRIEFING_TYPE_FIELDS.forEach(function (field) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, field.key)) {
        next[field.key] = normalizeBriefingMotionValue(field, patch[field.key]);
      }
    });
    domain.storage.writeStorage(BRIEFING_TYPE_KEY, next);
    return next;
  }

  function resetBriefingType() {
    const defaults = {};
    BRIEFING_TYPE_FIELDS.forEach(function (field) { defaults[field.key] = field.defaultValue; });
    domain.storage.writeStorage(BRIEFING_TYPE_KEY, defaults);
    return defaults;
  }

  return {
    getNarrationVoices, setNarrationVoice, isSupportedBatchImageModel,
    getAvailableBatchImageModels, getImageGenSettings, setImageGenSettings,
    resolveBatchImageModelPriority, getBriefingMotionFields, getBriefingMotion,
    setBriefingMotion, resetBriefingMotion, getBriefingTypeFields, getBriefingType,
    setBriefingType, resetBriefingType
  };
};

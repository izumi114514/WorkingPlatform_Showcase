(function (global) {
  'use strict';

  // 模型信息表：所有写死的模型信息只放在这里，浏览器和本地服务（store_ops.cjs）共用。
  // 这里只有固定信息，不读用户配置；启用了哪些模型、拉取和探测到的结果在 store.js 里，由 store.js 查这张表后合并。
  //
  // 一、能力表 MODELS：一个模型一行，只登记「配置模型」里已启用的。没登记的返回 null，不按名字猜。
  // 二、按系列匹配的规则：厂商归属、推理档位、员工模式、批量生图。没启用的模型也要能用，所以按名字前缀匹配。
  // 三、预设清单：厂商接口拉不到、但确实能用的模型。

  // ==================== 一、能力表 ====================
  // 厂商的拉取接口只给名称，不给能力，所以按官方文档人工登记；新启用一个模型时，查文档后在这里加一行。
  //
  // kind         chat 对话 / image 生图 / tts 配音 / asr 语音识别 / video 生视频
  // input/output text 文字 / image 图片 / audio 音频 / video 视频 / document 文档（PDF 等）
  // unconfirmed  模型本身可能支持，但在工作台现在的接入方式下没有确认，使用前当作不支持
  // limits       随请求直接附带文件时的大小限制
  // basis        依据；checkedAt 核对日期

  const Workbench = (global.Workbench = global.Workbench || {});

  const KIND_LABELS = { chat: '对话', image: '生图', tts: '配音', asr: '语音识别', video: '生视频' };
  const MODALITY_LABELS = { text: '文字', image: '图片', audio: '音频', video: '视频', document: '文档' };

  const GEMINI_DOC = 'https://ai.google.dev/gemini-api/docs/models/';
  const ALIYUN_DOC = 'https://help.aliyun.com/zh/model-studio/';
  const GEMINI_LIMITS = '每次请求 100 MB，其中 PDF 50 MB；更大的文件要先用 Files API 上传';
  const AGY_LIMITS = '不能随请求附带文件，要把文件放进工作目录、由模型自己打开';

  const MODELS = [
    // ---------- Google Gemini ----------
    {
      id: 'gemini-4-neon', provider: 'gemini', kind: 'chat',
      input: ['text', 'image', 'audio', 'video', 'document'], output: ['text'],
      limits: GEMINI_LIMITS, note: '文档支持 PDF、Office、OpenDocument',
      basis: GEMINI_DOC + 'gemini-4-neon', checkedAt: '2026-12-12',
    },
    {
      id: 'gemini-4-hydrogen', provider: 'gemini', kind: 'chat',
      input: ['text', 'image', 'audio', 'video', 'document'], output: ['text'],
      limits: GEMINI_LIMITS, note: '文档支持 PDF、Office、OpenDocument',
      basis: GEMINI_DOC + 'gemini-4-hydrogen', checkedAt: '2026-12-12',
    },
    {
      id: 'gemini-3-pro-image-preview', provider: 'gemini', kind: 'image',
      input: ['text', 'image'], output: ['image', 'text'],
      note: 'Nano Banana Pro；官方文档现用正式名 gemini-3-pro-image，按它的说明登记',
      basis: GEMINI_DOC + 'gemini-3-pro-image', checkedAt: '2026-12-12',
    },
    {
      id: 'gemini-nano-banana-2.1', provider: 'gemini', kind: 'image',
      input: ['text', 'image', 'video', 'document'], output: ['image', 'text'],
      note: '文档只支持 PDF',
      basis: GEMINI_DOC + 'gemini-nano-banana-2.1', checkedAt: '2026-12-12',
    },
    {
      id: 'gemini-2.5-flash-preview-tts', provider: 'gemini', kind: 'tts',
      input: ['text'], output: ['audio'],
      basis: GEMINI_DOC + 'gemini-2.5-flash-preview-tts', checkedAt: '2026-12-12',
    },

    // ---------- DeepSeek ----------
    {
      id: 'deepseek-flash', provider: 'deepseek', kind: 'chat',
      input: ['text', 'image'], output: ['text'],
      limits: '每次请求 48 MiB，单张图片 32 MiB；图片格式 JPEG / PNG / GIF / WebP',
      basis: 'https://api-docs.deepseek.com/guides/vision/', checkedAt: '2026-12-12',
    },
    {
      id: 'deepseek-v4-pro', provider: 'deepseek', kind: 'chat',
      input: ['text'], output: ['text'],
      note: '官方模型表写明不支持看图',
      basis: 'https://api-docs.deepseek.com/quick_start/pricing/', checkedAt: '2026-12-12',
    },

    // ---------- 阿里云百炼 ----------
    {
      id: 'wan2.6-t2v', provider: 'aliyun', kind: 'video',
      input: ['text', 'audio'], output: ['video'],
      note: '音频是可选的配音或配乐，要用公网链接传入；不传时自动配声音',
      basis: ALIYUN_DOC + 'text-to-video-guide', checkedAt: '2026-12-12',
    },
    {
      id: 'qwen3-tts-flash', provider: 'aliyun', kind: 'tts',
      input: ['text'], output: ['audio'],
      basis: ALIYUN_DOC + 'qwen-tts-api', checkedAt: '2026-12-12',
    },
    {
      id: 'qwen3-asr-flash-realtime', provider: 'aliyun', kind: 'asr',
      input: ['audio'], output: ['text'],
      note: '只把语音转成文字，不能按要求评判内容',
      basis: ALIYUN_DOC + 'qwen3-asr-flash-realtime', checkedAt: '2026-12-12',
    },
    {
      id: 'z-image-turbo', provider: 'aliyun', kind: 'image',
      input: ['text'], output: ['image'],
      note: '只能文生图，不支持改图',
      basis: ALIYUN_DOC + 'z-image-turbo', checkedAt: '2026-12-12',
    },

    // ---------- fal.ai ----------
    {
      id: 'fal-ai/z-image/turbo', provider: 'fal', kind: 'image',
      input: ['text'], output: ['image'],
      note: '与阿里云的 z-image-turbo 是同一个模型',
      basis: ALIYUN_DOC + 'z-image-turbo', checkedAt: '2026-12-12',
    },

    // ---------- Antigravity CLI ----------
    {
      id: 'agy:gemini-4-neon-high', provider: 'agy_cli', kind: 'chat',
      input: ['text', 'image'], output: ['text'], unconfirmed: ['audio', 'video', 'document'],
      limits: AGY_LIMITS, note: '模型就是 Gemini 4 Neon；看图已在本机实测可用（2026-12-12），音视频和文档没查到命令行方式可用的说明',
      basis: 'https://github.com/slopus/happy/pull/2079', checkedAt: '2026-12-12',
    },
    {
      id: 'agy:gemini-pro-orchestrator-neon', provider: 'agy_cli', kind: 'chat',
      input: ['text', 'image'], output: ['text'], unconfirmed: ['audio', 'video', 'document'],
      limits: AGY_LIMITS, note: '由 Gemini 4 Neon 规划、Gemini 4 Hydrogen 执行；看图按同一命令行通道登记，未单独查到说明',
      basis: 'https://antigravity.google/docs/models/', checkedAt: '2026-12-12',
    },
  ];

  const byId = new Map(MODELS.map(function (m) { return [m.id.toLowerCase(), m]; }));

  function copy(entry) {
    return Object.assign({}, entry, {
      input: entry.input.slice(),
      output: entry.output.slice(),
      unconfirmed: (entry.unconfirmed || []).slice(),
      limits: entry.limits || '',
      note: entry.note || '',
    });
  }

  // 没登记返回 null
  function get(modelId) {
    const entry = byId.get(String(modelId || '').trim().replace(/^models\//, '').toLowerCase());
    return entry ? copy(entry) : null;
  }

  function list() {
    return MODELS.map(copy);
  }

  function labels(modalities) {
    return modalities.map(function (m) { return MODALITY_LABELS[m] || m; }).join(' / ');
  }

  // 一句话说明，例如「对话 · 能接收 文字 / 图片 · 输出 文字」
  function describe(modelId) {
    const entry = get(modelId);
    if (!entry) return '未登记';
    return (KIND_LABELS[entry.kind] || entry.kind) + ' · 能接收 ' + labels(entry.input) +
      (entry.unconfirmed.length ? '（' + labels(entry.unconfirmed) + ' 未确认）' : '') +
      ' · 输出 ' + labels(entry.output);
  }

  // ==================== 二、按系列匹配的规则 ====================

  const PROVIDER_LABELS = {
    gemini: 'Gemini', deepseek: 'DeepSeek', openai: 'OpenAI', aliyun: '阿里云', fal: 'fal.ai', agy_cli: '反重力 CLI',
  };

  function cleanId(modelId) {
    return String(modelId || '').trim().toLowerCase();
  }

  // 名字能明确判定厂商时返回厂商，否则返回空串（由 store.js 再看它在哪家的模型列表里）
  function providerFromName(modelId) {
    const low = cleanId(modelId);
    if (low.indexOf('agy:') === 0) return 'agy_cli';
    if (low.indexOf('deepseek') === 0) return 'deepseek';
    if (/^(?:gpt|o1-|o3-|o4-|chatgpt|tts-1|text-embedding|dall-e|whisper)/.test(low)) return 'openai';
    if (/^(?:qwen|wan|qvq|qwq|paraformer|sambert|cosyvoice)/.test(low)) return 'aliyun';
    return '';
  }

  // 各家列表里都没有时的兜底判断，认不出的算 Gemini
  function fallbackProvider(modelId) {
    const low = cleanId(modelId);
    if (/^(?:o1|o3|o4)/.test(low)) return 'openai';
    if (/^(?:fal-ai|fal)\//.test(low)) return 'fal';
    return providerFromName(low) || 'gemini';
  }

  // Gemini 各型号支持的 thinkingLevel 与默认档，来自官方 thinking 文档的对照表（2026-12 核对）。按前缀匹配，越具体越靠前。
  const GEMINI_THINKING_TABLE = [
    ['gemini-4-neon', ['low', 'medium', 'high', 'xhigh'], 'high'],
    ['gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh'], 'high'],
    ['gemini-4-carbon', ['low', 'medium', 'high'], 'medium'],
    ['gemini-4-argon', ['low', 'medium', 'high'], 'medium'],
    ['gemini-3.8-flash', ['low', 'medium', 'high'], 'medium'],
    ['gemini-3.6-flash', ['minimal', 'low', 'medium', 'high'], 'medium'],
    ['gemini-3.5-flash-lite', ['minimal', 'low', 'medium', 'high'], 'minimal'],
    ['gemini-3.1-pro', ['low', 'medium', 'high'], 'high'],
    ['gemini-3.1-flash-lite-image', ['minimal', 'high'], 'minimal'],
    ['gemini-3.1-flash-lite', ['minimal', 'low', 'medium', 'high'], 'minimal'],
    ['gemini-3-flash', ['minimal', 'low', 'medium', 'high'], 'high'],
    ['gemini-3-pro', ['low', 'high'], 'high'],
    ['gemini-2.5-flash-lite', ['low', 'medium', 'high'], ''],
    ['gemini-robotics-er-2', ['minimal', 'low', 'medium', 'high'], 'high'],
    // Gemini 2.5 Flash / Pro 只认思考预算（token 数）：-1 由模型自己决定；Flash 可设 0 关闭，Pro 不能关
    ['gemini-2.5-pro', ['budget:-1', 'budget:1024', 'budget:8192', 'budget:32768'], 'budget:-1'],
    ['gemini-2.5-flash', ['budget:0', 'budget:-1', 'budget:1024', 'budget:8192', 'budget:24576'], 'budget:-1'],
  ];

  // 通义（阿里云百炼）只有「开 / 关思考」，没有档位。按官方「深度思考」文档区分可开关的混合模型及其默认状态；
  // 只能思考或不能思考的模型不给选项。
  const ALIYUN_THINKING_TABLE = [
    [/^qwen3\.8-2\.4t|^qwen3\.7-max-preview|^qwen3\.7-max-2026-05-17/, null],
    [/^qwen-(?:plus|flash)(?:-|$)/, 'off'],
    [/^kimi-k2\.[56](?:-|$)/, 'off'],
    [/^qwen(?:4|3\.\d)-/, 'on'],
    [/^glm-5(?:\.[12])?(?:-|$)/, 'on'],
    [/^kimi-k3(?:\.1-pro)?$/, 'on'],
  ];

  // 官方对照表里的推理档位：{ levels, defaultLevel }，表里没有或不能选返回 null
  function getThinking(provider, modelId) {
    const low = cleanId(modelId).replace(/^models\//, '');
    if (provider === 'gemini') {
      const row = GEMINI_THINKING_TABLE.find(function (r) { return low.indexOf(r[0]) === 0; });
      return row ? { levels: row[1].slice(), defaultLevel: row[2] } : null;
    }
    if (provider === 'aliyun') {
      const row = ALIYUN_THINKING_TABLE.find(function (r) { return r[0].test(low); });
      return row && row[1] ? { levels: ['off', 'on'], defaultLevel: row[1] } : null;
    }
    return null;
  }

  // 员工绑定模型时，按模型名推荐员工模式（生图 / 配音 / 生视频 / 文字）
  function inferMemberMode(modelId) {
    const low = cleanId(modelId);
    if (!low) return '';
    if (/^qwen.*tts/.test(low)) return 'cloud_tts';
    if (/(?:^|[-_:/])tts(?:$|[-_:/])|cosyvoice/i.test(low)) return 'tts';
    if (/^wan[\d.]*[-_]?(?:t2v|i2v|kf2v)|video/i.test(low)) return 'video';
    if (/(?:^|[-_:/])(?:image|imagen|banana)(?:$|[-_:/])|-image-/i.test(low)) return 'image';
    return 'text';
  }

  // AI 批量生图：哪些模型能用、没设置优先模型时的默认顺序
  const BATCH_IMAGE_MODEL_RE = /^(?:qwen[\w.-]*image[\w.-]*|z-image[\w.-]*|wan[\w.-]*image[\w.-]*|fal-ai\/[\w./-]+|fal\/[\w./-]+|[\w.-]+\/[\w./-]+)$/i;
  const BATCH_IMAGE_DEFAULT_ORDER = ['qwen-image-3.0', 'qwen-image-3.0-pro', 'z-image-turbo', 'fal-ai/z-image/turbo', 'fal/z-image-turbo'];

  function isBatchImageModel(modelId) {
    return BATCH_IMAGE_MODEL_RE.test(String(modelId || '').trim());
  }

  // 批量生图设置里的价格和特点说明
  function describeBatchImageModel(modelId, provider) {
    const low = cleanId(modelId);
    const isFalName = low.indexOf('fal-ai/') === 0 || low.indexOf('fal/') === 0;
    if (low.indexOf('z-image') !== -1 && isFalName) {
      return 'fal.ai · Z-Image-Turbo（约 $0.005/MP，1K/720p 约 ¥0.036/张）';
    }
    if (isFalName || provider === 'fal') {
      return 'fal.ai · 云端生图模型';
    }
    if (low.indexOf('z-image') === 0) return '阿里云百炼 · 默认关闭扩写（约 ¥0.10/张），出图快';
    if (low === 'qwen-image-3.0-pro') return '阿里云百炼 · 旗舰画质（1K ¥0.25 / 2K ¥0.50）';
    if (low.indexOf('qwen-image') === 0) return '阿里云百炼 · 通用均衡（约 ¥0.18/张）';
    if (low.indexOf('wan') === 0) return '阿里云百炼 · 万相生图模型';
    return '云端生图模型';
  }

  // ==================== 三、预设清单 ====================

  // 拉取模型列表时补进去：阿里云的列表接口不含万相视频模型；fal 的列表很长，Z-Image-Turbo 固定放最前
  const PRESET_MODELS = {
    aliyun: [
      { id: 'wan2.6-t2v', label: '万相 2.6 文生视频 (wan2.6-t2v)' },
      { id: 'wan2.6-i2v', label: '万相 2.6 图生视频 (wan2.6-i2v)' },
      { id: 'wan2.6-i2v-flash', label: '万相 2.6 图生视频极速版 (wan2.6-i2v-flash)' },
      { id: 'wan2.5-t2v-preview', label: '万相 2.5 文生视频 (wan2.5-t2v-preview)' },
      { id: 'wan2.5-i2v-preview', label: '万相 2.5 图生视频 (wan2.5-i2v-preview)' },
      { id: 'wan2.2-t2v-plus', label: '万相 2.2 文生视频 Plus (wan2.2-t2v-plus)' },
      { id: 'wan2.2-i2v-plus', label: '万相 2.2 图生视频 Plus (wan2.2-i2v-plus)' },
      { id: 'wan2.1-t2v-turbo', label: '万相 2.1 文生视频 Turbo (wan2.1-t2v-turbo)' },
      { id: 'wan2.1-t2v-plus', label: '万相 2.1 文生视频 Plus (wan2.1-t2v-plus)' },
      { id: 'wan2.1-i2v-turbo', label: '万相 2.1 图生视频 Turbo (wan2.1-i2v-turbo)' },
      { id: 'wan2.1-i2v-plus', label: '万相 2.1 图生视频 Plus (wan2.1-i2v-plus)' },
    ],
    fal: [
      { id: 'fal-ai/z-image/turbo', label: 'Z-Image-Turbo (fal-ai/z-image/turbo)' },
    ],
  };

  function getPresetModels(provider) {
    return (PRESET_MODELS[provider] || []).map(function (m) { return Object.assign({}, m); });
  }

  Workbench.modelCatalog = {
    KIND_LABELS: KIND_LABELS,
    MODALITY_LABELS: MODALITY_LABELS,
    get: get,
    list: list,
    describe: describe,
    PROVIDER_LABELS: PROVIDER_LABELS,
    BATCH_IMAGE_DEFAULT_ORDER: BATCH_IMAGE_DEFAULT_ORDER,
    providerFromName: providerFromName,
    fallbackProvider: fallbackProvider,
    getThinking: getThinking,
    inferMemberMode: inferMemberMode,
    isBatchImageModel: isBatchImageModel,
    describeBatchImageModel: describeBatchImageModel,
    getPresetModels: getPresetModels,
  };
})(typeof window !== 'undefined' ? window : globalThis);

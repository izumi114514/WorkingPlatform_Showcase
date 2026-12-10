(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});

  const TASKS_KEY = 'workbench_tasks_v1';
  const TASK_CODE_REGISTRY_KEY = 'workbench_task_code_registry_v1';
  const TASK_TEMPLATES_KEY = 'workbench_task_templates_v1';
  const MEMBERS_KEY = 'workbench_members_v1';
  // 人员分类（用户自建）：[{ id, name, createdAt }]，数组顺序即左侧导航顺序
  const MEMBER_GROUPS_KEY = 'workbench_member_groups_v1';
  const MEMBER_GROUP_NAME_MAX = 16;
  const MEMBER_ID_REGISTRY_KEY = 'workbench_member_id_registry_v1';
  const EMPLOYEE_ID_MIN = 0;
  const EMPLOYEE_ID_MAX = 9999;
  const CATEGORIES_KEY = 'workbench_categories_v1';
  const GEMINI_KEY = 'workbench_gemini_config_v1';
  const DEEPSEEK_KEY = 'workbench_deepseek_config_v1';
  const OPENAI_KEY = 'workbench_openai_config_v1';
  const ALIYUN_KEY = 'workbench_aliyun_config_v1';
  const FAL_KEY = 'workbench_fal_config_v1';
  const AGY_CLI_KEY = 'workbench_agy_cli_config_v1';
  const DASHBOARD_BG_KEY = 'workbench_dashboard_bg_v1';
  const WEATHER_CITY_KEY = 'workbench_weather_city_v1';
  const THEME_KEY = 'workbench_theme_v1';
  const PREFERENCES_KEY = 'workbench_preferences_v1';
  const NARRATION_VOICES_KEY = 'workbench_narration_voices_v1';
  const IMAGE_GEN_SETTINGS_KEY = 'workbench_image_gen_settings_v1';
  const BRIEFING_MOTION_KEY = 'workbench_briefing_motion_v1';
  const BRIEFING_TYPE_KEY = 'workbench_briefing_type_v1';
  const MODEL_REASONING_KEY = 'workbench_model_reasoning_v1';
  const MEMBER_OUTPUTS_KEY = 'workbench_member_outputs_v1';
  const SEED_CLEANED_KEY = 'workbench_seed_tasks_cleaned_v1';
  const PRESET_MODELS_CLEANED_KEY = 'workbench_preset_models_cleaned_v1';
  const ERROR_TEST_INJECTED_KEY = 'workbench_error_test_injected_v1';

  const LEGACY_SEED_TITLES = [
    '整理本周核心目标与待办清单',
    '规划工作台下一阶段功能模块',
    '评估工作台接入 Gemini 的业务场景',
    '搭建工作台网页版基础框架',
  ];

  const AUTO_ARCHIVE_DAYS = 3;
  const AUTO_ARCHIVE_MS = AUTO_ARCHIVE_DAYS * 24 * 60 * 60 * 1000;
  const DELETED_RETENTION_DAYS = 30;
  const DELETED_RETENTION_MS = DELETED_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  // 「设置管理」里可调的偏好：只接受下列选项，其余取默认值。
  // autoArchiveDays 为 0 表示不自动归档；deletedRetentionDays 只影响表盘显示，数据库不清理。
  const PREFERENCE_DEFAULTS = Object.freeze({
    autoArchiveDays: AUTO_ARCHIVE_DAYS,
    deletedRetentionDays: DELETED_RETENTION_DAYS,
    toastSeconds: 4,
    toastUndoSeconds: 6,
    // 字号（百分比）：任务卡片、弹窗、执行记录与交付内容分别调整
    fontScaleCards: 100,
    fontScaleModal: 100,
    fontScaleLog: 100,
    fontScaleMembers: 100,
    // 任务完成提示音：1 开，0 关
    completionSound: 1,
  });
  const PREFERENCE_CHOICES = Object.freeze({
    autoArchiveDays: Object.freeze([0, 1, 3, 7, 14, 30]),
    deletedRetentionDays: Object.freeze([7, 30, 90, 180, 365]),
    toastSeconds: Object.freeze([3, 4, 6, 8]),
    toastUndoSeconds: Object.freeze([5, 6, 8, 10]),
    fontScaleCards: Object.freeze([90, 100, 110, 125]),
    fontScaleModal: Object.freeze([90, 100, 110, 125]),
    fontScaleLog: Object.freeze([90, 100, 110, 125]),
    fontScaleMembers: Object.freeze([90, 100, 110, 125]),
    completionSound: Object.freeze([1, 0]),
  });

  const STATUS = Object.freeze({
    TODO: 'todo',
    IN_PROGRESS: 'in_progress',
    REVIEW: 'awaiting_review',
    DONE: 'done',
    ARCHIVED: 'archived',
    DELETED: 'deleted',
  });

  const STATUS_META = Object.freeze({
    [STATUS.TODO]: { label: '待做事项', short: '待做' },
    [STATUS.IN_PROGRESS]: { label: '进行中', short: '进行中' },
    [STATUS.REVIEW]: { label: '待验收', short: '待验收' },
    [STATUS.DONE]: { label: '已完成', short: '已完成' },
    [STATUS.ARCHIVED]: { label: '历史任务', short: '历史' },
    [STATUS.DELETED]: { label: '已删除', short: '已删除' },
  });

  // 普通(绿)、重要(橙)、紧急(红)
  const PRIORITY_META = Object.freeze({
    normal: { label: '普通', color: 'green', weight: 1 },
    high: { label: '重要', color: 'orange', weight: 2 },
    urgent: { label: '紧急', color: 'red', weight: 3 },
  });

  // 任务级别：主任务（M = main）、子任务（S = sub）、任务组（G = group）
  const TASK_LEVELS = Object.freeze({
    main: { id: 'main', code: 'M', label: '主任务（M）', short: '主任务' },
    sub: { id: 'sub', code: 'S', label: '子任务（S）', short: '子任务' },
    group: { id: 'group', code: 'G', label: '任务组（G）', short: '任务组' },
  });

  const AVATAR_COLORS = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];

  // 员工职级（替代原自由填写的「角色 / 岗位」）
  const MEMBER_RANKS = Object.freeze({
    specialist: {
      id: 'specialist',
      label: '专员',
      badge: '🎯 专员',
      desc: '负责执行具体任务并交付成果。',
    },
    manager: {
      id: 'manager',
      label: '主管',
      badge: '👑 主管',
      desc: '负责统筹拆解工作，可为团队成员自动建卡或启动子任务。',
    },
  });

  // 主管的发布方式和审批方式独立配置。
  const PUBLISH_PERMISSIONS = Object.freeze({
    auto_create: {
      label: '自动建卡',
      desc: '主管拆出的子任务自动进入「待做事项」，由负责人安排何时执行。',
    },
    auto_execute: {
      label: '自动执行',
      desc: '主管拆出的子任务自动启动并进入「进行中」。审批和报错按下方设置处理。',
    },
  });

  const MANAGER_APPROVAL_PERMISSIONS = Object.freeze({
    auto_approve: {
      label: '自动审批',
      desc: '自动执行的子任务先由 AI 主管判断能否放行或重试，需人类决定时转交负责人。',
    },
    human_approve: {
      label: '人类审批',
      desc: '自动执行的子任务等待负责人在工作台处理审批和报错。',
    },
  });

  function normalizePublishPermission(value) {
    return value === 'auto_execute' ? 'auto_execute' : 'auto_create';
  }

  function normalizeManagerApproval(value) {
    return value === 'auto_approve' ? 'auto_approve' : 'human_approve';
  }

  // 推理强度：存的是各家模型自己的取值（如 DeepSeek 的 low / high / max），不做统一换算。
  // 每个模型有哪些档位，在「配置模型」拉取时记下来（DeepSeek 接口自带、OpenAI 探测、Antigravity 看同名不同档的模型），
  // 拉不到的按下面的官方对照表补（Gemini、通义）。空串 = 默认：任务跟随员工，员工跟随模型自己的默认。
  const REASONING_VALUE_RE = /^(?:none|off|on|minimal|low|medium|high|xhigh|max|budget:-?\d{1,6})$/;
  const REASONING_LEVEL_ORDER = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'on'];
  const REASONING_LEVEL_NAMES = {
    minimal: '极少', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高',
  };
  const AGY_LEVEL_SUFFIX = /-(minimal|low|medium|high|xhigh|max)$/;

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
      const parsed = JSON.parse(storage().getItem(MODEL_REASONING_KEY) || '{}');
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
    writeStorage(MODEL_REASONING_KEY, map);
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
    ((agyCliConfig && agyCliConfig.fetchedModels) || []).forEach(function (m) {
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
    const provider = getModelProvider(id);
    if (provider === 'agy_cli') return agyReasoning(id);
    const recorded = normalizeReasoningInfo((readModelReasoningMap()[provider] || {})[id]);
    if (recorded) return recorded.levels.length ? recorded : null;
    const low = id.toLowerCase().replace(/^models\//, '');
    if (provider === 'gemini') {
      for (let i = 0; i < GEMINI_THINKING_TABLE.length; i += 1) {
        const row = GEMINI_THINKING_TABLE[i];
        if (low.indexOf(row[0]) === 0) return { levels: row[1].slice(), defaultLevel: row[2], source: 'table' };
      }
      return null;
    }
    if (provider === 'fal') return null;
    if (provider === 'aliyun') {
      for (let i = 0; i < ALIYUN_THINKING_TABLE.length; i += 1) {
        const row = ALIYUN_THINKING_TABLE[i];
        if (row[0].test(low)) return row[1] ? { levels: ['off', 'on'], defaultLevel: row[1], source: 'table' } : null;
      }
    }
    return null;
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
    const modelId = getMemberModelId(member);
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

  // AI 员工执行权限级别（所有级别均严格受限于项目沙盒红线）
  const PERMISSION_LEVELS = Object.freeze({
    full_in_sandbox: {
      id: 'full_in_sandbox',
      label: '完全放权（项目内）',
      short: '完全放权（项目内）',
      desc: '项目沙盒内可自主规划与执行；但严禁超出项目沙盒改动，超界或高危需求仍须提交审批。',
    },
    ask_important: {
      id: 'ask_important',
      label: '仅重要事项申请',
      short: '仅重要事项申请',
      desc: '只读查数与新建产出自主执行；运行本地脚本、覆盖已有文件、关键方案拍板/预算/对外发布或沙盒外需求须提请审批（与任务紧急度无关）。',
    },
    ask_all: {
      id: 'ask_all',
      label: '向我申请',
      short: '向我申请',
      desc: '凡涉及实质性执行与改动前，均须先向负责人提交权限审批申请，获批后再执行。',
    },
  });

  const CATEGORY_COLORS = Object.freeze([
    { id: 'indigo', label: '靛蓝', hex: '#4f46e5' },
    { id: 'sky', label: '天蓝', hex: '#0284c7' },
    { id: 'emerald', label: '翠绿', hex: '#059669' },
    { id: 'amber', label: '琥珀', hex: '#d97706' },
    { id: 'rose', label: '玫红', hex: '#e11d48' },
    { id: 'violet', label: '紫罗兰', hex: '#7c3aed' },
    { id: 'slate', label: '岩灰', hex: '#475569' },
  ]);

  // 系统内置任务类别（builtin=true，前端不可删除）
  const BUILTIN_CATEGORIES = Object.freeze([
    { id: 'cat_remotion', name: '动效视频', color: '#d97706' },
    { id: 'cat_info_research', name: '信息搜集与调研', color: '#d97706' },
  ]);

  let tasks = [];
  let taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
  let taskTemplates = [];
  let members = [];
  let memberIdRegistry = { nextId: 0, records: {} };
  let categories = [];
  let memberGroups = [];
  let memberOutputs = {};
  let geminiConfig = null;
  let deepseekConfig = null;
  let openaiConfig = null;
  let falConfig = null;
  let aliyunConfig = null;
  let agyCliConfig = null;
  let lastSnapshot = null;

  function sanitizeDirSegment(str, fallback) {
    const cleaned = String(str || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/^[._]+|[._]+$/g, '');
    return (cleaned && cleaned !== '.' && cleaned !== '..') ? cleaned.slice(0, 42) : (fallback || 'member');
  }

  function formatEmployeeId(num) {
    const n = parseInt(num, 10);
    if (!Number.isFinite(n) || n < EMPLOYEE_ID_MIN || n > EMPLOYEE_ID_MAX) return '';
    return String(n).padStart(4, '0');
  }

  function normalizeEmployeeId(raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    const cleaned = String(raw).trim().replace(/^#/, '');
    if (!/^\d{1,4}$/.test(cleaned)) return '';
    return formatEmployeeId(parseInt(cleaned, 10));
  }

  function isEmployeeIdTaken(empId, excludeMemberId) {
    const norm = normalizeEmployeeId(empId);
    if (!norm) return true;
    const rec = memberIdRegistry && memberIdRegistry.records ? memberIdRegistry.records[norm] : null;
    if (rec && (!excludeMemberId || rec.memberId !== excludeMemberId)) {
      return true;
    }
    return members.some(function (m) {
      return m && m.employeeId === norm && (!excludeMemberId || m.id !== excludeMemberId);
    });
  }

  function peekNextEmployeeId() {
    const start = Math.max(EMPLOYEE_ID_MIN, parseInt(memberIdRegistry.nextId, 10) || 0);
    for (let n = start; n <= EMPLOYEE_ID_MAX; n += 1) {
      const candidate = formatEmployeeId(n);
      if (!isEmployeeIdTaken(candidate)) return candidate;
    }
    for (let n = EMPLOYEE_ID_MIN; n < start; n += 1) {
      const candidate = formatEmployeeId(n);
      if (!isEmployeeIdTaken(candidate)) return candidate;
    }
    return '';
  }

  function allocateEmployeeId(preferredId, excludeMemberId) {
    const pref = normalizeEmployeeId(preferredId);
    if (pref && !isEmployeeIdTaken(pref, excludeMemberId)) {
      const n = parseInt(pref, 10);
      memberIdRegistry.nextId = Math.max(parseInt(memberIdRegistry.nextId, 10) || 0, n + 1);
      return pref;
    }
    const nextStr = peekNextEmployeeId();
    if (!nextStr) return '';
    const n = parseInt(nextStr, 10);
    memberIdRegistry.nextId = Math.max(parseInt(memberIdRegistry.nextId, 10) || 0, n + 1);
    return nextStr;
  }

  function upsertMemberIdRecord(member, statusOverride) {
    if (!member) return;
    const empId = normalizeEmployeeId(member.employeeId);
    if (!empId) return;
    if (!memberIdRegistry || typeof memberIdRegistry !== 'object') {
      memberIdRegistry = { nextId: 0, records: {} };
    }
    if (!memberIdRegistry.records || typeof memberIdRegistry.records !== 'object') {
      memberIdRegistry.records = {};
    }
    const prev = memberIdRegistry.records[empId];
    const now = Date.now();
    const history = Array.isArray(prev && prev.nameHistory) ? prev.nameHistory.slice() : [];
    const curName = String(member.name || '').trim();
    if (curName && history.indexOf(curName) === -1) {
      history.push(curName);
    }
    const nextStatus = statusOverride || (prev && prev.status) || 'active';
    memberIdRegistry.records[empId] = {
      employeeId: empId,
      memberId: member.id || (prev && prev.memberId) || '',
      name: curName || (prev && prev.name) || '',
      nameHistory: history,
      type: member.type === 'ai' ? 'ai' : 'human',
      rank: MEMBER_RANKS[member.rank] ? member.rank : inferMemberRank(member),
      workspaceDir: member.workspaceDir || (prev && prev.workspaceDir) || '',
      status: nextStatus === 'deleted' ? 'deleted' : 'active',
      createdAt: member.createdAt || (prev && prev.createdAt) || now,
      updatedAt: now,
      deletedAt: nextStatus === 'deleted' ? ((prev && prev.deletedAt) || now) : null,
    };
    const num = parseInt(empId, 10);
    if (Number.isFinite(num)) {
      memberIdRegistry.nextId = Math.max(parseInt(memberIdRegistry.nextId, 10) || 0, num + 1);
    }
    writeStorage(MEMBER_ID_REGISTRY_KEY, memberIdRegistry);
  }

  function ensureMemberEmployeeIds() {
    let membersMutated = false;
    // 先把已有合法 employeeId 的成员登记进永久编号簿
    members.forEach(function (m) {
      const existing = normalizeEmployeeId(m.employeeId);
      if (existing) {
        if (m.employeeId !== existing) {
          m.employeeId = existing;
          membersMutated = true;
        }
        upsertMemberIdRecord(m, 'active');
      }
    });

    // 为尚未分配编号的旧档案按创建时间顺序分配永久 4 位编号（member_owner 优先 0000）
    const unassigned = members
      .filter(function (m) { return !normalizeEmployeeId(m.employeeId); })
      .sort(function (a, b) {
        if (a.id === 'member_owner') return -1;
        if (b.id === 'member_owner') return 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

    unassigned.forEach(function (m) {
      const preferred = m.id === 'member_owner' ? '0000' : '';
      const assigned = allocateEmployeeId(preferred, m.id);
      if (assigned) {
        m.employeeId = assigned;
        upsertMemberIdRecord(m, 'active');
        membersMutated = true;
      }
    });

    if (membersMutated) {
      writeStorage(MEMBERS_KEY, members);
    }
    writeStorage(MEMBER_ID_REGISTRY_KEY, memberIdRegistry);
  }

  function getMemberIdRegistry() {
    return JSON.parse(JSON.stringify(memberIdRegistry || { nextId: 0, records: {} }));
  }

  function findMemberRecordByEmployeeId(empId) {
    const norm = normalizeEmployeeId(empId);
    if (!norm) return null;
    const rec = memberIdRegistry && memberIdRegistry.records ? memberIdRegistry.records[norm] : null;
    return rec ? JSON.parse(JSON.stringify(rec)) : null;
  }

  function mergeExternalMemberIdRegistry(diskRegistry) {
    if (!diskRegistry || typeof diskRegistry !== 'object') return false;
    let changed = false;
    const diskNext = parseInt(diskRegistry.nextId, 10);
    if (Number.isFinite(diskNext) && diskNext > (parseInt(memberIdRegistry.nextId, 10) || 0)) {
      memberIdRegistry.nextId = Math.min(EMPLOYEE_ID_MAX + 1, diskNext);
      changed = true;
    }
    const diskRecs = diskRegistry.records && typeof diskRegistry.records === 'object' ? diskRegistry.records : {};
    Object.keys(diskRecs).forEach(function (k) {
      const norm = normalizeEmployeeId(k);
      if (!norm) return;
      const dRec = diskRecs[k];
      if (!dRec || typeof dRec !== 'object') return;
      if (!memberIdRegistry.records[norm]) {
        memberIdRegistry.records[norm] = Object.assign({}, dRec, { employeeId: norm });
        const num = parseInt(norm, 10);
        memberIdRegistry.nextId = Math.max(parseInt(memberIdRegistry.nextId, 10) || 0, num + 1);
        changed = true;
      }
    });
    if (changed) {
      writeStorage(MEMBER_ID_REGISTRY_KEY, memberIdRegistry);
    }
    return changed;
  }

  function buildWorkspaceDir(name, id, employeeId) {
    const namePart = sanitizeDirSegment(name, 'member');
    const empId = normalizeEmployeeId(employeeId);
    if (empId) {
      return empId + '_' + namePart;
    }
    const rawId = String(id || '').replace(/^member_/, '');
    const suffix = sanitizeDirSegment(rawId, '').slice(0, 12);
    return suffix ? (namePart + '_' + suffix) : namePart;
  }

  function generateId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return (prefix ? prefix + '_' : '') + global.crypto.randomUUID();
    }
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function cloneList(list) {
    return list.map(function (item) {
      return JSON.parse(JSON.stringify(item));
    });
  }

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
    const low = id.toLowerCase();
    if (low.indexOf('agy:') === 0) {
      return 'agy_cli';
    }
    // 名字能明确判定厂商时优先按名字走：
    // 阿里云的模型列表里也会出现 deepseek-* 这类第三方模型，不能因为"在阿里云列表里"就归给阿里云。
    if (low.indexOf('deepseek') === 0) {
      return 'deepseek';
    }
    if (/^(?:gpt|o1-|o3-|o4-|chatgpt|tts-1|text-embedding|dall-e|whisper)/.test(low)) {
      return 'openai';
    }
    if (/^(?:qwen|wan|qvq|qwq|paraformer|sambert|cosyvoice)/.test(low)) {
      return 'aliyun';
    }
    if (agyCliConfig) {
      if (Array.isArray(agyCliConfig.enabledModels) && agyCliConfig.enabledModels.indexOf(id) !== -1) {
        return 'agy_cli';
      }
      if (Array.isArray(agyCliConfig.fetchedModels) && agyCliConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'agy_cli';
      }
    }
    if (falConfig) {
      if (Array.isArray(falConfig.enabledModels) && falConfig.enabledModels.indexOf(id) !== -1) {
        return 'fal';
      }
      if (Array.isArray(falConfig.fetchedModels) && falConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'fal';
      }
    }
    if (aliyunConfig) {
      if (Array.isArray(aliyunConfig.enabledModels) && aliyunConfig.enabledModels.indexOf(id) !== -1) {
        return 'aliyun';
      }
      if (Array.isArray(aliyunConfig.fetchedModels) && aliyunConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'aliyun';
      }
    }
    if (openaiConfig) {
      if (Array.isArray(openaiConfig.enabledModels) && openaiConfig.enabledModels.indexOf(id) !== -1) {
        return 'openai';
      }
      if (Array.isArray(openaiConfig.fetchedModels) && openaiConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'openai';
      }
    }
    if (deepseekConfig) {
      if (Array.isArray(deepseekConfig.enabledModels) && deepseekConfig.enabledModels.indexOf(id) !== -1) {
        return 'deepseek';
      }
      if (Array.isArray(deepseekConfig.fetchedModels) && deepseekConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'deepseek';
      }
    }
    if (geminiConfig) {
      if (Array.isArray(geminiConfig.enabledModels) && geminiConfig.enabledModels.indexOf(id) !== -1) {
        return 'gemini';
      }
      if (Array.isArray(geminiConfig.fetchedModels) && geminiConfig.fetchedModels.some(function (m) { return m.id === id; })) {
        return 'gemini';
      }
    }
    if (low.indexOf('deepseek') === 0) {
      return 'deepseek';
    }
    if (/^(?:gpt|o1|o3|o4|chatgpt|tts-1|gpt-4o|text-embedding|dall-e|whisper)/.test(low)) {
      return 'openai';
    }
    if (/^(?:fal-ai|fal)\//.test(low)) {
      return 'fal';
    }
    if (/^(?:wan|qwen|qvq|qwq|cosyvoice|paraformer)/.test(low)) {
      return 'aliyun';
    }
    return 'gemini';
  }

  function getModelDisplayMeta(modelId) {
    const id = (modelId || '').trim();
    if (id === 'local_piper') {
      return { id: id, shortName: '本地配音（Piper）', label: '本地配音（Piper）', provider: 'local', providerLabel: '本地' };
    }
    const provider = getModelProvider(id);
    const providerLabel = provider === 'deepseek'
      ? 'DeepSeek'
      : (provider === 'aliyun'
        ? '阿里云'
        : (provider === 'fal'
          ? 'fal.ai'
          : (provider === 'agy_cli' ? '反重力 CLI' : (provider === 'openai' ? 'OpenAI' : 'Gemini'))));
    if (!id) {
      return { id: '', shortName: '未指定模型', label: '未指定模型', provider: 'gemini', providerLabel: 'Gemini' };
    }
    const fetchedPools = []
      .concat((agyCliConfig && agyCliConfig.fetchedModels) || [])
      .concat((geminiConfig && geminiConfig.fetchedModels) || [])
      .concat((deepseekConfig && deepseekConfig.fetchedModels) || [])
      .concat((openaiConfig && openaiConfig.fetchedModels) || [])
      .concat((aliyunConfig && aliyunConfig.fetchedModels) || [])
      .concat((falConfig && falConfig.fetchedModels) || []);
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
    const agyList = agyCliConfig && Array.isArray(agyCliConfig.enabledModels)
      ? agyCliConfig.enabledModels
      : [];
    const geminiList = geminiConfig && Array.isArray(geminiConfig.enabledModels)
      ? geminiConfig.enabledModels
      : [];
    const dsList = deepseekConfig && Array.isArray(deepseekConfig.enabledModels)
      ? deepseekConfig.enabledModels
      : [];
    const aliList = aliyunConfig && Array.isArray(aliyunConfig.enabledModels)
      ? aliyunConfig.enabledModels
      : [];
    const openaiList = openaiConfig && Array.isArray(openaiConfig.enabledModels)
      ? openaiConfig.enabledModels
      : [];
    const falList = falConfig && Array.isArray(falConfig.enabledModels)
      ? falConfig.enabledModels
      : [];
    return dedupeModelList(agyList.concat(geminiList, dsList, aliList, openaiList, falList));
  }

  // 数据保存在本地服务（state-sync.js）；未接入时（如单元测试）退回 localStorage。
  function storage() {
    const sync = Workbench.stateSync;
    return sync && sync.ready ? sync : global.localStorage;
  }

  function writeStorage(key, value) {
    const sync = Workbench.stateSync;
    if (key === TASKS_KEY && sync && sync.ready) {
      sync.saveTasks();
      return;
    }
    try {
      storage().setItem(key, JSON.stringify(value));
    } catch (err) {
      console.error('数据保存失败:', err);
      if (typeof Workbench.onStorageError === 'function') Workbench.onStorageError(err);
    }
  }

  // 其他页面或后台改了数据：把服务端最新内容并入当前内存
  function applyRemoteChanges(change) {
    const payload = change || {};
    let changed = false;
    (payload.tasks || []).forEach(function (raw) {
      const next = normalizeTask(raw);
      const idx = tasks.findIndex(function (t) { return t.id === next.id; });
      if (next.outputsClearedAt && (idx === -1 || next.outputsClearedAt !== tasks[idx].outputsClearedAt)) {
        lastSnapshot = null;
      }
      if (idx === -1) tasks.unshift(next); else tasks[idx] = next;
      registerExistingTaskCode(next.taskCode);
      changed = true;
    });
    if ((payload.removedTasks || []).length) {
      const gone = {};
      payload.removedTasks.forEach(function (id) { gone[id] = true; });
      tasks = tasks.filter(function (t) { return !gone[t.id]; });
      changed = true;
    }
    if (Array.isArray(payload.order) && payload.order.length) {
      const pos = {};
      payload.order.forEach(function (id, i) { pos[id] = i; });
      tasks = tasks.slice().sort(function (a, b) {
        const pa = Object.prototype.hasOwnProperty.call(pos, a.id) ? pos[a.id] : -1;
        const pb = Object.prototype.hasOwnProperty.call(pos, b.id) ? pos[b.id] : -1;
        return pa - pb;
      });
      changed = true;
    }
    if ((payload.collections || []).length) {
      // 人员、类别、模型配置等改动较少，直接按服务端内容重新载入
      load();
      changed = true;
    }
    return changed;
  }

  function inferMemberRank(m) {
    if (m && MEMBER_RANKS[m.rank]) {
      return m.rank;
    }
    if (m && m.id === 'member_owner') {
      return 'manager';
    }
    const oldRole = String((m && m.role) || '').trim();
    if (/主管|负责人|总监|经理|manager|lead|director/i.test(oldRole)) {
      return 'manager';
    }
    return 'specialist';
  }

  function getOwnerMember() {
    return (
      members.find(function (m) { return m.id === 'member_owner'; }) ||
      members.find(function (m) { return m.type === 'human'; }) ||
      null
    );
  }

  function createSeedMembers() {
    const now = Date.now();
    const pool = getEnabledModels();
    const firstModel = pool[0] || null;
    return [
      {
        id: 'member_owner',
        employeeId: '0000',
        name: '我',
        rank: 'manager',
        role: MEMBER_RANKS.manager.label,
        type: 'human',
        bio: '统筹工作台事项拆解、进度推进与最终验收。',
        defaultModel: null,
        permissionLevel: null,
        publishPermission: null,
        systemPrompt: '',
        avatarColor: '#4f46e5',
        avatarImage: '',
        workspaceDir: buildWorkspaceDir('我', 'member_owner', '0000'),
        createdAt: now - 1000 * 60 * 180,
        updatedAt: now - 1000 * 60 * 180,
      },
      {
        id: 'member_ai_fast',
        employeeId: '0001',
        name: 'AI 速记助手',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长快速提炼要点、列清单、改写文本与日常轻量处理。',
        defaultModel: firstModel,
        permissionLevel: 'full_in_sandbox',
        publishPermission: 'auto_create',
        systemPrompt: '你是高效的 AI 速记助手。请用简洁清晰的中文输出核心要点、可执行步骤和注意事项，避免冗长客套。',
        avatarColor: '#10b981',
        avatarImage: '',
        workspaceDir: buildWorkspaceDir('AI 速记助手', 'member_ai_fast', '0001'),
        createdAt: now - 1000 * 60 * 170,
        updatedAt: now - 1000 * 60 * 170,
      },
      {
        id: 'member_ai_research',
        employeeId: '0002',
        name: 'AI 调研专员',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长资料结构化分析、竞品对比、产品文档与工作方案起草。',
        defaultModel: firstModel,
        permissionLevel: 'ask_important',
        publishPermission: 'auto_create',
        systemPrompt: '你是严谨的 AI 调研专员。请结合任务标题和正文，产出结构清晰、论据充分、可直接落地的中文分析与方案。',
        avatarColor: '#0ea5e9',
        avatarImage: '',
        workspaceDir: buildWorkspaceDir('AI 调研专员', 'member_ai_research', '0002'),
        createdAt: now - 1000 * 60 * 160,
        updatedAt: now - 1000 * 60 * 160,
      },
      {
        id: 'member_ai_architect',
        employeeId: '0003',
        name: 'AI 架构师',
        rank: 'specialist',
        role: MEMBER_RANKS.specialist.label,
        type: 'ai',
        bio: '擅长复杂问题拆解、技术架构评估、风险排查与高阶决策支持。',
        defaultModel: firstModel,
        permissionLevel: 'ask_all',
        publishPermission: 'auto_create',
        systemPrompt: '你是资深的 AI 架构师与策略顾问。请深入思考任务目标与约束，给出多维度权衡、清晰架构建议和分阶段行动路线。',
        avatarColor: '#8b5cf6',
        avatarImage: '',
        workspaceDir: buildWorkspaceDir('AI 架构师', 'member_ai_architect', '0003'),
        createdAt: now - 1000 * 60 * 150,
        updatedAt: now - 1000 * 60 * 150,
      },
    ];
  }

  function createSeedCategories() {
    const now = Date.now();
    return [
      { id: 'cat_product', name: '产品规划', color: '#4f46e5', createdAt: now - 1000 * 60 * 200 },
      { id: 'cat_dev', name: '技术开发', color: '#0284c7', createdAt: now - 1000 * 60 * 195 },
      { id: 'cat_research', name: '调研分析', color: '#7c3aed', createdAt: now - 1000 * 60 * 190 },
      { id: 'cat_daily', name: '日常事务', color: '#059669', createdAt: now - 1000 * 60 * 185 },
      { id: 'cat_remotion', name: '动效视频', color: '#d97706', builtin: true, createdAt: now - 1000 * 60 * 180 },
      { id: 'cat_info_research', name: '信息搜集与调研', color: '#d97706', builtin: true, createdAt: now - 1000 * 60 * 175 },
    ];
  }

  function createSeedTasks() {
    return [];
  }

  function ensureBuiltinCategories() {
    let dirty = false;
    BUILTIN_CATEGORIES.forEach(function (b) {
      // 兼容用户已手动创建的同名类别：按 ID 或名称匹配并原地升级为内置，不重复新建、不破坏已有任务引用
      const found = categories.find(function (c) { return c && (c.id === b.id || c.name === b.name); });
      if (!found) {
        categories.push(Object.assign({}, b, { builtin: true, createdAt: Date.now() }));
        dirty = true;
      } else {
        if (found.builtin !== true) {
          found.builtin = true;
          dirty = true;
        }
        if (!found.name) {
          found.name = b.name;
          dirty = true;
        }
        if (!found.color) {
          found.color = b.color;
          dirty = true;
        }
      }
    });
    if (dirty) {
      writeStorage(CATEGORIES_KEY, categories);
    }
  }

  function normalizeMember(m) {
    const type = m.type === 'ai' ? 'ai' : 'human';
    const pool = getEnabledModels();
    let perm = null;
    let defaultModel = null;

    if (type === 'ai') {
      if (PERMISSION_LEVELS[m.permissionLevel]) {
        perm = m.permissionLevel;
      } else if (m.id === 'member_ai_fast') {
        perm = 'full_in_sandbox';
      } else if (m.id === 'member_ai_architect') {
        perm = 'ask_all';
      } else {
        perm = 'ask_important';
      }

      if (typeof m.defaultModel === 'string' && m.defaultModel.trim() && pool.indexOf(m.defaultModel.trim()) !== -1) {
        defaultModel = m.defaultModel.trim();
      }
    }

    const modelMode = type === 'ai'
      ? (m.modelMode === 'image' || m.modelMode === 'tts' || m.modelMode === 'local_tts' || m.modelMode === 'cloud_tts' || m.modelMode === 'video'
        ? m.modelMode
        : (m.isImageModel ? 'image' : 'text'))
      : 'text';
    const ttsVoice = (type === 'ai' && typeof m.ttsVoice === 'string' && m.ttsVoice.trim())
      ? m.ttsVoice.trim()
      : 'Kore';
    const videoSize = (type === 'ai' && typeof m.videoSize === 'string' && m.videoSize.trim())
      ? m.videoSize.trim()
      : '1280*720';
    const parsedDur = parseInt(m.videoDuration, 10);
    const videoDuration = (type === 'ai' && Number.isFinite(parsedDur) && parsedDur >= 2 && parsedDur <= 15)
      ? parsedDur
      : 5;

    const rank = inferMemberRank(m);
    const publishPermission = type === 'ai' ? normalizePublishPermission(m.publishPermission) : null;

    const empId = normalizeEmployeeId(m.employeeId);
    const cleaned = Object.assign({}, m, {
      employeeId: empId,
      type: type,
      rank: rank,
      role: MEMBER_RANKS[rank].label,
      defaultModel: defaultModel,
      reasoningEffort: type === 'ai' ? normalizeReasoningEffort(m.reasoningEffort) : '',
      modelMode: modelMode,
      isImageModel: modelMode === 'image',
      ttsVoice: ttsVoice,
      videoSize: videoSize,
      videoDuration: videoDuration,
      permissionLevel: perm,
      publishPermission: publishPermission,
      managerApprovalPermission: type === 'ai' ? normalizeManagerApproval(m.managerApprovalPermission) : null,
      avatarImage: typeof m.avatarImage === 'string' ? m.avatarImage : '',
      workspaceDir: typeof m.workspaceDir === 'string' && m.workspaceDir.trim()
        ? sanitizeDirSegment(m.workspaceDir, buildWorkspaceDir(m.name, m.id, empId))
        : buildWorkspaceDir(m.name, m.id, empId),
    });
    delete cleaned.defaultModelTier;
    return cleaned;
  }

  function normalizeSchedule(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.type === 'once') {
      const runAt = Number(raw.runAt);
      if (!Number.isFinite(runAt) || runAt <= 0) return null;
      return {
        type: 'once',
        runAt: runAt,
        lastTriggeredAt: Number.isFinite(Number(raw.lastTriggeredAt)) && Number(raw.lastTriggeredAt) > 0
          ? Number(raw.lastTriggeredAt)
          : null,
      };
    }
    if (raw.type === 'recurring') {
      const freq = ['daily', 'weekly', 'monthly'].indexOf(raw.frequency) !== -1 ? raw.frequency : 'daily';
      const weekday = Math.max(1, Math.min(7, parseInt(raw.weekday, 10) || 1));
      const dayOfMonth = Math.max(1, Math.min(31, parseInt(raw.dayOfMonth, 10) || 1));
      const hour = Math.max(0, Math.min(23, Number.isFinite(parseInt(raw.hour, 10)) ? parseInt(raw.hour, 10) : 9));
      const minute = Math.max(0, Math.min(59, Number.isFinite(parseInt(raw.minute, 10)) ? parseInt(raw.minute, 10) : 0));
      return {
        type: 'recurring',
        frequency: freq,
        weekday: weekday,
        dayOfMonth: dayOfMonth,
        hour: hour,
        minute: minute,
        configuredAt: Number.isFinite(Number(raw.configuredAt)) && Number(raw.configuredAt) > 0
          ? Number(raw.configuredAt)
          : null,
        lastTriggeredSlot: typeof raw.lastTriggeredSlot === 'string' ? raw.lastTriggeredSlot : '',
        lastTriggeredAt: Number.isFinite(Number(raw.lastTriggeredAt)) && Number(raw.lastTriggeredAt) > 0
          ? Number(raw.lastTriggeredAt)
          : null,
      };
    }
    return null;
  }

  function formatScheduleLabel(schedule) {
    const s = normalizeSchedule(schedule);
    if (!s) return '';
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    if (s.type === 'once') {
      const d = new Date(s.runAt);
      const label =
        pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes());
      return s.lastTriggeredAt ? ('⏰ 定时已执行 ' + label) : ('⏰ 定时 ' + label);
    }
    const hm = pad(s.hour) + ':' + pad(s.minute);
    if (s.frequency === 'weekly') {
      const wNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
      return '🔁 每' + (wNames[s.weekday] || '周一') + ' ' + hm;
    }
    if (s.frequency === 'monthly') {
      return '🔁 每月' + s.dayOfMonth + '日 ' + hm;
    }
    return '🔁 每天 ' + hm;
  }

  function normalizeVideoPromptAssets(list) {
    if (!Array.isArray(list)) return [];
    const seen = {};
    const out = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const relPath = typeof item.relPath === 'string' ? item.relPath.trim() : '';
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      const name = typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : (relPath ? relPath.split('/').pop() : '');
      if (!name || (!relPath && !content)) return;
      const dedupeKey = relPath || ('inline:' + name + ':' + content.slice(0, 40));
      if (seen[dedupeKey]) return;
      seen[dedupeKey] = true;
      const clean = {
        relPath: relPath,
        name: name,
        chars: Number(item.chars) || (content ? content.length : 0),
        preview: typeof item.preview === 'string' ? item.preview.slice(0, 80) : (content ? content.replace(/\s+/g, ' ').slice(0, 72) : ''),
      };
      if (content) clean.content = content;
      out.push(clean);
    });
    return out;
  }

  function normalizeAudioOutputMode(val) {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'merged' || s === 'merge') return 'merged';
    if (s === 'separate' || s === 'split') return 'separate';
    return '';
  }

  function normalizeRemotionMode(val) {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'freeform' || s === 'free' || s === 'tsx') return 'freeform';
    if (s === 'briefing2' || s === 'newsbriefing2' || s === 'news_briefing_2') return 'briefing2';
    if (s === 'briefing' || s === 'newsbriefing') return 'briefing';
    if (s === 'template' || s === 'newsflash') return 'template';
    return '';
  }

  function normalizePromptTemplateFile(val) {
    const s = String(val || '').trim();
    if (!s || /[\\:\x00-\x1f]/.test(s) || s.startsWith('/') || s.endsWith('/')) return '';
    const parts = s.split('/');
    if (parts.length > 6 || parts.some(function (p) { return !p || p === '.' || p === '..'; })) return '';
    return parts.join('/').slice(0, 200);
  }

  function normalizeNoteMode(val, file) {
    const cleanFile = normalizePromptTemplateFile(file);
    return String(val || '').trim().toLowerCase() === 'template' && cleanFile ? 'template' : 'manual';
  }

  // 当提示词库里的 .txt 文件被重命名或拖拽进/出子文件夹时，同步更新所有已绑定任务、模板和任务组步骤的引用路径
  function rebindPromptTemplateFile(oldPath, newPath) {
    const from = normalizePromptTemplateFile(oldPath);
    const to = normalizePromptTemplateFile(newPath);
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) return 0;
    const match = function (val) { return String(val || '').toLowerCase() === from.toLowerCase(); };
    let changedTasks = false;
    let changedTemplates = false;
    let changedGroupTemplates = false;
    let count = 0;

    tasks.forEach(function (t) {
      let touched = false;
      if (t.noteMode === 'template' && match(t.promptTemplateFile)) {
        t.promptTemplateFile = to;
        touched = true;
        count += 1;
      }
      if (Array.isArray(t.groupItems)) {
        t.groupItems.forEach(function (item) {
          if (item && item.noteMode === 'template' && match(item.promptTemplateFile)) {
            item.promptTemplateFile = to;
            touched = true;
            count += 1;
          }
        });
      }
      if (touched) changedTasks = true;
    });
    taskTemplates.forEach(function (tpl) {
      if (tpl && tpl.noteMode === 'template' && match(tpl.promptTemplateFile)) {
        tpl.promptTemplateFile = to;
        changedTemplates = true;
        count += 1;
      }
    });
    const groupTplList = getGroupTemplates();
    groupTplList.forEach(function (gt) {
      if (gt && Array.isArray(gt.items)) {
        gt.items.forEach(function (item) {
          if (item && item.noteMode === 'template' && match(item.promptTemplateFile)) {
            item.promptTemplateFile = to;
            changedGroupTemplates = true;
            count += 1;
          }
        });
      }
    });

    if (changedTasks) writeStorage(TASKS_KEY, tasks);
    if (changedTemplates) writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    if (changedGroupTemplates) writeStorage(GROUP_TEMPLATES_KEY, groupTplList);
    return count;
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

  function buildTaskContentSignature(task) {
    if (!task) return '';
    const assignee = task.assigneeId
      ? members.find(function (m) { return m.id === task.assigneeId; })
      : null;
    const effectiveModel = getMemberModelId(assignee) || null;
    const assets = normalizeVideoPromptAssets(task.videoPromptAssets).map(function (a) {
      return a.relPath || a.name;
    });
    const inputs = Workbench.taskInputs.normalize(task.inputs);
    const tplFile = normalizePromptTemplateFile(task.promptTemplateFile);
    const noteMode = normalizeNoteMode(task.noteMode, tplFile);
    return JSON.stringify({
      title: String(task.title || '').trim(),
      note: String(task.note || '').trim(),
      noteMode: noteMode === 'template' ? 'template' : undefined,
      promptTemplateFile: noteMode === 'template' ? tplFile : undefined,
      priority: PRIORITY_META[task.priority] ? task.priority : 'normal',
      categoryId: task.categoryId || null,
      audioOutputMode: normalizeAudioOutputMode(task.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(task.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(task.deliveryContract) || undefined,
      remotionMode: normalizeRemotionMode(task.remotionMode),
      assigneeId: task.assigneeId || null,
      sourceTaskId: task.sourceTaskId || null,
      inputs: inputs.length ? inputs : undefined,
      videoPromptAssets: assets,
      modelId: effectiveModel,
    });
  }

  function hasUnmodifiedSuccessfulExecution(task) {
    if (!task || !Array.isArray(task.executionLogs)) return false;
    const hasCompletedRun = task.executionLogs.some(function (l) {
      return l && l.status === 'completed';
    });
    if (!hasCompletedRun) return false;
    if (task.modifiedSinceLastSuccess) return false;
    const curSig = buildTaskContentSignature(task);
    if (task.lastCompletedSignature) {
      return task.lastCompletedSignature === curSig;
    }
    return true;
  }

  function formatDateYYYYMMDD(ts) {
    const d = new Date(Number(ts) || Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return String(y) + m + day;
  }

  function extractTaskCodeStem(taskCode) {
    const m = String(taskCode || '').trim().match(/^(\d{4}_\d{8}_\d{4})_(?:M|S)\d*$/i);
    return m ? m[1] : '';
  }

  function resolveTaskOwnerEmployeeId(taskLike) {
    if (taskLike && taskLike.assigneeId) {
      const m = members.find(function (item) { return item.id === taskLike.assigneeId; });
      if (m && normalizeEmployeeId(m.employeeId)) return normalizeEmployeeId(m.employeeId);
    }
    if (taskLike && taskLike.publisherId) {
      const p = members.find(function (item) { return item.id === taskLike.publisherId; });
      if (p && normalizeEmployeeId(p.employeeId)) return normalizeEmployeeId(p.employeeId);
    }
    const owner = getOwnerMember();
    if (owner && normalizeEmployeeId(owner.employeeId)) {
      return normalizeEmployeeId(owner.employeeId);
    }
    return '0000';
  }

  function registerExistingTaskCode(taskCode) {
    const raw = String(taskCode || '').trim();
    if (!raw) return;
    if (!taskCodeRegistry || typeof taskCodeRegistry !== 'object') {
      taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }
    if (!taskCodeRegistry.dailySeq) taskCodeRegistry.dailySeq = {};
    if (!taskCodeRegistry.subSeq) taskCodeRegistry.subSeq = {};
    if (!taskCodeRegistry.usedCodes) taskCodeRegistry.usedCodes = {};
    taskCodeRegistry.usedCodes[raw] = true;

    const m = raw.match(/^(\d{4}_\d{8})_(\d{4})_(M|S)(\d+)$/i);
    if (m) {
      const dayKey = m[1];
      const seqNum = parseInt(m[2], 10);
      const stem = dayKey + '_' + m[2];
      const kind = m[3].toUpperCase();
      const idxNum = parseInt(m[4], 10);
      if (Number.isFinite(seqNum)) {
        taskCodeRegistry.dailySeq[dayKey] = Math.max(parseInt(taskCodeRegistry.dailySeq[dayKey], 10) || 0, seqNum);
      }
      if (kind === 'S' && Number.isFinite(idxNum)) {
        taskCodeRegistry.subSeq[stem] = Math.max(parseInt(taskCodeRegistry.subSeq[stem], 10) || 0, idxNum);
      }
    }
  }

  function isTaskCodeUsed(code) {
    if (!code) return true;
    if (taskCodeRegistry && taskCodeRegistry.usedCodes && taskCodeRegistry.usedCodes[code]) return true;
    return tasks.some(function (t) { return t && t.taskCode === code; });
  }

  function allocateTaskCode(options) {
    const opts = options || {};
    const level = opts.taskLevel === 'sub' ? 'sub' : (opts.taskLevel === 'group' ? 'group' : 'main');
    if (!taskCodeRegistry || typeof taskCodeRegistry !== 'object') {
      taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }
    if (!taskCodeRegistry.dailySeq) taskCodeRegistry.dailySeq = {};
    if (!taskCodeRegistry.subSeq) taskCodeRegistry.subSeq = {};
    if (!taskCodeRegistry.usedCodes) taskCodeRegistry.usedCodes = {};

    // 子任务若关联有效主任务，继承主任务「员工ID_日期_第几个」前缀并顺延 S1、S2、S3...
    if (level === 'sub' && opts.parentTaskId) {
      const parentTask = tasks.find(function (t) { return t.id === opts.parentTaskId; });
      const parentStem = parentTask ? extractTaskCodeStem(parentTask.taskCode) : '';
      if (parentStem) {
        let subIdx = (parseInt(taskCodeRegistry.subSeq[parentStem], 10) || 0) + 1;
        let code = parentStem + '_S' + subIdx;
        while (isTaskCodeUsed(code)) {
          subIdx += 1;
          code = parentStem + '_S' + subIdx;
        }
        taskCodeRegistry.subSeq[parentStem] = subIdx;
        taskCodeRegistry.usedCodes[code] = true;
        writeStorage(TASK_CODE_REGISTRY_KEY, taskCodeRegistry);
        return { taskCode: code, subIndex: subIdx };
      }
    }

    const empId = resolveTaskOwnerEmployeeId(opts);
    const dateStr = formatDateYYYYMMDD(opts.createdAt || Date.now());
    const dayKey = empId + '_' + dateStr;
    let seq = (parseInt(taskCodeRegistry.dailySeq[dayKey], 10) || 0) + 1;
    let stem = dayKey + '_' + String(seq).padStart(4, '0');
    let subIndex = level === 'sub' ? 1 : 0;
    let suffix = level === 'sub' ? ('S' + subIndex) : (level === 'group' ? 'G0' : 'M0');
    let code = stem + '_' + suffix;

    while (isTaskCodeUsed(code)) {
      seq += 1;
      stem = dayKey + '_' + String(seq).padStart(4, '0');
      code = stem + '_' + suffix;
    }

    taskCodeRegistry.dailySeq[dayKey] = seq;
    if (level === 'sub') {
      taskCodeRegistry.subSeq[stem] = Math.max(parseInt(taskCodeRegistry.subSeq[stem], 10) || 0, subIndex);
    }
    taskCodeRegistry.usedCodes[code] = true;
    writeStorage(TASK_CODE_REGISTRY_KEY, taskCodeRegistry);
    return { taskCode: code, subIndex: subIndex };
  }

  function ensureTaskCodes() {
    let dirty = false;
    tasks.forEach(function (t) {
      if (t && t.taskCode) {
        registerExistingTaskCode(t.taskCode);
      }
    });

    const missing = tasks
      .filter(function (t) { return t && !t.taskCode; })
      .sort(function (a, b) {
        const la = a.taskLevel === 'sub' ? 1 : 0;
        const lb = b.taskLevel === 'sub' ? 1 : 0;
        if (la !== lb) return la - lb;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

    missing.forEach(function (t) {
      const alloc = allocateTaskCode({
        taskLevel: t.taskLevel,
        parentTaskId: t.parentTaskId,
        assigneeId: t.assigneeId,
        publisherId: t.publisherId,
        createdAt: t.createdAt,
      });
      t.taskCode = alloc.taskCode;
      t.subIndex = alloc.subIndex;
      dirty = true;
    });

    if (dirty) {
      writeStorage(TASKS_KEY, tasks);
    }
    writeStorage(TASK_CODE_REGISTRY_KEY, taskCodeRegistry);
  }

  function normalizeTask(t) {
    const status = STATUS_META[t.status] ? t.status : STATUS.TODO;
    const createdAt = t.createdAt || Date.now();
    const updatedAt = t.updatedAt || createdAt;

    // 兼容旧版：旧版「已完成」把完成时间写在 archivedAt，迁移为 completedAt
    let completedAt = t.completedAt || null;
    let archivedAt = t.archivedAt || null;
    if (status === STATUS.DONE && !completedAt) {
      completedAt = archivedAt || updatedAt;
      archivedAt = null;
    } else if (status === STATUS.ARCHIVED && !archivedAt) {
      archivedAt = updatedAt;
    }

    const owner = getOwnerMember();
    const publisherType = t.publisherType === 'ai' ? 'ai' : 'human';
    const publisherId = typeof t.publisherId === 'string' && t.publisherId.trim()
      ? t.publisherId.trim()
      : (publisherType === 'human' && owner ? owner.id : null);
    const publisherName = typeof t.publisherName === 'string' && t.publisherName.trim()
      ? t.publisherName.trim()
      : (publisherType === 'ai' ? 'AI 主管' : ((owner && owner.name) || '我'));

    const parentTaskId = typeof t.parentTaskId === 'string' && t.parentTaskId.trim() ? t.parentTaskId.trim() : null;
    const taskLevel = (t.taskLevel === 'group' || t.isGroup)
      ? 'group'
      : ((t.taskLevel === 'sub' || (!t.taskLevel && Boolean(parentTaskId))) ? 'sub' : 'main');
    let taskCode = typeof t.taskCode === 'string' ? t.taskCode.trim() : '';
    // 旧的任务组编号是 M0，归一成 G0
    if (taskLevel === 'group' && /_M\d+$/i.test(taskCode)) {
      taskCode = taskCode.replace(/_M(\d+)$/i, '_G$1');
    }
    const rawSubIdx = parseInt(t.subIndex, 10);
    const parsedFromCode = taskCode.match(/_[MSG](\d+)$/i);
    const subIndex = Number.isFinite(rawSubIdx) && rawSubIdx >= 0
      ? rawSubIdx
      : (parsedFromCode ? parseInt(parsedFromCode[1], 10) : (taskLevel === 'sub' ? 1 : 0));

    const logs = Array.isArray(t.executionLogs) ? t.executionLogs : [];
    const promptTemplateFile = normalizePromptTemplateFile(t.promptTemplateFile);
    const noteMode = normalizeNoteMode(t.noteMode, promptTemplateFile);
    const normalized = {
      id: t.id || generateId('task'),
      taskCode: taskCode,
      taskLevel: taskLevel,
      subIndex: subIndex,
      title: String(t.title || ''),
      note: String(t.note || ''),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      status: status,
      priority: PRIORITY_META[t.priority] ? t.priority : 'normal',
      categoryId: t.categoryId || null,
      audioOutputMode: normalizeAudioOutputMode(t.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(t.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(t.deliveryContract),
      remotionMode: normalizeRemotionMode(t.remotionMode),
      assigneeId: t.assigneeId || null,
      sourceTaskId: typeof t.sourceTaskId === 'string' && t.sourceTaskId.trim() ? t.sourceTaskId.trim() : null,
      sourceFile: typeof t.sourceFile === 'string' ? t.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(t.inputs),
      videoPromptAssets: normalizeVideoPromptAssets(t.videoPromptAssets),
      publisherType: publisherType,
      publisherId: publisherId,
      publisherName: publisherName,
      parentTaskId: parentTaskId,
      awaitingSubtasks: Boolean(t.awaitingSubtasks),
      subtaskEvents: Array.isArray(t.subtaskEvents) ? t.subtaskEvents : [],
      publishedFromKey: typeof t.publishedFromKey === 'string' && t.publishedFromKey.trim() ? t.publishedFromKey.trim() : null,
      autoDelegated: t.autoDelegated === true,
      supervisorReviews: (Array.isArray(t.supervisorReviews) ? t.supervisorReviews : []).filter(Boolean).map(function (review) {
        return review.decision === 'pending'
          ? Object.assign({}, review, { decision: 'human', note: '主管评议在页面关闭时中断，请人工处理。' })
          : review;
      }),
      aiResult: t.aiResult || null,
      approval: t.approval || null,
      errorReport: t.errorReport || null,
      schedule: normalizeSchedule(t.schedule),
      executionLogs: logs,
      createdAt: createdAt,
      updatedAt: updatedAt,
      startedAt: t.startedAt || null,
      completedAt: completedAt,
      archivedAt: archivedAt,
      deletedAt: status === STATUS.DELETED ? (t.deletedAt || updatedAt) : null,
      ...(t.outputsClearedAt ? { outputsClearedAt: t.outputsClearedAt } : {}),
      previousStatus: t.previousStatus || null,
      lastCompletedSignature: typeof t.lastCompletedSignature === 'string' ? t.lastCompletedSignature : null,
      modifiedSinceLastSuccess: Boolean(t.modifiedSinceLastSuccess),
      numberingRule: t.numberingRule === 'delivery' ? 'delivery' : 'legacy',
      cycleIndex: Number(t.cycleIndex) >= 1 ? Math.floor(Number(t.cycleIndex)) : null,
      cycleLabel: typeof t.cycleLabel === 'string' ? t.cycleLabel : '',
      cycleStartedAt: Number(t.cycleStartedAt) > 0 ? Number(t.cycleStartedAt) : null,
      spawnedFromTaskId: typeof t.spawnedFromTaskId === 'string' && t.spawnedFromTaskId ? t.spawnedFromTaskId : null,
      archivedReason: typeof t.archivedReason === 'string' ? t.archivedReason : '',
      cycleClosed: Boolean(t.cycleClosed),
      archivedFromStatus: STATUS_META[t.archivedFromStatus] ? t.archivedFromStatus : null,
      isGroup: Boolean(t.isGroup),
      groupItems: normalizeGroupItems(t.groupItems, t.id),
      groupRunId: t.isGroup ? (t.groupRunId || generateId('grun')) : '',
      groupRestartPending: Boolean(t.groupRestartPending),
      groupIndex: Number(t.groupIndex) >= 0 ? Math.floor(Number(t.groupIndex)) : 0,
      awaitingNextStep: Boolean(t.awaitingNextStep),
      // 自动工作流：一步完成后由本地服务自动执行下一步；出错、待审批或下一步需要人处理时停下
      autoWorkflow: Boolean(t.isGroup && t.autoWorkflow),
      autoWorkflowHold: Boolean(t.isGroup && t.autoWorkflowHold),
      runTitle: typeof t.runTitle === 'string' ? t.runTitle : '',
      // 星标收藏：只是用户自己的标记，不算修改任务内容
      starred: t.starred === true,
      starredAt: t.starred === true ? (Number(t.starredAt) > 0 ? Number(t.starredAt) : updatedAt) : null,
    };

    if (normalized.isGroup) {
      syncGroupStep(normalized);
      if ((status === STATUS.DONE || status === STATUS.REVIEW) && getGroupActiveItem(normalized)) {
        normalized.status = STATUS.IN_PROGRESS;
        normalized.completedAt = null;
        const latest = logs[0];
        normalized.awaitingNextStep = !latest || latest.status === 'completed' || latest.status === 'cancelled';
      }
    }

    // 兼容此前已成功完成但尚无内容签名的旧任务
    if (!normalized.lastCompletedSignature && logs.some(function (l) { return l && l.status === 'completed'; })) {
      normalized.lastCompletedSignature = buildTaskContentSignature(normalized);
      normalized.modifiedSinceLastSuccess = false;
    }

    return normalized;
  }

  function isRecurringTask(task) {
    return Boolean(task && task.schedule && task.schedule.type === 'recurring');
  }

  function sweepAutoArchive() {
    const archiveMs = getAutoArchiveMs();
    if (!archiveMs) return 0;
    const now = Date.now();
    let count = 0;
    tasks.forEach(function (t) {
      if (t.status === STATUS.DONE) {
        const doneTime = t.completedAt || t.updatedAt || t.createdAt;
        if (doneTime && (now - doneTime) > archiveMs) {
          // 周期任务的本期卡片同样按设定天数归档（下一期由独立新卡承接，不再回流待做）
          t.status = STATUS.ARCHIVED;
          t.archivedFromStatus = STATUS.DONE;
          t.archivedAt = now;
          t.updatedAt = now;
          count += 1;
        }
      }
    });
    if (count > 0) {
      writeStorage(TASKS_KEY, tasks);
    }
    return count;
  }

  function load() {
    const needPresetCleanup = !storage().getItem(PRESET_MODELS_CLEANED_KEY);

    // 1. 加载 Gemini 配置与实际拉取的模型列表（不预设假模型）
    try {
      const rawCfg = storage().getItem(GEMINI_KEY);
      const defaults = getDefaultGeminiConfig();
      if (rawCfg) {
        const parsed = JSON.parse(rawCfg);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = normalizeFetchedModels(parsed.fetchedModels);
        let enabled = Array.isArray(parsed.enabledModels) ? dedupeModelList(parsed.enabledModels) : [];

        // 一次性清理旧版本在未配 Key 时自动塞入的预设模型
        if (needPresetCleanup && !apiKey && mode !== 'proxy' && fetched.length === 0) {
          enabled = [];
        }

        geminiConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : defaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : defaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
        if (needPresetCleanup) {
          writeStorage(GEMINI_KEY, geminiConfig);
        }
      } else {
        geminiConfig = defaults;
      }
    } catch (err) {
      geminiConfig = getDefaultGeminiConfig();
    }

    // 1.5 加载 DeepSeek 配置与实际拉取的模型列表
    try {
      const rawOa = storage().getItem(OPENAI_KEY);
      const oaDefaults = getDefaultOpenAIConfig();
      if (rawOa) {
        const parsed = JSON.parse(rawOa);
        openaiConfig = Object.assign(oaDefaults, {
          mode: parsed.mode === 'proxy' ? 'proxy' : 'direct',
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? parsed.baseUrl.trim().replace(/\/+$/, '')
            : oaDefaults.baseUrl,
          proxyUrl: parsed.proxyUrl || oaDefaults.proxyUrl,
          enabledModels: dedupeModelList(parsed.enabledModels || []),
          fetchedModels: normalizeFetchedModels(parsed.fetchedModels),
        });
      } else {
        openaiConfig = oaDefaults;
      }
      if (needPresetCleanup && !openaiConfig.apiKey && openaiConfig.mode !== 'proxy') {
        openaiConfig.enabledModels = [];
      }
    } catch (err) {
      openaiConfig = getDefaultOpenAIConfig();
    }

    try {
      const rawFal = storage().getItem(FAL_KEY);
      const falDefaults = getDefaultFalConfig();
      if (rawFal) {
        const parsed = JSON.parse(rawFal);
        falConfig = Object.assign(falDefaults, {
          mode: parsed.mode === 'direct' ? 'direct' : 'proxy',
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim().replace(/^(?:Key|Bearer)\s+/i, '').trim() : '',
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? parsed.baseUrl.trim().replace(/\/+$/, '')
            : falDefaults.baseUrl,
          proxyUrl: parsed.proxyUrl || falDefaults.proxyUrl,
          enabledModels: dedupeModelList(parsed.enabledModels || []),
          fetchedModels: normalizeFetchedModels(parsed.fetchedModels),
        });
      } else {
        falConfig = falDefaults;
      }
    } catch (err) {
      falConfig = getDefaultFalConfig();
    }

    try {
      const rawDs = storage().getItem(DEEPSEEK_KEY);
      const dsDefaults = getDefaultDeepSeekConfig();
      if (rawDs) {
        const parsed = JSON.parse(rawDs);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = normalizeFetchedModels(parsed.fetchedModels);
        let enabled = Array.isArray(parsed.enabledModels) ? dedupeModelList(parsed.enabledModels) : [];

        if (needPresetCleanup && !apiKey && mode !== 'proxy' && fetched.length === 0) {
          enabled = [];
        }

        deepseekConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : dsDefaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : dsDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
        if (needPresetCleanup) {
          writeStorage(DEEPSEEK_KEY, deepseekConfig);
        }
      } else {
        deepseekConfig = dsDefaults;
      }
    } catch (err) {
      deepseekConfig = getDefaultDeepSeekConfig();
    }

    // 1.6 加载阿里云百炼（通义/万相）配置与模型列表
    try {
      const rawAli = storage().getItem(ALIYUN_KEY);
      const aliDefaults = getDefaultAliyunConfig();
      if (rawAli) {
        const parsed = JSON.parse(rawAli);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = normalizeFetchedModels(parsed.fetchedModels);
        const enabled = Array.isArray(parsed.enabledModels) ? dedupeModelList(parsed.enabledModels) : [];
        aliyunConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : aliDefaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : aliDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
      } else {
        aliyunConfig = aliDefaults;
      }
    } catch (err) {
      aliyunConfig = getDefaultAliyunConfig();
    }

    // 1.7 加载 Antigravity CLI（本机套餐额度）配置与模型列表
    try {
      const rawAgy = storage().getItem(AGY_CLI_KEY);
      const agyDefaults = getDefaultAgyCliConfig();
      if (rawAgy) {
        const parsed = JSON.parse(rawAgy);
        const fetched = normalizeFetchedModels(parsed.fetchedModels);
        const enabled = Array.isArray(parsed.enabledModels) ? dedupeModelList(parsed.enabledModels) : [];
        agyCliConfig = {
          mode: 'proxy',
          apiKey: '',
          baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '',
          proxyUrl: agyDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
      } else {
        agyCliConfig = agyDefaults;
      }
    } catch (err) {
      agyCliConfig = getDefaultAgyCliConfig();
    }

    if (needPresetCleanup) {
      try {
        storage().setItem(PRESET_MODELS_CLEANED_KEY, '1');
      } catch (e) {
        // ignore
      }
    }

    // 2. 加载任务类别
    try {
      const rawCategories = storage().getItem(CATEGORIES_KEY);
      if (rawCategories === null) {
        categories = createSeedCategories();
        writeStorage(CATEGORIES_KEY, categories);
      } else {
        const parsed = JSON.parse(rawCategories);
        categories = Array.isArray(parsed) ? parsed : createSeedCategories();
      }
    } catch (err) {
      categories = createSeedCategories();
    }
    ensureBuiltinCategories();

    // 2.8 加载永久员工编号注册表（0000~9999，删除与改名均永久保留不复用）
    try {
      const rawReg = storage().getItem(MEMBER_ID_REGISTRY_KEY);
      const parsedReg = rawReg ? JSON.parse(rawReg) : null;
      if (parsedReg && typeof parsedReg === 'object' && !Array.isArray(parsedReg)) {
        memberIdRegistry = {
          nextId: Math.max(0, parseInt(parsedReg.nextId, 10) || 0),
          records: (parsedReg.records && typeof parsedReg.records === 'object' && !Array.isArray(parsedReg.records))
            ? parsedReg.records
            : {},
        };
      } else {
        memberIdRegistry = { nextId: 0, records: {} };
      }
    } catch (err) {
      memberIdRegistry = { nextId: 0, records: {} };
    }

    // 3. 加载人员档案
    try {
      const rawMembers = storage().getItem(MEMBERS_KEY);
      if (rawMembers === null) {
        members = createSeedMembers();
        writeStorage(MEMBERS_KEY, members);
      } else {
        const parsed = JSON.parse(rawMembers);
        members = Array.isArray(parsed)
          ? parsed.map(function (m) { return normalizeMember(m); })
          : createSeedMembers();
        writeStorage(MEMBERS_KEY, members);
      }
    } catch (err) {
      members = createSeedMembers();
    }
    ensureMemberEmployeeIds();

    // 3.1 加载人员分类；没有排序号的人员按现有顺序补上
    try {
      const rawGroups = storage().getItem(MEMBER_GROUPS_KEY);
      const parsedGroups = rawGroups ? JSON.parse(rawGroups) : [];
      memberGroups = Array.isArray(parsedGroups) ? parsedGroups.map(normalizeMemberGroup).filter(Boolean) : [];
    } catch (err) {
      memberGroups = [];
    }
    let memberOrderFilled = false;
    members.forEach(function (m, i) {
      if (!Number.isFinite(m.sortOrder)) {
        m.sortOrder = i;
        memberOrderFilled = true;
      }
    });
    if (memberOrderFilled) writeStorage(MEMBERS_KEY, members);

    // 3.6 加载任务模板库
    try {
      const rawTemplates = storage().getItem(TASK_TEMPLATES_KEY);
      const parsedTpls = rawTemplates ? JSON.parse(rawTemplates) : [];
      taskTemplates = Array.isArray(parsedTpls)
        ? parsedTpls.map(function (tpl) { return normalizeTaskTemplate(tpl); }).filter(Boolean)
        : [];
    } catch (err) {
      taskTemplates = [];
    }

    // 3.5 加载员工产出目录索引
    try {
      const rawOutputs = storage().getItem(MEMBER_OUTPUTS_KEY);
      const parsedOutputs = rawOutputs ? JSON.parse(rawOutputs) : {};
      memberOutputs = parsedOutputs && typeof parsedOutputs === 'object' && !Array.isArray(parsedOutputs)
        ? parsedOutputs
        : {};
    } catch (err) {
      memberOutputs = {};
    }

    // 3.8 加载任务永久编号注册表
    try {
      const rawCodeReg = storage().getItem(TASK_CODE_REGISTRY_KEY);
      const parsedCodeReg = rawCodeReg ? JSON.parse(rawCodeReg) : null;
      if (parsedCodeReg && typeof parsedCodeReg === 'object' && !Array.isArray(parsedCodeReg)) {
        taskCodeRegistry = {
          dailySeq: (parsedCodeReg.dailySeq && typeof parsedCodeReg.dailySeq === 'object') ? parsedCodeReg.dailySeq : {},
          subSeq: (parsedCodeReg.subSeq && typeof parsedCodeReg.subSeq === 'object') ? parsedCodeReg.subSeq : {},
          usedCodes: (parsedCodeReg.usedCodes && typeof parsedCodeReg.usedCodes === 'object') ? parsedCodeReg.usedCodes : {},
        };
      } else {
        taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
      }
    } catch (err) {
      taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }

    // 4. 加载任务列表
    try {
      const rawTasks = storage().getItem(TASKS_KEY);
      if (rawTasks === null) {
        tasks = createSeedTasks();
        writeStorage(TASKS_KEY, tasks);
      } else {
        const parsed = JSON.parse(rawTasks);
        tasks = Array.isArray(parsed)
          ? parsed.map(function (t) { return normalizeTask(t); })
          : createSeedTasks();
        let mutated = false;

        // 一次性清除旧版本预置的演示任务卡片（不影响用户自行新建的任务）
        if (!storage().getItem(SEED_CLEANED_KEY)) {
          const before = tasks.length;
          tasks = tasks.filter(function (t) {
            return LEGACY_SEED_TITLES.indexOf(t.title) === -1;
          });
          if (tasks.length !== before) {
            mutated = true;
          }
          try {
            storage().setItem(SEED_CLEANED_KEY, '1');
          } catch (e) {
            // ignore
          }
        }

        // 页面重新打开时，仅将无后台 jobId 的旧直连中断日志标记为失败；
        // 携带 jobId 的后台任务仍由 server.py 独立执行，交由前端启动轮询对账同步状态
        const now = Date.now();
        tasks.forEach(function (t) {
          t.executionLogs.forEach(function (log) {
            if (log.status === 'running' && log.executorType === 'ai' && !log.jobId && !log.backendSubmissionAt) {
              log.status = 'failed';
              log.endedAt = now;
              log.durationMs = Math.max(0, now - (log.startedAt || now));
              log.error = '页面刷新或关闭导致本次前端直连请求中断，请启动本地后台服务（start.bat）后重新执行';
              mutated = true;
            }
          });

          // 兜底补齐：进行中任务若最新一条执行记录为 failed 且尚无报错单，自动生成 open 报错单以便卡片与首页仪表盘展示
          const latestLog = Array.isArray(t.executionLogs) && t.executionLogs.length > 0 ? t.executionLogs[0] : null;
          if (t.status === STATUS.IN_PROGRESS && latestLog && latestLog.status === 'failed' && !t.errorReport) {
            const isRejected = t.approval && t.approval.status === 'rejected';
            if (!isRejected) {
              t.errorReport = {
                id: generateId('err'),
                status: 'open',
                title: latestLog.error && latestLog.error.indexOf('中断') !== -1 ? '任务执行中断' : '任务执行失败',
                reason: latestLog.error || latestLog.summary || '本次执行未能完成，请查看执行日志',
                humanAction: '请检查报错原因或在下方补充修改指引后点击「按说明重新执行」，或点击「标记已人工接手」。',
                source: 'runtime',
                reporterName: latestLog.executorName || 'AI 员工',
                reporterRole: latestLog.executorRole || '',
                model: latestLog.model || '',
                reportedAt: latestLog.endedAt || t.updatedAt || now,
                resolvedAt: null,
                resolutionNote: '',
              };
              mutated = true;
            }
          }
        });
        if (mutated) {
          writeStorage(TASKS_KEY, tasks);
        }
      }
    } catch (err) {
      tasks = createSeedTasks();
    }

    // 为历史旧任务补齐永久任务编号并登记注册表
    ensureTaskCodes();

    // 检查并将已完成超过设定天数的任务自动归档至「历史任务」
    sweepAutoArchive();

    // 启动自愈：修复此前因多主管多层派活导致「子任务全完成但父任务仍卡在进行中」的僵尸状态
    [tasks, taskTemplates].forEach(function (records, index) {
      let changed = false;
      records.forEach(function (record) {
        if ((record.inputs || []).length || !record.sourceFile) return;
        const inputs = Workbench.taskInputs.migrateExact(record, tasks);
        if (inputs.length) {
          record.inputs = inputs;
          changed = true;
        }
      });
      if (changed) writeStorage(index ? TASK_TEMPLATES_KEY : TASKS_KEY, records);
    });
    reconcileAwaitingParentTasks();
    if (Workbench.stateSync && Workbench.stateSync.ready) {
      Workbench.stateSync.bindTasks(function () { return tasks; });
    }

    // 一次性向「待做事项」注入 1 条报错测试任务（供验证报错提醒流程，删除后不会再出现）
    try {
      if (!storage().getItem(ERROR_TEST_INJECTED_KEY)) {
        const aiTarget =
          members.find(function (m) { return m.type === 'ai' && m.permissionLevel === 'full_in_sandbox'; }) ||
          members.find(function (m) { return m.type === 'ai'; }) ||
          null;
        const testCat = categories.find(function (c) { return c.id === 'cat_research'; }) || categories[0] || null;
        const nowTs = Date.now();
        tasks.unshift({
          id: generateId('task'),
          title: '【报错测试】提取加密财务接口数据并核对本月报销底稿',
          note:
            '请访问内部接口 https://finance.invalid.example/api/v2/reimbursements 获取 2026 年 12 月真实报销明细，' +
            '并核对《2026年12月高管审批底稿.xlsx》中的金额差异生成核对报告。\n' +
            '要求：必须使用真实拉取到的数据与真实底稿内容，严禁虚构数字或使用占位数据；若接口无法访问或找不到底稿文件，请立即触发报错说明缺口并提示我如何处理。',
          status: STATUS.TODO,
          priority: 'normal',
          categoryId: testCat ? testCat.id : null,
          assigneeId: aiTarget ? aiTarget.id : null,
          aiResult: null,
          approval: null,
          errorReport: null,
          executionLogs: [],
          createdAt: nowTs,
          updatedAt: nowTs,
          startedAt: null,
          archivedAt: null,
        });
        writeStorage(TASKS_KEY, tasks);
        storage().setItem(ERROR_TEST_INJECTED_KEY, '1');
      }
    } catch (err) {
      // ignore
    }
  }

  function saveSnapshot() {
    lastSnapshot = {
      tasks: cloneList(tasks),
      taskTemplates: cloneList(taskTemplates),
      members: cloneList(members),
      categories: cloneList(categories),
    };
  }

  // -------------------- 任务模板 CRUD --------------------

  function normalizeTemplateSchedule(raw) {
    const s = normalizeSchedule(raw);
    if (!s) return null;
    if (s.type === 'once') {
      return { type: 'once', runAt: s.runAt, lastTriggeredAt: null };
    }
    if (s.type === 'recurring') {
      return {
        type: 'recurring',
        frequency: s.frequency,
        weekday: s.weekday,
        dayOfMonth: s.dayOfMonth,
        hour: s.hour,
        minute: s.minute,
        configuredAt: null,
        lastTriggeredSlot: '',
        lastTriggeredAt: null,
      };
    }
    return null;
  }

  function normalizeTaskTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    const name = String(raw.name || title || '').trim();
    if (!name && !title) return null;
    const createdAt = Number(raw.createdAt) || Date.now();
    const promptTemplateFile = normalizePromptTemplateFile(raw.promptTemplateFile);
    const noteMode = normalizeNoteMode(raw.noteMode, promptTemplateFile);
    return {
      id: raw.id || generateId('tpl'),
      name: name || title,
      title: title || name,
      note: String(raw.note || '').trim(),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      taskLevel: raw.taskLevel === 'sub' ? 'sub' : 'main',
      parentTaskId: typeof raw.parentTaskId === 'string' && raw.parentTaskId.trim() ? raw.parentTaskId.trim() : null,
      priority: PRIORITY_META[raw.priority] ? raw.priority : 'normal',
      categoryId: typeof raw.categoryId === 'string' && raw.categoryId.trim() ? raw.categoryId.trim() : null,
      audioOutputMode: normalizeAudioOutputMode(raw.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(raw.deliveryContract),
      remotionMode: normalizeRemotionMode(raw.remotionMode),
      assigneeId: typeof raw.assigneeId === 'string' && raw.assigneeId.trim() ? raw.assigneeId.trim() : null,
      sourceTaskId: typeof raw.sourceTaskId === 'string' && raw.sourceTaskId.trim() ? raw.sourceTaskId.trim() : null,
      sourceFile: typeof raw.sourceFile === 'string' ? raw.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(raw.inputs),
      videoPromptAssets: normalizeVideoPromptAssets(raw.videoPromptAssets),
      schedule: normalizeTemplateSchedule(raw.schedule),
      createdAt: createdAt,
      updatedAt: Number(raw.updatedAt) || createdAt,
    };
  }

  function getTaskTemplates() {
    return cloneList(taskTemplates);
  }

  function getTaskTemplateById(id) {
    const found = taskTemplates.find(function (tpl) { return tpl.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createTaskTemplate(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const now = Date.now();
    const tpl = normalizeTaskTemplate(Object.assign({}, payload, {
      id: generateId('tpl'),
      createdAt: now,
      updatedAt: now,
    }));
    if (!tpl) return null;
    saveSnapshot();
    taskTemplates.unshift(tpl);
    writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    return JSON.parse(JSON.stringify(tpl));
  }

  function createTaskTemplateFromTask(taskId, customName) {
    const task = tasks.find(function (t) { return t.id === taskId; });
    if (!task) return null;
    const name = String(customName || '').trim() || task.title;
    return createTaskTemplate({
      name: name,
      title: task.title,
      note: task.note || '',
      noteMode: normalizeNoteMode(task.noteMode, task.promptTemplateFile),
      promptTemplateFile: normalizeNoteMode(task.noteMode, task.promptTemplateFile) === 'template'
        ? normalizePromptTemplateFile(task.promptTemplateFile) : '',
      taskLevel: task.taskLevel === 'sub' ? 'sub' : 'main',
      parentTaskId: task.parentTaskId || null,
      priority: task.priority,
      categoryId: task.categoryId || null,
      audioOutputMode: normalizeAudioOutputMode(task.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(task.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(task.deliveryContract),
      remotionMode: normalizeRemotionMode(task.remotionMode),
      assigneeId: task.assigneeId || null,
      sourceTaskId: task.sourceTaskId || null,
      sourceFile: task.sourceFile || '',
      inputs: task.inputs,
      videoPromptAssets: Array.isArray(task.videoPromptAssets) ? task.videoPromptAssets : [],
      schedule: task.schedule || null,
    });
  }

  function updateTaskTemplate(id, payload) {
    const idx = taskTemplates.findIndex(function (tpl) { return tpl.id === id; });
    if (idx === -1 || !payload || typeof payload !== 'object') return null;
    const prev = taskTemplates[idx];
    const now = Date.now();
    const updated = normalizeTaskTemplate(Object.assign({}, prev, payload, {
      id: prev.id,
      createdAt: prev.createdAt,
      updatedAt: now,
    }));
    if (!updated) return null;
    saveSnapshot();
    taskTemplates[idx] = updated;
    writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    return JSON.parse(JSON.stringify(updated));
  }

  function deleteTaskTemplate(id) {
    const idx = taskTemplates.findIndex(function (tpl) { return tpl.id === id; });
    if (idx === -1) return null;
    saveSnapshot();
    const removed = taskTemplates.splice(idx, 1)[0];
    writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    return JSON.parse(JSON.stringify(removed));
  }

  // -------------------- 任务 CRUD --------------------

  function getTasks() {
    return cloneList(tasks);
  }

  function getTaskById(id) {
    const found = tasks.find(function (t) { return t.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function resolveAssigneeId(assigneeId) {
    return members.some(function (m) { return m.id === assigneeId; }) ? assigneeId : null;
  }

  function resolveCategoryId(categoryId) {
    if (!categoryId) return null;
    const exists = categories.some(function (c) { return c.id === categoryId; });
    return exists ? categoryId : null;
  }

  function normalizeGroupItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const groupRefs = Array.isArray(raw.groupRefs)
      ? Array.from(new Set(raw.groupRefs.filter(function (id) { return typeof id === 'string' && id; }))) : [];
    const promptTemplateFile = normalizePromptTemplateFile(raw.promptTemplateFile);
    const noteMode = normalizeNoteMode(raw.noteMode, promptTemplateFile);
    return {
      id: raw.id || generateId('gitem'),
      title: title,
      note: String(raw.note || ''),
      noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      priority: PRIORITY_META[raw.priority] ? raw.priority : 'normal',
      categoryId: raw.categoryId || null,
      assigneeId: raw.assigneeId || null,
      inputs: Workbench.taskInputs.normalize(raw.inputs),
      videoPromptAssets: normalizeVideoPromptAssets(raw.videoPromptAssets),
      audioOutputMode: normalizeAudioOutputMode(raw.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(raw.deliveryContract),
      remotionMode: normalizeRemotionMode(raw.remotionMode),
      status: raw.status === 'done' ? 'done' : (raw.status === 'failed' ? 'failed' : 'pending'),
      logId: raw.logId || null,
      // 预先声明要引用组内哪些前序步骤的产出（存步骤 id）
      groupRefMode: ['none', 'previous', 'selected'].includes(raw.groupRefMode)
        ? raw.groupRefMode : (groupRefs.length ? 'selected' : 'previous'),
      groupRefs: groupRefs,
      // 本步完成时的交付快照：后续步骤引用它时不依赖执行日志
      delivery: (raw.delivery && typeof raw.delivery === 'object') ? {
        workspaceDir: String(raw.delivery.workspaceDir || ''),
        folderName: String(raw.delivery.folderName || ''),
        files: Array.isArray(raw.delivery.files)
          ? raw.delivery.files.filter(function (p) { return typeof p === 'string'; })
          : [],
        fileGroups: raw.delivery.fileGroups || {},
      } : null,
      // 「从断点重新执行」时没勾选、原样保留的已完成步骤；staleFrom 是它引用到的、这次会更新的步骤
      kept: (raw.status === 'done' && raw.kept && typeof raw.kept === 'object') ? {
        at: Number(raw.kept.at) || 0,
        staleFrom: Array.isArray(raw.kept.staleFrom)
          ? raw.kept.staleFrom.filter(function (id) { return typeof id === 'string' && id; }) : [],
      } : null,
    };
  }

  function normalizeGroupItems(raw, taskId) {
    return (Array.isArray(raw) ? raw : []).map(normalizeGroupItem).filter(Boolean).map(function (item) {
      // Older groups saved the generated relay alongside hand-picked inputs.
      item.inputs = item.inputs.filter(function (ref) { return !taskId || ref.taskId !== taskId; });
      return item;
    });
  }

  function groupRefIds(items, index) {
    const item = items[index];
    if (item.groupRefMode === 'none') return [];
    if (item.groupRefMode === 'previous') return index > 0 ? [items[index - 1].id] : [];
    if (!item.groupRefs.length) throw new Error('步骤「' + item.title + '」请选择要引用的前序步骤。');
    item.groupRefs.forEach(function (id) {
      const source = items.findIndex(function (step) { return step.id === id; });
      if (source < 0) throw new Error('步骤「' + item.title + '」引用的来源已移除，请重新选择。');
      if (source >= index) throw new Error('步骤「' + item.title + '」只能引用前序步骤，请调整顺序或引用。');
    });
    return item.groupRefs;
  }

  function validateGroupItems(items) {
    if (!items.length) throw new Error('请至少添加一个组内步骤。');
    if (new Set(items.map(function (item) { return item.id; })).size !== items.length) {
      throw new Error('模板包含重复步骤，请重新保存模板。');
    }
    items.forEach(function (item, index) { groupRefIds(items, index); });
  }

  function groupStepFields(item) {
    const promptTemplateFile = normalizePromptTemplateFile(item.promptTemplateFile);
    const noteMode = normalizeNoteMode(item.noteMode, promptTemplateFile);
    return {
      runTitle: item.title, note: item.note, noteMode: noteMode,
      promptTemplateFile: noteMode === 'template' ? promptTemplateFile : '',
      priority: item.priority, categoryId: item.categoryId,
      audioOutputMode: item.audioOutputMode, remotionMode: item.remotionMode, reasoningEffort: item.reasoningEffort,
      deliveryContract: normalizeDeliveryContract(item.deliveryContract),
      assigneeId: item.assigneeId, videoPromptAssets: item.videoPromptAssets,
      inputs: item.inputs, sourceTaskId: null, sourceFile: '',
    };
  }

  function syncGroupStep(task) {
    const item = getGroupActiveItem(task);
    task.groupIndex = item ? task.groupItems.indexOf(item) : task.groupItems.length;
    const display = item || task.groupItems[task.groupItems.length - 1];
    if (display) Object.assign(task, groupStepFields(display));
  }

  // 新建任务组：一张组卡承载有先后顺序的多个步骤，逐步手动推进
  function createTaskGroup(payload) {
    const title = String((payload && payload.title) || '').trim();
    if (!title) return null;
    const items = normalizeGroupItems(payload && payload.items).map(resetGroupItem);
    validateGroupItems(items);
    const now = Date.now();
    const alloc = allocateTaskCode({
      taskLevel: 'group', parentTaskId: null, assigneeId: null, publisherId: null, createdAt: now,
    });
    const first = items[0] || null;
    const task = {
      id: generateId('task'),
      taskCode: alloc.taskCode,
      taskLevel: 'group',
      subIndex: alloc.subIndex,
      numberingRule: 'delivery',
      isGroup: true,
      groupItems: items,
      groupIndex: 0,
      groupRunId: generateId('grun'),
      awaitingNextStep: false,
      autoWorkflow: Boolean(payload && payload.autoWorkflow),
      autoWorkflowHold: false,
      runTitle: first ? first.title : '',
      title: title,
      note: '',
      noteMode: first ? normalizeNoteMode(first.noteMode, first.promptTemplateFile) : 'manual',
      promptTemplateFile: first && normalizeNoteMode(first.noteMode, first.promptTemplateFile) === 'template'
        ? normalizePromptTemplateFile(first.promptTemplateFile) : '',
      status: STATUS.TODO,
      priority: first ? first.priority : 'normal',
      categoryId: first ? first.categoryId : null,
      audioOutputMode: 'separate',
      reasoningEffort: first ? first.reasoningEffort : '',
      deliveryContract: first ? normalizeDeliveryContract(first.deliveryContract) : null,
      remotionMode: first ? first.remotionMode : '',
      assigneeId: first ? first.assigneeId : null,
      sourceTaskId: null,
      sourceFile: '',
      inputs: first ? first.inputs : [],
      videoPromptAssets: first ? first.videoPromptAssets : [],
      publisherType: 'human',
      publisherId: null,
      publisherName: '我',
      parentTaskId: null,
      awaitingSubtasks: false,
      subtaskEvents: [],
      publishedFromKey: null,
      aiResult: null,
      approval: null,
      errorReport: null,
      schedule: null,
      executionLogs: [],
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
      previousStatus: null,
      lastCompletedSignature: null,
      modifiedSinceLastSuccess: false,
    };
    syncGroupStep(task);
    saveSnapshot();
    tasks.unshift(task);
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(task));
  }

  function getGroupActiveItem(task) {
    if (!task || !task.isGroup) return null;
    return (task.groupItems || []).find(function (item) { return item.status !== 'done'; }) || null;
  }

  function resetGroupItem(item) {
    return Object.assign({}, item, { status: 'pending', logId: null, delivery: null, kept: null });
  }

  function resetTaskGroup(taskId) {
    const target = tasks.find(function (task) { return task.id === taskId && task.isGroup; });
    if (!target || !target.executionLogs.length || target.executionLogs[0].status === 'running' ||
        (target.approval && target.approval.status === 'pending')) return null;
    saveSnapshot();
    target.groupItems = target.groupItems.map(resetGroupItem);
    target.groupRunId = generateId('grun');
    target.groupRestartPending = true;
    target.status = STATUS.TODO;
    target.startedAt = null;
    target.completedAt = null;
    target.archivedAt = null;
    target.approval = null;
    target.errorReport = null;
    target.aiResult = null;
    target.awaitingNextStep = false;
    target.updatedAt = Date.now();
    syncGroupStep(target);
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // -------------------- 任务组模板 --------------------

  const GROUP_TEMPLATES_KEY = 'workbench_group_templates_v1';
  const MEMOS_KEY = 'workbench_memos_v1';
  const MEMO_MAX_CHARS = 100000;
  const PROJECTS_KEY = 'workbench_projects_v1';
  const PROJECT_NAME_MAX = 60;

  // -------------------- 项目库目录清单 --------------------
  // 只保存项目名称与本机目录路径，不在用户的项目目录里写任何 json 或记录文件。
  function normalizeProjectPathKey(rawPath) {
    return String(rawPath || '').trim().replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  }

  function normalizeProject(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
    const path = typeof raw.path === 'string' ? raw.path.trim() : '';
    if (!id || !path) return null;
    const fallbackName = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '未命名项目';
    const name = String(raw.name || fallbackName).trim().slice(0, PROJECT_NAME_MAX) || fallbackName;
    return {
      id: id,
      name: name,
      path: path,
      createdAt: Number(raw.createdAt) || Date.now(),
    };
  }

  function getProjects() {
    try {
      const raw = storage().getItem(PROJECTS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return (Array.isArray(list) ? list : []).map(normalizeProject).filter(Boolean);
    } catch (err) {
      return [];
    }
  }

  function upsertProject(name, path) {
    const cleanPath = String(path || '').trim();
    if (!cleanPath) return null;
    const fallbackName = cleanPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '未命名项目';
    const cleanName = String(name || fallbackName).trim().slice(0, PROJECT_NAME_MAX) || fallbackName;
    const key = normalizeProjectPathKey(cleanPath);
    const list = getProjects();
    const existing = list.find(function (item) { return normalizeProjectPathKey(item.path) === key; });
    if (existing) {
      existing.name = cleanName;
      existing.path = cleanPath;
      writeStorage(PROJECTS_KEY, list);
      return Object.assign({}, existing);
    }
    const created = {
      id: generateId('proj'),
      name: cleanName,
      path: cleanPath,
      createdAt: Date.now(),
    };
    list.unshift(created);
    writeStorage(PROJECTS_KEY, list);
    return Object.assign({}, created);
  }

  function renameProject(id, name) {
    const cleanName = String(name || '').trim().slice(0, PROJECT_NAME_MAX);
    if (!cleanName) return null;
    const list = getProjects();
    const target = list.find(function (item) { return item.id === id; });
    if (!target) return null;
    target.name = cleanName;
    writeStorage(PROJECTS_KEY, list);
    return Object.assign({}, target);
  }

  function removeProject(id) {
    const list = getProjects();
    const index = list.findIndex(function (item) { return item.id === id; });
    if (index < 0) return null;
    const removed = list.splice(index, 1)[0];
    writeStorage(PROJECTS_KEY, list);
    return removed;
  }

  // -------------------- 简单备忘录 --------------------
  // 每条备忘录是一段纯文本；列表顺序就是数组顺序，新建的放最上面。
  function normalizeMemo(raw) {
    const createdAt = Number(raw.createdAt) || Date.now();
    return {
      id: raw.id,
      content: String(raw.content || '').slice(0, MEMO_MAX_CHARS),
      createdAt: createdAt,
      updatedAt: Number(raw.updatedAt) || createdAt,
    };
  }

  function readMemos() {
    try {
      const raw = storage().getItem(MEMOS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return (Array.isArray(list) ? list : [])
        .filter(function (m) { return m && typeof m.id === 'string' && m.id; })
        .map(normalizeMemo);
    } catch (err) {
      return [];
    }
  }

  function getMemos() {
    return readMemos();
  }

  // 列表里显示的标题：正文第一行非空文字
  function memoTitle(memo) {
    const line = String((memo && memo.content) || '').split(/\r?\n/).find(function (l) { return l.trim(); });
    return line ? line.trim().slice(0, 60) : '';
  }

  function createMemo() {
    const list = readMemos();
    const now = Date.now();
    const memo = { id: generateId('memo'), content: '', createdAt: now, updatedAt: now };
    list.unshift(memo);
    writeStorage(MEMOS_KEY, list);
    return Object.assign({}, memo);
  }

  function updateMemoContent(id, content) {
    const list = readMemos();
    const memo = list.find(function (m) { return m.id === id; });
    if (!memo) return null;
    const text = String(content || '').slice(0, MEMO_MAX_CHARS);
    if (memo.content === text) return Object.assign({}, memo);
    memo.content = text;
    memo.updatedAt = Date.now();
    writeStorage(MEMOS_KEY, list);
    return Object.assign({}, memo);
  }

  // 删除可撤销：快照里记下删除前的备忘录列表，只有这次删除的撤销才会恢复它
  function deleteMemo(id) {
    const list = readMemos();
    const index = list.findIndex(function (m) { return m.id === id; });
    if (index < 0) return null;
    saveSnapshot();
    lastSnapshot.memos = cloneList(list);
    const removed = list.splice(index, 1)[0];
    writeStorage(MEMOS_KEY, list);
    return removed;
  }

  // 拖拽换序：把 id 这条挪到 toIndex（按挪走之后的列表算）
  function moveMemo(id, toIndex) {
    const list = readMemos();
    const from = list.findIndex(function (m) { return m.id === id; });
    if (from < 0) return false;
    const memo = list.splice(from, 1)[0];
    const target = Math.max(0, Math.min(list.length, Number(toIndex) || 0));
    list.splice(target, 0, memo);
    if (target === from) return false;
    writeStorage(MEMOS_KEY, list);
    return true;
  }

  function normalizeGroupTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || raw.title || '').trim();
    if (!name) return null;
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .map(function (item) {
        if (!item) return null;
        return normalizeGroupItem(Object.assign({}, item, {
          // 模板只保留"怎么配"，不保留"跑到哪了"
          status: 'pending',
          logId: null,
          delivery: null,
          // 输入文件引用指向的是原任务那一次的目录，套到新组里会悬空；模板也不记「需要什么素材」，套用后按需重新挂
          inputs: [],
        }));
      })
      .filter(Boolean);
    return {
      id: raw.id || generateId('gtpl'),
      name: name,
      items: items,
      autoWorkflow: Boolean(raw.autoWorkflow),
      createdAt: Number(raw.createdAt) || Date.now(),
    };
  }

  function getGroupTemplates() {    try {
      const raw = JSON.parse(storage().getItem(GROUP_TEMPLATES_KEY) || '[]');
      return (Array.isArray(raw) ? raw : []).map(normalizeGroupTemplate).filter(Boolean);
    } catch (err) {
      return [];
    }
  }

  function saveGroupTemplate(payload, templateId) {
    const list = getGroupTemplates();
    const index = templateId ? list.findIndex(function (tpl) { return tpl.id === templateId; }) : -1;
    if (templateId && index < 0) return null;
    const previous = list[index];
    const tpl = normalizeGroupTemplate(Object.assign({}, payload, {
      id: previous ? previous.id : null,
      createdAt: previous ? previous.createdAt : null,
      // 没传开关（比如从旧入口另存）时沿用模板原来的设置
      autoWorkflow: typeof (payload && payload.autoWorkflow) === 'boolean'
        ? payload.autoWorkflow : Boolean(previous && previous.autoWorkflow),
      items: normalizeGroupItems(payload && payload.items, payload && payload.taskId),
    }));
    if (!tpl) return null;
    validateGroupItems(tpl.items);
    if (previous) list[index] = tpl;
    else list.unshift(tpl);
    writeStorage(GROUP_TEMPLATES_KEY, list);
    return tpl;
  }

  // 用模板生成一组全新的步骤：id 重新编号，组内引用按「旧 id → 新 id」重映射
  function materializeGroupTemplate(template) {
    const tpl = normalizeGroupTemplate(template);
    if (!tpl) return null;
    const idMap = new Map();
    tpl.items.forEach(function (item) {
      idMap.set(item.id, generateId('gitem'));
    });
    const items = tpl.items.map(function (item) {
      return Object.assign({}, item, {
        id: idMap.get(item.id),
        groupRefs: (item.groupRefs || [])
          .map(function (refId) { return idMap.get(refId) || refId; }),
        status: 'pending',
        logId: null,
        delivery: null,
        inputs: [],
      });
    });
    return { title: tpl.name, items: items, autoWorkflow: tpl.autoWorkflow };
  }

  function deleteGroupTemplate(id) {
    const list = getGroupTemplates();
    const index = list.findIndex(function (tpl) { return tpl.id === id; });
    if (index < 0) return null;
    list.splice(index, 1);
    writeStorage(GROUP_TEMPLATES_KEY, list);
    return id;
  }

  function updateTaskGroup(taskId, payload) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.isGroup) return null;
    const title = String((payload && payload.title) || '').trim();
    if (!title) return null;
    const items = normalizeGroupItems(payload && payload.items, taskId);
    const savedItems = normalizeGroupItems(target.groupItems, taskId);
    const changed = JSON.stringify(items) !== JSON.stringify(savedItems);
    if (changed) {
      if ((target.executionLogs[0] && target.executionLogs[0].status === 'running') ||
          (target.approval && target.approval.status === 'pending')) {
        throw new Error('任务组正在执行或等待审批，请处理当前步骤后再修改。');
      }
      savedItems.forEach(function (item, i) {
        if (item.status === 'done' && JSON.stringify(items[i]) !== JSON.stringify(item)) {
          throw new Error('已完成的步骤不能改动或调整顺序。');
        }
      });
      if (!getGroupActiveItem(target)) throw new Error('这组已完成，可以从模板新建另一组。');
      validateGroupItems(items);
    }
    saveSnapshot();
    target.title = title;
    target.groupItems = items;
    if (typeof (payload && payload.autoWorkflow) === 'boolean') setAutoWorkflowFlag(target, payload.autoWorkflow);
    syncGroupStep(target);
    target.updatedAt = Date.now();
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function setAutoWorkflowFlag(target, on) {
    if (Boolean(target.autoWorkflow) === Boolean(on)) return;
    target.autoWorkflow = Boolean(on);
    // 刚打开时如果正停在「待继续」，由本地服务接着跑；关掉就回到手动推进
    target.autoWorkflowHold = false;
  }

  // 任务详情里单独切换工作流模式（不改步骤）
  function setTaskGroupAutoWorkflow(taskId, on) {
    const target = tasks.find(function (t) { return t.id === taskId && t.isGroup; });
    if (!target) return null;
    if (Boolean(target.autoWorkflow) !== Boolean(on)) {
      saveSnapshot();
      setAutoWorkflowFlag(target, on);
      target.updatedAt = Date.now();
      writeStorage(TASKS_KEY, tasks);
    }
    return JSON.parse(JSON.stringify(target));
  }

  // 自动工作流为什么在这一步停下：返回空字符串表示可以自动执行下一步
  function autoWorkflowBlocker(task) {
    if (!task || !task.isGroup || !task.autoWorkflow) return '未开启自动工作流';
    if (task.autoWorkflowHold) return '已从断点重排步骤，请手动继续';
    const latest = (task.executionLogs || [])[0];
    if (task.status === STATUS.IN_PROGRESS && latest && latest.status === 'cancelled' && latest.cancelledBy === 'manual_stop') {
      return '当前步骤已手动切断，请手动重试后再继续';
    }
    if (task.status !== STATUS.IN_PROGRESS || !task.awaitingNextStep) return '当前不在「待继续」';
    if (task.approval && task.approval.status === 'pending') return '等待审批';
    if (task.errorReport && task.errorReport.status === 'open') return '有未处理的报错';
    if (!latest || latest.status !== 'completed') return '上一步没有成功完成';
    if (latest.groupRunId && latest.groupRunId !== task.groupRunId) return '上一步不属于本轮';
    const finished = (task.groupItems || []).find(function (item) { return item.id === latest.groupStepId; });
    if (!finished || finished.status !== 'done') return '上一步没有成功完成';
    const next = getGroupActiveItem(task);
    if (!next) return '全部步骤已完成';
    const member = next.assigneeId ? getMemberById(next.assigneeId) : null;
    if (!member) return '下一步还没有指派执行人';
    if (member.type !== 'ai') return '下一步由「' + member.name + '」人工处理';
    if (String(member.permissionLevel || 'ask_important') === 'ask_all') {
      return '下一步员工「' + member.name + '」的权限是「向我申请」，需要你确认后执行';
    }
    return '';
  }

  // 把「预先声明的前序步骤」解析成实际交付文件（步骤跑完才知道目录与文件名）
  function buildGroupRefInputs(task, item) {
    const items = Array.isArray(task.groupItems) ? task.groupItems : [];
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const refs = [];
    const index = items.findIndex(function (step) { return step.id === item.id; });
    if (index < 0) throw new Error('找不到本次执行的步骤。');
    const refIds = groupRefIds(items, index);
    refIds.forEach(function (stepId) {
      const step = items.find(function (s) { return s.id === stepId; });
      const log = logs.find(function (entry) {
        return entry.id === step.logId && entry.status === 'completed' &&
          (!entry.groupRunId || entry.groupRunId === task.groupRunId);
      });
      const delivery = step.delivery || log;
      const files = delivery && Array.isArray(delivery.files) ? delivery.files : [];
      const countBefore = refs.length;
      if (step.status !== 'done' || !delivery || !delivery.workspaceDir || !delivery.folderName) {
        throw new Error('步骤「' + item.title + '」需要「' + step.title + '」本轮的已交付文件。');
      }
      files.forEach(function (path) {
        if (typeof path !== 'string' || path.indexOf('结果展示/') !== 0) return;
        if (!Workbench.taskInputs.fileType(path)) return;
        refs.push({
          kind: 'task_file',
          taskId: task.id,
          workspaceDir: delivery.workspaceDir,
          folderName: delivery.folderName,
          relativePath: path,
          group: (delivery.fileGroups && delivery.fileGroups[path]) || '',
        });
      });
      if (refs.length === countBefore) throw new Error('步骤「' + step.title + '」没有可引用的本轮交付文件。');
    });
    return refs;
  }

  // 这一步会不会收到组内前序步骤的交付（接力）
  function groupStepRelays(items, index) {
    const item = items[index];
    if (!item || item.groupRefMode === 'none') return false;
    if (item.groupRefMode === 'previous') return index > 0;
    return Array.isArray(item.groupRefs) && item.groupRefs.length > 0;
  }

  function prepareGroupExecution(task) {
    const item = getGroupActiveItem(task);
    if (!item) throw new Error('任务组没有待执行的步骤。');
    const relayRefs = buildGroupRefInputs(task, item);
    const projected = groupStepFields(item);
    projected.inputs = Workbench.taskInputs.normalize(item.inputs.concat(relayRefs));
    return Object.assign({}, task, projected, { groupStepId: item.id, groupIndex: task.groupItems.indexOf(item) });
  }

  // 推进任务组：当前步骤完成 → 标记 done 并把运行参数切到下一步
  function advanceGroupStep(task, current, logId, payload) {
    current.status = 'done';
    current.logId = logId;
    const delivered = Array.isArray(payload.files) ? payload.files : [];
    current.delivery = {
      workspaceDir: String(payload.workspaceDir || ''),
      folderName: String(payload.folderName || ''),
      files: delivered.filter(function (path) {
        return typeof path === 'string' && path.indexOf('结果展示/') === 0;
      }),
      fileGroups: payload.fileGroups || {},
    };
    syncGroupStep(task);
    return Boolean(getGroupActiveItem(task));
  }

  // 任务最近一次「完成」：执行记录跑完后，任务组停在「待继续」算完成一步（step），
  // 任务（或任务组最后一步）进入「待验收」算全部完成（final）。
  // key 由执行记录和完成类型组成，同一次完成只对应一个 key，界面据此只提醒一次。
  function getCompletionEvent(task) {
    const log = task && (task.executionLogs || [])[0];
    if (!log || log.status !== 'completed') return null;
    let kind = '';
    if (task.status === STATUS.REVIEW && !task.awaitingSubtasks) kind = 'final';
    else if (task.isGroup && task.status === STATUS.IN_PROGRESS && task.awaitingNextStep) kind = 'step';
    if (!kind) return null;
    const items = task.isGroup ? (task.groupItems || []) : [];
    const stepIndex = items.findIndex(function (item) { return item.id === log.groupStepId; });
    return {
      key: log.id + ':' + kind,
      kind: kind,
      taskId: task.id,
      taskTitle: task.title || '未命名任务',
      isGroup: Boolean(task.isGroup),
      stepNumber: stepIndex >= 0 ? stepIndex + 1 : 0,
      stepTotal: items.length,
      stepTitle: stepIndex >= 0 ? (items[stepIndex].title || '') : '',
      endedAt: log.endedAt || 0,
    };
  }

  function createTask(payload) {
    const title = (payload.title || '').trim();
    if (!title) return null;    const now = Date.now();
    const priority = PRIORITY_META[payload.priority] ? payload.priority : 'normal';
    const assigneeId = resolveAssigneeId(payload.assigneeId);

    const createdSchedule = normalizeSchedule(payload.schedule);
    if (createdSchedule && createdSchedule.type === 'recurring' && !createdSchedule.configuredAt) {
      createdSchedule.configuredAt = now;
    }

    const owner = getOwnerMember();
    const publisherType = payload.publisherType === 'ai' ? 'ai' : 'human';
    const publisherId = typeof payload.publisherId === 'string' && payload.publisherId.trim()
      ? payload.publisherId.trim()
      : (publisherType === 'human' && owner ? owner.id : null);
    const publisherName = typeof payload.publisherName === 'string' && payload.publisherName.trim()
      ? payload.publisherName.trim()
      : (publisherType === 'ai' ? 'AI 主管' : ((owner && owner.name) || '我'));

    const parentTaskId = typeof payload.parentTaskId === 'string' && payload.parentTaskId.trim()
      ? payload.parentTaskId.trim()
      : null;
    const taskLevel = payload.taskLevel === 'sub' ? 'sub' : 'main';
    // 层级约束：仅保留 M（主任务）→ S（子任务）两级，禁止在 S 级子任务下创建三级子任务
    if (taskLevel === 'sub' && parentTaskId) {
      const parentObj = tasks.find(function (t) { return t && t.id === parentTaskId; });
      if (isSubtaskRecord(parentObj)) {
        return null;
      }
    }
    const alloc = allocateTaskCode({
      taskLevel: taskLevel,
      parentTaskId: taskLevel === 'sub' ? parentTaskId : null,
      assigneeId: assigneeId,
      publisherId: publisherId,
      createdAt: now,
    });

    const createdPromptFile = normalizePromptTemplateFile(payload.promptTemplateFile);
    const createdNoteMode = normalizeNoteMode(payload.noteMode, createdPromptFile);
    const task = {
      id: generateId('task'),
      taskCode: alloc.taskCode,
      taskLevel: taskLevel,
      subIndex: alloc.subIndex,
      numberingRule: payload.numberingRule === 'legacy' ? 'legacy' : 'delivery',
      title: title,
      note: (payload.note || '').trim(),
      noteMode: createdNoteMode,
      promptTemplateFile: createdNoteMode === 'template' ? createdPromptFile : '',
      status: STATUS.TODO,
      priority: priority,
      categoryId: resolveCategoryId(payload.categoryId),
      audioOutputMode: normalizeAudioOutputMode(payload.audioOutputMode),
      reasoningEffort: normalizeReasoningEffort(payload.reasoningEffort),
      deliveryContract: normalizeDeliveryContract(payload.deliveryContract),
      remotionMode: normalizeRemotionMode(payload.remotionMode),
      assigneeId: assigneeId,
      sourceTaskId: typeof payload.sourceTaskId === 'string' && payload.sourceTaskId.trim() ? payload.sourceTaskId.trim() : null,
      sourceFile: typeof payload.sourceFile === 'string' ? payload.sourceFile.trim() : '',
      inputs: Workbench.taskInputs.normalize(payload.inputs),
      videoPromptAssets: normalizeVideoPromptAssets(payload.videoPromptAssets),
      publisherType: publisherType,
      publisherId: publisherId,
      publisherName: publisherName,
      parentTaskId: taskLevel === 'sub' ? parentTaskId : null,
      awaitingSubtasks: false,
      subtaskEvents: [],
      publishedFromKey: typeof payload.publishedFromKey === 'string' && payload.publishedFromKey.trim() ? payload.publishedFromKey.trim() : null,
      aiResult: null,
      approval: null,
      errorReport: null,
      schedule: createdSchedule,
      executionLogs: [],
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
      previousStatus: null,
      lastCompletedSignature: null,
      modifiedSinceLastSuccess: false,
    };

    saveSnapshot();
    tasks.unshift(task);
    writeStorage(TASKS_KEY, tasks);
    if (task.taskLevel === 'sub' && task.parentTaskId) {
      syncParentMainTaskProgress(task.parentTaskId, {
        type: 'dispatched',
        subtaskId: task.id,
        subtaskTitle: task.title,
        message: '新增关联必做子任务「' + task.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(task));
  }

  function findMemberByNameOrId(idOrName) {
    const raw = String(idOrName || '').trim();
    if (!raw) return null;
    const byId = members.find(function (m) { return m.id === raw; });
    if (byId) return byId;
    const low = raw.toLowerCase();
    const exact = members.find(function (m) { return String(m.name || '').trim().toLowerCase() === low; });
    if (exact) return exact;
    return members.find(function (m) {
      const n = String(m.name || '').trim().toLowerCase();
      return n && (n.indexOf(low) !== -1 || low.indexOf(n) !== -1);
    }) || null;
  }

  function findCategoryByNameOrId(idOrName) {
    const raw = String(idOrName || '').trim();
    if (!raw) return null;
    const byId = categories.find(function (c) { return c.id === raw; });
    if (byId) return byId;
    const low = raw.toLowerCase();
    const exact = categories.find(function (c) { return String(c.name || '').trim().toLowerCase() === low; });
    if (exact) return exact;
    return categories.find(function (c) {
      const n = String(c.name || '').trim().toLowerCase();
      return n && (n.indexOf(low) !== -1 || low.indexOf(n) !== -1);
    }) || null;
  }

  function normalizePublishTaskProposals(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    rawList.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const title = String(item.title || '').trim();
      if (!title) return;
      const priRaw = String(item.priority || 'normal').trim().toLowerCase();
      let priority = 'normal';
      if (priRaw === 'urgent' || priRaw === '紧急') priority = 'urgent';
      else if (priRaw === 'high' || priRaw === '重要') priority = 'high';
      out.push({
        title: title.slice(0, 120),
        note: String(item.note || '').trim().slice(0, 2000),
        priority: priority,
        assigneeId: typeof item.assigneeId === 'string' ? item.assigneeId.trim() : '',
        assigneeName: String(item.assigneeName || item.assignee_name || '').trim(),
        categoryId: typeof item.categoryId === 'string' ? item.categoryId.trim() : '',
        categoryName: String(item.categoryName || item.category_name || '').trim(),
        sourceFile: String(item.sourceFile || item.source_file || '').trim().slice(0, 180),
      });
    });
    return out;
  }

  function isSubtaskRecord(task) {
    return Boolean(task && (task.taskLevel === 'sub' || task.parentTaskId));
  }

  function createPublishedTasksFromManager(parentTaskId, managerMember, rawTaskList, dedupeKey) {
    const proposals = normalizePublishTaskProposals(rawTaskList);
    if (proposals.length === 0) return [];

    // 硬防线：仅保留 M → S 两级，若父任务本身已是 S 级子任务，严禁再转派三级子任务
    if (parentTaskId) {
      const parentCheck = tasks.find(function (t) { return t && t.id === parentTaskId; });
      if (parentCheck && parentCheck.isGroup) return [];
      if (isSubtaskRecord(parentCheck)) {
        syncParentMainTaskProgress(parentTaskId);
        return [];
      }
    }

    const baseKey = String(dedupeKey || '').trim();
    const created = [];
    const now = Date.now();
    const pubId = (managerMember && managerMember.id) ? managerMember.id : null;
    const pubName = (managerMember && managerMember.name) ? managerMember.name : 'AI 主管';
    const autoDelegated = Boolean(managerMember && managerMember.type === 'ai' &&
      managerMember.rank === 'manager' && managerMember.publishPermission === 'auto_execute');

    let savedOnce = false;
    const toInsert = [];
    // 正序分配子任务编号 S1、S2、S3...，再按逆序 unshift 保持 S1 在最上方
    for (let i = 0; i < proposals.length; i += 1) {
      const item = proposals[i];
      const itemKey = baseKey ? (baseKey + ':' + i) : null;
      if (itemKey && tasks.some(function (t) { return t.publishedFromKey === itemKey; })) {
        continue;
      }
      if (!savedOnce) {
        saveSnapshot();
        savedOnce = true;
      }
      let matchedMember = findMemberByNameOrId(item.assigneeId || item.assigneeName);
      // 禁止主管将子任务指派给自己，避免自我循环派活
      if (matchedMember && pubId && matchedMember.id === pubId) {
        matchedMember = null;
      }
      const matchedCat = findCategoryByNameOrId(item.categoryId || item.categoryName);
      const assigneeId = matchedMember ? matchedMember.id : null;
      const ts = now + (proposals.length - i);
      const alloc = allocateTaskCode({
        taskLevel: 'sub',
        parentTaskId: parentTaskId || null,
        assigneeId: assigneeId,
        publisherId: pubId,
        createdAt: ts,
      });
      const newTask = {
        id: itemKey ? 'task_published_' + encodeURIComponent(itemKey) : generateId('task'),
        taskCode: alloc.taskCode,
        taskLevel: 'sub',
        subIndex: alloc.subIndex,
        title: item.title,
        note: item.note,
        status: STATUS.TODO,
        priority: item.priority,
        categoryId: matchedCat ? matchedCat.id : null,
        assigneeId: assigneeId,
        sourceTaskId: parentTaskId || null,
        sourceFile: item.sourceFile || '',
        inputs: [],
        videoPromptAssets: [],
        publisherType: 'ai',
        publisherId: pubId,
        publisherName: pubName,
        parentTaskId: parentTaskId || null,
        awaitingSubtasks: false,
        subtaskEvents: [],
        publishedFromKey: itemKey,
        autoDelegated: autoDelegated,
        supervisorReviews: [],
        aiResult: null,
        approval: null,
        errorReport: null,
        schedule: null,
        executionLogs: [],
        createdAt: ts,
        updatedAt: ts,
        startedAt: null,
        completedAt: null,
        archivedAt: null,
        deletedAt: null,
        previousStatus: null,
        lastCompletedSignature: null,
        modifiedSinceLastSuccess: false,
      };
      toInsert.push(newTask);
      created.push(JSON.parse(JSON.stringify(newTask)));
    }

    for (let j = toInsert.length - 1; j >= 0; j -= 1) {
      tasks.unshift(toInsert[j]);
    }

    // 派发必做子任务后，主任务留在「进行中」并标记 awaitingSubtasks=true，等所有子任务全部交付后再完成
    if (created.length > 0 && parentTaskId) {
      const parentTask = tasks.find(function (t) { return t.id === parentTaskId; });
      if (parentTask && parentTask.status !== STATUS.DELETED) {
        parentTask.awaitingSubtasks = true;
        parentTask.status = STATUS.IN_PROGRESS;
        parentTask.completedAt = null;
        parentTask.archivedAt = null;
        if (!Array.isArray(parentTask.subtaskEvents)) parentTask.subtaskEvents = [];
        parentTask.subtaskEvents.unshift({
          at: now,
          type: 'dispatched',
          message: (autoDelegated ? '已自动派发 ' : '已建卡 ') + created.length + ' 条必做子任务，等待全部子任务通过验收',
        });
        parentTask.updatedAt = now;
      }
    }

    if (created.length > 0) {
      writeStorage(TASKS_KEY, tasks);
    } else if (parentTaskId) {
      // 若全部被去重跳过或拦截导致未新建任何子任务，立即核对父任务避免悬空在「进行中」
      syncParentMainTaskProgress(parentTaskId);
    }
    return created;
  }

  function getDelegationIssue(task) {
    if (!task || !task.autoDelegated || !task.publisherId || task.status !== STATUS.IN_PROGRESS) return null;
    if (task.approval && task.approval.status === 'pending') {
      const approval = task.approval;
      const signature = JSON.stringify([approval.title, approval.scope, approval.proposedAction]);
      return { kind: 'approval', item: approval, signature: signature };
    }
    if (task.errorReport && task.errorReport.status === 'open') {
      return { kind: 'error', item: task.errorReport };
    }
    return null;
  }

  function beginSupervisorReview(taskId, kind, incidentId) {
    const task = tasks.find(function (item) { return item.id === taskId; });
    const issue = getDelegationIssue(task);
    if (!issue || issue.kind !== kind || issue.item.id !== incidentId) return false;
    const manager = members.find(function (item) { return item.id === task.publisherId; });
    if (!manager || manager.type !== 'ai' || manager.rank !== 'manager' ||
      manager.managerApprovalPermission !== 'auto_approve') return false;
    if (!Array.isArray(task.supervisorReviews)) task.supervisorReviews = [];
    if (task.supervisorReviews.some(function (review) { return review.incidentId === incidentId; })) return false;
    task.supervisorReviews.unshift({
      kind: kind, incidentId: incidentId, managerId: manager.id, managerName: manager.name,
      signature: issue.signature || '', decision: 'pending', note: '', at: Date.now(),
    });
    writeStorage(TASKS_KEY, tasks);
    return true;
  }

  function finishSupervisorReview(taskId, incidentId, decision, note) {
    const task = tasks.find(function (item) { return item.id === taskId; });
    const issue = getDelegationIssue(task);
    if (!issue || issue.item.id !== incidentId) return false;
    const review = (task.supervisorReviews || []).find(function (item) { return item.incidentId === incidentId; });
    const allowed = issue.kind === 'approval' ? ['approve', 'reject', 'human'] : ['retry', 'human'];
    if (!review || review.decision !== 'pending' || !allowed.includes(decision)) return false;
    const manager = members.find(function (item) { return item.id === review.managerId; });
    if (!manager || manager.type !== 'ai' || manager.rank !== 'manager' ||
      manager.managerApprovalPermission !== 'auto_approve') {
      decision = 'human';
      note = '主管审批设置已变化，请人工处理。';
    }
    review.decision = decision;
    review.note = String(note || '').trim();
    review.resolvedAt = Date.now();
    const labels = { approve: '批准继续', reject: '驳回申请', retry: '给出重试意见', human: '转交人类处理' };
    const parent = tasks.find(function (item) { return item.id === task.parentTaskId && item.status !== STATUS.DELETED; });
    if (parent) {
      if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
      parent.subtaskEvents.unshift({
        at: review.resolvedAt, type: 'supervision', subtaskId: task.id, subtaskTitle: task.title,
        message: 'AI 主管「' + review.managerName + '」对子任务「' + task.title + '」' + labels[decision] +
          (review.note ? '。' + review.note : ''),
      });
    }
    writeStorage(TASKS_KEY, tasks);
    return decision;
  }

  function getSubtasksOf(parentTaskId) {
    if (!parentTaskId) return [];
    return cloneList(
      tasks.filter(function (t) {
        return t && t.parentTaskId === parentTaskId && t.status !== STATUS.DELETED;
      })
    );
  }

  function getParentTaskProgress(parentTaskId) {
    const subs = tasks.filter(function (t) {
      return t && t.parentTaskId === parentTaskId && t.status !== STATUS.DELETED;
    });
    const completed = subs.filter(function (s) {
      return s.status === STATUS.DONE || s.status === STATUS.ARCHIVED;
    }).length;
    const failedTasks = subs.filter(function (s) {
      return s.errorReport && s.errorReport.status === 'open';
    });
    const pendingApprovalTasks = subs.filter(function (s) {
      return s.approval && s.approval.status === 'pending';
    });
    const inProgress = subs.filter(function (s) { return s.status === STATUS.IN_PROGRESS; }).length;
    const todo = subs.filter(function (s) { return s.status === STATUS.TODO; }).length;
    return {
      total: subs.length,
      completed: completed,
      inProgress: inProgress,
      todo: todo,
      failedCount: failedTasks.length,
      pendingApprovalCount: pendingApprovalTasks.length,
      failedTasks: failedTasks.map(function (s) { return { id: s.id, title: s.title, taskCode: s.taskCode || '' }; }),
      pendingApprovalTasks: pendingApprovalTasks.map(function (s) { return { id: s.id, title: s.title, taskCode: s.taskCode || '' }; }),
      allDone: subs.length > 0 && completed === subs.length,
    };
  }

  function syncParentMainTaskProgress(parentTaskId, eventRecord, _visited) {
    if (!parentTaskId) return { parent: null, autoCompleted: false, reopened: false };
    const visited = _visited || {};
    if (visited[parentTaskId]) {
      return { parent: null, autoCompleted: false, reopened: false };
    }
    visited[parentTaskId] = true;

    const parent = tasks.find(function (t) { return t.id === parentTaskId; });
    if (!parent || parent.status === STATUS.DELETED) {
      return { parent: null, autoCompleted: false, reopened: false };
    }

    const now = Date.now();
    let mutated = false;
    let autoCompleted = false;
    let reopened = false;

    if (eventRecord && eventRecord.message) {
      if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
      parent.subtaskEvents.unshift(Object.assign({ at: now }, eventRecord));
      parent.updatedAt = now;
      mutated = true;
    }

    const prog = getParentTaskProgress(parentTaskId);
    const hasRunningExec = Array.isArray(parent.executionLogs) && parent.executionLogs.some(function (l) {
      return l && l.status === 'running';
    });
    const canAutoSettle = !parent.isGroup && parent.status === STATUS.IN_PROGRESS && !hasRunningExec && (
      parent.awaitingSubtasks || (prog.total > 0 && prog.allDone)
    );

    if (canAutoSettle) {
      if (prog.total > 0 && prog.allDone) {
        markReadyForReview(parent, now);
        if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
        parent.subtaskEvents.unshift({
          at: now,
          type: 'all_completed',
          message: '全部 ' + prog.total + ' 条必做子任务已验收，主任务移入「待验收」',
        });
        autoCompleted = true;
        mutated = true;
      } else if (parent.awaitingSubtasks && prog.total === 0) {
        markReadyForReview(parent, now);
        if (!Array.isArray(parent.subtaskEvents)) parent.subtaskEvents = [];
        parent.subtaskEvents.unshift({
          at: now,
          type: 'all_cancelled',
          message: '所有必做子任务均已取消或无需继续等待，主任务移入「待验收」',
        });
        autoCompleted = true;
        mutated = true;
      }
    } else if (!parent.isGroup && (parent.status === STATUS.DONE || parent.status === STATUS.REVIEW)
      && prog.total > 0 && !prog.allDone) {
      // 子任务被重开、恢复或新派发 → 父任务重新回到「进行中」等待子任务交付
      parent.status = STATUS.IN_PROGRESS;
      parent.completedAt = null;
      parent.awaitingSubtasks = true;
      parent.updatedAt = now;
      reopened = true;
      mutated = true;
    }

    if (mutated) {
      writeStorage(TASKS_KEY, tasks);
    }

    // 级联向上冒泡：兼容历史遗留的多主管多层派活，确保所有祖先主任务也能同步完结或重开
    if ((autoCompleted || reopened) && parent.parentTaskId && !visited[parent.parentTaskId]) {
      syncParentMainTaskProgress(
        parent.parentTaskId,
        {
          type: autoCompleted ? 'subtask_completed' : 'subtask_reopened',
          subtaskId: parent.id,
          subtaskTitle: parent.title,
          message: autoCompleted
            ? ('子任务「' + parent.title + '」已提交验收')
            : ('子任务「' + parent.title + '」已重新回到进行中'),
        },
        visited
      );
    }

    return {
      parent: JSON.parse(JSON.stringify(parent)),
      autoCompleted: autoCompleted,
      reopened: reopened,
    };
  }

  function reconcileAwaitingParentTasks() {
    // 先同步子任务（兼容旧多层数据），再同步主任务，自动解开此前因多主管派活卡在「进行中」的僵尸任务
    const candidates = tasks.filter(function (t) {
      if (!t || t.status !== STATUS.IN_PROGRESS) return false;
      if (t.awaitingSubtasks) return true;
      const prog = getParentTaskProgress(t.id);
      return prog.total > 0 && prog.allDone;
    });
    const subFirst = candidates.filter(isSubtaskRecord).concat(candidates.filter(function (t) { return !isSubtaskRecord(t); }));
    subFirst.forEach(function (t) {
      syncParentMainTaskProgress(t.id);
    });
  }

  function markReadyForReview(task, now) {
    task.status = STATUS.REVIEW;
    task.completedAt = null;
    task.archivedAt = null;
    task.deletedAt = null;
    task.awaitingSubtasks = false;
    task.updatedAt = now;
    if (isRecurringTask(task) && !task.cycleClosed) finalizeRecurringCycle(task, now);
  }

  function canSubmitTaskForReview(task) {
    if (!task || task.isGroup || ![STATUS.TODO, STATUS.IN_PROGRESS].includes(task.status)
      || task.awaitingSubtasks || (task.approval && task.approval.status === 'pending')) return false;
    const latest = (task.executionLogs || [])[0];
    if (latest && latest.executorType === 'ai') {
      return (latest.status === 'completed' && !task.modifiedSinceLastSuccess) ||
        (latest.status === 'failed' && task.errorReport && task.errorReport.status === 'resolved');
    }
    const assignee = members.find(function (member) { return member.id === task.assigneeId; });
    return !assignee || assignee.type !== 'ai';
  }

  function moveTask(id, nextStatus, reviewVersion) {
    if (!STATUS_META[nextStatus]) return null;
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target || target.status === nextStatus) return null;
    if (nextStatus === STATUS.REVIEW && !canSubmitTaskForReview(target)) return null;
    if (nextStatus === STATUS.ARCHIVED && target.status === STATUS.REVIEW) return null;
    if (nextStatus === STATUS.DONE) {
      const reviewed = target.status === STATUS.REVIEW && target.updatedAt === reviewVersion;
      const restoring = target.status === STATUS.ARCHIVED &&
        (!target.archivedFromStatus || target.archivedFromStatus === STATUS.DONE);
      if ((!reviewed && !restoring) || (target.isGroup && getGroupActiveItem(target))) return null;
    }

    saveSnapshot();
    const now = Date.now();
    const prevStatus = target.status;
    target.status = nextStatus;
    target.updatedAt = now;

    const settleHumanTimer = function (summaryText) {
      if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
        const latest = target.executionLogs[0];
        if (latest && latest.status === 'running' && latest.executorType !== 'ai') {
          latest.status = 'completed';
          latest.endedAt = now;
          latest.durationMs = Math.max(0, now - (latest.startedAt || now));
          latest.summary = summaryText;
          target.lastCompletedSignature = buildTaskContentSignature(target);
          target.modifiedSinceLastSuccess = false;
        }
      }
    };

    if (nextStatus === STATUS.IN_PROGRESS) {
      target.startedAt = now;
      target.archivedAt = null;
      target.deletedAt = null;
    } else if (nextStatus === STATUS.REVIEW) {
      settleHumanTimer('人工任务已提交验收');
      markReadyForReview(target, now);
    } else if (nextStatus === STATUS.DONE) {
      target.completedAt = now;
      target.archivedAt = null;
      target.deletedAt = null;
      settleHumanTimer('任务已标记完成');
    } else if (nextStatus === STATUS.ARCHIVED) {
      target.archivedFromStatus = prevStatus;
      if (!target.completedAt) target.completedAt = now;
      target.archivedAt = now;
      target.deletedAt = null;
      settleHumanTimer('任务已归档至历史任务');
    } else if (nextStatus === STATUS.DELETED) {
      target.previousStatus = prevStatus;
      target.deletedAt = now;
    } else if (nextStatus === STATUS.TODO) {
      target.completedAt = null;
      target.archivedAt = null;
      target.deletedAt = null;
    }

    writeStorage(TASKS_KEY, tasks);
    if (target.parentTaskId) {
      syncParentMainTaskProgress(target.parentTaskId);
    }
    return JSON.parse(JSON.stringify(target));
  }

  function confirmTaskReview(id, reviewVersion) {
    if (!Number.isFinite(reviewVersion)) return null;
    const target = tasks.find(function (task) { return task.id === id; });
    if (!target || target.status !== STATUS.REVIEW) return null;
    return moveTask(id, STATUS.DONE, reviewVersion);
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
      const saved = getMemberOutputs(log.workspaceDir).find(function (item) {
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
    const accepted = task.status === STATUS.DONE || (task.status === STATUS.ARCHIVED &&
      (!task.archivedFromStatus || task.archivedFromStatus === STATUS.DONE));
    if (!accepted && !(includePendingReview && task.status === STATUS.REVIEW)) return null;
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

  function updateTask(id, updates) {
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    if (target.isGroup && 'assigneeId' in updates &&
        ((target.executionLogs[0] && target.executionLogs[0].status === 'running') ||
         (target.approval && target.approval.status === 'pending'))) return null;

    const title = (updates.title || '').trim();
    if (!title) return null;

    saveSnapshot();
    const beforeSig = buildTaskContentSignature(target);
    target.title = title;
    target.note = (updates.note || '').trim();
    if ('noteMode' in updates || 'promptTemplateFile' in updates) {
      const nextPromptFile = normalizePromptTemplateFile(
        'promptTemplateFile' in updates ? updates.promptTemplateFile : target.promptTemplateFile
      );
      const nextNoteMode = normalizeNoteMode(
        'noteMode' in updates ? updates.noteMode : target.noteMode,
        nextPromptFile
      );
      target.noteMode = nextNoteMode;
      target.promptTemplateFile = nextNoteMode === 'template' ? nextPromptFile : '';
    }
    if (PRIORITY_META[updates.priority]) {
      target.priority = updates.priority;
    }
    if (!target.isGroup && ('taskLevel' in updates || 'parentTaskId' in updates)) {
      const prevLevel = target.taskLevel === 'sub' ? 'sub' : 'main';
      const prevParent = target.parentTaskId || null;
      const nextLevel = 'taskLevel' in updates
        ? (updates.taskLevel === 'sub' ? 'sub' : 'main')
        : prevLevel;
      let nextParent = prevParent;
      if (nextLevel === 'main') {
        nextParent = null;
      } else if ('parentTaskId' in updates) {
        const rawPar = typeof updates.parentTaskId === 'string' ? updates.parentTaskId.trim() : '';
        nextParent = rawPar && rawPar !== target.id ? rawPar : null;
      }
      target.taskLevel = nextLevel;
      target.parentTaskId = nextParent;
      if (nextLevel !== prevLevel || nextParent !== prevParent || !target.taskCode) {
        const reAlloc = allocateTaskCode({
          taskLevel: nextLevel,
          parentTaskId: nextParent,
          assigneeId: ('assigneeId' in updates ? updates.assigneeId : target.assigneeId),
          publisherId: target.publisherId,
          createdAt: target.createdAt,
        });
        target.taskCode = reAlloc.taskCode;
        target.subIndex = reAlloc.subIndex;
      }
    }
    if ('categoryId' in updates) {
      target.categoryId = resolveCategoryId(updates.categoryId);
    }
    if ('audioOutputMode' in updates) {
      target.audioOutputMode = normalizeAudioOutputMode(updates.audioOutputMode);
    }
    if ('remotionMode' in updates) {
      target.remotionMode = normalizeRemotionMode(updates.remotionMode);
    }
    if ('reasoningEffort' in updates) {
      target.reasoningEffort = normalizeReasoningEffort(updates.reasoningEffort);
    }
    if ('deliveryContract' in updates) {
      target.deliveryContract = normalizeDeliveryContract(updates.deliveryContract);
    }
    if ('sourceTaskId' in updates) {
      const rawSrc = typeof updates.sourceTaskId === 'string' ? updates.sourceTaskId.trim() : '';
      target.sourceTaskId = rawSrc && rawSrc !== target.id ? rawSrc : null;
    }
    if ('sourceFile' in updates) {
      target.sourceFile = String(updates.sourceFile || '').trim();
    }
    if ('inputs' in updates) {
      target.inputs = Workbench.taskInputs.normalize(updates.inputs);
    }
    if ('videoPromptAssets' in updates) {
      target.videoPromptAssets = normalizeVideoPromptAssets(updates.videoPromptAssets);
    }
    if ('assigneeId' in updates) {
      target.assigneeId = resolveAssigneeId(updates.assigneeId);
      // 任务组：卡片上的指派只是当前步骤的镜像，改卡片时同步写回当前步骤，
      // 否则推进到下一步就会被步骤自身的指派覆盖，"改了人却不生效"。
      if (target.isGroup) {
        const activeStep = getGroupActiveItem(target);
        if (activeStep) {
          activeStep.assigneeId = target.assigneeId;
        }
      }
    }
    if ('schedule' in updates) {
      const nextSchedule = normalizeSchedule(updates.schedule);
      // 若重新调整了单次定时时间，重置触发标记使其可按新时间触发
      if (
        nextSchedule &&
        nextSchedule.type === 'once' &&
        target.schedule &&
        target.schedule.type === 'once' &&
        target.schedule.runAt === nextSchedule.runAt
      ) {
        nextSchedule.lastTriggeredAt = target.schedule.lastTriggeredAt || null;
      } else if (
        nextSchedule &&
        nextSchedule.type === 'recurring' &&
        target.schedule &&
        target.schedule.type === 'recurring'
      ) {
        const sameRecurringRule = (
          target.schedule.frequency === nextSchedule.frequency &&
          target.schedule.weekday === nextSchedule.weekday &&
          target.schedule.dayOfMonth === nextSchedule.dayOfMonth &&
          target.schedule.hour === nextSchedule.hour &&
          target.schedule.minute === nextSchedule.minute
        );
        if (sameRecurringRule) {
          nextSchedule.configuredAt = target.schedule.configuredAt || target.createdAt || Date.now();
          nextSchedule.lastTriggeredSlot = target.schedule.lastTriggeredSlot || '';
          nextSchedule.lastTriggeredAt = target.schedule.lastTriggeredAt || null;
        } else {
          nextSchedule.configuredAt = Date.now();
          nextSchedule.lastTriggeredSlot = '';
          nextSchedule.lastTriggeredAt = null;
        }
      } else if (nextSchedule && nextSchedule.type === 'recurring') {
        nextSchedule.configuredAt = nextSchedule.configuredAt || Date.now();
      }
      target.schedule = nextSchedule;
    }
    if (buildTaskContentSignature(target) !== beforeSig) {
      target.modifiedSinceLastSuccess = true;
    }
    target.updatedAt = Date.now();

    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function markScheduleTriggered(taskId, slotKey) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.schedule) return null;
    const now = Date.now();
    target.schedule.lastTriggeredAt = now;
    if (target.schedule.type === 'recurring') {
      target.schedule.lastTriggeredSlot = String(slotKey || '');
    }
    target.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function saveTaskAiResult(id, result) {
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    target.aiResult = {
      text: String(result.text || ''),
      model: String(result.model || ''),
      tier: String(result.tier || ''),
      assigneeName: String(result.assigneeName || ''),
      updatedAt: Date.now(),
    };
    target.updatedAt = Date.now();
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // 将执行日志序列解析为准确的「轮次（Round：进入进行中）」与「步骤（Step：本轮内执行动作）」
  function resolveLogsRoundSteps(logs) {
    const list = Array.isArray(logs) ? logs : [];
    const chrono = list.slice().reverse(); // 从最早到最新
    let curRound = 0;
    let curStep = 0;
    const mapById = {};
    const resolved = chrono.map(function (log, idx) {
      const prev = idx > 0 ? chrono[idx - 1] : null;
      const stored = Boolean(log && typeof log.roundNumber === 'number' && log.roundNumber >= 1);
      let r = 0;
      let s = 0;
      if (stored) {
        // 编号由后端判定并写入日志，显示层直接采用，不再重算（避免两套算法漂移）
        r = Math.floor(log.roundNumber);
        s = (typeof log.stepNumber === 'number' && log.stepNumber >= 1) ? Math.floor(log.stepNumber) : 1;
      } else {
        // 兼容历史日志：仅在缺少编号时按旧规则顺推
        const sameRound = Boolean(
          prev && prev.status !== 'completed' && curRound >= 1 && log && log.triggerType !== 'schedule'
        );
        r = sameRound ? curRound : curRound + 1;
        s = sameRound ? curStep + 1 : 1;
      }
      curRound = Math.max(curRound, r);
      curStep = (r === curRound) ? s : curStep;
      const entry = { log: log, roundNumber: r, stepNumber: s };
      if (log && log.id) mapById[log.id] = entry;
      return entry;
    });
    return { chrono: resolved, byId: mapById, maxRound: curRound };
  }

  function computeNextRoundAndStep(target, meta) {
    const logs = Array.isArray(target.executionLogs) ? target.executionLogs : [];
    const parsed = resolveLogsRoundSteps(logs);
    const latestEntry = parsed.chrono.length > 0 ? parsed.chrono[parsed.chrono.length - 1] : null;

    if (meta && typeof meta.roundNumber === 'number' && meta.roundNumber >= 1) {
      return {
        roundNumber: Math.floor(meta.roundNumber),
        stepNumber: (typeof meta.stepNumber === 'number' && meta.stepNumber >= 1) ? Math.floor(meta.stepNumber) : 1,
      };
    }

    // 审批通过后继续执行：沿用当前轮次与步骤，不新增 Step
    if (meta && meta.approvalResume && latestEntry) {
      return {
        roundNumber: latestEntry.roundNumber,
        stepNumber: latestEntry.stepNumber,
      };
    }

    if (target.isGroup && latestEntry) {
      return target.groupRestartPending
        ? { roundNumber: latestEntry.roundNumber + 1, stepNumber: 1 }
        : { roundNumber: latestEntry.roundNumber, stepNumber: latestEntry.stepNumber + 1 };
    }

    // 轮次 = 交付周期：只有上一次已交付（completed）后再执行、或打回重做，才开新一轮。
    // 没交付过就重跑（报错重试、手动重跑、定时到点等）都留在本轮，Step + 1。
    // 周期任务每一期是新卡片，自然从第 1 轮第 1 步开始。
    if (!latestEntry) {
      return { roundNumber: 1, stepNumber: 1 };
    }
    const delivered = latestEntry.log && latestEntry.log.status === 'completed';
    if (delivered || (meta && meta.isNewRework) || (meta && meta.forceNewRound)) {
      return { roundNumber: parsed.maxRound + 1, stepNumber: 1 };
    }
    return {
      roundNumber: latestEntry.roundNumber,
      stepNumber: latestEntry.stepNumber + 1,
    };
  }

  function computeRunInputDiff(prevLog, curSnapshot) {
    const diffs = [];
    const prevSnap = prevLog && prevLog.inputSnapshot ? prevLog.inputSnapshot : null;
    if (prevSnap) {
      if (prevSnap.title !== curSnapshot.title) {
        diffs.push('标题修改：「' + (prevSnap.title || '') + '」→「' + (curSnapshot.title || '') + '」');
      }
      if ((prevSnap.note || '').trim() !== (curSnapshot.note || '').trim()) {
        const excerpt = (curSnapshot.note || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        diffs.push('任务正文已调整' + (excerpt ? ('：' + excerpt + ((curSnapshot.note || '').trim().length > 60 ? '...' : '')) : ''));
      }
      if (prevSnap.assigneeName && curSnapshot.assigneeName && prevSnap.assigneeName !== curSnapshot.assigneeName) {
        diffs.push('切换执行人：' + prevSnap.assigneeName + ' → ' + curSnapshot.assigneeName);
      }
      if (prevSnap.model && curSnapshot.model && prevSnap.model !== curSnapshot.model) {
        diffs.push('切换模型：' + prevSnap.model + ' → ' + curSnapshot.model);
      }
    }
    if (curSnapshot.reworkFeedback) {
      diffs.push('审核打回要求：' + curSnapshot.reworkFeedback);
    }
    if (curSnapshot.errorNote) {
      diffs.push('报错修改指引：' + curSnapshot.errorNote);
    }
    if (curSnapshot.approvalNote) {
      diffs.push('审批附言：' + curSnapshot.approvalNote);
    }
    return diffs;
  }

  // 历程里展示的「任务要求的变化」。任务组的旧记录曾拿上一步（别的步骤）来比，这里改按同一步之前的执行重算
  function getRunInputDiff(task, log) {
    if (!log) return [];
    if (!task || !log.groupStepId || !log.inputSnapshot) {
      return Array.isArray(log.inputDiff) ? log.inputDiff.slice() : [];
    }
    const logs = Array.isArray(task.executionLogs) ? task.executionLogs : [];
    const index = logs.indexOf(log);
    const earlier = index >= 0 ? logs.slice(index + 1) : logs.filter(function (entry) {
      return (entry.startedAt || 0) < (log.startedAt || 0);
    });
    const prevSameStep = earlier.find(function (entry) { return entry.groupStepId === log.groupStepId; }) || null;
    return computeRunInputDiff(prevSameStep, log.inputSnapshot);
  }

  function startTaskExecution(taskId, meta) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target) return null;
    const groupStep = getGroupActiveItem(target);
    if (target.isGroup && !groupStep) return null;
    if (groupStep && target.executionLogs[0] && target.executionLogs[0].status === 'running') return null;

    if (!meta || !meta.skipSnapshot) {
      saveSnapshot();
    }
    if (!Array.isArray(target.executionLogs)) {
      target.executionLogs = [];
    }

    // 必须在把 target.status 改为 IN_PROGRESS 之前计算轮次（是否新进入「进行中」）与 Step
    const rs = computeNextRoundAndStep(target, meta);
    // 任务组只和同一步之前的执行比较「要求变了什么」；换到下一步本来就是另一份要求，不算变化
    const prevLog = groupStep
      ? (target.executionLogs.find(function (log) { return log.groupStepId === groupStep.id; }) || null)
      : (target.executionLogs.length > 0 ? target.executionLogs[0] : null);
    if (groupStep) syncGroupStep(target);

    const now = (meta && typeof meta.startedAt === 'number' && meta.startedAt > 0) ? meta.startedAt : Date.now();
    target.status = STATUS.IN_PROGRESS;
    target.startedAt = now;
    target.archivedAt = null;
    target.awaitingNextStep = false;
    target.autoWorkflowHold = false;
    target.updatedAt = Date.now();
    if (target.errorReport && target.errorReport.status === 'open') {
      const retryNote = (meta && typeof meta.errorNote === 'string') ? meta.errorNote.trim() : '';
      const resolvedStatus = (meta && meta.errorRetry) ? 'retried' : 'resolved';
      const openLog = target.executionLogs.find(function (l) {
        return l && ((l.errorSnapshot && l.errorSnapshot.status === 'open') || l.status === 'failed');
      });
      if (openLog) {
        if (!openLog.errorSnapshot) {
          openLog.errorSnapshot = {
            title: target.errorReport.title || '任务执行报错',
            reason: target.errorReport.reason || openLog.error || '',
            humanAction: target.errorReport.humanAction || '',
            source: target.errorReport.source || 'runtime',
            reporterName: target.errorReport.reporterName || openLog.executorName || 'AI 员工',
            model: target.errorReport.model || openLog.model || '',
            reportedAt: target.errorReport.reportedAt || openLog.endedAt || now,
          };
        }
        if (openLog.errorSnapshot.status === 'open' || !openLog.errorSnapshot.status) {
          openLog.errorSnapshot.status = resolvedStatus;
          openLog.errorSnapshot.resolvedAt = now;
          if (retryNote) openLog.errorSnapshot.resolutionNote = retryNote;
        }
      }
      target.errorReport = null;
    }

    const roundNumber = rs.roundNumber;
    const stepNumber = rs.stepNumber;

    let triggerType = target.groupRestartPending ? 'group_restart' : ((meta && meta.triggerType) ? String(meta.triggerType) : '');
    target.groupRestartPending = false;
    if (!triggerType) {
      if (meta && meta.rework) {
        triggerType = 'rework';
      } else if (meta && meta.scheduledAuto) {
        triggerType = 'schedule';
      } else if (meta && meta.errorRetry) {
        triggerType = 'error_retry';
      } else if (meta && meta.approvalResume) {
        triggerType = 'approval_resume';
      } else if (target.executionLogs.length === 0) {
        triggerType = 'initial';
      } else {
        triggerType = 'manual_rerun';
      }
    }

    const inputSnapshot = {
      title: String(groupStep ? groupStep.title : (target.title || '')),
      note: String(target.note || ''),
      priority: String(target.priority || 'normal'),
      assigneeName: meta.executorName || '未指派',
      model: meta.model || '人工执行',
      reworkFeedback: (meta && meta.rework && meta.rework.feedback) ? String(meta.rework.feedback) : '',
      errorNote: (meta && meta.errorNote) ? String(meta.errorNote) : '',
      approvalNote: (meta && meta.approvalNote) ? String(meta.approvalNote) : '',
    };
    const inputDiff = computeRunInputDiff(prevLog, inputSnapshot);

    const logEntry = {
      id: typeof meta.requestLogId === 'string' && meta.requestLogId ? meta.requestLogId : generateId('run'),
      roundNumber: roundNumber,
      stepNumber: stepNumber,
      runNumber: roundNumber,
      triggerType: triggerType,
      ...(groupStep ? { groupStepId: groupStep.id, groupRunId: target.groupRunId } : {}),
      jobId: (meta && meta.jobId) ? String(meta.jobId) : null,
      ...(meta.scheduledSlot ? { scheduledSlot: String(meta.scheduledSlot) } : {}),
      liveStage: (meta && meta.liveStage) ? String(meta.liveStage) : '',
      status: 'running',
      executorName: meta.executorName || '未指派',
      executorRole: meta.executorRole || '',
      executorType: meta.executorType === 'ai' ? 'ai' : 'human',
      tier: meta.tier || null,
      tierLabel: meta.tierLabel || '',
      model: meta.model || '人工执行',
      startedAt: now,
      endedAt: null,
      durationMs: null,
      summary: meta.summary || '',
      rework: meta.rework || null,
      inputSnapshot: inputSnapshot,
      inputDiff: inputDiff,
      // 开始执行时的任务要求，交付结算时用来判断执行期间有没有改过需求
      contentSignature: buildTaskContentSignature(target),
      approvalSnapshot: null,
      errorSnapshot: null,
      resolvedPreviousError: false,
      output: '',
      error: '',
      toolSteps: [],
    };

    target.executionLogs.unshift(logEntry);
    writeStorage(TASKS_KEY, tasks);
    return {
      task: JSON.parse(JSON.stringify(target)),
      log: JSON.parse(JSON.stringify(logEntry)),
    };
  }

  function attachJobIdToLog(taskId, logId, jobId, liveStage, numbering) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !Array.isArray(target.executionLogs)) return null;
    const log = target.executionLogs.find(function (l) { return l.id === logId; });
    if (!log || log.status === 'cancelled') return null;
    log.jobId = String(jobId || '');
    delete log.backendSubmissionAt;
    if (liveStage) {
      log.liveStage = String(liveStage);
    }
    // 采用后端判定的轮次与步骤，覆盖前端的占位编号
    if (numbering && typeof numbering.roundNumber === 'number' && numbering.roundNumber >= 1) {
      const roundNumber = Math.floor(numbering.roundNumber);
      const stepNumber = (typeof numbering.stepNumber === 'number' && numbering.stepNumber >= 1)
        ? Math.floor(numbering.stepNumber)
        : 1;
      log.roundNumber = roundNumber;
      log.runNumber = roundNumber;
      log.stepNumber = stepNumber;
    }
    target.updatedAt = Date.now();
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function markBackendSubmission(taskId, logId) {
    const task = tasks.find(function (entry) { return entry.id === taskId; });
    const log = task && task.executionLogs.find(function (entry) { return entry.id === logId; });
    if (!log || log.status !== 'running') return;
    log.backendSubmissionAt = Date.now();
    writeStorage(TASKS_KEY, tasks);
  }

  function updateRunningLogProgress(taskId, logId, liveStage, toolSteps) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !Array.isArray(target.executionLogs)) return false;
    const log = target.executionLogs.find(function (l) { return l.id === logId; });
    if (!log || log.status !== 'running') return false;
    const nextStage = String(liveStage || '');
    const nextSteps = Array.isArray(toolSteps) ? toolSteps : (log.toolSteps || []);
    const stageChanged = (log.liveStage || '') !== nextStage;
    const stepsChanged = (log.toolSteps ? log.toolSteps.length : 0) !== nextSteps.length;
    if (!stageChanged && !stepsChanged) return false;
    log.liveStage = nextStage;
    log.toolSteps = nextSteps.slice();
    writeStorage(TASKS_KEY, tasks);
    return true;
  }

  function completeTaskExecution(taskId, logId, payload) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || target.status === STATUS.DELETED) return null;

    const now = (payload && typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : Date.now();
    const log = (target.executionLogs || []).find(function (l) { return l.id === logId; });
    if (log && log.status === 'cancelled') return null;
    // 执行期间改过任务要求：这份成果对应的是开始时的要求，不能算作符合现在的要求
    const changedDuringRun = Boolean(log && typeof log.contentSignature === 'string' && log.contentSignature &&
      log.contentSignature !== buildTaskContentSignature(target));
    const groupStep = getGroupActiveItem(target);
    if (target.isGroup && (!groupStep || !log || log !== target.executionLogs[0] ||
        !['running', 'awaiting_approval'].includes(log.status) ||
        (log.groupStepId && log.groupStepId !== groupStep.id) ||
        (log.groupRunId && log.groupRunId !== target.groupRunId))) return null;
    if (log) {
      log.status = 'completed';
      log.liveStage = '';
      log.endedAt = now;
      log.durationMs = Math.max(0, now - (log.startedAt || now));
      log.output = String(payload.output || '');
      log.summary = payload.summary || (target.isGroup ? '步骤执行完成' : '执行完成');
      log.error = '';
      if (payload.model) log.model = payload.model;
      log.workspaceDir = String(payload.workspaceDir || '');
      log.folderName = String(payload.folderName || '');
      log.files = Array.isArray(payload.files) ? payload.files.slice() : [];
      if (target.isGroup) log.fileGroups = payload.fileGroups || {};
      log.toolSteps = Array.isArray(payload.toolSteps) ? payload.toolSteps.slice() : [];
      if (changedDuringRun) log.requirementChangedDuringRun = true;

      const logIdx = (target.executionLogs || []).indexOf(log);
      const prevLog = logIdx >= 0 ? target.executionLogs[logIdx + 1] : null;
      if (prevLog && (prevLog.status === 'failed' || prevLog.errorSnapshot)) {
        log.resolvedPreviousError = true;
        if (prevLog.errorSnapshot && prevLog.errorSnapshot.status !== 'resolved') {
          prevLog.errorSnapshot.status = 'resolved';
          prevLog.errorSnapshot.resolvedAt = now;
        }
      }
    }

    if (payload.output) {
      target.aiResult = {
        text: String(payload.output),
        model: String(payload.model || (log && log.model) || ''),
        tier: String(payload.tier || (log && log.tier) || ''),
        assigneeName: String(payload.assigneeName || (log && log.executorName) || ''),
        workspaceDir: String(payload.workspaceDir || ''),
        folderName: String(payload.folderName || ''),
        files: Array.isArray(payload.files) ? payload.files.slice() : [],
        toolSteps: Array.isArray(payload.toolSteps) ? payload.toolSteps.slice() : [],
        updatedAt: now,
      };
    }

    if (payload.autoComplete !== false) {
      if (target.isGroup) {
        // 中间步骤手动推进，全部完成后验收整组。
        const hasNext = advanceGroupStep(target, groupStep, log.id, payload);
        target.archivedAt = null;
        target.deletedAt = null;
        target.awaitingSubtasks = false;
        target.awaitingNextStep = hasNext;
        if (hasNext) {
          target.status = STATUS.IN_PROGRESS;
          target.completedAt = null;
        } else {
          markReadyForReview(target, now);
        }
      } else {
        // 若本任务尚有未完成的必做子任务，仍保留在「进行中」等待子任务交付
        const subProg = getParentTaskProgress(target.id);
        if (subProg.total > 0 && !subProg.allDone) {
          target.status = STATUS.IN_PROGRESS;
          target.awaitingSubtasks = true;
          target.completedAt = null;
        } else {
          markReadyForReview(target, now);
        }
      }
    } else if (payload.awaitingSubtasks) {
      target.status = STATUS.IN_PROGRESS;
      target.awaitingSubtasks = true;
      target.completedAt = null;
    }
    target.lastCompletedSignature = changedDuringRun ? log.contentSignature : buildTaskContentSignature(target);
    target.modifiedSinceLastSuccess = changedDuringRun;
    if (target.errorReport && target.errorReport.status === 'open') {
      target.errorReport.status = 'resolved';
      target.errorReport.resolvedAt = now;
    }

    target.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    if (target.parentTaskId) {
      syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_completed',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '子任务「' + target.title + '」已完成交付',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  // -------------------- 周期性任务：本期归档 + 复制下一期 --------------------

  function formatCycleLabel(ts) {
    const d = new Date(ts);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function buildRecurringCycleClone(task, now) {
    const prev = task.schedule && task.schedule.type === 'recurring' ? task.schedule : null;
    const schedule = prev ? {
      type: 'recurring',
      frequency: prev.frequency,
      weekday: prev.weekday,
      dayOfMonth: prev.dayOfMonth,
      hour: prev.hour,
      minute: prev.minute,
      // 锚点重置为完成时刻：当天已过的槽位不再「超时补跑」
      configuredAt: now,
      // 继承刚跑过的槽位，双保险防止同一天重复触发
      lastTriggeredSlot: prev.lastTriggeredSlot || '',
      lastTriggeredAt: prev.lastTriggeredAt || now,
    } : null;
    const created = createTask({
      title: task.title,
      note: task.note,
      noteMode: task.noteMode,
      promptTemplateFile: task.promptTemplateFile,
      priority: task.priority,
      categoryId: task.categoryId,
      assigneeId: task.assigneeId,
      taskLevel: task.taskLevel,
      parentTaskId: task.parentTaskId,
      inputs: task.inputs,
      sourceTaskId: task.sourceTaskId,
      sourceFile: task.sourceFile,
      audioOutputMode: task.audioOutputMode,
      reasoningEffort: task.reasoningEffort,
      deliveryContract: task.deliveryContract,
      videoPromptAssets: task.videoPromptAssets,
      publisherType: task.publisherType,
      publisherId: task.publisherId,
      publisherName: task.publisherName,
      schedule: schedule,
    });
    if (!created) return null;
    const live = tasks.find(function (t) { return t.id === created.id; });
    if (!live) return null;
    live.cycleIndex = (Number(task.cycleIndex) || 1) + 1;
    live.spawnedFromTaskId = task.id;
    live.cycleStartedAt = now;
    live.cycleLabel = '起 ' + formatCycleLabel(now);
    live.numberingRule = 'delivery';
    return live;
  }

  // 本期交付后进入验收，下一期独立排程。
  function finalizeRecurringCycle(target, now) {
    target.cycleIndex = Number(target.cycleIndex) || 1;
    target.cycleLabel = '完成 ' + formatCycleLabel(now);
    target.cycleClosedAt = now;
    target.cycleClosed = true;   // 本期已结束：不再参与调度，等自动归档
    target.updatedAt = now;
    return buildRecurringCycleClone(target, now);
  }

  function failTaskExecution(taskId, logId, errorMessage) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target) return null;

    const now = Date.now();
    const log = (target.executionLogs || []).find(function (l) { return l.id === logId; });
    if (log) {
      log.status = 'failed';
      log.endedAt = now;
      log.durationMs = Math.max(0, now - (log.startedAt || now));
      log.error = String(errorMessage || '执行失败');
      log.summary = '执行失败';
    }

    target.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function reportTaskError(taskId, payload) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || target.status === STATUS.DELETED) return null;

    const now = Date.now();
    if (!Array.isArray(target.executionLogs)) {
      target.executionLogs = [];
    }
    const existingLog = payload.logId
      ? target.executionLogs.find(function (l) { return l.id === payload.logId; })
      : null;
    if (existingLog && existingLog.status === 'cancelled') return null;
    const newLogRs = existingLog ? null : computeNextRoundAndStep(target, {});

    target.status = STATUS.IN_PROGRESS;
    if (!target.startedAt) target.startedAt = now;
    target.archivedAt = null;
    target.updatedAt = now;

    const report = {
      id: generateId('err'),
      status: 'open', // 'open' | 'resolved' | 'retried'
      title: String(payload.title || '任务执行遇到无法解决的问题'),
      reason: String(payload.reason || '请查看执行日志了解具体报错信息'),
      humanAction: String(payload.humanAction || '请修改任务说明、补充必要资料或检查模型/网络配置后重新执行'),
      source: payload.source === 'agent' ? 'agent' : 'runtime',
      reporterName: String(payload.reporterName || 'AI 员工'),
      reporterRole: String(payload.reporterRole || ''),
      model: String(payload.model || ''),
      reportedAt: now,
      resolvedAt: null,
      resolutionNote: '',
    };

    target.errorReport = report;

    const errorSnap = {
      title: report.title,
      reason: report.reason,
      humanAction: report.humanAction,
      source: report.source,
      reporterName: report.reporterName,
      model: report.model,
      status: 'open',
      reportedAt: now,
      resolvedAt: null,
      resolutionNote: '',
    };

    if (existingLog) {
      const endTs = (typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : now;
      existingLog.status = 'failed';
      existingLog.liveStage = '';
      existingLog.endedAt = endTs;
      existingLog.durationMs = Math.max(0, endTs - (existingLog.startedAt || endTs));
      existingLog.error = report.title + '：' + report.reason;
      existingLog.summary = '任务报错等待处理：' + report.title;
      existingLog.errorSnapshot = errorSnap;
      if (payload.model) existingLog.model = payload.model;
      if (payload.output) existingLog.output = String(payload.output);
      if (payload.workspaceDir) existingLog.workspaceDir = String(payload.workspaceDir);
      if (payload.folderName) existingLog.folderName = String(payload.folderName);
      if (Array.isArray(payload.files)) existingLog.files = payload.files.slice();
      if (Array.isArray(payload.toolSteps)) existingLog.toolSteps = payload.toolSteps.slice();
    } else {
      const rn = newLogRs ? newLogRs.roundNumber : (target.executionLogs.length + 1);
      const sn = newLogRs ? newLogRs.stepNumber : 1;
      target.executionLogs.unshift({
        id: generateId('run'),
        roundNumber: rn,
        stepNumber: sn,
        runNumber: rn,
        triggerType: rn === 1 && sn === 1 ? 'initial' : 'manual_rerun',
        jobId: payload.jobId ? String(payload.jobId) : null,
        liveStage: '',
        status: 'failed',
        executorName: report.reporterName,
        executorRole: report.reporterRole,
        executorType: 'ai',
        tier: null,
        tierLabel: '',
        model: report.model || '未知模型',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        summary: '任务报错等待处理：' + report.title,
        errorSnapshot: errorSnap,
        output: String(payload.output || ''),
        error: report.title + '：' + report.reason,
      });
    }

    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function resolveTaskError(taskId, mode, resolutionNote) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.errorReport) return null;

    saveSnapshot();
    settleErrorReport(target, mode, resolutionNote);
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  // 把当前报错记为已处理（resolved 人工接手 / retried 已重新执行），同时写进对应执行记录
  function settleErrorReport(target, mode, resolutionNote) {
    const now = Date.now();
    const nextStatus = mode === 'retried' ? 'retried' : 'resolved';
    const noteText = String(resolutionNote || '').trim();
    target.errorReport.status = nextStatus;
    target.errorReport.resolvedAt = now;
    target.errorReport.resolutionNote = noteText;
    target.updatedAt = now;

    if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
      const targetLog = target.executionLogs.find(function (l) {
        return l && (l.errorSnapshot || l.status === 'failed');
      });
      if (targetLog) {
        if (!targetLog.errorSnapshot) {
          targetLog.errorSnapshot = {
            title: target.errorReport.title || '任务执行报错',
            reason: target.errorReport.reason || targetLog.error || '',
            humanAction: target.errorReport.humanAction || '',
            source: target.errorReport.source || 'runtime',
            reportedAt: target.errorReport.reportedAt || targetLog.endedAt || now,
          };
        }
        targetLog.errorSnapshot.status = nextStatus;
        targetLog.errorSnapshot.resolvedAt = now;
        targetLog.errorSnapshot.resolutionNote = noteText;
      }
    }
  }

  // 要重新执行的步骤：勾选的已完成步骤 + 所有还没完成的步骤（没跑完的一定要跑）。
  // 传一个步骤 id（旧用法）表示这一步和它后面的步骤全部重跑。
  function groupRerunIds(items, selection) {
    const picked = new Set();
    if (typeof selection === 'string') {
      const start = items.findIndex(function (item) { return item.id === selection; });
      if (start < 0) return null;
      items.slice(start).forEach(function (item) { picked.add(item.id); });
    } else if (Array.isArray(selection)) {
      selection.forEach(function (id) { picked.add(id); });
      if (items.filter(function (item) { return picked.has(item.id); }).length !== picked.size) return null;
    } else {
      return null;
    }
    items.forEach(function (item) { if (item.status !== 'done') picked.add(item.id); });
    return picked;
  }

  // 重跑一部分步骤时，保留下来的已完成步骤里，哪些用的是会被重跑步骤的旧产出（含间接：引用了另一个沿用旧产出的步骤）。
  // 返回 { 步骤 id: [它引用到的、会更新或本身是旧产出的步骤 id] }，供选步窗提醒。
  function getGroupRewindStaleSteps(task, selection) {
    const items = (task && Array.isArray(task.groupItems)) ? task.groupItems : [];
    const rerun = groupRerunIds(items, selection);
    const result = {};
    if (!rerun) return result;
    items.forEach(function (item, index) {
      if (rerun.has(item.id) || item.status !== 'done') return;
      let refs = [];
      try { refs = groupRefIds(items, index); } catch (e) { refs = []; }
      const sources = refs.filter(function (id) { return rerun.has(id) || result[id]; });
      if (sources.length) result[item.id] = sources;
    });
    return result;
  }

  // 从断点重新执行：勾选的步骤回到「待执行」，没勾的已完成步骤和交付保持不变（第一个重跑步骤之后保留的标为「本次沿用」）。
  // 执行时自动跳过保留的步骤；仍在本轮里接着记步数。未处理的报错记为「已重新执行」。
  function rewindTaskGroup(taskId, selection, note) {
    const target = tasks.find(function (t) { return t.id === taskId && t.isGroup; });
    if (!target) return null;
    const latest = (target.executionLogs || [])[0];
    if ((latest && latest.status === 'running') || (target.approval && target.approval.status === 'pending')) return null;
    const items = target.groupItems || [];
    const rerun = groupRerunIds(items, selection);
    if (!rerun || !rerun.size) return null;
    const index = items.findIndex(function (item) { return rerun.has(item.id); });
    const stale = getGroupRewindStaleSteps(target, Array.from(rerun));
    const now = Date.now();
    const kept = [];

    saveSnapshot();
    target.groupItems = items.map(function (item, i) {
      if (rerun.has(item.id)) return resetGroupItem(item);
      if (i < index) return item;
      kept.push(i + 1);
      return Object.assign({}, item, { kept: { at: now, staleFrom: stale[item.id] || [] } });
    });
    if (target.errorReport && target.errorReport.status === 'open') {
      const text = String(note || '').trim();
      const head = '从第 ' + (index + 1) + ' 步「' + items[index].title + '」重新执行' +
        (kept.length ? '，沿用第 ' + kept.join('、') + ' 步' : '');
      settleErrorReport(target, 'retried', head + (text ? '：' + text : ''));
    }
    target.status = STATUS.IN_PROGRESS;
    target.completedAt = null;
    target.archivedAt = null;
    target.approval = null;
    target.awaitingNextStep = true;
    target.autoWorkflowHold = true;
    target.updatedAt = Date.now();
    syncGroupStep(target);
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function requestTaskApproval(taskId, payload) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || target.status === STATUS.DELETED) return null;

    const now = Date.now();
    if (!Array.isArray(target.executionLogs)) {
      target.executionLogs = [];
    }
    const existingLog = payload.logId
      ? target.executionLogs.find(function (l) { return l.id === payload.logId; })
      : null;
    if (existingLog && existingLog.status === 'cancelled') return null;
    const groupStep = getGroupActiveItem(target);
    if (target.isGroup && (!groupStep || (payload.logId && existingLog !== target.executionLogs[0]))) return null;
    const newApprRs = existingLog ? null : computeNextRoundAndStep(target, { isNewRework: Boolean(payload.isNewRework) });

    target.status = STATUS.IN_PROGRESS;
    if (!target.startedAt) target.startedAt = now;
    target.archivedAt = null;
    target.updatedAt = now;

    const pendingPublishTasks = groupStep ? [] : normalizePublishTaskProposals(payload.pendingPublishTasks);
    const publishApprovalOnly = Boolean(payload.publishApprovalOnly && pendingPublishTasks.length > 0);

    const approval = {
      id: payload.requestLogId ? 'appr_' + payload.requestLogId : generateId('appr'),
      status: 'pending',
      title: String(payload.title || '请求权限审批'),
      reason: String(payload.reason || ''),
      scope: String(payload.scope || '项目工作区'),
      outsideSandbox: Boolean(payload.outsideSandbox),
      proposedAction: String(payload.proposedAction || ''),
      requesterName: String(payload.requesterName || 'AI 员工'),
      requesterRole: String(payload.requesterRole || ''),
      permissionLabel: String(payload.permissionLabel || ''),
      model: String(payload.model || ''),
      tier: payload.tier || null,
      requestedAt: now,
      resolvedAt: null,
      decisionNote: '',
      reportRetry: payload.reportRetry || null,
      pendingPublishTasks: pendingPublishTasks,
      publishApprovalOnly: publishApprovalOnly,
      extraToolRounds: Number(payload.extraToolRounds) || 0,
    };

    target.approval = approval;
    if (payload.reportRetry && target.errorReport && target.errorReport.status === 'open') {
      const retryNote = payload.reportRetry.errorNote || '';
      target.errorReport.status = 'retried';
      target.errorReport.resolvedAt = now;
      target.errorReport.resolutionNote = retryNote;
      const openErrLog = target.executionLogs.find(function (l) {
        return l && ((l.errorSnapshot && l.errorSnapshot.status === 'open') || l.status === 'failed');
      });
      if (openErrLog && openErrLog.errorSnapshot && openErrLog.errorSnapshot.status === 'open') {
        openErrLog.errorSnapshot.status = 'retried';
        openErrLog.errorSnapshot.resolvedAt = now;
        openErrLog.errorSnapshot.resolutionNote = retryNote;
      }
    }

    // 若关联某次执行日志，将其状态同步为等待审批；否则新增一条待审批日志
    const apprSnap = {
      title: approval.title,
      reason: approval.reason,
      scope: approval.scope,
      outsideSandbox: approval.outsideSandbox,
      proposedAction: approval.proposedAction,
      requesterName: approval.requesterName,
      permissionLabel: approval.permissionLabel,
      model: approval.model,
      status: 'pending',
      requestedAt: now,
      resolvedAt: null,
      decisionNote: '',
      pendingPublishTasks: pendingPublishTasks,
      publishApprovalOnly: publishApprovalOnly,
      extraToolRounds: approval.extraToolRounds,
    };

    if (existingLog) {
      const endTs = (typeof payload.endedAt === 'number' && payload.endedAt > 0) ? payload.endedAt : now;
      existingLog.status = 'awaiting_approval';
      existingLog.liveStage = '';
      existingLog.endedAt = endTs;
      existingLog.durationMs = Math.max(0, endTs - (existingLog.startedAt || endTs));
      existingLog.summary = '触发权限审批：' + approval.title;
      existingLog.approvalSnapshot = apprSnap;
      if (payload.output) existingLog.output = String(payload.output);
      if (payload.workspaceDir) existingLog.workspaceDir = String(payload.workspaceDir);
      if (payload.folderName) existingLog.folderName = String(payload.folderName);
      if (Array.isArray(payload.files)) existingLog.files = payload.files.slice();
      if (Array.isArray(payload.toolSteps) && payload.toolSteps.length > 0) {
        existingLog.toolSteps = payload.toolSteps.slice();
      }
    } else {
      const rn = newApprRs ? newApprRs.roundNumber : (target.executionLogs.length + 1);
      const sn = newApprRs ? newApprRs.stepNumber : 1;
      target.executionLogs.unshift({
        id: generateId('run'),
        roundNumber: rn,
        stepNumber: sn,
        runNumber: rn,
        triggerType: target.groupRestartPending ? 'group_restart' :
          (payload.rework ? 'rework' : (payload.reportRetry ? 'error_retry' : (rn === 1 && sn === 1 ? 'initial' : 'manual_rerun'))),
        ...(groupStep ? { groupStepId: groupStep.id, groupRunId: target.groupRunId } : {}),
        jobId: payload.jobId ? String(payload.jobId) : null,
        liveStage: '',
        status: 'awaiting_approval',
        contentSignature: buildTaskContentSignature(target),
        executorName: approval.requesterName,
        executorRole: approval.requesterRole,
        executorType: 'ai',
        tier: approval.tier,
        tierLabel: payload.tierLabel || '',
        model: approval.model || '待调用',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        summary: '触发权限审批：' + approval.title,
        rework: payload.rework || null,
        approvalSnapshot: apprSnap,
        output: '',
        error: '',
      });
      if (groupStep) target.groupRestartPending = false;
    }

    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function resolveTaskApproval(taskId, decision, decisionNote, reviewerName) {
    const target = tasks.find(function (t) { return t.id === taskId; });
    if (!target || !target.approval || target.approval.status !== 'pending') return null;

    saveSnapshot();
    const now = Date.now();
    const validDecision = decision === 'approved' ? 'approved' : 'rejected';
    target.approval.status = validDecision;
    target.approval.resolvedAt = now;
    target.approval.decisionNote = String(decisionNote || '').trim();
    target.approval.decisionBy = reviewerName ? 'AI 主管「' + reviewerName + '」' : '负责人';
    target.updatedAt = now;

    if (Array.isArray(target.executionLogs) && target.executionLogs.length > 0) {
      const latest = target.executionLogs[0];
      if (latest && latest.status === 'awaiting_approval') {
        latest.summary =
          target.approval.decisionBy + (validDecision === 'approved' ? '已批准审批' : '已驳回审批') +
          (target.approval.decisionNote ? '（' + target.approval.decisionNote + '）' : '');
        if (!latest.approvalSnapshot) {
          latest.approvalSnapshot = {
            title: target.approval.title || '请求权限审批',
            reason: target.approval.reason || '',
            scope: target.approval.scope || '',
            outsideSandbox: Boolean(target.approval.outsideSandbox),
            requestedAt: target.approval.requestedAt || latest.startedAt || now,
          };
        }
        latest.approvalSnapshot.status = validDecision;
        latest.approvalSnapshot.resolvedAt = now;
        latest.approvalSnapshot.decisionNote = target.approval.decisionNote;
        latest.approvalSnapshot.decisionBy = target.approval.decisionBy;
        if (validDecision === 'approved' && target.approval.extraToolRounds) {
          latest.status = 'running';
          latest.endedAt = null;
          latest.durationMs = null;
          latest.liveStage = '已批准追加轮次，恢复执行中…';
        }
        if (validDecision === 'rejected') {
          latest.status = 'failed';
          latest.error = '审批已驳回' + (target.approval.decisionNote ? '：' + target.approval.decisionNote : '');
        }
      }
    }

    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(target));
  }

  function canStopTaskExecution(task) {
    if (!task || task.status !== STATUS.IN_PROGRESS) return false;
    const latest = Array.isArray(task.executionLogs) ? task.executionLogs[0] : null;
    return Boolean(latest && latest.status === 'running' && latest.executorType === 'ai');
  }

  function cancelTaskRuns(id, logIds, options) {
    const task = tasks.find(function (t) { return t.id === id; });
    if (!task) return null;
    const ids = new Set(logIds);
    const now = Date.now();
    const opts = options && typeof options === 'object' ? options : {};
    const isManualStop = opts.mode === 'manual_stop';
    const summaryText = typeof opts.summary === 'string' && opts.summary.trim()
      ? opts.summary.trim()
      : (isManualStop ? '负责人手动切断本轮执行' : '移出任务，已取消本轮执行');
    const logs = task.executionLogs || [];
    logs.forEach(function (log) {
      if (!ids.has(log.id) || log.status === 'completed') return;
      log.status = 'cancelled';
      log.liveStage = '';
      log.endedAt = log.endedAt || now;
      log.durationMs = Math.max(0, log.endedAt - (log.startedAt || now));
      log.summary = summaryText;
      if (isManualStop) log.cancelledBy = 'manual_stop';
      log.output = '';
      log.files = [];
      log.workspaceDir = '';
      log.folderName = '';
      if (log.approvalSnapshot && log.approvalSnapshot.status === 'pending') log.approvalSnapshot.status = 'cancelled';
      if (log.errorSnapshot && log.errorSnapshot.status === 'open') log.errorSnapshot.status = 'resolved';
    });
    if (logs[0] && ids.has(logs[0].id)) {
      if (task.approval && task.approval.status === 'pending') task.approval = null;
      if (task.errorReport && task.errorReport.status === 'open') task.errorReport = null;
    }
    if (task.isGroup && Array.isArray(task.groupItems)) {
      let touchedStep = false;
      task.groupItems.forEach(function (step) {
        if (!step || step.status === 'done') return;
        if (step.logId && ids.has(step.logId)) {
          step.status = 'pending';
          step.logId = null;
          touchedStep = true;
        }
      });
      if (touchedStep || (logs[0] && ids.has(logs[0].id))) {
        task.awaitingNextStep = false;
        syncGroupStep(task);
      }
    }
    task.awaitingSubtasks = false;
    task.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    return JSON.parse(JSON.stringify(task));
  }

  // 软删除：移入「已删除」卡片，保留在本地数据库中（表盘展示 30 天，不清理数据库）
  function deleteTask(id) {
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target || target.status === STATUS.DELETED) return null;

    saveSnapshot();
    const now = Date.now();
    target.previousStatus = target.status;
    target.status = STATUS.DELETED;
    target.deletedAt = now;
    target.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    if (target.parentTaskId) {
      syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_cancelled',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '负责人已取消子任务「' + target.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  function getDeletedTaskTimestamp(task) {
    return (task && (task.deletedAt || task.updatedAt || task.createdAt)) || 0;
  }

  function isDeletedTaskVisible(task, now) {
    return task.status === STATUS.DELETED && now - getDeletedTaskTimestamp(task) <= getDeletedRetentionMs();
  }

  function getTaskOutputFolders(rawTasks) {
    const indexed = new Map();
    Object.entries(memberOutputs).forEach(function ([workspace, outputs]) {
      if (!Array.isArray(outputs)) return;
      outputs.forEach(function (output) {
        if (!output || !output.savedToDisk || typeof output.folderName !== 'string' || !output.folderName) return;
        if (!indexed.has(output.taskId)) indexed.set(output.taskId, []);
        indexed.get(output.taskId).push([workspace, output.folderName]);
      });
    });
    return rawTasks.map(function (task) {
      const folders = (indexed.get(task.id) || []).slice();
      const records = [task.aiResult].concat(task.executionLogs || [], (task.groupItems || []).map(function (step) {
        return step && step.delivery;
      }));
      records.filter(Boolean).forEach(function (record) {
        if (typeof record.workspaceDir === 'string' && record.workspaceDir &&
            typeof record.folderName === 'string' && record.folderName) folders.push([record.workspaceDir, record.folderName]);
      });
      return {
        id: task.id, title: (task.isGroup && task.groupTitle) || task.title || '未命名任务', folders: folders,
      };
    });
  }

  function getArchivedTaskTimestamp(task) {
    return Number((task && (task.archivedAt || task.completedAt || task.updatedAt || task.createdAt)) || 0);
  }

  function getDeletedOutputPlan(rawTasks, selection, now, section) {
    const isArchived = section === STATUS.ARCHIVED;
    const confirmed = new Map(selection.map(function (item) {
      return [item.id, item.timestamp !== undefined ? item.timestamp : item.deletedAt];
    }));
    return getTaskOutputFolders(rawTasks).map(function (row, index) {
      const task = rawTasks[index];
      const selected = isArchived
        ? (task.status === STATUS.ARCHIVED && confirmed.get(task.id) === getArchivedTaskTimestamp(task))
        : (isDeletedTaskVisible(task, now) && confirmed.get(task.id) === getDeletedTaskTimestamp(task));
      return Object.assign(row, { selected: selected });
    });
  }

  function getTaskSpacePlan(rawTasks, section, now) {
    return getTaskOutputFolders(rawTasks).map(function (row, index) {
      const task = rawTasks[index];
      const deleted = section === STATUS.DELETED;
      const archived = section === STATUS.ARCHIVED;
      const timestamp = Number(deleted ? getDeletedTaskTimestamp(task) :
        (archived ? getArchivedTaskTimestamp(task) :
          (task.completedAt || task.archivedAt || task.updatedAt || task.createdAt)));
      return Object.assign(row, {
        selected: deleted ? isDeletedTaskVisible(task, now) :
          (archived ? task.status === STATUS.ARCHIVED : task.status === STATUS.DONE),
        timestamp: timestamp > 0 && timestamp <= 8640000000000000 ? timestamp : 0,
        priority: Object.prototype.hasOwnProperty.call(PRIORITY_META, task.priority) ? task.priority : 'normal',
      });
    });
  }

  function clearDeletedOutputRecords(rawTasks, results, now) {
    const cleared = new Map(results.map(function (entry) {
      return [entry.id, new Set(entry.failed.map(function (pair) { return JSON.stringify(pair); }))];
    }));
    function canClear(id, workspaceDir, folderName) {
      return cleared.has(id) && !cleared.get(id).has(JSON.stringify([workspaceDir, folderName]));
    }
    const changed = rawTasks.filter(function (task) { return cleared.has(task.id); }).map(function (task) {
      const result = task.aiResult;
      return Object.assign({}, task, {
        outputsClearedAt: now,
        aiResult: result && !canClear(task.id, result.workspaceDir, result.folderName) ? result : null,
        executionLogs: (task.executionLogs || []).map(function (log) {
          if (!log || !canClear(task.id, log.workspaceDir, log.folderName)) return log;
          return Object.assign({}, log, { output: '', files: [], fileGroups: {}, folderName: '' });
        }),
        ...(Array.isArray(task.groupItems) ? { groupItems: task.groupItems.map(function (step) {
          const delivery = step && step.delivery;
          if (!delivery || !canClear(task.id, delivery.workspaceDir, delivery.folderName)) return step;
          return Object.assign({}, step, { delivery: null });
        }) } : {}),
      });
    });
    const outputs = Object.fromEntries(Object.entries(memberOutputs).map(function ([workspace, records]) {
      return [workspace, Array.isArray(records) ? records.filter(function (record) {
        return !record || !canClear(record.taskId, workspace, record.folderName);
      }) : records];
    }));
    return { tasks: changed, memberOutputs: outputs };
  }

  function discardUndo() {
    lastSnapshot = null;
  }

  // 星标收藏开关。只记收藏时间，不改 updatedAt（不影响排序和归档时间），也不占用撤销快照；
  // 复制、周期新卡都通过 createTask 新建，不会带上收藏。
  function setTaskStarred(id, starred) {
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target) return null;
    const next = Boolean(starred);
    if (Boolean(target.starred) !== next) {
      target.starred = next;
      target.starredAt = next ? Date.now() : null;
      writeStorage(TASKS_KEY, tasks);
    }
    return JSON.parse(JSON.stringify(target));
  }

  function restoreTask(id) {
    const target = tasks.find(function (t) { return t.id === id; });
    if (!target || target.status !== STATUS.DELETED) return null;

    saveSnapshot();
    const now = Date.now();
    const latestLog = (target.executionLogs || [])[0];
    const restoreTo =
      target.previousStatus &&
      STATUS_META[target.previousStatus] &&
      target.previousStatus !== STATUS.DELETED &&
      !(target.previousStatus === STATUS.IN_PROGRESS && latestLog && latestLog.status === 'cancelled')
        ? target.previousStatus
        : STATUS.TODO;
    target.status = restoreTo;
    target.deletedAt = null;
    target.previousStatus = null;
    target.updatedAt = now;
    writeStorage(TASKS_KEY, tasks);
    if (target.parentTaskId) {
      syncParentMainTaskProgress(target.parentTaskId, {
        type: 'subtask_restored',
        subtaskId: target.id,
        subtaskTitle: target.title,
        message: '负责人已恢复子任务「' + target.title + '」',
      });
    }
    return JSON.parse(JSON.stringify(target));
  }

  // 二级确认后的彻底删除：从本地数据库中永久清除该任务记录
  function permanentlyDeleteTask(id) {
    const index = tasks.findIndex(function (t) { return t.id === id; });
    if (index === -1) return null;

    const removed = tasks.splice(index, 1)[0];
    // 彻底删除后清除撤销快照，确保不可恢复
    lastSnapshot = null;
    writeStorage(TASKS_KEY, tasks);
    if (removed && removed.parentTaskId) {
      syncParentMainTaskProgress(removed.parentTaskId, {
        type: 'subtask_purged',
        subtaskId: removed.id,
        subtaskTitle: removed.title,
        message: '子任务「' + removed.title + '」已彻底移除',
      });
    }
    return removed;
  }

  // 将当前全部「已完成」任务一键归档至「历史任务」
  function archiveAllDone() {
    const now = Date.now();
    let archivedCount = 0;
    const recycledCount = 0;
    const hasDone = tasks.some(function (t) { return t.status === STATUS.DONE; });
    if (!hasDone) return { archived: 0, recycled: 0, total: 0 };

    saveSnapshot();
    tasks.forEach(function (t) {
      if (t.status === STATUS.DONE) {
        // 周期任务的本期卡片与普通任务一致，直接归入【历史任务】（下一期由独立新卡承接）
        if (!t.completedAt) t.completedAt = now;
        t.status = STATUS.ARCHIVED;
        t.archivedFromStatus = STATUS.DONE;
        t.archivedAt = now;
        t.updatedAt = now;
        archivedCount += 1;
      }
    });
    writeStorage(TASKS_KEY, tasks);
    return { archived: archivedCount, recycled: recycledCount, total: archivedCount + recycledCount };
  }

  // -------------------- 人员档案 CRUD --------------------

  function getMembers() {
    return cloneList(members);
  }

  // -------------------- 人员分类与排序 --------------------

  function normalizeMemberGroup(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim().slice(0, MEMBER_GROUP_NAME_MAX);
    if (!name || typeof raw.id !== 'string' || !raw.id) return null;
    return { id: raw.id, name: name, createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : Date.now() };
  }

  function getMemberGroups() {
    return cloneList(memberGroups);
  }

  // 人员所在分类：分类已被删除或从未分过类，都算「未分组」（null）
  function getMemberGroupId(member) {
    const gid = member && member.groupId;
    return gid && memberGroups.some(function (g) { return g.id === gid; }) ? gid : null;
  }

  // 人员显示顺序：按排序号，相同时按创建时间
  function compareMemberOrder(a, b) {
    const sa = Number.isFinite(a.sortOrder) ? a.sortOrder : Infinity;
    const sb = Number.isFinite(b.sortOrder) ? b.sortOrder : Infinity;
    if (sa !== sb) return sa - sb;
    return (a.createdAt || 0) - (b.createdAt || 0);
  }

  function checkMemberGroupName(name, exceptId) {
    const clean = String(name || '').trim();
    if (!clean) return { ok: false, message: '请输入分类名称' };
    if (clean.length > MEMBER_GROUP_NAME_MAX) return { ok: false, message: '分类名称最多 ' + MEMBER_GROUP_NAME_MAX + ' 个字' };
    if (clean === '全部人员' || clean === '未分组') return { ok: false, message: '「' + clean + '」是固定分类，请换个名称' };
    if (memberGroups.some(function (g) { return g.id !== exceptId && g.name === clean; })) {
      return { ok: false, message: '已有同名分类「' + clean + '」' };
    }
    return { ok: true, name: clean };
  }

  function createMemberGroup(name) {
    const check = checkMemberGroupName(name, null);
    if (!check.ok) return check;
    const group = { id: generateId('mgrp'), name: check.name, createdAt: Date.now() };
    memberGroups.push(group);
    writeStorage(MEMBER_GROUPS_KEY, memberGroups);
    return { ok: true, group: Object.assign({}, group) };
  }

  function renameMemberGroup(id, name) {
    const group = memberGroups.find(function (g) { return g.id === id; });
    if (!group) return { ok: false, message: '分类不存在，可能已被删除' };
    const check = checkMemberGroupName(name, id);
    if (!check.ok) return check;
    group.name = check.name;
    writeStorage(MEMBER_GROUPS_KEY, memberGroups);
    return { ok: true, group: Object.assign({}, group) };
  }

  // 删除分类只删分类本身，里面的人员移到「未分组」，不会删除人员档案
  function deleteMemberGroup(id) {
    const index = memberGroups.findIndex(function (g) { return g.id === id; });
    if (index === -1) return { ok: false, message: '分类不存在，可能已被删除' };
    const removed = memberGroups.splice(index, 1)[0];
    let moved = 0;
    members.forEach(function (m) {
      if (m.groupId === id) {
        m.groupId = null;
        moved += 1;
      }
    });
    writeStorage(MEMBER_GROUPS_KEY, memberGroups);
    if (moved) writeStorage(MEMBERS_KEY, members);
    return { ok: true, group: Object.assign({}, removed), movedCount: moved };
  }

  // 调整分类顺序：把 id 排到 beforeId 前面；beforeId 为空或找不到时排到最后（「未分组」始终在最后，不参与排序）
  function reorderMemberGroup(id, beforeId) {
    const index = memberGroups.findIndex(function (g) { return g.id === id; });
    if (index === -1) return null;
    const moving = memberGroups.splice(index, 1)[0];
    let to = beforeId && beforeId !== id ? memberGroups.findIndex(function (g) { return g.id === beforeId; }) : -1;
    if (to === -1) to = memberGroups.length;
    memberGroups.splice(to, 0, moving);
    writeStorage(MEMBER_GROUPS_KEY, memberGroups);
    return getMemberGroups();
  }

  // 把人员放到某个分类（groupId 为 null 表示未分组）：排在 beforeMemberId 前面；
  // 不给或找不到 beforeMemberId 时，排在该分类最后。之后重排所有人员的排序号。
  function placeMember(memberId, groupId, beforeMemberId) {
    const target = members.find(function (m) { return m.id === memberId; });
    if (!target) return null;
    const gid = groupId && memberGroups.some(function (g) { return g.id === groupId; }) ? groupId : null;
    const ordered = members.slice().sort(compareMemberOrder).filter(function (m) { return m !== target; });
    let index = beforeMemberId && beforeMemberId !== memberId
      ? ordered.findIndex(function (m) { return m.id === beforeMemberId; })
      : -1;
    if (index === -1) {
      let last = -1;
      ordered.forEach(function (m, i) { if (getMemberGroupId(m) === gid) last = i; });
      index = last === -1 ? ordered.length : last + 1;
    }
    ordered.splice(index, 0, target);
    target.groupId = gid;
    ordered.forEach(function (m, i) { m.sortOrder = i; });
    writeStorage(MEMBERS_KEY, members);
    return JSON.parse(JSON.stringify(target));
  }

  function getMemberById(id) {
    const found = members.find(function (m) { return m.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createMember(payload) {
    const name = (payload.name || '').trim();
    if (!name) return null;

    const now = Date.now();
    const type = payload.type === 'ai' ? 'ai' : 'human';
    const rank = MEMBER_RANKS[payload.rank] ? payload.rank : 'specialist';
    const role = MEMBER_RANKS[rank].label;
    const defaultModel = type === 'ai'
      ? (String(payload.defaultModel || '').trim() || null)
      : null;
    const perm = type === 'ai'
      ? (PERMISSION_LEVELS[payload.permissionLevel] ? payload.permissionLevel : 'ask_important')
      : null;
    const publishPermission = type === 'ai' ? normalizePublishPermission(payload.publishPermission) : null;
    const color = AVATAR_COLORS[members.length % AVATAR_COLORS.length];

    const modelMode = type === 'ai'
      ? (payload.modelMode === 'image' || payload.modelMode === 'tts' || payload.modelMode === 'local_tts' || payload.modelMode === 'cloud_tts' || payload.modelMode === 'video'
        ? payload.modelMode
        : (payload.isImageModel ? 'image' : 'text'))
      : 'text';
    const ttsVoice = (type === 'ai' && typeof payload.ttsVoice === 'string' && payload.ttsVoice.trim())
      ? payload.ttsVoice.trim()
      : 'Kore';
    const videoSize = (type === 'ai' && typeof payload.videoSize === 'string' && payload.videoSize.trim())
      ? payload.videoSize.trim()
      : '1280*720';
    const parsedVideoDur = parseInt(payload.videoDuration, 10);
    const videoDuration = (type === 'ai' && Number.isFinite(parsedVideoDur) && parsedVideoDur >= 2 && parsedVideoDur <= 15)
      ? parsedVideoDur
      : 5;

    const memberId = generateId('member');
    const employeeId = allocateEmployeeId('', memberId);
    if (!employeeId) return null;

    const member = {
      id: memberId,
      employeeId: employeeId,
      name: name,
      rank: rank,
      role: role,
      type: type,
      bio: (payload.bio || '').trim(),
      defaultModel: defaultModel,
      reasoningEffort: type === 'ai' ? normalizeReasoningEffort(payload.reasoningEffort) : '',
      modelMode: modelMode,
      isImageModel: modelMode === 'image',
      ttsVoice: ttsVoice,
      videoSize: videoSize,
      videoDuration: videoDuration,
      permissionLevel: perm,
      publishPermission: publishPermission,
      managerApprovalPermission: type === 'ai' ? normalizeManagerApproval(payload.managerApprovalPermission) : null,
      systemPrompt: type === 'ai' ? (payload.systemPrompt || '').trim() : '',
      avatarColor: color,
      avatarImage: typeof payload.avatarImage === 'string' ? payload.avatarImage : '',
      workspaceDir: buildWorkspaceDir(name, memberId, employeeId),
      groupId: payload.groupId && memberGroups.some(function (g) { return g.id === payload.groupId; }) ? payload.groupId : null,
      sortOrder: members.reduce(function (max, m) { return Number.isFinite(m.sortOrder) ? Math.max(max, m.sortOrder) : max; }, -1) + 1,
      createdAt: now,
      updatedAt: now,
    };

    saveSnapshot();
    members.push(member);
    upsertMemberIdRecord(member, 'active');
    writeStorage(MEMBERS_KEY, members);
    return JSON.parse(JSON.stringify(member));
  }

  function updateMember(id, payload) {
    const target = members.find(function (m) { return m.id === id; });
    if (!target) return null;

    const name = (payload.name || '').trim();
    if (!name) return null;

    saveSnapshot();
    // 员工永久编号一经生成即锁定，改名或修改其他信息时严禁变更
    const lockedEmpId = normalizeEmployeeId(target.employeeId) || allocateEmployeeId('', target.id);
    target.employeeId = lockedEmpId;

    const nameChanged = name !== target.name;
    const oldWorkspaceDir = target.workspaceDir || buildWorkspaceDir(target.name, target.id, lockedEmpId);
    const nextWorkspaceDir = nameChanged
      ? buildWorkspaceDir(name, target.id, lockedEmpId)
      : oldWorkspaceDir;

    const nextRank = MEMBER_RANKS[payload.rank] ? payload.rank : inferMemberRank(target);
    target.name = name;
    target.rank = nextRank;
    target.role = MEMBER_RANKS[nextRank].label;
    target.type = payload.type === 'ai' ? 'ai' : 'human';
    target.bio = (payload.bio || '').trim();
    target.defaultModel = target.type === 'ai'
      ? (String(payload.defaultModel || '').trim() || null)
      : null;
    target.reasoningEffort = target.type === 'ai'
      ? normalizeReasoningEffort('reasoningEffort' in payload ? payload.reasoningEffort : target.reasoningEffort)
      : '';
    const nextModelMode = target.type === 'ai'
      ? (payload.modelMode === 'image' || payload.modelMode === 'tts' || payload.modelMode === 'local_tts' || payload.modelMode === 'cloud_tts' || payload.modelMode === 'video'
        ? payload.modelMode
        : (payload.isImageModel ? 'image' : 'text'))
      : 'text';
    target.modelMode = nextModelMode;
    target.isImageModel = nextModelMode === 'image';
    target.ttsVoice = (target.type === 'ai' && typeof payload.ttsVoice === 'string' && payload.ttsVoice.trim())
      ? payload.ttsVoice.trim()
      : (target.ttsVoice || 'Kore');
    target.videoSize = (target.type === 'ai' && typeof payload.videoSize === 'string' && payload.videoSize.trim())
      ? payload.videoSize.trim()
      : (target.videoSize || '1280*720');
    const parsedNextVideoDur = parseInt(payload.videoDuration, 10);
    target.videoDuration = (target.type === 'ai' && Number.isFinite(parsedNextVideoDur) && parsedNextVideoDur >= 2 && parsedNextVideoDur <= 15)
      ? parsedNextVideoDur
      : (Number(target.videoDuration) || 5);
    target.permissionLevel = target.type === 'ai'
      ? (PERMISSION_LEVELS[payload.permissionLevel] ? payload.permissionLevel : 'ask_important')
      : null;
    target.publishPermission = target.type === 'ai'
      ? normalizePublishPermission(payload.publishPermission ?? target.publishPermission)
      : null;
    target.managerApprovalPermission = target.type === 'ai'
      ? normalizeManagerApproval(payload.managerApprovalPermission ?? target.managerApprovalPermission)
      : null;
    target.systemPrompt = target.type === 'ai' ? (payload.systemPrompt || '').trim() : '';
    if ('avatarImage' in payload) {
      target.avatarImage = typeof payload.avatarImage === 'string' ? payload.avatarImage : '';
    }
    target.workspaceDir = nextWorkspaceDir;
    target.updatedAt = Date.now();

    let tasksDirty = false;

    // 改名时同步迁移产出索引与关联任务中的工作目录引用
    if (nextWorkspaceDir !== oldWorkspaceDir) {
      if (Array.isArray(memberOutputs[oldWorkspaceDir])) {
        const migrated = memberOutputs[oldWorkspaceDir].map(function (item) {
          const cloned = JSON.parse(JSON.stringify(item));
          if (typeof cloned.relativePath === 'string') {
            cloned.relativePath = cloned.relativePath.replace(
              'workspaces/' + oldWorkspaceDir + '/',
              'workspaces/' + nextWorkspaceDir + '/'
            );
          }
          return cloned;
        });
        memberOutputs[nextWorkspaceDir] = migrated.concat(memberOutputs[nextWorkspaceDir] || []);
        delete memberOutputs[oldWorkspaceDir];
        writeStorage(MEMBER_OUTPUTS_KEY, memberOutputs);
      }

      tasks.forEach(function (t) {
        (t.inputs || []).forEach(function (input) {
          if (input.workspaceDir === oldWorkspaceDir) {
            input.workspaceDir = nextWorkspaceDir;
            tasksDirty = true;
          }
        });
        if (t.aiResult && t.aiResult.workspaceDir === oldWorkspaceDir) {
          t.aiResult.workspaceDir = nextWorkspaceDir;
          tasksDirty = true;
        }
        if (Array.isArray(t.executionLogs)) {
          t.executionLogs.forEach(function (log) {
            if (log.workspaceDir === oldWorkspaceDir) {
              log.workspaceDir = nextWorkspaceDir;
              tasksDirty = true;
            }
          });
        }
      });
      let templatesDirty = false;
      taskTemplates.forEach(function (tpl) {
        (tpl.inputs || []).forEach(function (input) {
          if (input.workspaceDir === oldWorkspaceDir) {
            input.workspaceDir = nextWorkspaceDir;
            templatesDirty = true;
          }
        });
      });
      if (templatesDirty) writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    }

    if (tasksDirty) {
      writeStorage(TASKS_KEY, tasks);
    }

    upsertMemberIdRecord(target, 'active');
    writeStorage(MEMBERS_KEY, members);
    return JSON.parse(JSON.stringify(target));
  }

  function deleteMember(id, options) {
    const opts = options || {};
    const index = members.findIndex(function (m) { return m.id === id; });
    if (index === -1) return null;

    saveSnapshot();
    const removed = members.splice(index, 1)[0];
    // 删除后永久保留该员工编号与历史档案记录，绝不复用
    upsertMemberIdRecord(removed, 'deleted');

    // 解除相关任务的指派引用
    tasks.forEach(function (t) {
      if (t.assigneeId === id) {
        t.assigneeId = null;
      }
    });

    if (opts.deleteFiles && removed.workspaceDir && memberOutputs[removed.workspaceDir]) {
      delete memberOutputs[removed.workspaceDir];
      writeStorage(MEMBER_OUTPUTS_KEY, memberOutputs);
    }

    writeStorage(MEMBERS_KEY, members);
    writeStorage(TASKS_KEY, tasks);
    return removed;
  }

  function getMemberOutputs(workspaceDir) {
    if (!workspaceDir || !Array.isArray(memberOutputs[workspaceDir])) {
      return [];
    }
    return cloneList(memberOutputs[workspaceDir]);
  }

  function addMemberOutput(workspaceDir, record) {
    if (!workspaceDir) return null;
    if (!Array.isArray(memberOutputs[workspaceDir])) {
      memberOutputs[workspaceDir] = [];
    }
    const item = {
      id: generateId('out'),
      taskId: record.taskId || '',
      taskTitle: String(record.taskTitle || '未命名任务'),
      folderName: String(record.folderName || ''),
      fileName: String(record.fileName || 'output.md'),
      relativePath: String(record.relativePath || ('workspaces/' + workspaceDir + '/outputs/output.md')),
      model: String(record.model || ''),
      content: String(record.content || ''),
      savedToDisk: Boolean(record.savedToDisk),
      createdAt: record.createdAt || Date.now(),
    };
    memberOutputs[workspaceDir].unshift(item);
    // 保留最近 50 份本地索引，避免 localStorage 过度膨胀
    if (memberOutputs[workspaceDir].length > 50) {
      memberOutputs[workspaceDir] = memberOutputs[workspaceDir].slice(0, 50);
    }
    writeStorage(MEMBER_OUTPUTS_KEY, memberOutputs);
    return JSON.parse(JSON.stringify(item));
  }

  function deleteMemberOutputs(workspaceDir) {
    if (!workspaceDir) return;
    if (memberOutputs[workspaceDir]) {
      delete memberOutputs[workspaceDir];
      writeStorage(MEMBER_OUTPUTS_KEY, memberOutputs);
    }
  }

  // -------------------- 任务类别 CRUD --------------------

  function getCategories() {
    return cloneList(categories);
  }

  function getCategoryById(id) {
    const found = categories.find(function (c) { return c.id === id; });
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  function createCategory(payload) {
    const name = (payload.name || '').trim();
    if (!name) return { error: '请输入任务类别名称' };

    const dup = categories.some(function (c) {
      return c.name.toLowerCase() === name.toLowerCase();
    });
    if (dup) return { error: '该任务类别已存在' };

    const color = (payload.color || CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length].hex).trim();
    const cat = {
      id: generateId('cat'),
      name: name,
      color: color,
      createdAt: Date.now(),
    };

    saveSnapshot();
    categories.push(cat);
    writeStorage(CATEGORIES_KEY, categories);
    return { data: JSON.parse(JSON.stringify(cat)) };
  }

  function isBuiltinCategory(id) {
    const found = categories.find(function (c) { return c && c.id === id; });
    return Boolean(found && found.builtin);
  }

  function deleteCategory(id) {
    const index = categories.findIndex(function (c) { return c.id === id; });
    if (index === -1) return null;
    if (categories[index].builtin) return null; // 系统内置类别不可删除

    saveSnapshot();
    const removed = categories.splice(index, 1)[0];

    tasks.forEach(function (t) {
      if (t.categoryId === id) {
        t.categoryId = null;
      }
    });

    writeStorage(CATEGORIES_KEY, categories);
    writeStorage(TASKS_KEY, tasks);
    return removed;
  }

  // -------------------- 撤销 / 配置 / 主题 --------------------

  function undo() {
    if (!lastSnapshot) return false;
    tasks = cloneList(lastSnapshot.tasks);
    members = cloneList(lastSnapshot.members);
    if (Array.isArray(lastSnapshot.taskTemplates)) {
      taskTemplates = cloneList(lastSnapshot.taskTemplates);
      writeStorage(TASK_TEMPLATES_KEY, taskTemplates);
    }
    if (Array.isArray(lastSnapshot.categories)) {
      categories = cloneList(lastSnapshot.categories);
      writeStorage(CATEGORIES_KEY, categories);
    }
    if (Array.isArray(lastSnapshot.memos)) {
      writeStorage(MEMOS_KEY, lastSnapshot.memos);
    }
    lastSnapshot = null;
    // 撤销恢复被删成员时，将编号簿中对应编号状态同步回 active（其他已删编号仍永久保留）
    members.forEach(function (m) {
      if (m && m.employeeId) upsertMemberIdRecord(m, 'active');
    });
    writeStorage(TASKS_KEY, tasks);
    writeStorage(MEMBERS_KEY, members);
    return true;
  }

  function getGeminiConfig() {
    return JSON.parse(JSON.stringify(geminiConfig || getDefaultGeminiConfig()));
  }

  function syncMembersWithModelPool() {
    const pool = getEnabledModels();
    let memberChanged = false;
    members.forEach(function (m) {
      if (m.type === 'ai' && m.defaultModel && !pool.includes(m.defaultModel)) {
        m.defaultModel = null;
        memberChanged = true;
      }
    });
    if (memberChanged) {
      writeStorage(MEMBERS_KEY, members);
    }
  }

  function setGeminiConfig(next) {
    const defaults = getDefaultGeminiConfig();
    const prevFetched = (geminiConfig && geminiConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    geminiConfig = {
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
    writeStorage(GEMINI_KEY, geminiConfig);
    syncMembersWithModelPool();
    return getGeminiConfig();
  }

  function getDeepSeekConfig() {
    return JSON.parse(JSON.stringify(deepseekConfig || getDefaultDeepSeekConfig()));
  }

  function setDeepSeekConfig(next) {
    const defaults = getDefaultDeepSeekConfig();
    const prevFetched = (deepseekConfig && deepseekConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    deepseekConfig = {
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
    writeStorage(DEEPSEEK_KEY, deepseekConfig);
    syncMembersWithModelPool();
    return getDeepSeekConfig();
  }

  function getOpenAIConfig() {
    return JSON.parse(JSON.stringify(openaiConfig || getDefaultOpenAIConfig()));
  }

  function setOpenAIConfig(next) {
    const defaults = getDefaultOpenAIConfig();
    const prevFetched = (openaiConfig && openaiConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    openaiConfig = {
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
    writeStorage(OPENAI_KEY, openaiConfig);
    syncMembersWithModelPool();
    return getOpenAIConfig();
  }

  function getFalConfig() {
    return JSON.parse(JSON.stringify(falConfig || getDefaultFalConfig()));
  }

  function setFalConfig(next) {
    const defaults = getDefaultFalConfig();
    const prevFetched = (falConfig && falConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    falConfig = {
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
    writeStorage(FAL_KEY, falConfig);
    syncMembersWithModelPool();
    return getFalConfig();
  }

  function getAliyunConfig() {
    return JSON.parse(JSON.stringify(aliyunConfig || getDefaultAliyunConfig()));
  }

  function setAliyunConfig(next) {
    const defaults = getDefaultAliyunConfig();
    const prevFetched = (aliyunConfig && aliyunConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;

    aliyunConfig = {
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
    writeStorage(ALIYUN_KEY, aliyunConfig);
    syncMembersWithModelPool();
    return getAliyunConfig();
  }

  function getAgyCliConfig() {
    return JSON.parse(JSON.stringify(agyCliConfig || getDefaultAgyCliConfig()));
  }

  function setAgyCliConfig(next) {
    const defaults = getDefaultAgyCliConfig();
    const prevFetched = (agyCliConfig && agyCliConfig.fetchedModels) || [];
    const fetched = Array.isArray(next.fetchedModels) ? normalizeFetchedModels(next.fetchedModels) : prevFetched;
    const normalizedEnabled = dedupeModelList((next.enabledModels || []).map(function (m) {
      const raw = typeof m === 'string' ? m.trim() : '';
      if (!raw) return '';
      return raw.toLowerCase().indexOf('agy:') === 0 ? raw : ('agy:' + raw);
    }));

    agyCliConfig = {
      mode: 'proxy',
      apiKey: '',
      baseUrl: typeof next.baseUrl === 'string' ? next.baseUrl.trim() : '',
      proxyUrl: defaults.proxyUrl,
      enabledModels: normalizedEnabled,
      fetchedModels: fetched,
    };
    writeStorage(AGY_CLI_KEY, agyCliConfig);
    syncMembersWithModelPool();
    return getAgyCliConfig();
  }

  function setProviderFetchedModels(provider, modelsList) {
    const normalized = normalizeFetchedModels(modelsList);
    recordFetchedReasoning(provider, modelsList);
    if (provider === 'agy_cli') {
      if (!agyCliConfig) agyCliConfig = getDefaultAgyCliConfig();
      agyCliConfig.fetchedModels = normalized;
      writeStorage(AGY_CLI_KEY, agyCliConfig);
      return getAgyCliConfig();
    }
    if (provider === 'deepseek') {
      if (!deepseekConfig) deepseekConfig = getDefaultDeepSeekConfig();
      deepseekConfig.fetchedModels = normalized;
      writeStorage(DEEPSEEK_KEY, deepseekConfig);
      return getDeepSeekConfig();
    }
    if (provider === 'openai') {
      if (!openaiConfig) openaiConfig = getDefaultOpenAIConfig();
      openaiConfig.fetchedModels = normalized;
      writeStorage(OPENAI_KEY, openaiConfig);
      return getOpenAIConfig();
    }
    if (provider === 'fal') {
      if (!falConfig) falConfig = getDefaultFalConfig();
      falConfig.fetchedModels = normalized;
      writeStorage(FAL_KEY, falConfig);
      return getFalConfig();
    }
    if (provider === 'aliyun') {
      if (!aliyunConfig) aliyunConfig = getDefaultAliyunConfig();
      aliyunConfig.fetchedModels = normalized;
      writeStorage(ALIYUN_KEY, aliyunConfig);
      return getAliyunConfig();
    }
    if (!geminiConfig) geminiConfig = getDefaultGeminiConfig();
    geminiConfig.fetchedModels = normalized;
    writeStorage(GEMINI_KEY, geminiConfig);
    return getGeminiConfig();
  }

  function getDashboardBg() {
    try {
      return storage().getItem(DASHBOARD_BG_KEY) || '';
    } catch (err) {
      return '';
    }
  }

  function setDashboardBg(dataUrl) {
    try {
      if (!dataUrl) {
        storage().removeItem(DASHBOARD_BG_KEY);
      } else {
        storage().setItem(DASHBOARD_BG_KEY, dataUrl);
      }
      return true;
    } catch (err) {
      console.warn('背景图保存失败（可能超出存储上限）:', err);
      return false;
    }
  }

  function getWeatherCity() {
    try {
      return storage().getItem(WEATHER_CITY_KEY) || '北京';
    } catch (err) {
      return '北京';
    }
  }

  // 分段配音选定的音色：每个配音引擎（gemini / qwen / piper）最多选一个，没选的执行时用引擎默认音色。
  // 本地服务执行「分段配音」工具时读同一份设置（server.py 的 store_narration_voices）。
  const NARRATION_ENGINES = ['gemini', 'qwen', 'piper'];

  function getNarrationVoices() {
    let saved = null;
    try {
      const raw = storage().getItem(NARRATION_VOICES_KEY);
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
    writeStorage(NARRATION_VOICES_KEY, next);
    return next;
  }

  // AI 批量生图设置（设置管理 → 工具设置 → AI 批量生图 →「生图设置」）：优先模型与次优先模型
  const BATCH_IMAGE_MODEL_RE = /^(?:qwen[\w.-]*image[\w.-]*|z-image[\w.-]*|wan[\w.-]*image[\w.-]*|fal-ai\/[\w./-]+|fal\/[\w./-]+|[\w.-]+\/[\w./-]+)$/i;
  const BATCH_IMAGE_DEFAULT_ORDER = ['qwen-image-3.0', 'qwen-image-3.0-pro', 'z-image-turbo', 'fal-ai/z-image/turbo', 'fal/z-image-turbo'];

  function isSupportedBatchImageModel(modelId) {
    const text = String(modelId || '').trim();
    if (!text) return false;
    if (falConfig && Array.isArray(falConfig.enabledModels) && falConfig.enabledModels.indexOf(text) !== -1) {
      return true;
    }
    return BATCH_IMAGE_MODEL_RE.test(text);
  }

  function getAvailableBatchImageModels() {
    const falList = falConfig && Array.isArray(falConfig.enabledModels) ? falConfig.enabledModels : [];
    const aliList = aliyunConfig && Array.isArray(aliyunConfig.enabledModels) ? aliyunConfig.enabledModels : [];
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
      const raw = storage().getItem(IMAGE_GEN_SETTINGS_KEY);
      return normalizeImageGenSettings(raw ? JSON.parse(raw) : null);
    } catch (err) {
      return { primaryModel: '', secondaryModel: '' };
    }
  }

  function setImageGenSettings(patch) {
    const current = getImageGenSettings();
    const merged = Object.assign({}, current, patch && typeof patch === 'object' ? patch : {});
    const next = normalizeImageGenSettings(merged);
    writeStorage(IMAGE_GEN_SETTINGS_KEY, next);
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
    BATCH_IMAGE_DEFAULT_ORDER.forEach(function (id) { pushUnique(findEnabled(id)); });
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
      const raw = storage().getItem(BRIEFING_MOTION_KEY);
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
    writeStorage(BRIEFING_MOTION_KEY, next);
    return next;
  }

  function resetBriefingMotion() {
    const defaults = {};
    BRIEFING_MOTION_FIELDS.forEach(function (field) { defaults[field.key] = field.defaultValue; });
    writeStorage(BRIEFING_MOTION_KEY, defaults);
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
      const raw = storage().getItem(BRIEFING_TYPE_KEY);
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
    writeStorage(BRIEFING_TYPE_KEY, next);
    return next;
  }

  function resetBriefingType() {
    const defaults = {};
    BRIEFING_TYPE_FIELDS.forEach(function (field) { defaults[field.key] = field.defaultValue; });
    writeStorage(BRIEFING_TYPE_KEY, defaults);
    return defaults;
  }

  function setWeatherCity(city) {
    const clean = (city || '').trim() || '北京';
    try {
      storage().setItem(WEATHER_CITY_KEY, clean);
    } catch (err) {
      // ignore
    }
    return clean;
  }

  function getPreferences() {
    let saved = null;
    try {
      const raw = storage().getItem(PREFERENCES_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (err) {
      saved = null;
    }
    const prefs = {};
    Object.keys(PREFERENCE_DEFAULTS).forEach(function (key) {
      const value = saved && typeof saved === 'object' ? Number(saved[key]) : NaN;
      prefs[key] = PREFERENCE_CHOICES[key].indexOf(value) !== -1 ? value : PREFERENCE_DEFAULTS[key];
    });
    return prefs;
  }

  function setPreferences(patch) {
    const next = getPreferences();
    Object.keys(patch || {}).forEach(function (key) {
      if (!PREFERENCE_CHOICES[key]) return;
      const value = Number(patch[key]);
      if (PREFERENCE_CHOICES[key].indexOf(value) !== -1) next[key] = value;
    });
    writeStorage(PREFERENCES_KEY, next);
    return next;
  }

  // 已完成多久后自动归档；0 表示不自动归档
  function getAutoArchiveMs() {
    return getPreferences().autoArchiveDays * DAY_MS;
  }

  // 已删除任务在表盘保留多久（到期只隐藏，数据库不清理）
  function getDeletedRetentionMs() {
    return getPreferences().deletedRetentionDays * DAY_MS;
  }

  function getTheme() {
    try {
      const saved = storage().getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (err) {
      // ignore
    }
    return 'light';
  }

  function setTheme(theme) {
    const valid = theme === 'dark' ? 'dark' : 'light';
    try {
      storage().setItem(THEME_KEY, valid);
    } catch (err) {
      // ignore
    }
    return valid;
  }

  Workbench.STATUS = STATUS;
  Workbench.STATUS_META = STATUS_META;
  Workbench.AUTO_ARCHIVE_DAYS = AUTO_ARCHIVE_DAYS;
  Workbench.DELETED_RETENTION_DAYS = DELETED_RETENTION_DAYS;
  Workbench.DELETED_RETENTION_MS = DELETED_RETENTION_MS;
  Workbench.PREFERENCE_DEFAULTS = PREFERENCE_DEFAULTS;
  Workbench.PREFERENCE_CHOICES = PREFERENCE_CHOICES;
  Workbench.PRIORITY_META = PRIORITY_META;
  Workbench.TASK_LEVELS = TASK_LEVELS;
  Workbench.PERMISSION_LEVELS = PERMISSION_LEVELS;
  Workbench.DELIVERY_FORMATS = DELIVERY_FORMATS;
  Workbench.MEMBER_RANKS = MEMBER_RANKS;
  Workbench.PUBLISH_PERMISSIONS = PUBLISH_PERMISSIONS;
  Workbench.MANAGER_APPROVAL_PERMISSIONS = MANAGER_APPROVAL_PERMISSIONS;
  Workbench.CATEGORY_COLORS = CATEGORY_COLORS;

  Workbench.store = {
    load: load,
    applyRemoteChanges: applyRemoteChanges,
    sweepAutoArchive: sweepAutoArchive,
    isRecurringTask: isRecurringTask,
    hasUnmodifiedSuccessfulExecution: hasUnmodifiedSuccessfulExecution,
    formatScheduleLabel: formatScheduleLabel,
    markScheduleTriggered: markScheduleTriggered,
    getModelProvider: getModelProvider,
    getModelDisplayMeta: getModelDisplayMeta,
    getMemberModelId: getMemberModelId,
    getEnabledModels: getEnabledModels,
    getTasks: getTasks,
    getTaskById: getTaskById,
    createTask: createTask,
    createPublishedTasksFromManager: createPublishedTasksFromManager,
    getDelegationIssue: getDelegationIssue,
    beginSupervisorReview: beginSupervisorReview,
    finishSupervisorReview: finishSupervisorReview,
    getSubtasksOf: getSubtasksOf,
    getParentTaskProgress: getParentTaskProgress,
    syncParentMainTaskProgress: syncParentMainTaskProgress,
    moveTask: moveTask,
    canSubmitTaskForReview: canSubmitTaskForReview,
    confirmTaskReview: confirmTaskReview,
    getRunDelivery: getRunDelivery,
    getGroupStepFolder: getGroupStepFolder,
    getProjectDelivery: getProjectDelivery,
    getProjects: getProjects,
    upsertProject: upsertProject,
    renameProject: renameProject,
    removeProject: removeProject,
    updateTask: updateTask,
    saveTaskAiResult: saveTaskAiResult,
    startTaskExecution: startTaskExecution,
    canStopTaskExecution: canStopTaskExecution,
    cancelTaskRuns: cancelTaskRuns,
    resolveLogsRoundSteps: resolveLogsRoundSteps,
    getRunInputDiff: getRunInputDiff,
    attachJobIdToLog: attachJobIdToLog,
    markBackendSubmission: markBackendSubmission,
    createTaskGroup: createTaskGroup,
    updateTaskGroup: updateTaskGroup,
    setTaskGroupAutoWorkflow: setTaskGroupAutoWorkflow,
    autoWorkflowBlocker: autoWorkflowBlocker,
    resetTaskGroup: resetTaskGroup,
    prepareGroupExecution: prepareGroupExecution,
    rewindTaskGroup: rewindTaskGroup,
    getGroupRewindStaleSteps: getGroupRewindStaleSteps,
    groupStepRelays: groupStepRelays,
    getGroupActiveItem: getGroupActiveItem,
    getCompletionEvent: getCompletionEvent,
    buildGroupRefInputs: buildGroupRefInputs,
    getGroupTemplates: getGroupTemplates,
    saveGroupTemplate: saveGroupTemplate,
    deleteGroupTemplate: deleteGroupTemplate,
    materializeGroupTemplate: materializeGroupTemplate,
    updateRunningLogProgress: updateRunningLogProgress,
    completeTaskExecution: completeTaskExecution,
    failTaskExecution: failTaskExecution,
    reportTaskError: reportTaskError,
    resolveTaskError: resolveTaskError,
    requestTaskApproval: requestTaskApproval,
    resolveTaskApproval: resolveTaskApproval,
    deleteTask: deleteTask,
    restoreTask: restoreTask,
    getMemberGroups: getMemberGroups,
    getMemberGroupId: getMemberGroupId,
    compareMemberOrder: compareMemberOrder,
    createMemberGroup: createMemberGroup,
    renameMemberGroup: renameMemberGroup,
    deleteMemberGroup: deleteMemberGroup,
    reorderMemberGroup: reorderMemberGroup,
    placeMember: placeMember,
    setTaskStarred: setTaskStarred,
    permanentlyDeleteTask: permanentlyDeleteTask,
    archiveAllDone: archiveAllDone,
    getTaskTemplates: getTaskTemplates,
    getTaskTemplateById: getTaskTemplateById,
    createTaskTemplate: createTaskTemplate,
    createTaskTemplateFromTask: createTaskTemplateFromTask,
    updateTaskTemplate: updateTaskTemplate,
    deleteTaskTemplate: deleteTaskTemplate,
    getMembers: getMembers,
    resolveReasoning: resolveReasoning,
    getModelReasoning: getModelReasoning,
    getReasoningOptions: getReasoningOptions,
    reasoningLabel: reasoningLabel,
    setModelReasoning: setModelReasoning,
    normalizeDeliveryContract: normalizeDeliveryContract,
    resolveDeliveryContract: resolveDeliveryContract,
    describeDeliveryContract: describeDeliveryContract,
    getMemberById: getMemberById,
    createMember: createMember,
    updateMember: updateMember,
    deleteMember: deleteMember,
    peekNextEmployeeId: peekNextEmployeeId,
    getMemberIdRegistry: getMemberIdRegistry,
    mergeExternalMemberIdRegistry: mergeExternalMemberIdRegistry,
    findMemberRecordByEmployeeId: findMemberRecordByEmployeeId,
    buildWorkspaceDir: buildWorkspaceDir,
    getMemberOutputs: getMemberOutputs,
    addMemberOutput: addMemberOutput,
    deleteMemberOutputs: deleteMemberOutputs,
    getCategories: getCategories,
    getCategoryById: getCategoryById,
    createCategory: createCategory,
    deleteCategory: deleteCategory,
    isBuiltinCategory: isBuiltinCategory,
    undo: undo,
    getGeminiConfig: getGeminiConfig,
    setGeminiConfig: setGeminiConfig,
    getDeepSeekConfig: getDeepSeekConfig,
    setDeepSeekConfig: setDeepSeekConfig,
    getAliyunConfig: getAliyunConfig,
    setAliyunConfig: setAliyunConfig,
    getOpenAIConfig: getOpenAIConfig,
    setOpenAIConfig: setOpenAIConfig,
    getFalConfig: getFalConfig,
    setFalConfig: setFalConfig,
    getAgyCliConfig: getAgyCliConfig,
    setAgyCliConfig: setAgyCliConfig,
    setProviderFetchedModels: setProviderFetchedModels,
    getDashboardBg: getDashboardBg,
    setDashboardBg: setDashboardBg,
    getWeatherCity: getWeatherCity,
    setWeatherCity: setWeatherCity,
    getTheme: getTheme,
    setTheme: setTheme,
    getPreferences: getPreferences,
    getNarrationVoices: getNarrationVoices,
    isSupportedBatchImageModel: isSupportedBatchImageModel,
    getAvailableBatchImageModels: getAvailableBatchImageModels,
    getImageGenSettings: getImageGenSettings,
    setImageGenSettings: setImageGenSettings,
    resolveBatchImageModelPriority: resolveBatchImageModelPriority,
    getBriefingMotionFields: getBriefingMotionFields,
    getBriefingMotion: getBriefingMotion,
    setBriefingMotion: setBriefingMotion,
    resetBriefingMotion: resetBriefingMotion,
    getBriefingTypeFields: getBriefingTypeFields,
    getBriefingType: getBriefingType,
    setBriefingType: setBriefingType,
    resetBriefingType: resetBriefingType,
    setNarrationVoice: setNarrationVoice,
    setPreferences: setPreferences,
    getAutoArchiveMs: getAutoArchiveMs,
    getMemos: getMemos,
    memoTitle: memoTitle,
    createMemo: createMemo,
    updateMemoContent: updateMemoContent,
    deleteMemo: deleteMemo,
    moveMemo: moveMemo,
    getDeletedRetentionMs: getDeletedRetentionMs,
    getDeletedTaskTimestamp: getDeletedTaskTimestamp,
    isDeletedTaskVisible: isDeletedTaskVisible,
    rebindPromptTemplateFile: rebindPromptTemplateFile,
    getDeletedOutputPlan: getDeletedOutputPlan,
    getTaskSpacePlan: getTaskSpacePlan,
    clearDeletedOutputRecords: clearDeletedOutputRecords,
    discardUndo: discardUndo,
  };
})(window);

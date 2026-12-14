window.Workbench.storeModules = {};
window.Workbench.storeModules.constants = function () {
  'use strict';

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

  return {
    TASKS_KEY, TASK_CODE_REGISTRY_KEY, TASK_TEMPLATES_KEY, MEMBERS_KEY, MEMBER_GROUPS_KEY,
    MEMBER_GROUP_NAME_MAX, MEMBER_ID_REGISTRY_KEY, EMPLOYEE_ID_MIN, EMPLOYEE_ID_MAX,
    CATEGORIES_KEY, GEMINI_KEY, DEEPSEEK_KEY, OPENAI_KEY, ALIYUN_KEY, FAL_KEY, AGY_CLI_KEY,
    DASHBOARD_BG_KEY, WEATHER_CITY_KEY, THEME_KEY, PREFERENCES_KEY, NARRATION_VOICES_KEY,
    IMAGE_GEN_SETTINGS_KEY, BRIEFING_MOTION_KEY, BRIEFING_TYPE_KEY, MODEL_REASONING_KEY,
    MEMBER_OUTPUTS_KEY, SEED_CLEANED_KEY, PRESET_MODELS_CLEANED_KEY, ERROR_TEST_INJECTED_KEY,
    LEGACY_SEED_TITLES, AUTO_ARCHIVE_DAYS, DELETED_RETENTION_DAYS, DELETED_RETENTION_MS,
    DAY_MS, PREFERENCE_DEFAULTS, PREFERENCE_CHOICES, STATUS, STATUS_META, PRIORITY_META,
    TASK_LEVELS, AVATAR_COLORS, MEMBER_RANKS, PUBLISH_PERMISSIONS,
    MANAGER_APPROVAL_PERMISSIONS, PERMISSION_LEVELS, CATEGORY_COLORS, BUILTIN_CATEGORIES
  };
};

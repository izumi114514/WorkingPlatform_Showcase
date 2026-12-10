// 界面公共部分：跨板块共享的状态、页面元素缓存、时间与时长格式化、提示条、视图切换、定时控件、类别与指派下拉等。必须最先加载。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = (Workbench.uiParts = Workbench.uiParts || {});
  const S = (U.state = U.state || {});

  // 来自其他文件的函数
  function ensureMarketAutoTicker() { return U.ensureMarketAutoTicker.apply(this, arguments); }
  function loadMarketDashboard() { return U.loadMarketDashboard.apply(this, arguments); }
  function openTaskModal() { return U.openTaskModal.apply(this, arguments); }
  function renderAll() { return U.renderAll.apply(this, arguments); }
  function renderMarketDashboard() { return U.renderMarketDashboard.apply(this, arguments); }
  function renderTemplateManagerList() { return U.renderTemplateManagerList.apply(this, arguments); }
  function updateDashboardClock() { return U.updateDashboardClock.apply(this, arguments); }

  const els = {};
  S.currentView = 'all';
  S.categoryFilter = '';

  // 新建任务状态
  S.createPriority = 'normal';
  S.createTaskLevel = 'main';

  // 任务弹窗状态
  S.modalTaskId = null;
  S.modalTaskLevel = 'main';
  S.purgeConfirmStep = 1;
  S.historyFilter = 'all';
  const expandedHistoryRounds = new Set();
  const runningAiTaskIds = {};
  S.pendingTaskReview = null;
  let liveTimerInterval = null;
  S.memberFormType = 'ai';
  S.createPromptAssets = [];
  S.modalPromptAssets = [];
  S.promptAssetPickerTarget = 'create';
  S.draftPromptAssets = [];
  S.memberFormAvatar = '';

  function getProviderMeta(provider) {
    if (provider === 'agy_cli') {
      return {
        key: 'agy_cli',
        brand: 'Antigravity CLI',
        title: 'Antigravity CLI（本机套餐额度）配置',
        keyLabel: '无需 API Key',
        keyPlaceholder: '直接复用本机 agy 登录态，无需填写 API Key',
        baseLabel: 'agy CLI 可执行路径（留空自动检测）',
        basePlaceholder: '留空将自动检测 D:\\antigravityCLI\\bin\\agy.exe 或系统 PATH',
        envName: 'AGY_CLI_PATH',
        route: '/api/agy-cli',
        isCli: true,
      };
    }
    if (provider === 'deepseek') {
      return {
        key: 'deepseek',
        brand: 'DeepSeek',
        title: 'DeepSeek 模型配置',
        keyLabel: 'DeepSeek API Key',
        keyPlaceholder: '请输入 DeepSeek API Key（sk-...，仅保存在本地浏览器）',
        baseLabel: 'API Base URL（可选中转地址）',
        basePlaceholder: 'https://api.deepseek.com',
        envName: 'DEEPSEEK_API_KEY',
        route: '/api/deepseek',
      };
    }
    if (provider === 'openai') {
      return {
        key: 'openai',
        brand: 'OpenAI',
        title: 'OpenAI 模型配置',
        keyLabel: 'OpenAI API Key',
        keyPlaceholder: '请输入 OpenAI API Key（sk-...，仅保存在本地浏览器）',
        baseLabel: 'API Base URL（可选中转地址）',
        basePlaceholder: 'https://api.openai.com/v1',
        envName: 'OPENAI_API_KEY',
        route: '/api/openai',
      };
    }
    if (provider === 'fal') {
      return {
        key: 'fal',
        brand: 'fal.ai',
        title: 'fal.ai 模型配置',
        keyLabel: 'fal.ai API Key',
        keyPlaceholder: '请输入 fal.ai API Key（仅保存在本地）',
        baseLabel: 'API Base URL（可选中转/反代地址）',
        basePlaceholder: 'https://fal.run',
        envName: 'FAL_KEY',
        route: '/api/fal',
      };
    }
    if (provider === 'aliyun') {
      return {
        key: 'aliyun',
        brand: '阿里云百炼',
        title: '阿里云百炼（通义/万相）模型配置',
        keyLabel: '阿里云百炼 API Key',
        keyPlaceholder: '请输入百炼 API Key（sk-...，仅保存在本地浏览器）',
        baseLabel: 'API Base URL（可选中转地址）',
        basePlaceholder: 'https://dashscope.aliyuncs.com（可选业务空间专属域名）',
        envName: 'ALIYUN_API_KEY',
        route: '/api/aliyun',
      };
    }
    return {
      key: 'gemini',
      brand: 'Gemini',
      title: 'Google Gemini 模型配置',
      keyLabel: 'Gemini API Key',
      keyPlaceholder: '请输入 Gemini API Key（仅保存在本地浏览器）',
      baseLabel: 'API Base URL（可选中转地址）',
      basePlaceholder: 'https://generativelanguage.googleapis.com/v1beta',
      envName: 'GEMINI_API_KEY',
      route: '/api/gemini',
    };
  }

  function getProviderConfigFromStore(provider) {
    if (provider === 'agy_cli') return Workbench.store.getAgyCliConfig();
    if (provider === 'deepseek') return Workbench.store.getDeepSeekConfig();
    if (provider === 'openai') return Workbench.store.getOpenAIConfig();
    if (provider === 'fal') return Workbench.store.getFalConfig();
    if (provider === 'aliyun') return Workbench.store.getAliyunConfig();
    return Workbench.store.getGeminiConfig();
  }
  let toastTimer = null;

  function cacheElements() {
    Object.assign(els, {
      currentDate: document.getElementById('currentDate'),
      viewTabs: Array.prototype.slice.call(document.querySelectorAll('.view-tab')),
      homeDashboardCard: document.getElementById('homeDashboardCard'),
      dashboardVisual: document.getElementById('dashboardVisual'),
      dashboardBgInput: document.getElementById('dashboardBgInput'),
      uploadDashboardBgBtn: document.getElementById('uploadDashboardBgBtn'),
      resetDashboardBgBtn: document.getElementById('resetDashboardBgBtn'),
      dashboardGreeting: document.getElementById('dashboardGreeting'),
      dashboardPulseText: document.getElementById('dashboardPulseText'),
      dashClockWeekday: document.getElementById('dashClockWeekday'),
      dashClockTime: document.getElementById('dashClockTime'),
      dashClockDate: document.getElementById('dashClockDate'),
      dashWeatherCity: document.getElementById('dashWeatherCity'),
      dashWeatherEditBtn: document.getElementById('dashWeatherEditBtn'),
      dashWeatherRefreshBtn: document.getElementById('dashWeatherRefreshBtn'),
      dashWeatherCityForm: document.getElementById('dashWeatherCityForm'),
      dashWeatherRegionSelect: document.getElementById('dashWeatherRegionSelect'),
      dashWeatherCitySelect: document.getElementById('dashWeatherCitySelect'),
      dashWeatherCityInput: document.getElementById('dashWeatherCityInput'),
      dashWeatherCityCancel: document.getElementById('dashWeatherCityCancel'),
      dashWeatherIcon: document.getElementById('dashWeatherIcon'),
      dashWeatherTemp: document.getElementById('dashWeatherTemp'),
      dashWeatherCondition: document.getElementById('dashWeatherCondition'),
      dashWeatherMeta: document.getElementById('dashWeatherMeta'),
      dashApprovalCount: document.getElementById('dashApprovalCount'),
      dashApprovalList: document.getElementById('dashApprovalList'),
      dashModelsRefreshBtn: document.getElementById('dashModelsRefreshBtn'),
      dashModelsConfigBtn: document.getElementById('dashModelsConfigBtn'),
      dashModelsList: document.getElementById('dashModelsList'),
      taskModuleCard: document.getElementById('taskModuleCard'),
      memberModuleCard: document.getElementById('memberModuleCard'),
      statCallableTools: document.getElementById('statCallableTools'),
      toolsSyncStatus: document.getElementById('toolsSyncStatus'),
      toolsFilterPills: document.getElementById('toolsFilterPills'),
      toolsRefreshBtn: document.getElementById('toolsRefreshBtn'),
      environmentDialog: document.getElementById('environmentDialog'),
      environmentOpenBtn: document.getElementById('environmentOpenBtn'),
      environmentRefreshBtn: document.getElementById('environmentRefreshBtn'),
      environmentStatus: document.getElementById('environmentStatus'),
      environmentResults: document.getElementById('environmentResults'),
      environmentRequired: document.getElementById('environmentRequired'),
      environmentRecommended: document.getElementById('environmentRecommended'),
      environmentStartupNotice: document.getElementById('environmentStartupNotice'),
      environmentStartupMessage: document.getElementById('environmentStartupMessage'),
      environmentStartupOpenBtn: document.getElementById('environmentStartupOpenBtn'),
      toolsCatalogList: document.getElementById('toolsCatalogList'),
      narrationVoiceDialog: document.getElementById('narrationVoiceDialog'),
      narrationVoiceEngines: document.getElementById('narrationVoiceEngines'),
      narrationVoiceSearch: document.getElementById('narrationVoiceSearch'),
      narrationVoiceModel: document.getElementById('narrationVoiceModel'),
      narrationVoiceFeedback: document.getElementById('narrationVoiceFeedback'),
      narrationVoiceEmpty: document.getElementById('narrationVoiceEmpty'),
      narrationVoiceList: document.getElementById('narrationVoiceList'),
      imageGenSettingsDialog: document.getElementById('imageGenSettingsDialog'),
      imageGenEffectiveSummary: document.getElementById('imageGenEffectiveSummary'),
      imageGenSettingsFeedback: document.getElementById('imageGenSettingsFeedback'),
      imageGenPrimarySelect: document.getElementById('imageGenPrimarySelect'),
      imageGenSecondarySelect: document.getElementById('imageGenSecondarySelect'),
      imageGenOpenConfigBtn: document.getElementById('imageGenOpenConfigBtn'),
      imageGenModelsEmpty: document.getElementById('imageGenModelsEmpty'),
      imageGenModelList: document.getElementById('imageGenModelList'),
      imageGenSettingsCancelBtn: document.getElementById('imageGenSettingsCancelBtn'),
      imageGenSettingsSaveBtn: document.getElementById('imageGenSettingsSaveBtn'),
      projectFontsDialog: document.getElementById('projectFontsDialog'),
      projectFontsSummary: document.getElementById('projectFontsSummary'),
      projectFontsSearch: document.getElementById('projectFontsSearch'),
      projectFontsOpenFolderBtn: document.getElementById('projectFontsOpenFolderBtn'),
      projectFontsRefreshBtn: document.getElementById('projectFontsRefreshBtn'),
      projectFontsEmpty: document.getElementById('projectFontsEmpty'),
      projectFontsList: document.getElementById('projectFontsList'),
      remotionTemplateDialog: document.getElementById('remotionTemplateDialog'),
      remotionTemplateHeading: document.getElementById('remotionTemplateHeading'),
      remotionTemplateBackBtn: document.getElementById('remotionTemplateBackBtn'),
      remotionTemplateList: document.getElementById('remotionTemplateList'),
      openNewsFlashTemplateBtn: document.getElementById('openNewsFlashTemplateBtn'),
      remotionTemplateDetail: document.getElementById('remotionTemplateDetail'),
      remotionTemplateSourcePicker: document.getElementById('remotionTemplateSourcePicker'),
      remotionTemplateSourceHelp: document.getElementById('remotionTemplateSourceHelp'),
      remotionTemplateStatus: document.getElementById('remotionTemplateStatus'),
      remotionTemplateCodePanel: document.getElementById('remotionTemplateCodePanel'),
      remotionTemplateCode: document.getElementById('remotionTemplateCode'),
      remotionTemplateCopy: document.getElementById('remotionTemplateCopy'),
      remotionTemplateCopyStatus: document.getElementById('remotionTemplateCopyStatus'),
      remotionTemplateCopyBtn: document.getElementById('remotionTemplateCopyBtn'),
      remotionTemplateCodeBackBtn: document.getElementById('remotionTemplateCodeBackBtn'),
      remotionTemplateExtra: document.getElementById('remotionTemplateExtra'),
      remotionTemplateDocPanel: document.getElementById('remotionTemplateDocPanel'),
      remotionTemplateTuning: document.getElementById('remotionTemplateTuning'),
      utilitiesModuleCard: document.getElementById('utilitiesModuleCard'),
      utilitiesNav: document.getElementById('utilitiesNav'),
      utilitiesNavMemoCount: document.getElementById('utilitiesNavMemoCount'),
      marketModuleCard: document.getElementById('marketModuleCard'),
      memoModuleCard: document.getElementById('memoModuleCard'),
      projectModuleCard: document.getElementById('projectModuleCard'),
      projectListView: document.getElementById('projectListView'),
      projectCountStat: document.getElementById('projectCountStat'),
      projectListRefreshBtn: document.getElementById('projectListRefreshBtn'),
      projectEmpty: document.getElementById('projectEmpty'),
      projectCardsGrid: document.getElementById('projectCardsGrid'),
      projectSetupDialog: document.getElementById('projectSetupDialog'),
      projectSetupForm: document.getElementById('projectSetupForm'),
      projectSetupTitle: document.getElementById('projectSetupTitle'),
      projectSetupCloseBtn: document.getElementById('projectSetupCloseBtn'),
      projectNameField: document.getElementById('projectNameField'),
      projectSetupName: document.getElementById('projectSetupName'),
      projectPathLabel: document.getElementById('projectPathLabel'),
      projectSetupPath: document.getElementById('projectSetupPath'),
      projectPickFolder: document.getElementById('projectPickFolder'),
      projectSetupHint: document.getElementById('projectSetupHint'),
      projectSetupError: document.getElementById('projectSetupError'),
      projectSetupCancel: document.getElementById('projectSetupCancel'),
      projectSetupConfirm: document.getElementById('projectSetupConfirm'),
      projectSyncDialog: document.getElementById('projectSyncDialog'),
      projectSyncForm: document.getElementById('projectSyncForm'),
      projectSyncCloseBtn: document.getElementById('projectSyncCloseBtn'),
      projectSyncTask: document.getElementById('projectSyncTask'),
      projectSyncEmpty: document.getElementById('projectSyncEmpty'),
      projectSyncOptions: document.getElementById('projectSyncOptions'),
      projectSyncTarget: document.getElementById('projectSyncTarget'),
      projectSyncDate: document.getElementById('projectSyncDate'),
      projectSyncScopeField: document.getElementById('projectSyncScopeField'),
      projectSyncScope: document.getElementById('projectSyncScope'),
      projectSyncStatus: document.getElementById('projectSyncStatus'),
      projectSyncFiles: document.getElementById('projectSyncFiles'),
      projectSyncError: document.getElementById('projectSyncError'),
      projectSyncAddProjectBtn: document.getElementById('projectSyncAddProjectBtn'),
      projectSyncCancel: document.getElementById('projectSyncCancel'),
      projectSyncConfirm: document.getElementById('projectSyncConfirm'),
      // 提示词库（项目库下方）与事项正文绑定控件
      promptLibraryCard: document.getElementById('promptLibraryCard'),
      promptCountStat: document.getElementById('promptCountStat'),
      promptSearchInput: document.getElementById('promptSearchInput'),
      promptListRefreshBtn: document.getElementById('promptListRefreshBtn'),
      promptOpenFolderBtn: document.getElementById('promptOpenFolderBtn'),
      promptCreateFolderBtn: document.getElementById('promptCreateFolderBtn'),
      promptCreateBtn: document.getElementById('promptCreateBtn'),
      promptBreadcrumbBar: document.getElementById('promptBreadcrumbBar'),
      promptEmpty: document.getElementById('promptEmpty'),
      promptEmptyCreateBtn: document.getElementById('promptEmptyCreateBtn'),
      promptCardsGrid: document.getElementById('promptCardsGrid'),
      promptFolderDialog: document.getElementById('promptFolderDialog'),
      promptFolderForm: document.getElementById('promptFolderForm'),
      promptFolderCloseBtn: document.getElementById('promptFolderCloseBtn'),
      promptFolderName: document.getElementById('promptFolderName'),
      promptFolderParentHint: document.getElementById('promptFolderParentHint'),
      promptFolderError: document.getElementById('promptFolderError'),
      promptFolderCancelBtn: document.getElementById('promptFolderCancelBtn'),
      promptFolderSaveBtn: document.getElementById('promptFolderSaveBtn'),
      promptEditorDialog: document.getElementById('promptEditorDialog'),
      promptEditorForm: document.getElementById('promptEditorForm'),
      promptEditorTitle: document.getElementById('promptEditorTitle'),
      promptEditorCloseBtn: document.getElementById('promptEditorCloseBtn'),
      promptEditorName: document.getElementById('promptEditorName'),
      promptEditorContent: document.getElementById('promptEditorContent'),
      promptEditorCharCount: document.getElementById('promptEditorCharCount'),
      promptEditorError: document.getElementById('promptEditorError'),
      promptEditorCancelBtn: document.getElementById('promptEditorCancelBtn'),
      promptEditorSaveBtn: document.getElementById('promptEditorSaveBtn'),
      promptPickerDialog: document.getElementById('promptPickerDialog'),
      promptPickerCloseBtn: document.getElementById('promptPickerCloseBtn'),
      promptPickerSearch: document.getElementById('promptPickerSearch'),
      promptPickerRefreshBtn: document.getElementById('promptPickerRefreshBtn'),
      promptPickerNewBtn: document.getElementById('promptPickerNewBtn'),
      promptPickerFolderBar: document.getElementById('promptPickerFolderBar'),
      promptPickerEmpty: document.getElementById('promptPickerEmpty'),
      promptPickerList: document.getElementById('promptPickerList'),
      promptPickerPreviewName: document.getElementById('promptPickerPreviewName'),
      promptPickerPreviewMeta: document.getElementById('promptPickerPreviewMeta'),
      promptPickerPreviewBody: document.getElementById('promptPickerPreviewBody'),
      promptPickerCancelBtn: document.getElementById('promptPickerCancelBtn'),
      promptPickerConfirmBtn: document.getElementById('promptPickerConfirmBtn'),
      createNoteModeManualBtn: document.getElementById('createNoteModeManualBtn'),
      createNoteModeTemplateBtn: document.getElementById('createNoteModeTemplateBtn'),
      createNoteBindingBadge: document.getElementById('createNoteBindingBadge'),
      createNoteBindingName: document.getElementById('createNoteBindingName'),
      createNoteChangeTemplateBtn: document.getElementById('createNoteChangeTemplateBtn'),
      createNoteEditTemplateBtn: document.getElementById('createNoteEditTemplateBtn'),
      modalNoteModeManualBtn: document.getElementById('modalNoteModeManualBtn'),
      modalNoteModeTemplateBtn: document.getElementById('modalNoteModeTemplateBtn'),
      modalNoteBindingBadge: document.getElementById('modalNoteBindingBadge'),
      modalNoteBindingName: document.getElementById('modalNoteBindingName'),
      modalNoteChangeTemplateBtn: document.getElementById('modalNoteChangeTemplateBtn'),
      modalNoteEditTemplateBtn: document.getElementById('modalNoteEditTemplateBtn'),
      modalInfoPromptBadge: document.getElementById('modalInfoPromptBadge'),
      projectReviewSyncBtn: document.getElementById('projectReviewSyncBtn'),
      settingsModuleCard: document.getElementById('settingsModuleCard'),

      // 数据表盘元素
      marketUpdatedText: document.getElementById('marketUpdatedText'),
      marketCountdownSep: document.getElementById('marketCountdownSep'),
      marketCountdownText: document.getElementById('marketCountdownText'),
      marketRefreshBtn: document.getElementById('marketRefreshBtn'),
      marketOfflineBanner: document.getElementById('marketOfflineBanner'),
      marketFxMeta: document.getElementById('marketFxMeta'),
      marketFxSwapAllBtn: document.getElementById('marketFxSwapAllBtn'),
      marketFxError: document.getElementById('marketFxError'),
      marketFxGrid: document.getElementById('marketFxGrid'),
      marketUs10yMeta: document.getElementById('marketUs10yMeta'),
      marketUs10yBadge: document.getElementById('marketUs10yBadge'),
      marketUs10yError: document.getElementById('marketUs10yError'),
      marketUs10yContent: document.getElementById('marketUs10yContent'),
      marketUs10yValue: document.getElementById('marketUs10yValue'),
      marketUs10yChange: document.getElementById('marketUs10yChange'),
      marketUs10ySub: document.getElementById('marketUs10ySub'),
      marketUs10yDetails: document.getElementById('marketUs10yDetails'),
      marketFedFundsMeta: document.getElementById('marketFedFundsMeta'),
      marketFedFundsBadge: document.getElementById('marketFedFundsBadge'),
      marketFedFundsError: document.getElementById('marketFedFundsError'),
      marketFedFundsContent: document.getElementById('marketFedFundsContent'),
      marketFedFundsValue: document.getElementById('marketFedFundsValue'),
      marketFedFundsChange: document.getElementById('marketFedFundsChange'),
      marketFedFundsSub: document.getElementById('marketFedFundsSub'),
      marketFedFundsDetails: document.getElementById('marketFedFundsDetails'),
      marketGoldMeta: document.getElementById('marketGoldMeta'),
      marketGoldBadge: document.getElementById('marketGoldBadge'),
      marketGoldError: document.getElementById('marketGoldError'),
      marketGoldContent: document.getElementById('marketGoldContent'),
      marketGoldUsdValue: document.getElementById('marketGoldUsdValue'),
      marketGoldUsdChange: document.getElementById('marketGoldUsdChange'),
      marketGoldUsdSub: document.getElementById('marketGoldUsdSub'),
      marketGoldCnyValue: document.getElementById('marketGoldCnyValue'),
      marketGoldCnySub: document.getElementById('marketGoldCnySub'),
      marketGoldFoot: document.getElementById('marketGoldFoot'),

      // Gemini 状态按钮 & 主题
      openGeminiSettingsBtn: document.getElementById('openGeminiSettingsBtn'),
      geminiStatusDot: document.getElementById('geminiStatusDot'),
      geminiStatusText: document.getElementById('geminiStatusText'),
      themeToggleBtn: document.getElementById('themeToggleBtn'),
      themeIconSun: document.getElementById('themeIconSun'),
      themeIconMoon: document.getElementById('themeIconMoon'),

      // 任务卡片元素
      statTodo: document.getElementById('statTodo'),
      statProgress: document.getElementById('statProgress'),
      statReview: document.getElementById('statReview'),
      statDone: document.getElementById('statDone'),
      statArchived: document.getElementById('statArchived'),
      countTodo: document.getElementById('countTodo'),
      countProgress: document.getElementById('countProgress'),
      countReview: document.getElementById('countReview'),
      countDone: document.getElementById('countDone'),
      countArchived: document.getElementById('countArchived'),
      countDeleted: document.getElementById('countDeleted'),
      countStarred: document.getElementById('countStarred'),
      taskNav: document.getElementById('taskNav'),
      archivedRuleHint: document.getElementById('archivedRuleHint'),
      deletedRuleHint: document.getElementById('deletedRuleHint'),
      taskSpaceButtons: document.querySelectorAll('[data-task-space]'),
      taskSpaceDialog: document.getElementById('taskSpaceDialog'),
      taskSpaceTitle: document.getElementById('taskSpaceTitle'),
      taskSpaceStatus: document.getElementById('taskSpaceStatus'),
      taskSpaceGrid: document.getElementById('taskSpaceGrid'),
      clearArchivedOutputsBtn: document.getElementById('clearArchivedOutputsBtn'),
      clearDeletedOutputsBtn: document.getElementById('clearDeletedOutputsBtn'),
      clearDeletedOutputsDialog: document.getElementById('clearDeletedOutputsDialog'),
      clearDeletedOutputsStep: document.getElementById('clearDeletedOutputsStep'),
      clearDeletedOutputsMessage: document.getElementById('clearDeletedOutputsMessage'),
      clearDeletedOutputsError: document.getElementById('clearDeletedOutputsError'),
      clearDeletedOutputsCancel: document.getElementById('clearDeletedOutputsCancel'),
      clearDeletedOutputsBack: document.getElementById('clearDeletedOutputsBack'),
      clearDeletedOutputsNext: document.getElementById('clearDeletedOutputsNext'),
      clearDeletedOutputsConfirm: document.getElementById('clearDeletedOutputsConfirm'),
      listTodo: document.getElementById('listTodo'),
      listProgress: document.getElementById('listProgress'),
      listReview: document.getElementById('listReview'),
      listDone: document.getElementById('listDone'),
      listArchived: document.getElementById('listArchived'),
      listDeleted: document.getElementById('listDeleted'),
      listStarred: document.getElementById('listStarred'),
      archivedTimeNav: document.getElementById('archivedTimeNav'),
      archivedCountAll: document.getElementById('archivedCountAll'),
      archivedCountToday: document.getElementById('archivedCountToday'),
      archivedCountWeek: document.getElementById('archivedCountWeek'),
      archivedCountMonth: document.getElementById('archivedCountMonth'),
      archivedDateFilterBtn: document.getElementById('archivedDateFilterBtn'),
      archivedDateBanner: document.getElementById('archivedDateBanner'),
      archivedDateBannerText: document.getElementById('archivedDateBannerText'),
      archivedChangeDateBtn: document.getElementById('archivedChangeDateBtn'),
      archivedClearDateBtn: document.getElementById('archivedClearDateBtn'),
      archivedDateModalBackdrop: document.getElementById('archivedDateModalBackdrop'),
      archivedDateCloseBtn: document.getElementById('archivedDateCloseBtn'),
      archivedDateForm: document.getElementById('archivedDateForm'),
      archivedDateInput: document.getElementById('archivedDateInput'),
      archivedDateHint: document.getElementById('archivedDateHint'),
      archivedDateError: document.getElementById('archivedDateError'),
      archivedQuickDatesWrap: document.getElementById('archivedQuickDatesWrap'),
      archivedQuickDatesList: document.getElementById('archivedQuickDatesList'),
      archivedDateCancelBtn: document.getElementById('archivedDateCancelBtn'),
      deletedDbNotice: document.getElementById('deletedDbNotice'),
      doneFilterDropdown: document.getElementById('doneFilterDropdown'),
      doneFilterBtn: document.getElementById('doneFilterBtn'),
      doneFilterLabel: document.getElementById('doneFilterLabel'),
      doneFilterMenu: document.getElementById('doneFilterMenu'),
      doneFilterCountRecent5: document.getElementById('doneFilterCountRecent5'),
      doneFilterCountToday: document.getElementById('doneFilterCountToday'),
      doneFilterCountAll: document.getElementById('doneFilterCountAll'),
      archiveAllDoneBtn: document.getElementById('archiveAllDoneBtn'),
      focusNewTaskBtn: document.getElementById('focusNewTaskBtn'),
      categoryFilterSelect: document.getElementById('categoryFilterSelect'),
      openTemplateManagerBtn: document.getElementById('openTemplateManagerBtn'),
      templateManagerBackdrop: document.getElementById('templateManagerBackdrop'),
      templateManagerKinds: document.getElementById('templateManagerKinds'),
      templateManagerList: document.getElementById('templateManagerList'),
      templateManagerCloseBtn: document.getElementById('templateManagerCloseBtn'),
      searchInput: document.getElementById('searchInput'),
      searchClearBtn: document.getElementById('searchClearBtn'),
      columns: Array.prototype.slice.call(document.querySelectorAll('.column')),

      // 弹窗 0A / 0B / 0C：新建方式选择、模板挑选与保存为模板
      createEntryModalBackdrop: document.getElementById('createEntryModalBackdrop'),
      createEntryCloseBtn: document.getElementById('createEntryCloseBtn'),
      createEntryCancelBtn: document.getElementById('createEntryCancelBtn'),
      chooseManualCreateBtn: document.getElementById('chooseManualCreateBtn'),
      chooseTemplateCreateBtn: document.getElementById('chooseTemplateCreateBtn'),
      entryTemplateCountBadge: document.getElementById('entryTemplateCountBadge'),
      templatePickerModalBackdrop: document.getElementById('templatePickerModalBackdrop'),
      templatePickerBackBtn: document.getElementById('templatePickerBackBtn'),
      templatePickerCloseBtn: document.getElementById('templatePickerCloseBtn'),
      templatePickerCancelBtn: document.getElementById('templatePickerCancelBtn'),
      templateSearchInput: document.getElementById('templateSearchInput'),
      templatePickerSummary: document.getElementById('templatePickerSummary'),
      templatePickerEmpty: document.getElementById('templatePickerEmpty'),
      templateEmptyManualBtn: document.getElementById('templateEmptyManualBtn'),
      templatePickerList: document.getElementById('templatePickerList'),
      saveTemplateModalBackdrop: document.getElementById('saveTemplateModalBackdrop'),
      saveTemplateCloseBtn: document.getElementById('saveTemplateCloseBtn'),
      saveTemplateCancelBtn: document.getElementById('saveTemplateCancelBtn'),
      saveTemplateForm: document.getElementById('saveTemplateForm'),
      saveTemplateNameInput: document.getElementById('saveTemplateNameInput'),
      saveTemplateError: document.getElementById('saveTemplateError'),
      saveTemplatePreview: document.getElementById('saveTemplatePreview'),

      // 弹窗 0：新建待做事项（复用为编辑模板）
      createTaskModalBackdrop: document.getElementById('createTaskModalBackdrop'),
      createModalBackBtn: document.getElementById('createModalBackBtn'),
      createModalHeading: document.getElementById('createModalHeading'),
      createModalCloseBtn: document.getElementById('createModalCloseBtn'),
      createModalCancelBtn: document.getElementById('createModalCancelBtn'),
      createModalSubmitBtn: document.getElementById('createModalSubmitBtn'),
      createTemplateNameGroup: document.getElementById('createTemplateNameGroup'),
      createTemplateNameInput: document.getElementById('createTemplateNameInput'),
      createTemplateNameError: document.getElementById('createTemplateNameError'),
      createTaskForm: document.getElementById('createTaskForm'),
      newTaskTitle: document.getElementById('newTaskTitle'),
      newTaskNote: document.getElementById('newTaskNote'),
      newTaskError: document.getElementById('newTaskError'),
      createPriorityPicker: document.getElementById('createPriorityPicker'),
      createTaskLevelPicker: document.getElementById('createTaskLevelPicker'),
      createParentTaskRow: document.getElementById('createParentTaskRow'),
      newTaskParentTask: document.getElementById('newTaskParentTask'),
      newTaskCategory: document.getElementById('newTaskCategory'),
      newTaskReasoningEffort: document.getElementById('newTaskReasoningEffort'),
      newTaskDeliveryContract: document.getElementById('newTaskDeliveryContract'),
      createAudioOutputModeRow: document.getElementById('createAudioOutputModeRow'),
      newTaskAudioOutputMode: document.getElementById('newTaskAudioOutputMode'),
      createRemotionModeRow: document.getElementById('createRemotionModeRow'),
      newTaskRemotionMode: document.getElementById('newTaskRemotionMode'),
      createPromptAssetsRow: document.getElementById('createPromptAssetsRow'),
      createSelectPromptAssetsBtn: document.getElementById('createSelectPromptAssetsBtn'),
      createClearPromptAssetsBtn: document.getElementById('createClearPromptAssetsBtn'),
      createPromptAssetsSummary: document.getElementById('createPromptAssetsSummary'),
      createPromptAssetsChips: document.getElementById('createPromptAssetsChips'),
      newTaskAssignee: document.getElementById('newTaskAssignee'),
      createScheduleOnceCheck: document.getElementById('createScheduleOnceCheck'),
      createScheduleRecurCheck: document.getElementById('createScheduleRecurCheck'),
      createScheduleOnceBox: document.getElementById('createScheduleOnceBox'),
      createScheduleOnceInput: document.getElementById('createScheduleOnceInput'),
      createScheduleRecurBox: document.getElementById('createScheduleRecurBox'),
      createScheduleFreq: document.getElementById('createScheduleFreq'),
      createScheduleWeekday: document.getElementById('createScheduleWeekday'),
      createScheduleMonthDay: document.getElementById('createScheduleMonthDay'),
      createScheduleHour: document.getElementById('createScheduleHour'),
      createScheduleMinute: document.getElementById('createScheduleMinute'),
      createScheduleError: document.getElementById('createScheduleError'),

      // 人员卡片元素
      statAiMembers: document.getElementById('statAiMembers'),
      statHumanMembers: document.getElementById('statHumanMembers'),
      memberNav: document.getElementById('memberNav'),
      memberPaneTitle: document.getElementById('memberPaneTitle'),
      memberPaneCount: document.getElementById('memberPaneCount'),
      openCreateMemberBtn: document.getElementById('openCreateMemberBtn'),
      memberGrid: document.getElementById('memberGrid'),

      // 设置管理卡片元素
      statCategories: document.getElementById('statCategories'),
      settingsOpenGeminiBtn: document.getElementById('settingsOpenGeminiBtn'),
      createCategoryForm: document.getElementById('createCategoryForm'),
      newCategoryName: document.getElementById('newCategoryName'),
      categoryColorPicker: document.getElementById('categoryColorPicker'),
      newCategoryError: document.getElementById('newCategoryError'),
      categoryList: document.getElementById('categoryList'),
      settingsGeminiSummary: document.getElementById('settingsGeminiSummary'),
      settingsTierList: document.getElementById('settingsTierList'),

      // 弹窗 1：任务详情与归类
      taskModalBackdrop: document.getElementById('taskModalBackdrop'),
      moveRunningTaskBackdrop: document.getElementById('moveRunningTaskBackdrop'),
      moveRunningTaskTitle: document.getElementById('moveRunningTaskTitle'),
      moveRunningTaskMessage: document.getElementById('moveRunningTaskMessage'),
      moveRunningTaskHelp: document.getElementById('moveRunningTaskHelp'),
      moveRunningTaskError: document.getElementById('moveRunningTaskError'),
      moveRunningTaskBack: document.getElementById('moveRunningTaskBack'),
      moveRunningTaskConfirm: document.getElementById('moveRunningTaskConfirm'),
      taskModal: document.getElementById('taskModal'),
      taskModalTabs: document.getElementById('taskModalTabs'),
      taskTabHistoryCount: document.getElementById('taskTabHistoryCount'),
      modalHistoryEmpty: document.getElementById('modalHistoryEmpty'),
      modalHistoryContent: document.getElementById('modalHistoryContent'),
      modalHistorySummary: document.getElementById('modalHistorySummary'),
      modalHistoryFilters: document.getElementById('modalHistoryFilters'),
      modalHistoryTimeline: document.getElementById('modalHistoryTimeline'),
      modalHeading: document.getElementById('modalHeading'),
      modalInfoNote: document.getElementById('modalInfoNote'),
      modalInfoFields: document.getElementById('modalInfoFields'),
      modalInfoNoteCard: document.getElementById('modalInfoNoteCard'),
      modalInfoNotePreview: document.getElementById('modalInfoNotePreview'),
      modalInfoFieldsCard: document.getElementById('modalInfoFieldsCard'),
      modalInfoFieldsPreview: document.getElementById('modalInfoFieldsPreview'),
      modalMoreActionsWrap: document.getElementById('modalMoreActionsWrap'),
      modalMoreActionsBtn: document.getElementById('modalMoreActionsBtn'),
      modalMoreActionsMenu: document.getElementById('modalMoreActionsMenu'),
      modalSubtasksWrap: document.getElementById('modalSubtasksWrap'),
      modalSubtasksHeading: document.getElementById('modalSubtasksHeading'),
      modalSubtasksProgress: document.getElementById('modalSubtasksProgress'),
      modalSubtasksList: document.getElementById('modalSubtasksList'),
      modalSubtasksEvents: document.getElementById('modalSubtasksEvents'),
      modalStatusBadge: document.getElementById('modalStatusBadge'),
      modalTaskLevelBadge: document.getElementById('modalTaskLevelBadge'),
      modalTaskCodeBadge: document.getElementById('modalTaskCodeBadge'),
      modalAiPublisherBadge: document.getElementById('modalAiPublisherBadge'),
      modalExecStatusPill: document.getElementById('modalExecStatusPill'),
      modalTimestamp: document.getElementById('modalTimestamp'),
      modalClassifyActions: document.getElementById('modalClassifyActions'),
      modalApprovalSection: document.getElementById('modalApprovalSection'),
      modalApprovalEmpty: document.getElementById('modalApprovalEmpty'),
      modalApprovalSummaryBar: document.getElementById('modalApprovalSummaryBar'),
      modalApprovalCaption: document.getElementById('modalApprovalCaption'),
      modalApprovalRoundBadge: document.getElementById('modalApprovalRoundBadge'),
      modalApprovalHistoryList: document.getElementById('modalApprovalHistoryList'),
      taskTabApprovalCount: document.getElementById('taskTabApprovalCount'),
      taskTabApprovalMarker: document.getElementById('taskTabApprovalMarker'),
      modalReworkSection: document.getElementById('modalReworkSection'),
      modalReworkFeedback: document.getElementById('modalReworkFeedback'),
      modalRejectedOutputBtn: document.getElementById('modalRejectedOutputBtn'),
      modalApprovalSandboxBadge: document.getElementById('modalApprovalSandboxBadge'),
      modalApprovalTime: document.getElementById('modalApprovalTime'),
      modalApprovalRequester: document.getElementById('modalApprovalRequester'),
      modalApprovalTitle: document.getElementById('modalApprovalTitle'),
      modalApprovalReason: document.getElementById('modalApprovalReason'),
      modalApprovalScope: document.getElementById('modalApprovalScope'),
      modalApprovalAction: document.getElementById('modalApprovalAction'),
      modalApprovalPublishBox: document.getElementById('modalApprovalPublishBox'),
      modalApprovalPublishList: document.getElementById('modalApprovalPublishList'),
      modalApprovalControls: document.getElementById('modalApprovalControls'),
      modalApprovalNote: document.getElementById('modalApprovalNote'),
      approveTaskBtn: document.getElementById('approveTaskBtn'),
      rejectTaskBtn: document.getElementById('rejectTaskBtn'),
      modalApprovalResolvedBar: document.getElementById('modalApprovalResolvedBar'),
      modalErrorSection: document.getElementById('modalErrorSection'),
      modalErrorEmpty: document.getElementById('modalErrorEmpty'),
      modalErrorSummaryBar: document.getElementById('modalErrorSummaryBar'),
      modalErrorCaption: document.getElementById('modalErrorCaption'),
      modalErrorRoundBadge: document.getElementById('modalErrorRoundBadge'),
      modalErrorHistoryList: document.getElementById('modalErrorHistoryList'),
      taskTabErrorCount: document.getElementById('taskTabErrorCount'),
      taskTabErrorMarker: document.getElementById('taskTabErrorMarker'),
      modalErrorTime: document.getElementById('modalErrorTime'),
      modalErrorReporter: document.getElementById('modalErrorReporter'),
      modalErrorTitle: document.getElementById('modalErrorTitle'),
      modalErrorReason: document.getElementById('modalErrorReason'),
      modalErrorAction: document.getElementById('modalErrorAction'),
      modalErrorControls: document.getElementById('modalErrorControls'),
      modalErrorNote: document.getElementById('modalErrorNote'),
      resolveErrorManualBtn: document.getElementById('resolveErrorManualBtn'),
      resolveErrorRetryBtn: document.getElementById('resolveErrorRetryBtn'),
      resolveErrorRewindBtn: document.getElementById('resolveErrorRewindBtn'),
      groupRewindDialog: document.getElementById('groupRewindDialog'),
      groupRewindList: document.getElementById('groupRewindList'),
      groupRewindEditBtn: document.getElementById('groupRewindEditBtn'),
      groupRewindRunBtn: document.getElementById('groupRewindRunBtn'),
      modalErrorResolvedBar: document.getElementById('modalErrorResolvedBar'),
      taskTabEdit: document.getElementById('taskTabEdit'),
      modalGroupEditPanel: document.getElementById('modalGroupEditPanel'),
      modalGroupStepsList: document.getElementById('modalGroupStepsList'),
      modalGroupStepsCount: document.getElementById('modalGroupStepsCount'),
      modalGroupTitleInput: document.getElementById('modalGroupTitleInput'),
      modalGroupTitleSaveBtn: document.getElementById('modalGroupTitleSaveBtn'),
      modalGroupTitleError: document.getElementById('modalGroupTitleError'),
      chooseGroupCreateBtn: document.getElementById('chooseGroupCreateBtn'),
      chooseGroupTemplateCreateBtn: document.getElementById('chooseGroupTemplateCreateBtn'),
      entryGroupTemplateCountBadge: document.getElementById('entryGroupTemplateCountBadge'),
      groupEditorBackdrop: document.getElementById('groupEditorBackdrop'),
      groupEditorHeading: document.getElementById('groupEditorHeading'),
      templatePickerHeading: document.getElementById('templatePickerHeading'),
      groupTitleInput: document.getElementById('groupTitleInput'),
      groupTitleLabel: document.getElementById('groupTitleLabel'),
      groupEditorHelp: document.getElementById('groupEditorHelp'),
      groupTitleError: document.getElementById('groupTitleError'),
      groupItemsList: document.getElementById('groupItemsList'),
      groupItemsCount: document.getElementById('groupItemsCount'),
      groupAddItemBtn: document.getElementById('groupAddItemBtn'),
      groupAddFromTemplateBtn: document.getElementById('groupAddFromTemplateBtn'),
      groupRefRow: document.getElementById('groupRefRow'),
      groupRefList: document.getElementById('groupRefList'),
      groupRefMode: document.getElementById('groupRefMode'),
      groupUseTemplateBtn: document.getElementById('groupUseTemplateBtn'),
      groupSaveTemplateBtn: document.getElementById('groupSaveTemplateBtn'),
      groupAutoWorkflowInput: document.getElementById('groupAutoWorkflowInput'),
      modalGroupAutoWorkflowInput: document.getElementById('modalGroupAutoWorkflowInput'),
      groupTemplateBackdrop: document.getElementById('groupTemplateBackdrop'),
      groupTemplateList: document.getElementById('groupTemplateList'),
      groupTemplateCloseBtn: document.getElementById('groupTemplateCloseBtn'),
      groupTemplateBackBtn: document.getElementById('groupTemplateBackBtn'),
      groupTemplateHeading: document.getElementById('groupTemplateHeading'),
      groupTemplateHelp: document.getElementById('groupTemplateHelp'),
      groupEditorSaveBtn: document.getElementById('groupEditorSaveBtn'),
      groupEditorCancelBtn: document.getElementById('groupEditorCancelBtn'),
      groupEditorCloseBtn: document.getElementById('groupEditorCloseBtn'),
      groupEditorBackBtn: document.getElementById('groupEditorBackBtn'),
      modalEditForm: document.getElementById('modalEditForm'),
      modalTitleInput: document.getElementById('modalTitleInput'),
      modalTitleError: document.getElementById('modalTitleError'),
      modalNoteInput: document.getElementById('modalNoteInput'),
      modalPriorityPicker: document.getElementById('modalPriorityPicker'),
      modalTaskLevelPicker: document.getElementById('modalTaskLevelPicker'),
      modalParentTaskRow: document.getElementById('modalParentTaskRow'),
      modalParentTaskSelect: document.getElementById('modalParentTaskSelect'),
      modalCategorySelect: document.getElementById('modalCategorySelect'),
      modalReasoningEffortSelect: document.getElementById('modalReasoningEffortSelect'),
      modalDeliveryContract: document.getElementById('modalDeliveryContract'),
      modalAudioOutputModeRow: document.getElementById('modalAudioOutputModeRow'),
      modalAudioOutputModeSelect: document.getElementById('modalAudioOutputModeSelect'),
      modalRemotionModeRow: document.getElementById('modalRemotionModeRow'),
      modalRemotionModeSelect: document.getElementById('modalRemotionModeSelect'),
      modalPromptAssetsRow: document.getElementById('modalPromptAssetsRow'),
      modalSelectPromptAssetsBtn: document.getElementById('modalSelectPromptAssetsBtn'),
      modalClearPromptAssetsBtn: document.getElementById('modalClearPromptAssetsBtn'),
      modalPromptAssetsSummary: document.getElementById('modalPromptAssetsSummary'),
      modalPromptAssetsChips: document.getElementById('modalPromptAssetsChips'),
      modalAssigneeSelect: document.getElementById('modalAssigneeSelect'),
      modalImagePreviewWrap: document.getElementById('modalImagePreviewWrap'),
      modalImagePreviewGrid: document.getElementById('modalImagePreviewGrid'),
      modalAudioPreviewWrap: document.getElementById('modalAudioPreviewWrap'),
      modalAudioPreviewList: document.getElementById('modalAudioPreviewList'),
      modalVideoPreviewWrap: document.getElementById('modalVideoPreviewWrap'),
      modalVideoPreviewList: document.getElementById('modalVideoPreviewList'),
      modalAiOutputWrap: document.getElementById('modalAiOutputWrap'),
      toggleAiOutputHeader: document.getElementById('toggleAiOutputHeader'),
      aiOutputToggleHint: document.getElementById('aiOutputToggleHint'),
      modalAiOutputMeta: document.getElementById('modalAiOutputMeta'),
      modalAiOutputText: document.getElementById('modalAiOutputText'),
      copyAiOutputBtn: document.getElementById('copyAiOutputBtn'),
      modalScheduleOnceCheck: document.getElementById('modalScheduleOnceCheck'),
      modalScheduleRecurCheck: document.getElementById('modalScheduleRecurCheck'),
      modalScheduleOnceBox: document.getElementById('modalScheduleOnceBox'),
      modalScheduleOnceInput: document.getElementById('modalScheduleOnceInput'),
      modalScheduleRecurBox: document.getElementById('modalScheduleRecurBox'),
      modalScheduleFreq: document.getElementById('modalScheduleFreq'),
      modalScheduleWeekday: document.getElementById('modalScheduleWeekday'),
      modalScheduleMonthDay: document.getElementById('modalScheduleMonthDay'),
      modalScheduleHour: document.getElementById('modalScheduleHour'),
      modalScheduleMinute: document.getElementById('modalScheduleMinute'),
      modalScheduleError: document.getElementById('modalScheduleError'),
      modalExecLogWrap: document.getElementById('modalExecLogWrap'),
      toggleExecLogHeader: document.getElementById('toggleExecLogHeader'),
      execLogToggleHint: document.getElementById('execLogToggleHint'),
      modalExecLogCount: document.getElementById('modalExecLogCount'),
      modalExecLogList: document.getElementById('modalExecLogList'),
      modalDeleteBtn: document.getElementById('modalDeleteBtn'),
      modalSaveTemplateBtn: document.getElementById('modalSaveTemplateBtn'),
      modalCloseBtn: document.getElementById('modalCloseBtn'),
      modalCancelBtn: document.getElementById('modalCancelBtn'),

      // 弹窗 2：人员档案
      memberModalBackdrop: document.getElementById('memberModalBackdrop'),
      memberModalTitle: document.getElementById('memberModalTitle'),
      memberModalCloseBtn: document.getElementById('memberModalCloseBtn'),
      memberForm: document.getElementById('memberForm'),
      memberTypePicker: document.getElementById('memberTypePicker'),
      memberAvatarPreview: document.getElementById('memberAvatarPreview'),
      memberAvatarInput: document.getElementById('memberAvatarInput'),
      uploadMemberAvatarBtn: document.getElementById('uploadMemberAvatarBtn'),
      resetMemberAvatarBtn: document.getElementById('resetMemberAvatarBtn'),
      memberEmployeeIdBadge: document.getElementById('memberEmployeeIdBadge'),
      memberEmployeeIdHint: document.getElementById('memberEmployeeIdHint'),
      memberManagerSection: document.getElementById('memberManagerSection'),
      memberNameInput: document.getElementById('memberNameInput'),
      memberNameError: document.getElementById('memberNameError'),
      memberRankSelect: document.getElementById('memberRankSelect'),
      memberRankDesc: document.getElementById('memberRankDesc'),
      memberBioInput: document.getElementById('memberBioInput'),
      memberAiFields: document.getElementById('memberAiFields'),
      memberModelTierPicker: document.getElementById('memberModelTierPicker'),
      memberModelProviderFilter: document.getElementById('memberModelProviderFilter'),
      memberModelModePicker: document.getElementById('memberModelModePicker'),
      memberModelModeDesc: document.getElementById('memberModelModeDesc'),
      memberTtsVoiceRow: document.getElementById('memberTtsVoiceRow'),
      memberReasoningEffortRow: document.getElementById('memberReasoningEffortRow'),
      memberReasoningEffortSelect: document.getElementById('memberReasoningEffortSelect'),
      memberReasoningEffortHelp: document.getElementById('memberReasoningEffortHelp'),
      memberTtsVoiceSelect: document.getElementById('memberTtsVoiceSelect'),
      memberVideoConfigRow: document.getElementById('memberVideoConfigRow'),
      memberVideoSizeSelect: document.getElementById('memberVideoSizeSelect'),
      memberVideoDurationSelect: document.getElementById('memberVideoDurationSelect'),
      memberPermissionPicker: document.getElementById('memberPermissionPicker'),
      memberPermissionDesc: document.getElementById('memberPermissionDesc'),
      memberPublishPermGroup: document.getElementById('memberPublishPermGroup'),
      memberPublishPermPicker: document.getElementById('memberPublishPermPicker'),
      memberPublishPermDesc: document.getElementById('memberPublishPermDesc'),
      managerApprovalPermGroup: document.getElementById('managerApprovalPermGroup'),
      managerApprovalPermPicker: document.getElementById('managerApprovalPermPicker'),
      managerApprovalPermDesc: document.getElementById('managerApprovalPermDesc'),
      memberPromptInput: document.getElementById('memberPromptInput'),
      memberWorkspaceBox: document.getElementById('memberWorkspaceBox'),
      openMemberWorkspaceBtn: document.getElementById('openMemberWorkspaceBtn'),
      memberOutputsList: document.getElementById('memberOutputsList'),
      memberDeleteBtn: document.getElementById('memberDeleteBtn'),
      memberCancelBtn: document.getElementById('memberCancelBtn'),

      // 弹窗 5：删除员工确认
      deleteMemberModalBackdrop: document.getElementById('deleteMemberModalBackdrop'),
      deleteMemberCloseBtn: document.getElementById('deleteMemberCloseBtn'),
      deleteMemberMessage: document.getElementById('deleteMemberMessage'),
      deleteMemberWorkspacePath: document.getElementById('deleteMemberWorkspacePath'),
      deleteMemberWorkspaceMeta: document.getElementById('deleteMemberWorkspaceMeta'),
      deleteMemberCancelBtn: document.getElementById('deleteMemberCancelBtn'),
      deleteMemberKeepBtn: document.getElementById('deleteMemberKeepBtn'),
      deleteMemberPurgeBtn: document.getElementById('deleteMemberPurgeBtn'),

      // 弹窗 6：彻底删除任务（二级确认）
      purgeTaskModalBackdrop: document.getElementById('purgeTaskModalBackdrop'),
      purgeStepBadge: document.getElementById('purgeStepBadge'),
      purgeTaskCloseBtn: document.getElementById('purgeTaskCloseBtn'),
      purgeTaskDesc: document.getElementById('purgeTaskDesc'),
      purgeTaskTitleText: document.getElementById('purgeTaskTitleText'),
      purgeTaskFinalWarn: document.getElementById('purgeTaskFinalWarn'),
      purgeTaskCancelBtn: document.getElementById('purgeTaskCancelBtn'),
      purgeTaskBackBtn: document.getElementById('purgeTaskBackBtn'),
      purgeTaskNextBtn: document.getElementById('purgeTaskNextBtn'),
      purgeTaskConfirmBtn: document.getElementById('purgeTaskConfirmBtn'),

      // 弹窗 7：已成功任务再次执行确认
      reexecuteModalBackdrop: document.getElementById('reexecuteModalBackdrop'),
      reexecuteCloseBtn: document.getElementById('reexecuteCloseBtn'),
      reexecuteTaskTitle: document.getElementById('reexecuteTaskTitle'),
      reexecuteLastInfo: document.getElementById('reexecuteLastInfo'),
      reexecuteMessage: document.getElementById('reexecuteMessage'),
      reexecuteHint: document.getElementById('reexecuteHint'),
      reexecuteCancelBtn: document.getElementById('reexecuteCancelBtn'),
      reexecuteConfirmBtn: document.getElementById('reexecuteConfirmBtn'),

      // 弹窗 8：打回重做（审核意见）
      reworkModalBackdrop: document.getElementById('reworkModalBackdrop'),
      taskReviewDialog: document.getElementById('taskReviewDialog'),
      taskReviewMessage: document.getElementById('taskReviewMessage'),
      reworkCloseBtn: document.getElementById('reworkCloseBtn'),
      reworkForm: document.getElementById('reworkForm'),
      reworkTaskTitle: document.getElementById('reworkTaskTitle'),
      reworkPrevSummary: document.getElementById('reworkPrevSummary'),
      reworkFeedbackInput: document.getElementById('reworkFeedbackInput'),
      reworkFeedbackError: document.getElementById('reworkFeedbackError'),
      reworkCancelBtn: document.getElementById('reworkCancelBtn'),

      // 弹窗 3：配置模型（多厂商方块入口 + 厂商详情）
      geminiModalBackdrop: document.getElementById('geminiModalBackdrop'),
      geminiModalTitle: document.getElementById('geminiModalTitle'),
      modelHubBackBtn: document.getElementById('modelHubBackBtn'),
      geminiModalCloseBtn: document.getElementById('geminiModalCloseBtn'),
      modelHubGridView: document.getElementById('modelHubGridView'),
      providerTileGemini: document.getElementById('providerTileGemini'),
      providerTileDeepSeek: document.getElementById('providerTileDeepSeek'),
      providerTileOpenAI: document.getElementById('providerTileOpenAI'),
      tileOpenAIStatus: document.getElementById('tileOpenAIStatus'),
      tileOpenAIModels: document.getElementById('tileOpenAIModels'),
      providerTileFal: document.getElementById('providerTileFal'),
      tileFalStatus: document.getElementById('tileFalStatus'),
      tileFalModels: document.getElementById('tileFalModels'),
      providerTileAliyun: document.getElementById('providerTileAliyun'),
      providerTileAgyCli: document.getElementById('providerTileAgyCli'),
      tileGeminiStatus: document.getElementById('tileGeminiStatus'),
      tileGeminiModels: document.getElementById('tileGeminiModels'),
      tileDeepSeekStatus: document.getElementById('tileDeepSeekStatus'),
      tileDeepSeekModels: document.getElementById('tileDeepSeekModels'),
      tileAliyunStatus: document.getElementById('tileAliyunStatus'),
      tileAliyunModels: document.getElementById('tileAliyunModels'),
      tileAgyCliStatus: document.getElementById('tileAgyCliStatus'),
      tileAgyCliModels: document.getElementById('tileAgyCliModels'),
      promptAssetModalBackdrop: document.getElementById('promptAssetModalBackdrop'),
      promptAssetModalCloseBtn: document.getElementById('promptAssetModalCloseBtn'),
      promptAssetSearchInput: document.getElementById('promptAssetSearchInput'),
      promptAssetRefreshBtn: document.getElementById('promptAssetRefreshBtn'),
      promptAssetImportLocalBtn: document.getElementById('promptAssetImportLocalBtn'),
      promptAssetLocalFileInput: document.getElementById('promptAssetLocalFileInput'),
      promptAssetGroupsList: document.getElementById('promptAssetGroupsList'),
      promptAssetSelectedSummary: document.getElementById('promptAssetSelectedSummary'),
      promptAssetClearAllBtn: document.getElementById('promptAssetClearAllBtn'),
      promptAssetCancelBtn: document.getElementById('promptAssetCancelBtn'),
      promptAssetConfirmBtn: document.getElementById('promptAssetConfirmBtn'),
      modelHubPoolSummary: document.getElementById('modelHubPoolSummary'),
      modelHubCloseFooterBtn: document.getElementById('modelHubCloseFooterBtn'),
      geminiForm: document.getElementById('geminiForm'),
      geminiModeRow: document.getElementById('geminiModeRow'),
      geminiModePicker: document.getElementById('geminiModePicker'),
      geminiModeHint: document.getElementById('geminiModeHint'),
      geminiApiKeyGroup: document.getElementById('geminiApiKeyGroup'),
      providerApiKeyLabel: document.getElementById('providerApiKeyLabel'),
      providerBaseUrlLabel: document.getElementById('providerBaseUrlLabel'),
      geminiApiKeyInput: document.getElementById('geminiApiKeyInput'),
      toggleApiKeyVisibilityBtn: document.getElementById('toggleApiKeyVisibilityBtn'),
      apiKeyEyeShow: document.getElementById('apiKeyEyeShow'),
      apiKeyEyeHide: document.getElementById('apiKeyEyeHide'),
      geminiBaseUrlInput: document.getElementById('geminiBaseUrlInput'),
      dashscopeUrlRow: document.getElementById('dashscopeUrlRow'),
      dashscopeUrlInput: document.getElementById('dashscopeUrlInput'),
      fetchGeminiModelsBtn: document.getElementById('fetchGeminiModelsBtn'),
      enabledModelsList: document.getElementById('enabledModelsList'),
      addGeminiModelSelect: document.getElementById('addGeminiModelSelect'),
      modelSearchInput: document.getElementById('modelSearchInput'),
      addGeminiModelBtn: document.getElementById('addGeminiModelBtn'),
      addGeminiModelCustom: document.getElementById('addGeminiModelCustom'),
      geminiTestResult: document.getElementById('geminiTestResult'),
      testGeminiBtn: document.getElementById('testGeminiBtn'),
      geminiCancelBtn: document.getElementById('geminiCancelBtn'),

      // 弹窗 4：图片裁剪与缩放（背景图 / 头像通用）
      bgCropModalBackdrop: document.getElementById('bgCropModalBackdrop'),
      bgCropModalTitle: document.getElementById('bgCropModalTitle'),
      bgCropHint: document.getElementById('bgCropHint'),
      bgCropCloseBtn: document.getElementById('bgCropCloseBtn'),
      bgCropStage: document.getElementById('bgCropStage'),
      bgCropCanvas: document.getElementById('bgCropCanvas'),
      bgCropOverlay: document.getElementById('bgCropOverlay'),
      bgCropZoomRange: document.getElementById('bgCropZoomRange'),
      bgCropZoomValue: document.getElementById('bgCropZoomValue'),
      bgCropResetBtn: document.getElementById('bgCropResetBtn'),
      bgCropReuploadBtn: document.getElementById('bgCropReuploadBtn'),
      bgCropDimInfo: document.getElementById('bgCropDimInfo'),
      bgCropCancelBtn: document.getElementById('bgCropCancelBtn'),
      bgCropConfirmBtn: document.getElementById('bgCropConfirmBtn'),

      toastContainer: document.getElementById('toastContainer'),
    });
  }

  function formatTime(ts) {
    if (!ts) return '';
    const date = new Date(ts);
    const now = new Date();
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    const isToday =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    const hm = pad(date.getHours()) + ':' + pad(date.getMinutes());
    if (isToday) return '今天 ' + hm;
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + hm;
  }

  function formatTimeWithSeconds(ts) {
    if (!ts) return '—';
    const date = new Date(ts);
    const now = new Date();
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    const isToday =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    const hms = pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    if (isToday) return '今天 ' + hms;
    return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + hms;
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hours > 0) {
      return hours + '小时' + mins + '分' + secs + '秒';
    }
    return mins + '分' + secs + '秒';
  }

  function getLatestExecution(task) {
    if (!task || !Array.isArray(task.executionLogs) || task.executionLogs.length === 0) {
      return null;
    }
    return task.executionLogs[0];
  }

  function getLastSuccessfulExecution(task) {
    return (task.executionLogs || []).find(function (log) { return log && log.status === 'completed'; }) || null;
  }

  function getRework(task, log) {
    if (!log) return null;
    if (log.rework) return log.rework;
    // 旧记录只有摘要，优先保留当时能读到的审核意见和版本。
    const prefix = '审核打回重做：';
    if (log.status === 'completed' || !String(log.summary || '').startsWith(prefix)) return null;
    const logs = task.executionLogs || [];
    const previous = logs.slice(logs.indexOf(log) + 1).find(function (run) {
      return run && run.status === 'completed';
    });
    return { feedback: log.summary.slice(prefix.length), previousLogId: previous ? previous.id : '' };
  }

  function getCurrentSuccessfulExecution(task) {
    if (!task) return null;
    const allowedStatus =
      task.status === Workbench.STATUS.REVIEW ||
      task.status === Workbench.STATUS.DONE ||
      task.status === Workbench.STATUS.ARCHIVED ||
      (task.status === Workbench.STATUS.TODO && Workbench.store.isRecurringTask(task));
    if (!allowedStatus) return null;
    const latest = getLatestExecution(task);
    return latest && latest.status === 'completed' ? latest : null;
  }

  function isTaskAiRunning(taskId) {
    if (runningAiTaskIds[taskId]) return true;
    const task = Workbench.store.getTaskById(taskId);
    if (!task) return false;
    const latest = getLatestExecution(task);
    return Boolean(latest && latest.status === 'running' && latest.executorType === 'ai' &&
      (latest.jobId || latest.backendSubmissionAt));
  }

  function fillExecStatusPill(pillEl, log) {
    pillEl.innerHTML = '';
    pillEl.className = 'exec-status-pill ' + log.status;

    if (log.status === 'running') {
      const dot = document.createElement('span');
      dot.className = 'exec-pulse-dot';
      dot.setAttribute('aria-hidden', 'true');
      pillEl.appendChild(dot);

      const text = document.createElement('span');
      text.dataset.liveStart = String(log.startedAt);
      const label = log.rework || String(log.summary || '').startsWith('审核打回重做：') ? '重做中' : '进行中';
      text.dataset.livePrefix = label;
      const stage = log.liveStage ? String(log.liveStage).trim() : '';
      if (stage) {
        text.dataset.liveStage = stage;
      } else {
        delete text.dataset.liveStage;
      }
      text.textContent = label + ' · 已用时 ' + formatDuration(Date.now() - log.startedAt) + (stage ? (' · ' + stage) : '');
      pillEl.title = text.textContent;
      pillEl.appendChild(text);
    } else if (log.status === 'completed') {
      pillEl.textContent = '执行结束 · 用时 ' + formatDuration(log.durationMs);
    } else if (log.status === 'awaiting_approval') {
      pillEl.textContent = '⚠ 等待权限审批';
    } else if (log.status === 'cancelled') {
      pillEl.textContent = log.cancelledBy === 'manual_stop'
        ? ('已手动切断' + (log.durationMs ? (' · 用时 ' + formatDuration(log.durationMs)) : ''))
        : '本轮已取消';
    } else {
      pillEl.textContent = '执行失败 · 用时 ' + formatDuration(log.durationMs);
    }
  }

  function getScheduleControls(prefix) {
    return {
      onceCheck: els[prefix + 'ScheduleOnceCheck'],
      recurCheck: els[prefix + 'ScheduleRecurCheck'],
      onceBox: els[prefix + 'ScheduleOnceBox'],
      onceInput: els[prefix + 'ScheduleOnceInput'],
      recurBox: els[prefix + 'ScheduleRecurBox'],
      freq: els[prefix + 'ScheduleFreq'],
      weekday: els[prefix + 'ScheduleWeekday'],
      monthDay: els[prefix + 'ScheduleMonthDay'],
      hour: els[prefix + 'ScheduleHour'],
      minute: els[prefix + 'ScheduleMinute'],
      error: els[prefix + 'ScheduleError'],
    };
  }

  function formatDatetimeLocalValue(ts) {
    const d = new Date(ts);
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return (
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    );
  }

  function populateScheduleDropdowns() {
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    ['create', 'modal'].forEach(function (prefix) {
      const c = getScheduleControls(prefix);
      c.monthDay.innerHTML = '';
      for (let d = 1; d <= 31; d += 1) {
        const opt = document.createElement('option');
        opt.value = String(d);
        opt.textContent = d + '日';
        c.monthDay.appendChild(opt);
      }

      c.hour.innerHTML = '';
      for (let h = 0; h <= 23; h += 1) {
        const opt = document.createElement('option');
        opt.value = String(h);
        opt.textContent = pad(h) + '时';
        c.hour.appendChild(opt);
      }

      c.minute.innerHTML = '';
      for (let m = 0; m <= 59; m += 1) {
        const opt = document.createElement('option');
        opt.value = String(m);
        opt.textContent = pad(m) + '分';
        c.minute.appendChild(opt);
      }
    });
  }

  function syncScheduleControls(prefix) {
    const c = getScheduleControls(prefix);
    c.onceBox.hidden = !c.onceCheck.checked;
    c.recurBox.hidden = !c.recurCheck.checked;
    c.error.hidden = true;
    if (c.recurCheck.checked) {
      const freq = c.freq.value || 'daily';
      c.weekday.hidden = freq !== 'weekly';
      c.monthDay.hidden = freq !== 'monthly';
    }
  }

  function applyScheduleToControls(prefix, schedule) {
    const c = getScheduleControls(prefix);
    c.error.hidden = true;
    if (schedule && schedule.type === 'once') {
      c.onceCheck.checked = true;
      c.recurCheck.checked = false;
      c.onceInput.value = formatDatetimeLocalValue(schedule.runAt);
      c.freq.value = 'daily';
      c.weekday.value = '1';
      c.monthDay.value = '1';
      c.hour.value = '9';
      c.minute.value = '0';
    } else if (schedule && schedule.type === 'recurring') {
      c.onceCheck.checked = false;
      c.recurCheck.checked = true;
      c.onceInput.value = '';
      c.freq.value = schedule.frequency || 'daily';
      c.weekday.value = String(schedule.weekday || 1);
      c.monthDay.value = String(schedule.dayOfMonth || 1);
      c.hour.value = String(Number.isFinite(schedule.hour) ? schedule.hour : 9);
      c.minute.value = String(Number.isFinite(schedule.minute) ? schedule.minute : 0);
    } else {
      c.onceCheck.checked = false;
      c.recurCheck.checked = false;
      c.onceInput.value = '';
      c.freq.value = 'daily';
      c.weekday.value = '1';
      c.monthDay.value = '1';
      c.hour.value = '9';
      c.minute.value = '0';
    }
    syncScheduleControls(prefix);
  }

  function readScheduleFromControls(prefix) {
    const c = getScheduleControls(prefix);
    c.error.hidden = true;
    if (c.onceCheck.checked) {
      const val = (c.onceInput.value || '').trim();
      const ts = val ? new Date(val).getTime() : NaN;
      if (!val || !Number.isFinite(ts)) {
        c.error.textContent = '请选择单次定时执行的日期和时间';
        c.error.hidden = false;
        c.onceInput.focus();
        return { ok: false, schedule: null };
      }
      return { ok: true, schedule: { type: 'once', runAt: ts } };
    }
    if (c.recurCheck.checked) {
      return {
        ok: true,
        schedule: {
          type: 'recurring',
          frequency: c.freq.value || 'daily',
          weekday: parseInt(c.weekday.value, 10) || 1,
          dayOfMonth: parseInt(c.monthDay.value, 10) || 1,
          hour: parseInt(c.hour.value, 10) || 0,
          minute: parseInt(c.minute.value, 10) || 0,
        },
      };
    }
    return { ok: true, schedule: null };
  }

  function startLiveTimerTicker() {
    if (liveTimerInterval) clearInterval(liveTimerInterval);
    liveTimerInterval = setInterval(function () {
      updateDashboardClock();
      const nodes = document.querySelectorAll('[data-live-start]');
      if (!nodes.length) return;
      const now = Date.now();
      nodes.forEach(function (node) {
        const startTs = Number(node.dataset.liveStart);
        if (!startTs) return;
        const elapsed = formatDuration(now - startTs);
        if (node.dataset.livePrefix) {
          const stage = node.dataset.liveStage ? (' · ' + node.dataset.liveStage) : '';
          node.textContent = node.dataset.livePrefix + ' · 已用时 ' + elapsed + stage;
          if (node.parentElement && node.parentElement.classList.contains('exec-status-pill')) {
            node.parentElement.title = node.textContent;
          }
        } else {
          node.textContent = elapsed;
        }
      });
    }, 1000);
  }

  function formatHeaderDate() {
    const now = new Date();
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return (
      now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日 ' + weekdays[now.getDay()]
    );
  }

  function getAvatarInitial(name) {
    const trimmed = (name || '').trim();
    if (!trimmed) return '?';
    if (trimmed.indexOf('AI ') === 0 && trimmed.length > 3) {
      return trimmed.slice(3, 4);
    }
    return trimmed.slice(0, 1);
  }

  function renderAvatarContent(el, avatarImage, avatarColor, fallbackText) {
    el.innerHTML = '';
    if (avatarImage) {
      el.style.background = 'transparent';
      const img = document.createElement('img');
      img.src = avatarImage;
      img.alt = '';
      el.appendChild(img);
    } else {
      el.style.background = avatarColor || '#4f46e5';
      el.textContent = fallbackText;
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const isDark = theme === 'dark';
    els.themeIconSun.hidden = !isDark;
    els.themeIconMoon.hidden = isDark;
    const themeSelect = document.getElementById('prefTheme');
    if (themeSelect) themeSelect.value = isDark ? 'dark' : 'light';
  }

  // 【小工具】左侧短列表：当前选中的小工具（界面偏好，存在浏览器里）
  const UTILITIES_VIEW_KEY = 'workbench_utilities_view_v1';
  const UTILITIES_VIEWS = ['market', 'memo'];
  S.activeUtilityView = (function () {
    try {
      const saved = global.localStorage.getItem(UTILITIES_VIEW_KEY);
      if (UTILITIES_VIEWS.indexOf(saved) !== -1) return saved;
    } catch (e) {}
    return 'market';
  })();

  function applyUtilityView() {
    const activeSub = UTILITIES_VIEWS.indexOf(S.activeUtilityView) !== -1 ? S.activeUtilityView : 'market';
    S.activeUtilityView = activeSub;
    document.querySelectorAll('[data-utility-section]').forEach(function (panel) {
      const isActive = panel.dataset.utilitySection === activeSub;
      panel.classList.toggle('is-active', isActive);
      panel.hidden = !isActive;
    });
    document.querySelectorAll('#utilitiesNav [data-utility-view]').forEach(function (btn) {
      const isActive = btn.dataset.utilityView === activeSub;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-current', isActive ? 'true' : 'false');
    });

    if (S.currentView !== 'utilities') return;
    if (activeSub !== 'memo' && typeof U.flushMemoSave === 'function') U.flushMemoSave();
    if (activeSub === 'memo' && typeof U.renderMemos === 'function') U.renderMemos();
    if (activeSub === 'market') {
      ensureMarketAutoTicker();
      if (!S.marketDataCache || Date.now() >= (S.marketDataCache.nextRefreshAt || 0)) {
        loadMarketDashboard(false);
      } else {
        renderMarketDashboard(S.marketDataCache);
      }
    }
  }

  function setUtilityView(subView) {
    if (UTILITIES_VIEWS.indexOf(subView) === -1) return;
    if (S.activeUtilityView === 'memo' && subView !== 'memo' && typeof U.flushMemoSave === 'function') {
      U.flushMemoSave();
    }
    S.activeUtilityView = subView;
    try {
      global.localStorage.setItem(UTILITIES_VIEW_KEY, subView);
    } catch (e) {}
    applyUtilityView();
  }

  function applyView(view) {
    // 兼容旧的 market / memo 视图名，统一落入「小工具」对应子页
    if (view === 'market' || view === 'memo') {
      S.activeUtilityView = view;
      try {
        global.localStorage.setItem(UTILITIES_VIEW_KEY, view);
      } catch (e) {}
      view = 'utilities';
    }
    const leavingMemo =
      S.currentView === 'utilities' &&
      S.activeUtilityView === 'memo' &&
      view !== 'utilities';
    if (leavingMemo && typeof U.flushMemoSave === 'function') U.flushMemoSave();

    S.currentView = view;
    els.viewTabs.forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.view === view);
    });
    els.homeDashboardCard.hidden = view !== 'all';
    els.taskModuleCard.hidden = view !== 'all' && view !== 'tasks';
    els.memberModuleCard.hidden = view !== 'all' && view !== 'members';
    els.projectModuleCard.hidden = view !== 'projects';
    if (els.promptLibraryCard) els.promptLibraryCard.hidden = view !== 'projects';
    if (view === 'projects') {
      U.refreshProjectLibrary();
      if (typeof U.refreshPromptLibrary === 'function') U.refreshPromptLibrary(true);
    }
    if (els.utilitiesModuleCard) {
      els.utilitiesModuleCard.hidden = view !== 'utilities';
    }
    els.settingsModuleCard.hidden = view !== 'all' && view !== 'settings';
    applyUtilityView();
  }

  function renderGeminiStatusBadge() {
    const hasReady = Workbench.gemini.isReady();
    els.geminiStatusDot.className = 'status-dot ' + (hasReady ? 'ready' : 'unconfigured');
    els.geminiStatusText.textContent = '配置模型';
  }

  // 只清掉普通提示，不影响正在显示的卡片移动提醒
  function clearRegularToasts() {
    Array.prototype.slice.call(els.toastContainer.querySelectorAll('.toast:not(.move-notice)')).forEach(function (node) {
      node.remove();
    });
  }

  function showToast(message, options) {
    const opts = options || {};
    clearRegularToasts();
    if (toastTimer) clearTimeout(toastTimer);

    const toast = document.createElement('div');
    toast.className = 'toast';

    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(text);

    if (opts.undoable) toast.appendChild(createUndoButton());

    if (opts.errorTaskId) {
      const errorBtn = document.createElement('button');
      errorBtn.type = 'button';
      errorBtn.className = 'toast-undo';
      errorBtn.textContent = '查看处理';
      errorBtn.addEventListener('click', function () {
        openTaskModal(opts.errorTaskId, { focusError: true });
      });
      toast.appendChild(errorBtn);
    }

    els.toastContainer.appendChild(toast);
    toastTimer = setTimeout(clearRegularToasts, opts.errorTaskId ? 9000 : toastDuration(opts.undoable));
  }

  // 提示显示时长在「设置管理 → 显示与提醒」里调，默认普通 4 秒、带「撤销」6 秒（报错提示固定 9 秒）
  function toastDuration(undoable) {
    const prefs = Workbench.store.getPreferences();
    return (undoable ? prefs.toastUndoSeconds : prefs.toastSeconds) * 1000;
  }

  // 「撤销」：撤销后如果有卡片移回原列，移动提醒会注明「已撤销上一步操作」，不再另弹提示
  function createUndoButton() {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo';
    undoBtn.textContent = '撤销';
    undoBtn.addEventListener('click', function () {
      const movesBefore = U.cardMoveCount || 0;
      if (!Workbench.store.undo()) return;
      const notice = undoBtn.closest('.toast');
      if (notice) notice.remove();
      if (typeof U.noteUndo === 'function') U.noteUndo();
      renderAll();
      if (!els.templateManagerBackdrop.hidden) renderTemplateManagerList();
      if ((U.cardMoveCount || 0) === movesBefore) showToast('已撤销上一步操作', { undoable: false });
    });
    return undoBtn;
  }

  // 卡片换列提醒：屏幕下方浮出，可同时显示多条，与普通提示互不覆盖。
  // options.extra：补充说明（如「已指派给「我」，开始计时」）；options.undoable：显示「撤销」按钮
  const MOVE_NOTICE_FADE_MS = 200;
  const MOVE_NOTICE_COLUMN_LABELS = {
    todo: '待做事项',
    in_progress: '进行中',
    awaiting_review: '待验收',
    done: '已完成',
    archived: '历史任务',
    deleted: '已删除',
  };

  function showMoveNotice(title, status, count, options) {
    const opts = options || {};
    const column = MOVE_NOTICE_COLUMN_LABELS[status] || status;
    const notice = document.createElement('div');
    notice.className = 'toast move-notice';
    notice.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = (count > 1
      ? '「' + title + '」等 ' + count + ' 个任务已移动到「' + column + '」'
      : '「' + title + '」任务已移动到「' + column + '」') + (opts.extra ? ' · ' + opts.extra : '');
    notice.appendChild(text);
    if (opts.undoable) notice.appendChild(createUndoButton());
    els.toastContainer.insertBefore(notice, els.toastContainer.firstChild);
    const duration = toastDuration(opts.undoable);
    setTimeout(function () { notice.classList.add('is-leaving'); }, duration - MOVE_NOTICE_FADE_MS);
    setTimeout(function () { notice.remove(); }, duration);
  }

  // 任务完成提醒：任务组完成一步（停在「待继续」）或任务全部完成（进入「待验收」）时，
  // 屏幕下方浮出一条可点击的提醒（点开任务详情），并按设置播放提示音。
  // 什么算「完成」由 store.getCompletionEvent 判定；何时提醒、只提醒一次由看板渲染（board.js）负责。
  function completionNoticeText(event, extra) {
    const name = '「' + event.taskTitle + '」';
    let text;
    if (event.kind === 'step') {
      const stepNo = event.stepNumber ? '第 ' + event.stepNumber + (event.stepTotal ? '/' + event.stepTotal : '') + ' 步' : '本步';
      text = '✅ ' + name + stepNo + (event.stepTitle ? '「' + event.stepTitle + '」' : '') + '已完成，待继续下一步';
    } else if (event.isGroup) {
      text = '🎉 ' + name + '全部 ' + (event.stepTotal || '') + ' 步已完成，已移到「待验收」';
    } else {
      text = '🎉 ' + name + '已完成，已移到「待验收」';
    }
    return extra ? text + ' · ' + extra : text;
  }

  function showCompletionNotice(event, extra, options) {
    const notice = document.createElement('div');
    notice.className = 'toast move-notice completion-notice is-' + event.kind;
    notice.setAttribute('role', 'status');
    notice.tabIndex = 0;
    notice.title = '点击查看任务详情';
    const text = document.createElement('span');
    text.textContent = completionNoticeText(event, extra);
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'toast-undo';
    view.textContent = '查看';
    notice.append(text, view);
    const open = function () {
      notice.remove();
      if (Workbench.store.getTaskById(event.taskId)) openTaskModal(event.taskId);
    };
    notice.addEventListener('click', open);
    notice.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
    els.toastContainer.insertBefore(notice, els.toastContainer.firstChild);
    const duration = toastDuration(true);
    setTimeout(function () { notice.classList.add('is-leaving'); }, duration - MOVE_NOTICE_FADE_MS);
    setTimeout(function () { notice.remove(); }, duration);
    if (!(options && options.silent)) playCompletionChime(event.kind);
  }

  // 提示音用 Web Audio 现场合成，不加载音频文件。浏览器要求用户先和页面交互过才能出声，
  // 所以在第一次点击或按键时才创建播放器；之前的完成提醒只弹通知、不出声，也不报错。
  let chimeContext = null;

  function unlockChime() {
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      if (!chimeContext) chimeContext = new AudioCtx();
      if (chimeContext.state === 'suspended') chimeContext.resume().catch(function () {});
    } catch (err) {
      chimeContext = null;
    }
  }
  ['pointerdown', 'keydown'].forEach(function (type) {
    document.addEventListener(type, unlockChime, { capture: true, passive: true });
  });

  // 一声柔和的短音：正弦波，快速起音后指数衰减，叠一点高八度让音色更亮
  function playChimeNote(ctx, startAt, freq, peak) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.42);
    gain.connect(ctx.destination);
    [[freq, 1], [freq * 2, 0.18]].forEach(function (partial) {
      const osc = ctx.createOscillator();
      const level = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(partial[0], startAt);
      level.gain.value = partial[1];
      osc.connect(level);
      level.connect(gain);
      osc.start(startAt);
      osc.stop(startAt + 0.45);
    });
  }

  // 本页现在能不能出声：提示音开着，且用户在本页点过或按过键（播放器已就绪）
  function canPlayCompletionChime() {
    return Boolean(Workbench.store.getPreferences().completionSound &&
      chimeContext && chimeContext.state !== 'closed');
  }

  // kind：'step' 中间步骤完成，轻的一声；'final' 全部完成，稍明显的两声（上行）
  function playCompletionChime(kind) {
    try {
      if (!Workbench.store.getPreferences().completionSound) return;
      const ctx = chimeContext;
      if (!ctx || ctx.state === 'closed') return;
      const play = function () {
        if (ctx.state !== 'running') return;
        const t = ctx.currentTime + 0.02;
        if (kind === 'final') {
          playChimeNote(ctx, t, 784, 0.12);         // G5
          playChimeNote(ctx, t + 0.16, 1047, 0.12); // C6
        } else {
          playChimeNote(ctx, t, 880, 0.07);         // A5
        }
      };
      if (ctx.state === 'running') play();
      else ctx.resume().then(play).catch(function () {});
    } catch (err) {
      // 浏览器不支持或禁止播放：只显示通知
    }
  }

  function setChipGroupActive(container, attrName, value) {
    const kebabAttr = String(attrName || '').replace(/([A-Z])/g, function (m) {
      return '-' + m.toLowerCase();
    });
    container.querySelectorAll('[data-' + kebabAttr + ']').forEach(function (el) {
      el.classList.toggle('active', el.dataset[attrName] === value);
    });
  }

  // -------------------- 渲染类别与指派下拉列表 --------------------

  function createSubtaskIconSvg(size) {
    const px = String(size || 13);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'subtask-icon');
    svg.setAttribute('width', px);
    svg.setAttribute('height', px);
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '4');
    dot.setAttribute('cy', '3.5');
    dot.setAttribute('r', '1.8');
    dot.setAttribute('fill', 'currentColor');
    dot.setAttribute('stroke', 'none');

    const branch = document.createElementNS(ns, 'path');
    branch.setAttribute('d', 'M4 5.5V9.5C4 10.6 4.9 11.5 6 11.5H12.5');

    const head = document.createElementNS(ns, 'polyline');
    head.setAttribute('points', '10 9 12.5 11.5 10 14');

    svg.append(dot, branch, head);
    return svg;
  }

  function populateParentTaskSelect(selectEl, selectedId, excludeTaskId) {
    if (!selectEl) return;
    const allTasks = Workbench.store.getTasks();
    const candidates = allTasks.filter(function (t) {
      if (!t || t.id === excludeTaskId) return false;
      if (t.status === Workbench.STATUS.DELETED) return false;
      return t.taskLevel !== 'sub' && !t.isGroup;   // 任务组是容器，不能当父任务
    });
    selectEl.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '不关联主任务（独立子任务）';
    selectEl.appendChild(noneOpt);

    candidates.forEach(function (t) {
      const opt = document.createElement('option');
      opt.value = t.id;
      const codePrefix = t.taskCode ? ('[' + t.taskCode + '] ') : '';
      const shortTitle = t.title.length > 26 ? (t.title.slice(0, 26) + '…') : t.title;
      opt.textContent = codePrefix + shortTitle;
      selectEl.appendChild(opt);
    });
    selectEl.value = selectedId && candidates.some(function (t) { return t.id === selectedId; }) ? selectedId : '';
  }

  function syncTaskLevelControls(prefix) {
    const isCreate = prefix === 'create';
    const level = isCreate ? S.createTaskLevel : S.modalTaskLevel;
    const picker = isCreate ? els.createTaskLevelPicker : els.modalTaskLevelPicker;
    const parentRow = isCreate ? els.createParentTaskRow : els.modalParentTaskRow;
    if (picker) {
      setChipGroupActive(picker, 'taskLevel', level);
    }
    if (parentRow) {
      parentRow.hidden = level !== 'sub';
    }
  }

  // 推理强度下拉：只列这个模型真有的档位（由 store.getReasoningOptions 给出），已存的值不在其中时保留并标明
  function fillReasoningSelect(selectEl, options, value) {
    if (!selectEl) return;
    selectEl.innerHTML = '';
    options.forEach(function (o) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      selectEl.appendChild(opt);
    });
    selectEl.value = value || '';
    if (selectEl.value !== (value || '')) selectEl.value = '';
  }

  // 任务的推理强度跟着指派员工绑定的模型走；没指派 AI 员工时只能选「默认」
  function populateTaskReasoningSelect(selectEl, assigneeId, value) {
    const member = assigneeId ? Workbench.store.getMemberById(assigneeId) : null;
    if (!member || member.type !== 'ai') {
      fillReasoningSelect(selectEl, Workbench.store.getReasoningOptions('', value, '默认（指派 AI 员工后可选档位）'), value);
      return;
    }
    const fromMember = Workbench.store.resolveReasoning({}, member);
    const hint = fromMember.level ? '默认（按员工设置：' + Workbench.store.reasoningLabel(fromMember.level) + '）' : '';
    fillReasoningSelect(selectEl, Workbench.store.getReasoningOptions(Workbench.store.getMemberModelId(member), value, hint), value);
  }

  function populateMemberReasoningSelect(selectEl, modelId, value) {
    const options = Workbench.store.getReasoningOptions(modelId, value);
    fillReasoningSelect(selectEl, options, value);
    return options.filter(function (o) { return o.value && !o.unsupported; }).length;
  }

  // 交付要求：新建 / 编辑任务和任务组步骤共用一组控件（格式、数量、最短时长、必须联网查证）
  function renderDeliveryContractFields(box, contract) {
    if (!box) return;
    const current = Workbench.store.normalizeDeliveryContract(contract) || {};
    const formats = Workbench.DELIVERY_FORMATS || [];
    const make = function (tag, cls, text) {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text) node.textContent = text;
      return node;
    };
    box.innerHTML = '';

    const row = make('div', 'field-row');
    const label = make('span', 'field-label', '交付要求');
    label.id = box.id + 'Label';
    const select = make('select', 'field-select delivery-format');
    select.setAttribute('aria-labelledby', label.id);
    select.appendChild(new Option('不限（按任务正文判断）', ''));
    formats.forEach(function (f) {
      select.appendChild(new Option(f.exts.length === 1 ? f.label + '（' + f.exts[0] + '）' : f.label, f.id));
    });
    select.value = current.format || '';
    row.append(label, select);

    const detail = make('div', 'delivery-detail');
    const count = make('input', 'field-input delivery-count');
    count.type = 'number';
    count.min = '1';
    count.max = '50';
    count.value = String(current.minCount || 1);
    count.setAttribute('aria-label', '至少交付几个');
    const unit = make('span', 'delivery-unit');
    const durationWrap = make('span', 'delivery-duration-wrap');
    const duration = make('input', 'field-input delivery-duration');
    duration.type = 'number';
    duration.min = '0';
    duration.max = '7200';
    duration.placeholder = '不限';
    duration.value = current.minDurationSec ? String(current.minDurationSec) : '';
    duration.setAttribute('aria-label', '每个最短时长（秒）');
    const durationUnit = make('span', 'delivery-duration-unit');
    durationWrap.append(durationUnit, duration, make('span', '', '秒'));
    detail.append(make('span', '', '至少'), count, unit, durationWrap);

    const web = make('label', 'schedule-check-pill delivery-web');
    const webBox = make('input');
    webBox.type = 'checkbox';
    webBox.className = 'delivery-web-check';
    webBox.checked = Boolean(current.requireWebSearch);
    web.append(webBox, make('span', '', '必须联网查证'));

    const options = make('div', 'delivery-options');
    options.append(detail, web);
    const help = make('p', 'helper-text', '选了格式就按这里检查交付，不再从正文里猜；勾了联网查证，没成功联网就不算完成。');

    function sync() {
      const fmt = formats.find(function (f) { return f.id === select.value; });
      detail.hidden = !fmt;
      unit.textContent = fmt ? fmt.unit : '';
      durationWrap.hidden = !(fmt && fmt.timed);
      durationUnit.textContent = fmt ? '，每' + fmt.unit + '不少于' : '';
    }
    select.addEventListener('change', sync);
    sync();
    box.append(row, options, help);
  }

  function readDeliveryContractFields(box) {
    if (!box) return null;
    const pick = function (cls) { return box.querySelector('.' + cls); };
    const select = pick('delivery-format');
    if (!select) return null;
    return Workbench.store.normalizeDeliveryContract({
      format: select.value,
      minCount: pick('delivery-count') ? pick('delivery-count').value : 1,
      minDurationSec: pick('delivery-duration') ? pick('delivery-duration').value : 0,
      requireWebSearch: Boolean(pick('delivery-web-check') && pick('delivery-web-check').checked),
    });
  }

  function populateCategorySelect(selectEl, selectedId, emptyLabel) {
    const categories = Workbench.store.getCategories();
    selectEl.innerHTML = '';

    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = emptyLabel || '未选择类别';
    selectEl.appendChild(emptyOpt);

    categories.forEach(function (cat) {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.builtin ? (cat.name + '（内置）') : cat.name;
      selectEl.appendChild(opt);
    });

    selectEl.value = selectedId || '';
    if (selectEl.value !== (selectedId || '')) {
      selectEl.value = '';
    }
  }

  function populateAssigneeSelect(selectEl, selectedId) {
    const members = Workbench.store.getMembers();
    const aiMembers = members.filter(function (m) { return m.type === 'ai'; });
    const humanMembers = members.filter(function (m) { return m.type !== 'ai'; });

    selectEl.innerHTML = '';

    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '未指派';
    selectEl.appendChild(noneOpt);

    if (aiMembers.length > 0) {
      const aiGroup = document.createElement('optgroup');
      aiGroup.label = '🤖 AI 员工';
      aiMembers.forEach(function (m) {
        const opt = document.createElement('option');
        opt.value = m.id;
        // 已绑定模型时不显示模型名，只在未绑定时提醒
        const mId = Workbench.store.getMemberModelId(m);
        opt.textContent = m.name + ' · ' + m.role + (mId ? '' : ' [未配置模型]');
        aiGroup.appendChild(opt);
      });
      selectEl.appendChild(aiGroup);
    }

    if (humanMembers.length > 0) {
      const humanGroup = document.createElement('optgroup');
      humanGroup.label = '👤 人类成员';
      humanMembers.forEach(function (m) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.name + ' · ' + m.role;
        humanGroup.appendChild(opt);
      });
      selectEl.appendChild(humanGroup);
    }

    selectEl.value = selectedId || '';
    if (selectEl.value !== (selectedId || '')) {
      selectEl.value = '';
    }
  }

  function bindCoreEvents() {
    // 视图切换
    els.viewTabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        applyView(tab.dataset.view || 'all');
      });
    });

    // 小工具左侧短列表切换
    document.querySelectorAll('#utilitiesNav [data-utility-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setUtilityView(btn.dataset.utilityView);
      });
    });
    applyUtilityView();

    // 主题切换
    els.themeToggleBtn.addEventListener('click', function () {
      const current = document.documentElement.getAttribute('data-theme');
      const next = Workbench.store.setTheme(current === 'dark' ? 'light' : 'dark');
      applyTheme(next);
    });
  }

  Object.assign(U, {
    applyScheduleToControls: applyScheduleToControls,
    applyTheme: applyTheme,
    applyUtilityView: applyUtilityView,
    applyView: applyView,
    setUtilityView: setUtilityView,
    bindCoreEvents: bindCoreEvents,
    cacheElements: cacheElements,
    createSubtaskIconSvg: createSubtaskIconSvg,
    els: els,
    expandedHistoryRounds: expandedHistoryRounds,
    fillExecStatusPill: fillExecStatusPill,
    formatDatetimeLocalValue: formatDatetimeLocalValue,
    formatDuration: formatDuration,
    formatHeaderDate: formatHeaderDate,
    formatTime: formatTime,
    formatTimeWithSeconds: formatTimeWithSeconds,
    getAvatarInitial: getAvatarInitial,
    getCurrentSuccessfulExecution: getCurrentSuccessfulExecution,
    getLastSuccessfulExecution: getLastSuccessfulExecution,
    getLatestExecution: getLatestExecution,
    getProviderConfigFromStore: getProviderConfigFromStore,
    getProviderMeta: getProviderMeta,
    getRework: getRework,
    getScheduleControls: getScheduleControls,
    isTaskAiRunning: isTaskAiRunning,
    populateAssigneeSelect: populateAssigneeSelect,
    populateCategorySelect: populateCategorySelect,
    populateTaskReasoningSelect: populateTaskReasoningSelect,
    populateMemberReasoningSelect: populateMemberReasoningSelect,
    renderDeliveryContractFields: renderDeliveryContractFields,
    readDeliveryContractFields: readDeliveryContractFields,
    populateParentTaskSelect: populateParentTaskSelect,
    populateScheduleDropdowns: populateScheduleDropdowns,
    readScheduleFromControls: readScheduleFromControls,
    renderAvatarContent: renderAvatarContent,
    renderGeminiStatusBadge: renderGeminiStatusBadge,
    runningAiTaskIds: runningAiTaskIds,
    setChipGroupActive: setChipGroupActive,
    showMoveNotice: showMoveNotice,
    showCompletionNotice: showCompletionNotice,
    playCompletionChime: playCompletionChime,
    canPlayCompletionChime: canPlayCompletionChime,
    showToast: showToast,
    startLiveTimerTicker: startLiveTimerTicker,
    syncScheduleControls: syncScheduleControls,
    syncTaskLevelControls: syncTaskLevelControls,
  });
})(window);

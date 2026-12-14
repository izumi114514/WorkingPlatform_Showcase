window.Workbench.storeModules.migration = function (state, domain, Workbench) {
  'use strict';
  const { TASKS_KEY, TASK_CODE_REGISTRY_KEY, TASK_TEMPLATES_KEY, MEMBERS_KEY, MEMBER_GROUPS_KEY,
    MEMBER_ID_REGISTRY_KEY, CATEGORIES_KEY, GEMINI_KEY, DEEPSEEK_KEY, OPENAI_KEY, ALIYUN_KEY,
    FAL_KEY, AGY_CLI_KEY, MEMBER_OUTPUTS_KEY, SEED_CLEANED_KEY, PRESET_MODELS_CLEANED_KEY,
    ERROR_TEST_INJECTED_KEY, LEGACY_SEED_TITLES, STATUS } = domain.constants;

  function load() {
    const needPresetCleanup = !domain.storage.storage().getItem(PRESET_MODELS_CLEANED_KEY);

    // 1. 加载 Gemini 配置与实际拉取的模型列表（不预设假模型）
    try {
      const rawCfg = domain.storage.storage().getItem(GEMINI_KEY);
      const defaults = domain.providers.getDefaultGeminiConfig();
      if (rawCfg) {
        const parsed = JSON.parse(rawCfg);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = domain.providers.normalizeFetchedModels(parsed.fetchedModels);
        let enabled = Array.isArray(parsed.enabledModels) ? domain.providers.dedupeModelList(parsed.enabledModels) : [];

        // 一次性清理旧版本在未配 Key 时自动塞入的预设模型
        if (needPresetCleanup && !apiKey && mode !== 'proxy' && fetched.length === 0) {
          enabled = [];
        }

        state.geminiConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : defaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : defaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
        if (needPresetCleanup) {
          domain.storage.writeStorage(GEMINI_KEY, state.geminiConfig);
        }
      } else {
        state.geminiConfig = defaults;
      }
    } catch (err) {
      state.geminiConfig = domain.providers.getDefaultGeminiConfig();
    }

    // 1.5 加载 DeepSeek 配置与实际拉取的模型列表
    try {
      const rawOa = domain.storage.storage().getItem(OPENAI_KEY);
      const oaDefaults = domain.providers.getDefaultOpenAIConfig();
      if (rawOa) {
        const parsed = JSON.parse(rawOa);
        state.openaiConfig = Object.assign(oaDefaults, {
          mode: parsed.mode === 'proxy' ? 'proxy' : 'direct',
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? parsed.baseUrl.trim().replace(/\/+$/, '')
            : oaDefaults.baseUrl,
          proxyUrl: parsed.proxyUrl || oaDefaults.proxyUrl,
          enabledModels: domain.providers.dedupeModelList(parsed.enabledModels || []),
          fetchedModels: domain.providers.normalizeFetchedModels(parsed.fetchedModels),
        });
      } else {
        state.openaiConfig = oaDefaults;
      }
      if (needPresetCleanup && !state.openaiConfig.apiKey && state.openaiConfig.mode !== 'proxy') {
        state.openaiConfig.enabledModels = [];
      }
    } catch (err) {
      state.openaiConfig = domain.providers.getDefaultOpenAIConfig();
    }

    try {
      const rawFal = domain.storage.storage().getItem(FAL_KEY);
      const falDefaults = domain.providers.getDefaultFalConfig();
      if (rawFal) {
        const parsed = JSON.parse(rawFal);
        state.falConfig = Object.assign(falDefaults, {
          mode: parsed.mode === 'direct' ? 'direct' : 'proxy',
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim().replace(/^(?:Key|Bearer)\s+/i, '').trim() : '',
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? parsed.baseUrl.trim().replace(/\/+$/, '')
            : falDefaults.baseUrl,
          proxyUrl: parsed.proxyUrl || falDefaults.proxyUrl,
          enabledModels: domain.providers.dedupeModelList(parsed.enabledModels || []),
          fetchedModels: domain.providers.normalizeFetchedModels(parsed.fetchedModels),
        });
      } else {
        state.falConfig = falDefaults;
      }
    } catch (err) {
      state.falConfig = domain.providers.getDefaultFalConfig();
    }

    try {
      const rawDs = domain.storage.storage().getItem(DEEPSEEK_KEY);
      const dsDefaults = domain.providers.getDefaultDeepSeekConfig();
      if (rawDs) {
        const parsed = JSON.parse(rawDs);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = domain.providers.normalizeFetchedModels(parsed.fetchedModels);
        let enabled = Array.isArray(parsed.enabledModels) ? domain.providers.dedupeModelList(parsed.enabledModels) : [];

        if (needPresetCleanup && !apiKey && mode !== 'proxy' && fetched.length === 0) {
          enabled = [];
        }

        state.deepseekConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : dsDefaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : dsDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
        if (needPresetCleanup) {
          domain.storage.writeStorage(DEEPSEEK_KEY, state.deepseekConfig);
        }
      } else {
        state.deepseekConfig = dsDefaults;
      }
    } catch (err) {
      state.deepseekConfig = domain.providers.getDefaultDeepSeekConfig();
    }

    // 1.6 加载阿里云百炼（通义/万相）配置与模型列表
    try {
      const rawAli = domain.storage.storage().getItem(ALIYUN_KEY);
      const aliDefaults = domain.providers.getDefaultAliyunConfig();
      if (rawAli) {
        const parsed = JSON.parse(rawAli);
        const mode = parsed.mode === 'proxy' ? 'proxy' : 'direct';
        const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
        const fetched = domain.providers.normalizeFetchedModels(parsed.fetchedModels);
        const enabled = Array.isArray(parsed.enabledModels) ? domain.providers.dedupeModelList(parsed.enabledModels) : [];
        state.aliyunConfig = {
          mode: mode,
          apiKey: apiKey,
          baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : aliDefaults.baseUrl,
          proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim() ? parsed.proxyUrl.trim() : aliDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
      } else {
        state.aliyunConfig = aliDefaults;
      }
    } catch (err) {
      state.aliyunConfig = domain.providers.getDefaultAliyunConfig();
    }

    // 1.7 加载 Antigravity CLI（本机套餐额度）配置与模型列表
    try {
      const rawAgy = domain.storage.storage().getItem(AGY_CLI_KEY);
      const agyDefaults = domain.providers.getDefaultAgyCliConfig();
      if (rawAgy) {
        const parsed = JSON.parse(rawAgy);
        const fetched = domain.providers.normalizeFetchedModels(parsed.fetchedModels);
        const enabled = Array.isArray(parsed.enabledModels) ? domain.providers.dedupeModelList(parsed.enabledModels) : [];
        state.agyCliConfig = {
          mode: 'proxy',
          apiKey: '',
          baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '',
          proxyUrl: agyDefaults.proxyUrl,
          enabledModels: enabled,
          fetchedModels: fetched,
        };
      } else {
        state.agyCliConfig = agyDefaults;
      }
    } catch (err) {
      state.agyCliConfig = domain.providers.getDefaultAgyCliConfig();
    }

    if (needPresetCleanup) {
      try {
        domain.storage.storage().setItem(PRESET_MODELS_CLEANED_KEY, '1');
      } catch (e) {
        // ignore
      }
    }

    // 2. 加载任务类别
    try {
      const rawCategories = domain.storage.storage().getItem(CATEGORIES_KEY);
      if (rawCategories === null) {
        state.categories = domain.categories.createSeedCategories();
        domain.storage.writeStorage(CATEGORIES_KEY, state.categories);
      } else {
        const parsed = JSON.parse(rawCategories);
        state.categories = Array.isArray(parsed) ? parsed : domain.categories.createSeedCategories();
      }
    } catch (err) {
      state.categories = domain.categories.createSeedCategories();
    }
    domain.categories.ensureBuiltinCategories();

    // 2.8 加载永久员工编号注册表（0000~9999，删除与改名均永久保留不复用）
    try {
      const rawReg = domain.storage.storage().getItem(MEMBER_ID_REGISTRY_KEY);
      const parsedReg = rawReg ? JSON.parse(rawReg) : null;
      if (parsedReg && typeof parsedReg === 'object' && !Array.isArray(parsedReg)) {
        state.memberIdRegistry = {
          nextId: Math.max(0, parseInt(parsedReg.nextId, 10) || 0),
          records: (parsedReg.records && typeof parsedReg.records === 'object' && !Array.isArray(parsedReg.records))
            ? parsedReg.records
            : {},
        };
      } else {
        state.memberIdRegistry = { nextId: 0, records: {} };
      }
    } catch (err) {
      state.memberIdRegistry = { nextId: 0, records: {} };
    }

    // 3. 加载人员档案
    try {
      const rawMembers = domain.storage.storage().getItem(MEMBERS_KEY);
      if (rawMembers === null) {
        state.members = domain.members.createSeedMembers();
        domain.storage.writeStorage(MEMBERS_KEY, state.members);
      } else {
        const parsed = JSON.parse(rawMembers);
        state.members = Array.isArray(parsed)
          ? parsed.map(function (m) { return domain.members.normalizeMember(m); })
          : domain.members.createSeedMembers();
        domain.storage.writeStorage(MEMBERS_KEY, state.members);
      }
    } catch (err) {
      state.members = domain.members.createSeedMembers();
    }
    domain.registry.ensureMemberEmployeeIds();

    // 3.1 加载人员分类；没有排序号的人员按现有顺序补上
    try {
      const rawGroups = domain.storage.storage().getItem(MEMBER_GROUPS_KEY);
      const parsedGroups = rawGroups ? JSON.parse(rawGroups) : [];
      state.memberGroups = Array.isArray(parsedGroups) ? parsedGroups.map(domain.members.normalizeMemberGroup).filter(Boolean) : [];
    } catch (err) {
      state.memberGroups = [];
    }
    let memberOrderFilled = false;
    state.members.forEach(function (m, i) {
      if (!Number.isFinite(m.sortOrder)) {
        m.sortOrder = i;
        memberOrderFilled = true;
      }
    });
    if (memberOrderFilled) domain.storage.writeStorage(MEMBERS_KEY, state.members);

    // 3.6 加载任务模板库
    try {
      const rawTemplates = domain.storage.storage().getItem(TASK_TEMPLATES_KEY);
      const parsedTpls = rawTemplates ? JSON.parse(rawTemplates) : [];
      state.taskTemplates = Array.isArray(parsedTpls)
        ? parsedTpls.map(function (tpl) { return domain.templates.normalizeTaskTemplate(tpl); }).filter(Boolean)
        : [];
    } catch (err) {
      state.taskTemplates = [];
    }

    // 3.5 加载员工产出目录索引
    try {
      const rawOutputs = domain.storage.storage().getItem(MEMBER_OUTPUTS_KEY);
      const parsedOutputs = rawOutputs ? JSON.parse(rawOutputs) : {};
      state.memberOutputs = parsedOutputs && typeof parsedOutputs === 'object' && !Array.isArray(parsedOutputs)
        ? parsedOutputs
        : {};
    } catch (err) {
      state.memberOutputs = {};
    }

    // 3.8 加载任务永久编号注册表
    try {
      const rawCodeReg = domain.storage.storage().getItem(TASK_CODE_REGISTRY_KEY);
      const parsedCodeReg = rawCodeReg ? JSON.parse(rawCodeReg) : null;
      if (parsedCodeReg && typeof parsedCodeReg === 'object' && !Array.isArray(parsedCodeReg)) {
        state.taskCodeRegistry = {
          dailySeq: (parsedCodeReg.dailySeq && typeof parsedCodeReg.dailySeq === 'object') ? parsedCodeReg.dailySeq : {},
          subSeq: (parsedCodeReg.subSeq && typeof parsedCodeReg.subSeq === 'object') ? parsedCodeReg.subSeq : {},
          usedCodes: (parsedCodeReg.usedCodes && typeof parsedCodeReg.usedCodes === 'object') ? parsedCodeReg.usedCodes : {},
        };
      } else {
        state.taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
      }
    } catch (err) {
      state.taskCodeRegistry = { dailySeq: {}, subSeq: {}, usedCodes: {} };
    }

    // 4. 加载任务列表
    try {
      const rawTasks = domain.storage.storage().getItem(TASKS_KEY);
      if (rawTasks === null) {
        state.tasks = domain.categories.createSeedTasks();
        domain.storage.writeStorage(TASKS_KEY, state.tasks);
      } else {
        const parsed = JSON.parse(rawTasks);
        state.tasks = Array.isArray(parsed)
          ? parsed.map(function (t) { return domain.fields.normalizeTask(t); })
          : domain.categories.createSeedTasks();
        let mutated = false;

        // 一次性清除旧版本预置的演示任务卡片（不影响用户自行新建的任务）
        if (!domain.storage.storage().getItem(SEED_CLEANED_KEY)) {
          const before = state.tasks.length;
          state.tasks = state.tasks.filter(function (t) {
            if (LEGACY_SEED_TITLES.indexOf(t.title) === -1) return true;
            domain.storage.requestTaskRemoval(t.id);
            return false;
          });
          if (state.tasks.length !== before) {
            mutated = true;
          }
          try {
            domain.storage.storage().setItem(SEED_CLEANED_KEY, '1');
          } catch (e) {
            // ignore
          }
        }

        // 页面重新打开时，仅将无后台 jobId 的旧直连中断日志标记为失败；
        // 携带 jobId 的后台任务仍由 server.py 独立执行，交由前端启动轮询对账同步状态
        const now = Date.now();
        state.tasks.forEach(function (t) {
          t.executionLogs.forEach(function (log) {
            if (log.status === 'running' && log.executorType === 'ai' && !log.jobId && !log.backendSubmissionAt) {
              log.status = 'failed';
              log.endedAt = now;
              log.durationMs = Math.max(0, now - (log.startedAt || now));
              log.error = '页面刷新或关闭导致本次前端直连请求中断，请' + Workbench.host.restart + '后重新执行';
              mutated = true;
            }
          });

          // 兜底补齐：进行中任务若最新一条执行记录为 failed 且尚无报错单，自动生成 open 报错单以便卡片与首页仪表盘展示
          const latestLog = Array.isArray(t.executionLogs) && t.executionLogs.length > 0 ? t.executionLogs[0] : null;
          if (t.status === STATUS.IN_PROGRESS && latestLog && latestLog.status === 'failed' && !t.errorReport && !t.qualityFollowUp) {
            const isRejected = t.approval && t.approval.status === 'rejected';
            if (!isRejected) {
              t.errorReport = {
                id: domain.storage.generateId('err'),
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
          domain.storage.writeStorage(TASKS_KEY, state.tasks);
        }
      }
    } catch (err) {
      state.tasks = domain.categories.createSeedTasks();
    }

    // 为历史旧任务补齐永久任务编号并登记注册表
    domain.numbering.ensureTaskCodes();

    // 检查并将已完成超过设定天数的任务自动归档至「历史任务」
    domain.archive.sweepAutoArchive();

    // 启动自愈：修复此前因多主管多层派活导致「子任务全完成但父任务仍卡在进行中」的僵尸状态
    [state.tasks, state.taskTemplates].forEach(function (records, index) {
      let changed = false;
      records.forEach(function (record) {
        if ((record.inputs || []).length || !record.sourceFile) return;
        const inputs = Workbench.taskInputs.migrateExact(record, state.tasks);
        if (inputs.length) {
          record.inputs = inputs;
          changed = true;
        }
      });
      if (changed) domain.storage.writeStorage(index ? TASK_TEMPLATES_KEY : TASKS_KEY, records);
    });
    domain.review.reconcileAwaitingParentTasks();
    if (Workbench.stateSync && Workbench.stateSync.ready) {
      Workbench.stateSync.bindTasks(function () { return state.tasks; });
    }

    // 一次性向「待做事项」注入 1 条报错测试任务（供验证报错提醒流程，删除后不会再出现）
    try {
      if (!domain.storage.storage().getItem(ERROR_TEST_INJECTED_KEY)) {
        const aiTarget =
          state.members.find(function (m) { return m.type === 'ai' && m.permissionLevel === 'full_in_sandbox'; }) ||
          state.members.find(function (m) { return m.type === 'ai'; }) ||
          null;
        const testCat = state.categories.find(function (c) { return c.id === 'cat_research'; }) || state.categories[0] || null;
        const nowTs = Date.now();
        state.tasks.unshift({
          id: domain.storage.generateId('task'),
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
        domain.storage.writeStorage(TASKS_KEY, state.tasks);
        domain.storage.storage().setItem(ERROR_TEST_INJECTED_KEY, '1');
      }
    } catch (err) {
      // ignore
    }
  }

  return {
    load
  };
};

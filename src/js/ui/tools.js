// 工具设置（设置管理里）：工具清单、配音音色目录、动效模板（NewsFlash / 新闻简报）与生图模型配置。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function showToast() { return U.showToast.apply(this, arguments); }

  // -------------------- 调用工具目录（实时同步后端 / 离线内置兜底） --------------------

  const DEFAULT_CALLABLE_TOOLS = [
    {
      name: '联网搜索工具',
      functionName: 'web_search',
      module: 'agent/tools_basic.py',
      icon: '🌐',
      summary: '用于 AI 实时联网检索新闻、行情与公开资料',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '网页抓取工具',
      functionName: 'fetch_url',
      module: 'agent/tools_basic.py',
      icon: '🔗',
      summary: '用于抓取公开网页正文、RSS、JSON 或 CSV 接口数据',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '文件写入工具',
      functionName: 'write_file',
      module: 'agent/tools_basic.py',
      icon: '📝',
      summary: '用于在任务沙盒内创建或保存文稿、HTML、脚本与数据文件',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '文件读取工具',
      functionName: 'read_file',
      module: 'agent/tools_basic.py',
      icon: '📖',
      summary: '用于读取当前任务产出目录中已有文件的内容',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '目录查看工具',
      functionName: 'list_files',
      module: 'agent/tools_basic.py',
      icon: '📂',
      summary: '用于列出当前任务专属产出目录内的全部文件及大小',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: 'Word 导出工具',
      functionName: 'export_word_docx',
      module: 'report_docx.py',
      icon: '📄',
      summary: '用于零依赖将 Markdown 直接导出为规范 .docx 文档（支持多份与中文字体）',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '本地 Whisper 语音识别',
      functionName: 'transcribe_narration',
      module: 'whisper_runtime.py',
      icon: '🎙️',
      summary: '在本机生成 SRT 字幕和毫秒时间轴，可用原播音稿对齐 Remotion 分镜',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '分段配音',
      functionName: 'synthesize_narration_segments',
      module: 'narration_workflow.py',
      icon: '🎙️',
      summary: '按分镜逐段配音，支持 Piper、Qwen 和 Gemini，可复用已合成片段',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '生成配音时间轴',
      functionName: 'build_narration_timeline',
      module: 'narration_workflow.py',
      icon: '🎧',
      summary: '拼接分段音频，生成切点、人声音轨和 SRT 字幕',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: 'Remotion 动效视频',
      functionName: 'render_remotion_video',
      module: 'remotion_studio',
      icon: '🎞️',
      summary: '用于基于 Remotion 渲染 MP4 动效视频（支持模板/自由 TSX 双模式与配音挂轨）',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: 'AI 批量生图',
      functionName: 'generate_images',
      module: 'dashscope_image.py / fal_image.py',
      icon: '🎨',
      summary: '支持 fal.ai（fal/z-image-turbo，约 ¥0.036/张）与阿里云百炼（qwen-image-3.0 / z-image-turbo），支持主次模型跨渠道自动兜底与缓存复用',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '项目内置字体库',
      functionName: 'get_project_fonts',
      module: 'agent/tools_fonts.py',
      icon: '🔤',
      summary: '提供项目内置常用中英文字体（微软雅黑、黑体、思源黑体/宋体等），一键复制到任务沙盒供绘图与封面使用，无需访问系统目录',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: 'Python 沙盒执行',
      functionName: 'run_python',
      module: 'agent/tools_basic.py',
      icon: '🐍',
      summary: '用于在沙盒内运行 Python 3 脚本进行数据清洗、计算与图表生成',
      scope: 'all',
      scopeLabel: '全员可用',
    },
    {
      name: '主管派发子任务',
      functionName: 'publish_todo_task',
      module: 'agent/tool_registry.py',
      icon: '📋',
      summary: '主管专属，用于向「待做事项」拆解并发布子任务卡片（受发布权限控制）',
      scope: 'manager',
      scopeLabel: '主管专属',
    },
  ];

  let callableToolsCache = DEFAULT_CALLABLE_TOOLS.slice();
  S.callableToolsLoadedFromServer = false;
  let callableToolsFilter = 'all';
  let remotionTemplateRequest = null;
  let piperVoiceRequest = null;
  let narrationVoiceEngine = 'gemini';
  let piperVoices = { voices: [], defaultVoice: '', message: '' };
  // 动效模板目录：新闻快讯（旧版，组件名 NewsFlash）只有默认设置和组件代码；新闻简报另有组件库、风格规范和 Skill，
  // 这三块的中文说明和文件清单写在 remotion_studio/src/newsbrief/guide.json 里。
  const REMOTION_TEMPLATES = {
    NewsFlash: {
      title: '新闻快讯（旧版）',
      defaults: {
        path: 'remotion_studio/src/Root.tsx',
        help: '查看新闻快讯（NewsFlash）的画幅、帧率，以及 defaultProps 中的默认标题、主题和开场结尾时长。',
      },
      component: {
        path: 'remotion_studio/src/compositions/NewsFlash.tsx',
        help: '查看 NewsFlashProps 参数、主题配色、新闻卡片、开场结尾和字幕的实现。',
      },
    },
    NewsBriefing: {
      title: '新闻简报',
      guidePath: 'remotion_studio/src/newsbrief/guide.json',
    },
    NewsBriefing2: {
      title: '新闻简讯2.0',
      guidePath: 'remotion_studio/src/newsbrief2/guide.json',
    },
  };
  const GUIDE_TABS = ['library', 'style', 'skill', 'tuning', 'typography'];
  function visibleBriefingFields(fields) {
    return fields.filter(function (field) {
      return !field.template || field.template === activeRemotionTemplate;
    });
  }
  // 新闻简报 / 新闻简讯2.0 的三块可调设置：默认设置、动画与音效、字体与字幕。滑块、试看和恢复默认共用一套界面
  const BRIEFING_SETTING_PAGES = {
    defaults: {
      title: function () {
        const name = (REMOTION_TEMPLATES[activeRemotionTemplate] || {}).title || '新闻简报';
        return activeRemotionTemplate === 'NewsBriefing2'
          ? '默认设置 · ' + name + ' 的横竖屏开关、过场页和插图，保存在本账号。'
          : '默认设置 · ' + name + ' 的过场页和插图，保存在本账号。';
      },
      fields: function () {
        return visibleBriefingFields(
          Workbench.store.getBriefingMotionFields().filter(function (field) { return field.tab === 'defaults'; })
        );
      },
      get: function () { return Workbench.store.getBriefingMotion(); },
      set: function (patch) { return Workbench.store.setBriefingMotion(patch); },
      reset: function () { return resetBriefingFields(BRIEFING_SETTING_PAGES.defaults.fields()); },
    },
    tuning: {
      title: function () {
        const name = (REMOTION_TEMPLATES[activeRemotionTemplate] || {}).title || '新闻简报';
        return '动画与音效 · 调节 ' + name + ' 的换页节奏、倍速和音效，保存在本账号。';
      },
      fields: function () {
        return visibleBriefingFields(
          Workbench.store.getBriefingMotionFields().filter(function (field) { return field.tab !== 'defaults'; })
        );
      },
      get: function () { return Workbench.store.getBriefingMotion(); },
      set: function (patch) { return Workbench.store.setBriefingMotion(patch); },
      reset: function () { return resetBriefingFields(BRIEFING_SETTING_PAGES.tuning.fields()); },
    },
    typography: {
      title: function () {
        const name = (REMOTION_TEMPLATES[activeRemotionTemplate] || {}).title || '新闻简报';
        return '字体与字幕 · 调节 ' + name + ' 画面里各处文字的字号与字幕上下位置，保存在本账号。';
      },
      fields: function () { return Workbench.store.getBriefingTypeFields(); },
      get: function () { return Workbench.store.getBriefingType(); },
      set: function (patch) { return Workbench.store.setBriefingType(patch); },
      reset: function () { return Workbench.store.resetBriefingType(); },
    },
  };
  let activeRemotionTemplate = 'NewsFlash';

  // 「默认设置」和「动画与音效」存在同一份设置里，恢复默认时只恢复当前页的几项
  function resetBriefingFields(fields) {
    const patch = {};
    fields.forEach(function (field) { patch[field.key] = field.defaultValue; });
    return Workbench.store.setBriefingMotion(patch);
  }
  let activeRemotionTab = 'defaults';
  const remotionGuides = {};

  async function fetchTemplateText(path, request) {
    const response = await fetch(path, { cache: 'no-store', signal: request.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.text();
  }

  function startTemplateRequest() {
    if (remotionTemplateRequest) remotionTemplateRequest.abort();
    const request = new AbortController();
    remotionTemplateRequest = request;
    return request;
  }

  function resetTemplateView(help) {
    els.remotionTemplateSourceHelp.textContent = help || '';
    els.remotionTemplateCodeBackBtn.hidden = true;
    els.remotionTemplateExtra.hidden = true;
    els.remotionTemplateExtra.textContent = '';
    els.remotionTemplateCopy.hidden = true;
    els.remotionTemplateCopyBtn.disabled = true;
    els.remotionTemplateCopyStatus.textContent = '';
    els.remotionTemplateCodePanel.hidden = true;
    els.remotionTemplateCode.textContent = '';
    els.remotionTemplateDocPanel.hidden = true;
    els.remotionTemplateDocPanel.textContent = '';
    els.remotionTemplateTuning.hidden = true;
    els.remotionTemplateTuning.textContent = '';
    els.remotionTemplateStatus.textContent = '正在读取模板…';
    els.remotionTemplateStatus.hidden = false;
  }

  function showTemplateLoadError(request) {
    if (request.signal.aborted) return;
    els.remotionTemplateStatus.textContent = '无法读取模板。请确认项目源码可访问，再点击上方按钮重试。';
    els.remotionTemplateStatus.hidden = false;
  }

  function markTemplateTab(kind) {
    els.remotionTemplateSourcePicker.querySelectorAll('[data-remotion-source]').forEach(function (button) {
      const selected = kind === button.dataset.remotionSource;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  // 显示一个源码文件；backLabel 有值时显示「← 返回…」，点了回到原来的说明页
  async function showTemplateCode(path, help, backLabel) {
    const request = startTemplateRequest();
    resetTemplateView(path + ' · ' + help);
    if (backLabel) {
      els.remotionTemplateCodeBackBtn.textContent = '← 返回' + backLabel;
      els.remotionTemplateCodeBackBtn.hidden = false;
    }
    els.remotionTemplateCopy.hidden = false;
    try {
      const text = await fetchTemplateText(path, request);
      if (request.signal.aborted) return;
      els.remotionTemplateCode.textContent = text;
      els.remotionTemplateCodePanel.hidden = false;
      els.remotionTemplateCodePanel.scrollTop = 0;
      els.remotionTemplateCodePanel.scrollLeft = 0;
      els.remotionTemplateCopyBtn.disabled = !text;
      els.remotionTemplateStatus.hidden = true;
    } catch (err) {
      showTemplateLoadError(request);
    }
    return request;
  }

  // 只认标题、列表、代码块、段落、`代码` 和 **加粗**，全部用 textContent 写入，不解析 HTML
  function renderMiniMarkdown(text) {
    const fragment = document.createDocumentFragment();
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let list = null;
    let paragraph = [];

    function inline(target, raw) {
      raw.split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach(function (part) {
        if (!part) return;
        let node;
        if (part.startsWith('`') && part.endsWith('`')) {
          node = document.createElement('code');
          node.textContent = part.slice(1, -1);
        } else if (part.startsWith('**') && part.endsWith('**')) {
          node = document.createElement('strong');
          node.textContent = part.slice(2, -2);
        } else {
          node = document.createTextNode(part);
        }
        target.appendChild(node);
      });
    }
    function flushParagraph() {
      if (!paragraph.length) return;
      const p = document.createElement('p');
      inline(p, paragraph.join(''));
      fragment.appendChild(p);
      paragraph = [];
    }
    function closeList() { list = null; }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.startsWith('```')) {
        flushParagraph();
        closeList();
        const code = [];
        for (i += 1; i < lines.length && !lines[i].startsWith('```'); i += 1) code.push(lines[i]);
        const pre = document.createElement('pre');
        pre.className = 'remotion-template-code';
        const codeEl = document.createElement('code');
        codeEl.textContent = code.join('\n');
        pre.appendChild(codeEl);
        fragment.appendChild(pre);
        continue;
      }
      const heading = /^(#{1,3})\s+(.*)$/.exec(line);
      const bullet = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
      if (heading) {
        flushParagraph();
        closeList();
        const h = document.createElement(heading[1].length === 1 ? 'h3' : 'h4');
        inline(h, heading[2]);
        fragment.appendChild(h);
      } else if (bullet) {
        flushParagraph();
        const nested = bullet[1].length >= 2 && list;
        const ordered = /^\s*\d+\./.test(line);
        let target = list;
        if (nested) {
          const parentItem = list.lastElementChild;
          target = parentItem.querySelector('ul') || parentItem.appendChild(document.createElement('ul'));
        } else if (!list || (list.tagName === 'OL') !== ordered) {
          list = document.createElement(ordered ? 'ol' : 'ul');
          fragment.appendChild(list);
          target = list;
        }
        const li = document.createElement('li');
        inline(li, bullet[2]);
        target.appendChild(li);
      } else if (!line.trim()) {
        flushParagraph();
        closeList();
      } else {
        closeList();
        paragraph.push(line.trim());
      }
    }
    flushParagraph();
    return fragment;
  }

  function codeButton(label, path, help, backLabel) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-sm';
    button.textContent = label;
    button.addEventListener('click', function () {
      showTemplateCode(path, help, backLabel);
    });
    return button;
  }

  function showTemplateDoc(fragmentOrNodes, extraButtons) {
    els.remotionTemplateDocPanel.textContent = '';
    els.remotionTemplateDocPanel.appendChild(fragmentOrNodes);
    els.remotionTemplateDocPanel.hidden = false;
    els.remotionTemplateDocPanel.scrollTop = 0;
    if (extraButtons && extraButtons.length) {
      els.remotionTemplateExtra.append.apply(els.remotionTemplateExtra, extraButtons);
      els.remotionTemplateExtra.hidden = false;
    }
    els.remotionTemplateStatus.hidden = true;
  }

  function renderComponentLibrary(guide) {
    const fragment = document.createDocumentFragment();
    const intro = document.createElement('p');
    intro.textContent = guide.summary + '。' + guide.source + '。每个组件都只引用风格规范里的数值，换风格时改 theme.ts 即可。';
    fragment.appendChild(intro);
    (guide.groups || []).forEach(function (group) {
      const title = document.createElement('h4');
      title.textContent = group.title;
      fragment.appendChild(title);
      const grid = document.createElement('div');
      grid.className = 'remotion-component-grid';
      group.items.forEach(function (item) {
        const card = document.createElement('article');
        card.className = 'remotion-component-card';
        const name = document.createElement('div');
        name.className = 'remotion-component-name';
        name.textContent = item.name;
        const desc = document.createElement('p');
        desc.className = 'helper-text';
        desc.textContent = item.desc;
        card.append(name, desc, codeButton('查看具体代码', item.path, item.desc, '组件库'));
        grid.appendChild(card);
      });
      fragment.appendChild(grid);
    });
    return fragment;
  }

  async function loadRemotionGuide(templateKey, request) {
    const tpl = REMOTION_TEMPLATES[templateKey];
    if (!tpl || !tpl.guidePath) return null;
    if (remotionGuides[templateKey]) return remotionGuides[templateKey];
    const text = await fetchTemplateText(tpl.guidePath, request);
    remotionGuides[templateKey] = JSON.parse(text);
    return remotionGuides[templateKey];
  }

  function formatMotionValue(field, value) {
    if (field.type === 'toggle') return value ? '开' : '关';
    const digits = String(field.step).includes('.') ? String(field.step).split('.')[1].length : 0;
    const num = Number(value);
    const prefix = field.signed && num > 0 ? '+' : '';
    return prefix + num.toFixed(digits) + (field.unit || '');
  }

  // 新闻简报「默认设置」「动画与音效」「字体与字幕」：滑块改完即保存，之后的新闻简报视频按这里渲染
  function renderBriefingTuning(request, kind) {
    const page = BRIEFING_SETTING_PAGES[kind] || BRIEFING_SETTING_PAGES.tuning;
    const panel = els.remotionTemplateTuning;
    panel.textContent = '';
    const motion = page.get();
    const intro = document.createElement('p');
    intro.className = 'helper-text';
    intro.textContent = '拖动滑块即自动保存，之后生成的新闻简报视频都按这里的数值渲染。不确定效果时点「生成试看」看一段样片。';
    panel.appendChild(intro);

    const list = document.createElement('div');
    list.className = 'briefing-tuning-list';
    page.fields().forEach(function (field) {
      const row = document.createElement('label');
      row.className = 'briefing-tuning-row';
      const head = document.createElement('div');
      head.className = 'briefing-tuning-head';
      const name = document.createElement('span');
      name.className = 'briefing-tuning-label';
      name.textContent = field.label;
      const value = document.createElement('span');
      value.className = 'briefing-tuning-value';
      value.textContent = formatMotionValue(field, motion[field.key]);
      head.append(name, value);

      const input = document.createElement('input');
      input.dataset.motionKey = field.key;
      if (field.type === 'toggle') {
        input.type = 'checkbox';
        input.checked = Boolean(motion[field.key]);
        input.addEventListener('change', function () {
          const saved = page.set({ [field.key]: input.checked });
          value.textContent = formatMotionValue(field, saved[field.key]);
        });
      } else {
        input.type = 'range';
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
        input.value = String(motion[field.key]);
        input.addEventListener('input', function () {
          value.textContent = formatMotionValue(field, input.value);
        });
        input.addEventListener('change', function () {
          const saved = page.set({ [field.key]: Number(input.value) });
          input.value = String(saved[field.key]);
          value.textContent = formatMotionValue(field, saved[field.key]);
        });
      }
      const help = document.createElement('p');
      help.className = 'helper-text';
      help.textContent = field.help + '（默认 ' + formatMotionValue(field, field.defaultValue) + '）';
      row.append(head, input, help);
      list.appendChild(row);
    });
    panel.appendChild(list);

    const actions = document.createElement('div');
    actions.className = 'briefing-tuning-actions';
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn btn-primary btn-sm';
    previewBtn.textContent = '生成试看';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = '恢复默认';
    const status = document.createElement('span');
    status.className = 'helper-text briefing-tuning-status';
    status.setAttribute('role', 'status');
    actions.append(previewBtn, resetBtn, status);
    panel.appendChild(actions);

    const video = document.createElement('video');
    video.className = 'briefing-tuning-video';
    video.controls = true;
    video.preload = 'metadata';
    video.hidden = true;
    panel.appendChild(video);

    resetBtn.addEventListener('click', function () {
      page.reset();
      renderBriefingTuning(request, kind);
      els.remotionTemplateTuning.querySelector('.briefing-tuning-status').textContent = '已恢复模板默认值';
    });
    previewBtn.addEventListener('click', async function () {
      previewBtn.disabled = true;
      status.textContent = '正在生成试看（约 25 秒的样片），大约要 30 秒～1 分钟…';
      let message = '';
      let url = '';
      try {
        const response = await fetch('/api/remotion/briefing-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            template: activeRemotionTemplate,
            motion: Workbench.store.getBriefingMotion(),
            typography: Workbench.store.getBriefingType(),
          }),
        });
        const data = await response.json().catch(function () { return {}; });
        if (response.status === 404) {
          message = '本地服务还是旧版本，请重启本地服务（重新双击 start.bat）后再试。';
        } else if (response.ok && data.ok && data.url) {
          url = data.url;
          message = data.cached ? '这组数值之前生成过，直接播放' : '试看已生成';
        } else {
          message = data.error || ('生成失败（HTTP ' + response.status + '）');
        }
      } catch (err) {
        message = '连不上本地服务，请确认 start.bat 正在运行。';
      }
      if (request.signal.aborted || !panel.contains(previewBtn)) return;
      previewBtn.disabled = false;
      status.textContent = message;
      if (url) {
        video.src = url;
        video.hidden = false;
        video.play().catch(function () {});
      }
    });
  }

  async function showTemplateTab(kind) {
    activeRemotionTab = kind;
    markTemplateTab(kind);
    const template = REMOTION_TEMPLATES[activeRemotionTemplate];
    // 新闻简报 / 2.0（有 guide 的模板）的「默认设置」是设置页；其他模板的「默认设置」仍显示参数文件
    if (BRIEFING_SETTING_PAGES[kind] && (kind !== 'defaults' || template.guidePath)) {
      const request = startTemplateRequest();
      const pageTitle = typeof BRIEFING_SETTING_PAGES[kind].title === 'function'
        ? BRIEFING_SETTING_PAGES[kind].title()
        : BRIEFING_SETTING_PAGES[kind].title;
      resetTemplateView(pageTitle);
      renderBriefingTuning(request, kind);
      els.remotionTemplateTuning.hidden = false;
      els.remotionTemplateStatus.hidden = true;
      return;
    }
    if (!template.guidePath) {
      showTemplateCode(template[kind].path, template[kind].help);
      return;
    }
    const request = startTemplateRequest();
    resetTemplateView('');
    try {
      const guide = await loadRemotionGuide(activeRemotionTemplate, request);
      if (request.signal.aborted) return;
      if (kind === 'component') {
        const source = guide[kind];
        await showTemplateCode(source.path, source.help);
        return;
      }
      if (kind === 'library') {
        els.remotionTemplateSourceHelp.textContent = '组件库 · 每个文件的作用，点「查看具体代码」看源码。';
        showTemplateDoc(renderComponentLibrary(guide));
        return;
      }
      const source = guide[kind];
      const doc = await fetchTemplateText(source.doc, request);
      if (request.signal.aborted) return;
      els.remotionTemplateSourceHelp.textContent = source.doc + ' · ' + source.help;
      const buttons = source.code
        ? [codeButton('查看具体代码（' + source.code.split('/').pop() + '）', source.code, '风格规范的全部数值。', '风格规范')]
        : [codeButton('查看原文', source.doc, '原始 Markdown，可复制给其他模型参考。', 'Skill')];
      showTemplateDoc(renderMiniMarkdown(doc), buttons);
    } catch (err) {
      showTemplateLoadError(request);
    }
  }

  function showRemotionTemplateList() {
    if (remotionTemplateRequest) remotionTemplateRequest.abort();
    els.remotionTemplateHeading.textContent = '动效模板';
    els.remotionTemplateBackBtn.hidden = true;
    els.remotionTemplateList.hidden = false;
    els.remotionTemplateDetail.hidden = true;
    els.remotionTemplateCode.textContent = '';
    els.remotionTemplateDocPanel.textContent = '';
    els.remotionTemplateTuning.textContent = '';
    els.remotionTemplateList.querySelector('.remotion-template-entry')?.focus();
  }

  async function copyDisplayedToolText(element) {
    const text = element.textContent;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      if (element.textContent !== text || !element.getClientRects().length) return false;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(element);
      selection.removeAllRanges();
      selection.addRange(range);
      const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
      if (copied) selection.removeAllRanges();
      return copied;
    }
  }

  async function copyTemplateCode() {
    const request = remotionTemplateRequest;
    if (!request || els.remotionTemplateCopyBtn.disabled) return;
    const copied = await copyDisplayedToolText(els.remotionTemplateCode);
    if (request.signal.aborted) return;
    els.remotionTemplateCopyStatus.textContent = copied ? '已复制代码' : '已选中代码，请按 Ctrl+C 复制';
  }

  function openRemotionTemplate(key) {
    const template = REMOTION_TEMPLATES[key];
    if (!template) return;
    activeRemotionTemplate = key;
    els.remotionTemplateHeading.textContent = template.title;
    els.remotionTemplateBackBtn.hidden = false;
    els.remotionTemplateList.hidden = true;
    els.remotionTemplateDetail.hidden = false;
    els.remotionTemplateSourcePicker.querySelectorAll('[data-remotion-source]').forEach(function (button) {
      button.hidden = GUIDE_TABS.includes(button.dataset.remotionSource) && !template.guidePath;
    });
    els.remotionTemplateSourcePicker.querySelector('[data-remotion-source="defaults"]').focus();
    showTemplateTab('defaults');
  }

  const NARRATION_VOICE_HINT = '点击音色即选用并保存，再点一次取消；没选时用默认音色';
  const NARRATION_ENGINE_NAMES = { gemini: 'Gemini', qwen: 'Qwen', piper: 'Piper 本地' };

  // 当前引擎选定的音色（存在本地服务，执行「分段配音」时使用）
  function selectedNarrationVoice() {
    return Workbench.store.getNarrationVoices()[narrationVoiceEngine] || '';
  }

  function describeNarrationVoiceChoice(catalog) {
    const selected = selectedNarrationVoice();
    const model = catalog.model || '本机已安装的音色';
    const missing = selected && narrationVoiceEngine === 'piper' && catalog.voices.length &&
      !catalog.voices.some(function (voice) { return voice[0] === selected; });
    if (missing) return model + ' · 已选的 ' + selected + ' 本机已没有，执行时用默认音色 ' + catalog.defaultVoice;
    if (selected) return model + ' · 当前使用：' + selected + '（已选定）';
    return model + ' · 当前使用：' + (catalog.defaultVoice ? '默认音色 ' + catalog.defaultVoice : '默认音色');
  }

  function toggleNarrationVoice(id) {
    const engine = narrationVoiceEngine;
    const cancel = selectedNarrationVoice() === id;
    Workbench.store.setNarrationVoice(engine, cancel ? '' : id);
    renderNarrationVoiceCards();
    els.narrationVoiceFeedback.textContent = cancel
      ? '已取消选择，' + NARRATION_ENGINE_NAMES[engine] + ' 配音将使用默认音色'
      : '已保存：' + NARRATION_ENGINE_NAMES[engine] + ' 配音将使用 ' + id;
  }

  function renderNarrationVoiceCards() {
    const list = els.narrationVoiceList;
    const catalog = narrationVoiceEngine === 'piper'
      ? piperVoices : Workbench.narrationVoiceCatalog[narrationVoiceEngine];
    const selected = selectedNarrationVoice();
    els.narrationVoiceModel.textContent = describeNarrationVoiceChoice(catalog);
    const keyword = els.narrationVoiceSearch.value.trim().toLowerCase();
    const voices = catalog.voices.filter(function ([id, description]) {
      return (id + ' ' + description).toLowerCase().includes(keyword);
    });
    list.textContent = '';
    els.narrationVoiceEmpty.hidden = voices.length > 0;
    els.narrationVoiceEmpty.textContent = catalog.message || (keyword ? '没有匹配的音色' : '暂无可用音色');

    voices.forEach(function ([id, description]) {
      const isSelected = id === selected;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'narration-voice-card' + (isSelected ? ' is-selected' : '');
      card.setAttribute('aria-pressed', String(isSelected));
      card.setAttribute('aria-label', (isSelected ? '取消选择音色 ' : '选用音色 ') + id);

      const name = document.createElement('span');
      name.className = 'narration-voice-name';
      name.textContent = id;
      const detail = document.createElement('span');
      detail.className = 'helper-text';
      detail.textContent = id === catalog.defaultVoice ? '默认 · ' + description : description;
      card.append(name, detail);
      if (isSelected) {
        const badge = document.createElement('span');
        badge.className = 'narration-voice-check';
        badge.textContent = '✓ 已选';
        card.appendChild(badge);
      }
      card.addEventListener('click', function () { toggleNarrationVoice(id); });
      list.appendChild(card);
    });
  }

  async function selectNarrationVoiceEngine(engine) {
    if (piperVoiceRequest) piperVoiceRequest.abort();
    narrationVoiceEngine = engine;
    els.narrationVoiceEngines.querySelectorAll('[data-narration-engine]').forEach(function (button) {
      const active = button.dataset.narrationEngine === engine;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.narrationVoiceFeedback.textContent = NARRATION_VOICE_HINT;
    if (engine !== 'piper') {
      renderNarrationVoiceCards();
      return;
    }
    const request = new AbortController();
    piperVoiceRequest = request;
    piperVoices = { voices: [], defaultVoice: '', message: '正在读取本机音色…' };
    renderNarrationVoiceCards();
    try {
      const response = await fetch('/api/agent/piper-voices', { cache: 'no-store', signal: request.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!data.ok || !Array.isArray(data.voices)) throw new Error('音色列表无效');
      if (request.signal.aborted) return;
      piperVoices = {
        voices: data.voices.map(function (id) { return [id, '本地音色']; }),
        defaultVoice: data.defaultVoice,
        message: data.voices.length ? '' : '本机暂未安装 Piper 音色',
      };
    } catch (err) {
      if (request.signal.aborted) return;
      piperVoices.message = '暂时无法读取本机音色。请确认工作台服务已启动，再点击「Piper 本地」重试。';
    }
    renderNarrationVoiceCards();
  }

  function openNarrationVoiceDialog() {
    els.narrationVoiceSearch.value = '';
    els.narrationVoiceDialog.showModal();
    selectNarrationVoiceEngine('gemini');
    els.narrationVoiceSearch.focus();
  }

  // -------------------- AI 批量生图设置（可用模型查看 + 优先 / 次优先模型下拉） --------------------

  let imageGenDraft = { primaryModel: '', secondaryModel: '' };

  function describeBatchImageModel(modelId) {
    const low = String(modelId || '').toLowerCase();
    if (low.indexOf('z-image') !== -1 && (low.indexOf('fal-ai/') === 0 || low.indexOf('fal/') === 0)) {
      return 'fal.ai · Z-Image-Turbo（约 $0.005/MP，1K/720p 约 ¥0.036/张）';
    }
    if (low.indexOf('fal-ai/') === 0 || low.indexOf('fal/') === 0 || Workbench.store.getModelProvider(modelId) === 'fal') {
      return 'fal.ai · 云端生图模型';
    }
    if (low.indexOf('z-image') === 0) return '阿里云百炼 · 默认关闭扩写（约 ¥0.10/张），出图快';
    if (low === 'qwen-image-3.0-pro') return '阿里云百炼 · 旗舰画质（1K ¥0.25 / 2K ¥0.50）';
    if (low.indexOf('qwen-image') === 0) return '阿里云百炼 · 通用均衡（约 ¥0.18/张）';
    if (low.indexOf('wan') === 0) return '阿里云百炼 · 万相生图模型';
    return '云端生图模型';
  }

  function renderImageGenSettingsDialog(feedbackText) {
    if (!els.imageGenSettingsDialog) return;
    const available = Workbench.store.getAvailableBatchImageModels();
    const settings = Object.assign({ primaryModel: '', secondaryModel: '' }, imageGenDraft);
    if (settings.primaryModel && settings.secondaryModel &&
        settings.primaryModel.toLowerCase() === settings.secondaryModel.toLowerCase()) {
      settings.secondaryModel = '';
      imageGenDraft.secondaryModel = '';
    }
    const resolved = Workbench.store.resolveBatchImageModelPriority(available, settings);

    // 1. 当前生效提示
    if (!available.length) {
      els.imageGenEffectiveSummary.textContent = '当前未启用任何批量生图模型，请先在「配置模型 → 阿里云百炼 / fal.ai」中启用。';
    } else {
      const parts = [];
      if (resolved.primary) parts.push('优先 ' + resolved.primary);
      if (settings.secondaryModel && !resolved.secondaryUnavailable) {
        parts.push('次优先 ' + settings.secondaryModel);
      } else if (!settings.secondaryModel) {
        parts.push('次优先未设置');
      }
      const warn = [];
      if (resolved.primaryUnavailable) warn.push('原优先模型 ' + settings.primaryModel + ' 未启用');
      if (resolved.secondaryUnavailable) warn.push('原次优先模型 ' + settings.secondaryModel + ' 未启用');
      els.imageGenEffectiveSummary.textContent =
        '当前生效：' + parts.join(' → ') + (warn.length ? '（' + warn.join('；') + '）' : '');
    }

    if (feedbackText) {
      els.imageGenSettingsFeedback.textContent = feedbackText;
    }

    // 2. 优先模型下拉
    els.imageGenPrimarySelect.replaceChildren();
    els.imageGenPrimarySelect.add(new Option('自动选择（按默认顺序）', ''));
    if (resolved.primaryUnavailable) {
      els.imageGenPrimarySelect.add(new Option(settings.primaryModel + '（当前未启用）', settings.primaryModel));
    }
    available.forEach(function (id) {
      els.imageGenPrimarySelect.add(new Option(id, id));
    });
    els.imageGenPrimarySelect.value = settings.primaryModel;
    els.imageGenPrimarySelect.disabled = available.length === 0 && !settings.primaryModel;

    // 3. 次优先模型下拉（避开当前已选的优先模型）
    els.imageGenSecondarySelect.replaceChildren();
    els.imageGenSecondarySelect.add(new Option('不设置（仅用优先模型）', ''));
    if (resolved.secondaryUnavailable) {
      els.imageGenSecondarySelect.add(new Option(settings.secondaryModel + '（当前未启用）', settings.secondaryModel));
    }
    available.forEach(function (id) {
      if (settings.primaryModel && id.toLowerCase() === settings.primaryModel.toLowerCase()) return;
      els.imageGenSecondarySelect.add(new Option(id, id));
    });
    els.imageGenSecondarySelect.value = settings.secondaryModel;
    els.imageGenSecondarySelect.disabled = available.length === 0 && !settings.secondaryModel;

    // 4. 当前可用生图模型清单
    els.imageGenModelsEmpty.hidden = available.length > 0;
    els.imageGenModelList.hidden = available.length === 0;
    els.imageGenModelList.replaceChildren();
    available.forEach(function (id) {
      const li = document.createElement('li');
      li.className = 'image-gen-model-item';
      const isPrimary = resolved.primary && id.toLowerCase() === resolved.primary.toLowerCase();
      const isSecondary = !isPrimary && settings.secondaryModel && !resolved.secondaryUnavailable &&
        id.toLowerCase() === settings.secondaryModel.toLowerCase();
      if (isPrimary) li.classList.add('is-primary');
      else if (isSecondary) li.classList.add('is-secondary');

      const main = document.createElement('div');
      main.className = 'image-gen-model-main';
      const nameEl = document.createElement('span');
      nameEl.className = 'image-gen-model-id';
      nameEl.textContent = id;
      const descEl = document.createElement('span');
      descEl.className = 'helper-text';
      descEl.textContent = describeBatchImageModel(id);
      main.append(nameEl, descEl);

      const badge = document.createElement('span');
      badge.className = 'image-gen-model-badge' + (isPrimary ? ' is-primary' : (isSecondary ? ' is-secondary' : ''));
      badge.textContent = isPrimary ? '优先模型' : (isSecondary ? '次优先模型' : '可用');

      li.append(main, badge);
      els.imageGenModelList.appendChild(li);
    });
  }

  function openImageGenSettingsDialog() {
    if (!els.imageGenSettingsDialog) return;
    imageGenDraft = Workbench.store.getImageGenSettings();
    renderImageGenSettingsDialog('任务未指定模型时按优先模型执行，优先模型失败时自动改用次优先模型。');
    els.imageGenSettingsDialog.showModal();
    els.imageGenPrimarySelect.focus();
  }

  // -------------------- 项目内置字体库弹窗 --------------------

  let projectFontsCache = { fonts: [], fontsDir: '', loaded: false, error: '' };
  let projectFontsRequest = null;

  function formatFontBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }

  function renderProjectFonts() {
    if (!els.projectFontsList || !els.projectFontsSummary || !els.projectFontsEmpty) return;
    const allFonts = Array.isArray(projectFontsCache.fonts) ? projectFontsCache.fonts : [];
    const keyword = String((els.projectFontsSearch && els.projectFontsSearch.value) || '').trim().toLowerCase();
    const filtered = keyword
      ? allFonts.filter(function (item) {
          const hay = [
            item.displayName || '',
            item.fileName || '',
            item.family || '',
            item.usage || '',
            (item.aliases || []).join(' '),
          ].join(' ').toLowerCase();
          return hay.includes(keyword);
        })
      : allFonts;

    if (projectFontsCache.error) {
      els.projectFontsSummary.textContent = '无法读取项目内置字体库';
      els.projectFontsEmpty.textContent = projectFontsCache.error;
      els.projectFontsEmpty.hidden = false;
      els.projectFontsList.hidden = true;
      els.projectFontsList.replaceChildren();
      return;
    }

    const dirHint = projectFontsCache.fontsDir ? ' · 目录：' + projectFontsCache.fontsDir : '';
    els.projectFontsSummary.textContent = '当前共 ' + allFonts.length + ' 款可用字体' + dirHint;

    els.projectFontsList.replaceChildren();
    if (!filtered.length) {
      els.projectFontsEmpty.textContent = allFonts.length
        ? '没有匹配的字体，请尝试更换搜索词。'
        : '项目 fonts/ 目录暂无字体文件，可点击「打开字体文件夹」放入 .ttf / .otf / .ttc 字体后点「刷新」。';
      els.projectFontsEmpty.hidden = false;
      els.projectFontsList.hidden = true;
      return;
    }

    els.projectFontsEmpty.hidden = true;
    els.projectFontsList.hidden = false;
    filtered.forEach(function (font) {
      const li = document.createElement('li');
      li.className = 'project-font-item' + (font.isCustom ? ' is-custom' : '');

      const main = document.createElement('div');
      main.className = 'project-font-main';

      const titleRow = document.createElement('div');
      titleRow.className = 'project-font-title-row';
      const nameEl = document.createElement('span');
      nameEl.className = 'project-font-name';
      nameEl.textContent = font.displayName || font.fileName;
      const fileEl = document.createElement('code');
      fileEl.className = 'project-font-file';
      fileEl.textContent = font.fileName;
      titleRow.append(nameEl, fileEl);

      const usageEl = document.createElement('span');
      usageEl.className = 'helper-text';
      usageEl.textContent = font.usage || '';
      main.append(titleRow, usageEl);

      const meta = document.createElement('div');
      meta.className = 'project-font-meta';
      const tag = document.createElement('span');
      tag.className = 'project-font-tag' + (font.isCustom ? ' is-custom' : '');
      tag.textContent = font.isCustom ? '自定义' : ((font.language || '') + ' · ' + (font.weight || ''));
      const sizeEl = document.createElement('span');
      sizeEl.className = 'project-font-size';
      sizeEl.textContent = formatFontBytes(font.bytes);
      meta.append(tag, sizeEl);

      li.append(main, meta);
      els.projectFontsList.appendChild(li);
    });
  }

  async function loadProjectFonts(forceToast) {
    if (projectFontsRequest) projectFontsRequest.abort();
    const controller = new AbortController();
    projectFontsRequest = controller;
    if (els.projectFontsRefreshBtn) els.projectFontsRefreshBtn.disabled = true;
    if (els.projectFontsSummary && !projectFontsCache.loaded) {
      els.projectFontsSummary.textContent = '正在读取项目字体库…';
    }
    try {
      const resp = await fetch('/api/agent/fonts', { cache: 'no-store', signal: controller.signal });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (!data || !data.ok) throw new Error((data && data.error && data.error.message) || '读取失败');
      projectFontsCache = {
        fonts: Array.isArray(data.fonts) ? data.fonts : [],
        fontsDir: String(data.fontsDir || ''),
        loaded: true,
        error: '',
      };
      renderProjectFonts();
      if (forceToast) showToast('已刷新项目内置字体库（共 ' + projectFontsCache.fonts.length + ' 款）', { undoable: false });
    } catch (err) {
      if (controller.signal.aborted) return;
      projectFontsCache = {
        fonts: [],
        fontsDir: '',
        loaded: false,
        error: '本地服务未启动或版本较旧，请重启本地服务后重试。',
      };
      renderProjectFonts();
    } finally {
      if (els.projectFontsRefreshBtn) els.projectFontsRefreshBtn.disabled = false;
    }
  }

  function openProjectFontsDialog() {
    if (!els.projectFontsDialog) return;
    if (els.projectFontsSearch) els.projectFontsSearch.value = '';
    els.projectFontsDialog.showModal();
    loadProjectFonts(false);
    if (els.projectFontsSearch) els.projectFontsSearch.focus();
  }

  async function openProjectFontsFolder() {
    try {
      const resp = await fetch('/api/agent/fonts/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.ok) {
        throw new Error((data.error && data.error.message) || '打开字体文件夹失败');
      }
      showToast('已打开项目字体文件夹', { undoable: false });
    } catch (err) {
      showToast((err && err.message) || '无法打开字体文件夹，请先确认本地服务已启动', { undoable: false });
    }
  }

  function renderCallableTools() {
    if (!els.toolsCatalogList) return;
    const allTools = Array.isArray(callableToolsCache) && callableToolsCache.length
      ? callableToolsCache
      : DEFAULT_CALLABLE_TOOLS;
    const filtered = allTools.filter(function (tool) {
      if (callableToolsFilter === 'manager') return tool.scope === 'manager';
      if (callableToolsFilter === 'general') return tool.scope !== 'manager';
      return true;
    });

    if (els.statCallableTools) {
      els.statCallableTools.textContent = String(allTools.length);
    }
    if (els.toolsSyncStatus) {
      els.toolsSyncStatus.textContent = S.callableToolsLoadedFromServer ? '后端运行时同步' : '内置清单';
    }

    els.toolsCatalogList.textContent = '';
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'tools-catalog-empty';
      empty.textContent = '当前筛选条件下暂无工具';
      els.toolsCatalogList.appendChild(empty);
      return;
    }

    filtered.forEach(function (tool) {
      const card = document.createElement('article');
      card.className = 'tool-catalog-card' + (tool.scope === 'manager' ? ' is-manager' : '');
      card.setAttribute('role', 'listitem');

      const topRow = document.createElement('div');
      topRow.className = 'tool-catalog-top';

      const iconEl = document.createElement('span');
      iconEl.className = 'tool-catalog-icon';
      iconEl.setAttribute('aria-hidden', 'true');
      iconEl.textContent = tool.icon || '⚙️';

      const badge = document.createElement('span');
      badge.className = 'tool-catalog-scope-badge ' + (tool.scope === 'manager' ? 'is-manager' : 'is-general');
      badge.textContent = tool.scope === 'manager' ? '👑 主管专属' : '✓ 全员可用';
      topRow.append(iconEl, badge);

      const nameEl = document.createElement('h3');
      nameEl.className = 'tool-catalog-name';
      nameEl.textContent = tool.name || '未命名工具';

      const descEl = document.createElement('p');
      descEl.className = 'tool-catalog-desc';
      descEl.textContent = tool.summary || '暂无说明';
      card.append(topRow, nameEl, descEl);

      const fnName = tool.functionName;
      if (fnName === 'render_remotion_video' || fnName === 'synthesize_narration_segments' || fnName === 'generate_images' || fnName === 'get_project_fonts') {
        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'btn btn-secondary btn-sm';
        viewBtn.setAttribute('aria-haspopup', 'dialog');
        if (fnName === 'render_remotion_video') {
          viewBtn.id = 'viewRemotionTemplatesBtn';
          viewBtn.textContent = '查看模板';
          viewBtn.addEventListener('click', function () {
            els.remotionTemplateDialog.showModal();
            showRemotionTemplateList();
          });
        } else if (fnName === 'synthesize_narration_segments') {
          viewBtn.id = 'viewNarrationVoicesBtn';
          viewBtn.textContent = '查看音色';
          viewBtn.addEventListener('click', openNarrationVoiceDialog);
        } else if (fnName === 'get_project_fonts') {
          viewBtn.id = 'viewProjectFontsBtn';
          viewBtn.textContent = '查看字体';
          viewBtn.addEventListener('click', openProjectFontsDialog);
        } else {
          viewBtn.id = 'viewImageGenSettingsBtn';
          viewBtn.textContent = '生图设置';
          viewBtn.addEventListener('click', openImageGenSettingsDialog);
        }
        card.appendChild(viewBtn);
      }

      const moduleEl = document.createElement('p');
      moduleEl.className = 'tool-catalog-module';
      moduleEl.textContent = '模块：' + (tool.module || 'agent_runtime.py');
      card.appendChild(moduleEl);
      els.toolsCatalogList.appendChild(card);
    });
  }

  async function loadCallableTools(force) {
    if (els.toolsRefreshBtn && force) {
      els.toolsRefreshBtn.disabled = true;
      els.toolsRefreshBtn.textContent = '刷新中...';
    }
    try {
      const resp = await fetch('/api/agent/tools', { cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (data && data.ok && Array.isArray(data.tools) && data.tools.length > 0) {
        callableToolsCache = data.tools;
        S.callableToolsLoadedFromServer = true;
      }
      renderCallableTools();
      if (force) showToast('已同步最新支持调用的工具列表（共 ' + callableToolsCache.length + ' 项）');
    } catch (err) {
      S.callableToolsLoadedFromServer = false;
      renderCallableTools();
      if (force) showToast('本地服务离线，当前展示内置工具清单');
    } finally {
      if (els.toolsRefreshBtn) {
        els.toolsRefreshBtn.disabled = false;
        els.toolsRefreshBtn.textContent = '🔄 刷新列表';
      }
    }
  }

  function renderEnvironmentChecks(container, checks) {
    const labels = { ready: '已安装', missing: '缺失', unavailable: '不可用' };
    const rows = checks.map(function (check) {
      const li = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = check.name;
      const status = document.createElement('span');
      status.className = 'environment-check-status is-' + check.status;
      status.textContent = labels[check.status] || '未知';
      li.append(name, status);
      if (check.detail) {
        const detail = document.createElement('small');
        detail.textContent = check.detail;
        li.append(detail);
      }
      if (check.status !== 'ready' && check.hint) {
        const hint = document.createElement('p');
        hint.textContent = check.hint;
        li.append(hint);
      }
      return li;
    });
    container.replaceChildren(...rows);
  }

  function renderEnvironmentNotice(report) {
    const recommendedMissing = report.recommended.filter(function (item) { return item.status !== 'ready'; }).length;
    const notice = report.ready
      ? (recommendedMissing ? recommendedMissing + ' 个推荐项缺失或不可用，部分功能可能受限。' : '')
      : '有必须项缺失或不可用，请查看检测结果。';
    els.environmentStartupMessage.textContent = notice;
    els.environmentStartupNotice.hidden = !notice;
    return notice;
  }

  async function fetchEnvironment(startup) {
    const response = await fetch('/api/environment' + (startup ? '?startup=1' : ''), { cache: 'no-store' });
    if (response.status === 404) throw new Error('重启工作台本地服务后可使用环境检测。');
    if (!response.ok) throw new Error('暂时无法检测环境，请重试。');
    return response.json();
  }

  async function loadEnvironmentChecks() {
    const message = els.environmentStatus;
    els.environmentRefreshBtn.disabled = true;
    els.environmentResults.hidden = true;
    message.textContent = '正在检测本地运行环境…';
    try {
      const report = await fetchEnvironment(false);
      renderEnvironmentChecks(els.environmentRequired, report.required);
      renderEnvironmentChecks(els.environmentRecommended, report.recommended);
      message.textContent = renderEnvironmentNotice(report) || '必须项和推荐项均已就绪。';
      els.environmentResults.hidden = false;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      els.environmentRefreshBtn.disabled = false;
    }
  }

  function bindToolsEvents() {
    function openEnvironment() {
      els.environmentDialog.showModal();
      if (!els.environmentRefreshBtn.disabled) loadEnvironmentChecks();
    }
    els.environmentOpenBtn.addEventListener('click', openEnvironment);
    els.environmentStartupOpenBtn.addEventListener('click', openEnvironment);
    els.environmentRefreshBtn.addEventListener('click', loadEnvironmentChecks);
    fetchEnvironment(true).then(renderEnvironmentNotice).catch(function () { /* 旧服务照常打开工作台 */ });
    els.narrationVoiceEngines.addEventListener('click', function (event) {
      const button = event.target.closest('[data-narration-engine]');
      if (button) selectNarrationVoiceEngine(button.dataset.narrationEngine);
    });
    els.narrationVoiceSearch.addEventListener('input', renderNarrationVoiceCards);
    els.narrationVoiceDialog.addEventListener('close', function () {
      if (piperVoiceRequest) piperVoiceRequest.abort();
      const trigger = document.getElementById('viewNarrationVoicesBtn');
      if (trigger) trigger.focus();
    });
    if (els.imageGenPrimarySelect) {
      els.imageGenPrimarySelect.addEventListener('change', function () {
        imageGenDraft.primaryModel = els.imageGenPrimarySelect.value;
        renderImageGenSettingsDialog('已修改优先模型，点击右下角「保存」生效。');
      });
    }
    if (els.imageGenSecondarySelect) {
      els.imageGenSecondarySelect.addEventListener('change', function () {
        imageGenDraft.secondaryModel = els.imageGenSecondarySelect.value;
        renderImageGenSettingsDialog('已修改次优先模型，点击右下角「保存」生效。');
      });
    }
    if (els.imageGenSettingsCancelBtn) {
      els.imageGenSettingsCancelBtn.addEventListener('click', function () {
        if (els.imageGenSettingsDialog && els.imageGenSettingsDialog.open) {
          els.imageGenSettingsDialog.close();
        }
      });
    }
    if (els.imageGenSettingsSaveBtn) {
      els.imageGenSettingsSaveBtn.addEventListener('click', function () {
        Workbench.store.setImageGenSettings(imageGenDraft);
        if (els.imageGenSettingsDialog && els.imageGenSettingsDialog.open) {
          els.imageGenSettingsDialog.close();
        }
        showToast('已保存 AI 批量生图设置', { undoable: false });
      });
    }
    if (els.imageGenOpenConfigBtn) {
      els.imageGenOpenConfigBtn.addEventListener('click', function () {
        if (els.imageGenSettingsDialog && els.imageGenSettingsDialog.open) {
          els.imageGenSettingsDialog.close();
        }
        if (typeof U.openGeminiModal === 'function') U.openGeminiModal();
      });
    }
    if (els.imageGenSettingsDialog) {
      els.imageGenSettingsDialog.addEventListener('close', function () {
        const trigger = document.getElementById('viewImageGenSettingsBtn');
        if (trigger) trigger.focus();
      });
    }
    if (els.projectFontsSearch) {
      els.projectFontsSearch.addEventListener('input', renderProjectFonts);
    }
    if (els.projectFontsOpenFolderBtn) {
      els.projectFontsOpenFolderBtn.addEventListener('click', openProjectFontsFolder);
    }
    if (els.projectFontsRefreshBtn) {
      els.projectFontsRefreshBtn.addEventListener('click', function () {
        loadProjectFonts(true);
      });
    }
    if (els.projectFontsDialog) {
      els.projectFontsDialog.addEventListener('close', function () {
        if (projectFontsRequest) projectFontsRequest.abort();
        const trigger = document.getElementById('viewProjectFontsBtn');
        if (trigger) trigger.focus();
      });
    }
    els.remotionTemplateList.addEventListener('click', function (event) {
      const button = event.target.closest('[data-remotion-template]');
      if (button) openRemotionTemplate(button.dataset.remotionTemplate);
    });
    els.remotionTemplateBackBtn.addEventListener('click', showRemotionTemplateList);
    els.remotionTemplateSourcePicker.addEventListener('click', function (event) {
      const button = event.target.closest('[data-remotion-source]');
      if (button) showTemplateTab(button.dataset.remotionSource);
    });
    els.remotionTemplateCodeBackBtn.addEventListener('click', function () {
      showTemplateTab(activeRemotionTab);
    });
    els.remotionTemplateCopyBtn.addEventListener('click', copyTemplateCode);
    els.remotionTemplateDialog.addEventListener('close', function () {
      if (remotionTemplateRequest) remotionTemplateRequest.abort();
      const trigger = document.getElementById('viewRemotionTemplatesBtn');
      if (trigger) trigger.focus();
    });

    // 设置管理 → 工具设置：范围筛选与手动刷新
    if (els.toolsFilterPills) {
      els.toolsFilterPills.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-tool-filter]');
        if (!btn) return;
        callableToolsFilter = btn.dataset.toolFilter || 'all';
        Array.prototype.forEach.call(els.toolsFilterPills.querySelectorAll('.filter-pill'), function (pill) {
          pill.classList.toggle('active', pill === btn);
        });
        renderCallableTools();
      });
    }
    if (els.toolsRefreshBtn) {
      els.toolsRefreshBtn.addEventListener('click', function () {
        loadCallableTools(true);
      });
    }

    // 工具设置在设置管理里，左侧要显示工具数量，所以打开页面就先画出内置清单，再向本地服务取最新列表
    renderCallableTools();
    loadCallableTools(false);
  }

  Object.assign(U, {
    bindToolsEvents: bindToolsEvents,
    loadCallableTools: loadCallableTools,
    renderCallableTools: renderCallableTools,
  });
})(window);

# WorkingPlatform · AI Agent 协同工作台（Showcase 展示版）

**v0.59.0** · 支持周期模板、AI 质检、任务组往期查重、员工回收站及多窗口编辑冲突提示。

面向作品展示与本地体验的多模型 AI Agent 协同工作台。产品以企业组织管理为架构，将不同模型、工具和权限封装为可管理的 AI 员工与 AI 主管，覆盖 **派发执行 → 工具调用 → 审批/手动切断/报错介入 → 硬性交付校验 → 待验收确认 → 项目归档** 的完整闭环。

> **本地数据提醒**　请仅在自己的电脑上运行。演示账号默认关闭自动归档，保留原有看板状态。预置演示数据库受 Git 跟踪，运行后会写入你的修改和模型配置。请勿将使用后的数据库、备份或 `.env` 提交到公开仓库。演示数据已移除个人备忘录、本机路径、模型凭据和原始工具调用参数。

> **展示版说明**：本仓库已预置演示账号 `izumi` 的脱敏数据（任务看板卡片与历程、13 名成员档案与头像、任务组与模板、固定提示词库、仪表盘自定义背景与账号头像），**所有 API Key 均已清空，历史大体积音视频产出目录未打包入库**，clone 下来即可快速启动浏览界面，填入任意一家自己的 API Key 即可实测完整执行链路。

---

## 一、环境要求

### 1. 必备环境（装好这 2 项即可直接启动工作台）

| 组件 | 版本要求 | 用途 | 安装方式 |
|---|---|---|---|
| **Python** | `3.11+` | 运行本地服务 `server.py`、SQLite 数据持久化与 Agent 执行引擎 | [python.org](https://www.python.org/downloads/)（安装时勾选 Add to PATH） |
| **Node.js** | `18+`（如需启用 Remotion 推荐 `20.19+` 或 `22.12+`） | 本地服务调用前后端共享的业务规则与后台结算（`store.js` / `settlement.js`） | [nodejs.org](https://nodejs.org/) |

> **展示版特别优化**：本仓库已将 **Remotion** 降级为非启动必须项，无需先安装数百 MB 前端渲染依赖即可秒开工作台；仅在您实际派发「动效视频 / Remotion」类任务时，才会检测并提示安装。

### 2. 推荐 / 可选环境（按需安装，缺失不影响工作台启动与常规文本/检索/生图任务）

| 组件 | 启用能力 | 安装 / 准备方法 |
|---|---|---|
| **Remotion 依赖** | 1080p 动效视频与新闻简讯模板渲染 | 确保 Node.js ≥ 20.19（推荐 22.12+），在仓库根目录执行：<br>`cd remotion_studio && npm ci` |
| **Remotion 渲染浏览器** | 首次视频渲染加速（避免渲染时现下） | `cd remotion_studio && npm run ensure-browser` |
| **FFmpeg / FFprobe** | 音视频时长硬校验、视频倍速与字幕合并 | 安装 FFmpeg 并将 `bin` 目录加入系统 `PATH` |
| **Pillow / pypdf** | 图片合成（如封面叠字）、图片解码与 PDF 页数硬校验 | `python -m pip install Pillow pypdf` |
| **本地字体（可选）** | 封面叠字等脚本免触碰系统目录 | 将常用 `.ttf` / `.ttc`（如 `msyhbd.ttc`）放入根目录 `fonts/` |
| **本地 Whisper / Piper / Antigravity CLI** | 离线字幕对齐 / 离线本地配音 / 本机 CLI 执行渠道 | 按需安装并在页面「设置管理 → 工具设置 → 环境检测」查看状态 |

启动后可随时在工作台右上角 **「设置管理 → 工具设置 → 环境检测」** 查看每项必备/推荐组件的实时状态与补装提示。

---

## 二、30 秒快速启动与体验

### 1. 拉取并启动本地服务

```bash
git clone https://github.com/izumi114514/WorkingPlatform_Showcase.git
cd WorkingPlatform_Showcase
```

- **Windows（推荐）**：直接双击根目录 `start.bat`（自动启动 `http://127.0.0.1:8765` 并打开浏览器）；或在终端运行：
  ```powershell
  python server.py
  ```
- **macOS / Linux**：
  ```bash
  python3 server.py
  ```
  启动后浏览器访问 `http://127.0.0.1:8765`。

### 2. 登录预置演示账号（免密码）

打开页面后，直接点击 **`izumi`** 账号即可进入工作台。**不填任何 API Key** 即可完整浏览：
- **首页仪表盘**：自定义背景、实时时钟、天气、待审批/报错提醒
- **任务看板**：待做 / 进行中 / 待验收 / 已完成 / 历史任务卡片、自动任务组进度、执行历程
- **人员与组织**：13 名 AI 员工与人类成员档案、职级（员工 / AI 主管）、三级权限与系统提示词
- **项目库 → 提示词库**：已预置 8 份固定 `.txt` 产经新闻工作流提示词模板
- **周期模板**　新建任务时勾选「周期性任务」，设定起始期号。可在「模板管理 → 周期模板」暂停计划、立即执行一期或查看往期。服务运行时才会派发。
- **小工具 & 设置管理**：数据表盘、备忘录、工具清单与环境自检

> **提示**：展示仓库为了控制体积未上传 `workspaces/*/outputs/` 里的历史视频、配音与配图文件，因此点击**历史旧卡片**上的「查看本次交付」或音视频预览会提示找不到本地文件，属正常现象。填入 API Key 后新建或重跑任意任务，即可在本地生成全新交付文件并完整预览。

---

## 三、API Key 怎么填（实测 AI 执行功能）

如需实测派发任务、AI 员工调用工具、权限审批、手动切断执行或自动工作流，**只需配置以下任意一家模型的 API Key**（推荐使用方式 A，在网页内直接填）：

### 方式 A：在工作台网页内填写（推荐，无需重启服务）

1. 点击顶部导航 **「设置管理」→「模型」→「配置模型」**。
2. 选择您拥有的任意厂商页签：
   - **Google Gemini**：填入 `Gemini API Key`（可按需修改中转 Base URL）
   - **DeepSeek**：填入 `DeepSeek API Key`（官方默认 `https://api.deepseek.com`）
   - **OpenAI 兼容接口**：支持任何 OpenAI 协议接口与自定义 `Base URL`
   - **阿里云百炼（通义/万相）**：填入 `百炼 API Key`（同时支持文本模型、批量生图与云端 TTS 配音）
   - **fal.ai**：按需填入 `FAL Key`（可选生图渠道）
3. 点击 **「拉取并保存」**，勾选要启用的模型；若要让某位 AI 员工使用您刚配置的模型，进入 **「人员」** 点击对应员工卡片切换其绑定模型即可。

### 方式 B：通过 `.env` 环境变量文件填写

1. 复制根目录 `.env.example` 为 `.env`（`.env` 已在 `.gitignore` 中，不会被提交）。
2. 按需填入对应厂商的 Key（填您有的即可，其余留空）：
   ```env
   GEMINI_API_KEY=你的Key
   DEEPSEEK_API_KEY=你的Key
   OPENAI_API_KEY=你的Key
   ALIYUN_API_KEY=你的Key
   ```
3. 重启 `python server.py` 生效。

---

## 四、推荐体验路径（面试演示建议）

1. **看组织治理**：打开「人员」查看 AI 主管、不同模型能力的员工档案、三级执行权限（「完全放权 / 仅重要事项申请 / 向我申请」）与系统提示词。
2. **看任务组与提示词库**：打开「项目库」下方查看固定 `.txt` 提示词库；打开「任务 → + 新建事项 → 从模板组新建」查看已沉淀的多步骤自动工作流模板。
3. **实测一次完整闭环**（配置任意一家 API Key 后）：
   - 新建一条普通任务（例如“调研今天 AI 行业 3 条重要新闻并写成 Markdown 简报”），指派给已绑定模型的 AI 员工并点击 **「执行任务」**；
   - 执行中途可体验 **「⏹ 切断」**（即时断开进行中的模型请求并原地保留卡片）或等待其自动调用联网搜索、写文件、通过后端硬性交付校验后进入 **「待验收」**，确认通过后进入 **「已完成」**。
4. **若尝试启动「动效视频 / Remotion」任务**：未安装 `remotion_studio/node_modules` 时，系统会在任务启动阶段立即拦截并提示安装命令，不会白白消耗模型 Token。

---

## 五、目录结构与自动化测试

```text
WorkingPlatform_Showcase/
├── start.bat / server.py        # 一键启动与本地 HTTP 服务入口
├── backend/                     # 接口、后台队列、定时调度与工作目录
├── environment_check.py         # 环境自检（Showcase 版：Python + Node 必备，Remotion 按需）
├── agent_runtime.py / agent/    # 分层 AI 执行引擎（模型循环 / 工具 / 审批 / 沙盒 / 交付硬校验）
├── state_store.py / accounts.py # 本地 SQLite 乐观锁持久化与多账号隔离
├── store_ops.py / store_ops.cjs / store-scripts.cjs  # 前后端共享业务逻辑
├── index.html / src/            # domain 业务规则、state 数据同步、ui 界面与 settlement 后台结算
├── remotion_studio/             # Remotion 动效视频工程与模板（按需 npm ci）
├── workspaces/                  # 预置脱敏后的 izumi 数据库、头像、员工档案与固定提示词库
├── tests/                       # Python 与 Node 自动化测试套件
└── docs/                        # 开发规则、AI 执行规范与 248+ 版本迭代日志
```

运行自动化测试：

```powershell
# Python 单元测试
python -m unittest discover -s tests -p "test_*.py"

# Node 业务规则单元测试
$tests = (Get-ChildItem tests -Filter '*.test.cjs').FullName
node --test $tests

# 使用临时浏览器配置和模拟数据进行页面冒烟测试
python -B tests/browser_smoke.py
```

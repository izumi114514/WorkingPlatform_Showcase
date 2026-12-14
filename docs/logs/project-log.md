# 项目日志

记录「工作台产品」从零搭建到后续迭代的完整变更历史。

---


## [v0.59.0 Showcase] - 2026-12-14（公开展示版同步）

**修改者：Codex**

- 同步 v0.50.4 之后的功能与修复，包括周期模板、AI 质检、往期查重、员工回收站、按记录撤销、多窗口保存及冲突处理。各项业务变更和关联文件见下方版本记录。
- 保留公开版只需 Python 3.11+、Node.js 18+ 即可启动的特性。动效视频任务启动前检查 Remotion，缺少时给出安装提示。测试使用临时字体样本。
- 保留演示账号、13 名成员、58 张卡片和 229 条执行记录。移除个人备忘录、天气位置、本机路径、连接详情及工具调用原始参数。清空模型凭据和自定义端点，压缩重建演示数据库。演示账号关闭自动归档，首次打开时保留既有卡片状态。
- 验证了数据库完整性、卡片及执行记录数量、首次加载与调度候选。前端 142 项及 Chrome 冒烟通过。Python 测试共 243 项，包含单独复测的硬链接、字体、环境检测及使用已安装 Remotion 依赖的参数校验。
- 展示版涉及 `README.md`、`.gitignore`、`environment_check.py`、`backend/execution/worker.py`、`tests/test_environment_check.py`、`tests/test_project_fonts.py`、`workspaces/.runtime/workbench.db`、开发规则及本日志。

---

## [v0.59.0] - 2026-12-14（单任务周期计划由模板生成各期）

**修改者：Codex**

- 新建周期任务直接保存为开启自动执行的模板，可设起始期号和立即执行。到期前不建新待做卡，交付进入待验收，重试和打回保留原期号。每期从模板读取最新设置，后续子任务不再自动关联原主任务。
- 模板管理增加普通、周期筛选和启停、立即执行、往期记录。看板期号直达模板，任务详情可确认同步本期设置。手工套用只创建一次。删除或暂停模板停止生成，已有各期保留。立即执行占用今天尚未触发的计划，服务晚启动只补当天，短月按月末执行。
- 本地服务调用共享业务模块，在同一次版本校验中登记模板进度和本期任务。中断后复用原卡，同模板执行和审批期间后续任务排队，待验收或报错不阻挡新一期。继续通过现有启动关口处理审批、人工提醒和后台任务。
- 升级后旧版有效周期卡由服务首次巡检接续为模板，已有待做卡保留编号。旧模板默认关闭，不批量修改关闭、删除或归档的历史卡。任务组模板未加入周期调度。
- 验证通过。Node 142 项。Python 全套 242 项中 241 项在沙盒通过，临时硬链接测试获准在沙盒外单独通过，最终复测调度及账号 49 项通过。Chrome 临时页面冒烟测试覆盖创建、启停、立即执行、看板跳转和历史详情。调度测试使用临时数据库和模拟后台，验证并发、生成后中断恢复、审批排队和释放。
- 更新时重启本地服务并刷新所有打开的工作台页面。

### 涉及文件

- 调度与存储涉及 `backend/scheduler/dispatch.py`、`backend/api/handler.py`、`store_ops.py`、`store_ops.cjs`、`store-scripts.cjs`、`src/js/store.js` 和 `src/js/settlement.js`。
- 业务层涉及 `src/js/domain/tasks/` 下的 `template-cycles.js`、`templates.js`、`recurring.js`、`fields.js`、`tasks.js`、`lifecycle.js`、`archive.js`、`review.js`，以及 `domain/execution/execution.js`、`domain/members/members.js`。
- 界面涉及 `index.html`、`src/styles/main.css`、`src/js/ui/` 下的 `main.js`、`board/card.js`、`task-editor/{create,edit,schedule,cycles}.js` 和 `task-detail/{info,execution}.js`。
- 测试与文档涉及 `tests/{task-rules,task-review,state-sync}.test.cjs`、`tests/test_dispatch.py`、`tests/browser_smoke.py`、`docs/rules/development-rules.md` 和本日志。

---

## [v0.58.1] - 2026-12-13（备忘录确认保存后再显示已保存）

**修改者：Codex**

- 备忘录停笔约 0.6 秒或离开输入框后显示「保存中…」，按条核对本地服务回执。连续编辑时，前一次成功不会提前确认新正文。
- 提交失败时提示未保存并沿用同步器自动重试。另一页抢先保存不同正文时保留服务端版本，本页保留冲突草稿供复制，刷新或关闭前需自行复制。隐藏或关闭页面时先把输入交给同步器，关页提交仍不保证成功。
- 验证通过。Node 137 项，Chrome 冒烟测试使用临时页面和模拟服务，覆盖保存提示、提交冲突与停笔前收到其他页面更新。同步单测覆盖旧回执、不同备忘录及失败重试。
- 更新方式为刷新工作台页面。

### 涉及文件

- `index.html`、`src/js/state/sync.js`、`src/js/domain/utilities/memos.js`、`src/js/store.js`、`src/js/ui/memo.js`
- `tests/state-sync.test.cjs`、`tests/browser_smoke.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.58.0] - 2026-12-13（为桌面软件准备的设置入口）

**修改者：Claude**

- **原因**：数据位置、账号名、`start.bat` 等原来写死在各处，打包成软件只能在启动时临时改写，以后一改代码就可能坏。
- **统一设置入口**：新增 `app_config.py`，数据位置、管理员账号名、初始模板、组件是否必须都能由外部指定。平时用 `start.bat` 启动，行为和数据位置不变。
- **提示语**：约 30 处写死的「请启动 start.bat」改由 `host.js` 统一决定，软件里会说「退出并重新打开工作台」。
- **跟随启动程序退出**：软件退出或意外崩溃时，后台服务会自己停下，不留残余进程。
- **离线配音**：中文路径用的快捷目录改为每份工作台各用各的，不再互相抢；Windows 用户名是中文时也能用。
- **软件设置页**：「设置管理 → 软件」可选关窗行为、检查更新，只在桌面软件里显示。
- **验证**：新增 `tests/test_app_config.py` 4 项、`tests/host.test.cjs` 2 项。Python 240 项、Node 135 项和浏览器冒烟测试通过。
- **更新方式**：重启本地服务并刷新页面。

### 涉及文件

- 新增 `app_config.py`、`src/js/host.js`、`src/js/ui/settings/desktop.js`、`tests/test_app_config.py`、`tests/host.test.cjs`
- `server.py`、`accounts.py`、`app_lifecycle.py`、`environment_check.py`、`piper_tts.py`、`project_library.py`、`backend/`、`agent/tools_fonts.py`
- `src/js/`、`index.html`、`offline.html`、`manifest.json`、`store-scripts.cjs`、`store_ops.cjs`、`docs/`

---

## [v0.57.0] - 2026-12-13（员工回收站）

**修改者：Claude**

- **问题**：删除员工和资料时是边删边算，删到一半出错，已经删掉的文件找不回来，员工却还在。
- **要么全成功，要么不动**：现在先把整个文件夹一次移进回收站，再移除员工，两步都完成才提示「已删除」。有文件被打开、有任务在执行，或移除员工失败，员工和资料都保持原样，弹窗说明原因。
- **可以恢复**：资料保留 7 天。人员板块有「回收站」入口（有内容时才显示），恢复后员工、资料、产出记录和还没改派的任务一起回来。
- **清空**：可以单个彻底删除或清空全部，需要点两次确认。清空中断，下次自动接着清；到期自动清。
- **意外中断**：服务在删除途中关闭，下次启动时会把文件夹放回原处，包括旧版本留下的半截文件夹。从备份恢复数据后也会整理一次。
- **不变**：「仅删除员工（保留资料）」仍保留原目录，可以撤销。
- **验证**：新增 `tests/test_member_trash.py` 8 项。在临时副本的真实页面里走过删除、恢复、彻底删除，也看过冲突选择窗口和「切断中」的显示。没有调用真实模型。
- **更新方式**：重启本地服务并刷新页面。旧页面点删除资料时会提示先刷新。

### 涉及文件

- 新增 `src/js/domain/members/trash.js`、`backend/workspace/member_trash.py`、`tests/test_member_trash.py`
- `backend/`、`src/js/`、`index.html`、`store-scripts.cjs`、`store_ops.cjs`
- `tests/`、`docs/rules/`、`docs/logs/project-log.md`

---

## [v0.56.0] - 2026-12-13（统一的编辑底稿）

**修改者：Claude**

- **问题**：员工、任务组、模板和模型配置窗口保存时交的是整份表单。窗口开着时别处改过的内容（例如审批权限、步骤说明、密钥），一保存就被旧内容盖掉。只有普通任务窗口做过按字段保存。
- **统一做法**：所有编辑窗口共用一套流程，只提交你改过的字段。窗口开着时，别处改了你没动过的内容，窗口会直接更新并提示。
- **改了同一处时可以选**：弹出窗口逐项选「用我的」或「用最新的」，其他修改一起保存。以前要复制草稿、关掉重开。
- **任务组**：两边改不同步骤、各加一步、一边调顺序，都会合在一起。窗口开着时步骤已经执行完的，执行结果保留。
- **必须一起改的字段**：成员类型、模型、工作模式和推理强度作为一组；正文和绑定的提示词模板作为一组，不会拼出不匹配的组合。
- **一起修好**：「修改任务组」页签里移除步骤，改为按最新步骤处理，不再用打开页签时的旧列表。绑定提示词模板的任务，正文预览载入后不再被当成你改过。没改任何内容就保存，提示「没有新的修改」。
- **代码**：新建任务、编辑模板、编辑步骤原来各写一遍填表和读表，合成一份。以后新增编辑窗口只需登记字段，再提供填表和读表函数。
- **验证**：新增 `tests/edits.test.cjs` 11 项，Node 133 项通过。`tests/browser_smoke.py` 增加员工、任务组、步骤、模板、模型配置的保存，以及冲突选择和提交瞬间撞上别处修改的检查。
- **更新方式**：刷新页面即可；和 v0.55.0 一起更新时需要重启本地服务。

### 涉及文件

- 新增 `src/js/domain/edits.js`、`src/js/ui/edit-form.js`、`tests/edits.test.cjs`
- `src/js/domain/`、`src/js/store.js`、`src/js/ui/`、`src/styles/main.css`、`index.html`、`store-scripts.cjs`
- `tests/`、`README.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.55.0] - 2026-12-13（启动关口与「切断中」）

**修改者：Claude**

- **切断看后台确认**：以前点切断后卡片立刻显示已切断，后台可能还在跑；任务刚好处在启动途中时，切断接口找不到后台任务，模型照样启动。现在先显示「切断中」，后台停下后才显示「已手动切断」。期间不能重新执行或移动；超过 30 秒显示「还没停下」。移动执行中的任务，也等后台停下后才移走。
- **统一的启动关口**：定时、自动工作流、质检重做原来各写一份派发流程，用的是扫描时的旧权限和旧执行人。现在都走 `launch-gate.js`，登记执行记录的同一次保存里按最新数据决定启动、转审批、提醒真人或放弃。
- **改权限后立即生效**：到点那一刻改成「向我申请」，会转审批，不再直接启动。质检重做也遵守。页面手里是旧权限或旧执行人时，服务端启动前会再核对一次。
- **真人换成 AI 会补派**：提醒真人和占用当天名额现在一次写完。中途换成 AI 的，按新执行人启动，不会留下真人记录又占掉名额。
- **质检重做遇到真人**：排上重做后执行人换成真人的，把质检意见交回负责人处理，成品保留。
- **旧数据**：历史任务不改。升级前留下、还没写到卡片的提醒记录，落卡时会核对执行人。
- **验证**：Node 123 项、Python 230 项通过（新增 4 + 7 项，覆盖启动途中切断、切断与启动同时发生、后台停下后移动、服务重启和记录丢失、改权限、换人），`tests/browser_smoke.py` 通过。没有调用真实模型。
- **更新方式**：重启本地服务并刷新页面。

### 涉及文件

- 新增 `src/js/launch-gate.js`、`src/js/domain/execution/launch.js`、`src/js/domain/execution/stop.js`
- `src/js/settlement.js`、`src/js/store.js`、`src/js/gemini.js`、`src/js/domain/execution/`、`src/js/domain/tasks/groups.js`、`src/js/ui/`、`src/styles/main.css`、`index.html`
- `backend/scheduler/dispatch.py`、`backend/execution/`、`backend/api/`、`backend/provider_config.py`、`store_ops.cjs`、`store-scripts.cjs`
- `tests/`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.54.0] - 2026-12-13（按功能模块拆分代码）

**修改者：Codex（拆分）、Claude（核对、补测试和文档）**

- **目的**：`store.js`（6714 行）和 `server.py`（3901 行）太大，同一功能散在多个文件。这次只搬代码、不改功能，页面看起来和以前一样。
- **业务规则**：`store.js` 拆成 `src/js/domain/`（任务、执行、人员、模型、项目、小工具）和 `src/js/state/`（同步、合并、存储、旧数据兼容、撤销）共 31 个文件。`store.js` 只剩对外入口，原有调用方式不变。加载清单在 `store-scripts.cjs`，本地服务和测试共用。
- **界面**：按功能分到 `board/`、`task-editor/`、`task-detail/`、`task-group/`、`members/`、`settings/`。新建和编辑任务放到一起并共用定时控件。去掉 210 个跨文件转发函数，直接写 `U.名字()`。
- **本地服务**：`server.py` 只管启动，接口、后台执行、定时调度、文件管理移到 `backend/`。
- **唯一的行为调整**：本地服务没启动、由浏览器直接调用模型时，结果改走 `settlement.js` 的统一结算，不再在界面里另写一份审批、报错和交付规则。
- **核对**：和拆分前逐个函数对比，前端 917 个函数、后端 152 个函数和类、29 个接口方法内容一致，其余差异都是上面说明的改动或路径调整。用两个账号真实数据的只读副本加载，拆分前后结果一致，历史任务没有变化。
- **验证**：Node 119 项、Python 223 项通过，`tests/browser_smoke.py` 通过。在临时副本上启动真实服务，自动点击 480 种控件，没有脚本错误（复制按钮因测试浏览器禁用剪贴板除外）。没有调用真实模型执行任务。
- **新增测试**：`tests/module-links.test.cjs` 检查跨文件调用写错名字、漏登记和页面漏加载脚本。
- **已知未处理**：按字段保存目前只用在普通任务的编辑窗口。员工档案窗口实测仍会用旧内容覆盖其他页面的修改（如审批权限）；任务组、模板和模型配置窗口也是整份保存，有同样的隐患。
- **更新方式**：重启本地服务并刷新页面。

### 涉及文件

- `src/js/store.js`、`src/js/settlement.js`、`src/js/domain/`、`src/js/state/`、`src/js/ui/`、`index.html`
- `server.py`、`backend/`、`store_ops.cjs`、`store-scripts.cjs`
- `tests/`、`AGENTS.md`、`README.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.53.0] - 2026-12-13（编辑保存和主子任务验收）

**修改者：Codex**

- 修复旧编辑表单覆盖已同步标题、执行人和定时。按字段提交实际改动，冲突时保留已保存值及窗口草稿。等待服务确认后再关闭。
- 主任务在审批、报错、质检或切断未处理时不能因子任务全部通过就进入验收。子任务重做立即重开主任务，归档移回和删除恢复也复核进度。
- 周期子任务仅当期关联原主任务，下一期保持独立。不调整期数字段，不清洗旧记录。
- 验证新增 8 项，Node 114 项通过。涉及 src/js/store.js、state-sync.js、ui/board.js、task-actions.js、task-modal.js、index.html、tests/state-sync.test.cjs、task-rules.test.cjs、开发规则及本日志。

---

## [v0.52.3] - 2026-12-12（改正周期任务归档提示）

**修改者：Claude**

- **问题**：归档已结束的一期时，单张提示「已暂停周期调度」，「全部归档」提示「周期任务不归档」。实际上本期已归档，下一期是另一张卡，仍会照常执行。
- **修复**：已结束的一期归档或删除后，提示「下一期仍按计划执行」；没有下一期时也会说明。归档、删除等待执行的那一期，仍提示暂停或停止。任务详情里的定时说明同样改正。只改提示，调度规则不变。
- **验证**：新增 Node 测试 1 项，Node 全部 106 项通过。更新后刷新页面即可。

### 涉及文件

- `src/js/store.js`、`src/js/ui/` 下的 `task-actions.js`、`board.js`、`task-modal.js`
- `tests/task-rules.test.cjs`、`index.html`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.52.2] - 2026-12-12（修复旧模板带入过期时间、删除员工误报已清理）

**修改者：Claude**

- **旧模板**：单次定时已过的模板，「直接创建」只建卡不带时间并提示；「选用并新建」会提示原时间已过，要重新选时间或取消定时。模板列表在定时后面标「（已过）」。周期规则不受影响。
- **删除员工并清理资料**：改为先删文件夹，成功后才移除员工。本地服务没响应或有文件被占用时，员工和文件夹都保留，弹窗里写明原因，可以直接重试。
- **执行中的保护**：有任务正在这位员工的文件夹里执行时，不允许清理资料。
- **影响提示**：删除弹窗新增「相关任务」，列出正在执行、定时或周期计划、其他未完成的数量，以及组内步骤或质检用到这位员工的任务数。
- **验证**：新增 Node 测试 3 项、Python 测试 2 项。Node 全部 105 项通过；Python 共 223 项，仅字体测试因独立目录缺少 `runtime` 字体文件失败。用演示数据在浏览器里核对了过期模板提示，以及文件被占用时删除失败、关闭后重试成功。
- **更新后**：需要重启 `start.bat` 并刷新页面。

### 涉及文件

- `server.py`、`src/js/store.js`、`src/js/ui/` 下的 `core.js`、`members.js`、`task-create.js`、`task-group.js`
- `tests/task-rules.test.cjs`、`tests/test_manual_stop.py`
- `index.html`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.52.1] - 2026-12-12（修复保存失败仍启动、切断跳过质检和旧数据迁移被挡）

**修改者：Claude**

- **启动后台任务**：先确认执行记录已存进本地服务再启动。没存上就不启动，并在卡片上写明原因；记录被其他页面的更新取代时也不启动。服务端收到请求时再核对一次。
- **退出、备份和清理**：改动没存上时，手动备份、恢复备份和清理产出会停下并提示；退出或切换账号会先问是否放弃未保存的改动。
- **切断和移动**：点确认时后台已经执行完的，交给正常流程结算。质检没通过、等待审批、报错和主管派发的子任务都会保留，不再被当成合格交付。这时移动不会执行，需要看过结果再移。移走质检没通过的任务时，做出的文件保留。
- **旧数据迁移**：普通账号先登录不再写「已迁移」标记，管理员之后登录仍会自动迁移。已被误标记的浏览器不会自动补迁，旧数据仍在浏览器里。
- **验证**：新增 Node 测试 7 项、Python 测试 9 项。Node 全部 102 项通过；Python 共 221 项，其中 1 项字体测试因独立目录缺少 `runtime` 字体文件失败，改动前同样失败。用演示数据和模拟模型在浏览器里核对了断线时不启动、切断时质检不合格的结果保留。没有真实调用模型。
- **更新后**：需要重启 `start.bat` 并刷新所有打开的页面。

### 涉及文件

- `server.py`、`src/js/state-sync.js`、`src/js/gemini.js`、`src/js/store.js`、`src/js/account.js`
- `src/js/ui/` 下的 `task-actions.js`、`board.js`、`settings.js`
- `tests/state-sync.test.cjs`、`tests/task-rules.test.cjs`、`tests/test_dispatch.py`、`tests/test_manual_stop.py`、`tests/test_accounts.py`
- `index.html`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.52.0] - 2026-12-12（修复子任务验收、主管评议、定时派发和模板复制的 8 个问题）

**修改者：Claude**

- **子任务验收**：没做完就归档的子任务不再算完成，主任务会继续等它，卡片上提示「有 N 条子任务未验收就归档了」并可直接去处理。没有归档来源记录的旧卡片仍算已验收。
- **主任务提交**：还有子任务没验收时，人工主任务不能提交或确认验收，会提示还差几条。子任务改挂到别的主任务后，新旧两个主任务都重算进度。
- **主管评议**：评议进行中遇到数据同步，不再被误判为「页面关闭时中断」。超过 2 分钟没有结论才转给负责人。
- **定时派发**：派发前按最新卡片和人员再确认一次，已手动执行、改期或取消计划的不再派发，换了人的按新执行人派发。到点提醒和「向我申请」的任务同样处理。
- **模板和周期任务**：按模板「直接创建」不再丢绑定文件和视频模式，周期任务下一期不再丢视频模式。两处与「存为模板」共用一份设置清单。
- **验证**：新增 Node 测试 10 项、Python 测试 5 项，含撤销改挂时新旧主任务一起恢复。Node 全部 95 项通过；Python 共 212 项，其中 1 项字体测试失败，原因是独立目录里没有 `runtime` 字体文件，改动前同样失败。用空白演示数据在浏览器里核对了归档提示、提交拦截、「去处理」和模板直接创建。没有真实调用模型，主管评议和定时派发只用模拟数据测过。
- **更新后**：需要重启 `start.bat`，定时派发的修改才生效。

### 涉及文件

- `src/js/store.js`、`src/js/settlement.js`、`server.py`、`store_ops.cjs`
- `src/js/ui/` 下的 `board.js`、`task-actions.js`、`task-create.js`、`task-modal.js`
- `tests/task-rules.test.cjs`（新增）、`tests/test_dispatch.py`
- `index.html`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.51.3] - 2026-12-12（撤销仅影响本次操作）

**修改者：Codex**

- **修复**：移除整份工作台快照恢复。撤销只核对并恢复本次操作涉及的记录，包括父子联动、周期下一期和批量归档。过期的撤销按钮不会影响新操作，后台已更新的目标也不会被旧内容覆盖。保留单步撤销。
- **数据保护**：页面只为明确登记的任务提交删除请求。撤销和失败重试按任务 ID 检查改动，避免把其他任务加载时补齐的字段一起写回。未改变数据库结构。
- **验证**：新增 11 项撤销和删除测试，含模拟点击旧提醒、后台交付及产出索引更新、删除冲突、父子任务、周期任务、人员、类别、模板和备忘录。85 项 Node 测试与 68 项相关 Python 测试通过。另用两个模拟页面连接临时 SQLite 数据库，重新加载验证撤销和并发编辑的结果。更新后刷新所有打开的工作台页面。
- **涉及文件**：`src/js/store.js`、`src/js/state-sync.js`、`src/js/ui/core.js`、`src/js/ui/members.js`、`index.html`、`tests/state-sync.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`。

---

## [v0.51.2] - 2026-12-12（保护轮询期间的本地编辑）

**修改者：Codex**

- **修复**：后台更新返回前，页面刚保存的正文或设置可能被覆盖。轮询和提交冲突现在共用合并逻辑，并在处理轮询响应前等候正在提交的写入。写入失败后，单次拉取成功不会提前消除未保存提示。
- **验证**：新增 7 项同步测试，覆盖不同字段合并、同字段冲突、删除、设置、提交与轮询交错、断线补存和 409 回声。Node 全部 74 项通过。
- **涉及文件**：`src/js/state-sync.js`、`tests/state-sync.test.cjs`、`index.html`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`。

---

## [v0.51.1] - 2026-12-12（「质检」页签补上内边距）

**修改者：Claude**

- **问题**：任务详情「质检」页签的汇总文字和记录卡片贴着弹窗边缘，和「审批」「报错」页签不一致。v0.51.0 新增页签时漏加了共用的留白规则。
- **修复（`src/styles/main.css`）**：把「质检」页签加进「审批 / 报错」共用的内边距和空状态规则，`index.html` 的样式版本升到 `?v=05101`。只改样式，刷新页面即可看到。
- **验证**：在只含虚构数据的临时副本里，对比了修改前后的「质检」页签（有记录和没有记录两种情况）。

### 涉及文件

- `src/styles/main.css`、`index.html`、`docs/logs/project-log.md`

---


## [v0.51.0] - 2026-12-12（新增 AI 质检：交付前由另一位 AI 员工检查成品）

**修改者：Claude**

- **质检设置**：「交付要求」下方可选质检员、不合格时怎么办（报错给我 / 自动提供修改意见并重做，1～3 次）和质检重点。单个任务、任务组每一步和模板都能设，默认不质检，旧任务不受影响。
- **检查方式**：能直接看的图片、音频、视频、PDF 交给模型看；看不了的换成抽画面、转文字、提取文字。质检员能看什么按模型信息表判断。没查到的成品、质检自身出错都不会放行。
- **不合格处理**：自动重做会带上修改意见和上一版文字内容，次数用完转给负责人；报错页签新增「查看成品」「只重新质检」「仍然放行」。
- **质检记录**：任务详情新增「质检」页签，「历程」里有质检标签可跳转，成品目录的「过程资料」里另存一份质检报告。
- **限制**：人工提交的结果不质检；Office 文件只核对文字、不看排版；设了质检的任务必须启动本地服务才能执行。更新后要重启 `start.bat`，否则后台不会质检，任务会转给负责人。
- **验证**：新增 Node 单测 17 项、Python 单测 17 项，连同原有的共 67 项和 207 项全部通过。用临时副本和模拟模型在浏览器里走通了通过、自动重做、次数用完、重新质检、放行、手动切断、任务组和离线拦截。另用一张合成图通过 Antigravity CLI 真实质检两次，结论都正确。Gemini、DeepSeek 的接口只用模拟回复测过，没有真实调用。

### 涉及文件

- `agent/quality_check.py`、`src/js/ui/quality.js`（新增）
- `server.py`、`agent_runtime.py`、`agent/__init__.py`、`store_ops.cjs`
- `src/js/store.js`、`src/js/settlement.js`、`src/js/gemini.js`、`src/js/model-catalog.js`
- `src/js/ui/` 下的 `core.js`、`main.js`、`board.js`、`task-actions.js`、`task-create.js`、`task-group.js`、`task-history.js`、`task-modal.js`
- `index.html`、`src/styles/main.css`
- `tests/quality-check.test.cjs`、`tests/test_quality_check.py`（新增）
- `docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.50.8] - 2026-12-12（散落的模型信息合并到模型信息表）

**修改者：Claude**

- **起因**：v0.50.7 新建了模型信息表，但推理档位对照表、厂商判断等仍写在 `store.js` 和界面代码里，同一类信息分散在多处。
- **合并到 `src/js/model-catalog.js`**：厂商名称与按名字判断厂商的规则、Gemini 和通义的推理档位对照表、批量生图可用模型与默认顺序（原在 `store.js`）；万相视频和 fal 的预设清单（原在 `gemini.js`）；绑定模型时推荐员工模式的规则（原在 `members.js`）；生图价格说明（原在 `tools.js`）。原位置已删除，改为查表。
- **不变的部分**：`store.js` 对外的函数名和返回内容不变；已启用模型、拉取和探测到的档位仍由 `store.js` 管理。功能和界面没有变化。
- **遗留**：后台 `agent/tools_image.py` 的生图模型识别规则和 `fal_image.py` 的模型别名仍是 Python 自己的一份，本次未动。
- **验证**：用 402 个模型名（当前账号拉取到的加上构造的边界名字）对比合并前后的厂商、档位、显示名、员工模式、生图说明等，共 5640 次，全部一致。Node 单测 50 项（新增 2 项）、Python 单测 190 项全部通过。用不含真实数据的临时副本在浏览器里核对了生图设置和员工绑定模型。

### 涉及文件

- `src/js/model-catalog.js`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui/members.js`、`src/js/ui/tools.js`、`index.html`
- `tests/model-catalog.test.cjs`、`tests/task-review.test.cjs`、`tests/library-check.test.cjs`、`tests/group-partial-rerun.test.cjs`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.7] - 2026-12-12（新增模型信息表：登记已启用模型能接收和输出什么）

**修改者：Claude**

- **起因**：准备做 AI 质检，需要知道哪个模型能看图、听音频、看视频；厂商的拉取接口只返回模型名称。
- **模型信息表（`src/js/model-catalog.js`）**：按官方文档登记当前已启用的 14 个模型，包含类型、可接收 / 输出的内容、文件大小限制、依据链接和核对日期。没登记的模型显示「未登记」，不按名字猜。浏览器和本地服务（`store_ops.cjs`）共用。
- **核对结果**：能按要求评判内容的对话模型共 6 个。Gemini 4 Neon / Hydrogen 支持图片、音频、视频和文档；DeepSeek Flash 支持图片；DeepSeek V4 Pro 只支持文字；Antigravity CLI 的两个模型按支持图片登记，音频、视频和文档未确认。
- **配置模型（`src/js/ui/settings.js`）**：每个已启用模型下面多一行「模型能力」，悬停看限制和依据。
- **验证**：新增 `tests/model-catalog.test.cjs` 4 项；Node 单测 48 项、Python 单测 190 项全部通过。用不含真实数据的临时副本在浏览器里检查了 Gemini 模型列表的显示。能力来自文档，没有实际向模型发送图片或音视频。

### 涉及文件

- `src/js/model-catalog.js`、`src/js/ui/settings.js`、`store_ops.cjs`、`index.html`
- `tests/model-catalog.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.6] - 2026-12-12（往期查重只在「信息搜集与调研」类别的步骤出现）

**修改者：Claude**

- **规则（`src/js/store.js`）**：新增 `isInfoResearchCategory()`（认内置类别 `cat_info_research`，也认用户自建的同名类别）和 `groupStepLibraryCheck()`；步骤类别不是「信息搜集与调研」时，查重绑定不带进执行请求，步骤列表也不显示。
- **编辑窗（`src/js/ui/task-group.js`、`src/js/ui/task-create.js`、`index.html`）**：「往期查重」只在任务组步骤、且类别选了「信息搜集与调研」时显示，切换类别即时显示 / 隐藏，换成别的类别保存时清掉绑定；说明文字注明适用类别。
- **验证**：`tests/library-check.test.cjs` 增加 2 项（按类别带绑定、自建同名类别）；Node 单测 44 项、Python 单测 190 项全部通过。浏览器里检查了不选类别 / 日常事务时隐藏、信息搜集与调研时显示、单个任务不显示。用户「每日产经新闻」模板组的「搜寻新闻」步骤用的是自建同名类别，能正常显示。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-group.js`、`src/js/ui/task-create.js`、`index.html`
- `tests/library-check.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.5] - 2026-12-12（任务组步骤新增往期查重：对比项目库前几天的稿件）

**修改者：Claude**

- **起因**：每日新闻工作流第 1 天、第 2 天容易抓到同一条新闻（例如 12-10「美联储再加息 25 个基点」和 12-11「美联储再加息并放鹰」）。
- **步骤设置（`src/js/store.js`、`index.html`、`src/js/ui/task-group.js`、`src/js/ui/task-create.js`、`src/js/ui/core.js`、`src/styles/main.css`）**：任务组步骤编辑窗新增「往期查重」：选项目库、子文件夹（留空用步骤标题）、对比前几天（默认 2）。存为步骤的 `libraryCheck`，随模板组保存和套用，手动执行、定时派发和自动工作流都带进请求。
- **查重工具（`agent/tools_library.py`、`agent/tool_registry.py`、`agent/model_loop.py`、`agent_runtime.py`、`server.py`）**：新增 `check_library_duplicates`，只在步骤绑定了项目库时开放。本地服务按账号登记的项目解析文件夹，只读扫描今天之前最近 N 天的 .md / .txt / .docx 稿件，拆成一条条新闻后和今天的候选比：链接相同为「重复」，标题或要点相近为「疑似」，附往期日期和标题，由 AI 逐条决定是否剔除。系统提示要求初选多选几条、先查重再定稿、写完后用成品文件复核，并在执行汇报里说明剔除了哪几条。
- **验证**：新增 `tests/test_library_check.py` 15 项（拆条与信源链接归属、口播稿拆条、日期选择与今天排除、.docx 读取、链接重复 / 疑似 / 新、成品文件复核、绑定失效报错、未绑定时不开放工具、模拟模型完整执行一次）和 `tests/library-check.test.cjs` 3 项（绑定清洗、带进执行请求、模板组保存与套用）；Python 单测 190 项、Node 单测 42 项全部通过。用「速览泉球V2」项目库的真实稿件试跑：12-11 的美联储那条被认成与 12-10 疑似重复，其余 9 条判为新。浏览器里检查了步骤编辑窗的设置、保存和重新打开回填。
- **生效**：需要重启本地服务（重新双击 `start.bat`）后刷新页面，再到「每日产经新闻」模板组的「搜寻新闻」步骤里选上项目库。往期稿件需要每天同步到项目库。

### 涉及文件

- `agent/tools_library.py`、`agent/tool_registry.py`、`agent/model_loop.py`、`agent_runtime.py`、`server.py`
- `src/js/store.js`、`src/js/ui/task-group.js`、`src/js/ui/task-create.js`、`src/js/ui/core.js`、`index.html`、`src/styles/main.css`
- `tests/test_library_check.py`、`tests/library-check.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.4] - 2026-12-12（数据表盘新增布伦特原油价格栏）

**修改者：Claude**

- **取数（`market_data.py`）**：新增 `fetch_brent_data()`，从 Yahoo Finance 取 ICE 布伦特原油期货 `BZ=F`：最新价（美元 / 桶）、上一交易日收盘，以及 1 天（5 分钟线，较上一交易日收盘）、7 天（小时线，较 7 天前）、30 天（日线，较 30 天前）的涨跌、区间最高 / 最低和最多 120 个点的价格折线；spark 接口不通时改用 chart 接口。并入 5 分钟缓存和「2 小时内沿用旧数据」规则；旧版本缓存里没有这一块时直接重新拉取（`_cache_is_fresh()`）。
- **页面（`index.html`、`src/js/ui/market.js`、`src/styles/main.css`）**：「小工具 → 数据表盘」在黄金和 Nasdaq 七姐妹之间新增「🛢️ 布伦特原油价格」，标题栏有交易状态、「1 天 / 7 天 / 30 天」切换（记在 `workbench_market_brent_range_v1`）和折叠按钮。左侧是最新价、区间涨跌、区间最高 / 最低和上一交易日收盘；右侧是价格折线图（虚线为对比基准，右侧价格刻度、底部时间刻度，悬停显示该点时间、价格和相对基准的涨跌），按黄金的习惯红涨绿跌；窄屏时上下排列。
- **验证**：新增 `tests/test_market_brent.py` 4 项（三个区间的基准和折线、spark 不通改用 chart、全部不通时报错、旧缓存缺这一块时重新拉取）；Python 单测 175 项、Node 单测 39 项全部通过。实际拉取 `BZ=F` 成功，浏览器里检查了三个区间的切换、折线和悬停提示。
- **生效**：需要重启本地服务（关掉黑窗口、重新双击 `start.bat`）后刷新页面；没重启时这一栏提示本地服务是旧版本。

### 涉及文件

- `market_data.py`、`index.html`、`src/js/ui/market.js`、`src/styles/main.css`
- `tests/test_market_brent.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.3] - 2026-12-10（任务组从断点重新执行：勾选要重跑的步骤，保留中间步骤）

**修改者：Claude**

- **勾选重跑的步骤（`src/js/store.js`）**：`rewindTaskGroup()` 改为接收要重新执行的步骤 id 列表，只把这些步骤和还没完成的步骤放回「待执行」，没勾的已完成步骤连同交付原样保留；执行时按原规则找第一个没完成的步骤，所以会自动跳过保留的步骤（例如跑完 T1～T4 后改了 T2，可只重跑 T2、T4，T3 保留）。只传一个步骤 id 时保持原来的「这一步及之后全部重跑」。第一个重跑步骤之后被保留的步骤记 `kept`（含 `staleFrom`），重新执行或整组重跑时清掉；新增 `getGroupRewindStaleSteps()` 找出直接或间接用到重跑步骤旧产出的保留步骤。
- **选步窗（`index.html`、`src/js/ui/task-modal.js`、`src/styles/main.css`）**：单选改为勾选，列出全部步骤；勾上一步时后面的已完成步骤默认一起勾上，可单独取消；未完成的步骤固定勾选。保留的步骤用虚线框标出「保留，执行时跳过」，用到旧产出时显示橙色提醒；主按钮改为「开始执行」。报错处理说明在有保留步骤时写「沿用第 N 步」。
- **回看（`src/js/ui/task-history.js`、`src/js/ui/task-group.js`）**：历程页保留的步骤显示「本次沿用」，用了旧产出的再显示「基于第 N 步的旧产出」；「修改任务组」步骤列表显示「已完成 · 本次沿用」，已完成步骤「编辑」按钮的提示同步更新。
- **验证**：新增 `tests/group-partial-rerun.test.cjs` 7 项（跳过保留步骤并接力它原来的交付、直接引用重跑步骤拿新产出、只重跑最后一步、单个 id 的旧用法、报错中途回退及处理说明、执行中拒绝回退与非法选择、刷新后保留标记和整组重跑清除）；`tests/test_auto_workflow.py` 新增 1 项（自动工作流跳过保留步骤并照常进入待验收）。Node 单测 39 项、Python 单测 172 项全部通过；浏览器里用内存中的临时任务组检查了选步窗显示，未写入数据。
- **生效**：刷新浏览器页面即可，不需要重启本地服务。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-history.js`、`src/js/ui/task-group.js`、`src/styles/main.css`、`index.html`
- `tests/group-partial-rerun.test.cjs`、`tests/test_auto_workflow.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.2] - 2026-12-10（支持手动切断执行中的 AI 任务 + 阻塞网络/子进程即时中断）

**修改者：Antigravity**

- **后端即时切断与取消原因区分（`agent/execution.py`、`agent/net.py`、`agent_runtime.py`、`dashscope_image.py`、`dashscope_tts.py`、`server.py`）**：
  - 在 `agent/execution.py` 新增资源关闭回调登记（`register_cancel_closer` / `unregister_cancel_closer`）、`trigger_execution_cancel()` 与可中断阻塞 I/O 封装 `run_cancellable_call()`；在 `agent/net.py` 及百炼生图/配音客户端接入后，等待慢速模型、网页、生图或配音响应时也能在毫秒级立即中断并关闭连接，不再苦等 `timeout`。
  - 修复 Windows 下 `_stop_execution_process()` 调用 `taskkill.exe` 未传 `stdin=subprocess.DEVNULL` 导致子进程强杀偶发卡满 5 秒超时的问题，强杀耗时降至约 `0.06s`。
  - `server.py` 的 `cancel_agent_jobs()` 与 `POST /api/agent/cancel` 新增可选 `reason: "manual_stop"`，区分手动切断与移出任务取消（`liveStage` 标为「正在切断执行并清理本轮产出…」/「已手动切断」），保留「切断确认前已完成交付则保留交付成果」的竞态保护，并清理本轮未完成产出目录。
- **共享业务规则（`src/js/store.js`、`src/js/settlement.js`、`src/js/gemini.js`）**：
  - `store.js` 新增 `canStopTaskExecution(task)`（仅进行中的 AI 执行返回 `true`，人类任务不显示），扩展 `cancelTaskRuns(id, logIds, options)` 支持 `mode: 'manual_stop'` 写入 `cancelledBy: 'manual_stop'` 与「负责人手动切断本轮执行」；任务组切断当前步时保留已完成的步骤、当前步回到待执行且置 `awaitingNextStep = false`；`autoWorkflowBlocker()` 明确给出「当前步骤已手动切断，请手动重试后再继续」，防止自动工作流误续跑。
  - `settlement.js` 结算后端已取消任务时透传 `manual_stop` 原因与摘要。
- **界面交互与状态展示（`src/js/ui/board.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-actions.js`、`src/js/ui/core.js`、`src/js/ui/task-history.js`）**：
  - 进行中的 AI 任务在卡片右侧显示 **「⏹ 切断」**、在任务详情操作栏显示实心红色 **「⏹ 切断执行」**，点击后弹出二次确认（复用既有确认弹窗并按单任务/任务组展示对应说明）；切断后任务留在「进行中」，状态胶囊与历程页显示「已手动切断」，卡片与详情立即提供 **「▶️ 重新执行 / ▶️ 重试本步」**。
- **验证**：新增 `tests/test_manual_stop.py` 4 项 Python 单测（慢速 HTTP 即时断开与关连接、子进程强杀、手动切断清理产出并结算到卡片、已交付竞态保留）全部通过；`tests/task-review.test.cjs` 新增手动切断与自动工作流暂停用例，32 项 Node 单测全部通过；所有修改的 JS 文件 `node --check` 全部通过。
- **生效**：重启本地服务 `server.py` 并刷新浏览器页面后生效。

### 涉及文件

- `agent/execution.py`、`agent/net.py`、`agent_runtime.py`、`dashscope_image.py`、`dashscope_tts.py`、`server.py`
- `src/js/store.js`、`src/js/settlement.js`、`src/js/gemini.js`
- `src/js/ui/core.js`、`src/js/ui/board.js`、`src/js/ui/task-actions.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-history.js`
- `tests/test_manual_stop.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.50.1] - 2026-12-09（新闻简讯 1.0 / 2.0 模板开场标题固定为「今日速报」）

**修改者：Antigravity**

- **固定模板开场大标题（`remotion_studio/src/newsbrief2/NewsBriefing2.tsx`、`remotion_studio/src/newsbrief/NewsBriefing.tsx`、`SKILL.md`）**：
  - 将新闻简讯 2.0（含开场底栏标题提示）与 1.0 模板的开场大标题固定为 `今日速报`，不再依赖模型自由填写 `openingTitle`（避免串字错写），同步更新两份 `SKILL.md` 说明。
- **验证**：`remotion_studio` TypeScript 编译检查（`tsc --noEmit`）通过，`tests/test_news_briefing.py` 8 项单测全部通过。
- **生效**：重新渲染视频或点模板试看即可生效。

### 涉及文件

- `remotion_studio/src/newsbrief2/NewsBriefing2.tsx`、`remotion_studio/src/newsbrief2/SKILL.md`、`remotion_studio/src/newsbrief/NewsBriefing.tsx`、`remotion_studio/src/newsbrief/SKILL.md`、`docs/logs/project-log.md`

---


## [v0.50.0] - 2026-12-09（任务组自动工作流）

**修改者：Claude**

- **自动工作流开关**：任务组编辑器（新建 / 编辑任务组、编辑模板组）的「组内任务」下方新增「是否开启自动工作流」；任务详情「修改任务组」页签同样可切换，立即保存。模板组记住该设置，套用时带入新组。
- **自动执行下一步**：开启后，一步完成停在「待继续」时，本地服务在巡检中自动派发下一步（先登记执行记录再启动后台任务，与定时派发同一套请求拼装，执行记录标为 `auto_workflow`）。上一步报错、等待审批、下一步需要人类成员或「向我申请」权限的员工、刚从断点重排过步骤时停下等人；员工没绑模型时这一步记为报错。规则在 `store.js` 的 `autoWorkflowBlocker()` 和 `settlement.js` 的 `listAutoWorkflowDue()` / `beginAutoWorkflowStep()`。
- **防止重复执行**：即将自动执行时卡片显示「即将自动执行 · 第 N 步」、隐藏「▶ 下一步」，详情按钮不可点；后台已有该任务在跑时不派发。
- **标识与信息**：「基础信息」新增「工作流模式：自动 / 手动」（自动模式停住时附原因）；自动任务组的组标改为棕红色「自动任务组」，详情标题旁为「自动任务组 G」。
- **验证**：新增 `tests/test_auto_workflow.py`（临时数据库 + 不启动模型：三步自动接力且每步只派发一次、最后一步进待验收；出错停下；手动模式不派发；下一步为人类或「向我申请」员工时停下）和 Node 用例（模板保存开关、套用、断点重排暂停与恢复、改步骤不丢开关）。浏览器用 Test 账号核对编辑器开关、组标颜色、基础信息和「修改任务组」里的开关切换，验证用任务组已删除。Python 165 项、Node 31 项通过。
- **生效**：自动执行下一步需要重启本地服务；界面部分刷新页面即可。

### 涉及文件

- `src/js/store.js`、`src/js/settlement.js`、`store_ops.cjs`、`server.py`
- `src/js/ui/task-group.js`、`src/js/ui/task-modal.js`、`src/js/ui/board.js`、`src/js/ui/core.js`、`src/styles/main.css`、`index.html`
- `tests/test_auto_workflow.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---


## [v0.49.15] - 2026-12-09（账号头像系统：支持上传裁剪、登录页与顶栏展示及恢复默认）

**修改者：Antigravity**

- **后端账号头像存储与接口（`accounts.py` / `server.py`）**：
  - 账号头像按账号隔离原子落盘至各自 `.runtime/avatar.{jpg,png,webp}`（管理员 `izumi` 在 `workspaces/.runtime/`，其他账号在 `accounts/<账号名>/workspaces/.runtime/`），`accounts.json` 仅记录 `avatarUpdatedAt` 版本戳；校验图片 Data URL 格式、魔数与 512 KB 体积上限。
  - 新增 `GET /api/accounts/avatar?name=<账号>&v=<时间戳>`（未登录可读，供登录页账号列表与顶栏展示并支持长缓存）与 `POST /api/accounts/avatar`（必须登录且只能修改当前登录账号自己的头像；传空字符串清除头像并恢复默认）。
- **前端上传裁剪与展示（`src/js/account.js` / `src/js/ui/dashboard.js` / `src/styles/main.css` / `index.html`）**：
  - 在顶栏账号下拉菜单的 **「切换账号」** 下方新增 **「修改头像」**（已设自定义头像时同步显示「恢复默认头像」），下拉头部新增 34×34 圆形头像预览。
  - 直接复用仪表盘背景图/成员头像的交互式裁剪弹窗（`bgCropModal`，新增 `accountAvatar` 模式），支持拖拽定位、滚轮与滑块缩放、重置构图、重新选图并按 1:1 输出 `256×256` 高清头像；上传后实时更新顶栏、下拉菜单与登录页账号卡片头像，加载失败自动回退首字母。
- **验证**：`tests/test_accounts.py` 新增 `test_account_avatar_upload_isolation_and_reset`（共 12 项）全部通过；`node --check` 检查 `account.js` / `dashboard.js` 通过；`tests/task-review.test.cjs` 31 项全部通过。
- **生效**：重启本地服务 `server.py` 并刷新浏览器页面后生效。

### 涉及文件

- `accounts.py`、`server.py`、`src/js/account.js`、`src/js/ui/dashboard.js`、`src/styles/main.css`、`index.html`
- `tests/test_accounts.py`、`docs/logs/project-log.md`

---


## [v0.49.14] - 2026-12-09（修复 start.bat 中文乱执行）

**修改者：Claude**

- `start.bat`、`tools/start_server.bat` 原为 LF 换行，cmd 读带中文的批处理会错位，把提示文字当命令执行并误报 Python 缺失。改回 CRLF，并新增 `.gitattributes` 固定 `*.bat` / `*.cmd` 检出为 CRLF。
- 验证：用替换掉 `server.py` 启动命令的副本分别跑「有 Python」和「清空 PATH」两种情况，前者进入启动分支，后者正确显示必须项缺失提示并以 2 退出。

---


## [v0.49.13] - 2026-12-09（启动环境自检及工具设置检测）

**修改者：Codex**

- 服务启动前检查 Python、Node.js 和 Remotion。必须项缺失时显示补装方法，推荐项缺失时可继续使用工作台。控制台和桌面快捷方式共用启动脚本。
- 「设置管理 → 工具设置 → 环境检测」按必须项和推荐项列出状态。缺失或不可用的组件各有一句处理提示，支持重新检测。
- 验证：浏览器核对首页缺项提示、工具设置入口和重新检测。测试覆盖必须项缺失时退出、推荐项不可用时仍可启动，以及识别不完整的 Remotion 安装。Python 160 项、Node 30 项通过。

---


## [v0.49.12] - 2026-12-09（移除前端纯正则沙盒外预拦 + 顶栏导航图标 + 封面生图模板优化）

**修改者：Antigravity**

- **移除前端纯正则沙盒外预拦（`src/js/ui/task-modal.js` / `src/js/ui/task-actions.js` / `index.html`）**：
  - 删除 `detectOutsideSandboxNeed()` 及其在任务派发前和主管评议中的纯文本正则扫描（避免提示词中「严禁访问 `C:\Windows\Fonts`」等禁止性语句触发「申请项目沙盒外改动权限」误报）。
  - 沙盒外硬红线继续完全由后端工具层（`agent/approval.py`、`agent/sandbox.py`、`agent/tools_*.py`）与 AI 语义审批层（`approval_request` 的 `outsideSandbox: true`）按实际动作实时拦截，主管评议继续对后端标记 `outsideSandbox: true` 的申请强制转交负责人；`ask_all` 员工的执行前审批策略保持不变。
- **顶栏 6 个导航按钮新增线性 SVG 小图标（`index.html` / `src/styles/main.css`）**：
  - 为「首页 / 任务 / 人员 / 项目库 / 小工具 / 设置管理」六个视图切换按钮配齐统一风格的 `14×14` 线性 SVG 小图标，选中态自动高亮主题色，深浅色模式自适应。
- **优化封面生图提示词模板（`workspaces/提示词库/产经新闻工作流/封面生图.txt`）**：
  - 由「生成 3 张背景图 + Python 斜切拼接」改为「单次调用 `generate_images` 直接生成 1 张 4:3（`1600*1200`）左中右三栏倾斜分割底图 + Pillow 叠加底部深色渐变与三组 `120px`（每行 4～5 字、总高约占画高 1/4）描边大字标题」，减少 2/3 生图调用与脚本复杂度，并移除绝对系统路径字样。
- **验证**：`node --check` 检查修改的 JS 文件通过；`tests/task-review.test.cjs` 与 `tests/test_sandbox_safety.py` 全部通过。
- **生效**：刷新浏览器页面即可生效（无需重启服务）。

### 涉及文件

- `src/js/ui/task-modal.js`、`src/js/ui/task-actions.js`、`src/styles/main.css`、`index.html`
- `workspaces/提示词库/产经新闻工作流/封面生图.txt`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.49.11] - 2026-12-09（新增顶栏【小工具】分栏视图：收拢「数据表盘」与「简单备忘录」）

**修改者：Antigravity**

- **顶栏导航收敛与【小工具】左右分栏（`index.html`、`src/js/ui/core.js`、`src/js/ui/market.js`、`src/js/ui/memo.js`）**：
  - 将顶栏原本独立的「数据表盘」与「简单备忘录」合并收进新的 **【小工具】**（`data-view="utilities"`）入口，顶栏精简为 `首页 / 任务 / 人员 / 项目库 / 小工具 / 设置管理`。
  - 进入「小工具」后采用与任务/人员/设置一致的左右分栏（`.utilities-layout`）：左侧 `176px` 短列表上下排列 **数据表盘** 与 **简单备忘录**（备忘录项同步显示条数徽章），右侧承载对应的内容板块；当前选中的小工具记在 `workbench_utilities_view_v1`，切出或切换子工具时自动刷新行情定时器或落盘保存备忘录未提交文本，并向后兼容旧的 `applyView('market' | 'memo')` 调用。
- **右侧内容区变窄后的 UI 适配（`src/styles/main.css`）**：
  - 去掉嵌套后的双重外边距，收紧数据表盘卡片内边距、汇率数值字号（`24px`）与换算输入框宽度（`76px`）、利率卡片字号与间距、Nasdaq 七姐妹表格列宽比例，并将三列/两列及迷你趋势线的响应式折叠断点相应前移，避免中等宽度窗口下拥挤或横向溢出。
  - 将备忘录内部左侧列表宽度由 `280px` 调整为 `228px` 并微调视口高度计算与 `980px` 堆叠断点，给右侧正文编辑区留出充足书写空间；`≤ 860px` 窄屏下左侧小工具导航自动折成顶部横排。
- **验证**：`node --check` 检查 `core.js`、`market.js`、`memo.js` 全部通过；`tests/task-review.test.cjs` 30 项单测全部通过。
- **生效**：刷新浏览器页面即可生效。

### 涉及文件

- `index.html`、`src/js/ui/core.js`、`src/js/ui/market.js`、`src/js/ui/memo.js`、`src/styles/main.css`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.49.10] - 2026-12-09（常规工具轮次扩至 30 轮 + 优化追加轮次审批触发与兜底）

**修改者：Antigravity**

- **常规工具预算提升至 30 轮（`agent/model_loop.py`）**：
  - 将 `MAX_AGENT_STEPS` 由 `16` 调高至 `26`（保留 `DELIVERY_TOOL_ROUNDS = 4`），常规单次工具调用总预算由 20 轮提升至 **30 轮**（另加 1 轮总结与最多 1 次 1~8 轮的追加审批）。
  - 收尾阶段新增 `_delivery_reminder(remaining_rounds)`，在第 27~30 轮（及获批追加轮次期间）明确告知模型当前剩余的工具调用轮数，减少只差写成品却拖到耗尽的情况。
- **修复素材已齐但未落盘时无法弹出追加审批的问题（`agent/model_loop.py`）**：
  - 放宽 `_round_limit_reply()` 的进展门槛：在保留「连续 4 轮环境探针脚本拦截」与「仅检索空转拦截」的前提下，除 `结果展示/` 已有文件或配音/视频/Word/生图/派单等工具外，当 `过程资料/data/` 已留存数据文件，或前期已有成功的联网检索/抓取/非探针数据处理且下一步明确是交付类工具（`write_file` / `export_word_docx` / `render_remotion_video` 等）时，允许生成追加轮次审批单并保存断点。
  - 重写 `_budget_reminder()` 提示词，明确素材/过程数据就绪仅差落盘属于可追加场景，强调必须使用 `[[ROUND_EXTENSION]]` 走审批、严禁在 `error_report` 里口头索要轮次。
  - 增加收尾轮兜底 `_extract_error_extension_plan()`：若模型仍误把「工具轮次耗尽、请追加执行轮次完成落盘」写进 `error_report` 或 `approval_request`，且满足上述实质进展与非探针校验，后端自动将其转为标准追加轮次审批单并保存 `round_checkpoint`（DeepSeek 与 Gemini 循环同步生效）；真正的外部卡点/欠费等报错不受影响。
- **验证**：新增 `tests/test_round_budget.py` 6 项单测，与 `test_final_reply_guide.py`、`test_delivery_checks.py`、`test_dispatch.py` 共 43 项 Python 单测全部通过；`tests/task-review.test.cjs` 30 项 Node 单测全部通过。
- **生效**：重启本地服务 `server.py` 后生效。

### 涉及文件

- `agent/model_loop.py`、`tests/test_round_budget.py`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.49.9] - 2026-12-09（项目库下方新增「提示词库」.txt 固定管理 + 任务事项正文支持【手动输入 / 固定模板】绑定）

**修改者：Antigravity**

- **提示词库（项目库下方，`prompt_library.py` / `src/js/ui/prompt-library.js`）**：
  - 在「项目库」视图下方新增独立「提示词库」板块，右侧提供搜索、刷新、「打开文件夹」、「新建文件夹」和 **「+ 新建 .txt 提示词」** 按钮，支持新建、查看/编辑、重命名和两步确认删除。
  - **文件夹整理与拖拽放入**：支持在当前目录下创建真实本地子文件夹（最多 5 层，同步落在 `<workspaces_root>/提示词库/` 磁盘目录），支持点击进入子目录、面包屑返回与「打开文件夹」直达当前目录；支持将 `.txt` 提示词卡片拖拽到任意文件夹卡片或「返回上一级 / 根目录」面包屑上实时移动磁盘存放位置；移动或重命名后自动通过 `store.rebindPromptTemplateFile()` 更新所有已绑定任务、任务模板和任务组步骤的引用路径，后端 `get_prompt` 亦带唯一同名兜底查找；选择绑定弹窗同步支持按文件夹标签筛选。
  - 提示词以标准 UTF-8 `.txt` 文件固定保存在各账号独立的 `<workspaces_root>/提示词库/` 目录（管理员为 `workspaces/提示词库/`，其他账号按账号隔离），严格拦截路径穿越、非法字符与 Windows 保留文件名，采用临时文件原子落盘。
  - 本地服务 `server.py` 新增 `/api/prompt-library/{list,get,save,delete,open-folder,create-folder,delete-folder,move}` 接口。
- **任务「事项正文」支持【手动输入 / 固定模板】绑定（`store.js` / `task-create.js` / `task-group.js` / `task-modal.js` / `server.py`）**：
  - 在新建任务、编辑任务、编辑任务模板和编辑任务组步骤的「事项正文」下方新增 **【手动输入】** 与 **【固定模板】** 两个切换按钮：选【手动输入】沿用原有输入方式；点【固定模板】直接弹出双栏选择器（支持搜索、右侧全文预览与快捷新建 `.txt`）绑定提示词库中的 `.txt` 文件。
  - `store.js` 在任务、任务模板、任务组步骤与周期克隆中统一持久化 `noteMode`（`manual` / `template`）和 `promptTemplateFile`（兼容历史任务 `contentSignature`）。
  - 执行期实时同步：无论是网页手动发起还是后台定时派发，`server.py` 执行前均通过 `prompt_library.apply_bound_prompt_to_request()` 读取绑定 `.txt` 文件的最新正文，修改源文件后所有已绑定任务自动生效（若源文件被移除则优雅回退至任务缓存正文）。
- **减少 `run_python` 沙盒路径误报（`agent/tool_registry.py` / `agent/sandbox.py` / `agent/approval.py` / `agent/tools_basic.py`）**：
  - 在 `run_python` 工具说明中明确提示模型脚本运行时的 `cwd` 已经是当前任务沙盒根目录，读写文件直接使用 `结果展示/...`、`过程资料/...` 相对路径，不要写 `../` 或 `../../`。
  - 优化 `scan_python_code_safety(code, script_rel)`：对位于 `过程资料/code/` 等深层子目录的脚本，放行以 `__file__` 为锚点且经 `normpath` 验证严格落在沙盒内的 `../../结果展示` / `../../过程资料` 写法，同时继续严格拦截裸 `../../`、超深层级跳转（如 `../../../`）及系统敏感路径。
- **验证**：新增 `tests/test_prompt_library.py` 4 项、`tests/test_sandbox_safety.py` 3 项与 `tests/test_project_library.py` 5 项全部通过；`node --check` 检查 7 个前端 JS 文件通过；`tests/task-review.test.cjs` 新增提示词绑定持久化与移动重绑测试，30 项全部通过。
- **生效**：重启本地服务 `server.py` 并刷新浏览器页面即可生效。

### 涉及文件

- `prompt_library.py`、`server.py`
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/main.js`、`src/js/ui/prompt-library.js`、`src/js/ui/task-create.js`、`src/js/ui/task-group.js`、`src/js/ui/task-modal.js`
- `tests/test_prompt_library.py`、`tests/task-review.test.cjs`、`docs/logs/project-log.md`

---


## [v0.49.8] - 2026-12-09（新增「新闻简讯2.0」视频模板：明亮演播室多版式 + 横/竖屏开关）

**修改者：Antigravity**

- **全新 `NewsBriefing2` 模板（`remotion_studio/src/newsbrief2/`）**：保留 1.0 `NewsBriefing` 不动，共享 1.0 的 `layout.ts`、`types.ts`、`motion.ts`、`typography.tsx` 与 7 种数据图表，重构整套视觉与动效层：
  - **明亮演播室配色与去框分区**：告别近黑底与深色圆角卡片，改用通透中蓝演播室渐变（`StudioBackdrop2`）+ 实体边缘情绪色带 + 开放画布图表 + 编号竖条要点，要点随朗读进度实时高亮当前条。
  - **动态节奏升级**：新增双色斜条划过转场（`WipeCurtain2`，纯 `translate3d` 零双页挂载开销）、关键数字滚动计数（`parseRollingNumber` / `formatRollingNumber`，区间文本自动静默）、纯函数 4 版式自动调度（`selectBriefing2Layouts`：`chart-wide` / `hero-number` / `split-visual` / `quote-focus`，防相邻重复，支持可选 `story.layout` 手动覆盖），以及有插图时的**页内二段切换**（前半拍展示 Ken Burns 插图 + 大标题 + 滚动大数字，后半拍切入完整图表 + 要点，消除长段落静止感且不丢图表）。
  - **原生横屏（1920×1080）与竖屏（1080×1920）双画幅**：所有场景（开场、过场、4 种正文版式、片尾、顶栏与底栏 Lower Third 字幕）均针对 16:9 和 9:16 独立构图，保持字幕浮层独立响应 `caption` / `captionOffsetY` 调节。
- **参数调节「竖屏模式（9:16）」开关与全链路接入**：
  - 前端 `store.js` 新增 `portrait` 开关字段（标记 `template: 'NewsBriefing2'`，仅在「设置管理 → 工具设置 → 动效模板 → 新闻简讯2.0 → 默认设置」显示，1.0 面板不受影响）；`tools.js` 改为按模板独立缓存 `guide.json`，试看请求透传 `template` 参数；`index.html`、`task-create.js`、`task-modal.js`、`gemini.js` 同步新增 `briefing2`（模板(新闻简讯2.0)）选项与入口卡片。
  - 后端 `agent/tools_video.py`、`agent/tool_registry.py`、`agent_runtime.py`、`server.py` 接入 `NewsBriefing2` 白名单与中文别名、`story.layout` 校验、开启 `portrait` 自动以 `1080×1920` 渲染（1.0 仍严格拦截竖屏）、`newsbrief2/SKILL.md` 自动注入与交付校验、以及 `render_briefing_preview` 支持 2.0 与横/竖屏独立缓存。
- **验证**：
  - `remotion_studio` TypeScript 编译检查（`tsc --noEmit`）通过；`node --check` 检查全部 5 个修改的 JS 文件通过；`tests/task-review.test.cjs` 29 项全部通过。
  - `tests/test_news_briefing.py`、`tests/test_briefing_motion.py`、`tests/test_whisper_captions.py` 共 29 项 Python 单测全部通过（含 2.0 Skill/Guide/layout 校验、竖屏开关渲染与预览缓存隔离测试）。
  - 使用真实《速览泉球》数据与实拍配图通过 Remotion 实拍渲染 10 张关键帧样图（横屏 1920×1080 与竖屏 1080×1920 各 5 张，覆盖开场、过场、二段切换、宽幅图表与大数字版），逐张人工视觉核对均清晰无遮挡、无溢出。
- **生效**：重启本地服务 `server.py` 并刷新页面即可生效。

### 涉及文件

- `remotion_studio/src/newsbrief2/`（`NewsBriefing2.tsx`、`theme2.ts`、`layoutSelect.ts`、`guide.json`、`STYLE.md`、`SKILL.md` 及 `components/` 8 个组件）、`remotion_studio/src/Root.tsx`、`remotion_studio/src/newsbrief/types.ts`、`remotion_studio/src/newsbrief/theme.ts`
- `agent/tools_video.py`、`agent/tool_registry.py`、`agent_runtime.py`、`server.py`
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui/tools.js`、`src/js/ui/task-create.js`、`src/js/ui/task-modal.js`
- `tests/test_news_briefing.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.49.7] - 2026-12-09（修复 Whisper 字幕时间轴偶发漂移）

**修改者：Antigravity**

- **定位根因**：排查 12 月 9 日最新一期《速览泉球》成片时间轴（141 条字幕中有 19 条出现 0.40s～0.66s 闪现及随后 11s～18s 提前滞留），确认根因在 `whisper_runtime.py` 的 `_map_char_time()`：当某条字幕句首字符与 Whisper 转写不一致（例如原稿中文数字「五/十五/二〇二六」被转写为阿拉伯数字「5/15/2026」，或同音字错写如「业内→因为」「为境→伟竞」）而落在未匹配间隙时，原代码正序遍历 `matches` 并在首个满足 `start + size <= position` 的块即提前返回，导致时间戳直接回跳到本段音频开头附近，进而压扁上一条字幕为 0.4～0.66 秒、并把下一条字幕提前 6～12 秒拉出。同时已排除 `ffmpeg atempo` 倍速前置（15 分钟长音频 1.25x/1.4x 误差仅 1～5 毫秒）与模板 `layout.pad` 偏移问题。
- **修复实现（`whisper_runtime.py`）**：
  - 重写 `_map_char_time()`：过滤 `size == 0` 哨兵块后定位 `position` 左右**最近**的有效匹配锚点，并在前后锚点之间做单调线性插值（首块之前、末块之后亦按边界平滑插值），彻底杜绝回跳到开头。
  - 在 `captions_from_alignment()` 中将句起点下界由 `section_start` 收紧为 `last_end`，避免 Whisper 相邻片段轻微时间戳重叠造成倒退。
- **验证**：
  - 使用今日真实素材 `news07` 配音片段复现并回归：原 6 条严重漂移字幕（0.40s/0.66s 闪现 + 11.48s/18.60s 滞留）全部恢复正常（3.34s～9.17s，与 Whisper 真实语速完全吻合）。
  - 新增 `tests/test_whisper_captions.py` 3 项单元测试，与 `test_briefing_motion.py`、`test_news_briefing.py`、`test_streaming_wav.py`、`test_narration_voice.py` 共 36 项全部通过。
- **生效**：重启本地服务 `server.py` 后，重新运行「分段配音时间轴 / 音频转写」生成时间轴即可生效（已有旧时间轴文件需重新生成）。

### 涉及文件

- `whisper_runtime.py`、`tests/test_whisper_captions.py`、`docs/logs/project-log.md`

---


## [v0.49.6] - 2026-12-09（项目库同步：新建并存入项目 + 任务组按任务卡分子文件夹归档）

**修改者：Antigravity**

- **同步弹窗「+ 新建并存入项目」与默认全阶段**：将「同步到项目库」弹窗左下角的 `+ 关联其他文件夹` 改为 `+ 新建并存入项目`（打开新建项目模式），任务组打开同步弹窗时「同步范围」默认选中「全阶段交付」。选择父文件夹地址并填写「项目名称」后，会在父文件夹下以「项目名称」新建同名子文件夹并自动选中用于本次归档；同步明确提示「打开已有文件夹」模式下的名称仅用于工作台展示、不新建或重命名磁盘文件夹。
- **任务组按任务卡名称分子文件夹归档**：`store.js` 的 `getProjectDelivery()` 透传 `isGroup` 标记，`project_library.py` 对任务组归档按 `<项目目录>/<YYYY-MM-DD>/<任务卡名称>/<文件名>` 存放（仅最终交付与全阶段交付均保持一致，重复同步自动跳过相同文件，单任务保持 `<项目目录>/<YYYY-MM-DD>/<文件名>`），同步失败中断时递归清理本次新建的空目录，不留残余。
- **「一键清空任务产出」与「占用空间」放大并覆盖「历史任务」**：放大「已删除」右上角两枚按钮尺寸（高度 34px、字号 13px、左右留白 14px），并为「历史任务」右上角配上同款「一键清空任务产出（预计释放xxxM/G空间）」与「占用空间」按钮；后端 `server.py` / `store_ops.py` / `store_ops.cjs` 与 `store.js` 同步支持 `archived` 板块的空间统计与两步确认清空产出（保留任务卡，不影响其他板块）。
- **验证**：`tests/test_project_library.py` 5 项、`tests/test_deleted_outputs.py` 含新增历史任务空间统计与清空测试全部通过；`runtime/node/node.exe --check` 检查 `store.js` / `core.js` / `board.js` / `project-library.js` 语法通过，`tests/task-review.test.cjs` 29 项全部通过。
- **生效**：需重启本地服务 `server.py` 并刷新浏览器页面。

### 涉及文件

- `project_library.py`、`src/js/store.js`、`src/js/ui/project-library.js`、`index.html`
- `tests/test_project_library.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.49.5] - 2026-12-09（任务产出占用空间明细）

**修改者：Codex**

- 「已完成」与「已删除」右上角加入「占用空间」，通过正方形卡片显示名称、完成或删除时间、紧急程度和占用空间。按磁盘占用从大到小排列，覆盖整个板块。
- 服务端复用产出目录归属校验，读取文件的磁盘分配量，合计任务组各步骤与历次执行目录。同一任务内的硬链接只统计一次，部分文件无法测量时标出统计状态。
- 验证：浏览器在测试实例核对两个板块的日期和占用字段，已完成的「最近 5 条」视图仍能在弹窗中看到全部 12 条。测试视口下每行 8 张卡，卡片为 141 × 141 像素。Python 133 项、Node 29 项通过。

---


## [v0.49.4] - 2026-12-09（已删除任务可一键清空产出）

**修改者：Codex**

- 「已删除」顶部新增紫底白字的「一键清空任务产出」按钮，保留天数提示移到按钮左侧。两步确认后清理保留期内所有已删除任务的产出，保留任务卡和执行记录。
- 服务端按确认时的任务和删除时间复核范围，清理成功的文件与产出索引同步更新，失败的目录保留对应记录供重试。
- 验证：浏览器核对按钮位置、两步确认和取消。临时实例验证未经确认的请求被拒绝，确认后产出目录删除、任务卡仍在。Python 131 项、Node 29 项全部通过。

---


## [v0.49.3] - 2026-12-09（视频模板渲染提速：倍速前置 + 并发度调优）

**修改者：Antigravity**

- **模板渲染倍速前置（`agent/tools_video.py`）**：`NewsBriefing` / `NewsFlash` 模板模式及设置页试看预览在倍速非 1.0x（默认 1.25x）时，改为渲染前先用 ffmpeg 只对配音音频做 `atempo` 变速（`_apply_audio_speed`，输出标准 WAV，耗时约 1 秒），并通过 `_scale_template_props_for_speed()` 按 `1 / speed` 同步缩放 `narrationTiming`、`captions`、`totalDurationSec`、分段 `durationSec` 与 `NewsBriefing` 动效参数（`pace`/`exitSec`/`openingMinSec`/`closingMinSec`/`interstitialMaxSec`），由 Remotion 直接一步渲染成片帧数，省去约 20% 的帧渲染与全片 MP4 二次重编码；自由 TSX 模式（`mode=freeform`）继续保留后置 `_apply_video_speed()` 兜底，帧率保持 30fps 不变。
- **渲染并发度调优（`agent/tools_video.py`）**：新增 `_resolve_remotion_concurrency()` 并在 `_build_remotion_render_cmd()` 中显式传入 `--concurrency=<N>`，默认按 CPU 核心数的 75% 计算（范围 `2～12`，12 核机取 `9`，高于 Remotion 默认 50%），支持通过环境变量 `WORKBENCH_REMOTION_CONCURRENCY` 覆盖。
- **验证**：更新并新增 `tests/test_briefing_motion.py` 单元测试，运行 `tests/test_briefing_motion.py`、`tests/test_render_timeout.py`、`tests/test_news_briefing.py` 共 26 项全部通过；本机端到端渲染 20 秒配音 + 3 条新闻 1.25x 模板视频（30fps、`h264_nvenc`、`--concurrency=9`）总耗时 14.70 秒，成片时长 16.68 秒且音画流与 30fps 完整正常。
- **生效**：重启本地服务即可生效。

### 涉及文件

- `agent/tools_video.py`、`tests/test_briefing_motion.py`、`docs/logs/project-log.md`

---


## [v0.49.2] - 2026-12-09（新增「项目内置字体库」工具与工具设置「查看字体」入口）

**修改者：Antigravity**

- **项目内置字体目录 `fonts/`**：从本机复制 10 款常用中英文字体至项目 `fonts/` 目录（微软雅黑常规/粗体、黑体、宋体、楷体、思源黑体/宋体可变字重、Arial 常规/粗体、Consolas），并在 `.gitignore` 排除二进制字体文件、保留 `fonts/README.md`。用户后续可直接将自定义 `.ttf` / `.otf` / `.ttc` 字体拖入该目录。
- **新增 AI 员工工具 `get_project_fonts`**（`agent/tools_fonts.py`）：全员可用，支持无参列出可用字体清单，或按文件名/中文别名/`all` 一键复制到当前任务沙盒 `过程资料/fonts/` 并返回沙盒相对路径（同大小自动复用、拦截路径越界）；同时在 `run_python` 工具说明中引导模型优先调用 `get_project_fonts`，避免扫描 `C:\Windows\Fonts` 触发沙盒外审批。
- **本地服务与工具设置界面**：`server.py` 新增 `GET /api/agent/fonts`（免登录读取清单）与 `POST /api/agent/fonts/open-folder`（在资源管理器打开 `fonts/`）；「设置管理 → 工具设置」新增「🔤 项目内置字体库」卡片及「查看字体」弹窗，支持搜索字体、打开字体文件夹和实时刷新。
- **验证**：新增 `tests/test_project_fonts.py` 4 项单元测试全部通过（含别名匹配、复用、防越界与真实 `fonts/` 复制）；`py_compile` 检查修改的 Python 文件通过；`node --check` 检查 `tools.js`/`core.js` 及 `tests/task-review.test.cjs` 29 项全部通过。
- **生效**：重启本地服务并刷新页面即可生效。

### 涉及文件

- `fonts/README.md`、`.gitignore`
- `agent/tools_fonts.py`、`agent/tool_registry.py`、`agent_runtime.py`、`server.py`
- `index.html`、`src/js/ui/core.js`、`src/js/ui/tools.js`、`src/styles/main.css`
- `tests/test_project_fonts.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.49.1] - 2026-12-09（本地服务随工作台窗口开关）

**修改者：Claude**

- **随窗口开关**：用桌面「工作台」快捷方式启动时，启动脚本带 `WORKBENCH_EXIT_WITH_APP=1` 启动服务。页面加载 `src/js/app-presence.js`，每 10 秒报在线（`/api/client/ping`），关闭时用 `sendBeacon` 报离开（`/api/client/bye`）；`app_lifecycle.py` 发现页面都关了（离开 10 秒内没有新页面，或 3 分钟没报在线）就停止服务，并结束服务启动的子进程（渲染、生图脚本等），免得关窗后还在后台占资源。还没有窗口连上来的头 90 秒不退。
- **关窗口提示**：在线上报的返回带 `activeJobs`；随窗口开关模式下有任务在跑时，关窗口会弹浏览器自带的「离开此网站？」确认框（浏览器不允许网页改这个框的文字），确认离开后服务停止、任务中断，下次启动标成「服务重启中断」。派发任务成功后立即刷新一次任务数。
- **不受影响**：`start.bat`、开机自启（`/server`）启动的服务不带该变量，照旧一直运行；`/api/health` 增加 `exitWithApp`、`openWindows`。
- **验证**：`tests/test_app_lifecycle.py` 11 项（启动等待、多窗口、刷新、超时、关窗即停、接口免登录）；端到端用临时目录 + 空数据的独立服务（8797 端口）+ 无界面 Edge：有任务时关页面弹出确认框、选「留下」页面不关，确认离开后服务 13 秒内自行退出，模拟的渲染子进程被结束；Python 122 项、Node 29 项通过。
- **生效**：重启本地服务（停止服务后双击桌面「工作台」）并刷新页面。

### 涉及文件

- `app_lifecycle.py`、`src/js/app-presence.js`、`server.py`、`src/js/gemini.js`、`index.html`
- `tools/make_launchers.py`、`launcher/启动工作台.vbs`、`launcher/开机自动启动服务.vbs`
- `tests/test_app_lifecycle.py`、`README.md`、`docs/rules/development-rules.md`

---


## [v0.49.0] - 2026-12-09（可安装成桌面应用：独立窗口、任务栏图标、后台服务）

**修改者：Claude**

- **可安装**：新增 `manifest.json`（应用名「工作台」、独立窗口、主题色）和应用图标 `icons/`（与 favicon 同一设计，`tools/make_app_icons.py` 生成）；`index.html` 引用清单并注册 `sw.js`。Edge「应用 → 将此站点作为应用安装」后，任务栏和开始菜单有独立的「工作台」图标。
- **服务未启动说明页**：`sw.js` 只接管页面导航，本地服务连不上时显示 `offline.html`（「工作台服务还没启动」+ 启动方法），每 3 秒探测，服务起来自动回到工作台；接口、文件、脚本请求不拦截、不缓存。
- **启动脚本** `launcher/`（`tools/make_launchers.py` 生成）：
  - `启动工作台.vbs`：服务没开就在后台启动（不弹黑窗口，输出写 `workspaces/.runtime/server.log`），再打开已安装的应用；没安装时用 Edge 应用模式。带 `/server` 只启动服务。
  - `停止工作台服务.vbs`：先读 `/api/health` 新增的 `activeJobs`（所有账号排队、执行、取消中的后台任务数）提示会不会打断任务，确认后结束占用 8765 端口的 Python 进程。
  - `创建桌面快捷方式.vbs`、`开机自动启动服务.vbs`（再运行一次取消）。
- **验证**：无界面 Edge 检查可安装性无错误、Service Worker 生效、接口照常 200；临时静态服务模拟停服，导航显示说明页、图标正常，服务恢复后自动回到首页；四个启动脚本编译通过，`activeJobs` 解析测试通过；Python、Node 测试通过。
- **生效**：刷新页面即可安装；`activeJobs` 需重启本地服务后才有（旧服务下停止脚本会给通用提示）。

### 涉及文件

- `manifest.json`、`sw.js`、`offline.html`、`icons/`、`launcher/`、`tools/make_app_icons.py`、`tools/make_launchers.py`
- `index.html`、`server.py`、`README.md`、`docs/rules/development-rules.md`

---


## [v0.48.5] - 2026-12-09（新闻简报「字体与字幕」新增字幕位置滑块 & 设置管理改名「工具设置」）

**修改者：Antigravity**

- **设置管理「工具查看」重命名为「工具设置」**：同步更新左侧导航、面板标题、工具描述及开发文档中的对应入口文案。
- **新闻简报「字体大小」页签重命名为「字体与字幕」**：更新模板弹窗页签按钮、说明文案与风格规范。
- **新增「字幕位置」上下偏移滑块（`captionOffsetY`）**：放在「字体与字幕」页签的「字幕」下方，默认 `0px`（保持原底边距 `LAYOUT.captionBottom = 34px`），范围 `-24px`～`+200px`、步进 `2px`（正数上移、负数下移，界面展示带正负号）。贯通 `store.js`（`BRIEFING_TYPE_FIELDS`）、`agent/tools_video.py`（`BRIEFING_TYPE_KEYS` 与试看缓存键）、`remotion_studio/src/newsbrief/theme.ts`（`TYPE` / `TYPE_RANGES`）与 `CaptionBar.tsx`（`bottom: LAYOUT.captionBottom + TYPE.captionOffsetY`）。
- **验证**：Node 语法检查与 29 项单元测试（含 `captionOffsetY` 默认值/步进/夹逼及 `store.js` 与 `theme.ts` 一致性校验）、`tests/test_briefing_motion.py` 16 项测试（含 `captionOffsetY` 透传、负值与试看缓存分键）、Remotion `tsc --noEmit` 全部通过；完整 Python 测试除沙盒禁用的 2 项本地 HTTP 回环用例外其余 108 项全部通过。
- **生效**：重启本地服务（重新双击 `start.bat`）并刷新页面即可生效。

### 涉及文件

- `remotion_studio/src/newsbrief/theme.ts`
- `remotion_studio/src/newsbrief/components/CaptionBar.tsx`
- `remotion_studio/src/newsbrief/types.ts`
- `remotion_studio/src/newsbrief/STYLE.md`
- `agent/tools_video.py`
- `agent/tool_registry.py`
- `src/js/store.js`
- `src/js/ui/tools.js`
- `index.html`
- `tests/task-review.test.cjs`
- `tests/test_briefing_motion.py`
- `docs/rules/development-rules.md`
- `docs/logs/project-log.md`

---


## [v0.48.4] - 2026-12-09（长视频渲染超时按配音时长放宽）

**修改者：Claude**

- 原因：正式渲染固定 480 秒超时。本机渲染约是视频时长的 0.8 倍，13:07 那条 9 分 42 秒的科技视频，渲染工具总耗时 564 秒（Remotion 约 480 秒 + 倍速约 80 秒），已经贴着上限；稿子再长一成多、截图质量 95 再慢 4%，就会超时报错。
- 修改：`agent/tools_video.py` 新增 `remotion_render_timeout(audio_sec)`，正式渲染超时 = max(480, 配音时长 × 2.5 + 240) 秒（11 分钟配音约 31 分钟上限），超时报错里的秒数同步；设置页试看仍是 480 秒。
- 验证：新增 `tests/test_render_timeout.py`；Python 112 项通过。
- 生效：需要重启本地服务。

### 涉及文件

- `agent/tools_video.py`、`tests/test_render_timeout.py`

---


## [v0.48.3] - 2026-12-09（视频截图质量提到 95，画面不再发糊）

**修改者：Claude**

- 原因：Remotion 渲染时先把每一帧截成 JPEG 再编码，质量用的是默认 80，文字边缘和彩色细线会起毛边，成片看着发糊。
- 修改：`remotion.config.ts` 设 `Config.setJpegQuality(95)`，正式渲染和设置页试看都生效。
- 验证：同一帧放大对比，95 的文字边缘基本和无损 PNG 一致；15 秒片段渲染 15.4 秒 → 16.0 秒（慢约 4%），文件反而小约 12%；不带参数渲染的输出与显式传 95 逐字节一致，确认配置生效。

### 涉及文件

- `remotion_studio/remotion.config.ts`

---


## [v0.48.2] - 2026-12-09（插图路径不对时不再整片渲染失败）

**修改者：Claude**

- 新闻简报模板只认渲染工具放进渲染目录的插图（`_render_images/…`）。其他写法（例如本地服务还没重启、渲染工具没处理，`image` 原样是 `news01.png`）一律当作没有插图，过场页只放序号和标题，不再因为找不到图片让整条视频渲染失败。
- 验证：TypeScript 检查通过；按「有时间轴 + 字幕 + 未处理的 image」渲染截图，过场页在标题句读完后切正文，未处理的图片被忽略。

### 涉及文件

- `remotion_studio/src/newsbrief/NewsBriefing.tsx`

---


## [v0.48.1] - 2026-12-09（模板不再记录「素材要求」）

**修改者：Claude**

- 去掉模板的「素材要求」：存模板时不再把手动挂过的文件记成「这一步需要一份 X 类文件」，执行任务组时也不再因此停下提示「需要重新绑定素材」；任务组编辑器里的素材提示和列表上的「待绑定」一并去掉。旧模板和旧任务组里留下的要求，读取时直接丢弃。
- 数据：负责人账号三个模板组（每日科技新闻、泉球经济速览、口播稿-字幕音频-动效视频）里留下的「今日经济新闻20261205.docx」要求已清除，其他内容不变。
- 验证：Node 测试改为核对「存模板不记要求、旧要求不拦执行」，Node 27 项、Python 99 项通过；浏览器里用 Test 账号打开新建任务组和添加步骤，无报错。
- 生效：刷新页面即可。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-group.js`、`src/js/ui/task-create.js`、`src/js/ui/core.js`、`index.html`
- `tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---


## [v0.48.0] - 2026-12-09（新闻简报加新闻过场页和插图，「默认设置」改为设置页）

**修改者：Claude**

- 每条新闻正文前先放一页过场：上面是序号和两行标题，下面是这条新闻的插图（缓慢推近，右下角标「AI 生成示意图」）；没有插图时序号和标题居中放大。有字幕时停到这条新闻第一句读完（最短 1.5 秒，最长按设置），没字幕时按设置停；不超过这段的 1/3。同一条新闻拆成两段时只放一次。
- 工具查看 → 新闻简报的「默认设置」不再显示示例参数文件，改成设置页：新闻过场页、过场页放插图、过场最长停留（默认 3.5 秒）、插图标注 AI 生成。与「动画与音效」存在同一份设置里，「恢复默认」只恢复当前页的几项。新闻快讯（旧版）的「默认设置」不变。
- 每条新闻可填 `image`（引用素材里的图片文件名或路径，如 `news01.png`）。渲染工具先认本轮挂载的引用图片，再认沙盒路径和引用产出；找不到时报错并列出可用图片。渲染前复制到 `remotion_studio/public/_render_images/`，渲染完删除。过场或插图关掉时忽略 `image`。
- `SKILL.md` 写明 `image` 的填法和过场页规则，`guide.json` 组件库加「过场页 StoryIntro」。
- 验证：TypeScript 检查通过；Python 96 项、Node 27 项通过（新增：过场设置类型过滤、按文件名找挂载图片、找不到时列出可用图片、关掉开关时去掉 image）。用科技示例渲染了有插图、无插图的过场页和正文页截图。浏览器里用 Test 账号打开「默认设置」和「动画与音效」，两页各自只显示自己的项。**未用真实任务组跑完整流程。**
- 生效：前端刷新页面；后台需要重启本地服务。

### 涉及文件

- `remotion_studio/src/newsbrief/components/StoryIntro.tsx`（新增）、`NewsBriefing.tsx`、`layout.ts`、`theme.ts`、`types.ts`、`SKILL.md`、`guide.json`
- `agent/tools_video.py`、`src/js/store.js`、`src/js/ui/tools.js`、`index.html`、`.gitignore`
- `tests/test_briefing_motion.py`、`docs/rules/development-rules.md`

---


## [v0.47.16] - 2026-12-09（Remotion 渲染与成片倍速接入全链路 GPU 显卡加速，自动回退 CPU）

**修改者：Antigravity**

- **自动探测本机硬件编码器**（`agent/tools_video.py`）：新增 `_detect_gpu_encoder()`（按 `ffmpeg` 路径缓存结果，优先探测 `h264_nvenc` / `h264_qsv` / `h264_amf`，macOS 探测 `h264_videotoolbox`；支持环境变量 `WORKBENCH_VIDEO_GPU=off` 关闭）。本机实测 NVIDIA `h264_nvenc` 可用且 Remotion 内置 `avcodec-61.dll` 已编入 `h264_nvenc`。
- **Remotion 渲染阶段显卡加速**：新增 `_build_remotion_render_cmd()`，检测到 GPU 时启用 Windows `--gl=angle`（避免 Chromium 走纯 CPU SwiftShader 软渲染）；在 NVIDIA NVENC / VideoToolbox 下启用 `--hardware-acceleration=if-possible` 并以 `--video-bitrate=12M`（试看 `6M`）替代 `--crf`（规避 Remotion 4.x 传入 `--crf` 时静默禁用硬件编码的限制）；如 GPU 渲染失败自动无感回退 CPU 软渲染。
- **成片倍速后处理显卡加速**：`_apply_video_speed()` 优先使用探测到的硬件编码器（NVENC 采用 `-preset p4 -rc vbr -cq 18 -b:v 0`），编码失败时自动回退 CPU `libx264`。
- **执行轨迹提示**：`render_remotion_video` 返回 `hardwareAcceleration` 字段并在 `agent/tool_registry.py` 摘要中显示 `GPU h264_nvenc` 等加速状态。
- **验证**：`tests/test_briefing_motion.py`（16 项，含 GPU 命令校验、Remotion 与倍速失败回退 CPU 及本机真实 NVENC 1080p 倍速实测）与 `tests/test_news_briefing.py`（6 项）共 22 / 22 项全部通过。
- **生效**：需重启本地服务（重新双击 `start.bat`）后生效。

### 涉及文件

- `agent/tools_video.py`、`agent/tool_registry.py`、`tests/test_briefing_motion.py`、`docs/logs/project-log.md`

---


## [v0.47.15] - 2026-12-09（任务组每步完成后右侧新增「📂 查看本步结果」直开对应文件夹）

**修改者：Antigravity**

- **统一解析任务组已完成步骤产出目录**（`src/js/store.js`）：新增 `getGroupStepFolder(task, stepId)`，可按指定步骤 ID 或默认取本轮最近完成步骤，优先读取步骤交付快照并回退匹配 `executionLogs`，返回 `workspaceDir`、`folderName` 与 `hasShowcase`。
- **补齐任务组「📂 查看本步结果」右侧按钮**（`src/js/ui/board.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-group.js`、`src/js/ui/task-history.js`、`src/styles/main.css`、`index.html`）：
  - 看板「进行中」任务组卡片完成一步等待下一步时，右侧按钮栏紧邻「▶️ 下一步」新增「📂 查看本步结果」，点击直接打开该步产出目录（优先进入 `结果展示/`，无成品文件时兜底打开该步执行根目录），宽屏同步放宽右栏至 `340px` 保持单行展示；
  - 任务详情「任务信息」顶部操作栏（待继续状态）、「修改任务组」与「编辑任务组」步骤行右侧，以及「历程」页签已交付步骤行右侧，均同步提供「📂 查看本步结果」按钮；刷新 `index.html` 静态资源版本号（`?v=04815`）。
- **验证**：修改的 5 个前端 JS 文件 `node --check` 全部通过；`tests/task-review.test.cjs` 新增 `getGroupStepFolder` 单元测试，29 / 29 项全部通过。
- **生效**：纯前端改动，直接刷新浏览器页面（`Ctrl+F5`）即可生效。

### 涉及文件

- `src/js/store.js`、`src/js/ui/board.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-group.js`、`src/js/ui/task-history.js`、`src/styles/main.css`、`index.html`
- `tests/task-review.test.cjs`、`docs/logs/project-log.md`

---


## [v0.47.14] - 2026-12-09（「信息搜集与调研」升级为内置任务类别，北京时间严格自然日规则精准挂载至该类别）

**修改者：Antigravity**

- **内置「信息搜集与调研」任务类别**（`src/js/store.js`、`index.html`）：将该类别加入 `BUILTIN_CATEGORIES` 与初始种子类别（不可删除，显示「内置」标识）；升级 `ensureBuiltinCategories()` 同时按 `id` 和 `name` 匹配，用户此前手动创建的同名类别自动原地升级为内置，保留原 ID 与已有任务关联且不重复新建；刷新 `index.html` 中 `store.js` 版本号。
- **时间规则精准按类别挂载**（`agent/execution.py`、`agent_runtime.py`、`agent/channel_agy.py`）：新增 `is_info_research_category()` 与 `format_info_research_time_guide()`，仅当任务属于「信息搜集与调研」类别时，向常规工具循环与 Antigravity CLI 注入北京时间（UTC+8）严格自然日检索与防旧报道规范；其他类别任务仅保留精简的当前北京时间基准，不混入调研/新闻规则；具体稿件的文末事件时间与复盘标注交给任务卡片提示词按需编写。
- **验证**：`tests/test_web_search_time.py` 9 / 9 通过（覆盖按类别精准挂载与非调研类别隔离）、`tests/task-review.test.cjs` 28 / 28 通过（覆盖新账号内置与已有同名类别原地升级不重复）、`node --check src/js/store.js` 语法检查通过。
- **生效**：需重启本地服务（重新双击 `start.bat`）并刷新浏览器页面（`Ctrl+F5`）生效。

### 涉及文件

- `src/js/store.js`、`index.html`、`agent/execution.py`、`agent_runtime.py`、`agent/channel_agy.py`
- `tests/test_web_search_time.py`、`tests/task-review.test.cjs`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.47.13] - 2026-12-09（新闻原稿提示词增加文末「事件实际发生时间」标注与今日复盘说明）

**修改者：Antigravity**

- **细化新闻原始稿件时间标注规范**（`agent/execution.py`、`docs/rules/agent-execution-standards.md`）：
  - 在 `format_beijing_time_guide()` 中补充要求：仅针对新闻原始稿件（不改动口播稿 / 配音稿正文），正文可不写时间，但须在文末说明中逐条注明每条新闻对应的**事件实际发生时间**（北京时间，严禁写成抓取时间；未写具体时刻时注明一手报道首发时间）。
  - 明确允许采纳「今日发布文章复盘此前事件」的内容，但须在文末说明中写清「今日报道复盘此前事件」并分别注明文章发布时间与事件实际发生时间，便于负责人人工核验。
- **验证**：`tests/test_web_search_time.py` 8 / 8 项测试通过。
- **生效**：需重启本地服务（重新双击 `start.bat`）生效。

### 涉及文件

- `agent/execution.py`、`tests/test_web_search_time.py`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.47.12] - 2026-12-09（锁定北京时间 UTC+8 严格自然日口径，升级 web_search 过滤昨日旧闻）

**修改者：Antigravity**

- **统一北京时间与严格自然日基准**（`agent/execution.py`、`agent_runtime.py`、`agent/channel_agy.py`）：新增 `BEIJING_TZ`、`beijing_now()`、`beijing_time_context()` 与 `format_beijing_time_guide()`，不受本机操作系统时区影响，统一锁定北京时间（UTC+8）；在常规工具循环与 Antigravity CLI 提示词中明确定义「今日」为北京时间自然日 `YYYY-MM-DD 00:00:00` 至今，严禁将昨日及更早新闻凑入今日新闻。
- **升级 `web_search` 时效过滤与发布时间回传**（`agent/tools_basic.py`、`agent/tool_registry.py`）：
  - 新增 `freshness`（`any` / `today` / `day` / `week` / `month`）与 `news` 参数；关键词包含「今日 / 今天 / 当天 / 本日」且未指定 `freshness` 时自动按 `today` 处理。
  - `freshness="today"` 或 `news=true` 时优先检索 Bing News RSS（自动解包跳转链接并保留媒体来源），解析 `<pubDate>` 统一换算为北京时间（`publishedAt`、`publishedDate`、`isTodayBeijing`），严格剔除非北京时间今日的条目并回报 `filteredOutCount`；兜底引擎未提供发布时间时显式标记 `dateVerified: false`，提示先用 `fetch_url` 核验原文日期。
- **验证**：新增 `tests/test_web_search_time.py` 8 项测试全部通过（覆盖东九区跨日锁定北京时间、UTC/东九区 `pubDate` 边界换算与过滤、全昨日结果返回空列表不漏放、「今日」关键词自动启用严格模式、无日期兜底标记以及运行时/CLI 提示词注入）；Python 全量非网络测试通过，Node 测试 27 / 27 通过。
- **生效**：改动涉及本地服务后端工具与提示词组装，需重启本地服务（重新双击 `start.bat`）生效。

### 涉及文件

- `agent/execution.py`、`agent/tools_basic.py`、`agent/tool_registry.py`、`agent_runtime.py`、`agent/channel_agy.py`
- `tests/test_web_search_time.py`（新增）、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.47.11] - 2026-12-09（任务表单将「动效模式」移至「任务类别」下方）

**修改者：Antigravity**

- **表单布局调整**（`index.html`）：在新建/编辑任务组步骤弹窗（`#createTaskModal`）与任务详情「修改任务」页签（`#taskPanelEdit`）中，将「动效模式」下拉行移至「任务类别」正下方（「交付要求」上方），与所选任务类别联动展示更直观。
- **验证**：核对 `index.html` 中两组表单元素顺序与 ID 不变。
- **生效**：纯前端 HTML 改动，直接刷新浏览器页面（`Ctrl+F5`）即可生效。

### 涉及文件

- `index.html`、`docs/logs/project-log.md`

---


## [v0.47.10] - 2026-12-09（任务表单将「推理强度」移至「指派角色」下方）

**修改者：Antigravity**

- **表单布局调整**（`index.html`）：在任务详情「修改任务」页签（`#taskPanelEdit`）及新建/编辑任务组步骤弹窗（`#createTaskModal`）中，将「推理强度」下拉框从「任务类别」下方移入 `.assign-panel`，紧跟「指派角色」下方，使选人后再选对应模型推理档位的操作顺序更顺畅。
- **验证**：核对 `index.html` 中两组表单 DOM 结构及全部元素 ID 与事件绑定无改动，Node 业务测试 27 / 27 通过。
- **生效**：纯前端 HTML 改动，直接刷新浏览器页面（`Ctrl+F5`）即可生效。

### 涉及文件

- `index.html`、`docs/logs/project-log.md`

---


## [v0.47.9] - 2026-12-09（修复媒体时长漏判、CLI 联网核验、生图缓存与计费账本，整理日志版本并补充 README）

**修改者：Antigravity**

- **修复媒体最短时长验收漏判**（`agent/delivery.py`）：任务卡约定 `minDurationSec` 时，若媒体时长无法读取（返回 `None` 或非有限值），不再计入合格数量，并在报错中单独列出「无法读取时长的」文件。
- **移除 Antigravity CLI 联网查证盲目跳过并接入流式轨迹解析**（`agent/channel_agy.py`、`agent/delivery.py`）：勾选「必须联网查证」时，CLI 渠道改用 `--output-format stream-json`（不支持时兼容回退 `json`）解析内部联网搜索/网页抓取调用结果并写入 `tool_steps`；`contract_problems()` 移除 `not cli_run` 豁免，未检测到成功联网记录时一律拦截。
- **修复生图缓存按文件名误复用旧图**（`agent/tools_image.py`、`agent/tool_registry.py`）：移除忽略 Prompt 的 `(model, path)` 路径兜底索引，严格按 `(model, prompt, size, negative_prompt, seed, prompt_extend)` 哈希复用（同步为兜底模型记录 `fallbackCacheKey` 保证同词续跑不重画），修改 Prompt 后同模型同文件名将重新生成。
- **精确记录 API 已扣费但下载失败的生图支出**（`dashscope_image.py`、`agent/tools_image.py`、`agent/channel_image.py`）：新增 `ImageDownloadError` 标识云端已生成计费后的下载/落盘失败；批量生图与原生生图账本 `image_gen_ledger.json` 均计入 `billedCount` 与 `billedFailedCount`（且不入缓存、主模型已扣费后不再自动触发次优先模型二次扣费），并即使本批无成功落盘也会持久化账本。
- **版本日志去重与根目录入口补全**（`docs/logs/project-log.md`、`README.md`）：梳理并重编此前撞号的 `v0.47.1`～`v0.47.4`（统一顺延为 `v0.47.1`～`v0.47.8`）及历史重复版本号（`v0.39.8.1`、`v0.27.4.1`），并在根目录新增 `README.md`；同步更新 `docs/rules/development-rules.md` 与 `docs/rules/agent-execution-standards.md`。
- **验证**：`tests/test_delivery_checks.py`（19 项）与 `tests/test_image_generation.py`（12 项）共 31 项全通过（覆盖无法读取时长拦截、Antigravity CLI `stream-json` 联网追踪与无记录拦截、改 Prompt 不误复用旧图、API 已扣费但下载失败准确记账且不二次兜底扣费）；其余 Python 单元测试 94 / 94 通过（`test_accounts.HttpTests` 2 项受沙盒本机套接字限制未在沙盒内连接）；Node 测试 27 / 27 通过；`docs/logs/project-log.md` 全部 217 个版本条目零重复。
- **生效**：改动涉及本地服务后端执行与交付校验，需重启本地服务（重新双击 `start.bat`）生效。

### 涉及文件

- `agent/delivery.py`、`agent/channel_agy.py`、`dashscope_image.py`、`agent/tools_image.py`、`agent/channel_image.py`、`agent/tool_registry.py`
- `tests/test_delivery_checks.py`、`tests/test_image_generation.py`
- `README.md`（新增）、`docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---


## [v0.47.8] - 2026-12-09（项目库精简为一行 10 列极简小卡片，点击直开本地文件夹）

**修改者：Antigravity**

- **高密度紧凑卡片网格**：将项目库卡片网格由宽屏 5 列大卡片调整为 **宽屏 10 列紧凑小卡片**（容器收窄依次适配 8 / 6 / 4 / 2 列，间距 `10px`）。
- **极简卡片信息与直达交互**：每张卡片仅保留 **文件夹图标、名称、位置、N 个文件** 四项信息，去掉多余的目录数/体积/更新时间/底部操作栏与二级项目详情页（同时移除 `index.html`、`core.js`、`project-library.js`、`main.css` 中未再使用的二级详情页代码）；点击卡片直接调起系统文件资源管理器打开对应本地目录。右上角保留悬停才显现的极简 `×` 二次确认移除入口，避免静态视觉干扰。
- **同步文档**：更新 `docs/rules/development-rules.md` 与 `docs/logs/project-log.md`，并刷新 `index.html` 的静态资源版本号（`?v=04740`）。
- **验证**：`node --check` 检查 `src/js/ui/project-library.js` 与 `src/js/ui/core.js` 语法通过；`tests/task-review.test.cjs` 全部通过；`tests/test_project_library.py` 全部通过。
- **生效**：纯前端界面改动，直接刷新浏览器页面（`Ctrl+F5`）即可生效。

### 涉及文件

- `index.html`、`src/js/ui/core.js`、`src/js/ui/project-library.js`、`src/styles/main.css`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.7] - 2026-12-09（新闻简报开场要点标签改为均衡分排）

**修改者：Antigravity**

- **问题**：`NewsBriefing` 开场页（`OpeningScene.tsx`）此前仅用单容器 `flex-wrap: wrap`（`maxWidth: 1400`）自由折行，没有显式分排逻辑；10 条新闻要点在 1400px 宽度下会先塞满 8 个、剩余 2 个掉到第二行，形成不平衡的「上 8 下 2」。
- **修改**：在 `remotion_studio/src/newsbrief/components/OpeningScene.tsx` 新增 `splitOpeningTopicRows()` 均衡拆排并按排居中渲染：
  - 1～5 条单排居中；
  - 6～12 条均分为上下两排（6→3+3、7→4+3、8→4+4、9→5+4、10→5+5、11→6+5、12→6+6）；
  - 超过 12 条按每排最多 6 条均分；序号和逐个亮起动画顺序仍保持 01→N。
- **同步文档**：更新 `remotion_studio/src/newsbrief/STYLE.md` 与 `docs/rules/development-rules.md`。
- **验证**：`remotion_studio` TypeScript 编译检查（`tsc --noEmit`）零错误；`tests/test_news_briefing.py` 与 `tests/test_briefing_motion.py` 共 17 项测试全部通过；使用真实 `remotion still` 渲染 10 条科技新闻开场帧核对，确认为对称 5+5 两排居中展示。
- **生效**：下次渲染新闻简报视频（或点击「生成试看」）即直接生效，无需重启本地服务。

### 涉及文件

- `remotion_studio/src/newsbrief/components/OpeningScene.tsx`、`remotion_studio/src/newsbrief/STYLE.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.6] - 2026-12-09（新闻简报 HubChart 重构为左右对称 HTML 节点布局）

**修改者：Antigravity**

- **问题**：`NewsBriefing` 的中心辐射图（`HubChart.tsx`）此前用 SVG `<rect>` + `<text>` 绘制单行节点胶囊，并直接按 `label.length`（把英文字母和空格都当作全角汉字）反推字号，导致中英混排节点（如「有效 Roth 猜想」「有效 Mordell 猜想」「Dedekind 新证明」）被压成 11～14px 小字，同图内节点字号大小悬殊。
- **修复**：按方案 A 重构 `remotion_studio/src/newsbrief/charts/HubChart.tsx` 为「底层 SVG 曲线虚线 + 上层左右对称 HTML 节点卡片与中心圆」：
  - 节点按 3～6 个均匀分列左右两栏，底层 SVG 使用三次贝塞尔局部截断（De Casteljau）平滑生长虚线，节点内侧以 HTML 圆点对齐衔接，不随容器高宽比拉伸变形。
  - 所有节点统一大字号（默认 `21px`，按「图表文字」百分比联动缩放；极长短语自动微调至 `19px`），交给浏览器按真实字形居中与 `textWrap: "balance"` 自动平衡折行且英文不断词。
  - 中心圆同步改为 HTML 圆形容器并按中英视觉宽度估算字号，兼容可选 `centerNote` 和底部 `chips`。
- **同步文档**：更新 `remotion_studio/src/newsbrief/STYLE.md` 与 `docs/rules/development-rules.md`。
- **验证**：`remotion_studio` TypeScript 编译检查（`tsc --noEmit`）零错误；`tests/test_news_briefing.py` 与 `tests/test_briefing_motion.py` 共 17 项测试全部通过；使用真实 `remotion still` 渲染 `NewsBriefing`（6 节点中英混排样例）截图核对，6 个节点字号统一、虚线锚点对齐精准、零溢出。
- **生效**：下次渲染新闻简报视频（或点击「生成试看」）即直接生效，无需重启本地服务。

### 涉及文件

- `remotion_studio/src/newsbrief/charts/HubChart.tsx`、`remotion_studio/src/newsbrief/STYLE.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.5] - 2026-12-09（新闻简报顶栏右上角移除动态时间码、放大当前板块标签字号）

**修改者：Antigravity**

- 移除 `BroadcastHeader.tsx` 右上角的动态时间码显示（避免倍速成片后画面时间码与播放进度不一致），只保留当前板块标签，并将标签字号由 `16px` 调大至 `20px`（搭配 `8px 18px` 内边距与情绪色边框底色，与左上角节目名胶囊平衡对齐）。
- 同步精简 `NewsBriefing.tsx` 传入属性与 `guide.json` 组件说明。
- 验证：TypeScript 编译检查通过，渲染单帧截图核对顶栏视觉无裁切。

### 涉及文件

- `remotion_studio/src/newsbrief/components/BroadcastHeader.tsx`、`remotion_studio/src/newsbrief/NewsBriefing.tsx`、`remotion_studio/src/newsbrief/guide.json`、`docs/logs/project-log.md`

---


## [v0.47.4] - 2026-12-09（AI 批量生图新增「生图设置」：查看可用生图模型、配置优先与次优先模型）

**修改者：Antigravity**

- **「生图设置」入口与弹窗**：在「设置管理 → 工具查看 → AI 批量生图」工具卡片上新增「生图设置」按钮；点开弹窗（宽 760px，无横向溢出）可直观查看当前阿里云百炼已启用的全部生图模型（带优先/次优先/可用状态标签与计费说明），并通过两个下拉框设置「优先模型」与「次优先模型」，右下角提供「取消」与紫白配色「保存」按钮确认保存，未启用模型时提供「去配置模型」快捷入口。
- **持久化与自动兜底执行**：在 `store.js` 新增 `workbench_image_gen_settings_v1`（`getAvailableBatchImageModels` / `getImageGenSettings` / `setImageGenSettings` / `resolveBatchImageModelPriority`），经 `server.py` → `agent_runtime.py` → `agent/tools_image.py` 传入。任务未指定模型时自动优先使用「优先模型」，优先模型未启用或调用失败时自动切换「次优先模型」兜底并在缓存账本记录 `fallbackFrom`，重试直接复用不重复扣费。
- 验证：Python `tests/test_image_generation.py` 11 项通过、Node 27 项通过、JS 语法检查通过。
- 生效：需重启本地服务 `server.py` 并刷新浏览器页面。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/tools.js`、`src/js/ui/main.js`
- `server.py`、`agent_runtime.py`、`agent/tools_image.py`、`agent/tool_registry.py`
- `tests/test_image_generation.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.3] - 2026-12-09（修复批量生图失败引发从头重复重画与扣费，z-image 默认关闭 prompt_extend）

**修改者：Antigravity**

- **批量生图单张容错与明细汇报**：`agent/tools_image.py` 的 `tool_generate_images()` 改为逐张容错——某张触发内容安全审核等单张错误时继续生成剩余图片，并在返回中明确列出已落盘的 `files` 和失败项 `failedItems`（提示 AI 切勿重画已完成项，仅补画失败项）；遇欠费/鉴权等账号级致命错误则立即中止批次避免无效重试。
- **同模型同名成图防重复用**：缓存索引由仅按 prompt 哈希扩展为「精确参数缓存 + 同模型已落盘目标路径索引」，AI 重试微调提示词时不会对已生成的同名图片重复调用付费接口（切换模型或显式 `force_regenerate: true` 照常重新生成）；超额审批计数同步扣除可复用项。
- **z-image 默认省费**：`z-image-*` 模型默认 `prompt_extend=False`（阿里云百炼单张 ¥0.10 而非 ¥0.20），其余模型维持默认 `True`。
- 验证：`tests/test_image_generation.py` 10 项全通过（含部分失败续跑、改词不重画、跨模型不误复用、欠费即停与 `prompt_extend` 默认值测试）。
- 生效：需重启本地服务 `server.py`。

### 涉及文件

- `agent/tools_image.py`、`agent/tool_registry.py`、`tests/test_image_generation.py`、`docs/logs/project-log.md`

---


## [v0.47.2] - 2026-12-09（Remotion 渲染内置「成片倍速」后处理，默认 1.25x）

**修改者：Antigravity**

- **成片倍速滑块**：在 `store.js` 的 `BRIEFING_MOTION_FIELDS` 新增第 8 项「成片倍速」（`playbackSpeed`，范围 `0.5x～2.5x`，步进 `0.05`，默认 **1.25x**，`scope: 'postprocess'`），自动出现在「设置管理 → 工具查看 → 动效模板 → 新闻简报 → 动画与音效」面板，拖动即存。
- **渲染后自动 ffmpeg 倍速**：在 `agent/tools_video.py` 实现 `_apply_video_speed()` 与 `resolve_render_speed()`，Remotion 渲染出片后自动用 `ffmpeg`（优先系统完整版，回退 Remotion 内置）对整条视频做画面 `setpts` + 音频 `atempo` 不变调变速（高于 2.0x 自动级联 `atempo`，兼容无音轨视频，视频重编码采用 `libx264 -preset medium -crf 14` 以减少二次压缩画质损耗）；`1.0x` 时直接跳过重编码。
- **单任务可显式覆盖**：`render_remotion_video` 工具新增可选参数 `speed`（优先级：工具显式 `speed` > 账号「成片倍速」滑块 > 默认 `1.25x`）；「生成试看」同样套用该倍速并按倍速分开缓存。
- 验证：Python 全量 90 项测试通过（含真实 `ffmpeg` 对 2 秒音画双轨 1.25x 与无音轨 2.5x 实测校验流类型和时长）、Node 26 项测试通过、JS 语法检查通过。
- 生效：需重启本地服务 `server.py` 并刷新浏览器页面。

### 涉及文件

- `src/js/store.js`、`index.html`、`agent/tools_video.py`、`agent/tool_registry.py`、`agent_runtime.py`
- `tests/test_briefing_motion.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.1] - 2026-12-08（阿里云百炼生图工具 generate_images、单任务 15 张审批上限与原生生图兼容）

**修改者：Antigravity**

- **新增阿里云百炼生图模块 `dashscope_image.py`**：对接百炼同步多模态生图接口 `/api/v1/services/aigc/multimodal-generation/generation`（默认 `qwen-image-3.0`，同时兼容 `qwen-image-3.0-pro`、`z-image-turbo`、`wan2.6/2.7-image` 等），自动校验/标准化分辨率（支持 `1280x720` / `1280*720`）并在返回 24 小时临时 URL 后立即下载原子落盘。
- **封装全员可用批量生图工具 `generate_images`（`agent/tools_image.py`）**：
  - 面向常规 AI 员工全员开放（支持单张 `prompt`、批量 `items` 数组及沙盒 JSON 清单 `plan_file`），直接落盘至 `结果展示/`；系统指引明确仅在任务要求生图/配图/封面时调用。
  - **单任务 15 张上限 + 超额审批**：按任务账本 `过程资料/image_gen_ledger.json` 累计统计单任务实际生图张数；累计需新生成超过 15 张时，在 `agent/approval.py` 暂停并提交负责人审批（获批后放行，安全硬上限 60 张）；沙盒越界路径直接按红线拦截。
  - **缓存复用防重复扣费**：按 `(model, prompt, size, negative_prompt, seed, prompt_extend)` 哈希复用当前任务及同任务/步骤上次执行目录中的已生成图片，重试或审批续跑不重复扣费、不重复计入配额。
- **同步打通专属「原生生图」员工模式（`modelMode: 'image'`）**：在 `agent/channel_image.py` 新增 `_run_aliyun_image_generation`，员工直接绑定 `qwen-image-3.0` 等阿里云生图模型即可出图并支持打回重做参考原图；修复 `server.py` 后台/同步执行时均向工具凭据回调注入当前账号的 `store_providers()`，确保常规员工（如 DeepSeek 员工）可直接读取已配置的阿里云百炼 Key 与 `dashscopeUrl`；修复 `agent/tool_registry.py` 的 `_to_gemini_schema()` 递归处理数组 `items` 节点，确保 Gemini 员工调用 `generate_images` 协议合法。
- **工具目录与界面提示**：在 `agent/tool_registry.py` 和 `src/js/ui/tools.js` 登记「AI 批量生图」工具卡，更新 `src/js/ui/members.js` 原生生图说明并刷新 `index.html` 脚本版本号。
- **验证**：新增 `tests/test_image_generation.py` 8 项测试（覆盖接口协议、分辨率校验、15 张放行/16 张触发审批、分批累计超 15 张拦截、同参数缓存复用不重复扣费、跨步骤重跑复用、沙盒越界拦截、阿里云原生生图含打回参考图、工具清单与 Gemini schema），8 / 8 通过；Node 测试 26 / 26 通过，JS 语法检查通过；其余 Python 单元测试（除沙盒内受套接字限制的 2 项 `test_accounts.HttpTests` 外）全部通过。
- **生效提醒**：改动涉及本地服务后端与前端界面，需重启本地服务（重新双击 `start.bat`）并刷新浏览器页面生效。

### 涉及文件

- `dashscope_image.py`（新增）、`agent/tools_image.py`（新增）、`agent/channel_image.py`、`agent/approval.py`、`agent/tool_registry.py`、`agent/model_loop.py`、`agent_runtime.py`、`server.py`
- `src/js/ui/tools.js`、`src/js/ui/members.js`、`index.html`
- `tests/test_image_generation.py`（新增）、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.47.0] - 2026-12-08（重构项目库：纯净交付归档、卡片网格与类任务管理器详情页、加宽同步弹窗）

**修改者：Antigravity**

- **纯净交付归档**：移除写入用户文件夹的 `项目.json`、`清单.json` 及 `期次/<日期>_<哈希>/v001/<步骤名>/` 嵌套结构；归档时仅将已验收交付文件复制到 `<项目文件夹>/<YYYY-MM-DD>/<文件名>`（保留工作台原交付），相同文件自动跳过、同名不同内容自动编号不覆盖，失败中断不留临时文件。
- **项目清单持久化**：在 `store.js` 新增 `workbench_projects_v1`（按账号存入本地 SQLite），新建空目录或直接关联本机任意已有目录后刷新不丢失；移除项目仅解除关联，不删磁盘文件。
- **修复同步弹窗过小与横向滚动**：覆写 `.modal` 的 490px 宽度上限，将「同步到项目库」弹窗扩宽至 760px（新建/关联弹窗 640px），三列选择区与文件清单自适应无横向滚动，并支持弹窗内直接关联新文件夹。
- **项目库双层页面重构**：一级页面改为类似「工具查看」的 5 列紧凑方形小卡片网格；点击卡片直接原地进入二级项目详情页（不弹二级弹窗），沿用「任务」板块的左右双栏构造（左侧按文件类型与日期/子目录筛选带计数，右侧列表式文件行 + 页内媒体/文本预览与目录定位）。
- 验证：Python 全量 79 项测试通过（含 5 项项目库新测试与 HTTP 账号隔离测试）、Node 26 项测试通过（含项目清单持久化测试）、JS 语法检查通过；隔离环境本地服务 + 无头 Chrome 截图核对同步弹窗（760px 零横向溢出）、一级卡片网格和二级详情页及页内预览均正常。
- 生效：需重启本地服务 `server.py` 并刷新浏览器页面。

### 涉及文件

- `project_library.py`、`server.py`、`src/js/store.js`
- `index.html`、`src/js/ui/core.js`、`src/js/ui/project-library.js`、`src/js/ui/main.js`、`src/styles/main.css`
- `tests/test_project_library.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---


## [v0.46.0] - 2026-12-08（本地项目库）

**修改者：Codex**

- 在「人员」后加入「项目库」，支持选本地磁盘和文件夹新建或重新打开。归档按期次检索，可切换版本、预览交付和打开目录。项目文件、版本和清单放在所选目录，刷新后可从目录重新打开。
- 「已完成」「历史任务」和验收通过窗口接入同步。可选最终或全阶段交付，确认前列出文件和新增空间。重复同步跳过已归档文件，同一轮可以补齐早期步骤，重做后可保留新旧版本。
- 验证：临时工作台浏览器跑通验收、最终归档、补齐全阶段、文字预览、刷新后打开已有项目。自动化测试覆盖同轮重试、同步中断、版本保留、迁移后重新打开、旧任务和目录浏览。Python 79 项、Node 25 项通过。
- 本地服务已更新。使用 Test 账号验证了正式页面的项目库入口、D 盘目录浏览和路径回填。

### 涉及文件

- `index.html`、`src/js/ui/project-library.js`、`src/styles/main.css`、任务验收与看板入口
- `src/js/store.js`、`store_ops.py`、`store_ops.cjs`、`project_library.py`、`server.py`、`tests/test_project_library.py`

---


## [v0.45.3] - 2026-12-08（工具查看宽屏五列）

**修改者：Codex**

- 工具面板可用宽度超过 900px 时一行放五张卡片，窄面板按宽度降列。网格改为等宽铺满，卡片横纵间距从 12px 调为 16px。
- 验证：用 Chrome 临时页核对 12 种面板宽度和深浅样式，覆盖五列到一列的切换边界；确认完整行左右对齐、间距正确、内容可见，列表刷新、范围筛选及音色和模板入口正常。Node 测试 25 项通过。

### 涉及文件

- \`src/styles/main.css\`、\`docs/rules/development-rules.md\`

---


## [v0.45.2] - 2026-12-08（工具查看改为紧凑方形卡片）

**修改者：Codex**

- 工具改为紧凑卡片网格，宽屏一行四张。随工具面板可用宽度收窄，依次切为三列、两列和一列。图标和权限放在上方，音色与模板按钮放在用途说明下方，长说明可换行。
- 验证：用本机 Chrome 渲染临时测试页，测了 5 种面板宽度和浅色、深色样式。13 张工具卡按预期换列，文字和按钮均在卡片内，确认列表刷新、三种筛选、模板和音色入口能打开。前端语法检查和 Node 测试 25 项通过。

### 涉及文件

- \`index.html\`、\`src/js/ui/tools.js\`、\`src/styles/main.css\`、\`docs/rules/development-rules.md\`

---


## [v0.45.1] - 2026-12-08（精简工具查看卡片）

**修改者：Codex**

- 移除工具卡片右上角的函数名按钮、复制行为和右下角复制提示，同步清理面板说明及按钮样式。卡片继续展示工具名称、权限、用途和模块来源，配音及 Remotion 工具继续提供「查看音色」和「查看模板」入口。
- 验证用内置清单和模拟后端列表检查卡片内容，核对三种筛选、刷新、音色和模板详情入口，前端语法检查和 Node 测试 25 项通过。

### 涉及文件

- \`index.html\`、\`src/js/ui/tools.js\`、\`src/styles/main.css\`、\`docs/rules/development-rules.md\`

---

## [v0.45.0] - 2026-12-08（新闻简报加「字体大小」面板，放大中心辐射图）

**修改者：Claude**

- 设置管理 → 工具查看 → 动效模板 → 新闻简报，新增「字体大小」页签，和「动画与音效」并列。11 个滑块：新闻标题、副标题、要点、编号与分类、关键数字、关键数字标题、关键数字说明、图表文字（百分比）、字幕、开场标题、片尾标题。拖动即保存，「生成试看」按动画和字体设置一起出样片，「恢复默认」回到模板默认值。
- 字幕默认字号 34 → 36。每条字幕最多 40 字，36 像素时一行约放 42 字，基本仍是一行。
- 中心辐射图放大：节点文字 16 → 22，胶囊高 38 → 50，中心圆半径 50 → 66，中心文字 18/22 → 24/28，底部小标签 18 → 22，节点向外铺开；字多时先加宽胶囊再自动缩小字号；右栏放不下时整张图等比缩小，不再把小标签挤出边框。
- 模板组件改为从字号上下文取值（`typography.tsx`），图表里写死的字号统一按「图表文字」百分比缩放。
- 验证：TypeScript 检查通过；Python 测试 74 项、Node 测试 25 项通过（新增：字号保存与夹范围、默认值和范围与 `theme.ts` 一致、字体设置随执行上下文和试看传给模板、不同字体设置不共用试看缓存）。按经济示例的中心辐射页渲染了改前、改后默认、调大字号（要点 30、图表 130%、字幕 44）三张截图对比。浏览器里用 Test 账号打开两个页签，11 个滑块和默认值显示正常，「动画与音效」不受影响；「生成试看」要等重启本地服务后才会带上字号，未实测。
- 生效：前端刷新页面；后台需要重启本地服务。

### 涉及文件

- `src/js/store.js`、`src/js/ui/tools.js`、`index.html`、`server.py`、`agent_runtime.py`、`agent/tools_video.py`
- `remotion_studio/src/newsbrief/theme.ts`、`typography.tsx`（新增）、`NewsBriefing.tsx`、`types.ts`、`STYLE.md`、`components/*`、`charts/*`
- `tests/task-review.test.cjs`、`tests/test_briefing_motion.py`、`docs/rules/development-rules.md`

---


## [v0.44.1] - 2026-12-08（新闻简报配音结束后保留片尾）

**修改者：Codex**

- 修复带配音时间轴的新闻简报收尾过急。片尾最短时长与配音结束后至少 0.8 秒的停留分别计算，取较晚的位置结束画面。原本贴近配音结束的最后一句片尾字幕再停留约 0.5 秒后淡出。
- 验证：用任务组「调试3.0 - 大肥鱼」的原配音与渲染参数，在临时目录实渲片尾 85 帧，成片边界由 7:13.70 延至 7:14.50。检查了短片尾、补开场、无结束语、无时间轴和非 30 fps 的计算。TypeScript 检查、Python 72 项（其中 2 项 HTTP 用本机回环复测）、Node 24 项通过。

### 涉及文件

- \`remotion_studio/src/newsbrief/layout.ts\`、\`remotion_studio/src/newsbrief/NewsBriefing.tsx\`、\`docs/rules/development-rules.md\`

---

## [v0.44.0] - 2026-12-08（推理强度改为各模型自己的档位）

**修改者：Claude Code**

- 下拉框不再是统一六档，只列当前模型真有的档位，名称沿用厂商叫法。档位在「配置模型」拉取时记下：DeepSeek 读接口自带字段；OpenAI 探测（故意传错档位读拒绝信息）；Antigravity 按同名不同档的模型，选档位即换模型名；Gemini、通义按官方文档对照表。可用池里每个模型下面写明档位和来源。
- 顺带修复：OpenAI 拉取模型原来没有对应分支，会走 Gemini 接口并存进 Gemini 配置。
- 后台改为原样发送各家取值，去掉 v0.42.0 的换算表和 Antigravity 的 `--effort`。
- 验证：Python 测试 72 项、Node 测试 24 项通过（新增：按模型列档位、任务优先员工兜底、不支持时退回、Antigravity 换模型名、OpenAI 探测解析）。**未做浏览器实测，也未用真实厂商接口拉取验证。**
- 生效：前端刷新页面；后台需要重启本地服务；已拉过的模型要重新拉取一次才有 DeepSeek / OpenAI 的档位。

---
## [v0.43.0] - 2026-12-08（任务卡加「交付要求」：交付检查按它判断，不再从正文里猜）

**修改者：Claude Code**

- 需求：交付格式和数量原来靠关键词从任务正文里猜，会误判（「生成摘要并参考 PDF」被当成要交 PDF）也会漏判（英文写法、否定句）。改为在任务卡上直接写明，程序按它逐项检查。
- 页面：新建任务、修改任务、任务组每一步和模板，在「推理强度」下新增「交付要求」：交付格式下拉（默认「不限（按任务正文判断）」），选了格式后出现「至少 N 个」，视频 / 音频还有「每个不少于 N 秒」；另有「必须联网查证」勾选。任务详情「基础信息」显示一句话说明，例如「音频 至少 3 段，每段不少于 30 秒 · 必须联网查证」。
- 执行：交付要求写进提示词提前告诉模型；交付检查时，选了格式就按它核对格式、数量和每个文件的时长，不再用正文推断的规则，Word 相关流程也以它为准；勾了联网查证，本次没成功调用联网搜索或网页抓取就判为未完成（Antigravity CLI 看不到内部工具调用，这一项不核对）。不填时行为和以前一样。
- 规则只在一处：格式清单和扩展名写在 `store.js`，随请求带给服务端；没填交付要求的老任务内容签名不变，不会被误当成「改过需求」。
- 验证：Node 新增 1 项（取值规范化、说明文字、内容签名、执行中改要求、任务组步骤、重新加载）；Python 新增 4 项（格式与数量、任务卡优先于正文、联网查证须成功、用 ffmpeg 现做 1 秒和 3 秒视频检查时长），定时派发测试补上交付要求随请求和提示词带出。Python 测试 74 项、Node 测试 23 项全部通过。浏览器里在 Test 账号打开新建和修改表单核对显示与回填（未保存）。
- 注意：需要重启本地服务后生效（交付检查在服务端）；页面刷新即可看到新表单。

### 涉及文件

- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui/core.js`、`src/js/ui/task-create.js`、`src/js/ui/task-group.js`、`src/js/ui/task-modal.js`、`index.html`、`src/styles/main.css`
- `agent/delivery.py`、`agent_runtime.py`
- `tests/task-review.test.cjs`、`tests/test_delivery_checks.py`、`tests/test_dispatch.py`、`docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`

---

## [v0.42.2] - 2026-12-08（修复：重启后结算失败的交付不再卡在「进行中」；PDF 检查与格式误判）

**修改者：Claude Code**

- 问题 1（GPT 复现）：手动任务已经产出，首次写回卡片失败，卡片还没记上后台任务 ID。重启本地服务时，这条后台记录因为没有结算记号，被当成升级前的旧记录直接标为已结算；巡检又只按后台任务 ID 找，卡片就一直停在「进行中」。
- 改动 1：新建的后台任务记录一开始就写明「未结算」，结算失败过的记录也不会在重启时被跳过；每分钟的巡检在后台任务 ID 之外，再按执行记录 ID 找回对应的后台任务，已结束的补一次结算。
- 问题 2（GPT 复现）：只有文件头的坏 PDF 能过关；「总结这个 PDF 文件，输出 Markdown」被误判为必须交 PDF。
- 改动 2：PDF 结尾必须有 `startxref` 和 `%%EOF`，只有文件头或写了一半的会被拦下，装了 pypdf 再确认至少有一页；「PDF 文件」「PDF 格式的报告」「PDF 里 / 所在」「PPT 版本」这类指输入材料的说法不再算交付要求，「导出 PDF」「生成 PDF 文件」「做成 PDF 版」照常要求。
- 验证：新增重启场景测试（先确认旧代码会让卡片停在「进行中」，修复后交付写回、卡片进「待验收」）；PDF 测试改为只有文件头、截断、最小合法 PDF 三种；格式规则补 4 个例句。Python 测试 70 项、Node 测试 22 项全部通过。
- 注意：需要重启本地服务后生效。

### 涉及文件

- `server.py`、`agent/delivery.py`
- `tests/test_dispatch.py`、`tests/test_delivery_checks.py`、`docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`

---

## [v0.42.1] - 2026-12-08（修复：OpenAI 模型执行任务被错发到 Gemini 接口）

**修改者：Claude Code**

- 问题：后台执行引擎只把 DeepSeek 和通义当作 OpenAI 兼容接口，`openai` 厂商落到了 Gemini 的请求方式，用 OpenAI 模型的员工执行任务会因接口不对而失败。这个问题在接入 OpenAI 时就存在，与推理强度无关。
- 改动：`agent_runtime.py` 里把 `openai` 加进走 `chat/completions` 的厂商名单，工具调用、推理强度和 400 降级都与 DeepSeek、通义一致。
- 验证：新增 Python 测试 1 项，确认 OpenAI 的请求发到 `…/chat/completions` 并带上推理强度；全部 Python 测试 69 项、Node 测试 22 项通过。没有用真实 OpenAI 账号跑过。
- 生效：需要重启本地服务。

### 涉及文件

- `agent_runtime.py`、`tests/test_reasoning_effort.py`、`docs/logs/project-log.md`

---

## [v0.42.0] - 2026-12-08（推理强度：任务可选，员工设默认）

**修改者：Claude Code**

- 任务编辑和新建表单（含任务组每一步）在「任务类别」下面加「推理强度」：默认 / 低 / 中 / 高 / 很高 / 最高。选「默认」时用执行员工的设置。任务详情「基础信息」显示本次实际用的强度，例如「默认（按员工设置：中）」。
- AI 员工档案在「绑定模型」下面加「默认推理强度」，只在能力类型为「常规工具」时显示；分区标题右侧摘要会带上所选强度。
- 规则写在 `store.resolveReasoningEffort`：任务优先、员工兜底，都没选就不传，由模型自己决定。执行请求和定时派发都通过 `gemini.js` 带上这个值，本地服务原样传给执行引擎。
- 执行引擎按厂商换成各自的参数：DeepSeek `reasoning_effort` + `thinking`、OpenAI `reasoning_effort`、通义 `enable_thinking`、Gemini `thinkingBudget` / `thinkingLevel`、Antigravity CLI `--effort`。Word 报告正文的请求也带上。模型不支持时去掉参数重试一次，并在任务历程里留一条提示，不静默忽略。
- 验证：新增 Node 测试 1 项（任务优先、员工兜底、员工编辑不传时保留、任务组步骤、重新加载）和 Python 测试 9 项（各厂商参数、默认不传、400 去参重试并留提示、无关错误不误判、CLI `--effort` 及重跑）；全部 Python 测试 68 项、Node 测试 22 项通过。在本地工作台用 Test 账号实测：编辑任务选「高」保存后基础信息显示「高」；改回「默认」并把员工设为「中」后显示「默认（按员工设置：中）」；新建表单选「很高」能存下；员工切到生图时该栏隐藏；在页面里拼出的执行请求依次为任务值、员工值、空。测试任务已删除，员工设置已改回默认。
- 生效：前端刷新页面即可；后端换算参数需要重启本地服务。

### 涉及文件

- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui/core.js`、`src/js/ui/task-modal.js`、`src/js/ui/task-create.js`、`src/js/ui/task-group.js`、`src/js/ui/members.js`、`index.html`
- `server.py`、`agent_runtime.py`、`agent/model_loop.py`、`agent/channel_agy.py`
- `tests/task-review.test.cjs`、`tests/test_reasoning_effort.py`、`docs/rules/development-rules.md`

---

## [v0.41.1] - 2026-12-08（任务详情操作栏：加图标、统一颜色、存模板挪到外面）

**修改者：Claude Code**

- 「重跑整组」加往回转的箭头（↺），「查看本次交付」加文件夹图标（📂）。两者和其它非推进类按钮统一用白底黑字，不再一个橙色实心、一个绿字。
- 「保存为模板组」从「更多」里挪到操作栏，图标与新建任务组里的「💾 存为模板组」一致；单个任务的「保存为模板」同样挪出来、用同一个图标。
- 实心按钮只留给往前推进的操作：执行 / 继续下一步 / 重试本步、完成本步、验收通过、恢复、彻底删除。
- 验证：在本地工作台用 Test 账号建测试任务组实测。已完成时操作栏是「↺ 重跑整组」「💾 保存为模板组」「更多」，「更多」里是归档、移入待做、删除；进行中待继续时「▶ 继续下一步」为实心，重跑整组在「更多」里。「查看本次交付」和「重跑整组」的文字、底色、边框颜色一致。测试任务已删除。

### 涉及文件

- `src/js/ui/task-modal.js`、`src/styles/main.css`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.41.0] - 2026-12-08（后端执行引擎 agent_runtime.py 按功能分层拆分）

**修改者：Claude Code**

- 问题：`agent_runtime.py` 有 6235 行、118 个函数，模型对话、工具、配音、视频、审批、交付检查都在一个文件里，改一处时很难看清会影响哪里。
- 改动：按功能拆进新的 `agent/` 文件夹，共 14 个文件、6 层——基础层（execution / sandbox / net）、交付规则（delivery）、生产渠道（channel_image / channel_tts / channel_wanx / channel_agy）、工具层（tools_basic / tools_video / tools_narration）、管控层（approval / tool_registry）、模型层（model_loop）。`agent_runtime.py` 只留总入口 `run_agent_task`，从 6235 行降到 879 行，并重新导出原来所有名字，`server.py` 一行未改。
- 只搬代码、不改逻辑。为避免循环引用，把几个模块共用的小工具和常量下沉到基础层（模型请求、报告文件名、docx 读取、图片文件名处理、项目路径）。`PROJECT_ROOT_DIR` 改为取上一级目录，指向的位置不变。「工具查看」里各工具所在文件改成拆分后的实际文件。
- 测试里有 4 处替换函数的位置改到新模块（ffprobe 查找、agy 命令行、Node 查找、模型请求）。其中 Node 查找那处拆完后测试仍能通过，但替换已不生效，靠检查脚本发现并改正。
- 验证：Python 测试 59 项（跳过 1 项）、Node 测试 21 项通过；逐文件检查没有漏掉的 import；用本机假模型服务真实走 HTTP 跑「写文件交付」「需要审批」「越界路径」三个场景，拆分前后的交付结果、产出文件和发给模型的全部请求（提示词、工具说明）逐项对比，958 项中只有系统时间和耗时毫秒不同；用拆分后的代码另开一个本地服务（8799 端口）启动正常，工具列表和配音接口返回正常。
- 生效：需要重启本地服务。

### 涉及文件

- `agent_runtime.py`、`agent/` 下 14 个文件、`tests/test_delivery_checks.py`、`tests/test_dispatch.py`、`tests/test_briefing_motion.py`、`src/js/ui/tools.js`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.40.0] - 2026-12-08（交付检查：成品能不能打开、数量和格式对不对）

**修改者：Claude Code**

- 问题：交付检查除 Word 外，视频、音频、图片只看扩展名和是否为空。损坏的 MP4、内容其实是文字的 .png、要 3 张只交 1 张、要 PPT 却交 Markdown，都能进「待验收」。
- 改动：
  - 能不能打开：图片看文件头并用 Pillow 校验；视频、音频用 ffprobe（系统自带或 Remotion 附带的）确认能解码、有画面 / 声音、时长大于 0；WAV 检查有没有声音数据；PPT / Excel / PDF 检查文件结构。找不到 ffprobe 时放行，不误判。
  - 数量：正文写明「生成 3 张海报」「做两段视频」时，可用文件不够就报错。
  - 格式：正文要求交付 PPT / Excel / PDF 时，必须有对应格式的文件；「PPT 的大纲」「根据 PDF 写摘要」这类不算。
  - 数据是否编造程序判断不了，仍由人在「待验收」确认，规则里写明。
- 验证：新增 11 项测试（真假图片、空 WAV、假 MP4、用 ffmpeg 现做的真视频、损坏的 PPT / PDF、数量与格式规则的误判样例、整条交付流程的 4 种情况）；Python 测试 59 项、Node 测试 21 项全部通过。用新规则只读扫了 workspaces 里历史交付的 42 个图片 / 视频 / 音频，全部通过；izumi 账号的 86 个任务和任务组步骤正文都没有命中新的数量 / 格式规则。
- 注意：需要重启本地服务后生效。

### 涉及文件

- `agent_runtime.py`、`tests/test_delivery_checks.py`、`docs/rules/agent-execution-standards.md`

---

## [v0.39.9] - 2026-12-08（定时执行与手动执行统一成一个请求入口）

**修改者：Claude Code**

- 问题：定时任务只由本地服务派发，服务端用的是自己另写的一份简化提示词（`build_scheduled_prompts`），比手动执行少了批量视频素材、动效模式说明（新闻简报 / 新闻快讯 / 自由）、前序任务产出、任务组「第几步」、审批单与报错单的标准格式、配音参数和团队成员名单。同一个任务手动跑正常，设成每日定时后结果可能变样。
- 改动：`gemini.js` 新增 `buildAgentRequest()`，就是手动执行用的拼装函数；定时任务到点时，`settlement.js` 的 `beginScheduledRun()` 先登记执行记录，再用它拼出请求交给服务端，服务端只补执行记录 ID 后启动。删掉服务端那份简化版。以后给手动执行加的字段，定时执行自动带上。
- 行为变化：员工绑定的模型已不在模型列表里时，定时任务和手动执行一样报「请先在人员中为该员工绑定模型」，不再用失效的模型硬跑。
- 验证：新增 2 项调度测试（定时请求带上批量视频素材、新闻简报模式说明、审批单格式和正确的执行记录 ID；模型不在列表里时不启动、记为报错）。Python 测试 48 项、Node 测试 21 项全部通过。
- 注意：需要重启本地服务后生效。

### 涉及文件

- `src/js/gemini.js`、`src/js/settlement.js`、`server.py`
- `tests/test_dispatch.py`、`docs/rules/development-rules.md`

---

## [v0.39.8.1] - 2026-12-08（模型不支持工具调用时不再静默降级）

**修改者：Claude Code**

- 问题：员工绑的模型不支持工具调用时，第一轮会自动去掉工具、改成纯文本重试，全程没有任何记录。要交文件的任务只报「没有生成文件」，看不出真正原因；纯文字任务会交出一份没联网、全凭模型记忆写的结果。
- 改动：降级时在任务历程「工具调用」里记一条失败的 `model_capability`：「所选模型不支持工具调用，已改为纯文本模式：本次没有联网查证，也不能写文件」，黑窗口同时打印。纯文字任务照常进「待验收」，由人判断；交付检查不通过时，报错原因首句写明是模型的问题，处理建议改为「在人员中给该员工换一个支持工具调用的模型」。DeepSeek / OpenAI 兼容和 Gemini 两条执行循环都已覆盖。
- 验证：新增 `tests/test_delivery_checks.py`，用模拟接口先回 400「不支持 tools」再回文字：纯文字任务交付成功且历程里有这条失败记录；要求 Word 的任务报错，原因与处理建议都指向模型。Python 测试 44 项全部通过。

### 涉及文件

- `agent_runtime.py`、`tests/test_delivery_checks.py`、`docs/rules/agent-execution-standards.md`

---

## [v0.39.8] - 2026-12-08（修复：执行中改需求的交付判定；结算失败不再记为已结算）

**修改者：Claude Code**

- 问题 1：单个任务在 AI 执行期间仍能在「修改任务」里保存。AI 按开始时的要求做，交付结算时系统却按改过之后的要求记下「这次交付对应的要求」，并清掉「交付后改过需求」的标记，结果旧成果被当成符合新要求：卡片上没有任何提示，之后点「重新执行」还会误弹「已成功执行过且未修改」的确认框。
- 修复 1：每条执行记录开始时记下当时的任务要求；结算时如果要求已经变了，保留「交付后改过需求」，执行记录打上标记，历程里显示「执行期间任务要求被修改过」的提醒。交付照常进入「待验收」，由负责人判断。
- 问题 2：本地服务把后台任务结果写回卡片时，如果写回出错，只打印一行「[结算失败]」，却照样把这个后台任务记成已结算，之后的常规巡检不再处理。每分钟的遗留巡检只能补救卡片仍显示「进行中」的情况，等审批时写回失败、周期任务下一期没复制等情况补救不到。
- 修复 2：只有结算成功才记为已结算；出错或没拿到结算结果时保持待结算，按 5 秒、10 秒、20 秒……最长 10 分钟的间隔自动重试，不会每 2 秒刷一次错误；成功后清掉失败计数。
- 验证：新增 Node 测试 1 项（执行中改标题和正文后交付：保留改过需求的标记、签名是开始时的、执行记录有提醒标记；没改要求的交付照常），新增 Python 测试 2 项（结算出错不记已结算、退避期内不重试、时间到后交付写回「待验收」并清掉失败计数；没拿到结算结果也算失败）。Node 测试 21 项、Python 测试 46 项全部通过。
- 注意：两处都在本地服务里生效（结算由本地服务调用 `store.js`），需要重启本地服务（重新双击 `start.bat`）。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-history.js`、`index.html`、`server.py`
- `tests/task-review.test.cjs`、`tests/test_dispatch.py`、`docs/rules/development-rules.md`

---

## [v0.39.7] - 2026-12-08（动画与音效面板加「配音段间停顿」）

**修改者：Claude Code**

- 需求：分段配音拼成一整条时，每段之间的停顿（原来固定 0.25 秒，只有 AI 能改）也能在面板上调。
- 改动：「动画与音效」新增第 7 个滑块「配音段间停顿」，0～1.5 秒，默认 0.25 秒，随其他设置一起保存在本账号。「配音时间轴」工具拼接时，AI 没传停顿就用这里的值；工具说明改为只有任务正文写明停顿时 AI 才传。这一项只作用于配音拼接，不进视频渲染参数，试看里没有配音所以听不出来；对所有用分段配音的任务生效，不限新闻简报。
- 验证：Node 测试 20 项、Python 测试 42 项全部通过（新增：保存的设置保留停顿、渲染参数去掉停顿；拼接时依次用默认 250、设置的 600、AI 传的 100、设置的 0 毫秒）；浏览器里面板显示 7 项，默认 0.25 秒（只查看，没改 izumi 的设置）。
- 注意：需要重启本地服务后生效。

### 涉及文件

- `src/js/store.js`、`index.html`、`agent_runtime.py`、`server.py`
- `tests/test_briefing_motion.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.39.6] - 2026-12-08（动效模板列表改成方块卡片）

**修改者：Claude Code**

- 改动：设置管理 → 工具查看 → 动效模板的入口，从两条横长按钮改成约 165 像素的小方块卡片，样式参照人员卡片：左上角彩色图标（新闻简报紫色「简」、旧版新闻快讯灰色「快」）、名称、两到四行说明，悬停时轻微上浮；「旧版」改成名称旁的小标签。
- 验证：浏览器里打开弹窗，两张卡片均为 165×165；点卡片进入模板详情、点「返回」回到列表都正常。

### 涉及文件

- `index.html`、`src/styles/main.css`

---

## [v0.39.5] - 2026-12-08（新闻简报视频：动画与音效可在页面上调节，带试看）

**修改者：Claude Code**

- 需求：不用每次找人改代码，在工作台里随时调新闻简报的动画和音效。
- 页面：设置管理 → 工具查看 → 动效模板 → 新闻简报，新增「动画与音效」标签，6 个可调项：动画速度倍数（0.5～2.5，默认 1.6）、换页离场时长（0～1 秒，默认 0.4）、换页音效开关（默认开）、音效音量（0～100%，默认 35%）、开场最短时长（1～6 秒，默认 2.6）、片尾最短时长（2～8 秒，默认 4.5）。拖完滑块自动保存在本账号，「恢复默认」回到模板默认值。
- 试看：「生成试看」用当前数值渲染约 25 秒样片（科技示例前 3 条，无配音），直接在面板里播放；同一组数值第二次点直接复用，同时只渲染一个。
- 生效：本地服务执行任务、渲染 NewsBriefing 时自动带上保存的数值；模板里再按范围兜底，填错也不会坏片。取值范围和默认值只在 `store.js` 定义，测试会核对它和 `theme.ts` 的默认值一致。
- 验证：Node 测试 20 项、Python 测试 40 项全部通过，TypeScript 类型检查通过；直接调用试看渲染函数 22 秒出 23 秒样片，同一数值第二次复用；浏览器里打开新闻简报的新标签，6 项数值和默认值一致（只查看，没改 izumi 账号的设置）。
- 注意：需要重启本地服务（重新双击 start.bat）后，保存的数值才会用于渲染，「生成试看」也才能用；旧服务会提示重启。

### 涉及文件

- `src/js/store.js`、`src/js/ui/tools.js`、`src/js/ui/core.js`、`index.html`、`src/styles/main.css`
- `agent_runtime.py`、`server.py`
- `remotion_studio/src/newsbrief/theme.ts`、`NewsBriefing.tsx`、`layout.ts`、`types.ts`
- `tests/test_briefing_motion.py`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.39.4] - 2026-12-08（新闻简报视频：页内动画放慢，换页加离场）

**修改者：Claude Code**

- 问题：换页动画太快。模板原有的动画是：内容卡淡入上滑（约 0.3 秒）、三条要点每隔 0.33 秒逐条滑入、右栏图表约 1 秒画完、开场标题弹入和话题标签逐个出现、片尾回顾逐行出现、字幕淡入淡出；旧页没有离场动画，直接切走，所以看起来只有「文字浮现」一下。
- 改动：`theme.ts` 新增 `MOTION.pace`（1.6），页内动画（内容卡入场、要点、图表、片尾回顾）整体放慢到原来的 1.6 倍时长，以后只改这一个数就能调快调慢；开场只有 2～3 秒，放慢后放不下全部话题标签时自动少放慢一点。新增离场：每页结束前 0.4 秒旧内容淡出并上移 24 像素，再切到下一页。字幕、背景、换页音效位置不变。
- 验证：TypeScript 类型检查通过；用科技示例前 3 条（每条 6 秒）渲染 25 秒样片，截取第 1 条换第 2 条前后 8 帧：8.4 秒开始淡出上移、8.6 秒切页、新内容慢慢浮入，要点和图表约 2.4 秒出完。
- 注意：只改视频模板，不用重启本地服务；之后渲染的视频生效。

### 涉及文件

- `remotion_studio/src/newsbrief/theme.ts`、`remotion_studio/src/newsbrief/NewsBriefing.tsx`、`docs/rules/development-rules.md`

---

## [v0.39.3] - 2026-12-08（新闻简报视频：换页时加「嗖」的转场音效）

**修改者：Claude Code**

- 需求：新闻简报视频换页时加一个翻页类音效。
- 音效：先用程序合成一个 0.55 秒的「嗖」声（白噪声扫频，先升后落），只用 Python 标准库生成，没有版权问题。文件 `remotion_studio/public/sfx/transition-whoosh.wav`，生成脚本 `remotion_studio/sfx/make_transition_whoosh.py`。以后想换成下载的音效，替换这个 wav、文件名不变即可。
- 模板：开场进第 1 条、每换一条新闻、进片尾时各播一次；同一条新闻拆成 A/B 两段的中间不响。音量 35%，不盖配音；音效最响处对准画面切点。新增参数 `transitionSfx`，默认开，填 `false` 关掉。
- 顺带：渲染时临时复制配音的 `remotion_studio/public/_render_audio/` 加入 `.gitignore`，不再出现在待提交列表里。
- 验证：TypeScript 类型检查通过；用科技示例的前 3 条渲染 19 秒样片（无配音），检查音轨，音效出现在 2.6 / 6.6 / 10.6 / 14.6 秒，正好是开场结束、第 2 条、第 3 条和片尾开始的位置。
- 注意：只改了视频模板，不用重启本地服务；之后渲染的新闻简报视频会自动带上音效，已渲染好的视频不变。

### 涉及文件

- `remotion_studio/src/newsbrief/NewsBriefing.tsx`、`remotion_studio/src/newsbrief/types.ts`、`remotion_studio/public/sfx/transition-whoosh.wav`（新增）、`remotion_studio/sfx/make_transition_whoosh.py`（新增）、`.gitignore`、`docs/rules/development-rules.md`

---

## [v0.39.2] - 2026-12-08（AI 最后回复按有无成品文件区分：汇报还是交付正文）

**修改者：Claude Code**

- 问题：历程页的「AI 的执行汇报」和「交付成果」看起来重复。AI 交了成品文件后，最后的回复里经常把文件正文再贴一遍；而没交文件的任务，这段回复本身就是交付内容，却被收在折叠区里。
- 改动 1（本地服务）：给「常规工具」类员工的系统提示词加第 9 条：交了成品文件时，最后的回复只写简短的执行汇报（做了什么、交了哪些文件、需要留意的问题），不再贴正文；不交文件、用文字交付时照常完整写正文；审批和报错的 JSON 块照旧。生图、配音、视频类员工不经过 AI 写回复（说明由系统按固定格式生成），不受影响。
- 改动 2（页面）：这次交了成品文件时，AI 最后的回复放在折叠的「AI 的执行汇报」；没交文件时，它就是交付正文，直接显示在「交付成果（文字交付）」里，不再重复折叠一份。
- 验证：新增 Python 测试 1 项（常规工具员工的系统提示词包含这条规则，不调用真实模型），Python 测试 36 项、Node 测试 19 项通过。浏览器只读核对：「黄金测试」里没交成品文件的那一版，回复显示在「交付成果（文字交付）」，下方没有重复的汇报；【调试2.0】T1 交了文件，回复收在「AI 的执行汇报」。
- 注意：改动 1 在本地服务里，需要重启本地服务（重新双击 `start.bat`）后，新的执行才按新规则写回复；已有记录不会改写。

### 涉及文件

- `agent_runtime.py`、`src/js/ui/task-history.js`、`src/styles/main.css`、`index.html`、`tests/test_final_reply_guide.py`（新增）、`docs/rules/development-rules.md`

---

## [v0.39.1] - 2026-12-08（历程页：任务要求的变化只比同一步；完成说明改名）

**修改者：Claude Code**

- 问题 1：任务组每一步都显示「任务要求的变化」，比如 T2 显示「标题从 T1 改成 T2、正文已调整」。原因是开始执行时拿任务里上一次执行（往往是别的步骤）来比，换到下一步本来就是另一份要求，这种「变化」没有意义。
- 修复：任务组只和同一步之前的执行比较，第一次跑某一步不显示变化；同一步重跑前改了要求、换了执行人或模型才显示。判定写在 `store.js` 的 `getRunInputDiff()`，新记录在开始执行时就按同一步比较，旧记录在历程里按同一步重算。单个任务不变。
- 问题 2：「AI 的完成说明」容易和「交付成果」混淆。它其实是 AI 最后回复的文字（汇报做了什么，文字类任务常把成品内容也贴一遍），真正交付的是「交付成果」里的文件。改名为「AI 的执行汇报」，仍默认折叠。
- 验证：新增 Node 测试 1 项（任务组进到下一步时变化为空、旧记录按同一步重算、同一步改标题后才算变化），Node 测试 19 项、Python 测试 35 项通过。浏览器只读核对【调试2.0】：9 次执行里只剩 2 次显示变化（T3 第二次执行前改写要求并从千问配音换成氢猫；T4 本次执行前改了正文），T1、T2 不再显示。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-history.js`、`index.html`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.39.0] - 2026-12-08（任务详情「历程」页重做：一行一条，点开看详情）

**修改者：Claude Code**

- 问题：原历程页同时堆着统计胶囊、轮次速览、四个筛选、排序按钮和「轮 → Step」两层卡片，任务组的 T1–T4 和报错重试混在一起按 Step 编号排开，看不出每一步交了什么、哪次是有效交付。
- 改动：按效果图重做（画布「历程页重构效果图」）。任务组按组内步骤一行一条（T1、T2…），行上是执行人、用时、交付文件、报错重试次数和状态，还没开始的步骤用虚线框，回退前交过的版本标「之前交过 N 版」；单个任务按版本一行一条，最新在上，被打回的版本直接显示你的意见。点开一行依次是「交付成果」（音频 / 视频 / 图片直接预览、文件、打开目录）、「引用源」（这次执行实际收到的输入文件，任务组标出来自哪一步）、折叠的完成说明 / 工具调用 / 过程资料，以及「之前的尝试」（每次报错或旧版本都能再点开看当时的成果）。
- 顶部改成一句话汇总（如「共 4 步 · 已完成 3 步 · 累计用时 18分46秒 · 报错 3 次（都已解决）」），筛选只留「全部 / 只看交付 / 只看报错」，去掉轮次速览和排序按钮；页签上的数字任务组显示「已完成/总步数」，单个任务显示版本数；任务信息里的「执行历程」用同一句汇总。展开状态在页面自动刷新时保持。
- 执行记录的轮次、步骤编号和产出目录命名都没变，只改了显示；业务规则未改动。
- 验证：Node 测试 18 项、Python 测试 35 项通过。在浏览器里只读打开 izumi 账号的【调试2.0】任务组：4 行与效果图一致（T3 显示第 2 版、报错重试 1 次、配音可播放、引用源「来自 T2」，之前的 2 次尝试为 00:13 报错和千问整段配音第 1 版），两种筛选结果正确，刷新后展开状态保留，弹窗无横向溢出；打开「给你自己画个自设」核对版本视图：5 版、打回 4 次，每版显示对应意见。

### 涉及文件

- `src/js/ui/task-history.js`、`src/js/ui/task-modal.js`、`src/js/ui/core.js`、`src/styles/main.css`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.38.3] - 2026-12-08（修复：千问分段配音生成时间轴报「超过 30 分钟」）

**修改者：Claude Code**

- 问题：任务组「口播稿-字幕音频-动效视频【调试2.0】」第 3 步改用分段配音后，12 段千问配音都生成成功（音色 Neil），但生成时间轴时报「配音时间轴最长为 30 分钟」。原因是千问返回的 WAV 文件头里，长度写的是占位用的超大值，按文件头算每段约 12 小时；实际每段只有十几到四十秒，12 段合计 6 分 55 秒。
- 修复：读取配音片段时按文件里实际的音频数据计算长度，已经配好的片段不用重配；保存千问音频时按实际数据重写成标准 WAV，以后的配音（包括「千问配音」员工的整段配音）文件头都是对的。
- 验证：新增 Python 测试 3 项（文件头长度错误时读出真实长度、用这种片段能生成时间轴、千问音频保存后文件头正确），Python 测试 35 项、Node 测试 18 项通过。把这次第 3 步真实生成的 12 段音频复制到临时目录生成时间轴：「整段字幕」和默认的 Whisper 字幕两种方式都成功，总长 6 分 55 秒，12 段起点正确，Whisper 方式 18 秒生成 67 条字幕。
- 注意：改动在本地服务里，需要重启本地服务（重新双击 `start.bat`）后，再让第 3 步重新执行。

### 涉及文件

- `narration_workflow.py`、`dashscope_tts.py`、`tests/test_streaming_wav.py`（新增）、`docs/rules/development-rules.md`

---

## [v0.38.2] - 2026-12-07（云端配音与本地配音员工复用「查看音色」选定音色）

**修改者：Antigravity**

- 问题：「设置管理 → 工具查看 → 查看音色」里为 Qwen / Piper 选定的音色（`workbench_narration_voices_v1`）此前只接进了常规员工的「分段配音」工具（`synthesize_narration_segments`），没有传给专属配音员工的云端配音（`cloud_tts`）和本地配音（`local_tts`），导致指派给「千问配音」等云端配音员工时仍回退到默认女声 `Cherry`。
- 修复：`agent_runtime.py` 执行 `cloud_tts` 时优先采用 `narration_voices["qwen"]`（未选时仍回退员工配置或默认 `Cherry`）；执行 `local_tts` 时优先采用 `narration_voices["piper"]`（未选或本机已删除时仍回退 Piper 默认音色）。
- 验证：在 `tests/test_narration_voice.py` 新增 2 项测试（覆盖 `cloud_tts` 命中选定音色 `Neil` / 未选回退 `Cherry`，以及 `local_tts` 命中选定音色 / 已删回退默认），`test_narration_voice.py` 6 项、Node 测试 18 项全部通过（沙盒内除需本地端口连接的 2 项 `test_accounts.HttpTests` 外其余 30 项 Python 测试全部通过）。
- 注意：改动在本地服务后端 `agent_runtime.py`，需重新启动本地服务（重新双击 `start.bat`）后对后续配音任务生效。

### 涉及文件

- `agent_runtime.py`、`tests/test_narration_voice.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.38.1] - 2026-12-07（分段配音：查看音色里选定音色）

**修改者：Claude Code**

- 「设置管理 → 工具查看 → 分段配音 → 查看音色」：原来点卡片是复制音色名，现在点一下就选用这个音色并立即保存，再点一下取消。Gemini、Qwen、Piper 本地各选各的，选中的卡片高亮并标「✓ 已选」，上方显示「当前使用：XX（已选定）」或「当前使用：默认音色 XX」。
- 选择存在本地服务里（按账号分开），任务执行「分段配音」工具时使用：选定的音色优先；没选就用默认音色（Gemini Kore、Qwen Cherry、Piper 默认音色）。AI 自己另挑的音色不再覆盖你的选择，只有任务标题或正文里写明了某个音色名时才按任务来。选定的本地 Piper 音色被删掉时自动回到默认。
- 验证：新增 Python 测试 4 项（选定优先、没选用默认、AI 另传音色不覆盖、任务正文写明的音色例外）和 Node 测试 1 项（按引擎保存、取消、重新载入后保留），Node 测试 18 项、Python 测试 30 项通过；在本地工作台用 Test 账号实测：点 Puck 选中并显示「当前使用：Puck（已选定）」，再点取消回到默认 Kore；切到 Qwen 选 Serena，刷新页面后仍选中，数据库里已写入，服务端读取函数读到同一个值；测试后已清空选择。
- 注意：执行时读取选择的改动在本地服务里，需要下次重启本地服务（重新双击 `start.bat`）后才生效；页面上的选择和保存现在就能用。

### 涉及文件

- `src/js/store.js`、`src/js/ui/tools.js`、`src/styles/main.css`、`index.html`、`server.py`、`agent_runtime.py`、`tests/test_narration_voice.py`（新增）、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.38.0] - 2026-12-07（任务详情弹窗：折叠、操作栏精简、样式统一）

**修改者：Claude Code**

- 「任务信息」页签的「事项正文」和「基础信息」改成可折叠卡片，默认收起，收起时标题旁显示一行摘要（正文开头；级别 · 负责人 · 优先级 · 类别）。展开状态在本页内记住，换着看别的任务时保持一致。
- 「任务操作」从两列大按钮改成顶部一行操作栏：只直接显示推进任务的主要操作，第一个是实心按钮；归档、移入待做、重跑整组（进行中时）、保存为模板（组）、打开主任务、删除收进右侧「更多」菜单，删除放在最下面、红字。菜单支持方向键和 Esc（Esc 只关菜单不关弹窗），点别处收起；定时刷新不会把打开的菜单关掉。
- 统一样式：子任务、重做意见、生成预览、AI 执行产出、执行日志都用同一种圆角卡片和标题样式，去掉区块标题前的表情符号和「展开」字样（靠箭头表示）；「审批」「报错」页签改为留边距的圆角卡片，与其它页签一致。
- 只改界面，业务规则不变。
- 验证：Node 测试 17 项、Python 测试 26 项通过。在本地工作台用 Test 账号实测：报错中的任务组只显示「▶ 重试本步」和「更多」（归档 / 重跑整组 / 保存为模板组 / 删除）；单个任务在待验收、已完成、已归档时的按钮分组正确，从「更多」归档成功；方向键切换菜单项、Esc 关菜单且弹窗保持打开、点别处收起、刷新不关菜单；两张卡片展开收起和记忆正常；浅色、深色下外观正常，没有横向滚动。测试任务已删除。

### 涉及文件

- `index.html`、`src/js/ui/core.js`、`src/js/ui/task-modal.js`、`src/styles/main.css`、`docs/rules/development-rules.md`

---

## [v0.37.1] - 2026-12-07（已完成步骤可点「编辑」回到这一步修改）

**修改者：Claude Code**

- 「修改任务组」里已完成步骤的「编辑」原来是灰的，现在可以点（执行中或待审批时仍锁定）。点了会弹出「从断点重新执行」选步窗并预选这一步，悬停提示说明需要先回到这一步。
- 选「回到这步，先修改」后，这一步和后面的步骤回到「待执行」，并直接打开这一步的编辑窗；改完保存回到任务详情，再点「▶ 继续下一步」从这一步开始执行。选「从这步开始执行」则立即重跑。
- 不需要有报错也能用；没有报错时选步窗里当前步骤不再标「（报错）」。
- 验证：Node 测试 17 项、Python 测试 26 项通过。在本地工作台用 Test 账号实测：三步任务组完成第 1 步后，点第 1 步「编辑」弹出选步窗且已预选；点「回到这步，先修改」后三步都回到待执行，并打开了第 1 步的编辑窗；改标题保存后回到任务详情，第 1 步显示为当前步骤。从报错面板打开选步窗时不预选，行为与 v0.37.0 一致。测试任务组已删除。

### 涉及文件

- `src/js/ui/task-group.js`、`src/js/ui/task-modal.js`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.37.0] - 2026-12-07（任务组「从断点重新执行」）

**修改者：Claude Code**

- 任务组报错时，报错面板在「✓ 标记已人工接手」和「↻ 按说明重新执行」之间新增「⤺ 从断点重新执行」（单个任务不显示）。
- 点开后弹窗列出已完成的步骤和当前报错的步骤，选一步作为新起点：这一步及之后的步骤回到「待执行」，之前的步骤和交付不动；报错记为「已重新执行」，处理说明写明从第几步重跑，并带上报错说明框里的文字。
- 两种走法：「回到这步，先修改」切到「修改任务组」，改好后点「▶ 继续下一步」；「从这步开始执行」立即重跑。重跑沿用当前轮次、步骤号 +1，后面步骤的接力引用会改用新产出。
- 回退规则写在 `store.js` 的 `rewindTaskGroup()`（原 `resolveTaskError()` 的记账部分抽成 `settleErrorReport()` 共用）；正在执行或等待审批时拒绝回退；可撤销。
- 验证：新增 Node 测试 1 项（回退到第 2 步后状态、报错记录、接力输入、轮次步骤号正确，执行中拒绝回退），Node 测试 17 项、Python 测试 26 项通过。在本地工作台用 Test 账号实测：按钮只在任务组报错时出现；选 T2「回到这步，先修改」后 T2、T3 回到待执行并切到修改页，撤销能还原；「从这步开始执行」开始了第 1 轮第 4 步。测试任务组已删除。

### 涉及文件

- `src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/main.js`、`src/js/ui/task-modal.js`、`src/styles/main.css`、`index.html`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.36.2] - 2026-12-07（任务完成提示音与完成通知）

**修改者：Claude Code**

- 任务组完成一步、停在「待继续」时，屏幕下方弹出通知「「任务名」第 N/总数 步「步骤名」已完成，待继续下一步」，并轻响一声；任务（或任务组最后一步）交付进入「待验收」时，通知写「已完成，已移到「待验收」」（任务组写「全部 N 步已完成」），响上行的两声。点通知打开该任务详情。
- 页面自己推进的（如点「完成本步」、人工提交）和本地服务在后台结算后同步过来的都会提醒。同一步只提醒一次；刷新页面不会重响之前的完成；同时开着多个页面时每个页面都弹通知，提示音只响一次。卡片因完成换列时不再另弹「已移动到…」，交付说明（如用时）并进完成通知。
- 提示音用浏览器现场合成，不下载音频文件；页面还没被点过时浏览器不让出声，此时只弹通知、不报错。「设置管理 → 显示与提醒」新增「任务完成提示音」开关，默认开启，关闭后通知照常显示。
- 什么算一次完成由 `store.js` 的 `getCompletionEvent()` 判定，界面只负责对比和提醒。
- 验证：新增 Node 测试 2 项（完成事件的步骤号、类型和唯一编号，刷新后编号不变；提示音设置默认开启、只接受开/关），Node 测试 16 项、Python 测试 26 项通过。在本地工作台用 Test 账号实测：点「完成本步」弹出第 1/2 步通知并响一声；刷新页面不重响；在另一个页面完成最后一步，本页经同步收到「全部 2 步已完成」通知并响两声，没有另弹换列提醒；单个任务提交验收的通知带上了交付用时；点通知打开了对应任务详情；关闭提示音后只弹通知不出声。测试任务已删除，设置已恢复默认。

### 涉及文件

- `src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/board.js`、`src/js/ui/settings.js`、`src/js/ui/task-actions.js`、`src/styles/main.css`、`index.html`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.36.1] - 2026-12-07（任务卡执行状态不再超框）

**修改者：Claude Code**

- 任务卡上「进行中 · 已用时 … · 正在调用 fetch_url(长网址)」这类长状态，原来会在 22px 高的胶囊里折成多行、溢出边框。现在只显示一行，超出部分用省略号，鼠标悬停可看完整内容（已用时每秒更新，提示同步更新）。
- 只改界面，不影响正在执行的任务；刷新页面即可生效。
- 验证：在本地工作台模拟一条带长网址的进行中状态，胶囊保持一行、高度 22px，末尾显示省略号，悬停提示是完整文字。

### 涉及文件

- `src/styles/main.css`、`src/js/ui/core.js`、`index.html`

---

## [v0.36.0] - 2026-12-07（新增板块「简单备忘录」）

**修改者：Claude Code**

- 顶部导航「数据表盘」右边新增「简单备忘录」。打开后左右布局：左侧列表可新建（放最上面）、删除（提示条里可撤销）、拖动换序；右侧是纯文本输入框。
- 停笔约 0.6 秒自动保存；切换备忘录、离开输入框、切换板块或关闭页面前也会先保存。列表标题取正文第一行，右上角显示保存状态、修改时间和字数。
- 数据存在本地服务里，按账号分开；其他页面改动时刷新列表，但不覆盖正在输入的内容。浅色、深色主题都已适配，窄屏时上下排列。
- 验证：新增 Node 测试（新建、改正文、取标题、换序、删除后撤销、重新载入），Node 测试 14 项通过；在本地工作台用 Test 账号实测新建三条、输入、切换、拖动换序、删除并撤销、刷新后内容和顺序保留、数据库里已写入，深色主题显示正常，控制台无报错；测试数据已删除。

### 涉及文件

- `index.html`、`src/js/ui/memo.js`（新增）、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/main.js`、`src/js/ui/settings.js`、`src/styles/main.css`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.35.2] - 2026-12-07（修复：接力前序步骤后仍要求重新绑定模板素材）

**修改者：Claude Code**

- 问题：模板组里某步原来手动挂过外部文件，模板会记下「这一步需要一份 X 类文件」。套用模板后在它前面加了新步骤、并把它改成「引用上一步」，这条要求仍然只认手动挂的文件，执行到这一步会停下提示「需要重新绑定素材」，编辑步骤也没法去掉。
- 修复：执行时先算出接力过来的前序交付文件，再核对素材要求；前序交出的同类文件（按文件类型和分组对上）也算满足。前序没交出同类文件时仍会提示补挂。
- 任务组编辑器：接力前序步骤的步骤，列表里不再标「待绑定」；编辑步骤时提示改为「执行时会先用前序交出的同类文件」，切换接力方式或勾选引用步骤时提示随之更新。
- 验证：新增 Node 测试（前序交 .md 时第 2 步能开跑并拿到该文件；前序只交 .wav 时仍提示绑定），Node 测试 13 项、Python 测试 26 项通过；用「口播稿-字幕音频-动效视频【调试1.0】」的真实步骤数据模拟第 1 步交付，第 2 步可直接执行。

### 涉及文件

- `src/js/store.js`、`src/js/ui/task-group.js`、`index.html`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.35.1] - 2026-12-07（任务组「确认新建」，新闻快讯标为旧版）

**修改者：Claude Code**

- 新建任务组（含从模板组新建）的最后一步按钮由「确认保存」改为「确认新建」，模板组选择页的提示同步改；编辑已有任务组仍是「保存修改」，编辑模板组仍是「保存模板修改」。
- NewsFlash 在界面上改叫「新闻快讯（旧版）」：查看模板列表里排到新闻简报后面，动效模式下拉和任务详情显示「模板(新闻快讯·旧版)」。组件名仍是 NewsFlash，历史任务和执行提示不受影响。
- 验证：本地工作台页面加载新版本脚本，任务组按钮、模板列表顺序和下拉文字都已更新，控制台无报错；三个改动脚本语法检查通过，Node 测试 12 项通过。

### 涉及文件

- `index.html`、`src/js/ui/task-group.js`、`src/js/ui/tools.js`、`src/js/ui/task-modal.js`、`docs/rules/development-rules.md`

---

## [v0.35.0] - 2026-12-07（新增动效模板「新闻简报」：组件库、风格规范、Skill 三层）

**修改者：Claude Code**

- 以「已收藏 - 经济」里 neon 做的经济新闻视频为底子，整理出新模板「新闻简报」（NewsBriefing）：横屏 1920×1080，开场 → 每条新闻（标题要点 + 关键数据 + 图表）→ 结尾回顾，配字幕条和进度条。
- 拆成三层：组件库（版面组件 8 个、图表组件 7 种、基础工具 3 个）、风格规范（5 种情绪配色、版面尺寸、字号、动效节奏，见 `STYLE.md`）、Skill（给低价模型看的填参说明和硬规则，见 `SKILL.md`）。任务选「模板(新闻简报)」时，执行 Agent 会自动拿到这份 Skill。
- 修了原视频的问题：编造的中间数值换成真实数据、关键数字不再在图表里重复、长标签不再溢出面板、时间线和中心辐射图不再发暗、少量柱子和长文字的版面重排；开场至少留 2.6 秒、结尾至少 4.5 秒，配音整体顺延对齐。
- 渲染工具新增 `template: "NewsBriefing"`：参数先按 Skill 规则检查（情绪、图表字段、数字重复、长度、时间轴段数），有问题直接用中文列出要改的地方；竖屏会提示只支持横屏；交付检查要求是新闻简报渲染出的 mp4。
- 「查看模板」打开新闻简报时，在「默认设置」「组件代码」之外多出「组件库」「风格规范」「Skill」三块：组件库每个文件一张中文说明卡，点「查看具体代码」看源码并可返回；风格规范和 Skill 显示中文说明文档。原来的新闻快讯模板保持两块不变。
- 验证：TypeScript 检查通过；逐帧检查经济示例 11 条新闻、开场、结尾的画面；在本地工作台浏览器里检查查看模板的 5 个分栏、代码查看与返回、文档显示，控制台无报错；Python 测试 26 项、Node 测试 12 项通过；用真实配音和时间轴走渲染工具实渲经济、科技两条示例视频。

### 涉及文件

- `remotion_studio/src/newsbrief/`（组件、图表、示例数据、`SKILL.md`、`STYLE.md`、`guide.json`）、`remotion_studio/src/Root.tsx`、`remotion_studio/tsconfig.json`
- `agent_runtime.py`、`tests/test_news_briefing.py`
- `index.html`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui/core.js`、`src/js/ui/tools.js`、`src/js/ui/task-create.js`、`src/js/ui/task-modal.js`、`src/styles/main.css`
- `docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`

---

## [v0.34.3] - 2026-12-07（首页模型余额标签精简、颜色统一）

**修改者：Claude Code**

- 首页「目前配置的模型」里，不支持查余额的厂商（Google Gemini、阿里云百炼）不再显示一大段说明，只在右上角标灰色「暂不支持查看」，完整原因放到鼠标悬停提示里；没启动本地服务时标「需启动本地服务」。
- 能查到余额或额度的厂商统一用 Antigravity CLI 套餐额度的绿色标签，去掉了余额偏低时的橙色。
- 验证：在本地工作台首页检查 4 个厂商：AGY CLI 和 DeepSeek 是绿色标签，Gemini 和百炼是右上角灰色短标签。

### 涉及文件

- `src/js/ui/dashboard.js`、`src/styles/main.css`

---

## [v0.34.2] - 2026-12-07（「全部人员」改为精简卡片平铺）

**修改者：Claude Code**

- 人员板块的「全部人员」不再按分类分段，所有人用精简卡片平铺：头像、名字（主管带 👑），下一行是绑定的模型（人类写「人类成员」，没绑模型显示橙色「未绑定模型」），有自建分类时右侧标出所属分类；鼠标悬停可看完整信息，点开仍是人员档案。
- 列表区最宽时一行 5 张（放 6 张时模型名会挤得看不清），列表区变窄时依次减到 4 / 3 / 2 张。
- 在「全部人员」里拖动卡片只调整顺序、分类不变；换分类拖到左侧分类上。点左侧某个分类时仍显示完整卡片，拖动规则照旧。
- 右侧分组的折叠与分组标题拖动随分段一起去掉，分类顺序在左侧导航拖动调整。
- 验证：在临时目录的真实数据副本中检查 izumi 的 11 人平铺、宽屏一行 5 张、窄屏一行 3 张、卡片文字不溢出；点分类显示完整卡片；点卡片打开档案；跨分类拖到别人前面只改顺序不改分类。

### 涉及文件

- `index.html`、`src/js/ui/members.js`、`src/styles/main.css`、`docs/rules/development-rules.md`

---

## [v0.34.1] - 2026-12-07（浏览器标签页换成工作台图标）

**修改者：Claude Code**

- 浏览器标签页原来没有设置图标，显示的是浏览器默认的小地球；现在换成和顶栏左上角一样的紫色工作台图标（紫色圆角底、四个白色方格）。
- 图标是矢量图 `favicon.svg`，放大缩小都清晰；方格线条比顶栏略粗，标签页里的小尺寸也看得清。
- 验证：本地服务按图片类型（`image/svg+xml`）提供该文件，放大预览与顶栏图标一致。

### 涉及文件

- 新增 `favicon.svg`
- `index.html`、`docs/rules/development-rules.md`

---

## [v0.34.0] - 2026-12-07（账号：打开先登录，内容按账号分开保存）

**修改者：Claude Code**

- 打开页面先出现登录界面：点选已有账号或输入账号名进入，暂不需要密码；输入的账号不存在时可「创建并进入」，新账号是一个全新的工作台。顶栏右侧显示当前账号，点开可「切换账号」或「退出登录」，页面标题也带上账号名。
- 任务、人员、类别、模板、设置、模型配置、员工工作目录、员工编号登记和备份都按账号分开保存，不同账号互相看不到；数据仍只存在本地服务的数据库里，每个账号一份。
- 原有全部数据归管理员账号 izumi，且原地不动（数据库和员工目录位置都不变），不搬文件、不改数据，旧版本的执行记录、产出路径和备份照常可用；新账号放在 `accounts/<账号名>/workspaces/`。
- 本地服务按请求里的账号读写；后台执行、定时派发、结算写回、巡检和每日备份逐个账号进行，后台任务记录带所属账号，结算只写回发起它的账号；没有登录的接口请求和文件访问一律拒绝。
- 验证：新增 `tests/test_accounts.py` 11 项（账号名规则与名单损坏、izumi 沿用原位置、数据隔离、新账号后台任务结算写回自己的账号且 izumi 不受影响、后台线程账号、旧任务记录归 izumi、员工目录与编号登记、逐账号备份、接口登录与 401、产出文件按账号读取）；Python 测试共 20 项、Node 测试 12 项通过。在临时目录的真实数据副本上用模拟模型启动本地服务：izumi 登录后 39 个任务、11 位员工、各项设置都在；新建账号为全新工作台；新账号的定时任务在自己的员工目录执行并结算到「待验收」，izumi 看不到；重启本地服务后两个账号和各自数据都正常。真实数据库只读未改。

### 涉及文件

- 新增 `accounts.py`、`src/js/account.js`、`tests/test_accounts.py`
- `server.py`、`state_store.py`、`data_backup.py`、`index.html`、`src/js/app.js`、`src/js/state-sync.js`、`src/styles/main.css`、`.gitignore`、`docs/rules/development-rules.md`

---

## [v0.33.2] - 2026-12-07（「从模板组新建」单独做入口，任务组弹窗底部留白）

**修改者：Claude Code**

- 「+ 新建」弹窗加了第四张卡片「📚 从模板组新建」，显示已有模板组数量；四张卡片排成两行两列。点开是模板组列表，每个模板组有「用这个新建」和「删除」，左上角「← 返回」回到新建方式选择。
- 新建任务组的编辑器去掉「🗂 使用模板组」按钮，只剩「＋ 添加任务 / 📋 从模板添加 / 💾 存为模板组」。
- 编辑一个还没开始执行的待做任务组时，编辑器里显示「🗂 套用模板组」，可「套用到当前组」或「另建新组」，关掉选择页回到编辑器。
- 任务组编辑器底部的说明文字和「取消 / 确认保存」按钮原来贴着弹窗边缘，现在左右留 18px、底部留 16px，和上面的输入框对齐。
- 验证：在临时副本中检查四张卡片布局、模板组数量、从模板组新建后标题和步骤正确并能保存成组卡、返回和关闭的去向、编辑已有组时套用到当前组；底栏文字与输入框左边对齐（都距弹窗 19px）；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/core.js`、`src/js/ui/main.js`、`src/js/ui/task-create.js`、`src/js/ui/task-group.js`、`docs/rules/development-rules.md`

---

## [v0.33.1] - 2026-12-07（七姐妹一栏改为绿涨红跌）

**修改者：Claude Code**

- Nasdaq 科技七姐妹一栏按美股习惯改成绿色表示涨、红色表示跌，涨跌标签和走势小图一起改；底部说明同步改为「按美股习惯绿涨红跌」。
- 汇率、美联储利率、黄金三块不变，仍是红涨绿跌。
- 验证：在临时副本中确认七姐妹上涨为绿、下跌为红，汇率板块上涨仍为红。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/market.js`、`docs/rules/development-rules.md`

---

## [v0.33.0] - 2026-12-07（数据表盘板块可折叠，新增 Nasdaq 科技七姐妹）

**修改者：Claude Code**

- 汇率、美联储利率、黄金三块标题右侧加了折叠三角，美联储利率的两块（10 年期国债、联邦基金利率）一起折叠；折叠状态记在浏览器里，刷新后保留。
- 新增「📈 Nasdaq 科技七姐妹」一栏：苹果、微软、谷歌、亚马逊、英伟达、Meta、特斯拉，每行显示代码、中英文名、走势小图、最新价和涨跌，涨红跌绿；这一栏也能折叠。
- 右上角「1 天 / 7 天 / 30 天」切换：1 天比上一交易日收盘（当天 5 分钟线），7 天 / 30 天比 7 天 / 30 天前的收盘（每日收盘线）；选择记在浏览器里。标题旁显示「交易中 / 已收盘」。
- 本地服务新增七姐妹行情：一次请求取 7 只股票，和汇率、黄金一起缓存 5 分钟，取不到时沿用 2 小时内的旧数据；旧版本缓存会自动刷新。本地服务还没重启时，这一栏提示重新双击 `start.bat`。
- 验证：在临时副本中检查 7 只股票都有数据（1 天 48 个点、7 天 6 个、30 天 22 个）、三档切换和表头说明、四块折叠及刷新后保留、旧版服务提示；深色主题和 740px 窄屏无横向滚动、控制台无报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `market_data.py`、`index.html`、`src/styles/main.css`、`src/js/ui/market.js`、`docs/rules/development-rules.md`

---

## [v0.32.0] - 2026-12-07（「调用工具」并入设置管理，改名「工具查看」）

**修改者：Claude Code**

- 顶栏去掉「调用工具」，现在是 首页 / 任务 / 人员 / 数据表盘 / 设置管理。
- 设置管理左侧在「模型」下面加了「工具查看」，右边显示工具数量；点开后右侧和其它设置一样是一块面板：标题和说明在左，「全部 / 全员可用 / 主管专属」筛选和「🔄 刷新列表」在右，下面是工具卡片（白底，两列，窗口窄于 1100px 时一列）。
- 工具清单改成页面打开时就加载，保证左侧数量准确；原来只在点开「调用工具」时才加载。
- 筛选、刷新、点函数名复制、「查看模板」「查看音色」弹窗都和原来一样。
- 验证：在临时副本中检查顶栏标签、左侧数量（13）、三种筛选（全部 13 / 全员 12 / 主管 1）、刷新、两个弹窗都能打开；刷新后仍停在「工具查看」；深色主题和 760px 窄屏正常；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/core.js`、`src/js/ui/tools.js`、`src/js/ui/settings.js`、`docs/rules/development-rules.md`

---

## [v0.31.9] - 2026-12-07（任务卡紧急度标记缩小）

**修改者：Claude Code**

- 卡片上的「普通 / 重要 / 紧急」从 13px、1.5px 外圈、10px 圆点，改成和「任务组」标记一样：11.5px、细边框、7px 圆点，两者高度都是 22px。
- 只改卡片上的；任务详情弹窗里的紧急度标记保持原样。
- 验证：在临时副本中对比紧急度和任务组标记，字号、内边距、高度一致；无脚本报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`docs/rules/development-rules.md`

---

## [v0.31.8] - 2026-12-07（操作按钮补图标，标签统一灰色字）

**修改者：Claude Code**

- 「执行任务」「下一步」加 ▶️，「验收通过」加 ✅，「删除」加 🗑️，和编辑组、重跑、归档的图标风格一致。
- 加了图标后待做卡片的四个按钮会折成两行，宽屏下右栏从 270px 放宽到 300px、按钮左右留白从 8px 收到 7px，四个按钮排在一行。窄屏（860px 以下）布局不受影响。
- 标签行里的类别（如「动效视频」）和负责人（如「米基哈」）原来是正文黑色，改成和其它标签一样的灰色。
- 验证：在临时副本中看了待做、进行中、已完成、历史任务四个列表，所有卡片的按钮都在一行；标签颜色一致；无脚本报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.31.7] - 2026-12-07（任务卡操作按钮整理）

**修改者：Claude Code**

- 去掉卡片上的「移入待做」按钮。要移回待做，把卡片拖到左侧「待做事项」，效果和原来的按钮一样。
- 「重跑整组 / 打回重做」前加 🔄，「归档」前加 📦，和「✏️ 编辑组」一致。
- 修掉按钮挤在一起的问题：样式文件里「任务时间」那段多出半截没包进规则的样式，导致后面的按钮区样式整条失效，按钮之间没有间距。补好后间距 5px，按钮一直显示（保持现在的习惯，不改成悬停才出现）。用脚本把整个样式文件查了一遍，只有这一处。
- 按钮字重从 550 改为常规（微软雅黑下 550 也按粗体显示）。
- 验证：在临时副本中看了待做、已完成的普通任务和任务组卡片，任务组的四个按钮能排在一行；无脚本报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.31.6] - 2026-12-07（任务卡标签行和执行行改为常规字重）

**修改者：Claude Code**

- 任务卡的类别、负责人、已产出、轮次等标签原来字重 600，「查看本次交付」650。微软雅黑没有半粗体，看起来是发糊的粗体，统一改成常规字重。
- 卡片上的执行状态改成和标签一样的浅底胶囊，前面的圆点表示结果：绿色是执行结束，红色是失败，橙色是待审批；进行中仍是跳动的圆点。只有「查看本次交付」保留绿色，和状态区分开，能看出是按钮。
- 文字格式统一用「 · 」分隔：「执行结束 · 用时 12分14秒」「进行中 · 已用时 …」「查看本次交付 · 5」（原来是全角逗号和半角括号）。任务详情弹窗里的状态文字同步改。
- 验证：在临时副本中看了进行中、报错、已完成的卡片，浅色和深色主题下都清晰；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/core.js`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.31.5] - 2026-12-07（工作目录区的 outputs 标签不再特殊显示）

**修改者：Claude Code**

- 「工作目录与产出」里的 `outputs/` 标签原来是紫色底、文字「产出资料 · N 份」并加粗，和 `profile/`、`logs/` 不一样。改成同样的白底灰字，文字只写「产出资料」；产出数量在分区标题右侧已经显示。
- 验证：在临时副本中打开编辑弹窗，三个标签底色和文字颜色一致，无脚本报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/members.js`、`src/js/ui/core.js`、`docs/rules/development-rules.md`

---

## [v0.31.4] - 2026-12-07（档案弹窗的工作目录区精简）

**修改者：Claude Code**

- 「工作目录与产出」分区去掉 `workspaces/…` 路径和「📁 产出文件夹」按钮，只留「📂 打开目录」，靠左放。路径移到按钮的悬停提示里。
- 验证：在临时副本中打开编辑弹窗，分区里只有一个按钮、没有路径，悬停提示显示正确，无脚本报错；Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/members.js`、`src/js/ui/core.js`、`docs/rules/development-rules.md`

---

## [v0.31.3] - 2026-12-07（人员卡片精简，档案弹窗分区折叠）

**修改者：Claude Code**

- 人员卡片去掉工作目录路径、产出数量和「进行/待做 · 已完成」统计，只留身份信息、简介和底部标签。
- 人员档案弹窗重排：
  - 顶部「基本信息」常驻：头像在左，人员类型、员工编号和姓名在右，下面是职级和简介。员工编号的长说明改成鼠标悬停提示。
  - 其余拆成可折叠分区：模型与能力、执行权限、主管权限（AI 主管才显示）、系统提示词、工作目录与产出。标题右侧显示当前选择，收起也能看到。
  - 折叠状态记在浏览器里，默认只展开「模型与能力」。
  - 弹窗里的选项按钮（类型、模型、能力类型、权限）改成常规字重，弹窗加宽到 540px。
- 保存逻辑和字段不变，只改界面。
- 验证：
  - 在临时副本中打开编辑和新建弹窗，切换 AI / 人类、专员 / 主管，各分区显示正确，摘要跟着选择更新。
  - 改职级、发布权限、执行权限、能力类型和提示词后保存，档案数据正确。
  - 折叠后刷新页面，状态保持。浅色、深色主题正常，无脚本报错。
  - Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/members.js`、`src/js/ui/core.js`、`docs/rules/development-rules.md`

---

## [v0.31.2] - 2026-12-07（人员卡片底部标签换成统一胶囊）

**修改者：Claude Code**

- 人员卡片底部「模型」「执行」「发任务」「审批」标签原来各用一种底色、方角，字重 600/650。微软雅黑没有半粗体，600 以上直接用粗体，在 10.5~11px 下笔画发糊；模型名过长时还会从中间折行。
- 改成和任务卡标签一样的胶囊：浅底细边框、11.5px 常规字重；「模型」「执行」等名称浅色、值正文色，前面的小圆点表示松紧（绿=放权/自动，橙=重要事项申请或未配置，红=都要申请或人工审批，紫=模型）。值过长时一行省略，悬停看全称。生图 / 语音 / 视频 / 本地配音的能力标签也统一成同样的胶囊。
- 验证：在临时副本中对比改前改后（放大 2.4 倍检查），浅色和深色主题下都清晰；长模型名「agy:gemini-4-neon-high」一行显示，字母下半截不被裁；无脚本报错，Node 测试 12 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/members.js`、`docs/rules/development-rules.md`

---

## [v0.31.1] - 2026-12-07（人员分组拖动排序、折叠，列表限高）

**修改者：Claude Code**

- 左侧自建分类可以拖动调整顺序；右侧「全部人员」里的分组标题也能拖，和左侧是同一个顺序。拖到「未分组」上等于排到最后；「全部人员」「未分组」位置固定。
- 右侧每个分组可以折叠：点标题前的三角或标题空白处。折叠状态刷新后保持；分组折叠时仍可把人员卡片拖到标题上移进去。
- 没有人员的自建分组也在「全部人员」里显示，里面提示「把卡片拖到这里」。
- 右侧人员列表最多占一屏，超出在列表里滚动。
- 验证：
  - 在临时副本中造了 3 个分组和 13 名人员实测：左侧拖动、右侧拖动、拖到未分组上、折叠和展开、往折叠的分组里拖人；列表超过一屏时出现滚动条。
  - 刷新后分组顺序和折叠状态都保持，无脚本报错。
  - 新增分类排序的 Node 测试。Node 测试 12 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/members.js`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.31.0] - 2026-12-07（人员区改为左右布局，支持自建分类和拖动排序）

**修改者：Claude Code**

- 人员区改成和任务区一样的左右布局：左侧是「全部人员 / 自建分类 / 未分组」，右侧显示选中分类的人员卡片，仍是网格。原来右上角的「全部 / AI 员工 / 人类成员」筛选去掉，AI 和人类在卡片标识上区分，标题旁的人数统计保留。
- 自建分类：左侧「+ 新建分类」输入名称后回车保存；悬停分类可「改名」「删除」。删除要点两次确认，只删分类，里面的人员移到「未分组」。分类名不能重复，也不能叫「全部人员」「未分组」。
- 改变员工位置：拖动卡片到另一张卡片的左边或右边可调整顺序，也可以跨分类；拖到左侧某个分类上就移过去，排在最后。换了分类会提示一句。顺序和分类都存在数据库，刷新后保持。
- 「全部人员」在有自建分类时按分类分段显示；在某个分类里新建人员，会直接放进这个分类。
- 设置 › 字号新增「人员卡片」，可选 90% / 100% / 110% / 125%，卡片里「模型」「执行」「发任务」「审批」等标签一起缩放（原来是微软雅黑 + Segoe UI，10.5~11.5px）。
- 卡片底部「进行/待做 · 已完成」保持一行，不再折行。
- 验证：
  - 在临时副本中实测新建分类、重名拦截、拖到左侧分类、分类内排序、跨分类放到某张卡片后面、改名、两次确认删除（2 人移到未分组）、在分类里新建人员、刷新后分类和顺序保持、字号 125%、窄屏导航横排，无脚本报错。
  - 新增 Node 测试覆盖分类的新建、改名、删除、人员移动与排序、重载后保持，以及星标收藏不改更新时间。Node 测试 11 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/members.js`、`src/js/ui/settings.js`、`tests/task-review.test.cjs`、`docs/rules/development-rules.md`

---

## [v0.30.6] - 2026-12-07（任务组卡片与普通任务区分）

**修改者：Claude Code**

- 任务组卡片下方露出两层叠层边缘，一眼看出是「一摞任务」。
- 顶部加紫色「任务组」标识（叠层图标），和子任务的蓝色标识在同一位置；不写步数，悬停可看任务编号。
- 标签栏里原来的「任务组 · 1/3 步」文字标签换成正文下方的分段进度条：一步一格，绿色已完成、紫色当前、红色出错、灰色未开始；旁边写当前到哪一步，如「待继续 · 第 2 步：生成图表」。步骤超过 6 个时每格变窄。悬停进度条可看全部步骤。
- 列表「露出 6 张」的高度计算把叠层边缘算进去，第 6 张是任务组时边缘不会被截掉。
- 验证：在临时副本中建了 3 个任务组，覆盖未开始、待继续、出错三种状态，浅色和深色主题下叠层边缘、标识和进度条都正常，无脚本报错；Node 测试 10 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.30.5] - 2026-12-07（已完成卡片去掉删除线）

**修改者：Claude Code**

- 【已完成】卡片去掉标题的灰色和删除线，以及整张卡片变淡的效果，只保留标题前的绿色对勾。这套样式来自最早的待办清单设计；现在已完成表示验收通过的交付，需要能清楚回看，也和【历史任务】【已收藏】的显示保持一致。
- 验证：在临时副本中把两条待验收任务验收通过，已完成卡片标题为正常深色、无删除线、不透明，对勾正常显示。

### 涉及文件

- `index.html`、`src/styles/main.css`、`docs/rules/development-rules.md`

---

## [v0.30.4] - 2026-12-07（任务卡星标收藏与「已收藏」分类）

**修改者：Claude Code**

- 任务卡标题后面加星星开关：未收藏时是浅色空心星，悬停变深；点一下变成实心金星表示已收藏，再点一下取消。点星星不会打开任务详情。
- 左侧导航在「已完成」下面新增「已收藏」：列出除已删除外所有收藏的任务，最近收藏的在前，每张卡右侧标出它现在在哪一类（如「进行中」）。收藏不会移动任务，任务仍在原来的分类里。
- 把卡片拖到左侧「已收藏」也能收藏；在「已收藏」里取消星标，卡片移出时会提示。
- 收藏只是个人标记：不改任务的更新时间，不影响排序和自动归档；复制任务、周期任务的新一期都不带收藏。
- 验证：在临时副本中实测待做、进行中、待验收、历史任务的卡片收藏后都出现在「已收藏」，已删除的不出现；刷新页面后收藏仍在；取消收藏、拖拽收藏、搜索筛选、回车键不误开详情、窄屏导航均正常，无脚本报错；Node 测试 10 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.30.3] - 2026-12-07（列表最多露出 6 张，其余滚动）

**修改者：Claude Code**

- 任务区每一类列表（待做、进行中、待验收、已完成、历史任务、已删除）最多露出 6 张卡片，超过的在列表里上下滚动查看，不再把整页拉得很长。
- 高度按第 6 张卡片的实际位置计算，带报错等提醒条的卡片也能刚好露出 6 张；切换分类、窗口缩放、调整卡片字号、折叠后再展开任务板块都会重新计算；列表刷新时保留滚动位置。
- 验证：在临时副本中造了 19 条待做任务实测，列表高度刚好到第 6 张卡片底边，第 7 张需滚动；字号 125%、窗口缩到 820px 宽、折叠后再展开均按新尺寸重算；刷新列表后滚动位置不变；Node 测试 10 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/board.js`、`src/js/ui/settings.js`、`src/js/ui/main.js`、`docs/rules/development-rules.md`

---

## [v0.30.2] - 2026-12-07（任务卡细节：序号、发布者标签、任务号收纳）

**修改者：Claude Code**

- 卡片最左侧加序号 1、2、3…，表示在当前列表中的位置（窄屏隐藏）。
- 任务编号不再显示在卡片上：子任务只显示「子任务 · S3」，完整编号悬停该标识或在详情里查看。
- 「AI 发布」不再挨着优先级，改为标签栏里的「某某 发布」，带紫色圆点。
- 执行状态与「查看本次交付」统一为同高、全圆角、同字号的胶囊。
- 小头像文字改用 Arial：原字体让「AI」偏上约 6%，改后基本居中。
- 验证：在临时副本中用内置浏览器实测，序号、发布者标签、胶囊外形（高 22px、圆角一致）和头像居中均正常，无脚本报错；Node 测试 10 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/ui/board.js`、`docs/rules/development-rules.md`

---

## [v0.30.1] - 2026-12-07（已删除加时间筛选、卡片改列表、设置页重构与字号）

**修改者：Claude Code**

- 【已删除】加上与历史任务相同的时间筛选：全部 / 今日 / 本周 / 本月 / 📅 指定日期，按删除时间筛选，各按钮显示数量；指定日期的弹窗与历史任务共用，标题和快捷日期会跟着切换。
- 任务卡片改成列表：一张卡占一行，分三栏「标题与正文 | 标签与执行状态 | 时间与按钮」，上下自然对齐。标题和正文各显示 1 行，超出省略（鼠标悬停标题可看全名）；报错、审批、子任务进度等提醒条排在下面占满整行。窄屏时三栏改为上下排列。
- 设置管理改成和任务区一样的左右布局：左侧「任务类别 / 模型 / 任务规则 / 显示与提醒 / 字号 / 数据与备份」，右侧只显示选中的一类，类别和模型多了也不会把页面撑得很高。标题旁的统计条去掉，数量改在导航上看。
- 新增「字号」：任务卡片、弹窗、执行记录与交付内容三个区域分别可选 小 90% / 标准 100% / 大 110% / 特大 125%，文字和间距一起缩放；另有「恢复默认字号」。
- 验证：在临时副本中用内置浏览器实测。
  - 已删除的今日筛选为空时提示「今日暂无已删除任务」；指定日期后横幅显示「📅 2026-12-06 的已删除任务（1 条）」，历史任务的筛选不受影响。
  - 列表卡片在待做、进行中（带报错提醒条）、已删除里都对齐；窄屏上下排列正常。
  - 设置页六类切换正常；字号调到 125% 后任务卡片和弹窗按比例放大，执行记录实际为 110%，任务详情弹窗仍在一屏内；恢复默认后回到 100%。
  - 全程无脚本报错；Node 测试 10 项、Python 测试 9 项通过。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/board.js`、`src/js/ui/settings.js`、`docs/rules/development-rules.md`

---

## [v0.30.0] - 2026-12-06（任务区改为左右布局，设置管理新增三块）

**修改者：Claude Code**

- 任务区从上下排列改成左右布局。
  - 左侧是状态导航：待做事项、进行中、待验收、已完成，分隔线下是历史任务、已删除；顶部是「+ 新建事项」。右侧只显示选中那一类的卡片，卡片按宽度自动排成多列。
  - 导航上显示每类的卡片数；「待验收」有卡片时数字高亮；某类里有报错或待审批的卡片时亮红点。选中哪一类刷新后保持。
  - 卡片可以拖到左侧导航的某一项上完成移动，配合移动提醒知道卡片去了哪里。拖到原来那一类不做任何操作（以前把进行中的卡片拖回进行中会再执行一次）。
  - 历史任务的时间筛选改成卡片上方的横排按钮；任务标题旁的统计条去掉，数字改在导航上看。窄屏时导航改为顶部横排。
- 设置管理新增三块：
  - **任务规则**：已完成任务自动归档（1 / 3 / 7 / 14 / 30 天或不自动归档，默认 3 天）；已删除任务在表盘保留（7 / 30 / 90 / 180 / 365 天，默认 30 天）。界面上相关的天数说明随设置变化。
  - **显示与提醒**：主题（与顶栏按钮同步）；普通提示显示 3 / 4 / 6 / 8 秒（默认 4 秒），带「撤销」的提示显示 5 / 6 / 8 / 10 秒（默认 6 秒）。
  - **数据与备份**：显示数据文件、交付文件的位置和大小，以及最近备份时间和备份列表。可「立即备份」「导出任务清单」（Excel 可打开的表格，不含密钥）「打开备份文件夹」，并从任一备份恢复。
- 备份与恢复（本地服务新增 `data_backup.py`）：
  - 备份存放在 `workspaces/.runtime/backups/`。本地服务每天第一次运行时自动备份一次，保留最近 7 份；手动备份不自动删除。
  - 恢复前先自动备份当前数据（保留最近 5 份），恢复错了可以用它恢复回来。恢复后发起的页面自动刷新，其他已打开的页面同步拿到恢复后的内容。有任务正在后台执行时，确认弹窗会提醒等执行结束再恢复。
  - 备份包含任务、人员、类别、模板和各项设置（含模型接口密钥），不含员工工作目录里的交付文件。
- 验证：在临时副本中用内置浏览器实测。
  - 六类切换、拖到左侧导航移动（只出一条带撤销的提醒）、历史任务横排筛选、深色主题和窄屏布局都正常。
  - 修改各项设置后立即生效并写入数据库；提示时长改为 3 秒后实测约 3020 毫秒。
  - 用 Node 加载 `store.js` 验证自动归档：默认 3 天、改为 7 天、关闭自动归档、非法值回落默认，结果都符合预期。
  - 手动备份后新建一张卡片，再恢复该备份：发起页面刷新后卡片消失，另一个打开的页面同步消失；再恢复「恢复前自动备份」，卡片回来。非法备份名被拒绝。导出的表格带 BOM，Excel 可直接打开。
  - 语法检查通过；Node 测试 10 项、Python 测试 9 项通过；全程无脚本报错。

### 涉及文件

- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui/core.js`、`src/js/ui/board.js`、`src/js/ui/settings.js`、`src/js/ui/task-actions.js`
- `server.py`、`state_store.py`、`data_backup.py`（新增）
- `docs/rules/development-rules.md`

---

## [v0.29.4] - 2026-12-06（移动提醒去重）

**修改者：Claude Code**

- 一次卡片移动只出一条提示。v0.29.3 之后，手动把卡片从「待验收」移回「待做事项」会同时出现两条：原有的「已移回…」提示（带撤销）和新加的移动提醒，内容重复。
  - 现在各移动入口不再单独弹提示，把要补充的说明和「撤销」按钮并入移动提醒，例如「「任务名」任务已移动到「已完成」 · 验收通过」并带撤销按钮。
  - 涉及的入口：拖拽和「移入…」按钮、验收通过、归档和全部归档、恢复任务、删除子任务、人工执行、AI 执行和打回重做、直接交付、任务组最后一步完成，以及后台定时启动和后台交付（其他页面或服务端结算）。
  - 点「撤销」后，移回原列的提醒写「· 已撤销上一步操作」，不再叠加一条撤销提示。
  - AI 执行时卡片换列，不再另弹「已提交给…（模型）」提示，提醒里写「已派发给「X」执行」；实际使用的模型仍记在执行记录里。卡片已在「进行中」时（如再次提交），仍弹原来的提示。
  - 报错提示（带「查看处理」）仍单独显示，不与移动提醒合并。
- 显示时长：普通提示 4 秒，带「撤销」的 6 秒（原先移动提醒 2.5 秒，普通提示条长短不一）；报错提示仍为 9 秒。
- 验证：在临时副本中用内置浏览器实测，每种场景都只出现一条移动提醒。
  - 拖拽「待验收」→「待做事项」：一条，带撤销，约 6 秒；点撤销后一条「…已移动到「待验收」 · 已撤销上一步操作」，无撤销按钮，约 4 秒。
  - 验收通过、归档后恢复、人工执行、删除子任务（主任务随之移入「待验收」）、AI 执行（另有一条报错提示，符合预期）均为一条。
  - 在另一个页面移动卡片，当前页面同步后弹出一条提醒，无撤销按钮，约 4 秒。
  - 全程无脚本报错；语法检查和拆分校验通过。

### 涉及文件

- `src/js/ui/core.js`、`src/js/ui/board.js`、`src/js/ui/task-actions.js`、`src/js/ui/task-modal.js`、`src/js/ui/main.js`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.29.3] - 2026-12-06（卡片移动提醒）

**修改者：Claude Code**

- 卡片换列时，屏幕下方浮出提醒「「任务名」任务已移动到「列名」」，显示 2.5 秒。
  - 覆盖所有移动情况：手动操作、拖拽、撤销、自动归档、子任务推动主任务换列、后台结算，以及其他页面的修改。起因是删光子任务后主任务自动移进「待验收」，界面没有任何提示，看起来像主任务也被删了。
  - 同一次刷新里多张卡片移到同一列时，合并成一条「「任务名」等 N 个任务已移动到「列名」」。新建任务和彻底删除不算移动。
  - 实现方式：看板每次渲染时对比每张卡片上次所在的列，只此一处，新增的移动入口也会自动带提醒。移动提醒与原有提示条（含「撤销」）上下叠放、互不覆盖。
- 验证：在临时副本中用内置浏览器实测。
  - 执行任务、移入待做、归档后撤销、删除和恢复子任务，主任务随之移到「待验收」和「进行中」，都同时弹出对应提醒。
  - 在另一个页面恢复任务，当前页面在下次同步时弹出提醒。
  - 实测每条提醒显示约 2.5 秒；首次打开页面不弹提醒；全程无脚本报错。Node 测试 10 项通过。

### 涉及文件

- `src/js/ui/core.js`、`src/js/ui/board.js`、`src/styles/main.css`、`index.html`、`docs/rules/development-rules.md`

---

## [v0.29.2] - 2026-12-06（任务卡标签统一外观）

**修改者：Claude Code**

- 任务卡片的标签行统一成同一种胶囊样式：类别、员工、未配置模型提醒、已产出、定时 / 周期、期次、任务组进度、轮次标签，现在高度、圆角、字号、底色和边框都一样，只用前面的小圆点或头像区分类型；定时 / 周期标签自带 ⏰ 🔁 图标，不另加圆点。只影响任务卡，人员卡片的模型标签不变。
- 员工已绑定模型时，任务卡和选择员工的下拉框都不再显示模型名；未绑定时任务卡显示橙色的「未配置模型」提醒，下拉框在员工名后标注「[未配置模型]」。执行提示、审批单和执行记录里仍写明实际使用的模型。
- 验证：在临时副本中用内置浏览器查看浅色和深色主题，测试了已绑定模型、未绑定模型、定时任务、周期任务、任务组几种卡片，确认标签高度都是 22px、圆角和字号一致。

### 涉及文件

- `src/js/ui/board.js`、`src/js/ui/core.js`、`src/styles/main.css`、`index.html`

---

## [v0.29.1] - 2026-12-06（界面脚本按板块拆分）

**修改者：Claude Code**

- 原 `src/js/ui.js`（11393 行）按页面板块拆成 `src/js/ui/` 下 13 个文件，最大的 `task-modal.js` 约 1800 行。功能和交互不变。
- 拆分由脚本完成，不是手工搬运：先分析每个变量和函数被哪些板块使用。只在一个板块用的随板块走；多个板块共用的可变状态改为 `S.变量名`；跨文件调用的函数通过 `Workbench.uiParts` 登记和转发。原来 1700 行的 `bindEvents()` 拆回各板块的 `bindXxxEvents()`，`main.js` 按原顺序依次调用。
- 验证：
  - 静态检查 13 个文件全部通过：语法正确，没有找不到的名字，没有重复声明，跨文件调用都有对应登记。
  - 自动测试全部通过：Node 10 项、Python 9 项。
  - 在临时副本里用内置浏览器逐个板块实测，全程无脚本报错：
    - 视图切换和任务详情弹窗各页签；新建任务；新建两步任务组并保存；模板挑选和模板管理。
    - 搜索、「已完成」筛选菜单、历史任务时间筛选和日期弹窗，以及快捷键 N。
    - 从页面执行 AI 任务，由服务端结算成报错，「按说明重新执行」后为第 1 轮 Step 2；历程页签、标记已人工接手；删除、恢复、两步彻底删除。
    - 人员新建和编辑弹窗、头像裁剪；配置模型弹窗和厂商详情；新增任务类别。
    - 工具清单、音色目录、NewsFlash 模板、数据表盘刷新、首页背景图裁剪；两个页面之间的改动同步。

### 涉及文件

- 新增：`src/js/ui/` 下 `core.js`、`dashboard.js`、`tools.js`、`market.js`、`board.js`、`members.js`、`settings.js`、`task-create.js`、`task-group.js`、`task-actions.js`、`task-history.js`、`task-modal.js`、`main.js`
- 删除：`src/js/ui.js`
- 修改：`index.html`、`docs/rules/development-rules.md`

---

## [v0.29.0] - 2026-12-06（数据统一存到本地服务，后台结算移到服务端）

**修改者：Claude Code**

- 数据统一存到本地服务：任务、人员、模板、模型配置等不再保存在浏览器 `localStorage`，改存 `workspaces/.runtime/workbench.db`。页面启动时读取，改动带版本号提交，并每 3 秒拉取其他页面和后台的改动。解决了浏览器存储写满后静默丢数据，以及多个页面互相覆盖的问题。
- 保存冲突处理：两个页面（或页面与后台）改了同一任务的不同字段时自动合并；改到同一处时以先保存的为准，页面提示「这次修改没有保存」。本地服务断开时页面底部常驻提示，恢复后自动补存。
- 旧数据迁移：升级后第一个带着任务数据打开的浏览器自动导入，只导入一次，浏览器里的旧数据保留作备份。
- 后台结算移到服务端：定时任务直接读取数据库正本调度；后台任务的进度、审批、报错、交付进待验收、周期任务复制下一期都由本地服务写回卡片，浏览器关着也照常推进。修复了浏览器关闭多天时，周期任务每天在同一张卡片上重复执行的问题。浏览器不再巡检定时任务，也不再推送 `schedules.json` 调度副本。
- 业务规则只有一份：本地服务通过内置 Node 运行与浏览器相同的 `store.js`，新增 `settlement.js`（原 `ui.js` 中的结算逻辑，去掉界面部分）。
- 轮次编号统一：只由 `store.js` 按「交付才开新一轮」判定，删除 `server.py` 中另一套编号逻辑。修复了服务端编号与卡片编号不一致（服务端曾把首次执行编为 Step 2、定时触发强制开新轮）的问题。
- `jobs.json` 读取失败时另存备份并在黑窗口报错，不再静默清空。修复了定时任务读取团队成员时把列表当字典导致后台任务报错的问题。`workspaces/.runtime/` 不再对外提供静态访问。
- 验证：Python 9 项（含浏览器关闭时定时执行 → 交付 → 下一期建卡全流程、启动失败不重复派发、损坏文件备份）、Node 10 项（含编号规则与冲突合并）全部通过。在临时副本中用内置浏览器实测：双页面同步与冲突提示、断线提示与恢复补存、从页面执行 AI 任务由服务端结算报错并重试（第 1 轮 Step 1 → Step 2，与产出目录一致）、旧数据迁移。未用真实模型跑通一次成功交付。

### 涉及文件

- 新增：`state_store.py`、`store_ops.py`、`store_ops.cjs`、`src/js/state-sync.js`、`src/js/settlement.js`
- 修改：`server.py`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`src/js/app.js`、`index.html`、`src/styles/main.css`、`tests/`、`AGENTS.md`、`docs/rules/development-rules.md`

---

## [v0.28.72] - 2026-12-06（主管发布权限与审批权限分档）

**修改者：6.2sol**

- AI 主管的「主管发布任务权限」分为「自动建卡」与「自动执行」。自动建卡将必做子任务加入待做；自动执行由打开的工作台对账后，复用既有执行入口立即启动，子任务进入进行中。
- 新增「主管审批权限」，分为「自动审批」与「人类审批」，与发布权限独立设置。人员档案表单新增两组选项，人员卡片展示当前档位。
- 自动审批：自动执行的子任务出现审批或报错时，先交给发布主管评议。主管可批准、驳回、给出一次重试意见或转交负责人，意见记入主任务的子任务记录。项目外改动、删除、付款、密钥、正式上线等事项，批准后再次出现的同一审批，以及按主管意见重试后仍失败的报错，直接转交负责人。
- 人类审批：沿用现有审批与报错弹窗，由负责人处理。
- 主管批准仅承接当前申请，后端对「向我申请」档位临时按「仅重要事项申请」放行一次，不改变员工档案权限。
- 旧主管档案默认迁移为「自动建卡 / 人类审批」，已挂起的历史审批继续在原入口处理。
- 通过 7 项任务状态回归（含旧档案迁移、主管评议同一事件只认领一次）与 5 项后台派发回归。尚未做浏览器端实测。

### 涉及文件

- `AGENTS.md`、`index.html`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`server.py`、`agent_runtime.py`、`docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`、`tests/`

---

## [v0.28.71] - 2026-12-06（后台派发去重与人工验收）

**修改者：Codex**

- 手动后台提交按任务、执行日志和审批申请去重。浏览器收到不确定的提交结果时，重发同一请求并核对后台记录。
- 后台任务与定时槽位一起落盘，任务登记成功后再更新调度表。登记前中断的槽位仍可派发，登记后调度表写入失败的槽位可从任务记录对账。
- 新增「待验收」栏。AI 交付、人工提交以及任务组最后一步完成后进入待验收，弹窗确认后才进入「已完成」。周期任务交付时独立创建下一期。
- 补充仓库根目录 Agent 指引，记录本地个人和面试展示的产品范围及安全加固暂缓的决定。
- 通过 4 项后台回归、5 项任务状态回归及隔离 Chrome 验证。覆盖并发提交、中断后对账、提交验收、取消确认和确认通过。

### 涉及文件

- `AGENTS.md`、`server.py`、`index.html`、`src/js/gemini.js`、`src/js/store.js`、`src/js/ui.js`、`src/styles/main.css`、`docs/rules/development-rules.md`、`tests/`

---

## [v0.28.70] - 2026-12-06（分段配音音色目录）

**修改者：6.2sol**

- 调用工具的「分段配音」卡片新增「查看音色」。按 Gemini、Qwen、Piper 查看或搜索音色，点卡片复制可填入 `voice` 的名称。
- 收录 Gemini 的 30 个预置音色和 Qwen3-TTS Flash 的 48 个系统音色。Piper 从当前本机安装的模型读取。
- Qwen 分段配音支持包含空格的系统音色名，如 `Eldric Sage`。

### 涉及文件

- `index.html`、`src/js/narration-voices.js`、`src/js/ui.js`、`src/styles/main.css`、`server.py`、`agent_runtime.py`

---

## [v0.28.69] - 2026-12-06（NewsFlash 原生 1080p 横屏排版）

**修改者：6.2sol**

- 将 NewsFlash 横屏设计尺寸从 1280×720 改为 1920×1080，按最终画面的像素数设置字号、间距和动效位移。
- 横屏字幕沿用原成片的视觉比例，明确设为 48 px 白字、6 px 黑描边、底边距 90 px。字幕仍按时间轴逐帧显示。

### 涉及文件

- `remotion_studio/src/compositions/NewsFlash.tsx`

---

## [v0.28.68] - 2026-12-06（NewsFlash 组件代码一键复制）

**修改者：6.2sol**

- NewsFlash 的「组件代码」页新增「一键复制」。源码加载后可将整个文件复制到剪贴板。

---

## [v0.28.67] - 2026-12-06（调用工具可查看 Remotion 模板）

**修改者：6.2sol**

- 「调用工具」的 Remotion 动效视频卡片右侧新增「查看模板」。选择 NewsFlash 后，可查看默认设置与组件代码。
- 查看时直接读取项目内的 `Root.tsx` 与 `NewsFlash.tsx`，后续修改模板后可重新打开查看。

### 涉及文件

- `index.html`、`src/js/ui.js`、`src/styles/main.css`

---

## [v0.28.66] - 2026-12-06（分段配音和配音时间轴）

**修改者：6.2sol**

- 「分段配音」按分镜的 `scene_id` 合成 Piper、Qwen 或 Gemini WAV。片段存于过程资料，按朗读文本、模型和音色复用，支持指定段落重配。
- 「生成配音时间轴」拼接完整人声 WAV，按累计采样位置计算画面帧，生成兼容 NewsFlash 的时间轴 JSON 和 SRT。逐句字幕使用工作台现有的本地 Whisper。
- 工具目录展示两个新工具。任务明确要求两者时，验收检查 WAV、时间轴 JSON 和 SRT 是否齐全。
- 本地验证三段中文的 Piper、Whisper 与时长计算。Qwen 和 Gemini 通过模拟提供方验证调用与结果处理。

### 涉及文件

- `narration_workflow.py`、`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`index.html`

---

## [v0.28.65] - 2026-12-05（任务看板新增模板管理）

**修改者：6.2sol**

- 任务看板的类别筛选左侧新增「模板管理」，可切换查看任务模板和模板组。
- 可编辑任务模板的名称和配置，也可编辑模板组的名称、步骤、顺序和组内引用。保存时更新原模板，已从模板创建的任务独立保留。
- 两类模板均可在列表中确认删除，使用模板和从模板新建的入口沿用原流程。

### 涉及文件

- `index.html`、`src/js/ui.js`、`src/js/store.js`、`src/styles/main.css`

---

## [v0.28.63] - 2026-12-05（任务组执行与模板引用修复）

**修改者：6.2sol**

- 派发时使用当步正文、指派和执行参数。人工步骤使用「完成本步」，所有步骤完成后整组才进入「已完成」。执行中、待审批和已完成步骤的修改受状态限制。
- 组内引用可选「不接力」「继承上一步」和「指定前序步骤」。解析时只接力本轮交付，失效或越序的引用会提示重新选择。组内素材复制到本次执行目录，保留来源和分组。
- 整组重跑从第一步开启新一轮，保留旧日志和旧交付。模板可套用到尚未执行的当前组，也可单独新建；外部素材按模板要求重新绑定。
- Remotion 可按同名稿件和音轨识别多组素材。配对有歧义或缺少某组视频时，任务进入报错。

### 涉及文件

- `index.html`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`src/js/task-inputs.js`、`server.py`、`agent_runtime.py`、`task_inputs.py`、`docs/rules/development-rules.md`

---

## [v0.28.64] - 2026-12-05（任务跟随员工绑定模型）

**修改者：Codex**

- 新建任务、任务详情、任务组和模板只维护员工指派。员工下拉列表仍显示模型，模型在人员档案中设置。
- 已有任务下一次执行时使用员工当前绑定的模型，兼容旧数据中的任务级模型字段。历史模型和追加轮次使用的原模型继续保留。
- 手动执行与后台定时采用相同的绑定规则。移除已绑定模型后，员工需要重新选择模型。
- 将 OpenAI 模型纳入员工模型池，并修正后台定时的厂商路由。

### 涉及文件

- `index.html`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`src/styles/main.css`、`server.py`、`docs/rules/development-rules.md`

---

## [v0.28.62] - 2026-12-05（组内引用悬空时回落自动继承上一步）

**修改者：deepseekflash1017**

- 现象：从任务组里删掉 T1、再导入新的 T1 后，T2 的引用仍指向旧 T1，执行时读不到新 T1 的产出。
- 根因：`groupRefs` 存的是步骤 **id**，删旧 T1 后 T2 里还留着旧 id；`buildGroupRefInputs()` 因为"引用数组非空"就不触发自动继承，而解析旧 id 又找不到步骤，最终输入为空。
- 修复：解析前先剔除**不存在或指向自己**的引用 id；剔除后为空且不是第一步时，按既有规则自动继承上一步的交付。
- 效果：删步骤、重建步骤、套用模板后遗留的悬空引用不会再让下游"空手执行"，会静默回落到上一步产出。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.28.61] - 2026-12-05（模型厂商归属改为「名字优先」，修 deepseek-v4-pro 被归到阿里云）

**修改者：deepseekflash1017**

- 问题：`deepseek-v4-pro` 在模型选择器里被归到「阿里云」。原因是 `getModelProvider()` 先查各家配置的模型清单，而阿里云百炼的模型列表本身也上架了 DeepSeek 等第三方模型，命中就把厂商判成了 `aliyun`。
- 修复：名称能明确判定厂商时**优先按名称判定**——`deepseek*` → DeepSeek、`gpt*/o1-/o3-/o4-/tts-1*` → OpenAI、`qwen*/wan*/paraformer*` → 阿里云、`agy:*` → AGY；名称判不出来的才回落到"在谁的列表里"。
- 验证：`deepseek-v4-pro / deepseek-chat → deepseek`、`qwen-max → aliyun`、`gpt-4o → openai`、`gemini-4-hydrogen → gemini`、`agy:* → agy_cli`。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.28.60] - 2026-12-05（人员档案的默认模型选择器新增按厂商筛选）

**修改者：deepseekflash1017**

- 模型池里混了 Gemini / DeepSeek / 阿里云 / AGY / OpenAI 各家模型，选择默认模型时一屏铺开很难找。
- 人员档案「默认使用模型」左侧新增筛选列：**全部 / Gemini / GPT / 阿里云 / DeepSeek / AGY**，每项显示该厂商的模型数量，没有模型的厂商不显示。
- 分组依据 `getModelProvider()`：`openai → GPT`、`aliyun → 阿里云`、`deepseek → DeepSeek`、`agy_cli → AGY`、其余归 Gemini。
- 切换筛选不会改动已选模型（选中项不在当前筛选内时也保留），只有在池里彻底找不到时才回落到第一个。

### 涉及文件
- `index.html`、`src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.28.59] - 2026-12-05（改任务组卡片的指派时同步写回当前步骤）

**修改者：deepseekflash1017**

- 问题：任务组卡片上的 `assigneeId` 只是"当前步骤"的镜像，改动它不会影响 `groupItems[i].assigneeId`；推进到下一步时又被步骤自身的指派覆盖，表现为"换了人却不生效"（如把第 3 步的配音员工换掉，执行时仍是原员工）。
- 修复：`updateTask()` 在 `task.isGroup` 且更新 `assigneeId` 时，同步把 `assigneeId` 与 `modelId` 写进当前步骤（`groupIndex` 指向的那一步）。
- 效果：在「任务信息」里直接改组卡指派人 = 改当前步骤的指派人，两个层级不再各改各的；其它步骤仍需按步编辑。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.28.58] - 2026-12-05（新增 OpenAI 供应商：GPT 模型与语音合成入口）

**修改者：deepseekflash1017**

- **服务端**：新增 `DEFAULT_OPENAI_BASE_URL`；`normalize_provider` 支持 `openai`；`resolve_provider_credentials` 增加 OpenAI 分支（`OPENAI_API_KEY` / `OPENAI_BASE_URL` 或前端传入）；新增代理路由 `/api/openai`、`/api/openai/models`、`/api/openai/speech`（`/speech` 转发到 `/v1/audio/speech`，为语音合成预留）。
- **前端配置**：新增 `workbench_openai_config_v1` 配置（Key / Base URL / 代理 / 已启用模型 / 已拉取模型），`getModelProvider` 与模型池合并逻辑支持 OpenAI，模型名启发式识别 `gpt*`、`o1/o3/o4*`、`tts-1*` 等。
- **界面**：「配置模型」新增 **OpenAI** 卡片（`AI` 徽标），可填 Key、Base URL，点「🔄 拉取账号可用模型」拉取 GPT/图片/语音模型列表，再逐个添加进模型池；卡片显示已配置状态与模型数量。
- **对话链路**：`normalizeProvider`、`getProviderConfig`、`resolveModelId`、请求分发均支持 `openai`，复用 OpenAI 兼容的 `chat/completions`（`requestDeepSeek` 抽了 provider 分支）。
- 待办：OpenAI **TTS 合成实现**（`/api/openai/speech` 已就绪，还差后端调用与云端配音分支接入）。

### 涉及文件
- `server.py`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`index.html`、`docs/logs/project-log.md`

---

## [v0.28.57] - 2026-12-05（语音合成报错附带实际请求地址）

**修改者：deepseekflash1017**

- 403 `Endpoint.AccessDenied` 排查时看不出请求打到了哪个端点，容易把"专属工作空间地址"和"公网地址"搞混。
- `_post()` 失败时在报错末尾追加 `实际请求：{endpoint}`，配合原有的错误码翻译，可直接判断是端点不匹配还是 Key 权限问题。

### 涉及文件
- `dashscope_tts.py`、`docs/logs/project-log.md`

---

## [v0.28.56] - 2026-12-05（云端配音忽略非 TTS 模型）

**修改者：deepseekflash1017**

- 问题：「阿里云配音」员工的默认模型是 `deepseek-flash`（对话模型），云端配音直接把模型名带进语音合成接口，必然失败。
- 修复：
  - 后端 `_run_cloud_tts_generation()` 校验模型名必须含 `tts`，否则回落到 `qwen3-tts-flash`；
  - 前端 `gemini.js` 在云端配音时优先取员工默认模型里的 TTS 模型，取不到就用 `qwen3-tts-flash`。
- 效果：即使员工默认模型仍是对话模型，云端配音也会自动使用正确的语音模型，不会再把 `deepseek-flash` 发给 TTS 接口。

### 涉及文件
- `agent_runtime.py`、`src/js/gemini.js`、`docs/logs/project-log.md`

---

## [v0.28.55] - 2026-12-05（移除 CosyVoice，云端配音统一改用 Qwen-TTS）

**修改者：deepseekflash1017**

- 按负责人要求，`dashscope_tts.py` **整体重写**：删除 CosyVoice 的 `SpeechSynthesizer` 接口、`longxiaochun` 音色与相关分支，只保留 Qwen-TTS（`/api/v1/services/aigc/multimodal-generation/generation`），默认 `qwen3-tts-flash` + `Cherry`，按 550 字自动分段后拼接。
- 能力类型文案改为 **「☁️ 云端配音（Qwen-TTS）」**，表单说明同步更新；`member.dashscopeModel` → 员工默认模型 → `qwen3-tts-flash` 的优先级保持不变。
- 错误提示改为针对 Qwen-TTS 的措辞（403 提示核对业务空间/开通状态或改用默认端点）。
- 保留 `src/js/store.js` 里 `cosyvoice` 的厂商识别（仅用于把这类模型 ID 归到阿里云），不影响任何功能。

### 涉及文件
- `dashscope_tts.py`、`agent_runtime.py`、`index.html`、`src/js/ui.js`、`src/js/gemini.js`、`docs/logs/project-log.md`

---

## [v0.28.54] - 2026-12-05（云端配音支持 Qwen-TTS 系列，模型改取员工默认模型）

**修改者：deepseekflash1017**

- `dashscope_tts.py` 现在同时支持两套接口：
  - `cosyvoice-*` → `POST {origin}/api/v1/services/audio/tts/SpeechSynthesizer`；
  - `qwen*`（如 `qwen3-tts-flash`）→ `POST {origin}/api/v1/services/aigc/multimodal-generation/generation`，按官方 600 字上限以 **550 字**自动分段，逐段合成后拼接为单个 wav。
- 云端配音的模型名优先级改为：`member.dashscopeModel` → **员工默认模型** → `cosyvoice-v3-flash`。这样把 `qwen3-tts-flash` 设为该员工默认模型即可直接使用，不必额外加输入框。
- 音色按模型自动选择默认：Qwen 系列 `Cherry`，CosyVoice 系列 `longxiaochun`；仍可用 `member.dashscopeVoice` 覆盖。
- 接口补上 `language_type: Chinese`，中文读音更稳。

### 涉及文件
- `dashscope_tts.py`、`agent_runtime.py`、`src/js/gemini.js`、`docs/logs/project-log.md`

---

## [v0.28.53] - 2026-12-05（模型拉取列表支持关键词搜索）

**修改者：deepseekflash1017**

- 阿里云等厂商一次能拉回两百多个模型，下拉框里翻找效率太低。
- 「配置模型 → 添加模型」下拉上方新增搜索框：输入关键词（如 `qwen`、`max`、`tts`、`vl`）即时过滤，匹配 id 与显示名，不区分大小写。
- 分组标题会显示匹配数量（`匹配「qwen」的模型（12 / 236）`），无结果时给出「没有匹配的模型」占位提示。
- 切换厂商或重新打开配置页时自动清空搜索词。

### 涉及文件
- `index.html`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.52] - 2026-12-05（CosyVoice 错误码翻译：403/401/404 给出可执行排查提示）

**修改者：deepseekflash1017**

- 现象：云端配音报 `403 {"code":"Endpoint.AccessDenied","message":"Workspace endpoint access denied."}`，原始报文对用户没有指导意义。
- 新增 `_explain_error()`：按 HTTP 状态与阿里云错误码翻译成排查建议——
  - `403 Endpoint.AccessDenied`：API Key 与工作空间端点不匹配，或该空间未开通语音模型，建议核对 Key 所属业务空间或改用默认端点；
  - `401 / InvalidApiKey`：Key 无效或失效；
  - `Unpurchased / Forbidden`：模型未在百炼控制台开通；
  - `404`：接口地址或模型名不对。
- 原始报文保留在提示末尾，便于对照。

### 涉及文件
- `dashscope_tts.py`、`docs/logs/project-log.md`

---

## [v0.28.51] - 2026-12-05（任务组输入改为执行前实时解析，修掉"重新执行仍引用失败"）

**修改者：deepseekflash1017**

- 现象：给 T2 加上自动继承后，重新执行依旧报「缺少引用的新闻材料」，`过程资料/inputs` 根本没有生成。
- 根因：组内引用只在**推进到该步骤的那一刻**由 `advanceGroupStep` 计算一次并写进 `task.inputs`；T2 早就是"当前步骤"，之前算出来的是空数组，之后点「重新执行」只是原样复用这份过期输入，不会重算。
- 修复：
  - `buildGroupRefInputs()` 从 store 导出；
  - `buildTaskExecutionContext()` 在任务组场景下，**每次执行前**按当前步骤的 `groupRefs` 重新解析（含未声明时自动继承上一步），与已有手动输入去重合并后再发给服务端。
- 验证：用"查新闻（已交付 结果展示/新闻.md）→ 改口播稿（未声明引用）"的构造数据调用，正确解析出 1 条输入并指向 T1 的运行目录；`过程资料/*` 不会被当作配音稿传入。

### 涉及文件
- `src/js/store.js`、`src/js/gemini.js`、`docs/logs/project-log.md`

---

## [v0.28.50] - 2026-12-05（任务组模板保留组内引用关系，套用时重映射 id）

**修改者：deepseekflash1017**

- 问题：v0.28.43 为了规避"步骤 id 会重新生成"而把模板里的 `groupRefs` 整个清空了，导致从模板组新建后 **前序引用关系全部丢失**，得手工重勾。
- 修复：思路改为"**保留关系、应用时重映射**"——
  - 保存模板时保留每个步骤的 id 与 `groupRefs`（仅清 `status` / `logId` / `delivery` / `inputs`）；
  - 新增 `materializeGroupTemplate()`：套用模板时先为每个步骤生成新 id，建立「旧 id → 新 id」映射，再把 `groupRefs` 逐条翻译到新 id，同时重置运行状态。
- 验证：三步模板（写稿 / 配音引用写稿 / 渲染引用写稿+配音）连续套用两次，两次实例的引用都正确指向各自的新步骤 id，状态与交付字段均已清空。
- 注意：v0.28.43 ~ v0.28.49 期间保存的旧模板引用已被清空，需要重新保存一次。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.49] - 2026-12-05（交付格式改为无条件按正文执行，不再依赖正则判定才提示）

**修改者：deepseekflash1017**

- 负责人指出：格式要求本就写在任务正文里，AI 完全看得到，不该靠 Python 正则来判断"要不要 Word"。
- 调整：系统提示词**无条件**加入交付格式铁律——「要求 Word / Excel / PPT / PDF 时必须调用对应工具真实产出，不得用 Markdown 或纯文本代替；份数、文件名、字体、说明位置逐条照做，做不到按报错流程说明，不要自行降级」。
- `requires_word_file()` 的职责收窄为**事后校验**（检查是否真的产出了 `.docx`），不再作为"要不要告诉 AI"的开关；即使正则漏判，AI 也已收到通用铁律。
- 保留 v0.28.48 的边界修复，避免校验环节继续漏判。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.48] - 2026-12-05（修复 Word 交付要求识别失败：中文紧跟「word」时漏判）

**修改者：deepseekflash1017**

- 现象：T1 的任务正文写了「输出为【两份 word文档】……微软雅黑」，却只交了一份 `.md`（`今日经济与科技新闻简报_20261205.md`），既没分两份，也没导出 Word。
- 根因：`requires_word_file()` 用 `\bWord\b` 做边界判断。中文在正则里属于 `\w`，`word文档` 中 `word` 后面紧跟「文」**没有词边界**，因此整条要求被判定为"不需要 Word"——既不注入 Word 导出指引，也不校验 `.docx` 交付。
- 修复：用 `(?<![A-Za-z])word(?![A-Za-z])` 替代 `\b`（中文/符号都视为边界），并把 `word 文档`、`以 word 格式`、`整理成 DOCX` 等组合补齐。
- 验证：用负责人原句「输出为【两份 word文档】……」及 7 组正反例回归，全部判定正确。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.47] - 2026-12-05（任务组未声明引用时自动继承上一步产出）

**修改者：deepseekflash1017**

- 问题：TestGroup2 的「新闻改口播稿」执行时报「缺少引用的新闻材料」，本任务目录与「过程资料」全空。原因是该步骤没有声明组内引用，`buildGroupRefInputs` 返回空数组，输入完全没挂载；AI 又读不到同级上一步的产出（被沙盒路径拦截保护挡住），只能空手报错。
- 修复：`buildGroupRefInputs()` 在**未声明任何组内引用**时，自动继承**紧邻的上一步**的交付（优先 `delivery` 快照，其次执行日志）；只要上一步有交付，就会作为本轮输入挂载。
- 语义：相邻步骤默认串联（上一步产出自动作为下一步输入）；需要引用更早的步骤（如第 3 步引用第 1 步）时仍然手动勾选，手动声明永远优先。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.28.46] - 2026-12-05（修复任务卡快捷操作按钮溢出）

**修改者：deepseekflash1017**

- 问题：卡片底部快捷按钮增加到 5 个（编辑组 / 下一步 / 标记完成 / 移入待做 / 删除）后，操作区不能换行、按钮内文字被挤成两行，最右侧「删除」被卡片裁掉。
- 修复：
  - `.task-quick-actions` 改为可换行、可收缩（`flex-wrap: wrap`、`min-width: 0`、右对齐）；
  - `.task-meta` 允许换行，时间戳固定不收缩；
  - `.quick-move-btn` 加 `white-space: nowrap` 与 `flex: 0 0 auto`，按钮不再被压扁；
  - 组卡按钮文案缩短为「✏️ 编辑组」「▶ 下一步」，减少占用宽度。

### 涉及文件
- `src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.45] - 2026-12-05（任务组步骤列表显示引用声明）

**修改者：deepseekflash1017**

- 「修改任务组」的步骤行元信息现在会追加引用情况：已声明的显示 **「引用 第1步、第2步」**，没声明的显示 **「未声明引用」**。
- 目的是让"配音读不到稿子""渲染拿不到音轨"这类问题在点执行之前就能看出来，不用逐个点「编辑」翻引用区。

### 涉及文件
- `src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.44] - 2026-12-05（任务与任务组补上删除入口）

**修改者：deepseekflash1017**

- 问题：卡片上的操作为「执行 / 标记完成 / 归档 / 打回」，只有废纸篓里的卡能看到「彻底删除」，正常卡片**没有删除入口**，任务组同样没有。
- 修复：
  - 快捷按钮行新增 **「删除」**（悬停红色），把任务移入废纸篓；
  - 「更多操作」菜单新增 **「🗑 删除任务（移入废纸篓）」**；
  - 废纸篓里仍保留「恢复任务」与「彻底删除该任务」，形成两级删除：**移入废纸篓（可恢复）→ 彻底删除（不可恢复）**。

### 涉及文件
- `src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.28.43] - 2026-12-05（任务组模板彻底剥离运行痕迹与文件引用）

**修改者：deepseekflash1017**

- 问题：存模板时只清了 `status` / `logId` / `delivery`，但 `inputs`（引用产出文件）与 `groupRefs`（组内前序引用）被原样带走——套用模板后新组的步骤会指向**原任务那一次的目录**（`workspaces/.../round3_step2/结果展示/xxx.md`），引用会指向别人的旧文件甚至已删除的路径；`groupRefs` 存的是原步骤 id，新组重新生成 id 后会全部悬空。
- 修复：`normalizeGroupTemplate()` 现在把每个步骤的 `id`（重新生成）、`status`、`logId`、`delivery`、`inputs`、`groupRefs` 全部清空/重置，模板只保留"怎么配"——标题、正文、优先级、类别、指派人、模型、音频输出方式、视频提示素材。
- 影响：之前已存下的模板仍带脏数据，需要删除后重新保存。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.28.42] - 2026-12-05（任务组卡片操作改为「保存为模板组」，避免存成单任务模板）

**修改者：deepseekflash1017**

- 问题：任务组卡片沿用普通任务的「📋 保存为模板」，点了只把组卡的标题/正文存成**单任务模板**（`workbench_task_templates_v1`），步骤全丢，用户在模板组里自然找不到。
- 修复：`task.isGroup` 时操作菜单改为 **「🗂 保存为模板组」**，直接调用 `saveGroupTemplate` 存组名 + 全部步骤到 `workbench_group_templates_v1`，与组编辑器里的「💾 存为模板组」同一份数据。
- 普通任务仍保留「📋 保存为模板」不变。

### 涉及文件
- `src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.41] - 2026-12-05（任务组模板：存为模板组 / 使用模板组）

**修改者：deepseekflash1017**

- 任务组编辑器新增 **「💾 存为模板组」**：把当前组名与全部步骤存成模板（`workbench_group_templates_v1`），步骤会剥掉完成状态、执行日志与交付快照，只保留标题、正文、指派人、模型、引用、音频输出方式等配置。
- 新增 **「🗂 使用模板组」**：弹出模板列表，点「使用」即把模板的组名与步骤填进当前任务组（未保存的编辑会被替换），可在列表里直接删除模板。
- 新建任务组时走同一入口：打开组编辑器 → 「🗂 使用模板组」→ 选一个模板 → 继续调整或保存。
- 空组名或没有步骤时会拦下并提示，不会存出空模板。

### 涉及文件
- `index.html`、`src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.40] - 2026-12-05（任务组可修改基础信息：名称）

**修改者：deepseekflash1017**

- 「修改任务组」页签顶部新增**任务组名称**输入与「保存名称」按钮，可以直接改组名；保存后刷新看板与详情页，仍停留在该页签。
- 走 `updateTaskGroup(taskId, { title, items })`，步骤列表原样传回，完成状态与交付快照不会丢；`runTitle` 按当前步骤自动重算。
- 空名称会被拦下并提示；输入框加了自适应宽度避免窄屏挤压按钮。

### 涉及文件
- `index.html`、`src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.28.39] - 2026-12-05（接入云端配音能力类型：阿里云 CosyVoice）

**修改者：deepseekflash1017**

- 新增 `dashscope_tts.py`：按官方 HTTP 非实时接口 `POST {origin}/api/v1/services/audio/tts/SpeechSynthesizer` 合成，取 `output.audio.url` 再下载为本地 `.wav`；`normalize_origin()` 自动剥离 `/api/v1`、`/compatible-mode/v1` 等后缀。
- 新增员工能力类型 **`cloud_tts`（☁️ 云端配音 · CosyVoice）**，与本地配音并列；运行时新增 `_run_cloud_tts_generation()`，复用同一套稿件解析、分段与合并逻辑，仅合成环节改为调接口。
- 参数默认：模型 `cosyvoice-v3-flash`、音色 `longxiaochun`，可用成员档案的 `dashscopeModel` / `dashscopeVoice` 覆盖（暂未做界面输入框）。
- 前端载荷在 `cloud_tts` 时强制 `provider=aliyun`，API Key / Base URL / DashScope 原生地址全部取「配置模型 → 阿里云百炼」，不依赖成员所选模型。
- **注意**：`cosyvoice-v3.5-plus` / `v3.5-flash` 官方说明**不支持系统音色**，必须先做音色复刻或音色设计拿到自定义 voice id，否则接口会报错；默认档位因此选用 `v3-flash`。
- 尚未实测（本机没有阿里云 Key），首次调用如失败会原样返回接口报文便于定位。

### 涉及文件
- `dashscope_tts.py`（新增）、`agent_runtime.py`、`src/js/gemini.js`、`src/js/store.js`、`src/js/ui.js`、`index.html`、`docs/logs/project-log.md`

---

## [v0.28.38] - 2026-12-05（阿里云配置新增 DashScope 原生地址字段）

**修改者：deepseekflash1017**

- 阿里云的「对话 Base URL」与「原生接口地址」本来是两个东西：对话走 OpenAI 兼容的 `/compatible-mode/v1`，语音合成 / 万相视频走 `/api/v1/...`；此前只配一个地址，用中转跑对话时原生接口也会被带到中转上。
- 「配置模型 → 阿里云百炼」新增 **DashScope 原生地址** 输入（默认 `https://dashscope.aliyuncs.com`，仅阿里云面板可见），与 Base URL 分开保存；留空则回落到默认值。
- 链路打通：`getAliyunConfig` / `setAliyunConfig` 持久化 `dashscopeUrl` → 请求载荷新增 `dashscopeUrl` → 服务端两条执行入口透传为 `native_base_url` → `run_agent_task` 新增同名参数，万相视频调用优先使用它。
- 为后续接入 CosyVoice 等原生语音接口预留了同一入口。

### 涉及文件
- `index.html`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`server.py`、`agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.37] - 2026-12-05（取消配音朗读清洗，改为原样朗读以暴露问题）

**修改者：deepseekflash1017**

- 采纳负责人意见：配音前清洗会把稿子里的问题"洗干净"，反而看不出上游写错了什么。**取消清洗**。
- 配音链路（云端 TTS、本地 Piper、`synthesize_speech` 工具、引用文稿解析）不再调用 `_strip_markdown_for_speech()`，稿子原文直接朗读，仅做首尾空白与纯分隔线的整理。
- 后果（预期）：稿子里的 `#`、`**`、`---`、日期/字数等元信息、「（约 45 秒）」括号备注都会**被念出来**，问题会直接暴露在音频里。
- 写稿侧的《口播稿 / 配音稿交付规范》（v0.28.36）保留——问题应在写稿阶段解决，而不是靠下游掩盖。
- `_strip_markdown_for_speech()` 仅保留给「播音稿↔转写文本对齐」与「视频提示词」两处内部用途，不影响配音。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.36] - 2026-12-05（口播稿改为源头治理：写稿阶段禁止输出说明性文字）

**修改者：deepseekflash1017**

- 采纳负责人意见：不该靠配音时"洗"掉说明，而应让**写稿那一步就产出干净正文**。
- 系统提示词新增条件注入：任务标题/正文命中「口播稿 / 配音稿 / 播报稿 / 朗读稿 / 解说词 / 口播文案」时，自动附加《口播稿 / 配音稿交付规范》——
  - 只写要念出口的文字，按自然段、段间空一行；
  - 禁止标题、日期、条数、字数、预计时长等元信息，禁止「（约 45 秒）」括号备注，禁止「开场 / 结尾 / 导语」分节标记，禁止夹带制作说明与播报提示；
  - 给制作方看的说明另存为 `<同名>_制作说明.md`，与正文彻底分离。
- `docs/rules/agent-execution-standards.md` 同步新增《口播稿 / 配音稿交付规范》条款，并说明下游会直接朗读正文文件。
- 保留 v0.28.35 的朗读清洗作为**兜底**：旧稿、外部来稿、人工上传稿仍能被正确处理。

### 涉及文件
- `agent_runtime.py`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.35] - 2026-12-05（配音朗读清洗增强：剔除说明、元信息与舞台提示）

**修改者：deepseekflash1017**

- 问题：口播稿 `.md` 里带「日期／条数／总字数／预计口播时长」等元信息，以及标题里的「（约 45 秒）」，旧的 `_strip_markdown_for_speech()` 只清 Markdown 符号，这些**都会被念出来**；而 AI 自己抽正文调 `synthesize_speech` 时又会跳过它们，两种路径表现不一致。
- 增强清洗规则：
  - 整段删除「制作说明 / 备注 / 说明 / 提示 / 注意事项 / 播报说明」小节；
  - 标题里的「（约 N 秒 / 分钟 / 字 / 条）」备注；
  - 开头的元信息行（日期、条数、总字数、字数、口播时长、作者、主播、编辑、来源）；
  - `---` 分隔线、文档一级标题、「开场 / 结尾 / 正文 / 导语 / 片头 / 片尾」等舞台提示。
- 实测该稿：清洗后从 1096 字降到 **964 字**，正文直接从「各位观众好，欢迎收看今天的国内新闻」开始，元信息与时长提示全部消失。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.34] - 2026-12-05（修复 local_tts 模式判定不一致导致的空 base_url 报错）

**修改者：deepseekflash1017**

- 现象：本地配音员工执行时报 `unknown url type: '/chat/completions'`。
- 根因：**两端对模式的判定优先级不一致**——前端 `gemini.js` 计算 `modelMode` 时只认 `tts/video/image`，`local_tts` 被当成 `text` 随请求发出；服务端免疫凭据时按「成员档案」判定为 `local_tts`（跳过 API Key / base_url），但传给运行时的 `model_mode` 却优先用请求里的 `text`。结果：既没走本地配音，又拿着空 base_url 去调云端接口，于是 URL 拼接失败。
- 修复：
  - `gemini.js` 的 `modelMode` 识别 `local_tts`，不再降级成 `text`；
  - `server.py` 两处 `model_mode` 改为**成员档案优先**（`member.modelMode or req_data.modelMode`），与豁免判定保持同一优先级。
- 验证：`local_tts` 员工从挂载文稿直接合成 `结果展示/根据新闻稿进行配音.wav`（5.38 秒），工具轨迹只有 `read_source_script` + `local_tts_gen` 两步，不再调用模型或转写。

### 涉及文件
- `src/js/gemini.js`、`server.py`、`docs/logs/project-log.md`

---

## [v0.28.33] - 2026-12-05（本地配音模式彻底摆脱云端模型与凭据依赖）

**修改者：deepseekflash1017**

- 问题：本地配音员工虽然不走模型，但仍会被两处云端校验拦住——前端执行前的「模型就绪（API Key/代理）」检查，以及服务端「未指定执行模型 ID」「解析厂商凭据失败」。
- 修复：`member.modelMode === 'local_tts'` 时
  - 前端跳过 `isModelReady` 检查（不再弹出「请先配置 API Key」）；
  - `/api/agent/execute` 与 `launch_background_agent_job` 跳过模型 ID 与凭据解析，模型占位为 `local_piper`。
- 效果：本地配音员工即使没有配置任何云端模型、额度耗尽或断网，也能正常出片；常规/TTS/生图/视频模式完全不受影响。

### 涉及文件
- `server.py`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.32] - 2026-12-05（新增员工能力类型「本地配音（Piper）」，直接出片不必调工具）

**修改者：deepseekflash1017**

- 人员档案的「模型能力类型」新增 **`local_tts`（🎧 本地配音）**：设为该类型的 AI 员工执行任务时，不再走模型对话，而是直接进入本地配音流水线，用内置 Piper 合成 `.wav`。
- 新增 `_run_local_tts_generation()`：与云端 TTS 共用同一套稿件解析（挂载文稿优先、其次前序 `结果展示` 文稿、最后任务正文），按「音频输出方式」逐份或合并输出；合并用新增的 `_merge_wav_files()`（同格式拼接、片段间 0.35 秒停顿）。
- `effective_mode` 白名单、执行分支、交付校验（必须有音频文件）同步支持 `local_tts`；成员档案白名单（加载/新建/编辑）与卡片徽章（🎧 本地配音）一并补齐，表单描述说明离线、不耗额度。
- 实测：`tts_script` 直接生成 `结果展示/本地配音测试.wav`（5.85 秒 / 252 KB）；两份音频合并 1.93 s + 3.16 s + 停顿 = 5.45 s 正常。

### 涉及文件
- `agent_runtime.py`、`index.html`、`src/js/store.js`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.31] - 2026-12-05（接入本地 Piper 离线配音工具 synthesize_speech）

**修改者：deepseekflash1017**

- **安装**：Piper 1.2.0（`piper_windows_amd64.zip`，22.5 MB）解压到项目根 `piper/`；中文音色 `zh_CN-huayan-medium`（60.3 MB）放在 `piper/voices/`。合计约 97 MB。
- **新增模块 `piper_tts.py`**：`resolve_workspace()` / `available_voices()` / `synthesize()`。关键处理——**onnxruntime 无法从含中文的路径加载模型**（直接 `0xC0000409` 崩溃），所以项目路径含中文时自动用 `mklink /J` 建一个 ASCII 目录联接（失败则复制一份），并先把音频写到 ASCII 临时文件再移动到位，绕开中文路径的读写问题。
- **新增工具 `synthesize_speech`**（`agent_runtime.py`）：参数 `text` / `filename` / `voice` / `length_scale` / `sentence_silence`，输出 `.wav` 到 `结果展示/`；单次文本上限 8000 字、语速 0.6~1.6、超时 300 秒。已注册进 `TOOL_SPECS`、`execute_tool` 与「调用工具」目录（现共 **11 项**，图标 🎧）。
- **文档**：系统提示词与执行基准补充「配音可优先调用本地离线工具」的说明。
- **实测**：纯 CPU 实时率约 0.05（6.9 秒音频 0.74 秒合成）；通过工具调用落盘 `结果展示/离线配音测试.wav`（6.03 秒 / 260 KB）正常。
- **注意**：`piper/` 体积大，已按 `runtime/` 同样规则加入 `.gitignore`，换机器需重新下载；服务需重启后新工具才会出现在「调用工具」页。

### 涉及文件
- `piper/`（新增，未入库）、`piper_tts.py`、`agent_runtime.py`、`.gitignore`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.30] - 2026-12-05（TTS 合成分段上限与超时放宽）

**修改者：deepseekflash1017**

- 按负责人设置调整 `_run_gemini_tts_generation` 的三个常量：
  - 单段上限 `TTS_CHUNK_MAX_CHARS`：450 → **1000 字**（段数减少，长稿请求次数明显下降）
  - 单段超时 `TTS_CHUNK_TIMEOUT`：90 → **300 秒**；单段稿件的 `TTS_SINGLE_TIMEOUT` 同步 120 → **300 秒**
  - 每段重试次数 `TTS_CHUNK_MAX_ATTEMPTS`：2 → **3 次**（沿用原有 2.5 秒间隔）
- 影响：单段耗时上限提高，偶发慢响应不再直接判失败；但**最坏情况**单段会占用 3 × 300 = 15 分钟，超长稿请留意整体耗时。
- 未改动：`TTS_MAX_TOTAL_CHARS`（15000 字）截断保护保持不变。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.29] - 2026-12-05（任务组详情的「修改任务」改为「修改任务组」，按步骤编辑）

**修改者：deepseekflash1017**

- 任务组打开任务详情时，页签文案自动变为 **「修改任务组」**，页签内容由原来的整卡表单改为**步骤列表**：每行显示序号、标题、「已完成 / 下一步 / 待执行」状态与指派摘要。
- 点某一步的「编辑」进入该步的完整表单（标题、正文、优先级、类别、指派员工、模型、引用产出、组内前序引用），保存后直接写回任务组并回到详情页的「修改任务组」页签。
- 从详情进入的步骤编辑，点取消/关闭会回到任务详情，不会把用户丢回空白；只有从「新建任务组」流程进入时才回到组编辑器。
- 普通任务的「修改任务」完全不变。

### 涉及文件
- `index.html`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.28] - 2026-12-05（任务详情级别徽章支持任务组 G）

**修改者：deepseekflash1017**

- 任务详情标题栏的级别徽章与「任务信息 → 任务级别」之前只区分 `子任务 S / 主任务 M`，任务组会显示成「主任务 M」，与 `G0` 编号自相矛盾。
- 改为三态：子任务 S（蓝色）、任务组 G（绿色）、主任务 M（灰色）；新增 `.task-level-badge.is-group` 深浅色主题样式。

### 涉及文件
- `src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.28.27] - 2026-12-05（任务组内推进不再弹「再次执行确认」）

**修改者：deepseekflash1017**

- 问题：点组卡上的「▶ 继续下一步」会弹「已执行过该任务，是否再次执行？」。组内推进是对组的一次正常推进，不是对整组的重跑，这个确认框属于误拦。
- 在 `handleExecuteTask()` 的重复执行确认前增加判定：`isGroup` 且 `groupIndex < groupItems.length`（仍有后续步骤）时跳过确认，直接推进。
- 整组步骤跑完（`groupIndex === groupItems.length`）后再点执行，仍会正常弹确认——符合"只有整组做完再执行才提醒"的预期。
- 该判定位于统一入口，卡片「执行任务」、「▶ 继续下一步」、拖拽到「进行中」三条路径同时生效。

### 涉及文件
- `src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.26] - 2026-12-05（组内引用改为交付快照解析，减少挂载失败）

**修改者：deepseekflash1017**

- 排查 G1T2 报「找不到 T1 产出」：该次运行的 `resolvedInputs` 为 **0**，即引用根本没挂上（不是路径失效）。根因是接力完全依赖"执行日志 + 日志 id"链路，任何一环缺失都会静默返回空列表。
- 改为**交付快照**：步骤完成时把本次交付写入 `item.delivery = { workspaceDir, folderName, files }`，后续步骤引用该步骤时直接用快照解析，日志只作为兜底；快照随 `normalizeTask` 持久化，刷新不丢。
- 模板加入的步骤此前 `id` 为空，导致引用勾选存的是空值而无法匹配——改为生成稳定 id。
- 任务组步骤完成的日志摘要由「执行完成」改为「步骤执行完成」，避免与整组完成混淆。
- 实测：T1 完成后 `delivery` 正确落库、T2 `inputs` 自动挂上 `结果展示/a.md`；重新 `load()` 后 delivery、groupRefs、inputs 全部保留。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.28.25] - 2026-12-05（执行留档正确标注任务组级别）

**修改者：deepseekflash1017**

- 排查「任务组执行后变成普通任务」时发现：`meta.json` 与 `output.md` 的级别字段只认 `sub / main`，任务组被写成 `主任务（M）`，让人误以为组被降级成了普通任务。
- 改为三态映射：`sub → 子任务（S）`、`group → 任务组（G）`、其余 `主任务（M）`。
- 同步核对：前端 `groupItems` 只有整体读写与逐项推进，没有任何截断逻辑；这次运行的 `taskCode` 仍是 `0000_20261205_0003_G0`，说明组编号未被改写。

### 涉及文件
- `agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.28.24] - 2026-12-05（模板改为设计尺寸排版 + 整体等比缩放，1080p 下字号占比不变）

**修改者：deepseekflash1017**

- 问题：`NewsFlash` 里所有字号、间距、描边都是**绝对像素**，是按 1280×720 调的。分辨率提到 1920×1080 后，同样的 32px 只占画面 3%（原来 4.4%），文字和版式会整体缩小约三分之一。
- 方案：模板改为**设计尺寸排版 + 整体缩放**——横屏固定按 1280×720、竖屏按 1080×1920 布局，再用 `transform: scale()` 等比放大到实际输出尺寸，并居中补齐比例差。这样 720p 与 1080p 的构图、字号占比、字幕位置完全一致，只是清晰度不同。
- 为避免 Chromium 把 720p 图层放大后发虚，外层加了 `willChange: transform` 让它按缩放后的分辨率栅格化；音频与背景留在缩放层之外，不受影响。
- 结论：**不需要重新调字号**——32px 在设计空间里仍是 32px，1080p 下等效 48px，观感与之前的 720p 成片一致。

### 涉及文件
- `remotion_studio/src/compositions/NewsFlash.tsx`、`docs/logs/project-log.md`

---

## [v0.28.23] - 2026-12-05（字幕底边距与描边微调）

**修改者：deepseekflash1017**

- 横屏字幕底边距 58 → **60px**，字号保持 **32px**，黑色外描边 **4px**（`WebkitTextStroke` + `paintOrder: stroke fill`，只描在字形外圈）。
- 竖屏维持 196px / 36px / 5px 的等比设置，未改动。

### 涉及文件
- `remotion_studio/src/compositions/NewsFlash.tsx`、`docs/logs/project-log.md`

---

## [v0.28.22] - 2026-12-05（出片默认改 1080p，短边不足自动抬升）

**修改者：deepseekflash1017**

- 之前 `render_remotion_video` 的宽高默认值写死为 1280×720，成品在 1080p 屏上放大后发糊。现将默认改为 **1920×1080**，竖屏传 1080×1920。
- 新增**短边兜底**：短边低于 1080 时按比例抬到 1080（上限仍 1920），并补足偶数尺寸满足 h264 要求。实测：不传 → 1920×1080；传 1280×720 → 1920×1080；720×1280 → 1080×1920；853×480 → 1920×1080。
- 编码质量：`--crf` 由默认 18 提到 **16**，减少压缩块效应。
- `Root.tsx` 两个 Composition 的默认尺寸与 `calculateMetadata` 兜底同步改为 1920×1080 / 1080。
- 说明：1080p 渲染耗时与文件体积会明显增加（约 2~3 倍像素量）；**已交付的旧成片仍是 720p，需要重跑才会是 1080p**。

### 涉及文件
- `agent_runtime.py`、`remotion_studio/src/Root.tsx`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.21] - 2026-12-05（字幕改为描边样式，去掉深色底块）

**修改者：deepseekflash1017**

- `NewsFlash` 的 `CaptionLayer` 从「半透明深色底 + 细边框」改为**纯文字 + 黑色描边**：`WebkitTextStroke` 4px（竖屏 5px）+ `paintOrder: stroke fill` 让描边只落在字形外圈，另加一层 3px 柔和投影在浅色画面上保底可读。
- 字号 30 → **32**（竖屏 34 → 36），字重 600 → **700**，字距 0.5，最大宽度 78% → 80%（竖屏 86% → 88%），底边距 56 → 58（竖屏 196 不变）；去掉圆角、背景色与边框，padding 缩到 `4px 10px` 只为描边留余量。
- 其余不变：仍按帧查表显示、自动换行、横竖屏分别排版。

### 涉及文件
- `remotion_studio/src/compositions/NewsFlash.tsx`、`docs/logs/project-log.md`

---

## [v0.28.20] - 2026-12-05（任务组编号改用 G 段，与 M/S 区分）

**修改者：deepseekflash1017**

- `TASK_LEVELS` 新增 `group`（`任务组（G）`），任务编号后缀由 `M0` 改为 **`G0`**：如 `0000_20261205_0002_G0`。主任务仍是 `M0`、子任务仍是 `S1/S2…`。
- `allocateTaskCode()` 支持 `taskLevel: 'group'`；`createTaskGroup()` 改为按组申请编号。
- 兼容与防回归：编号解析正则由 `_(?:M|S)` 扩为 `_[MSG]`；旧任务组（`isGroup` 且编号以 `_M0` 结尾）在加载时自动归一为 `_G0`、级别归为 `group`。
- 修复：经任务弹窗「修改任务」保存时，`taskLevel` 会被重置为 `main` 并把组编号改回 `M0`——现在任务组跳过级别重算，编号保持不变。
- 顺带：任务组不再出现在「所属主任务」下拉里（容器不能当父任务）。
- 实测：新建组为 `G0`；经任务弹窗保存后仍为 `G0`、级别仍为 `group`；旧数据 `M0` 加载后变 `G0`。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.19] - 2026-12-05（组内引用改为「预先声明」，替换自动接力）

**修改者：deepseekflash1017**

- 按负责人要求调整 v0.28.18 的自动接力：不再默认承接上一步，改为**每一步自己预先勾选**要引用组内哪些**前序步骤**。这样第 2 步、第 3 步都可以引用第 1 步，而不是只能线性承接上一步。
- 数据：步骤字段由 `inheritPrevious`（布尔）换成 `groupRefs`（前序步骤 id 数组）；`buildGroupRefInputs()` 在推进到该步时，按勾选步骤找到其**最近一次交付**的日志，把 `结果展示/` 文件解析成引用输入。
- 界面：添加/编辑组内任务时新增「引用组内前序任务的产出」勾选区，只列出排在本步之前的步骤；组列表每行摘要显示「引用：写稿、配音」；移除原来的「🔗 接力中」开关。
- 仍保留：只挂文档/音频/图片/视频/表格类型（`.srt` 等不挂）、按目录+路径去重、任务组内允许引用本组自己的交付。
- 实测：第 3 步声明引用第 1 步后，跑完第 2 步再推进，第 3 步的 `inputs` 拿到的是**第 1 步**的 `结果展示/稿子.md`（第 2 步的 wav 未被误挂），`.srt` 被正确排除。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`index.html`、`src/styles/main.css`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.18] - 2026-12-05（组内步骤自动承接上一步产出）

**修改者：deepseekflash1017**

- 解决「组内第 2 步需要引用第 1 步产出，但新建时第 1 步还没产出、选择器里选不到」的问题：改为**运行时接力**——每步完成时，把当步交付的 `结果展示/` 文件自动构造成引用输入挂到下一步（`buildRelayInputs()`），推进时写进下一步的 `inputs` 并同步到组任务。
- 数据：组内步骤新增 `inheritPrevious`（默认开），组编辑器每行显示「🔗 接力中 / 已断开」可单独关闭；行摘要也会标注「承接上一步产出 / 不接上一步」。
- 只接可被引用机制识别的类型（文档/音频/图片/视频/表格），`.srt` 等辅助文件不接；按 `folderName + relativePath` 去重，避免多次推进重复挂载。
- 后端放开限制（`task_inputs.py`）：任务组内的步骤允许引用**本组自己**已交付的文件（普通任务仍禁止自引用）。
- 实测：第 1 步交付 `结果展示/今日科技新闻.md` 后，第 2 步 `inputs` 自动获得指向该 run 目录的引用（`.srt` 与 `过程资料/` 文件被正确排除）；关闭第 2 步接力不影响第 3 步承接第 2 步的产出。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`task_inputs.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.17] - 2026-12-05（任务组支持从模板加步骤、支持编辑已有任务组）

**修改者：deepseekflash1017**

- **组内任务可从模板添加**：任务组编辑器新增「📋 从模板添加」，打开模板库时会切换成「从模板添加组内任务」模式——可「⚡ 直接加入组」（一条模板直接成为一个步骤）或「选用并编辑」（用模板预填组内任务的完整表单）。该模式下隐藏「编辑模板」，返回/关闭/取消都会回到任务组编辑器，不会跳回新建入口。
- **支持编辑已有任务组**：组卡快捷操作新增「✏️ 编辑任务组」，复用同一个编辑器（标题与按钮切换为「编辑任务组 / 保存修改」），可改组名、增删步骤、拖拽改序；执行中的组会被拦下并提示，避免中途改序导致步骤错位。保存走 `updateTaskGroup()`，保留各步骤的完成状态与日志关联。
- 修复：编辑时若步骤数缩到小于当前进度，`runTitle` 会残留旧步骤名，现改为置空。
- 实测：编辑后组名、步骤数、`groupIndex` 均正确更新，第 1 步 `done` 状态保留，`runTitle` 跟随当前步骤；缩到 1 步时索引夹紧且 `runTitle` 清空。

### 涉及文件
- `index.html`、`src/js/ui.js`、`src/js/store.js`、`src/styles/main.css`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.16] - 2026-12-05（新增任务组：有序多步骤收进一张组卡）

**修改者：deepseekflash1017**

- **新建入口**：新建待做事项弹窗新增第三项「🗂️ 新建任务组」，入口网格改为自适应列宽。
- **任务组编辑器**（`index.html`、`ui.js`、`main.css`）：进入即**空组**，填组名后点「＋ 添加任务」逐条编排；每条任务复用现有新建表单（标题/正文/优先级/类别/指派员工/模型/引用产出全部保留），支持编辑、移除与**拖拽排序**；点「确认保存」落成一张组卡。
- **数据模型**（`store.js`）：任务新增 `isGroup`、`groupItems`（含 `status`/`logId`）、`groupIndex`、`awaitingNextStep`、`runTitle`；新增 `createTaskGroup()`、`updateTaskGroup()`、`getGroupActiveItem()`、`advanceGroupStep()`。
- **执行方式为手动推进**：每步跑完由 `advanceGroupStep()` 标记该步 `done`、把运行参数切到下一步，组卡留在「进行中」并出现「▶ 继续下一步」；全部步骤完成后组卡才进入「已完成」。
- **编号**（`server.py`）：任务组未跑完时，各步属于**同一轮的不同 Step**（`next_round_and_step()` 增加组判定），实测第 2 步为「第 1 轮 · Step 2」，全组跑完后再执行才开新轮。
- **模型上下文**（`gemini.js`）：组内执行时标题用 `runTitle`，并在提示词里附带「所属任务组（第 N/M 步）」；产出目录与提示词都按步骤标题走。
- **卡片**（`ui.js`）：组卡显示「任务组 · 已完/总数」徽章，进行中且待推进时提供「▶ 继续下一步」。

### 涉及文件
- `index.html`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`src/styles/main.css`、`server.py`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.15] - 2026-12-05（语音转写强制要求播音稿，去掉识别文本回退）

**修改者：deepseekflash1017**

- `transcribe_narration` 的 `script_file` 改为**必填**：未传或传空时直接返回错误「缺少播音稿……只给音轨无法生成可用的时间轴」，不再退回「用识别文本当字幕」的降级路径。原因是渲染要求「开场 + 每条新闻 + 结尾」的段数与分镜一一对应，没有原稿就切不出段，回退结果本来就无法出片。
- 工具 Schema 同步把 `script_file` 标为 `required`，描述改为"必填"。
- 移除 `captionSource: "asr"` 分支，时间轴内该字段当前恒为 `script`；`字幕.srt` 与 `captions` 始终来自播音稿。
- 实测：不传 `script_file`、传空字符串两种调用都返回上述错误；正常传稿的链路（v0.28.14）不受影响。

### 涉及文件
- `agent_runtime.py`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.14] - 2026-12-05（字幕改由播音稿生成文本，并烧进画面）

**修改者：deepseekflash1017**

- **字幕文本改用播音稿**（`whisper_runtime.py`、`agent_runtime.py`）：原先 `字幕.srt` 直接使用 Whisper 转写文本，出现繁体、错字（「并购问询」被识别为「上市公司病毒」、「豪威集团」→「好为集团」）。现改为「文字取播音稿 + 时间取识别结果」：把原稿按句读切分，用对齐时建立的字符级时间映射逐句取起止时间，输出简体、标点齐全的字幕；`字幕.srt` 由该结果写出，时间轴 JSON 新增 `captions` 数组与 `captionSource`（`script` / `asr`）。
- **分句与断行**：单条字幕超过 40 个有效字符先按逗号级标点切，仍超长再按字数硬切；相邻字幕保留 40ms 间隔并强制单调，换行处的逗号不留在字幕末尾。
- **模板烧字幕**（`remotion_studio/src/compositions/NewsFlash.tsx`）：`NewsFlashProps` 新增 `captions`（帧区间 + 文本），新增 `CaptionLayer` 层按当前帧显示底部字幕条，横屏/竖屏分别设定字号、边距与最大宽度，半透明底 + 描边保证可读性。
- **渲染链路**（`agent_runtime.py`）：`_read_narration_frames()` 把毫秒区间换算成帧并随 props 下发（`narration_timing` 之外的独立 `captions` 字段），模板缺失时自动不显示，不影响旧产物。
- 实测：经济组 65 条、科技组 66 条字幕，文字全部来自原稿（无「病毒/好为/繁体」），时间单调且末条结束恰好等于音频时长；`tsc --noEmit` 通过；字幕帧换算（0/3000/6100ms → 0/90/183 帧）正确。**沙箱内无法跑 Remotion 渲染（Node 子进程 `spawn EPERM`），成片效果需在服务里跑一次确认。**

### 涉及文件
- `whisper_runtime.py`、`agent_runtime.py`、`remotion_studio/src/compositions/NewsFlash.tsx`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.13] - 2026-12-05（周期任务本期卡片改为留在「已完成」、随 3 天规则归档）

**修改者：deepseekflash1017**

- 调整 v0.28.12 的周期任务处置：本期卡片**不再立即归档**，改为留在【已完成】供验收，满 3 天由 `sweepAutoArchive()` 自动归档，点「全部归档」也按普通任务处理。
- 移除两处周期性任务豁免分支（`sweepAutoArchive` 自动移回待做、`archiveAllDone` 回流待做），统一走常规归档；`archiveAllDone()` 的 `recycled` 计数保留但恒为 0。
- 本期卡片标记 `cycleClosed: true`，`checkScheduledTasks()` 与 `buildSchedulerSyncPayload()` 均跳过该标记，避免已完成的旧卡与新生卡片同时被调度触发。
- 实测：完成后旧卡为 `done`（第 1 期 · 完成 时间）、新卡为 `todo`（第 2 期 · 起 时间）；将完成时间回拨 4 天后重新加载，旧卡自动转为 `archived`，新卡不受影响。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.12] - 2026-12-05（目录命名统一、周期任务按期归档、轮次口径定为交付周期）

**修改者：deepseekflash1017**

- **目录命名统一**（`server.py`）：新产出目录一律写出 `_round{N}_step{K}`，Step 1 不再省略后缀；新增 `parse_run_folder()` 以 `_round(\d+)(?:_step(\d+))?$` 锚定结尾解析，`_round2` 不会再误匹配 `_round20` 或 `_round2_step7`。历史目录保持原名不动。
- **轮次口径定为交付周期**（`store.js`）：任务新增 `numberingRule` 字段，新建任务写 `delivery`、历史任务归一为 `legacy`。Round 只在「最近一次已交付」后再次执行时 +1，从未交付过的重跑一律只 +1 Step。
- **周期性任务改为按期归档 + 复制新卡**（`store.js`、`ui.js`、`main.css`）：每跑完一期，旧卡片立即归档进【历史任务】（保留本期日志与交付成品，标记 `archivedReason: 'recurring_cycle'` 与「第 N 期 · 完成 时间」），同时复制一张新卡回【待做事项】（重置日志/产出/审批/报错，保留周期规则并重新分配任务编号，标注「第 N+1 期 · 起 时间」）。新卡的 `configuredAt` 重置为完成时刻、并继承 `lastTriggeredSlot`，避免当天已过的槽位被「超时补跑」再次触发形成循环。卡片新增期次徽章。实测：旧卡 `archived` 保留 1 条日志与产出，新卡 `todo`、第 2 期、周期规则一致、任务编号递增，且当日调度判定不再命中。

### 涉及文件
- `server.py`、`src/js/store.js`、`src/js/ui.js`、`src/styles/main.css`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.11] - 2026-12-05（输入素材改硬链接引用、轮次编号收归服务端）

**修改者：deepseekflash1017**

- **输入素材不再整份复制**（`task_inputs.py`）：`过程资料/inputs/` 改为对来源文件建立硬链接，同一份内容在所有轮次与步骤间共享磁盘块；跨卷或文件系统不支持硬链接时自动退回 `copy2`。实测同一任务 8 次执行由 8 × 34.3 MB（274 MB）降为共享 1 份，输入清单仍记录来源与 sha256。**注意**：来源文件若被原地改写，历史轮次的输入会同步变化（哈希可发现，建议按只读对待）。
- **审批续跑不再新增 Step**（`server.py`、`store.js`）：`approval_resume` 沿用当前 `(轮次, Step)`，与追加轮次续跑的行为统一；报错重试与一般重跑仍在本轮内 +1 步。
- **轮次编号收归服务端**（`server.py`、`src/js/gemini.js`、`store.js`、`ui.js`）：新增 `next_round_and_step()` 作为唯一判定入口，前端不再上传 `roundNumber/stepNumber`、只上报 `triggerType`；后台任务返回编号后由 `attachJobIdToLog()` 回写日志。历程页面改为直接采用日志中的编号，仅在历史日志缺少编号时才按旧规则顺推。
- 定时调度与追加轮次续跑仍沿用显式编号，行为不变。

### 涉及文件
- `task_inputs.py`、`server.py`、`src/js/gemini.js`、`src/js/store.js`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.10] - 2026-12-05（审批与报错意见输入框改为多行）

**修改者：deepseekflash1017**

- 「按说明重新执行」的人工指引由单行输入框（上限 300 字）改为 3 行文本框、上限 2000 字，解决较长的核对说明无法粘贴的问题。
- 审批意见输入框同步由单行 200 字改为 3 行 2000 字，两处统一使用 `field-textarea` 样式。

### 涉及文件
- `index.html`、`docs/logs/project-log.md`

---

## [v0.28.9] - 2026-12-05（语音切点改用音频证据校验，待确认改走审批）

**修改者：deepseekflash1017**

- 切点校验从「纯文本相似度」改为「音频证据 + 文本相似度」双判定（`whisper_runtime.py`）：按 20ms 帧分析切点前后约 2.7 秒的能量，以窗口 90 分位响度为基准、低 15dB 计为静音，判断切点是否落在句间静音（前方停顿 ≥120ms）并定位下一句真实开口。
- 文本匹配达标（≥0.78）时维持原判定；文本匹配偏低但位置被音频证据确认、且匹配度不低于 `0.50` 时直接放行，并把起点对齐到真实开口（预留 40ms）。实测经济组第 11 段由 `346204` 校正为 `346944` 后不再要求核对；两组 12 段全部通过，其余段落起点同步对齐，多数「画面早于声音 0.3~0.6 秒」的偏差被消除。非 WAV 音频暂不支持能量分析，自动退回原文本判定。
- 待确认段落改走审批（`agent_runtime.py`）：`render_remotion_video` 渲染前由工具层检测时间轴中的 `needsReview`，生成「申请确认语音切点」审批单（列出段落、匹配度与建议时间），负责人点「✓ 批准并继续执行」即可出片；批准后以 `allow_pending_review` 放行同一时间轴，既不重复申请，也不再按报错流程挂起。
- `transcribe_narration` 结果新增 `adjusted` 列表，记录每段被校正的毫秒值，便于在 `output.md` 中追溯；员工执行基准同步改写切点流程说明。

### 涉及文件
- `whisper_runtime.py`、`agent_runtime.py`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.28.8] - 2026-12-05（订正自由模式生成文件的说明）

**修改者：deepseekflash1017**

- 更正 v0.28.7 中「每次自由模式渲染都会让 `ActiveScene.tsx` 变脏」的说法：`render_remotion_video` 在渲染前把原文件读入内存（`agent_runtime.py` 第 906–908 行），`finally` 中再写回（第 1002–1007 行），正常结束、渲染报错与超时都会还原，工作区保持干净。
- 仅在进程被强制终止（任务管理器结束进程、断电），或原文件缺失/为空时可能残留生成内容；开发规则对应条款已按此改写，并保留 `git checkout --` 作为异常后的补救命令。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.28.7] - 2026-12-05（接入 Git 版本控制与日志署名规范）

**修改者：deepseekflash1017**

- 项目根目录初始化 Git 仓库（`main` 分支），首个提交 `75c685c` 纳入 28 个源码文件；仓库级设置 `core.autocrlf=false`、`core.quotepath=false`，工作区文件字节不变、中文路径正常显示。
- 新增 `.gitignore`，排除运行时与大体积生成物：`runtime/`（内置 Node 与 Whisper 模型，约 276 MB）、`remotion_studio/node_modules/`（约 783 MB）、`workspaces/`（员工产出、执行日志与后台队列状态，约 523 MB）、`__pycache__/`、`.env` 及系统杂项。
- 提交身份固定为仓库级 `deepseekflash1017`（未改动全局 Git 配置），提交信息统一采用「类型: 摘要」格式。
- 同步在开发规则中补充版本控制与日志署名条款：后续改动一律在本文档追加记录，`修改者` 行署名实际改动方，AI 协助改动统一署名 `deepseekflash1017`。

### 涉及文件
- `.gitignore`、`docs/logs/project-log.md`、`docs/rules/development-rules.md`

---

## [v0.28.6] - 2026-12-05（任务历程支持折叠轮次）

**修改者：6.2sol**

- 「历程」里的轮次默认收起，保留状态、步骤数量和摘要。展开可查看耗时、各步骤和工具调用。
- 点击轮次速览会展开并定位对应轮次。详情弹窗打开期间，筛选、排序和执行进度更新会保留已展开的轮次。

---

## [v0.28.5] - 2026-12-05（提高工具执行轮次，支持审批后续跑）

**修改者：6.2sol**

- 常规工具执行预算为 16 轮常规调用加 4 轮收尾，另有一轮总结。
- 已有实际进展且剩余操作明确时，可以在审批页申请一次追加，最多 8 轮。批准后沿用同一执行的上下文、引用素材和已生成文件。
- 反复检查环境或有切点待核对时反馈卡点。驳回时留存阶段产出，追加轮次审批沿用原有的工具权限规则。

---

## [v0.28.4] - 2026-12-05（新增本地 Whisper 语音识别工具）

**修改者：6.2sol**

- 工作台顶部「调用工具」加入本地 Whisper，AI 员工可用 `transcribe_narration` 生成 SRT 字幕和毫秒时间轴。
- 提供原播音稿时对齐各段开口。NewsFlash 按同一音轨的时间轴渲染，检测到需要核对的切点时返回具体段落。
- 本机使用带 Whisper 滤镜的 FFmpeg 和 `runtime/whisper/ggml-small-q5_1.bin`，识别无需上传音频。既有视频任务可以沿用原有渲染参数。

---

## [v0.28.3] - 2026-12-04（移出进行中任务时确认取消）

**修改者：6.2sol**

- 拖拽、卡片操作和删除统一确认；返回可继续执行，确认后移动卡片并记录本轮已取消。
- 后台取消后停止后续工具调用，等本轮停止写入后清理专属产出目录。保留此前已交付的文件，迟到的结果不会把卡片移回看板。
- 涉及文件：`index.html`、`src/js/ui.js`、`src/js/store.js`、`src/js/gemini.js`、`server.py`、`agent_runtime.py`。

---

## [v0.28.2] - 2026-12-04（修复引用文件选择器分组被压扁）

**修改者：6.2sol**

- 只有文件列表滚动，任务分组保留自然高度。多任务默认收起，已有选择或搜索匹配的分组展开。
- 执行人、轮次和时间单独显示，完整目录保留为悬停提示。文件列表在窄屏下按可用宽度换列。
- 涉及文件：`index.html`、`src/js/task-inputs.js`、`src/styles/main.css`。

---

## [v0.28.1] - 2026-12-04（任务引用 Phase 1：固定交付文件与配对）

**修改者：6.2sol**

- 新建任务、修改任务和模板共用「引用输入」。可跨任务、跨执行版本选择具体交付文件。应用选择时可按同名文稿与音轨配对，分组可手动调整。
- 启动时核对来源的交付记录，再复制到 `过程资料/inputs/`，把实际文件、分组、来源、哈希和 WAV 时长写入输入清单与 `meta.json`。失败重试复用同一批副本。
- 通用读文件工具支持 Word 正文。TTS 使用选中的文稿。Remotion 按分组选择音轨并检查各组均有独立视频。
- 唯一可定位的旧文件引用自动迁移；其余旧引用保留并标注待重新选择。定时追最新、上传与万相素材收口留待 Phase 2。
- 涉及文件：`task_inputs.py`、`agent_runtime.py`、`server.py`、`index.html`、`src/js/task-inputs.js`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`src/styles/main.css`、`docs/rules/agent-execution-standards.md`。

---

## [v0.28.0] - 2026-12-04（内置绿色版 Node.js + Remotion 动效底座与双模式调用工具 `render_remotion_video`）

### 新增
- **工作台目录内置独立便携版 Node.js v22 LTS**（`runtime/node/`）：
  - 不污染系统全局环境与 PATH，后端调用 Remotion 时自动优先使用 `runtime/node/node.exe`（缺省时回退系统 `node`）。
- **搭建内置 Remotion 动效工程底座**（`remotion_studio/`）：
  - 一次性安装 Remotion v4 + React 18 + TypeScript + Headless Chromium 内核，后续每次出片直接复用；
  - 内置 **模板模式** `NewsFlash`（支持 16:9 横屏与 9:16 竖屏、`finance` 财经 / `tech` 科技 / `editorial` 杂志三套主题、片头/TOP 卡片/关键指标标签/章节进度条/片尾与中文字体排版）与 **自由模式** `CustomScene`（支持 AI 员工直接编写 React/Remotion `.tsx` 组件代码自由创作）。
- **新增内置调用工具 `render_remotion_video`**（`agent_runtime.py`、`src/js/ui.js`）：
  - 同步注册至 Gemini 与 OpenAI/DeepSeek/阿里云工具 Schema，并自动展示在顶部 **【调用工具】** 栏（共 9 项工具）与执行轨迹图标（🎞️）；
  - 支持 `mode='template'`（稳健出片）与 `mode='freeform'`（自由 TSX 代码，编译报错直接回传给模型自修重试）随时切换；
  - 支持通过 `audio_file`（传 `'auto'` 或引用产出中的 `.wav` 文件名）自动挂载配音音轨并按 `.wav` 真实时长自动对齐节奏，成品 `.mp4` 原子写入 `结果展示/`；
  - 接入 `check_tool_approval_needed` 沙盒路径红线校验与 TSX 安全静态扫描（拦截 `fs`/`child_process`/`process.env` 等系统模块）。

### 涉及文件
- `runtime/node/`、`remotion_studio/`、`agent_runtime.py`、`src/js/ui.js`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.27.10] - 2026-12-04（修复顶部导航切换条水平与文字垂直居中对齐）

### 修复
- **顶部导航条严格水平居中 & 标签文字垂直居中**（`src/styles/main.css`）：
  - 将 `.topbar` 桌面布局由 `flex + space-between` 改为三列等翼网格 `grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)`，消除左侧日期较宽导致 `.view-switcher` 整体偏右的问题（`720px` 以下保持 `flex` 换行适配）；
  - 为 `.view-tab` 补齐 `display: inline-flex; align-items: center; justify-content: center; line-height: 1; white-space: nowrap;`，修正按钮内中文基线略偏下的视觉偏移。

### 涉及文件
- `src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.27.9] - 2026-12-04（子任务卡片去灰底蓝边、新增「打开主任务」按钮，任务信息区统一去框）

### 优化与新增
- **子任务卡片外观统一**（`src/styles/main.css`）：移除 `.task-card.is-subtask`（含深色模式）的蓝色左边框与渐变灰底，与普通任务卡片保持一致的清爽底色与边框（保留顶部子任务标识徽章）。
- **子任务详情「任务操作」新增「↗ 打开主任务」按钮**（`src/js/ui.js`）：打开已关联主任务的子任务卡片时，操作区自动展示「↗ 打开主任务」，点击直接跳转到对应主任务详情弹窗。
- **全部任务卡片「任务信息」视觉统一**（`src/js/ui.js`）：移除「任务编号」与「任务级别」字段的胶囊/边框包裹，与「所属主任务」「优先级」「任务类别」等其余字段保持完全一致的纯文本展示样式。

### 涉及文件
- `src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.27.8] - 2026-12-04（【已完成】栏新增下拉筛选按钮：最近5条 / 今日 / 全部）

### 新增
- **【已完成】栏头新增下拉筛选菜单**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 在【已完成】栏头 **「全部归档」按钮左侧** 新增同高（`27px`）设计的下拉筛选按钮（与 `.column-action-btn` 规范统一，启用筛选时呈翠绿轻态高亮）；
  - 下拉菜单提供 **「最近5条」**、**「今日」**、**「全部」** 三个选项并附带实时条数统计，按完成时间倒序展示，状态自动持久化至 `localStorage`（`workbench_done_filter_v1`）；
  - 当筛选结果少于已完成总数时，计数徽章自动展示 `当前/总数` 提示；点击空白处或按 `Esc` 键自动收起菜单。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.27.7] - 2026-12-04（配音类任务在「任务类别」下方新增「音频输出方式：单独输出 / 合并输出」选项）

### 新增
- **条件展示「音频输出方式」下拉选项**（`index.html`、`src/js/ui.js`、`src/js/store.js`）：
  - 在新建任务 / 编辑模板弹窗与任务详情「修改任务」页签中，当所选「任务类别」包含配音/语音相关关键词（如「配音生成」）时，紧贴「任务类别」下方自动展示 **「音频输出方式」** 下拉菜单，支持选择 **「单独输出」** 或 **「合并输出」**；
  - 持久化 `audioOutputMode` 字段至任务、任务模板及内容变更指纹，并在任务详情「任务信息」同步展示当前音频输出方式。
- **后端 TTS 按选项控制合并或单独输出**（`src/js/gemini.js`、`server.py`、`agent_runtime.py`）：
  - 透传 `ttsOutputMode` 至 `_run_gemini_tts_generation()`：选择 **「单独输出」** 时多份前序文稿分别导出对应同名的多个 `.wav` 文件；选择 **「合并输出」** 时将多份文稿合并输出为单个 `.wav` 音频文件。

### 涉及文件
- `index.html`、`src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`、`server.py`、`agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.27.6] - 2026-12-04（TTS 语音合成支持直接读取 `.docx` 与引用多份文稿自动输出多份同名 `.wav`）

### 升级
- **支持零依赖读取 `.docx` 正文与多文件批量独立配音**（`agent_runtime.py`、`src/js/ui.js`）：
  - 新增 `_extract_docx_text()`（纯 Python 标准库解析 `word/document.xml` 段落文本）与 `_resolve_tts_scripts_from_source()`，TTS「引用产出」扫描范围由 `.txt`/`.md` 扩展为 `.docx`/`.txt`/`.md`；
  - 筛选规则兼顾单/多文件场景：若绑定 `source_file` 或任务正文明确点名特定文件名，仅配被点名的文件；未点名时，若存在纯享/口播专用稿优先全部读取口播稿，否则自动排除「结果说明.md」等元文件并读取全部 `.docx`（或全部交付文稿）逐份独立合成；
  - `_run_gemini_tts_generation()` 升级为多文稿循环合成，每份文稿独立分段拼接并按原文件名输出同名 `.wav`（例如同时引用两份新闻 Word 时自动产出 `今日经济新闻20261204.wav` 与 `今日科技新闻20261204.wav`），同时扩充 `_TTS_OP_SENTENCE_RE` 过滤 `.docx` / 多份指令防 HTTP 400；
  - 任务详情「历程」页签多音频展示同步补齐每条播放器的文件名标识。

### 涉及文件
- `agent_runtime.py`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.27.5] - 2026-12-04（顶部导航栏「人员」后新增【调用工具】页签与细长工具卡片列表）

### 新增
- **新增后端工具目录接口 `GET /api/agent/tools`**（`agent_runtime.py`、`server.py`）：
  - 新增 `TOOL_CATALOG_META` 与 `get_callable_tools_catalog()`，从运行时真实 `TOOL_SPECS` 与主管专属 `MANAGER_PUBLISH_TOOL_SPEC` 动态生成当前支持调用的全部工具清单（共 8 项：`web_search`、`fetch_url`、`write_file`、`read_file`、`list_files`、`export_word_docx`、`run_python`、`publish_todo_task`）。
- **新增顶部【调用工具】页签与细长小卡片展示**（`index.html`、`src/js/ui.js`、`src/styles/main.css`）：
  - 在顶部视图切换栏「人员」后新增 **「调用工具」**（`首页 / 任务 / 人员 / 调用工具 / 数据表盘 / 设置管理`）；
  - 点击进入后以细长三栏小卡片展示支持的工具：**左侧**为图标与中文工具名（主管专属附轻徽章）、**中间**为等宽具体函数名（点击一键复制，悬停显示所属模块）、**右侧**为简要功能说明；支持「全部 / 全员可用 / 主管专属」筛选、实时从后端同步及离线内置清单兜底，并适配深浅色主题与窄屏布局。

### 涉及文件
- `agent_runtime.py`、`server.py`、`index.html`、`src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.27.4.1] - 2026-12-04（Word 交付升级为原生内置工具 `export_word_docx`，支持多份文档、自定义命名与中文字体）

### 升级与修复
- **取消 Word 任务强制单文件接管，新增原生工具 `export_word_docx`**（`agent_runtime.py`、`report_docx.py`、`src/js/ui.js`）：
  - 原 `requires_word_file(task)` 触发后强制切入 `_run_word_report()` 专用流水线，研究阶段禁用写文件、写作阶段仅允许单篇 Markdown、导出阶段写死单个 `结果展示/报告.docx`，导致要求「输出多份 Word / 自定义文件名 / 自定义排版」的任务被硬约束覆盖；
  - 将零依赖导出引擎 `report_docx.py` 封装为标准工具 `export_word_docx`（同步注册至 OpenAI/DeepSeek/阿里云与 Gemini 工具 Schema），支持参数 `filename`、`title`、`markdown`、`source_md`（长文可先 `write_file` 落盘再转 Word，规避 JSON 截断）与 `font_cn`；
  - 统一纳入常规 Agent 工具循环：AI 员工可按任务要求多次调用导出多份指定命名的 `.docx`，免 `run_python`、不触发「仅重要事项申请」代码审批，并可与 `write_file` 及主管派单工具 `publish_todo_task` 协同使用；同时将 `DELIVERY_TOOL_ROUNDS` 从 2 提升至 4，为多文档收尾预留充足轮次；
  - `check_tool_approval_needed` 同步接入 `export_word_docx`：严格校验 `filename` 与 `source_md` 沙盒红线，新建 `.docx` 自动放行、覆盖已有 `.docx` 在 `ask_important` 下触发审批；
  - `report_docx.py` 新增 `font_cn` / `font_ascii` 参数及常见中文字体别名映射（如「微软雅黑」→ `Microsoft YaHei`、「宋体」→ `SimSun` 等）；前端工具轨迹新增 `export_word_docx`（📄）与 `publish_todo_task`（📋）图标。

### 涉及文件
- `agent_runtime.py`、`report_docx.py`、`src/js/ui.js`、`docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.27.4] - 2026-12-04（重构「调用工具」页签为双列均衡卡片网格并彻底解决静态 CSS 缓存未刷新问题）

### 修复与优化
- **修复浏览器静态缓存导致新样式未加载 & 容器贴边问题**（`index.html`、`server.py`、`src/styles/main.css`）：
  - `server.py` 的 `WorkbenchHandler` 重写 `end_headers()`，对 `.html`/`.css`/`.js` 统一返回 `Cache-Control: no-cache, no-store, must-revalidate`，同时在 `index.html` 资源引用加入版本号 `?v=0274`，避免普通刷新后看到无样式裸按钮；
  - 为 `#toolsCatalogList` 增加外层 `.tools-catalog-body`（内边距 `20px 22px 24px`），彻底消除贴边问题。
- **「调用工具」重构为全宽双列均衡卡片网格**（`src/js/ui.js`、`src/styles/main.css`、`index.html`）：
  - 废弃原来单列细长列表（宽屏右侧大片留白），改为与「人员」「数据表盘」风格统一的 **双列自适应卡片网格**（窄屏自动切单列）；
  - 每张工具卡片包含 38×38 圆角图标、加粗工具名、`✓ 全员可用` / `👑 主管专属` 权限胶囊（主管专属配琥珀左边框）、右上角可一键复制的等宽函数名按钮、舒适说明正文以及底部所属模块标识。

### 涉及文件
- `index.html`、`src/js/ui.js`、`src/styles/main.css`、`server.py`、`docs/logs/project-log.md`

---

## [v0.27.3] - 2026-12-04（修复主管派发子任务后主任务提前完成问题 + 修复配音 TTS 未读前序纯文稿文件报 HTTP 400）

### 修复与升级
- **主管派发子任务纳入主任务必做交付范围，等待全部子任务交付后再完成**（`src/js/store.js`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`agent_runtime.py`）：
  - 无论「自动放行」还是「审批批准发布」，主管派发子任务后仅定稿主管自身阶段产出，**主任务不再提前移入「已完成」**，而是保留在 **「进行中」** 并标记 `awaitingSubtasks: true`；
  - 新增 `getSubtasksOf()`、`getParentTaskProgress()` 与 `syncParentMainTaskProgress()`：
    - 主任务大卡片实时展示 **「⏳ 主管成果已交付 · 等待必做子任务（已完成/总数）」**；子任务报错或待审批时，主卡同步弹出 **「⛔ 子任务报错 · 去处理」** / **「⚠ 子任务待审批 · 去审批」** 联动提醒条；
    - 主任务详情「任务信息」新增 **「↳ 关联必做子任务」** 进度区，可一键跳转任意子任务并留存子任务派发、完成与人工取消记录；
    - 全部必做子任务交付完成（或由负责人明确取消全部子任务）后，主任务自动移入「已完成」；若子任务被重开/恢复，主任务自动回到「进行中」。
- **修复配音（TTS）子任务未读取前序交付纯文稿 & 触发 Gemini HTTP 400**（`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/store.js`）：
  - `publish_todo_task` 工具与任务模型新增 `source_file`（`sourceFile`）绑定输入文件字段，主管派单可直接指定下游文件（如 `配音纯享版_口播正文.txt`）；
  - 后端新增 `_resolve_tts_script_from_source()`，TTS 执行时直接从前序产出目录 `结果展示/` 读取绑定文件、任务正文点名文件或自动评分最匹配的纯口播 `.txt`/`.md` 文件（实测直接命中 `结果展示/配音纯享版_口播正文.txt` 共 2189 字），不再误用主管聊天总结；
  - 新增 `_sanitize_tts_style_prompt()` 过滤包含「读取/交付/保存/路径」等操作指令的句子，改用纯音频朗读指令并在遇 `Model tried to generate text` HTTP 400 时自动降级纯文稿重试，彻底消除 TTS 400 报错。

### 涉及文件
- `src/js/store.js`、`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`
- **补充样式微调**：将子任务标签中易发虚歪斜的 Unicode 文本字符 `↳` 全部替换为清晰居中的圆角矢量 SVG 层级分支图标（主节点圆点 → 平滑折线箭头）。

---

## [v0.27.2] - 2026-12-04（新增任务级别「主任务 M / 子任务 S」、标准化任务编号体系与子任务卡片专属标识）

### 新增
- **任务级别（`main` / `sub`）与标准化永久编号管理**（`src/js/store.js`）：
  - 新增 `TASK_LEVELS`（`主任务（M）` / `子任务（S）`）与防复用编号注册表 `workbench_task_code_registry_v1`；
  - 编号格式严格采用 **`员工ID_日期_第几个_主子标识+第几个`**：
    - 主任务如 `0001_20261204_0001_M0`（员工永久 ID + 创建日期 `YYYYMMDD` + 当日 4 位流水号 + `M0`）；
    - 关联主任务的子任务（包括主管 AI 发布的全部子任务）自动继承主任务前缀并按序生成 `0001_20261204_0001_S1`、`S2`、`S3`…；独立子任务分配当日流水号并后缀 `S1`；
    - 启动自动为历史旧任务补齐永久编号，删除任务后编号注册表保留流水号绝不复用。
- **卡片区分展示与「任务信息」展示**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - **大卡片区分**：主任务卡片保持原有简洁样式不变；子任务卡片新增显眼的 **天蓝左边框 + 浅蓝渐变底色**，并在卡片顶部展示 **`↳ 子任务 · S1/S2/S3`** 徽章与等宽 **任务编号**（悬停提示所属主任务）；
  - **任务详情弹窗**：标题栏与 **「任务信息」** 新增 **「任务编号」**、**「任务级别」**（及子任务关联时的 **「所属主任务」**），全局搜索框同步支持直接按任务编号搜索；
  - **新建 / 修改 / 模板**：支持在手动新建、模板保存与修改任务时选择「主任务（M）」或「↳ 子任务（S）」并可选关联所属主任务。
- **执行留档写入任务编号**（`agent_runtime.py`、`server.py`）：
  - 每次执行归档的 `过程资料/output.md` 与 `过程资料/meta.json` 同步写入 `taskCode`、`taskLevel` 与 `memberEmployeeId`，方便后续按编号追溯历史产出。

### 涉及文件
- `src/js/store.js`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`agent_runtime.py`、`server.py`、`docs/logs/project-log.md`

---

## [v0.27.1] - 2026-12-04（新增员工永久数字 ID `0000`–`9999`，改名与删除均永久保留不复用）

### 新增
- **员工永久编号与防复用注册表**（`src/js/store.js`、`server.py`、`src/js/gemini.js`）：
  - 范围 `0000`–`9999`（4 位补零递增，`member_owner` 固定优先分配 `0000`，其余员工按创建顺序依次分配 `0001`、`0002`…）；
  - 新建员工时自动生成并定死 `employeeId`，改名时严格锁定不变并记录曾用名历史（`nameHistory`），删除后在浏览器 `workbench_member_id_registry_v1` 与磁盘 `workspaces/.runtime/member_id_registry.json` 双端永久保留该编号及原工作目录映射，绝不复用；
  - 新建与改名后的工作目录前缀自动携带编号（如 `workspaces/0004_姓名/`），旧档案既有目录保持兼容不破坏；同时写入 `profile/profile.json`、`profile/README.md` 与删除留档时的 `profile/ARCHIVED.txt`，并新增 `GET /api/workspace/member-ids` 接口供启动合并历史编号。
- **前端界面展示**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 人员卡片顶部新增等宽 `ID 0001` 编号徽章；人员新建/编辑弹窗顶部展示只读永久编号栏（新建时预览待分配编号，编辑时显示已锁定提示）；删除确认弹窗明确提示永久编号将保留不复用。

### 涉及文件
- `src/js/store.js`、`server.py`、`src/js/gemini.js`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.27.0] - 2026-12-04（新增员工「主管 / 专员」职级设定、主管向待做事项发布任务三层级权限与 AI 发布标记）

### 新增与变更
- **员工职级下拉菜单替代原「角色 / 岗位」**（`index.html`、`src/js/store.js`、`src/js/ui.js`、`server.py`）：
  - 删除人员档案弹窗原自由填写的「角色 / 岗位」输入框，直接替换为 **「职级」下拉菜单**：`🎯 专员`（默认）与 `👑 主管`；
  - 兼容迁移已有成员档案（`member_owner` 及含主管/负责人字样角色自动迁移为 `主管`，其余为 `专员`），并同步写入 `workspaces/*/profile/profile.json` 与 `README.md`；人员卡片直接展示职级徽章及主管发任务权限标签。
- **主管 AI 员工发布任务权限（三层级设定，默认每次申请）**（`index.html`、`src/js/store.js`、`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 当 AI 员工职级为 **「主管」** 时，档案弹窗显示 **「主管发布任务权限」** 三层级选项：
    1. **自动放行**（`auto`）：主管拆解任务后直接向「待做事项」新建卡片并打上 AI 标记；
    2. **必要时申请**（`ask_when_needed`）：1~2 条普通优先级日常任务直接放行；包含重要/紧急任务、单次 ≥3 条批量发布或涉及预算/排期/对外发布时提交审批；
    3. **每次申请**（`ask_always`，**默认**）：每次向「待做事项」新建卡片前列出完整拟发布任务清单向负责人申请批准，点击 **「✓ 批准并发布任务」** 后直接创建卡片并完成主管任务（无需重复跑模型）。
  - 后端为「主管」职级专属挂载 `publish_todo_task` 工具（Gemini / DeepSeek / 阿里云）并同步支持 ` ```publish_tasks ``` ` JSON 块解析（兼容 Antigravity CLI），同时注入当前团队成员名单与任务类别供主管精准派单；专员职级在服务端硬性禁止调用发布工具。
- **任务发布人归属与卡片内外「AI发布」标记**（`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`）：
  - 任务数据结构新增 `publisherType`（`human` / `ai`）、`publisherId`、`publisherName`、`parentTaskId` 与 `publishedFromKey`（防轮询重复建卡）；
  - **卡片外部**：由 AI 发布的任务在卡片顶部 **重要性标签（普通 / 重要 / 紧急）旁** 醒目展示 `AI发布` 徽章（悬停提示具体发布的 AI 主管）；
  - **任务详情弹窗**：标题栏展示 `AI发布` 徽章，**「任务信息」** 列表首行新增 **「发布人」** 字段（AI 发布任务附带 `AI发布` 标记）。

### 涉及文件
- `src/js/store.js`、`index.html`、`src/styles/main.css`、`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.26.1] - 2026-12-04（任务模板库新增直接「✏️ 编辑模板」能力）

### 新增
- **支持直接修改已保存的任务模板**（`src/js/store.js`、`index.html`、`src/js/ui.js`）：
  - `store.js` 新增 `updateTaskTemplate(id, payload)`（支持撤销）；
  - 模板列表每张模板卡新增 **「✏️ 编辑模板」** 按钮（与「⚡ 直接创建」「选用并新建」清晰区分），点击进入编辑模式并显示「模板名称」与全部字段，提交后直接回写模板本身并返回模板列表，不再误创建新任务。

### 涉及文件
- `src/js/store.js`、`index.html`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.26.0] - 2026-12-03（新增「手动新建 / 从模板新建」双入口与完整任务模板库）

### 新增
- **任务模板持久化与 CRUD**（`src/js/store.js`）：
  - 新增 `workbench_task_templates_v1` 本地存储与 `getTaskTemplates` / `getTaskTemplateById` / `createTaskTemplate` / `createTaskTemplateFromTask` / `deleteTaskTemplate`（均纳入 `undo()` 撤销快照）；
  - 保存模板时完整保留标题、正文、优先级、类别、指派人员、模型覆盖、引用产出、视频提示词素材与定时/周期规则（自动重置触发状态使新任务干净起跑）。
- **新建待做双入口与二级页面流转**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 点击「+ 新建」（或快捷键 `N`）先弹出 **「手动新建」/「从模板新建」** 两项选择弹窗（点击遮罩不误关）；
  - 选择 **「✏️ 手动新建」** 进入现有标准新建待做事项二级表单（支持 `← 返回`）；
  - 选择 **「📋 从模板新建」** 进入二级模板库挑选弹窗，支持实时关键词搜索、删除模板（支持撤销），每条模板均支持 **「选用并编辑」**（全字段预填进新建表单微调后提交）与 **「⚡ 直接创建」**（一键生成待做卡片）。
- **任意卡片一键「保存为模板」**（`index.html`、`src/js/ui.js`）：
  - 在任务详情弹窗的 **「任务信息 → 任务操作」** 区与 **「修改任务」** 页签底部均新增 **「📋 保存为模板」** 按钮（待做 / 进行中 / 已完成 / 历史任务卡片均可保存），弹窗默认回填任务标题并支持自定义模板名称与保存内容预览。

### 涉及文件
- `src/js/store.js`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.25.3] - 2026-12-03（数据表盘新增「美联储联邦基金利率」板块并重构三行均衡布局）

### 新增与优化
- **新增「美联储联邦基金利率」真实行情抓取与展示**（`market_data.py`、`index.html`、`src/js/ui.js`）：
  - 优先调用纽约联储官方 Markets API（`markets.newyorkfed.org` EFFR 接口，直取 FOMC 目标利率区间、有效联邦基金利率 EFFR、较前日 BP 变动与隔夜成交规模），兜底圣路易斯联储 FRED 官方 `DFEDTARL` / `DFEDTARU` / `DFF` 序列，随 5 分钟守护线程自动更新。
- **数据表盘升级为三行均衡布局**（`index.html`、`src/styles/main.css`）：
  - 第 1 行全宽：**实时汇率**（中日 / 中美 / 美日，3 列并排，支持互换与速算）；
  - 第 2 行等宽两列：**美联储今日十年期国债基准利率** + **美联储联邦基金利率**；
  - 第 3 行独立整行：**今日黄金价格**（美元价格 USD/盎司 + 人民币价格 CNY/克，舒展展示）。

### 涉及文件
- `market_data.py`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.25.2] - 2026-12-03（修复 Windows 点击「查看交付」打开资源管理器藏在浏览器后面的问题）

### 修复
- **主动将资源管理器弹出到前台**（`server.py`）：
  - 此前后台服务直接调用 `os.startfile(open_path)`，受 Windows 前台焦点锁限制，资源管理器常在浏览器背后打开、仅在任务栏闪烁；
  - 新增 `open_folder_in_os()`，先通过 Win32 `AllowSetForegroundWindow` 放行焦点，并在打开后自动定位新建或复用的 `CabinetWClass` 窗口执行还原并置顶弹前（随后解除置顶，不永久遮挡其他窗口）。

### 涉及文件
- `server.py`、`docs/logs/project-log.md`

---

## [v0.25.1] - 2026-12-03（周期定时任务升级为「当日到点或超时即补跑」，关机错过不漏跑）

### 优化与修复
- **周期定时任务支持当日开机自动补执行（只补当天、不追补前几天）**（`server.py`、`src/js/store.js`、`src/js/ui.js`）：
  - 原逻辑仅在设定分钟整点（如 `09:00` 这一分钟）精确匹配，若 9 点关机错过则当天作废；
  - 现改为检查 **当日日期匹配 且 当前时间 ≥ 今日设定时刻**，只要今天尚未触发或执行过（无论晚开机 10 分钟还是数小时），启动后立即自动补跑一次并记为当日槽位 `YYYY-MM-DD HH:MM`，同一天绝不重复跑，也不追补前几天；
  - 同时为周期规则记录 `configuredAt` 锚点时间，避免晚上新建「每天 09:00」时当天晚上误触发，顺手补齐定时调度默认模型池对 `agy_cli` 的支持。

### 涉及文件
- `server.py`、`src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.25.0] - 2026-12-03（新增「Antigravity CLI（本机套餐）」模型渠道，免 API Key 复用个人反重力订阅额度）

### 新增
- **安装并接入本机 Antigravity CLI（`agy`）执行引擎**（`agent_runtime.py`、`server.py`）：
  - 本机完成 `agy.exe` 安装并迁移至 `D:\antigravityCLI\bin\agy.exe`（释放 C 盘约 240 MB），后端自动优先检测 D 盘路径与系统 PATH 并自动复用本机登录态；
  - 新增 `POST /api/agy-cli/models`（拉取 `agy models` 实际可用模型并加 `agy:` 前缀防止与付费 Gemini API 冲突）、`POST /api/agy-cli/test`（`agy --print` 连通测试）以及 `/api/provider/balance` 实时查询 `agy usage`（首页直接展示 5 小时与周剩余套餐百分比）；
  - 任务执行走 `_run_agy_cli_task()`（在任务专属沙盒目录运行 `agy --output-format json --sandbox --disable-slash-commands`，超长提示词自动落盘防命令行超长，Word 报告任务自动兜底导出 `.docx`）。
- **「配置模型」弹窗新增第 4 厂商卡片：Antigravity CLI（本机套餐）**（`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 厂商选择区改为 2×2 对称网格，新增 **「Antigravity CLI（本机套餐）」** 入口（免填 API Key，支持一键拉取本机 CLI 可用模型、添加进全局模型池、测试连接及指派给任意 AI 员工）；
  - 首页「目前配置的模型」板块与设置管理「工作台可用模型池」同步展示该渠道与套餐剩余额度，定时任务调度同步支持 `agy_cli` 渠道。

### 涉及文件
- `agent_runtime.py`、`server.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.24.1] - 2026-12-03（优化「数据表盘」外边距留白与全板块字号可读性）

### 优化
- **补齐外围留白，消除贴边感**（`src/styles/main.css`）：为 `.market-dashboard-grid` 补充 `padding: 22px 24px 26px` 与 `gap: 20px`，子板块与子卡片间距同步加宽。
- **全面放大各级标题、标签与核心数字字号**（`src/styles/main.css`）：板块主标题 `18px`、汇率子卡标题（如「中日汇率」）`17px`、主汇率 `28px`、美债指标标签（如「主要报价源」）`13.5px`/值 `15px`/主利率 `44px`、黄金卡标题 `16px`/主价 `32px`、来源副文案与底部参考栏 `13.5px`。

### 涉及文件
- `src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.24.0] - 2026-12-03（新增顶部「数据表盘」页签：汇率互换、美联储十年期国债基准利率与今日黄金价格，内置 5 分钟后台自动抓取）

### 新增
- **后端行情抓取与 5 分钟自动更新引擎**（`market_data.py`、`server.py`）：
  - 新增零依赖行情模块 `market_data.py` 与 `GET /api/market/dashboard`（支持 `?force=1` 强制刷新），在 `server.py` 启动后台守护线程每 **5 分钟（300 秒）** 自动更新并持久化缓存至 `workspaces/.runtime/market_cache.json`；
  - 三大指标均采用公开权威多源容错回退（严禁编造数据）：
    - **汇率（CNY / USD / JPY）**：Yahoo Finance 实时外汇 → 新浪财经实时外汇 → ExchangeRate-API → Frankfurter (ECB)；
    - **美联储今日十年期国债基准利率**：并行拉取盘中实时 10Y 美债收益率（`^TNX`）与圣路易斯联储官方 FRED `DGS10`，兜底美国财政部官方每日收益率曲线；
    - **今日黄金价格**：GoldPrice 现货金 → COMEX 黄金（`GC=F`）→ 新浪伦敦金（`hf_XAU`）→ Gold-API，结合实时 USD/CNY 汇率按 `1 金衡盎司 = 31.1034768 克` 精准折算人民币/克，并同步附带上海金 `Au(T+D)` 实盘参考。
- **顶部新增「数据表盘」页签与三板块看板**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 在顶部导航栏「人员」之后、「设置管理」之前新增 **「数据表盘」** 页签；
  - **板块 1：实时汇率（中日 / 中美 / 美日）**，每组独立支持 **`⇄ 互换`** 方向（如中日 ↔ 日中、中美 ↔ 美中、美日 ↔ 日美，互换偏好持久保存），支持「⇄ 全部互换」与卡片内实时金额速算；
  - **板块 2：美联储今日十年期国债基准利率**，大号收益率读数 + BP 基点涨跌 + 美联储 FRED 官方基准对照；
  - **板块 3：今日黄金价格**，美元价格（USD/盎司）与人民币价格（CNY/克）双主价展示，含盎司折算与上海金参考；
  - 顶部状态条实时显示上次更新时间、5 分钟下次更新倒计时与「🔄 立即刷新」按钮。

### 涉及文件
- `market_data.py`、`server.py`、`index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.23.3] - 2026-12-03（优化任务详情「历程」页签边距与弹窗宽度，消除内容贴边与溢出）

### 优化
- **放宽任务详情弹窗宽度并补齐「历程」页签内边距**（`src/styles/main.css`）：
  - `.modal-wide` 最大宽度从 `560px` 放宽至 `660px`，让 5 页签与多层嵌套轮次/步骤卡片更舒展；
  - 为 `.history-panel-content` 补充 `padding: 16px 18px 20px` 与 `overflow-x: hidden`，消除统计胶囊、轮次速览框、时间轴圆点紧贴弹窗边缘与被滚动条挤压的问题；
  - `.history-digest-head` 改为允许换行，防止右侧提示文字被挤压断行；为轮次卡、步骤卡、目录路径与文本块补齐 `min-width: 0` 与 `overflow-wrap: anywhere` 防止长字符撑出边界。

### 涉及文件
- `src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.23.2] - 2026-12-03（任务「报错」与「审批」页签升级为完整历史倒序列表）

### 优化与修复
- **「报错」与「审批」页签改为完整历史时间线（倒序，最新在前）**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 不再仅展示被覆盖后的最新 1 条，改为聚合该任务 `executionLogs` 与当前状态中的全部报错/审批记录，严格按时间倒序排列（最新一条天然位于最上方；若处于待处理状态则直接置顶展示操作栏，其余历史记录依次排在下方，附带 `第 N 轮 · Step K` 轮次步骤徽章、使用模型与当时的处理结果）；
  - 「审批」与「报错」页签顶部同步显示历史总条数徽章（小红/橙点依然仅在存在待处理项时亮起）。
- **完善报错重试与审批历史快照留档**（`src/js/store.js`）：
  - 修复点击「按说明重新执行」触发 `startTaskExecution()` 或 `requestTaskApproval()` 时未同步回写旧报错日志 `errorSnapshot` 状态（`retried` / `resolvedAt` / `resolutionNote`）的问题，并在 `errorSnapshot` / `approvalSnapshot` 中补充记录员工名与模型 ID。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.23.1] - 2026-12-03（修复员工档案「视频生成」能力类型无法保存的 Bug + 万相模型后端防呆兜底）

### 修复
- **修复新建/编辑员工时 `modelMode: 'video'` 被重置为 `text` 的 Bug**（`src/js/store.js`）：
  - `createMember()` 与 `updateMember()` 之前白名单漏写了 `'video'`，且未持久化 `videoSize` 与 `videoDuration`，导致选择「🎬 视频生成（万相）」保存后自动回退为「常规工具」；现已完整补齐校验与持久化。
- **后端万相视频模型自动防呆兜底**（`agent_runtime.py`）：
  - 当 `provider == "aliyun"` 且模型为万相视频模型（`wan*-t2v` / `i2v` / `kf2v` / `r2v`）时，即使传入 `model_mode="text"` 也会自动路由至 `_run_aliyun_wanx_video_generation()`，避免误走百炼 OpenAI 兼容聊天接口报错 404。

### 涉及文件
- `src/js/store.js`、`agent_runtime.py`、`docs/logs/project-log.md`

---

## [v0.22.1] - 2026-12-02（首页头部仪表盘增高、模型字体放大与背景图上下分栏毛玻璃化）

### 优化
- **放大「目前配置的模型」字体**（`src/styles/main.css`）：厂商名 `14px`、余额标签 `12.5px`、模型标签 `13px`，整体可读性更清爽。
- **首页头部板块整体增高约 52px**（`src/styles/main.css`）：`.dashboard-layout` 与 `.dashboard-visual` 最小高度提升至 `344px`，同步放宽右侧「待审批 / 报错处理」列表可视高度至 `158px`。
- **左侧背景图改为上下两栏结构**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：上方 `.dashboard-visual-stage` 纯净展示背景图不被文字遮挡，下方独立 `.dashboard-visual-caption` 区域承托「晚上好 · 欢迎回到工作台」与实时统计，并通过同源背景模糊蒙版（`blur(22px)` + 半透明磨砂渐变）自然衔接画面色调。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.22.0] - 2026-12-02（新增 Gemini 原生语音合成 TTS、任务「引用产出」跨员工接力与 5 页签单行对齐）

### 新增与优化
- **人员档案升级为 3 种模型能力类型 + 音色配置**（`index.html`、`src/js/store.js`、`src/js/ui.js`、`server.py`、`src/styles/main.css`）：
  - 原「是否为生图模型」升级为 **「模型能力类型」**：`常规工具（文本/研报/代码）` / `🎨 原生生图` / `🎙 语音合成 TTS`（向下兼容既有 `isImageModel` 字段）；
  - 选择 **语音合成 TTS** 时展开 **默认音色** 下拉菜单（`Kore` / `Aoede` / `Zephyr` / `Leda` / `Charon` / `Puck` / `Fenrir` / `Orus`），人员卡片显示 `🎙 语音合成（音色）` 徽章。
- **Gemini 原生 TTS 音频合成与内嵌试听**（`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 新增 `_run_gemini_tts_generation()`，对 TTS 员工自动发送 `generationConfig.responseModalities = ["AUDIO"]` 与 `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`（不挂载 3 大代码工具），将返回的 16-bit PCM 音频用 Python 内置 `wave` 零依赖封装为标准 `.wav` 存入 `结果展示/`；
  - 任务详情「任务信息」页签与「历程」每步卡片内置 `<audio controls>` 播放器，支持直接点播试听、对比多轮配音及下载音频。
- **跨员工「引用产出」接力**（`index.html`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 新建与修改任务弹窗新增 **「引用产出」** 下拉框，可选择其他已完成任务的最新产出作为输入文稿（如让配音师傅直接朗读大肥鱼刚写好的经济新闻稿，或让美工结合大肥鱼简报画海报）；TTS 模式会自动清洗 Markdown 符号并将任务正文/审核意见作为播报风格指示。
- **界面细节修复**（`src/styles/main.css`）：
  - 将任务详情弹窗页签栏 `.task-modal-tabs` 调整为 `repeat(5, minmax(0, 1fr))`，5 个页签（`任务信息 / 历程 / 修改任务 / 审批 / 报错`）清爽单行对齐不再折行。

### 涉及文件
- `agent_runtime.py`、`server.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.21.0] - 2026-12-02（历史任务卡片内置左侧时间筛选栏与二级日期选择弹窗）

### 新增
- **历史任务左侧时间筛选栏**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 在「历史任务」卡片内新增左侧导航栏：上方为 **「全部」**，下方分隔为 **「今日」「本周」「本月」** 与 **「📅 时间筛选」**，实时展示各时间段对应归档条数，右侧内容板块即时联动过滤。
- **二级日期选择弹窗**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 点击 **「📅 时间筛选」** 弹出二级日期选择弹窗（点击遮罩不误关），支持日期选择器与「近期有归档记录的日期」一键快捷选择，实时预览选中日期的历史任务条数；
  - 点击「确认查看该日任务」后直接在历史任务内容板块展示该日归档任务，顶部显示当前筛选日期条（支持「换一天」或「返回全部」）。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.20.1] - 2026-12-02（明确区分「轮次 Round」与「步骤 Step」两级项目管理体系）

### 重构与优化
- **严格界定「轮次（Round）」与「步骤（Step）」**（`src/js/store.js`、`src/js/gemini.js`、`server.py`、`agent_runtime.py`）：
  - **轮次（Round · 第 1 轮 / 第 2 轮…）**：指任务从非「进行中」状态（待做 / 已完成 / 历史任务）进入「进行中」的大周期（如首次执行 = 第 1 轮，完成后打回重做或周期下次触发 = 第 2 轮）；
  - **步骤（Step · Step 1 / Step 2…）**：指同一轮「进行中」内部因审批通过续跑、报错后按说明重试等产生的每一次执行动作，留在当前轮次内递增 Step，不再错误拉高轮次号；
  - 新增 `resolveLogsRoundSteps()` 兼容老任务历史日志，自动将历史连续未完成的审批/报错重试归并为同一轮的多个 Step。
- **产出目录命名对齐 Round + Step**（`server.py`、`agent_runtime.py`）：
  - 每轮首步命名为 `YYYYMMDD_HHMMSS_<任务名>_roundN`，同轮内重试/审批续跑步骤自动命名为 `YYYYMMDD_HHMMSS_<任务名>_roundN_stepK`，`meta.json` 与 `output.md` 同步写入 `roundNumber` 与 `stepNumber`。
- **「历程」页签升级为「轮次大卡 → 嵌套 Step 明细」**（`index.html`、`src/js/ui.js`、`src/styles/main.css`）：
  - 顶部统计同时展示 `进入执行 N 轮` 与 `累计步骤 M Step`；
  - 轮次速览按真正的「进入执行轮次」每轮聚合为一行故事线（汇总该轮全部审批、报错、修复与最终产出文件）；
  - 下方时间线按「第 N 轮」大卡片展示，卡片内按顺序呈现 `Step 1 → Step 2 → …` 每步明细；看板多轮徽章与旧折叠日志同步更新为 `第 R 轮 · Step S`。

### 涉及文件
- `server.py`、`agent_runtime.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

### 修复补充
- 修复在打回重做（或审批挂起后点击批准继续）场景下，因沿用 `rework` 上下文导致「申请权限」与「批准后继续执行」被误拆为两轮的问题：改为仅在真正发起新一轮打回（`isNewRework`）或从非「进行中」进入时递增轮次，审批申请与批准续跑一律归入同一轮的不同 Step。
- 修复修改 AI 员工默认模型后，已有任务拖入「进行中」仍沿用创建时冻结的旧模型的问题：新建/编辑任务若未单独指定异于员工默认值的模型则保持跟随员工默认模型（`modelId: null`），且在 `updateMember()` 修改员工默认模型时自动同步刷新未归档/未删除的关联任务。

---

## [v0.20.0] - 2026-12-02（新增任务「历程」轮次项目管理与产出目录按第 N 轮命名）

### 新增与升级
- **产出目录按执行轮次规范命名**（`server.py`、`agent_runtime.py`、`src/js/gemini.js`）：
  - `create_task_output_dir()` 新增 `run_number` 参数，本地 `outputs/` 文件夹命名升级为 `YYYYMMDD_HHMMSS_<任务名>_第N轮任务`（例如 `20261202_181726_画一张鹈鹕骑自行车_第2轮任务`），同步兼容后台定时任务与同秒防冲突；
  - `过程资料/meta.json` 与 `过程资料/output.md` 同步记录 `runNumber`（执行轮次）。
- **每轮审计快照与永不覆盖的审批/报错闭环**（`src/js/store.js`、`src/js/gemini.js`）：
  - 每条执行记录持久化 `runNumber`、`triggerType`（首次 / 定时 / 审批继续 / 报错重试 / 审核打回 / 重跑）、`inputSnapshot`、`inputDiff`（自动比对上一轮标题、正文、模型、执行人及审核/报错指引变更）、`approvalSnapshot`、`errorSnapshot` 与 `resolvedPreviousError`；后续轮次不再覆盖历史轮次的审批与报错详情。
  - 报错重试与打回重做提示词新增「`【本轮修改要点】`」输出要求，方便自动提炼每轮具体修复内容。
- **任务详情新增独立「历程」页签与轮次速览**（`index.html`、`src/js/ui.js`、`src/styles/main.css`）：
  - 任务详情拆为五页签：`任务信息 | 历程 (N) | 修改任务 | 审批 | 报错`；
  - 顶部提供项目管理总览条（共执行轮数、交付版数、打回数、审批数、报错数、累计耗时）与按 **第 1 轮 → 第 N 轮** 正序排列的 **一句话轮次速览**（如 `第 1 轮：执行「…」，审批 1 次…，报错 1 次…` / `第 2 轮：按审核意见更改「…」，报错已解决，输出文件：…`），点击任意轮次可平滑定位到对应时间线卡片；
  - 支持按「全部 / 仅交付版 / 含审批与打回 / 含报错」筛选及正序/倒序切换，每轮卡片完整展示本轮要求变更、审批/报错闭环、修改要点、图片对比缩略图、打开第 N 轮目录按钮及折叠正文/工具轨迹；看板多轮任务卡片新增 `共 N 轮` 徽章。

### 涉及文件
- `server.py`、`agent_runtime.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.19.0] - 2026-12-02（AI 员工档案新增「是否为生图模型」选项与 Gemini 原生生图落盘预览）

### 新增
- **人员档案「是否为生图模型」显式开关**（`index.html`、`src/js/store.js`、`src/js/ui.js`、`server.py`、`src/styles/main.css`）：
  - 在 AI 员工新建/编辑档案弹窗的默认模型下方新增 **「是否为生图模型」** 选项（`否（常规文本 / 工具执行）` / `🎨 是（开启原生生图）`），并持久化至前端档案与本地 `profile/profile.json`、`profile/README.md`。
  - 开启生图模式的 AI 员工卡片展示 `🎨 生图模型` 徽章，便于一眼区分视觉设计类员工。
- **Gemini 原生生图分支与多轮打回改图**（`agent_runtime.py`、`server.py`、`src/js/gemini.js`）：
  - 新增 `_run_gemini_image_generation()`：当员工 `isImageModel` 为 `true` 时，不再挂载 `web_search` / `write_file` / `run_python` 三大代码工具，改为开启 `generationConfig.responseModalities = ["TEXT", "IMAGE"]` 直接出图；
  - 自动跳过模型中间 `thought: true` 思考草稿，将最终 `inlineData` 图像解码保存为 `结果展示/<任务名>.png`；
  - 支持 **「打回重做」多轮改图**：重做时自动把上一版 `结果展示/` 中的成图作为参考图一并传给生图模型，结合审核意见精准修改重绘。
- **任务详情页内联图片预览**（`index.html`、`src/js/ui.js`、`src/styles/main.css`）：
  - 任务详情「任务信息」页签新增 **「🎨 本次生成图片预览」** 画廊区块，完成生图后直接展示成图缩略图，点击可在新标签页查看大图。

### 涉及文件
- `agent_runtime.py`、`server.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

### 修复补充
- 修复 `setChipGroupActive` 处理驼峰属性名（`imageModel` → `data-image-model`）时选择器不匹配导致「是否为生图模型」按钮状态未切换的问题；
- 在 `src/styles/main.css` 补齐 `.permission-chip.active` 及 `[data-image-model="true"/"false"]` 的选中高亮样式（浅色/深色主题均清晰可见）。

---

## [v0.18.1] - 2026-12-02（周期性任务豁免自动历史归档，满 3 天自动回到待做待命）

### 优化与修复
- **防止周期性任务因归档失活**（`src/js/store.js`）：
  - 新增 `isRecurringTask()` 判断，改造 `sweepAutoArchive()` 与 `archiveAllDone()`：
    - 普通任务与单次定时任务（`once`）在「已完成」超过 3 天或点击「全部归档」时仍正常进入「历史任务」；
    - 周期性任务（`recurring`）豁免历史归档，改为自动移回 **「待做事项」** 继续等待下次定时触发，且完整保留上一期交付成品与执行日志。
- **交付查看与手动停用提示完善**（`src/js/ui.js`）：
  - `getCurrentSuccessfulExecution()` 兼容处于「待做事项」的周期性任务，回到待做后依然可一键查看上一期成品；
  - 仅在用户单独手动将周期任务归档至「历史任务」时视为暂停周期调度：卡片与详情页签标示 `（已暂停）` 并弹出明确提示，移回「待做事项」即自动恢复周期调度；「全部归档」Toast 清晰区分归档数与回流待做的周期任务数。

### 涉及文件
- `src/js/store.js`、`src/js/ui.js`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.18.0] - 2026-12-02（普通任务与定时/周期任务全面升级为后端持久化后台执行）

### 新增与重构
- **后端持久化异步任务队列**（`server.py`、`agent_runtime.py`）：
  - 新增 `POST /api/agent/start`、`GET /api/agent/jobs`、`GET /api/agent/status` 接口，状态持久化至 `workspaces/.runtime/jobs.json`；
  - 点击「执行任务」后立刻派发至 `server.py` 后台线程执行，与浏览器页面彻底解耦——**刷新页面（F5）或直接关闭浏览器均不会中断执行**，且完整兼容 GPT（Codex）在 `v0.17.2`–`v0.17.6` 引入的 Word 分阶段研报管线、断点续传、成品校验与唯一目录分配；
  - `agent_runtime.py` 通过 `on_progress` 实时回传当前思考/工具调用/报告写作阶段至后台队列，服务重启时自动将上次意外中断的残留任务标记为可重试报错，同时过滤黑窗口高频轮询访问日志保持输出清爽。
- **后端定时/周期任务守护调度器**（`server.py`）：
  - 新增 `POST /api/scheduler/sync` 与 `GET /api/scheduler/state`，前端自动将带定时的任务、员工、类别及模型配置同步至 `workspaces/.runtime/schedules.json`（智能保留服务端更新过的触发时间槽防重复触发）；
  - `server.py` 启动时自动拉起后台守护线程，**只要黑窗口（`start.bat`）保持开启，即便关闭浏览器网页，单次定时与每天/每周/每月周期任务仍会按时自动触发并落盘交付**（`向我申请` 权限的定时任务会自动挂起待审批而不越权执行）。
- **前端实时轮询对账与无感断点续接**（`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 新增 `Workbench.agentJobs`（`startJob` / `fetchJobs` / `syncScheduler`），`store.js` 加载时不再误将携带 `jobId` 的后台任务标为中断，改为交由 `pollBackgroundJobs()` 启动即对账；
  - 进行中卡片与详情弹窗状态胶囊实时显示后端当前执行阶段（如 `进行中，已用时1分12秒 · 撰写报告正文…`）；
  - 检测到 `server.py` 在线时自动停用浏览器端重复定时器，统一由服务端守护线程单一调度；未启动 `server.py` 时自动平滑回退原直连与浏览器定时模式。

### 涉及文件
- `server.py`、`agent_runtime.py`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.17.6] - 2026-12-02（执行日志折叠工具调用轨迹）

**修改者：GPT（Codex）**

- 每次执行记录中的工具调用轨迹默认收起。标题显示调用步数，可单独展开查看。
- 涉及文件：`src/js/ui.js`、`src/styles/main.css`。

---

## [v0.17.5] - 2026-12-02（任务详情拆分为四个页签）

**修改者：GPT（Codex）**

- 任务详情按「任务信息」「修改任务」「审批」「报错」分栏。任务信息集中显示已保存的内容、任务操作、本次交付、重做意见和执行日志。
- 审批和报错有待处理标记。点击看板或首页提醒可直达对应页签，切换页签时保留未提交的编辑内容。
- 执行、审批继续和报错重试使用已保存的任务设置。更改任务设置后通过「保存修改」提交。
- 涉及文件：`index.html`、`src/styles/main.css`、`src/js/ui.js`。

---

## [v0.17.4] - 2026-12-02（Word 研报分阶段执行与重试）

**修改者：GPT（Codex）**

- Word 报告依次收集资料、撰写正文和导出。资料收集有独立预算，写作请求关闭工具。后端用固定程序生成 Word 并验证文件后再交付。
- 正文异常时自动补请求一次。数据、草稿与阶段存入过程资料。相同任务可在一小时内复用资料或草稿，补充修改意见时重写正文。
- 报错重试沿用已有权限流程，不再自动传入已审批标记。
- 涉及文件：`agent_runtime.py`、`report_docx.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`src/js/store.js`、`docs/rules/agent-execution-standards.md`。

---

## [v0.17.3] - 2026-12-02（区分本次交付与被退回版本）

**修改者：GPT（Codex）**

- 卡片和任务详情顶部只为最新一次成功执行的成品提供「查看本次交付」，按钮只统计成品。
- 打回重做后，任务详情保留审核意见与被退回版本。审批、失败重试和刷新页面后仍保留记录。新版交付后，旧版与审核意见留在执行日志。
- 同秒执行同名任务时为每次执行分配独立目录。找不到该次交付的文件时显示提示。
- 涉及文件：`index.html`、`src/styles/main.css`、`src/js/ui.js`、`src/js/store.js`、`src/js/gemini.js`、`server.py`。

---

## [v0.17.2] - 2026-12-02（检查最终成品，未完成时显示报错）

**修改者：GPT（Codex）**

- 为 AI 员工预留生成和检查交付文件的工具轮次。后台拦截漏执行的工具调用、异常结束的模型回复和缺失或损坏的 Word 文件。
- 未完成的回复与文件留作过程资料，工作台弹出带「查看处理」的报错，任务保留在「进行中」并可重试。
- 涉及文件：`agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`docs/rules/agent-execution-standards.md`。

---

## [v0.17.1] - 2026-12-02（修复刷新中断或旧版失败任务未同步展示在报错提醒区的问题）

### 修复
- **自动补齐失败任务报错单**（`src/js/store.js`）：修复此前因页面刷新导致执行中断（或旧版失败残留）的「进行中」任务仅将日志标为 `failed` 而未生成 `errorReport`，导致卡片红框提醒与首页「待审批 / 报错处理」漏展的问题；加载时自动为该类未处理失败任务补齐 `errorReport` 并在三处同步提醒。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.17.0] - 2026-12-02（首页仪表盘时钟/天气并排 + 新增「目前配置的模型与余额剩余」模块）

### 新增与优化
- **API 余额查询接口**（`server.py`、`src/js/gemini.js`）：
  - 新增 `POST /api/provider/balance` 代理接口绕过浏览器跨域限制：
    - **DeepSeek 官方 API** 自动调用 `GET /user/balance` 获取真实币种与余额（含充值/赠送明细悬浮提示）；
    - **兼容常见中转站（OneAPI / NewAPI 等）** 自动兜底查询 `/v1/dashboard/billing/subscription` + `usage`；
    - **Google Gemini 官方 API** 如实标注官方不提供凭 API Key 查询余额的接口（中转站则照常尝试查询）。
- **首页仪表盘三行重排**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 第 1 行将 **时钟** 与 **天气** 合并为同一行的左右两块；
  - 腾出的第 2 行新增 **「🤖 目前配置的模型」** 区块，展示当前已接入的厂商、已启用模型标签与实时余额剩余（支持一键「↻ 查余额」与「配置」直达，保存配置后自动刷新余额）；
  - 第 3 行保留 **「⚠ 待审批 / 报错处理」**。

### 涉及文件
- `server.py`、`index.html`、`src/styles/main.css`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.16.0] - 2026-12-02（统一「移入待做」文案、新增「打回重做」审核意见与执行结果/日志默认折叠）

### 新增与优化
- **「重开」统一明确为「移入待做」**（`src/js/ui.js`）：已完成、历史任务与进行中卡片及详情弹窗中涉及回到待做列的操作全部统一为清晰易懂的 **「移入待做」**。
- **新增「↩ 打回重做」审核反馈闭环**（`index.html`、`src/styles/main.css`、`src/js/gemini.js`、`src/js/ui.js`）：
  - 在已完成与历史任务卡片及详情弹窗顶部新增 **「打回重做」** 按钮；
  - 点击弹出 **「添加审核意见或说明」** 弹窗，展示上一版产出摘要并输入进一步修改提示词，提交后自动把「原任务 + 上一版成果与文件清单 + 最新审核意见」一并传给 AI 员工重做。
- **执行结果与执行日志默认收起**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 任务详情弹窗内的「AI 执行产出」与「执行日志」默认折叠收起，点击各自标题栏即可平滑切换展开/收起（「复制结果」独立触发不误触折叠）。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/gemini.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.15.0] - 2026-12-02（重构「仅重要事项申请」为工具层 + 语义决策层双重判定）

### 重构与新增
- **废除按紧急度机械拦截**（`src/js/ui.js`、`src/js/store.js`）：移除此前「仅重要事项申请（`ask_important`）」仅靠 `priority === 'high' / 'urgent'` 拦截的粗糙逻辑，更新权限说明为按动作风险与决策影响判定。
- **第一层：后端工具层实时硬拦截**（`agent_runtime.py`、`server.py`）：
  - 新增 `check_tool_approval_needed()`，在工具执行前实时校验：
    - `web_search`、`fetch_url`、`read_file`、`list_files` 及新建文件的 `write_file` 自动放行；
    - 权限为 `ask_important` 且未获批时，准备调用 `run_python` 运行本地脚本或 `write_file` 覆盖已有文件会立即暂停，保留已完成前置步骤并返回结构化审批单；
    - 任何权限触碰沙盒外路径或系统高危脚本均触发 `outsideSandbox: true` 硬红线审批。
  - 负责人点击「批准并继续执行」后透传 `approvalGranted: true` 放行执行。
- **第二层：语义决策层写入员工 Rule 与系统提示词**（`docs/rules/agent-execution-standards.md`、`src/js/gemini.js`、`agent_runtime.py`）：
  - 明确规范方案拍板、预算成本、对外发布、删除/覆盖重要成果与关键歧义场景由 AI 整理利弊后主动提交 `approval_request`。

### 涉及文件
- `agent_runtime.py`、`server.py`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.14.0] - 2026-12-02（新建/编辑任务新增互斥的「单次定时执行」与「周期性任务」功能）

### 新增
- **互斥定时配置界面**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 在「新建待做事项」和「任务详情编辑」弹窗中新增 **「⏰ 单次定时执行」** 与 **「🔁 周期性任务」** 两个互斥复选框（勾选其一自动取消另一项，均可取消恢复普通任务）。
  - 勾选 **单次定时执行** 后展开日期时间选择器（默认预填 10 分钟后）；
  - 勾选 **周期性任务** 后展开联动下拉菜单：选择 **每天 / 每周（周一~周日）/ 每月（1日~31日）** 的 **几点（00~23时）几分（00~59分）** 执行。
- **卡片定时徽章与自动触发调度**（`src/js/store.js`、`src/js/ui.js`）：
  - 带有定时/周期配置的任务卡片展示对应徽章（如 `⏰ 定时 12-02 14:30`、`🔁 每周一 09:00`）。
  - 工作台页面打开时每秒巡检到达设定时间的定时/周期任务，自动派发执行并记录已触发时间槽防止重复触发。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.13.2] - 2026-12-02（已成功且未修改的任务再次执行时弹窗提示确认）

### 新增
- **任务内容指纹追踪与重复执行确认**（`src/js/store.js`、`index.html`、`src/js/ui.js`）：
  - 任务成功完成时记录内容签名（`lastCompletedSignature`，覆盖标题、正文、优先级、类别、指派员工与所用模型），修改任务内容时自动标记 `modifiedSinceLastSuccess = true`。
  - 对于已成功执行过且未修改过内容的任务，无论是拖拽进入「进行中」、点击卡片「重新执行」还是在详情弹窗点击执行，均弹出 **「已执行过该任务，是否再次执行？」** 确认框；若已修改过任务内容则直接执行不弹提示。

### 涉及文件
- `src/js/store.js`、`index.html`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.13.1] - 2026-12-02（修改人员档案姓名时同步重命名本地工作目录与关联引用）

### 优化
- **本地目录同步重命名**（`server.py`、`src/js/gemini.js`）：`/api/workspace/sync` 支持传入 `previousWorkspaceDir`，修改员工姓名时自动安全重命名（或合并迁移）`workspaces/<旧目录>` → `workspaces/<新目录>`，并在 `logs/activity.jsonl` 写入重命名记录。
- **前端引用同步迁移与实时预览**（`src/js/store.js`、`src/js/ui.js`）：改名后自动迁移前端产出索引及所有历史/已完成任务的 `workspaceDir` 路径，确保「📂 查看产出」和文件预览链接不断链；编辑档案输入新姓名时实时预览更新后的工作目录名。

### 涉及文件
- `server.py`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.13.0] - 2026-12-02（新增【历史任务】与【已删除】卡片，统一「归档」定义与二级彻底删除确认）

### 新增与重构
- **统一「归档」语义并新增【历史任务】卡片**（`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`）：
  - 彻底区分 **「已完成」**（`done`）与 **「历史任务」**（`archived`）：全站所有「归档」按钮、标签、弹窗操作与 Toast 提示均统一指向归档进 **【历史任务】**，去掉【已完成】上的旧「归档」字样并新增「全部归档」快捷操作。
  - 新增 `sweepAutoArchive()` 定时/加载巡检：**已完成超过 3 天** 的任务自动归档至【历史任务】（兼容迁移旧版已完成任务的时间戳）。
- **新增【已删除】卡片与二级彻底删除确认**（`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`）：
  - 删除任务改为软删除进入 **【已删除】**（`deleted`），表盘仅展示 **30 天内** 的已删除任务；超过 30 天自动从表盘清理隐藏，**但完整保留在本地数据库中**（并在卡片顶部给出保留提示）。
  - 【已删除】卡片提供 **「恢复任务」** 与 **「彻底删除该任务」** 按钮；点击 **「彻底删除该任务」** 弹出两步 **二级确认弹窗**（第 1 步确认 → 第 2 步最终警告确认），再度确认后调用 `permanentlyDeleteTask()` 从数据库永久清除。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.12.0] - 2026-12-02（任务产出拆分为「结果展示/」与「过程资料/」两层标准）

### 新增与优化
- **两层产出归档标准写入员工 Rule**（`docs/rules/agent-execution-standards.md`、`src/js/gemini.js`、`agent_runtime.py`）：
  - 每个任务产出目录严格拆分为顶层两个清晰文件夹：
    - `结果展示/`：仅放给人类直接阅读/打开的最终成果（文字简报 `.md`、交互图表 `.html`、图片 `.png`/`.svg` 等）；
    - `过程资料/`：统一收纳抓取脚本 `code/`、原始中间数据 `data/`、完整执行轨迹 `output.md` 与 `meta.json`。
  - `agent_runtime.py` 新增 `organize_task_deliverables` 自动收尾整理与兜底机制：即使模型写到其他目录，后端也会自动把面向人类的图表/简报归位到 `结果展示/`、脚本与原始数据归位到 `过程资料/`，若缺少文字说明自动生成清爽的 `结果展示/结果说明.md`。
- **「📂 查看产出」直达「结果展示/」与弹窗分层高亮**（`server.py`、`src/js/ui.js`、`src/styles/main.css`）：
  - 点击任务卡片或弹窗的 **「📂 查看产出」** 默认直接打开该任务的 `结果展示/` 文件夹；
  - 弹窗执行日志中将 **✨ 结果展示** 文件高亮置顶，**📦 过程资料** 次级收纳，方便一键预览图表与简报。
- **存量整理**：已将此前「大肥鱼」产出的 `20261202_013250_黄金测试` 按新规范整理为 `结果展示/` + `过程资料/`。

### 涉及文件
- `agent_runtime.py`、`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`src/styles/main.css`
- `docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`
- `workspaces/大肥鱼_ai_fast/outputs/20261202_013250_黄金测试/`

---

## [v0.11.1] - 2026-12-02（运行中任务新增「执行报错」提醒与人工介入闭环）

### 新增
- **双通道触发执行报错**（`src/js/store.js`、`src/js/gemini.js`、`agent_runtime.py`、`src/js/ui.js`）：
  1. **AI 主动报错协议**（`error_report`）：写入员工执行基准与系统提示词，当 AI 员工遇到自身无法解决的问题（如取不到真实数据、需求矛盾或缺少关键资料）时，严禁编造结果，主动上报报错摘要、原因详情与建议人类对应方案；
  2. **运行时硬报错捕获**：API 调用异常、超时、配置错误或本地代理报错时自动转入同一报错处理流程，任务留在「进行中」不自动归档。
- **卡片红框提醒 + 人工对应面板 + 首页仪表盘联动**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 「进行中」卡片出现未处理报错时亮起红框并展示 **「⛔ 执行报错 + 查看处理」** 提醒条，同步汇总至首页仪表盘右侧「待审批 / 报错处理」模块。
  - 任务详情弹窗新增红色 **「⛔ 执行报错 · 需人工处理」** 区块，支持填写修改指引后点击 **「↻ 按说明重新执行」**（自动附带指引重跑），或点击 **「✓ 标记已人工接手」**。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`agent_runtime.py`
- `docs/rules/agent-execution-standards.md`、`docs/logs/project-log.md`

---

## [v0.11.0] - 2026-12-02（AI 员工升级为具备三大动手工具的真实 Agent 子代理）

### 新增
- **Agent 工具调用引擎**（`agent_runtime.py`、`server.py`）：
  - 新增 `POST /api/agent/execute` 接口，支持 **DeepSeek**（OpenAI 兼容 `tools` / `tool_calls`）与 **Google Gemini**（`functionDeclarations` / `functionCall`）双协议多轮工具循环（单任务最多 12 轮，不支持工具的旧模型自动平滑降级）。
  - 为 AI 员工正式装配三大受项目沙盒严格约束的动手工具：
    1. **联网检索与抓数**（`web_search`、`fetch_url`）：零依赖接入 Bing RSS + DuckDuckGo 兜底搜索与公开网页/JSON/CSV 抓取（内置内网/本机 SSRF 防护）；
    2. **沙盒文件读写与列目录**（`write_file`、`read_file`、`list_files`）：严格锁定在当前任务专属目录 `workspaces/<员工>/outputs/<时间_任务名>/` 内直接生成真实 `.html` / `.csv` / `.md` / `.py` 文件；
    3. **沙盒内运行 Python 脚本**（`run_python`）：保存并运行 Python 3 脚本（工作目录锁定任务产出目录、45 秒超时保护、拦截注册表/系统盘/越界破坏操作）。
- **前端工具轨迹与产出文件直达**（`src/js/gemini.js`、`src/js/store.js`、`src/js/ui.js`、`src/styles/main.css`）：
  - 派发 AI 任务时优先走本地 `/api/agent/execute` 引擎（若未启动 `server.py` 则自动回退浏览器直连纯文本模式）。
  - 任务详情弹窗的执行日志区新增 **🔧 工具调用轨迹**（逐步展示工具名、参数、耗时与成败）与 **📄 产出文件直达链接**（点击 `.html` 图表等文件可直接在浏览器新标签打开预览），任务卡片「📂 查看产出」同步显示生成文件数。

### 涉及文件
- `agent_runtime.py`、`server.py`
- `src/js/gemini.js`、`src/js/store.js`、`src/js/ui.js`、`src/styles/main.css`
- `docs/rules/agent-execution-standards.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.10.2] - 2026-12-02（任务完成后自动归档 + 「查看产出」一键打开本地结果文件夹）

### 新增与优化
- **执行完成自动归档**（`src/js/store.js`、`src/js/ui.js`）：AI 员工执行完成后，先将产出写入其专属 `outputs/<时间>_<任务名>/` 目录并记录路径，随后自动将任务卡片归档移入 **「已完成（归档）」** 列。
- **「📂 查看产出」快捷按钮**（`server.py`、`src/js/gemini.js`、`src/js/ui.js`、`src/styles/main.css`）：
  - 在已有产出的任务卡片和任务详情弹窗顶部均新增 **「📂 查看产出」** 按钮；
  - 扩展 `/api/workspace/open` 支持直达具体任务的结果子文件夹 `workspaces/<员工目录>/outputs/<任务结果目录>/`（若该子目录不存在则自动回退到该员工的 `outputs/` 目录），兼容此前已完成的任务卡片。

### 涉及文件
- `server.py`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.10.1] - 2026-12-02（精简「配置模型」按钮文案并修正厂商就绪状态判定）

### 修复与优化
- **右上角按钮文案精简**（`src/js/ui.js`）：「配置模型」按钮固定只显示 `配置模型`，不再拼接额外的「X 厂商已就绪」文字。
- **厂商就绪状态判定修正**（`src/js/gemini.js`）：`isProviderReady` 改为同时要求「已配置 API Key 或代理」且「已启用至少 1 个实际模型」，避免未启用任何模型的厂商（如曾切过代理模式的 Gemini）误报为已就绪。

### 涉及文件
- `src/js/gemini.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.10.0] - 2026-12-02（员工专属工作目录、并行资料/产出/日志文件夹与删除留档确认）

### 新增
- **员工专属工作目录体系**（`server.py`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`index.html`、`src/styles/main.css`）：
  - 为每位员工在项目沙盒 `workspaces/<员工名>_<短ID>/` 下建立独立工作目录，包含三个并行子文件夹：
    - `profile/`：员工档案资料（`profile.json`、`README.md`、上传的 `avatar.jpg`）
    - `outputs/`：该员工的任务产出资料文件夹（AI 执行完成后自动按 `<时间>_<任务简名>/output.md` + `meta.json` 归档落盘，同时保留前端索引支持离线下载 `.md`）
    - `logs/`：员工执行与变更日志（`activity.jsonl`）
  - `server.py` 新增严格沙盒校验的工作目录接口：`/api/workspace/sync`、`/api/workspace/save-output`、`/api/workspace/open`、`/api/workspace/delete`（同时清除 `server.py` 残留的旧硬编码模型回退）。
  - 人员卡片展示专属目录路径与产出份数；人员档案弹窗新增「专属工作目录」面板，支持一键打开本地目录/产出文件夹及下载历史产出。
- **写入员工 Rule 与 AI 系统提示词**（`docs/rules/agent-execution-standards.md`、`src/js/gemini.js`）：
  - 在员工执行基准文档及每次 AI 执行的系统提示词中，明确要求 AI 员工将全部任务产出存入自己工作目录下的 `outputs/` 文件夹。
- **删除员工遗留档案确认弹窗**（`index.html`、`src/styles/main.css`、`src/js/ui.js`）：
  - 删除员工时弹出专用确认弹窗，展示该员工的工作目录路径与内容概览，支持在 **「仅删除员工（保留资料）」** 与 **「删除员工并删除遗留资料」** 之间明确选择。

### 涉及文件
- `server.py`、`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `docs/rules/agent-execution-standards.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `workspaces/*`

---

## [v0.9.2] - 2026-12-02（人员档案头像上传与 1:1 裁剪缩放功能）

### 新增
- **人员档案头像设置**（`index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`）：
  - 在新建/编辑人员档案弹窗中新增「档案头像」区域，支持上传本地图片与一键恢复默认文字头像。
  - 复用交互式图片裁剪弹窗，新增 **1:1 头像裁剪模式**（支持拖动位置、滚轮/滑块 100%~300% 缩放、圆形/圆角方框参考线预览），输出清晰轻量的 `256×256` 压缩头像并持久化至 `localStorage`。
  - 上传的头像同步展示在【人员】卡片列表以及【任务】卡片的指派人迷你头像上。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.9.1] - 2026-12-02（待做事项卡片隐藏执行状态标签）

### 优化
- **待做事项展示清爽化**（`src/js/ui.js`）：任务从「进行中」退回「待做事项」后，待做事项卡片及弹窗顶部状态栏不再展示历史执行状态标签（如「执行失败」「进行中」「已完成」）；历史执行记录仍保留在任务详情弹窗底部的执行日志区以备查。

### 涉及文件
- `src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.9.0] - 2026-12-02（彻底移除所有硬编码预设模型，改为完全按账号实际拉取为准）

### 变更摘要
- 移除 Gemini 与 DeepSeek 全部硬编码预设模型目录及默认预填模型，所有可选模型严格以接入 API 后点击「🔄 拉取账号可用模型」实际返回的结果为准。

### 优化与修复
- **数据层去预设化**（`src/js/store.js`）：
  - 删除 `GEMINI_MODEL_CATALOG`、`DEEPSEEK_MODEL_CATALOG`、`DEFAULT_ENABLED_MODELS`、`DEFAULT_DEEPSEEK_MODELS` 等全部硬编码预设列表。
  - 为各厂商配置新增持久化的 `fetchedModels` 字段（保存上次实际拉取到的真实模型列表），`enabledModels` 默认为空数组 `[]`。
  - 新增一次性迁移，自动清理此前为未配置厂商自动填入的预设模型，保留用户实际拉取或已配置的模型。
- **接口与交互层适配**（`src/js/gemini.js`、`src/js/ui.js`、`index.html`）：
  - 移除 `resolveModelId` 中任何硬编码模型回退；未配置模型时明确引导用户前往「配置模型」拉取并添加。
  - 拉取 Gemini 模型时不再硬编码过滤名称，仅按支持 `generateContent` 返回账号全部真实可用模型，并持久化显示名称。
  - 厂商下拉添加菜单不再展示任何虚构/预设分组，仅展示当前账号实际拉取到的模型列表与「自定义模型 ID...」手动兜底项；允许自由清空或增减厂商模型池。
  - 任务卡片、人员档案、设置管理与执行按钮均优雅适配空模型池状态，更新厂商方块卡片简介去除硬编码型号文案。

### 涉及文件
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`index.html`
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`

---

## [v0.8.2] - 2026-12-02（天气二级省市下拉选择 + API Key 明文切换眼睛按钮）

### 优化
- **天气城市二级下拉菜单**（`index.html`、`main.css`、`ui.js`）：将手动输入框升级为「省/地区 + 城市」二级联动下拉菜单，内置全国主要省市、港澳台及海外热门城市精确经纬度（选完即查，无需二次地理搜索），并保留「其他城市（手动输入）」兜底选项。
- **API Key 眼睛开关**（`index.html`、`main.css`、`ui.js`）：在 Gemini / DeepSeek 的 API Key 输入框右侧新增眼睛图标按钮，点击一键切换明文/密文显示，重新打开配置时默认恢复密文保护。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.8.1] - 2026-12-02（首页背景图交互式裁剪与缩放功能）

### 新增
- 新增「裁剪与缩放背景图」弹窗（`index.html`、`main.css`、`ui.js`）：
  - 上传背景图后自动按首页仪表盘视觉区的实时真实宽高比生成取景框，附带三分构图参考线。
  - 支持鼠标拖动调整取景位置、滚轮与滑块自由缩放（`100%` ~ `300%`）、边界防留白吸附、重置构图与重新选图。
  - 确认后按精确源图区域高清晰度裁剪输出（`1440px` 宽自适应高），自动压缩持久化至 `localStorage`。

### 涉及文件
- `index.html`、`src/styles/main.css`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.8.0] - 2026-12-02（首页仪表盘 + 「配置模型」多厂商中枢支持 Gemini & DeepSeek）

### 变更摘要
- 将顶部「全部卡片」更名为 **「首页」**，在【任务】卡片上方新增 **首页仪表盘**（左侧支持自定义上传背景图，右侧集成时钟、天气与待审批事项）。
- 将右上角「配置 Gemini」升级为 **「配置模型」** 多厂商中枢，以方块卡片形式同时支持 **Google Gemini** 与 **DeepSeek** 接入与统一模型池路由。

### 新增与优化
- **首页仪表盘**（`index.html`、`main.css`、`store.js`、`ui.js`）：
  - **左侧自定义背景区**：支持上传本地图片（自动压缩后持久化至 `localStorage`）与一键恢复默认背景，叠加问候语与任务实时脉搏统计。
  - **右侧三大模块**：
    1. **时钟**：每秒实时刷新的数字时钟、日期与星期；
    2. **天气**：接入 Open-Meteo 免费天气接口，展示温度、天气图标、湿度与风速，支持切换任意城市与手动刷新；
    3. **待审批事项**：实时同步所有「进行中」的待审批任务（含沙盒外标识）并提供一键「查看」直达审批面板。
- **「配置模型」多厂商方块中枢**（`index.html`、`store.js`、`gemini.js`、`server.py`、`ui.js`）：
  - 点开「配置模型」弹出 **Google Gemini** 与 **DeepSeek** 两个方块入口卡片，展示各自配置状态与已启用模型标签。
  - 完整新增 **DeepSeek** 接入（支持浏览器直连 `https://api.deepseek.com` 及本地代理 `POST /api/deepseek`、拉取模型、测试连接、管理 `deepseek-chat` / `deepseek-reasoner` 等模型）。
  - Gemini 与 DeepSeek 已启用模型自动汇入全局模型池，AI 员工与任务执行时按所选模型自动路由对应厂商接口。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`
- `server.py`、`.env.example`

---

## [v0.7.0] - 2026-12-02（重构为「全局可用模型池 + 员工/任务动态选择具体模型」）

### 变更摘要
- 彻底废弃旧版硬编码三档槽位（`lite` / `balanced` / `pro`），解决修改模型后员工卡片仍残留旧标签（如 `Argon`）且无法自由增减可用模型数量的问题。
- 明确职责边界：右上角「配置 Gemini」负责管理工作台全部可用模型池，AI 员工与任务指派直接从可用模型池里动态选择一个具体模型。

### 新增与优化
- **可用模型池管理**（`index.html`、`store.js`、`ui.js`）：
  - 「配置 Gemini」弹窗内可查看当前已启用的模型列表、自由删除不需要的模型（至少保留 1 个），并通过下拉菜单添加内置模型、账号拉取模型或自定义模型 ID。
  - 若移除某个已被员工选中的模型，自动平滑回退到池内首个可用模型，杜绝失效/残留显示。
- **员工与任务动态模型选择**：
  - 人员档案（默认模型）、新建待做与任务详情中的模型选择器全部改为根据 `enabledModels` 实时动态渲染；例如池子里只放 `Neon` 和 `Hydrogen`，员工与任务就只显示这两个按钮供单选。
  - 卡片标签、人员档案、下拉列表与执行日志统一显示具体模型名称与 ID；自动兼容迁移旧版 `localStorage` 中的三档缓存数据。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`

---

## [v0.6.0] - 2026-12-02（AI 员工执行基准、三类权限分级与沙盒审批闭环）

### 变更摘要
- 建立独立的 AI 员工执行基准规范文档，明确分文件夹产出规范与项目沙盒不可逾越的硬红线。
- 在【人员】档案中为 AI 员工增加三类执行权限，并打通触发审批 → 「进行中」卡片展示【需要审批 + 查看】→ 批准继续执行 / 驳回的完整闭环。

### 新增与优化
- **执行基准文档**：
  - 新增 `docs/rules/agent-execution-standards.md`，规范分文件夹整理（`outputs/<类别>/<日期_任务简名>/`）、沙盒安全红线、三类权限触发边界、各角色 AI 员工基准及审批单结构，并在 `docs/rules/development-rules.md` 中关联。
- **AI 员工权限分级**：
  - 人员档案新增【执行权限】三档选项：**完全放权（项目内）**、**仅重要事项申请**、**向我申请**，并在人员卡片上以彩色标签展示；弹窗内明示“完全放权也不允许超出项目沙盒改动”的安全红线。
- **沙盒红线与审批闭环**：
  - 执行任务前自动检测沙盒外路径/系统级操作及 AI 员工权限策略；同时在 `gemini.js` 系统提示词中自动注入执行基准、权限级别与 `approval_request` 结构化上报协议。
  - 触发审批时，任务在「进行中」卡片下方高亮显示 **「⚠ 需要审批提醒 + 查看」** 按钮（涉及沙盒外时附带红色「沙盒外」标识）。
  - 点击「查看」直达任务弹窗顶部【权限审批申请】区，支持查看申请人、触发原因、影响范围与建议方案，并一键 **「✓ 批准并继续执行」**（携带审批意见自动续跑 Gemini）或 **「✕ 驳回申请」**，全过程写入任务执行日志。

### 涉及文件
- `docs/rules/agent-execution-standards.md`、`docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`

---

## [v0.5.3] - 2026-12-02（移除预置示例任务与演示日志）

### 变更
- 清空 `store.js` 中默认的预置演示任务与假执行日志，首次打开即为空白干净看板。
- 增加一次性自动迁移清理，刷新页面后自动移除旧缓存中的 4 条历史预置示例任务，保留用户自行新建的全部任务。

### 涉及文件
- `src/js/store.js`、`docs/logs/project-log.md`

---

## [v0.5.2] - 2026-12-01（加固本地代理 server.py 与 HTTP 501 排查提示）

### 修复与优化
- **server.py**：关闭 Windows 端口复用静默抢占并捕获端口占用报错；补充 `OPTIONS` / CORS 响应头与 `GET /api/health` 健康检查接口，支持从 `file://` 直接打开时也能调用本地 `127.0.0.1:8765` 代理。
- **start.bat**：启动失败时自动 `pause` 保留报错信息，避免窗口闪退。
- **gemini.js**：对 `HTTP 501` 返回明确排查指引（提示关闭旧版 `http.server` 窗口并重启 `server.py`），并兼容 `file://` 自动指向 `http://127.0.0.1:8765`。

### 涉及文件
- `server.py`、`start.bat`、`src/js/gemini.js`、`docs/logs/project-log.md`

---

## [v0.5.1] - 2026-12-01（修复点击下拉框之间空白区域误触展开的 Bug）

### 修复
- **根因**：`.form-group` 的纵向 Flex 容器默认拉伸子元素宽度，导致 `<label for="geminiModel...">` 占满整行空白区域，点击文字右侧空白时触发关联 `<select>` 展开。
- **修复**：为 `.form-group > .field-label` 添加 `align-self: flex-start;` 收缩标签热区；同时将全部 `<select>` 下拉控件的标题改为 `<span id="...">` + `aria-labelledby` 关联，确保只有点击下拉菜单本身才会展开。

### 涉及文件
- `index.html`、`src/styles/main.css`、`docs/logs/project-log.md`

---

## [v0.5.0] - 2026-12-01（「执行任务」派发调度、实时计时状态与执行日志）

### 变更摘要
- 将原「归类到进行中」全面升级为 **「执行任务」**，打通点击执行 → 通知指派员工（AI 员工直接调用所选 Gemini 模型）→ 实时计时展示 → 完整执行日志沉淀的闭环。

### 新增与优化
- **「执行任务」统一入口**：
  - 事项弹窗顶部、卡片悬浮快捷操作以及拖拽至「进行中」列，均触发统一的 `handleExecuteTask` 调度流程（支持多条 AI 任务并发执行，不阻塞界面）。
  - 指派给 AI 员工时，自动移入「进行中」、弹出派发通知并立即调用对应 Gemini 4/3 模型；指派给人类成员时则移入「进行中」开始人工计时，并在归档时自动结算总用时。
- **实时状态与用时显示**：
  - 任务卡片与详情弹窗顶部均实时展示执行状态徽标：**「进行中，已用时x分x秒」**（带呼吸动画与每秒无闪烁刷新）、**「已完成，用时x分x秒」** 或 **「执行失败，用时x分x秒」**。
- **任务【执行日志】面板**：
  - 点击任务卡片进入详情后新增「执行日志」区域，按次序记录每次执行的 **开始时间、结束时间、总用时、执行者、所用模型及档位、状态与失败原因**，同时展示 AI 执行产出并支持一键复制。
  - 页面刷新时自动检测并收敛上次中断的 AI 执行状态，避免任务永久卡在执行中。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/ui.js`

---

## [v0.4.0] - 2026-12-01（全面升级 Gemini 4 默认配置 + 模型下拉菜单选择）

### 变更摘要
- 将三档默认模型由旧版 `gemini-2.5-*` 平滑升级为最新 **Gemini 4** 系列（`Hydrogen` / `Argon` / `Carbon`）。
- 将 Gemini 设置中的模型手填输入框全面改造为分组下拉菜单，并支持一键拉取当前账号可用模型列表。

### 新增与优化
- **Gemini 4 默认配置**：
  - 轻量极速 → `gemini-4-hydrogen`（Hydrogen）
  - 均衡主力 → `gemini-4-argon`（Argon）
  - 深度思考 → `gemini-4-carbon`（Carbon）
  - 自动检测并平滑迁移本地缓存中未改动的旧版 `2.5` 默认值。
- **分组下拉菜单选择**：
  - 「Gemini 模型接入设置」中的三档模型改为 `<select>` 下拉菜单，内置 Gemini 4（含 `Neon`）、Gemini 3（`3.8 Flash` / `3.6 Flash` / `3.5 Flash` / `3.1 Pro Preview` 等）与 Gemini 2.5 分组选项。
  - 保留「自定义模型 ID...」兜底选项，选中时才展示输入框。
- **一键拉取账号可用模型**：
  - 新增 `fetchAvailableModels()`（直连 `/v1beta/models`）与本地代理接口 `POST /api/gemini/models`（`server.py`），点一下「🔄 拉取账号可用模型」即可把当前 API Key 支持的模型同步合并进下拉菜单。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`server.py`

---

## [v0.3.1] - 2026-12-01（新建交互弹窗化与防误触关闭）

### 优化
- **新建待做改为弹窗触发**：移除待做栏顶部常驻的新建表单，未点击「+ 新建」时保持简洁任务列表；点击「+ 新建」（或按快捷键 `N`）后弹出独立的「新建待做事项」弹窗，填写标题、正文、优先级、任务类别与指派角色后点击「确认新建」。
- **弹窗防误触**：移除所有弹窗点击空白遮罩关闭与误按退出的逻辑，统一改为点击右上角 `×` 或底部「关闭 / 取消」按钮才返回，避免编辑途中误触导致内容丢失。

### 涉及文件
- `index.html`、`src/js/ui.js`、`docs/logs/project-log.md`

---

## [v0.3.0] - 2026-12-01（紧急度视觉增强 + 【设置管理】卡片与任务类别）

### 变更摘要
- 优化优先级标识视觉表现，使其在看板与表单中更加醒目清晰。
- 新增与【任务】、【人员】平级的 **【设置管理】卡片**，支持自定义【任务类别】并在新建/编辑/筛选任务时联动使用。

### 新增与优化
- **紧急度标识视觉升级**：普通（绿圈）/ 重要（橙圈）/ 紧急（红圈）统一采用微软雅黑加粗字体（`13px`）、加大圆点与外圈边框尺寸。
- **【设置管理】卡片**：
  - 顶部视图切换新增「设置管理」标签页，与【任务】、【人员】平级展示。
  - 新增「任务类别管理」功能：支持输入类别名、挑选 7 种语义色标新建类别、查看各关联任务数以及一键删除（支持撤销）。
  - 集中展示 Gemini 三档模型当前映射概览与快捷配置入口。
- **任务类别全链路联动**：
  - 新建待做表单与任务详情弹窗新增【任务类别】下拉选择；任务卡片新增彩色类别标签；【任务】卡片顶部新增按类别筛选下拉框，搜索也支持按类别名匹配。
  - AI 员工调用 Gemini 执行任务时自动附带任务类别上下文。

### 涉及文件
- `docs/rules/development-rules.md`、`docs/logs/project-log.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/ui.js`、`src/js/gemini.js`

---

## [v0.2.0] - 2026-12-01（双模块卡片、人员档案与 Gemini AI 员工接入）

### 变更摘要
- 将工作台升级为模块化卡片架构：**【任务】卡片**统一收纳三栏事项，新增 **【人员】卡片**管理人类成员与 AI 员工档案。
- 升级优先级视觉标识、事项新建表单交互与角色指派流程，并完整接入 Gemini 三档模型调度与本地代理能力。

### 新增与优化
- **优先级色标升级**：普通（绿圈 `#22c55e`）、重要（橙圈 `#f97316`）、紧急（红圈 `#ef4444`），在新建区、编辑弹窗与所有任务卡片上统一展示。
- **新建事项表单重构**：上方标题输入框 + 下方正文输入框，未输入时统一展示「请输入事项标题 / 请输入事项正文」提示，提交空标题时展示内联校验提醒。
- **【任务】卡片 & 【人员】卡片**：
  - 三栏事项（待做 / 进行中 / 已完成归档）收纳进【任务】卡片；顶部新增「全部卡片 / 任务 / 人员」视图切换。
  - 新增【人员】卡片与「新建/编辑人员档案」弹窗，区分 AI 员工与人类成员，展示默认模型档位及名下任务统计。
- **任务指派与 Gemini 模型接入**：
  - 支持在新建任务和点击已有任务时【指派】给任意人员；选择 AI 员工时可实时切换 Gemini 模型档位（轻量 `Flash-Lite` / 均衡 `Flash` / 深度 `Pro`）。
  - 新增 `src/js/gemini.js`：支持在任务详情中一键「让 AI 员工执行此任务」，自动流转至进行中并保存结构化产出。
  - 新增「Gemini 模型接入设置」弹窗（支持浏览器直连 + 自定义 Base URL，及一键测试连接）。
  - 新增 `server.py` 与 `.env.example`，升级 `start.bat`：提供零依赖本地 Python 代理 `/api/gemini`，支持服务端读取 `.env` 中的 `GEMINI_API_KEY`。

### 涉及文件
- `docs/rules/development-rules.md`
- `index.html`、`src/styles/main.css`
- `src/js/store.js`、`src/js/gemini.js`、`src/js/ui.js`、`src/js/app.js`
- `server.py`、`.env.example`、`start.bat`

---

## [v0.1.0] - 2026-12-01（MVP 初版搭建完成）

### 变更摘要
- 确定采用零构建依赖的模块化 Web 网页版方案（支持直接双击打开，也支持通过本地 Python 服务访问），并预留数据层扩展空间。
- 建立规范的开发规则与项目日志目录。
- 完成工作台首版主界面与三栏事项流转功能。

### 新增
- **文档体系**
  - `docs/rules/development-rules.md`：定义目录规范、分层架构、核心交互原则、编码规范与日志更新规范。
  - `docs/logs/project-log.md`：初始化项目开发日志。
- **工作台网页版**
  - `index.html`、`src/styles/main.css`、`src/js/store.js`、`src/js/ui.js`、`src/js/app.js`、`start.bat`。

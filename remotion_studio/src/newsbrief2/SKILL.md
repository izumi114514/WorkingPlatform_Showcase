# 新闻简讯 2.0（NewsBriefing2）出片 Skill

你的任务是把新闻稿整理成一份 props JSON，交给 `render_remotion_video` 渲染。2.0 模板采用**明亮演播室配色 + 去框色带分区 + 自动多版式 + 色块转场 + 页内二段视觉切换**，并与 1.0 数据结构完全兼容，你只负责**选对图表、填准内容**，不要写 TSX。

## 一、调用方式

- `mode='template'`，`template='NewsBriefing2'`，`props` 传 JSON 字符串。
- 有配音时：`audio_file` 传素材清单里的完整 WAV 路径（多组素材传 `input_group`），`narration_timeline` 传时间轴文件路径。
- **画幅由工作台「新闻简讯2.0 → 默认设置 → 竖屏模式（9:16）」开关控制**，通常**不要**手动传 `width` / `height`（除非用户在本条任务正文里明确要求横屏或竖屏尺寸）。
- 工具返回「新闻简报参数需要修改」时，按列出的每一条改完再调用一次，不要换模板。

## 二、整体字段（与 1.0 完全一致）

- `programName`：节目名，如「速览泉球」。必填。
- `date`：如「2026年12月9日」。必填。
- `programNameEn`：英文副名，如「DAILY BRIEFING」。
- `theme`：`finance`（财经蓝）或 `tech`（科技紫），决定开场和片尾的主色。
- `openingTitle`：无需填写（模板已固定显示「今日速报」）。
- `openingNote`：开场小字，3～5 个领域用「 · 」隔开。
- `closingNote`：片尾感谢语，如「感谢收看 · 下期再会」。
- `stories`：每段新闻一项，顺序与口播稿保持一致。

## 三、每段新闻（stories 里的一项）

- `tag`：分类，2～6 字。
- `mood`：`bearish`（利空红）/ `bullish`（利好绿）/ `policy`（政策蓝）/ `tech`（科技紫）/ `tribute`（人物金）。
- `headline`：两行大标题，用 `\n` 分行，每行不超过 16 字。
- `subheadline`：一句话补充，30 字以内。
- `points`：2～3 条要点，每条 28 字以内，写事实，不写口号。
- `keyData`：核心大数字（2.0 会自动做滚动计数动画）。`value` 控制在 8 字以内；`label` 说明含义；`note` 补一句。
- `chart`：数据图表，从第四节 7 种中选一种。
- `recap`：片尾回顾短标题，14 字以内。
- `newsIndex` / `part`：同一条新闻拆成两段时填相同 `newsIndex`、`part` 填 `A` / `B`。
- `image`：可选插图文件名（如 `news01.png`）。2.0 会在过场页与正文前半拍充分展示插图；没有配图时不填。
- `layout`：**2.0 可选字段**，不填时模板自动按内容和防重复规则选择；需要指定时可填：
  - `chart`：宽幅图表铺满版（适合 `bars` / `trend` / `timeline`）
  - `number`：超大滚动数字版（适合核心单一数字突出）
  - `image`：半屏插图慢推版（本条有 `image` 时生效）
  - `quote`：人物 / 政策引言聚焦版（适合 `tribute` 或带 `quote`）

## 四、7 种图表怎么选

1. `trend` 折线走势：`points` 填 2～16 个真实数字；可选 `markers`、`stats`。
2. `rings` 圆环占比：`items` 填 1～3 个 `{label, percent, note}`（`percent` 0～100）。
3. `bars` 条形对比：`items` 填 2～5 个 `{label, value, display}`；可选 `callout`。
4. `gauge` 仪表盘：`value`（0～100）、`label`、可选 `tags`。
5. `timeline` 时间线：`steps` 填 2～4 个 `{when, title, note}`。
6. `hub` 中心辐射：`center`（≤6 字）、`nodes`（3～6 个短语）、可选 `chips`。
7. `stats` 数字格子：`items` 填 2～4 个 `{label, value}`；人物/引言类可加 `quote`。

## 五、硬规则

- **只用稿件里有的数字**，不编造数据点；`keyData.value` 用过的数字，图表里不要重复放。
- 同一期尽量交替使用不同图表类型，避免连续重复。
- 时间轴段数须与 `stories` 数量一致（或多出开场、结尾两段）。

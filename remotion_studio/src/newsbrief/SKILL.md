# 新闻简报（NewsBriefing）出片 Skill

你的任务是把新闻稿整理成一份 props JSON，交给 `render_remotion_video` 渲染。动画、排版和配色都在模板里写好了，你只负责**选对图表、填准内容**，不要写 TSX。

## 一、调用方式

- `mode='template'`，`template='NewsBriefing'`，`props` 传 JSON 字符串。
- 有配音时：`audio_file` 传素材清单里的完整 WAV 路径（多组素材传 `input_group`），`narration_timeline` 传时间轴文件路径。
- 不要传 width / height，模板固定横屏 1920×1080。
- 工具返回「新闻简报参数需要修改」时，按列出的每一条改完再调用一次，不要换模板。

## 二、整体字段

- `programName`：节目名，如「今日经济新闻」。必填。
- `date`：如「2026年12月5日」。必填。
- `programNameEn`：英文副名，如「DAILY ECONOMIC BRIEFING」。
- `theme`：`finance`（财经蓝）或 `tech`（科技紫），决定开场和片尾的颜色。
- `openingTitle`：无需填写（模板已固定显示「今日速报」）。
- `openingNote`：开场小字，可写 3～5 个领域，用「 · 」隔开。
- `closingNote`：片尾一句话，如「感谢收看 · 下期再会」。
- `stories`：每段新闻一项，顺序和口播稿保持一致。

## 三、每段新闻（stories 里的一项）

- `tag`：分类，2～6 字，如「外汇市场」。
- `mood`：配色，只能选下面 5 个之一：
  - `bearish` 利空、下跌、风险（红）
  - `bullish` 利好、上涨、增长（绿）
  - `policy` 政策、央行、中性消息（蓝）
  - `tech` 科技、产品、科研（紫）
  - `tribute` 人物、纪念、逝世（金）
- `headline`：两行大标题，用 `\n` 分行，每行不超过 16 字。
- `subheadline`：一句话补充，30 字以内。
- `points`：3 条要点，每条 28 字以内，写事实，不写口号。
- `keyData`：右栏最大的数字。`value` 是这段新闻最重要的一个数（如「+12.5%」「8,000亿元」「$41,300」），8 字以内；`label` 说明它是什么；`note` 补一句。
- `chart`：右栏图表，从第四节选一种。
- `recap`：片尾回顾用的短标题，14 字以内。
- `newsIndex` 和 `part`：只有一条新闻拆成两段时才填，两段填同一个 `newsIndex`，`part` 分别填「A」「B」。
- `image`：这条新闻的插图，可选。引用里有每条新闻的配图（如 `news01.png`～`news10.png`）时，按新闻顺序把对应文件名填进去，正文前的过场页会放出来；没有配图就不填，不要拿封面图或别的图凑。拆成两段的同一条新闻只在第一段填。文件找不到时工具会报错并列出可用的图片。

## 四、7 种图表怎么选

先看这条新闻最核心的数据是什么形状，再选图：

1. `trend` 折线走势：价格或指数连续变化。`points` 填 2～16 个真实数字；`markers` 填 0～3 条参考线（如关口价位）；`stats` 填 0～2 个小格子。
2. `rings` 圆环占比：份额、比例。`items` 填 1～3 个 `{label, percent, note}`，`percent` 填 0～100。
3. `bars` 条形对比：几个对象比同一个指标（涨跌幅、金额、次数）。`items` 填 2～5 个 `{label, value, display}`，`value` 是数字（下跌填负数），`display` 是显示文字；`callout` 可加一条醒目提示。
4. `gauge` 仪表盘：风险、热度、情绪这类「程度」。`value` 填 0～100，`label` 写读数（如「泡沫风险：偏高」），`tags` 填 0～3 个关键词。
5. `timeline` 时间线：先后几步或预测路径。`steps` 填 2～4 个 `{when, title, note}`。
6. `hub` 中心辐射：一个主体连着几个方向、渠道、原因。`center` 6 字以内，`nodes` 填 3～6 个短语（每个 10 字以内），`chips` 填 0～3 个标签。
7. `stats` 数字格子：几个并列的数据或事实，也适合人物类新闻。`items` 填 2～4 个 `{label, value}`。

## 五、硬规则

- **只用稿件里有的数字。** 没有连续数据就不要选 `trend`，不要编中间点；没有比例就不要选 `rings`。拿不准时选 `stats` 或 `timeline`。
- **同一个数字不要出现两次。** `keyData.value` 用过的数，图表里不要再放。
- 同一期里尽量换着用不同图表，连续两段不要用同一种。
- 文字长度按上面的上限写，超了会挤压版面。
- 每条新闻正文前模板会先放一页过场（序号 + 标题 + 插图），停到这条新闻的第一句读完；不用为它单独写 stories 或调整时间轴。
- 时间轴段数要和 `stories` 数量一致；如果时间轴多出开场和结尾两段，也可以。不一致时工具会报错，按报错调整 `stories` 的拆分。

## 六、参考样例（两段，照着这个结构写）

```json
{
  "programName": "今日经济新闻",
  "programNameEn": "DAILY ECONOMIC BRIEFING",
  "theme": "finance",
  "date": "2026年12月5日",
  "openingTitle": "全球与中国经济十大要闻",
  "openingNote": "加密市场 · 全球宏观 · 货币政策",
  "closingNote": "感谢收看 · 下期再会",
  "stories": [
    {
      "tag": "全球宏观",
      "mood": "bearish",
      "headline": "美国11月非农意外爆冷\n美股集体下挫 黄金重返3800美元",
      "subheadline": "就业人数减少0.6万人、失业率4.00%，打破经济韧性乐观预期",
      "points": ["美股三大指数齐跌，费城半导体指数单日重挫 6.40%", "经济韧性叙事动摇，市场迅速重估美联储利率路径", "避险买盘涌入黄金，年末行情分歧明显加大"],
      "keyData": { "label": "美国11月非农就业", "value": "-0.6万人", "note": "失业率 4.00%" },
      "chart": {
        "type": "bars",
        "items": [
          { "label": "费城半导体", "value": -6.4, "display": "-6.40%" },
          { "label": "纳斯达克", "value": -2.37, "display": "-2.37%" },
          { "label": "标普 500", "value": -1.47, "display": "-1.47%" }
        ],
        "callout": { "label": "避险资产走强", "value": "现货黄金重返 $3,800", "direction": "up" }
      },
      "recap": "美非农爆冷 · 黄金破3800"
    },
    {
      "tag": "货币政策",
      "mood": "policy",
      "headline": "经合组织预测美联储本月加息\n颠覆降息预期引发资产重定价",
      "subheadline": "预计本月加息25基点、明年初续加，2028年前后方具降息空间",
      "points": ["与主流降息预期形成反差", "成为本周全球资产重新定价的核心依据", "美债收益率走高，高估值科技股承压"],
      "keyData": { "label": "本月议息会议预测", "value": "+25 bps", "note": "与市场主流降息预期相反" },
      "chart": {
        "type": "timeline",
        "steps": [
          { "when": "本月议息", "title": "加息 25bp" },
          { "when": "明年初", "title": "继续加息" },
          { "when": "2028年前后", "title": "或可适度降息" }
        ]
      },
      "recap": "OECD料美联储本月加息"
    }
  ]
}
```

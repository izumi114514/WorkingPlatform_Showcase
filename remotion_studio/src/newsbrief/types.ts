// 新闻简报 · 参数结构。低成本模型只需要按这里的结构填 JSON，不需要写动画代码。
import type { Mood, MotionSettings, TypeSettings } from "./theme";

export interface TrendChart {
  type: "trend"; // 折线走势：股价、币价、指数等连续变化
  points: number[]; // 4～12 个数，按时间先后
  unit?: string; // 标在线尾，比如 "$"、"点"
  markers?: { value: number; label: string }[]; // 0～3 条水平参考线，比如关口价位
  endLabel?: string; // 线尾标注，比如 "一度跌破"
  stats?: { label: string; value: string }[]; // 图下方 0～2 个小格子
}

export interface RingsChart {
  type: "rings"; // 圆环占比：份额、比例
  items: { label: string; percent: number; note?: string }[]; // 1～3 个，percent 填 0～100
  footnote?: string; // 图下方一行提示
}

export interface BarsChart {
  type: "bars"; // 横向条形对比：几个对象的同一指标
  items: { label: string; value: number; display?: string }[]; // 2～5 个，value 可以为负
  callout?: { label: string; value: string; direction?: "up" | "down" }; // 图下方一个醒目提示
}

export interface GaugeChart {
  type: "gauge"; // 仪表盘：风险、热度、情绪等 0～100 的程度
  value: number; // 0～100
  label: string; // 指针读数，比如 "高风险"
  zones?: [string, string, string]; // 左中右三段文字，默认 低 / 中 / 高
  tags?: string[]; // 图下方 0～3 个关键词
}

export interface TimelineChart {
  type: "timeline"; // 时间线：先后几个阶段或预测路径
  steps: { when: string; title: string; note?: string }[]; // 2～4 步
  stats?: { label: string; value: string }[]; // 图下方 0～2 个小格子
}

export interface HubChart {
  type: "hub"; // 中心辐射：一个中心连着几个方向
  center: string; // 中心文字，6 个字以内
  centerNote?: string;
  nodes: string[]; // 3～6 个方向
  chips?: string[]; // 图下方 0～3 个标签
}

export interface StatsChart {
  type: "stats"; // 数字格子：2～4 个并列数据，也适合人物 / 纪念类
  items: { label: string; value: string; note?: string }[];
  quote?: string; // 可选：一句话引言，人物类常用
}

export type BriefChart =
  | TrendChart
  | RingsChart
  | BarsChart
  | GaugeChart
  | TimelineChart
  | HubChart
  | StatsChart;

export type StoryLayoutPreference = "number" | "chart" | "image" | "quote";

export interface BriefStory {
  tag: string; // 分类，比如 "外汇市场"
  mood?: Mood; // 情绪配色，默认 policy
  headline: string; // 两行大标题，用 \n 分行，每行不超过 16 个字
  subheadline?: string; // 一句话补充，30 字以内
  points?: string[]; // 3 条要点，每条 28 字以内
  keyData: { label: string; value: string; note?: string }; // 右栏最大的那个数字
  chart?: BriefChart; // 右栏图表，不填就只显示关键数字和要点
  newsIndex?: number; // 第几条新闻；同一条新闻拆成两段时填同一个数
  part?: string; // 拆段时的段名，比如 "A" / "B"
  recap?: string; // 片尾回顾里的短标题，14 字以内；不填用 headline 第一行
  durationSec?: number; // 没有配音时间轴时，这一段的时长
  image?: string; // 这条新闻的插图：填引用素材里的图片路径或文件名（如 news01.png），过场页下方展示；渲染工具会换成模板能读的路径
  layout?: StoryLayoutPreference; // 2.0 可选：手动指定本条版式（number / chart / image / quote），不填则自动选择
}

export type NewsBriefingProps = {
  programName: string; // 节目名，比如 "今日经济新闻"
  programNameEn?: string; // 英文副名，比如 "DAILY ECONOMIC BRIEFING"
  theme?: "finance" | "tech"; // 开场和片尾的主色：财经蓝 / 科技紫，默认 finance
  date: string; // 比如 "2026年12月5日"
  openingTitle?: string; // 开场大标题，比如 "全球与中国经济十大要闻"
  openingNote?: string; // 开场小字
  closingNote?: string; // 片尾感谢语
  transitionSfx?: boolean; // 换页时的「嗖」音效，默认开；填 false 关掉
  stories: BriefStory[];
  // 以下由工作台渲染工具自动填写，模型不用填
  audioFile?: string;
  width?: number;
  height?: number;
  fps?: number;
  totalDurationSec?: number;
  narrationTiming?: { itemStarts: number[]; outroStart: number; totalFrames: number };
  captions?: { from: number; to: number; text: string }[];
  motion?: Partial<MotionSettings>; // 工作台「动画与音效」里的设置
  typography?: Partial<TypeSettings>; // 工作台「字体与字幕」里的设置
};

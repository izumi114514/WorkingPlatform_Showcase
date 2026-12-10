// 新闻简报 · 风格规范（代码版）
// 所有颜色、字号、间距和动画节奏都集中在这里；组件只引用这里的值，不自己写死数字。
// 文字版说明见同目录的「风格规范.md」。

export type Mood = "bearish" | "bullish" | "policy" | "tech" | "tribute";

export interface MoodPalette {
  label: string; // 中文名，写进 Skill 和查看页
  accent: string; // 主色：编号牌、要点圆点、进度条
  accentSoft: string; // 浅主色：标签文字、关键数字说明
  glow: string; // 背景右上角的光晕
  badgeBg: string; // 半透明底色：标签、提示框
  badgeBorder: string; // 半透明描边：右栏卡片、提示框
  secondary: string; // 辅助色：底部进度条渐变的另一端、图表第二系列
}

export const MOODS: Record<Mood, MoodPalette> = {
  bearish: {
    label: "利空 / 下跌",
    accent: "#F43F5E",
    accentSoft: "#FDA4AF",
    glow: "rgba(244, 63, 94, 0.22)",
    badgeBg: "rgba(244, 63, 94, 0.16)",
    badgeBorder: "rgba(244, 63, 94, 0.45)",
    secondary: "#FB923C",
  },
  bullish: {
    label: "利好 / 上涨",
    accent: "#10B981",
    accentSoft: "#6EE7B7",
    glow: "rgba(16, 185, 129, 0.20)",
    badgeBg: "rgba(16, 185, 129, 0.16)",
    badgeBorder: "rgba(16, 185, 129, 0.45)",
    secondary: "#F59E0B",
  },
  policy: {
    label: "政策 / 中性",
    accent: "#38BDF8",
    accentSoft: "#BAE6FD",
    glow: "rgba(56, 189, 248, 0.20)",
    badgeBg: "rgba(56, 189, 248, 0.16)",
    badgeBorder: "rgba(56, 189, 248, 0.45)",
    secondary: "#F59E0B",
  },
  tech: {
    label: "科技 / 产品",
    accent: "#A78BFA",
    accentSoft: "#DDD6FE",
    glow: "rgba(167, 139, 250, 0.22)",
    badgeBg: "rgba(167, 139, 250, 0.16)",
    badgeBorder: "rgba(167, 139, 250, 0.45)",
    secondary: "#22D3EE",
  },
  tribute: {
    label: "纪念 / 人物",
    accent: "#D4AF37",
    accentSoft: "#FDE68A",
    glow: "rgba(212, 175, 55, 0.18)",
    badgeBg: "rgba(212, 175, 55, 0.15)",
    badgeBorder: "rgba(212, 175, 55, 0.45)",
    secondary: "#94A3B8",
  },
};

export const normalizeMood = (value: unknown, fallback: Mood = "policy"): Mood =>
  typeof value === "string" && value in MOODS ? (value as Mood) : fallback;

// 整体底色与文字色（深蓝演播室）
export const BASE = {
  bg: "#070D1A",
  panelBg: "rgba(13, 23, 42, 0.78)",
  rowBg: "rgba(15, 23, 42, 0.62)",
  line: "rgba(148, 163, 184, 0.16)",
  lineStrong: "rgba(148, 163, 184, 0.28)",
  track: "rgba(255, 255, 255, 0.08)",
  textStrong: "#FFFFFF",
  text: "#F1F5F9",
  textSoft: "#CBD5E1",
  textMuted: "#94A3B8",
  textFaint: "#64748B",
  ambientBlue: "rgba(30, 64, 175, 0.22)",
  gridLine: "rgba(148, 163, 184, 0.045)",
};

export const FONT_FAMILY =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';

// 1920×1080 画布上的版面尺寸（像素）
export const LAYOUT = {
  width: 1920,
  height: 1080,
  sidePadding: 64,
  headerHeight: 84,
  stageTop: 122,
  stageBottom: 205, // 舞台区离底边的距离，下面留给字幕条
  columnGap: 44,
  leftFlex: 1.28,
  rightFlex: 0.92,
  panelRadius: 24,
  panelPadding: "30px 34px",
  rowRadius: 14,
  captionBottom: 34,
  tickerHeight: 6,
};

// 字号与字幕布局（像素）。除 chartLabel / chartValue 外都可在工作台「工具设置 → 新闻简报 → 字体与字幕」里调，
// 渲染时通过 props.typography 传入（见 resolveTypeSettings）；组件用 useType() 取调整后的设置
export const TYPE = {
  headline: 52,
  subheadline: 24,
  point: 22,
  badge: 20,
  keyValue: 64,
  keyLabel: 18,
  keyNote: 20,
  chartScale: 100, // 图表里所有文字一起放大的百分比，100 = 原样
  caption: 36,
  captionOffsetY: 0, // 字幕条相对默认底边距（LAYOUT.captionBottom）的上下偏移：0 = 原位，正数上移、负数下移
  openingTitle: 88,
  closingTitle: 56,
  chartLabel: 17,
  chartValue: 22,
};

export type TypeSettings = typeof TYPE;
type AdjustableType = Exclude<keyof TypeSettings, "chartLabel" | "chartValue">;

// 范围和工作台 store.js 的 BRIEFING_TYPE_FIELDS 一致，超出范围或缺项时用默认值
const TYPE_RANGES: Record<AdjustableType, [number, number]> = {
  headline: [36, 76],
  subheadline: [18, 40],
  point: [16, 40],
  badge: [14, 32],
  keyValue: [40, 100],
  keyLabel: [14, 32],
  keyNote: [14, 32],
  chartScale: [70, 160],
  caption: [24, 52],
  captionOffsetY: [-24, 200],
  openingTitle: [56, 128],
  closingTitle: [36, 84],
};

export function resolveTypeSettings(raw?: Partial<TypeSettings> | null): TypeSettings {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = { ...TYPE };
  (Object.keys(TYPE_RANGES) as AdjustableType[]).forEach((key) => {
    const value = Number(src[key]);
    const [lo, hi] = TYPE_RANGES[key];
    if (src[key] !== undefined && src[key] !== null && Number.isFinite(value)) out[key] = Math.min(hi, Math.max(lo, value));
  });
  out.chartLabel = Math.round((TYPE.chartLabel * out.chartScale) / 100);
  out.chartValue = Math.round((TYPE.chartValue * out.chartScale) / 100);
  return out;
}

// 图表里写死的字号按「图表文字」百分比放大
export const chartFont = (type: TypeSettings, px: number) => Math.round((px * type.chartScale) / 100);

// 动画节奏（单位：帧，按 30fps 设计；其他帧率按秒等比换算）
export const MOTION = {
  // 以下 6 项可在工作台「工具设置 → 新闻简报 → 动画与音效」里调，渲染时通过 props.motion 传入（见 resolveMotionSettings）
  pace: 1.6, // 动画整体放慢的倍数：每页里的入场、要点、图表、片尾都按这个倍数拉长；1 = 原速
  exitSec: 0.4, // 换页前旧内容淡出上移的时长（不受 pace 影响）
  sfx: true, // 换页音效
  sfxVolume: 35, // 换页音效音量，百分比
  exitSlidePx: 24,
  enterSpring: { damping: 16, stiffness: 120 }, // 每段内容卡弹入
  enterSlidePx: 28, // 内容卡从下往上滑入的距离
  enterFadeFrames: 10,
  pointDelay: 8, // 第一条要点出现的时间
  pointStagger: 10, // 要点之间的间隔
  pointFadeFrames: 12,
  pointSlidePx: 18,
  chartStart: 4, // 图表开始画
  chartEnd: 34, // 图表画完（约 1 秒）
  chartItemStagger: 5, // 同一图表里多个元素依次出现的间隔
  captionFadeIn: 4,
  captionFadeOut: 3,
  bgDriftPerFrame: 0.4, // 背景网格缓慢平移
  openingMinSec: 2.6, // 开场至少这么长；配音里没有开场白时，会把配音整体往后推
  closingMinSec: 4.5, // 片尾至少这么长；配音结束后补足
  // 以下 4 项在工作台「工具设置 → 新闻简报 → 默认设置」里调，同样通过 props.motion 传入
  interstitial: true, // 每条新闻先放一页「序号 + 标题（+ 插图）」过场，再切正文
  interstitialImage: true, // 过场页放这条新闻的插图（story.image）；关掉只显示序号和标题
  interstitialMaxSec: 3.5, // 过场最长停留；有字幕时标题那句读完就切正文
  interstitialAiLabel: true, // 插图角上标「AI 生成示意图」
  interstitialMinSec: 1.5, // 过场最短停留（不开放调节）
  portrait: false, // 仅新闻简讯 2.0 生效：竖屏 9:16 模式
};

// 工作台可调的动画与音效、过场设置。范围和工作台 store.js 的 BRIEFING_MOTION_FIELDS 一致，超出范围或缺项时用默认值
export interface MotionSettings {
  pace: number;
  exitSec: number;
  sfx: boolean;
  sfxVolume: number;
  openingMinSec: number;
  closingMinSec: number;
  interstitial: boolean;
  interstitialImage: boolean;
  interstitialMaxSec: number;
  interstitialAiLabel: boolean;
  portrait?: boolean; // 仅新闻简讯 2.0 生效：true = 1080×1920 竖屏，false = 1920×1080 横屏
}

type MotionToggle = "sfx" | "interstitial" | "interstitialImage" | "interstitialAiLabel" | "portrait";

const MOTION_RANGES: Record<Exclude<keyof MotionSettings, MotionToggle>, [number, number]> = {
  pace: [0.5, 2.5],
  exitSec: [0, 1],
  sfxVolume: [0, 100],
  openingMinSec: [1, 6],
  closingMinSec: [2, 8],
  interstitialMaxSec: [1.5, 6],
};

export function resolveMotionSettings(raw?: Partial<MotionSettings> | null): MotionSettings {
  const src = raw && typeof raw === "object" ? raw : {};
  const pick = (key: Exclude<keyof MotionSettings, MotionToggle>) => {
    const value = Number(src[key]);
    const [lo, hi] = MOTION_RANGES[key];
    return src[key] === undefined || src[key] === null || !Number.isFinite(value) ? MOTION[key] : Math.min(hi, Math.max(lo, value));
  };
  const toggle = (key: MotionToggle) => (typeof src[key] === "boolean" ? (src[key] as boolean) : MOTION[key]);
  return {
    pace: pick("pace"),
    exitSec: pick("exitSec"),
    sfx: toggle("sfx"),
    sfxVolume: pick("sfxVolume"),
    openingMinSec: pick("openingMinSec"),
    closingMinSec: pick("closingMinSec"),
    interstitial: toggle("interstitial"),
    interstitialImage: toggle("interstitialImage"),
    interstitialMaxSec: pick("interstitialMaxSec"),
    interstitialAiLabel: toggle("interstitialAiLabel"),
    portrait: toggle("portrait"),
  };
}

export const sec = (seconds: number, fps: number) => Math.round(seconds * fps);
// 把按 30fps 设计的帧数换算到当前帧率
export const f30 = (frames: number, fps: number) => Math.round((frames * fps) / 30);

// 新闻简讯 2.0 · 明亮演播室风格规范（横屏 1920×1080 / 竖屏 1080×1920 双画幅）
// 与 1.0 共享 Mood、MotionSettings、TypeSettings 定义，独立提供更通透的演播室配色与去框分区参数。
import type { Mood, MoodPalette } from "../newsbrief/theme";

export interface StudioMoodPalette extends MoodPalette {
  band: string; // 大面积色带/转场幕布主色
  bandLight: string; // 转场高光条/强调细线
  inkOnBand: string; // 色带上的高对比文字色
  surfaceWash: string; // 极浅主题染色背景（非圆角框）
}

export const MOODS2: Record<Mood, StudioMoodPalette> = {
  bearish: {
    label: "利空 / 下跌",
    accent: "#FF4D6D",
    accentSoft: "#FFAEBC",
    glow: "rgba(255, 77, 109, 0.28)",
    badgeBg: "rgba(255, 77, 109, 0.20)",
    badgeBorder: "rgba(255, 117, 143, 0.55)",
    secondary: "#FB923C",
    band: "#E11D48",
    bandLight: "#FDA4AF",
    inkOnBand: "#FFFFFF",
    surfaceWash: "rgba(255, 77, 109, 0.09)",
  },
  bullish: {
    label: "利好 / 上涨",
    accent: "#10E091",
    accentSoft: "#86EFAC",
    glow: "rgba(16, 224, 145, 0.26)",
    badgeBg: "rgba(16, 224, 145, 0.18)",
    badgeBorder: "rgba(52, 211, 153, 0.52)",
    secondary: "#FBBF24",
    band: "#059669",
    bandLight: "#6EE7B7",
    inkOnBand: "#FFFFFF",
    surfaceWash: "rgba(16, 224, 145, 0.09)",
  },
  policy: {
    label: "政策 / 中性",
    accent: "#38BDF8",
    accentSoft: "#BAE6FD",
    glow: "rgba(56, 189, 248, 0.28)",
    badgeBg: "rgba(56, 189, 248, 0.20)",
    badgeBorder: "rgba(56, 189, 248, 0.52)",
    secondary: "#F59E0B",
    band: "#0284C7",
    bandLight: "#7DD3FC",
    inkOnBand: "#FFFFFF",
    surfaceWash: "rgba(56, 189, 248, 0.10)",
  },
  tech: {
    label: "科技 / 产品",
    accent: "#A78BFA",
    accentSoft: "#E0D7FF",
    glow: "rgba(167, 139, 250, 0.28)",
    badgeBg: "rgba(167, 139, 250, 0.20)",
    badgeBorder: "rgba(167, 139, 250, 0.54)",
    secondary: "#22D3EE",
    band: "#7C3AED",
    bandLight: "#C4B5FD",
    inkOnBand: "#FFFFFF",
    surfaceWash: "rgba(167, 139, 250, 0.10)",
  },
  tribute: {
    label: "纪念 / 人物",
    accent: "#F5C542",
    accentSoft: "#FEF08A",
    glow: "rgba(245, 197, 66, 0.26)",
    badgeBg: "rgba(245, 197, 66, 0.18)",
    badgeBorder: "rgba(245, 197, 66, 0.52)",
    secondary: "#CBD5E1",
    band: "#D97706",
    bandLight: "#FDE68A",
    inkOnBand: "#0B1628",
    surfaceWash: "rgba(245, 197, 66, 0.09)",
  },
};

export const normalizeMood2 = (value: unknown, fallback: Mood = "policy"): Mood =>
  typeof value === "string" && value in MOODS2 ? (value as Mood) : fallback;

// 明亮演播室底色：中蓝/深海蓝通透渐变，彻底告别 1.0 的近黑沉闷感
export const STUDIO2 = {
  bgDeep: "#0E2240",
  bgMid: "#163560",
  bgBright: "#1F4B85",
  headerBg: "rgba(11, 27, 52, 0.72)",
  lowerBarBg: "rgba(9, 22, 42, 0.84)",
  captionBg: "rgba(8, 20, 38, 0.90)",
  surfaceSoft: "rgba(255, 255, 255, 0.075)",
  surfaceTint: "rgba(255, 255, 255, 0.045)",
  line: "rgba(226, 238, 255, 0.18)",
  lineStrong: "rgba(226, 238, 255, 0.34)",
  textStrong: "#FFFFFF",
  text: "#F1F6FD",
  textSoft: "#D5E4F7",
  textMuted: "#A6C0DF",
  amber: "#F59E0B",
};

export interface CanvasMetrics {
  isPortrait: boolean;
  designWidth: number;
  designHeight: number;
  sidePadding: number;
  headerHeight: number;
  stageTop: number;
  stageBottom: number;
  captionBottom: number;
  lowerBarHeight: number;
  tickerHeight: number;
}

export function getCanvasMetrics(isPortrait: boolean): CanvasMetrics {
  if (isPortrait) {
    return {
      isPortrait: true,
      designWidth: 1080,
      designHeight: 1920,
      sidePadding: 54,
      headerHeight: 132,
      stageTop: 158,
      stageBottom: 318, // 底部留足字幕条 + 新闻信息条空间
      captionBottom: 86,
      lowerBarHeight: 54,
      tickerHeight: 8,
    };
  }
  return {
    isPortrait: false,
    designWidth: 1920,
    designHeight: 1080,
    sidePadding: 72,
    headerHeight: 72,
    stageTop: 108,
    stageBottom: 214, // 底部留足字幕条 + 细新闻锚点条
    captionBottom: 56,
    lowerBarHeight: 40,
    tickerHeight: 6,
  };
}

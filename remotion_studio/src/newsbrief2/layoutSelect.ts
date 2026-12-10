// 新闻简讯 2.0 · 纯函数版式选择器与数字滚动解析器（可单独做单元测试）
import type { BriefStory, StoryLayoutPreference } from "../newsbrief/types";

export type StoryLayoutKind = "chart-wide" | "hero-number" | "split-visual" | "quote-focus";

const PREF_TO_LAYOUT: Record<StoryLayoutPreference, StoryLayoutKind> = {
  chart: "chart-wide",
  number: "hero-number",
  image: "split-visual",
  quote: "quote-focus",
};

const WIDE_CHARTS = new Set(["bars", "trend", "timeline"]);

export function hasRenderableImage(story: BriefStory | null | undefined, allowImages = true): boolean {
  return Boolean(
    allowImages &&
      story &&
      typeof story.image === "string" &&
      story.image.startsWith("_render_images/"),
  );
}

function defaultLayoutForStory(story: BriefStory, allowImages: boolean): StoryLayoutKind {
  const hasImg = hasRenderableImage(story, allowImages);
  const chartType = story.chart?.type;
  if (story.mood === "tribute" || (chartType === "stats" && Boolean(story.chart && "quote" in story.chart && story.chart.quote))) {
    return "quote-focus";
  }
  if (chartType && WIDE_CHARTS.has(chartType)) {
    return "chart-wide";
  }
  if (!chartType && hasImg) {
    return "split-visual";
  }
  if (chartType === "stats" || chartType === "rings" || chartType === "gauge" || chartType === "hub") {
    return "hero-number";
  }
  return hasImg ? "split-visual" : "hero-number";
}

function fallbackAlternatives(primary: StoryLayoutKind, story: BriefStory, allowImages: boolean): StoryLayoutKind[] {
  const hasImg = hasRenderableImage(story, allowImages);
  const hasChart = Boolean(story.chart);
  const list: StoryLayoutKind[] = [];
  if (primary === "chart-wide") {
    list.push("hero-number");
    if (hasImg) list.push("split-visual");
  } else if (primary === "hero-number") {
    if (hasChart) list.push("chart-wide");
    if (hasImg) list.push("split-visual");
  } else if (primary === "split-visual") {
    if (hasChart) list.push("chart-wide");
    list.push("hero-number");
  } else {
    if (hasChart) list.push("chart-wide");
    list.push("hero-number");
    if (hasImg) list.push("split-visual");
  }
  return list;
}

/**
 * 为整期每条新闻选择版式：
 * 1. 模型显式传 story.layout 时优先遵守（若指定 image 但本条无可用插图，则自动降级）；
 * 2. 否则按图表形态、插图和情绪自动匹配；
 * 3. 相邻两条（不同 newsIndex）尽量不重复，且不丢弃已有的图表数据。
 */
export function selectBriefing2Layouts(
  stories: BriefStory[],
  options?: { allowImages?: boolean; newsIndexes?: number[] },
): StoryLayoutKind[] {
  const allowImages = options?.allowImages !== false;
  const indexes = options?.newsIndexes || stories.map((_, i) => i + 1);
  const chosen: StoryLayoutKind[] = [];

  for (let i = 0; i < stories.length; i += 1) {
    const story = stories[i];
    const hasImg = hasRenderableImage(story, allowImages);
    const explicit = story.layout && PREF_TO_LAYOUT[story.layout];
    if (explicit) {
      if (explicit === "split-visual" && !hasImg) {
        chosen.push(story.chart ? "chart-wide" : "hero-number");
      } else {
        chosen.push(explicit);
      }
      continue;
    }

    let pick = defaultLayoutForStory(story, allowImages);
    // 同一条新闻拆成 A/B 段时，沿用同一视觉逻辑或自然切换图表/数字
    const sameNewsAsPrev = i > 0 && indexes[i] === indexes[i - 1];
    if (i > 0 && !sameNewsAsPrev && pick === chosen[i - 1]) {
      const alt = fallbackAlternatives(pick, story, allowImages).find((cand) => cand !== chosen[i - 1]);
      if (alt) pick = alt;
    }
    chosen.push(pick);
  }
  return chosen;
}

export interface ParsedRollingNumber {
  prefix: string;
  target: number;
  decimals: number;
  useComma: boolean;
  suffix: string;
}

/**
 * 把「+40.3%」「1,217亿元」「-$0.6万」「3.59倍」拆成前缀 + 数值 + 后缀，供滚动计数动画使用；
 * 遇到「氢—铀」「2026Q4」等非纯单一数值文本返回 null，直接原样展示不乱跳。
 */
export function parseRollingNumber(raw: string): ParsedRollingNumber | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  // 包含区间符或日期斜杠等复合数字时不做滚动，避免把 "2026-12" 滚坏
  if (/[—–~\/:]/.test(text)) return null;
  const match = text.match(/^([^\d\-+]*)([\-+]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(.*)$/);
  if (!match) return null;
  const [, pre, sign, intPart, decPart, suf] = match;
  // 如果后缀里还有数字（如 "16层48GB"、"10-20%"），放弃滚动计数
  if (/\d/.test(suf)) return null;
  const numeric = Number((sign === "-" ? "-" : "") + intPart.replace(/,/g, "") + (decPart ? `.${decPart}` : ""));
  if (!Number.isFinite(numeric)) return null;
  return {
    prefix: pre + (sign === "+" ? "+" : ""),
    target: numeric,
    decimals: decPart ? decPart.length : 0,
    useComma: intPart.includes(","),
    suffix: suf,
  };
}

export function formatRollingNumber(parsed: ParsedRollingNumber, progress: number): string {
  const clamped = Math.max(0, Math.min(1, progress));
  const current = parsed.target * clamped;
  const absVal = Math.abs(current);
  const fixed = absVal.toFixed(parsed.decimals);
  let formatted = fixed;
  if (parsed.useComma) {
    const [whole, frac] = fixed.split(".");
    const withComma = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    formatted = frac !== undefined ? `${withComma}.${frac}` : withComma;
  }
  const sign = current < 0 ? "-" : "";
  return `${parsed.prefix}${sign}${formatted}${parsed.suffix}`;
}

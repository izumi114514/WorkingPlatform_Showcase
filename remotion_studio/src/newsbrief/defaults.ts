// 新闻简报的默认参数：直接用经济示例，预览时 11 段、7 种图表都能看到。
import economy from "./examples/example-economy.json";
import type { NewsBriefingProps } from "./types";

export const NEWS_BRIEFING_DEFAULTS = economy as unknown as NewsBriefingProps;

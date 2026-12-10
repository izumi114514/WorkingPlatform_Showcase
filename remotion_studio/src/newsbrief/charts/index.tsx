// 图表分发：按 chart.type 选对应图表；类型写错或没填时不画图，只留关键数字。
import React from "react";
import type { BriefChart } from "../types";
import { ChartBaseProps } from "./ChartParts";
import { TrendChart } from "./TrendChart";
import { RingsChart } from "./RingsChart";
import { BarsChart } from "./BarsChart";
import { GaugeChart } from "./GaugeChart";
import { TimelineChart } from "./TimelineChart";
import { HubChart } from "./HubChart";
import { StatsChart } from "./StatsChart";

export const CHART_TYPES = ["trend", "rings", "bars", "gauge", "timeline", "hub", "stats"] as const;

export const BriefChartView: React.FC<ChartBaseProps & { chart?: BriefChart }> = ({ chart, ...base }) => {
  if (!chart) return null;
  switch (chart.type) {
    case "trend":
      return <TrendChart chart={chart} {...base} />;
    case "rings":
      return <RingsChart chart={chart} {...base} />;
    case "bars":
      return <BarsChart chart={chart} {...base} />;
    case "gauge":
      return <GaugeChart chart={chart} {...base} />;
    case "timeline":
      return <TimelineChart chart={chart} {...base} />;
    case "hub":
      return <HubChart chart={chart} {...base} />;
    case "stats":
      return <StatsChart chart={chart} {...base} />;
    default:
      return null;
  }
};

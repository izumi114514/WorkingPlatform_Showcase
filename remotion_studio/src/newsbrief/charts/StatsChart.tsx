// 数字格子：2～4 个数据并排或两两成行，依次浮现；可加一句引言，人物 / 纪念类新闻常用。
import React from "react";
import { BASE } from "../theme";
import { useChartFont } from "../typography";
import { ramp } from "../motion";
import type { StatsChart as StatsSpec } from "../types";
import { ChartBaseProps, ChartFrame, withoutKeyValue } from "./ChartParts";

const Quote: React.FC<{ text: string; color: string; opacity: number }> = ({ text, color, opacity }) => {
  const F = useChartFont();
  return (
    <div style={{ borderLeft: `4px solid ${color}`, padding: "6px 0 6px 22px", color: BASE.text, fontSize: F(24), fontWeight: 650, lineHeight: 1.5, opacity }}>
      “{text}”
    </div>
  );
};

export const StatsChart: React.FC<ChartBaseProps & { chart: StatsSpec }> = ({ chart, palette, localFrame, keyValue }) => {
  const F = useChartFont();
  const items = withoutKeyValue((chart.items || []).slice(0, 4), keyValue, (s) => s.value);
  // 数值都短（≤5 字）时排成格子；有长文字时改成一行一条的列表，避免折行
  const longest = Math.max(...items.map((s) => String(s.value || "").length));
  const asList = longest > 5 || (items.length === 3 && longest > 4);
  const columns = asList ? 1 : items.length === 3 ? 3 : Math.min(2, items.length);

  if (asList) {
    return (
      <ChartFrame>
        {chart.quote ? <Quote text={chart.quote} color={palette.accent} opacity={ramp(localFrame, 4, 16)} /> : null}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {items.map((s, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                background: "rgba(255,255,255,0.04)",
                border: `1px solid ${palette.badgeBorder}`,
                borderLeft: `4px solid ${palette.accent}`,
                borderRadius: 14,
                padding: "18px 22px",
                opacity: ramp(localFrame, 8 + i * 5, 18 + i * 5),
                transform: `translateX(${(1 - ramp(localFrame, 8 + i * 5, 20 + i * 5, true)) * 14}px)`,
              }}
            >
              <span style={{ color: BASE.textMuted, fontSize: F(18), fontWeight: 600, whiteSpace: "nowrap" }}>{s.label}</span>
              <span style={{ color: palette.accentSoft, fontSize: F(28), fontWeight: 900, textAlign: "right" }}>{s.value}</span>
            </div>
          ))}
        </div>
      </ChartFrame>
    );
  }

  return (
    <ChartFrame>
      {chart.quote ? <Quote text={chart.quote} color={palette.accent} opacity={ramp(localFrame, 4, 16)} /> : null}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 14 }}>
        {items.map((s, i) => (
          <div
            key={i}
            style={{
              background: "rgba(255,255,255,0.04)",
              border: `1px solid ${palette.badgeBorder}`,
              borderRadius: 14,
              padding: "18px 20px",
              opacity: ramp(localFrame, 8 + i * 5, 18 + i * 5),
              transform: `translateY(${(1 - ramp(localFrame, 8 + i * 5, 20 + i * 5, true)) * 14}px)`,
            }}
          >
            <div style={{ color: BASE.textMuted, fontSize: F(16), fontWeight: 600 }}>{s.label}</div>
            <div style={{ color: palette.accentSoft, fontSize: F(34), fontWeight: 900, marginTop: 6 }}>{s.value}</div>
            {s.note ? <div style={{ color: BASE.textSoft, fontSize: F(15), marginTop: 4 }}>{s.note}</div> : null}
          </div>
        ))}
      </div>
    </ChartFrame>
  );
};

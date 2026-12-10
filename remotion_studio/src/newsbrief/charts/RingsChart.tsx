// 圆环占比图：1～3 个圆环依次画满到对应百分比，适合份额、比例类数据。
import React from "react";
import { BASE } from "../theme";
import { useChartFont } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { RingsChart as RingsSpec } from "../types";
import { ChartBaseProps, ChartFrame, Footnote, withoutKeyValue } from "./ChartParts";

export const RingsChart: React.FC<ChartBaseProps & { chart: RingsSpec }> = ({ chart, palette, localFrame, fps, keyValue }) => {
  const F = useChartFont();
  const items = withoutKeyValue((chart.items || []).slice(0, 3), keyValue, (item) => `${item.percent}%`);
  const size = items.length >= 3 ? 180 : 220;
  const stroke = items.length >= 3 ? 15 : 18;
  const r = size / 2 - stroke;
  const c = 2 * Math.PI * r;
  const colors = [palette.accent, palette.secondary, palette.accentSoft];

  return (
    <ChartFrame>
      <div style={{ display: "flex", justifyContent: "space-around", alignItems: "flex-start" }}>
        {items.map((item, idx) => {
          const pct = Math.max(0, Math.min(100, Number(item.percent) || 0)) / 100;
          const p = chartProgress(localFrame, fps, idx);
          return (
            <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, maxWidth: size + 20 }}>
              <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={BASE.track} strokeWidth={stroke} />
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={colors[idx]}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  strokeDasharray={c}
                  strokeDashoffset={c * (1 - pct * p)}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
                <text x={size / 2} y={size / 2 + (item.note ? 2 : 12)} textAnchor="middle" fill={BASE.textStrong} fontSize={size / 6} fontWeight={800}>
                  {`${(pct * 100 * p).toFixed(pct * 100 % 1 ? 1 : 0)}%`}
                </text>
                {item.note ? (
                  <text x={size / 2} y={size / 2 + 30} textAnchor="middle" fill={BASE.textSoft} fontSize={F(15)}>
                    {item.note}
                  </text>
                ) : null}
              </svg>
              <div style={{ color: BASE.text, fontSize: F(19), fontWeight: 650, textAlign: "center", lineHeight: 1.35 }}>{item.label}</div>
            </div>
          );
        })}
      </div>
      {chart.footnote ? <Footnote text={chart.footnote} palette={palette} opacity={ramp(localFrame, 28, 40)} /> : null}
    </ChartFrame>
  );
};

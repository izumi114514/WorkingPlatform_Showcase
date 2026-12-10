// 仪表盘：半圆刻度分低 / 中 / 高三段，指针从左摆到读数位置，适合风险、热度、情绪。
import React from "react";
import { BASE } from "../theme";
import { useChartFont } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { GaugeChart as GaugeSpec } from "../types";
import { ChartBaseProps, ChartFrame } from "./ChartParts";

const W = 420;
const H = 250;
const CX = W / 2;
const CY = 220;
const R = 170;

const arc = (fromDeg: number, toDeg: number) => {
  const pt = (deg: number) => {
    const rad = ((deg - 180) * Math.PI) / 180;
    return [CX + R * Math.cos(rad), CY + R * Math.sin(rad)];
  };
  const [x1, y1] = pt(fromDeg);
  const [x2, y2] = pt(toDeg);
  return `M${x1},${y1} A${R},${R} 0 0 1 ${x2},${y2}`;
};

export const GaugeChart: React.FC<ChartBaseProps & { chart: GaugeSpec }> = ({ chart, palette, localFrame, fps }) => {
  const F = useChartFont();
  const value = Math.max(0, Math.min(100, Number(chart.value) || 0));
  const p = chartProgress(localFrame, fps);
  const deg = (value / 100) * 180 * p; // 0° 在最左，180° 在最右
  const zones = chart.zones || ["低", "中", "高"];
  const zoneColors = ["#10B981", "#F59E0B", "#F43F5E"];
  const rad = ((deg - 180) * Math.PI) / 180;
  const tipX = CX + (R - 34) * Math.cos(rad);
  const tipY = CY + (R - 34) * Math.sin(rad);

  return (
    <ChartFrame>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ overflow: "visible" }}>
          {[0, 1, 2].map((i) => (
            <path key={i} d={arc(i * 60 + 2, (i + 1) * 60 - 2)} fill="none" stroke={zoneColors[i]} strokeWidth={22} strokeLinecap="butt" opacity={0.85} />
          ))}
          {[0, 1, 2].map((i) => {
            const mid = ((i * 60 + 30 - 180) * Math.PI) / 180;
            return (
              <text key={i} x={CX + (R + 30) * Math.cos(mid)} y={CY + (R + 30) * Math.sin(mid) + 6} textAnchor="middle" fill={BASE.textSoft} fontSize={F(16)} fontWeight={600}>
                {zones[i]}
              </text>
            );
          })}
          <line x1={CX} y1={CY} x2={tipX} y2={tipY} stroke={BASE.textStrong} strokeWidth={7} strokeLinecap="round" />
          <circle cx={CX} cy={CY} r={14} fill={palette.accent} stroke={BASE.bg} strokeWidth={4} />
        </svg>
        <div style={{ color: palette.accentSoft, fontSize: F(30), fontWeight: 900, opacity: ramp(localFrame, 24, 34) }}>{chart.label}</div>
      </div>
      {chart.tags && chart.tags.length ? (
        <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
          {chart.tags.slice(0, 3).map((tag, i) => (
            <span
              key={i}
              style={{
                background: palette.badgeBg,
                border: `1px solid ${palette.badgeBorder}`,
                color: BASE.text,
                fontSize: F(17),
                fontWeight: 650,
                padding: "8px 16px",
                borderRadius: 999,
                opacity: ramp(localFrame, 30 + i * 4, 40 + i * 4),
              }}
            >
              {tag}
            </span>
          ))}
        </div>
      ) : null}
    </ChartFrame>
  );
};

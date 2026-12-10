// 折线走势图：一条线从左往右画出来，可加水平参考线（如关口价位）和线尾标注。
import React from "react";
import { BASE } from "../theme";
import { useType } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { TrendChart as TrendSpec } from "../types";
import { ChartBaseProps, ChartFrame, StatRow, withoutKeyValue } from "./ChartParts";

const W = 640;
const H = 290;
const PAD = { left: 12, right: 150, top: 24, bottom: 24 };

export const TrendChart: React.FC<ChartBaseProps & { chart: TrendSpec }> = ({ chart, palette, localFrame, fps, keyValue }) => {
  const TYPE = useType();
  const points = (chart.points || []).filter((v) => Number.isFinite(v)).slice(0, 16);
  const data = points.length >= 2 ? points : [0, 1];
  const markers = (chart.markers || []).slice(0, 3);
  const all = [...data, ...markers.map((m) => m.value)];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const x = (i: number) => PAD.left + (i / (data.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - min) / span) * (H - PAD.top - PAD.bottom);

  const p = chartProgress(localFrame, fps);
  const path = data.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${path} L${x(data.length - 1)},${H - PAD.bottom} L${x(0)},${H - PAD.bottom} Z`;
  // 线头当前位置：按进度在相邻两点间插值
  const pos = p * (data.length - 1);
  const i0 = Math.min(data.length - 2, Math.floor(pos));
  const t = pos - i0;
  const headX = x(i0) + (x(i0 + 1) - x(i0)) * t;
  const headY = y(data[i0]) + (y(data[i0 + 1]) - y(data[i0])) * t;
  const gradId = `trend-fill-${palette.accent.replace("#", "")}`;
  const stats = withoutKeyValue(chart.stats || [], keyValue, (s) => s.value);

  return (
    <ChartFrame>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ overflow: "visible" }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.accent} stopOpacity={0.28} />
            <stop offset="100%" stopColor={palette.accent} stopOpacity={0} />
          </linearGradient>
        </defs>
        {markers.map((m, i) => (
          <g key={i} opacity={ramp(localFrame, 2 + i * 4, 14 + i * 4)}>
            <line x1={PAD.left} x2={W - PAD.right + 10} y1={y(m.value)} y2={y(m.value)} stroke="rgba(148,163,184,0.35)" strokeDasharray="6 6" />
            <text x={W - PAD.right + 18} y={y(m.value) + 6} fill={BASE.textSoft} fontSize={TYPE.chartLabel} fontWeight={600}>
              {m.label}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#${gradId})`} opacity={p} />
        <path
          d={path}
          fill="none"
          stroke={palette.accent}
          strokeWidth={5}
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - p}
        />
        <circle cx={headX} cy={headY} r={9} fill={palette.accent} stroke={BASE.bg} strokeWidth={3} />
        {chart.endLabel ? (
          <text x={headX + 16} y={headY + 6} fill={palette.accentSoft} fontSize={TYPE.chartLabel} fontWeight={700} opacity={ramp(localFrame, 30, 40)}>
            {chart.endLabel}
          </text>
        ) : null}
      </svg>
      <StatRow stats={stats} palette={palette} localFrame={localFrame} delay={26} />
    </ChartFrame>
  );
};

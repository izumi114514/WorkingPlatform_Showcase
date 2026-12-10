// 横向条形对比图：2～5 根条依次伸出，长度按数值比例；负数用利空色，正数用利好色。
import React from "react";
import { BASE, MOODS } from "../theme";
import { useType } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { BarsChart as BarsSpec } from "../types";
import { Callout, ChartBaseProps, ChartFrame } from "./ChartParts";

export const BarsChart: React.FC<ChartBaseProps & { chart: BarsSpec }> = ({ chart, palette, localFrame, fps }) => {
  const TYPE = useType();
  const items = (chart.items || []).slice(0, 5);
  const max = Math.max(...items.map((b) => Math.abs(Number(b.value) || 0)), 0.0001);
  const mixedSign = items.some((b) => b.value < 0) && items.some((b) => b.value > 0);
  // 条数少时条更粗、字更大，避免右栏显得空
  const few = items.length <= 3;
  const barH = few ? 26 : 16;
  const labelSize = few ? TYPE.chartLabel + 6 : TYPE.chartLabel + 2;

  return (
    <ChartFrame>
      <div style={{ display: "flex", flexDirection: "column", gap: few ? 30 : items.length > 4 ? 16 : 22 }}>
        {items.map((b, i) => {
          const p = chartProgress(localFrame, fps, i);
          const value = Number(b.value) || 0;
          // 正负混排时按涨跌上色；同号时统一用本段主色，深浅递减
          const color = mixedSign
            ? value < 0 ? MOODS.bearish.accent : MOODS.bullish.accent
            : palette.accent;
          const width = Math.max(4, (Math.abs(value) / max) * 100 * p);
          return (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8, opacity: ramp(localFrame, i * 3, i * 3 + 8) }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: labelSize }}>
                <span style={{ color: BASE.text, fontWeight: 600 }}>{b.label}</span>
                <span style={{ color, fontWeight: 800 }}>{b.display || String(b.value)}</span>
              </div>
              <div style={{ height: barH, background: BASE.track, borderRadius: 99, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${width}%`,
                    background: `linear-gradient(90deg, ${color}, ${color}${mixedSign ? "CC" : i === 0 ? "FF" : "AA"})`,
                    borderRadius: 99,
                    opacity: mixedSign ? 1 : 1 - i * 0.12,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {chart.callout ? (
        <Callout
          label={chart.callout.label}
          value={chart.callout.value}
          direction={chart.callout.direction}
          palette={palette}
          opacity={ramp(localFrame, 30, 42)}
        />
      ) : null}
    </ChartFrame>
  );
};

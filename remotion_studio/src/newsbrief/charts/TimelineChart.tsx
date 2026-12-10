// 时间线：一条横线从左往右延伸，2～4 个节点依次点亮，节点下写时间、事件和备注。
import React from "react";
import { BASE } from "../theme";
import { useChartFont } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { TimelineChart as TimelineSpec } from "../types";
import { ChartBaseProps, ChartFrame, StatRow, withoutKeyValue } from "./ChartParts";

export const TimelineChart: React.FC<ChartBaseProps & { chart: TimelineSpec }> = ({ chart, palette, localFrame, fps, keyValue }) => {
  const F = useChartFont();
  const steps = (chart.steps || []).slice(0, 4);
  const n = Math.max(steps.length, 1);
  const p = chartProgress(localFrame, fps);
  const colors = [palette.accent, palette.secondary, palette.accentSoft, palette.accent];
  const stats = withoutKeyValue(chart.stats || [], keyValue, (s) => s.value);

  return (
    <ChartFrame>
      <div style={{ position: "relative", padding: "0 8px" }}>
        <div style={{ position: "absolute", left: `${50 / n}%`, right: `${50 / n}%`, top: 27, height: 4, background: BASE.track, borderRadius: 99 }}>
          <div
            style={{
              width: `${p * 100}%`,
              height: "100%",
              borderRadius: 99,
              background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})`,
            }}
          />
        </div>
        <div style={{ display: "flex" }}>
          {steps.map((step, i) => {
            // 节点在线条走到它之前就点亮，最后一个节点在线条画完时完全亮起
            const reach = n === 1 ? 0 : (i / (n - 1)) * 0.9;
            const lit = ramp(p, reach - 0.04, reach + 0.08);
            return (
              <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
                <div
                  style={{
                    width: 58,
                    height: 58,
                    borderRadius: "50%",
                    background: BASE.bg,
                    border: `4px solid ${colors[i]}`,
                    color: colors[i],
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: F(24),
                    fontWeight: 900,
                    opacity: 0.35 + 0.65 * lit,
                    transform: `scale(${0.85 + 0.15 * lit})`,
                  }}
                >
                  {i + 1}
                </div>
                <div style={{ opacity: 0.3 + 0.7 * lit, padding: "0 6px" }}>
                  <div style={{ color: BASE.textMuted, fontSize: F(16), fontWeight: 600 }}>{step.when}</div>
                  <div style={{ color: BASE.textStrong, fontSize: F(21), fontWeight: 800, marginTop: 4, lineHeight: 1.3 }}>{step.title}</div>
                  {step.note ? <div style={{ color: BASE.textSoft, fontSize: F(15), marginTop: 4, lineHeight: 1.35 }}>{step.note}</div> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <StatRow stats={stats} palette={palette} localFrame={localFrame} delay={30} />
    </ChartFrame>
  );
};

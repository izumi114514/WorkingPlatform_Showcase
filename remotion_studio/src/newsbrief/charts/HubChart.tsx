// 中心辐射图：中心一个圆，左右对称排布 3～6 个 HTML 节点卡片，底层 SVG 虚线从中心向外展开。
// 节点与中心圆均用 HTML + CSS 排版，统一字号并由浏览器自动平衡折行，避免中英混排时字号过小。
import React from "react";
import { BASE } from "../theme";
import { useChartFont } from "../typography";
import { chartProgress, ramp } from "../motion";
import type { HubChart as HubSpec } from "../types";
import { ChartBaseProps, ChartFrame } from "./ChartParts";

const W = 660;
const H = 360;
const CX = W / 2;
const CY = H / 2;
const LEFT_ATTACH_X = 224;
const RIGHT_ATTACH_X = W - LEFT_ATTACH_X;

interface NodeItem {
  label: string;
  index: number;
}

// 三次贝塞尔局部截断（De Casteljau），让虚线从中心圆沿曲线平滑生长到节点边缘
function partialCubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  t: number
): string {
  const k = Math.max(0, Math.min(1, t));
  const lerp = (a: number, b: number) => a + (b - a) * k;
  const ax = lerp(x0, x1);
  const ay = lerp(y0, y1);
  const bx = lerp(x1, x2);
  const by = lerp(y1, y2);
  const cx = lerp(x2, x3);
  const cy = lerp(y2, y3);
  const dx = lerp(ax, bx);
  const dy = lerp(ay, by);
  const ex = lerp(bx, cx);
  const ey = lerp(by, cy);
  const fx = lerp(dx, ex);
  const fy = lerp(dy, ey);
  return `M ${x0} ${y0} C ${ax.toFixed(1)} ${ay.toFixed(1)}, ${dx.toFixed(1)} ${dy.toFixed(1)}, ${fx.toFixed(1)} ${fy.toFixed(1)}`;
}

// 粗略估算中英混排视觉宽度（全角 1.0、ASCII 0.58、空格 0.32），仅用于中心圆或超长词微调
function visualUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (ch === " ") units += 0.32;
    else if (/[\u0021-\u007e]/.test(ch)) units += 0.58;
    else units += 1.0;
  }
  return units;
}

export const HubChart: React.FC<ChartBaseProps & { chart: HubSpec }> = ({ chart, palette, localFrame, fps }) => {
  const F = useChartFont();
  const rawNodes = (chart.nodes || []).slice(0, 6);
  const indexed: NodeItem[] = rawNodes.map((label, index) => ({ label: String(label || ""), index }));
  const leftCount = Math.ceil(indexed.length / 2);
  const leftNodes = indexed.slice(0, leftCount);
  const rightNodes = indexed.slice(leftCount);

  const pulse = Math.sin(localFrame * 0.08) * 0.5 + 0.5;
  const maxUnits = indexed.reduce((m, item) => Math.max(m, visualUnits(item.label)), 0);
  // 全部节点统一字号；仅当出现极长短语时轻微下调一档，配合自动两行折行保持整洁
  const nodeFont = F(maxUnits > 13 ? 19 : 21);

  const centerText = String(chart.center || "");
  const centerUnits = visualUnits(centerText);
  const centerFont = F(centerUnits > 6 ? 20 : centerUnits > 4 ? 23 : 26);

  const renderConnectors = (items: NodeItem[], side: "left" | "right") => {
    const count = Math.max(1, items.length);
    const targetX = side === "left" ? LEFT_ATTACH_X : RIGHT_ATTACH_X;
    const ctrl1X = side === "left" ? CX - 52 : CX + 52;
    const ctrl2X = side === "left" ? targetX + 44 : targetX - 44;
    return items.map((item, j) => {
      const targetY = (H * (2 * j + 1)) / (2 * count);
      const p = chartProgress(localFrame, fps, item.index);
      if (p <= 0.01) return null;
      const d = partialCubic(CX, CY, ctrl1X, CY, ctrl2X, targetY, targetX, targetY, p);
      return (
        <path
          key={`l-${item.index}`}
          d={d}
          fill="none"
          stroke={palette.accent}
          strokeWidth={3}
          strokeDasharray="7 7"
          vectorEffect="non-scaling-stroke"
          opacity={0.85}
        />
      );
    });
  };

  const renderColumn = (items: NodeItem[], side: "left" | "right") => (
    <div
      style={{
        position: "relative",
        zIndex: 2,
        width: "33.6%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-around",
        gap: 10,
      }}
    >
      {items.map((item) => {
        const shown = ramp(chartProgress(localFrame, fps, item.index), 0.7, 1);
        return (
          <div
            key={`n-${item.index}`}
            style={{
              position: "relative",
              opacity: shown,
              background: BASE.bg,
              border: `2.5px solid ${palette.accent}`,
              borderRadius: 16,
              padding: "10px 14px",
              minHeight: 66,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              color: BASE.text,
              fontSize: nodeFont,
              fontWeight: 700,
              lineHeight: 1.28,
              textWrap: "balance",
              wordBreak: "keep-all",
              overflowWrap: "anywhere",
              boxShadow: `0 0 18px ${palette.badgeBg}`,
            }}
          >
            {item.label}
            <span
              style={{
                position: "absolute",
                top: "50%",
                ...(side === "left" ? { right: -12 } : { left: -12 }),
                width: 9,
                height: 9,
                borderRadius: "50%",
                background: palette.accent,
                transform: "translateY(-50%)",
              }}
            />
          </div>
        );
      })}
    </div>
  );

  return (
    <ChartFrame>
      <div
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
            overflow: "visible",
          }}
        >
          {renderConnectors(leftNodes, "left")}
          {renderConnectors(rightNodes, "right")}
        </svg>

        {renderColumn(leftNodes, "left")}

        <div
          style={{
            position: "relative",
            zIndex: 2,
            width: 146,
            height: 146,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: -(10 + pulse * 8),
              borderRadius: "50%",
              background: palette.glow,
            }}
          />
          <div
            style={{
              position: "relative",
              width: 142,
              height: 142,
              borderRadius: "50%",
              background: BASE.bg,
              border: `5px solid ${palette.accent}`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              padding: "10px 12px",
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                color: BASE.textStrong,
                fontSize: centerFont,
                fontWeight: 900,
                lineHeight: 1.2,
                textWrap: "balance",
                wordBreak: "keep-all",
                overflowWrap: "anywhere",
              }}
            >
              {centerText}
            </div>
            {chart.centerNote ? (
              <div
                style={{
                  color: palette.accentSoft,
                  fontSize: F(15),
                  fontWeight: 600,
                  marginTop: 4,
                  lineHeight: 1.2,
                }}
              >
                {chart.centerNote}
              </div>
            ) : null}
          </div>
        </div>

        {renderColumn(rightNodes, "right")}
      </div>

      {chart.chips && chart.chips.length ? (
        <div style={{ display: "flex", gap: 12, flexShrink: 0 }}>
          {chart.chips.slice(0, 3).map((chip, i) => (
            <div
              key={i}
              style={{
                flex: 1,
                textAlign: "center",
                background: palette.badgeBg,
                border: `1px solid ${palette.badgeBorder}`,
                color: BASE.text,
                fontSize: F(22),
                fontWeight: 650,
                padding: "14px 12px",
                borderRadius: 12,
                opacity: ramp(localFrame, 30 + i * 4, 40 + i * 4),
              }}
            >
              {chip}
            </div>
          ))}
        </div>
      ) : null}
    </ChartFrame>
  );
};

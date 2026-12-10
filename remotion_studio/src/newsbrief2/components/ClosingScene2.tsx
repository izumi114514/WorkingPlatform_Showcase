// 新闻简讯 2.0 · 片尾回顾页：去圆角框、改编号色条回顾清单 + 底部收束色带（支持横屏与竖屏）
import React from "react";
import { useType } from "../../newsbrief/typography";
import { ramp } from "../../newsbrief/motion";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const ClosingScene2: React.FC<{
  frame: number;
  kicker: string;
  programName: string;
  recap: { text: string; color: string }[];
  closingNote: string;
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
}> = ({ frame, kicker, programName, recap, closingNote, palette, metrics }) => {
  const TYPE = useType();
  const { isPortrait, sidePadding, stageTop, stageBottom } = metrics;
  const shown = recap.slice(0, isPortrait ? 10 : 12);
  const titleSize = isPortrait ? Math.min(TYPE.closingTitle, 54) : TYPE.closingTitle;

  return (
    <div
      style={{
        position: "absolute",
        top: stageTop,
        left: sidePadding + (isPortrait ? 0 : 12),
        right: sidePadding,
        bottom: stageBottom,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14, opacity: ramp(frame, 0, 12) }}>
        <div style={{ width: 38, height: 6, background: palette.accent }} />
        <span style={{ color: palette.accentSoft, fontSize: isPortrait ? 22 : 20, fontWeight: 800, letterSpacing: 4 }}>
          {kicker}
        </span>
      </div>

      <div
        style={{
          marginTop: 14,
          fontSize: titleSize,
          fontWeight: 900,
          color: STUDIO2.textStrong,
          opacity: ramp(frame, 4, 16),
          transform: `translateY(${(1 - ramp(frame, 4, 18, true)) * 18}px)`,
        }}
      >
        {programName} · 本期速览回顾
      </div>

      <div
        style={{
          marginTop: isPortrait ? 28 : 26,
          width: "100%",
          display: "grid",
          gridTemplateColumns: isPortrait ? "1fr" : "repeat(2, minmax(0, 1fr))",
          gap: isPortrait ? "14px" : "14px 36px",
        }}
      >
        {shown.map((item, i) => {
          const p = ramp(frame, 10 + i * 3, 20 + i * 3, true);
          return (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 16,
                padding: isPortrait ? "12px 16px" : "11px 16px",
                background: STUDIO2.surfaceTint,
                borderLeft: `5px solid ${item.color}`,
                opacity: p,
                transform: `translateX(${(1 - p) * 18}px)`,
              }}
            >
              <span style={{ color: item.color, fontSize: isPortrait ? 24 : 21, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>
                {String(i + 1).padStart(2, "0")}
              </span>
              <span
                style={{
                  color: STUDIO2.textStrong,
                  fontSize: isPortrait ? 25 : 22,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {item.text}
              </span>
            </div>
          );
        })}
      </div>

      <div
        style={{
          marginTop: isPortrait ? 38 : 34,
          display: "inline-flex",
          alignItems: "center",
          gap: 18,
          opacity: ramp(frame, 24, 38),
        }}
      >
        <div style={{ width: 64, height: 5, background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})` }} />
        <div style={{ color: palette.accentSoft, fontSize: isPortrait ? 30 : 28, fontWeight: 800, letterSpacing: 2 }}>
          {closingNote}
        </div>
      </div>
    </div>
  );
};

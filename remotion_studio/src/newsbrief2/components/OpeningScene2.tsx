// 新闻简讯 2.0 · 开场页：大色带导视 + 横向扫线 + 去框话题导览条（支持横屏与竖屏）
import React from "react";
import { interpolate, spring } from "remotion";
import { f30 } from "../../newsbrief/theme";
import { useType } from "../../newsbrief/typography";
import { ramp } from "../../newsbrief/motion";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const OpeningScene2: React.FC<{
  frame: number;
  fps: number;
  kicker: string;
  title: string;
  note?: string;
  topics: { tag: string; color: string; recap: string }[];
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
  exitOpacity: number;
}> = ({ frame, fps, kicker, title, note, topics, palette, metrics, exitOpacity }) => {
  const TYPE = useType();
  const { isPortrait, sidePadding, stageTop, stageBottom } = metrics;
  const pop = spring({ frame, fps, config: { damping: 16, stiffness: 130 } });
  const ruleW = interpolate(frame, [f30(4, fps), f30(20, fps)], [0, isPortrait ? 320 : 540], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const titleSize = isPortrait ? Math.min(TYPE.openingTitle, 78) : TYPE.openingTitle;
  const shownTopics = topics.slice(0, isPortrait ? 8 : 10);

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
        alignItems: isPortrait ? "flex-start" : "flex-start",
        opacity: exitOpacity,
      }}
    >
      {/* 顶部频道色标条 */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          marginBottom: isPortrait ? 26 : 22,
          opacity: ramp(frame, 0, f30(10, fps)),
          transform: `translateX(${(1 - ramp(frame, 0, f30(12, fps), true)) * -24}px)`,
        }}
      >
        <div style={{ width: 42, height: 6, background: palette.accent }} />
        <span
          style={{
            color: palette.accentSoft,
            fontSize: isPortrait ? 24 : 22,
            fontWeight: 800,
            letterSpacing: 4,
            textTransform: "uppercase",
          }}
        >
          {kicker}
        </span>
      </div>

      {/* 主标题 */}
      <div
        style={{
          fontSize: titleSize,
          fontWeight: 900,
          lineHeight: 1.15,
          letterSpacing: 1.5,
          color: STUDIO2.textStrong,
          maxWidth: isPortrait ? "100%" : 1520,
          transform: `translateY(${interpolate(pop, [0, 1], [34, 0])}px)`,
          opacity: ramp(frame, 0, f30(10, fps)),
        }}
      >
        {title}
      </div>

      {/* 扫过强调横线 */}
      <div
        style={{
          width: ruleW,
          height: 6,
          marginTop: isPortrait ? 28 : 26,
          background: `linear-gradient(90deg, ${palette.accent} 0%, ${palette.secondary} 100%)`,
        }}
      />

      {note ? (
        <div
          style={{
            marginTop: isPortrait ? 26 : 22,
            color: STUDIO2.textSoft,
            fontSize: isPortrait ? 30 : 28,
            fontWeight: 600,
            letterSpacing: 1.2,
            lineHeight: 1.45,
            opacity: ramp(frame, f30(8, fps), f30(18, fps)),
          }}
        >
          {note}
        </div>
      ) : null}

      {/* 本期话题导览条（去圆角框，用色条 + 序号呈现广播节目单感） */}
      {shownTopics.length ? (
        <div
          style={{
            marginTop: isPortrait ? 44 : 42,
            width: "100%",
            display: "grid",
            gridTemplateColumns: isPortrait ? "1fr" : "repeat(2, minmax(0, 1fr))",
            gap: isPortrait ? "16px" : "16px 36px",
          }}
        >
          {shownTopics.map((topic, i) => {
            const start = f30(14 + i * 2, fps);
            const p = ramp(frame, start, start + f30(8, fps), true);
            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  padding: "10px 16px",
                  background: STUDIO2.surfaceTint,
                  borderLeft: `5px solid ${topic.color}`,
                  opacity: p,
                  transform: `translateX(${(1 - p) * 20}px)`,
                }}
              >
                <span style={{ color: topic.color, fontSize: isPortrait ? 24 : 21, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span
                  style={{
                    color: STUDIO2.textStrong,
                    fontSize: isPortrait ? 26 : 22,
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {topic.tag}
                  <span style={{ color: STUDIO2.textMuted, fontWeight: 500, marginLeft: 10 }}>
                    {topic.recap}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

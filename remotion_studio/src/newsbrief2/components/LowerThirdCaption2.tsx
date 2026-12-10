// 新闻简讯 2.0 · 电视新闻下栏（Lower Third）+ 独立字幕浮层
// 保留字幕独立位置与 captionOffsetY 调节不打架，同时在底部提供新闻频道锚点条与全片进度条。
import React from "react";
import { MOTION, f30 } from "../../newsbrief/theme";
import { useType } from "../../newsbrief/typography";
import { ramp } from "../../newsbrief/motion";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const LowerThirdCaption2: React.FC<{
  captions: { from: number; to: number; text: string }[];
  frame: number;
  fps: number;
  progress: number;
  programName: string;
  activeNews: number;
  newsCount: number;
  tag: string;
  headlineHint: string;
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
}> = ({ captions, frame, fps, progress, programName, activeNews, newsCount, tag, headlineHint, palette, metrics }) => {
  const TYPE = useType();
  const { isPortrait, sidePadding, captionBottom, lowerBarHeight, tickerHeight } = metrics;
  const active = captions.find((c) => frame >= c.from && frame < c.to);
  const clampedProgress = Math.max(0, Math.min(1, progress));

  const captionOpacity = active
    ? Math.min(
        ramp(frame, active.from, active.from + f30(MOTION.captionFadeIn, fps)),
        1 - ramp(frame, active.to - f30(MOTION.captionFadeOut, fps), active.to),
      )
    : 0;

  // 竖屏下字幕字号自动做温和比例适配，保证单行 16～20 字不撑爆屏幕
  const captionFontSize = isPortrait ? Math.round(TYPE.caption * 0.96) : TYPE.caption;
  const counterLabel =
    activeNews >= 1 && activeNews <= newsCount
      ? `NEWS ${String(activeNews).padStart(2, "0")} / ${String(newsCount).padStart(2, "0")}`
      : activeNews === 0
        ? "OPENING"
        : "WRAP UP";

  return (
    <>
      {/* 独立字幕条：响应用户字体与 captionOffsetY 设置，不与底栏锚点条打架 */}
      {active ? (
        <div
          style={{
            position: "absolute",
            left: isPortrait ? 38 : 110,
            right: isPortrait ? 38 : 110,
            bottom: captionBottom + TYPE.captionOffsetY,
            display: "flex",
            justifyContent: "center",
            opacity: captionOpacity,
            zIndex: 25,
          }}
        >
          <div
            style={{
              maxWidth: isPortrait ? 1004 : 1660,
              background: STUDIO2.captionBg,
              borderLeft: `6px solid ${palette.accent}`,
              padding: isPortrait ? "16px 26px" : "14px 32px",
              textAlign: "center",
            }}
          >
            <span
              style={{
                fontSize: captionFontSize,
                fontWeight: 700,
                lineHeight: 1.4,
                color: STUDIO2.textStrong,
                letterSpacing: 0.6,
              }}
            >
              {active.text}
            </span>
          </div>
        </div>
      ) : null}

      {/* 底部新闻信息锚点条（Lower Third Ticker Strip） */}
      <div
        style={{
          position: "absolute",
          left: isPortrait ? 0 : 10,
          right: 0,
          bottom: tickerHeight,
          height: lowerBarHeight,
          background: STUDIO2.lowerBarBg,
          borderTop: `1px solid ${STUDIO2.line}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: `0 ${sidePadding}px 0 0`,
          zIndex: 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", height: "100%", minWidth: 0, flex: 1 }}>
          <div
            style={{
              height: "100%",
              background: palette.band,
              color: palette.inkOnBand,
              padding: isPortrait ? "0 20px" : "0 24px",
              display: "flex",
              alignItems: "center",
              fontSize: isPortrait ? 20 : 18,
              fontWeight: 900,
              letterSpacing: 1.4,
              whiteSpace: "nowrap",
            }}
          >
            {counterLabel}
          </div>
          <div
            style={{
              padding: "0 20px",
              color: STUDIO2.textSoft,
              fontSize: isPortrait ? 20 : 18,
              fontWeight: 600,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {tag ? `${tag} · ` : ""}
            {headlineHint || programName}
          </div>
        </div>
        {!isPortrait ? (
          <div style={{ color: STUDIO2.textMuted, fontSize: 16, fontWeight: 700, letterSpacing: 1.5, whiteSpace: "nowrap" }}>
            {programName}
          </div>
        ) : null}
      </div>

      {/* 全片进度条 */}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: tickerHeight, background: "rgba(255,255,255,0.12)", zIndex: 22 }}>
        <div
          style={{
            height: "100%",
            width: `${clampedProgress * 100}%`,
            background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})`,
          }}
        />
      </div>
    </>
  );
};

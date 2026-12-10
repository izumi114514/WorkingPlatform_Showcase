// 新闻简讯 2.0 · 新闻过场页：大色带导视 / 全出血插图 Ken Burns 缓慢推近（无重阴影，支持横屏与竖屏）
import React from "react";
import { Img, interpolate, spring, staticFile } from "remotion";
import { f30 } from "../../newsbrief/theme";
import { useType } from "../../newsbrief/typography";
import { ramp } from "../../newsbrief/motion";
import type { BriefStory } from "../../newsbrief/types";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const StoryIntro2: React.FC<{
  story: BriefStory;
  newsIndex: number;
  palette: StudioMoodPalette;
  frame: number;
  length: number;
  fps: number;
  metrics: CanvasMetrics;
  image?: string;
  aiLabel: boolean;
}> = ({ story, newsIndex, palette, frame, length, fps, metrics, image, aiLabel }) => {
  const TYPE = useType();
  const { isPortrait, sidePadding, stageTop, stageBottom, designWidth, designHeight } = metrics;
  const number = String(newsIndex).padStart(2, "0");
  const pop = spring({ frame, fps, config: { damping: 15, stiffness: 140 } });
  const exitLen = Math.max(1, Math.min(f30(8, fps), Math.floor(length / 4)));
  const exit = ramp(frame, length - exitLen, length);
  const titleIn = ramp(frame, f30(3, fps), f30(13, fps), true);
  const progress = frame / Math.max(1, length);
  const headlineLines = String(story.headline || "").split("\n").filter(Boolean);
  const titleSize = isPortrait ? Math.min(TYPE.headline + 6, 62) : TYPE.headline + 8;

  // 有插图时：满幅/大片新闻导视，底部深蓝主题渐变色带压标题与编号
  if (image) {
    const scale = 1.02 + 0.07 * progress;
    const panX = isPortrait ? 0 : interpolate(progress, [0, 1], [0, -18]);
    return (
      <div
        style={{
          position: "absolute",
          top: metrics.headerHeight,
          left: isPortrait ? 0 : 10,
          right: 0,
          bottom: metrics.lowerBarHeight + metrics.tickerHeight,
          overflow: "hidden",
          opacity: 1 - exit * 0.85,
        }}
      >
        <Img
          src={staticFile(image)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `translate3d(${panX}px, 0, 0) scale(${scale})`,
            willChange: "transform",
          }}
        />
        {/* 暗化渐变遮罩，压低 AI 细节噪点并确保文字高对比 */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: isPortrait
              ? "linear-gradient(180deg, rgba(10, 24, 46, 0.25) 0%, rgba(10, 24, 46, 0.35) 38%, rgba(10, 24, 46, 0.92) 72%, rgba(10, 24, 46, 0.96) 100%)"
              : "linear-gradient(180deg, rgba(10, 24, 46, 0.18) 0%, rgba(10, 24, 46, 0.30) 42%, rgba(10, 24, 46, 0.92) 78%, rgba(10, 24, 46, 0.96) 100%)",
          }}
        />
        {/* 右上角 AI 示意图标注 */}
        {aiLabel ? (
          <div
            style={{
              position: "absolute",
              right: sidePadding,
              top: 24,
              padding: "6px 14px",
              background: "rgba(9, 22, 42, 0.78)",
              borderLeft: `3px solid ${palette.accent}`,
              color: STUDIO2.textSoft,
              fontSize: isPortrait ? 20 : 17,
              fontWeight: 600,
            }}
          >
            AI 生成示意图
          </div>
        ) : null}

        {/* 下方新闻色带标题区 */}
        <div
          style={{
            position: "absolute",
            left: sidePadding,
            right: sidePadding,
            bottom: isPortrait ? 220 : 140,
            display: "flex",
            flexDirection: "column",
            gap: isPortrait ? 18 : 14,
            opacity: titleIn,
            transform: `translateY(${(1 - titleIn) * 24}px)`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                background: palette.band,
                color: palette.inkOnBand,
                fontSize: isPortrait ? 30 : 28,
                fontWeight: 900,
                padding: "6px 18px",
                letterSpacing: 1,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              NEWS {number}
            </div>
            <div style={{ color: palette.accentSoft, fontSize: isPortrait ? 28 : 24, fontWeight: 800, letterSpacing: 1.5 }}>
              {story.tag}
            </div>
          </div>
          <div
            style={{
              borderLeft: `8px solid ${palette.accent}`,
              paddingLeft: 24,
              fontSize: titleSize,
              fontWeight: 900,
              lineHeight: 1.2,
              color: STUDIO2.textStrong,
              whiteSpace: "pre-line",
            }}
          >
            {headlineLines.join("\n")}
          </div>
          {story.subheadline ? (
            <div style={{ paddingLeft: 32, color: STUDIO2.textSoft, fontSize: isPortrait ? 28 : 26, fontWeight: 500, lineHeight: 1.4 }}>
              {story.subheadline}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // 无插图：大号透明数字水印 + 实体色带导视
  return (
    <div
      style={{
        position: "absolute",
        top: stageTop,
        left: sidePadding,
        right: sidePadding,
        bottom: stageBottom,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        opacity: 1 - exit,
      }}
    >
      {/* 巨型半透明新闻编号水印 */}
      <div
        style={{
          position: "absolute",
          right: isPortrait ? 12 : 40,
          top: isPortrait ? 40 : "50%",
          transform: isPortrait ? "none" : "translateY(-54%)",
          fontSize: isPortrait ? 320 : 420,
          fontWeight: 900,
          lineHeight: 0.9,
          color: palette.accent,
          opacity: 0.14 * ramp(frame, 0, f30(10, fps)),
          letterSpacing: -12,
          fontVariantNumeric: "tabular-nums",
          pointerEvents: "none",
        }}
      >
        {number}
      </div>

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 18,
          marginBottom: 24,
          transform: `scale(${interpolate(pop, [0, 1], [0.86, 1])})`,
          transformOrigin: "left center",
        }}
      >
        <div
          style={{
            background: palette.band,
            color: palette.inkOnBand,
            fontSize: isPortrait ? 34 : 32,
            fontWeight: 900,
            padding: "8px 22px",
            letterSpacing: 1.5,
          }}
        >
          NEWS {number}
        </div>
        <span style={{ color: palette.accentSoft, fontSize: isPortrait ? 30 : 28, fontWeight: 800, letterSpacing: 2 }}>
          {story.tag}
        </span>
      </div>

      <div
        style={{
          borderLeft: `10px solid ${palette.accent}`,
          paddingLeft: 28,
          maxWidth: isPortrait ? designWidth - sidePadding * 2 : Math.min(1380, designWidth - sidePadding * 2),
          opacity: titleIn,
          transform: `translateX(${(1 - titleIn) * 32}px)`,
        }}
      >
        <div
          style={{
            fontSize: isPortrait ? Math.min(TYPE.headline + 14, 68) : TYPE.headline + 16,
            fontWeight: 900,
            lineHeight: 1.22,
            color: STUDIO2.textStrong,
            whiteSpace: "pre-line",
          }}
        >
          {headlineLines.join("\n")}
        </div>
        {story.subheadline ? (
          <div style={{ marginTop: 22, color: STUDIO2.textSoft, fontSize: isPortrait ? 30 : 28, fontWeight: 500, lineHeight: 1.45 }}>
            {story.subheadline}
          </div>
        ) : null}
      </div>
      {/* 避免未使用变量的静态检查提示 */}
      <span style={{ display: "none" }}>{designHeight}</span>
    </div>
  );
};

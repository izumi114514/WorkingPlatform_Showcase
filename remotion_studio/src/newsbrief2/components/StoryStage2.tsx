// 新闻简讯 2.0 · 正文多版式舞台：去圆角框、数字滚动计数、要点进度高亮、有图时页内二段式切换，原生支持横屏与竖屏。
import React from "react";
import { Img, interpolate, staticFile } from "remotion";
import { f30 } from "../../newsbrief/theme";
import { useType } from "../../newsbrief/typography";
import { ramp } from "../../newsbrief/motion";
import { BriefChartView } from "../../newsbrief/charts";
import type { BriefStory } from "../../newsbrief/types";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";
import {
  formatRollingNumber,
  parseRollingNumber,
  type StoryLayoutKind,
} from "../layoutSelect";

const HeadlineBlock: React.FC<{
  story: BriefStory;
  newsIndex: number;
  newsCount: number;
  palette: StudioMoodPalette;
  isPortrait: boolean;
  compact?: boolean;
}> = ({ story, newsIndex, newsCount, palette, isPortrait, compact = false }) => {
  const TYPE = useType();
  const lines = String(story.headline || "").split("\n").filter(Boolean);
  const long = lines.some((l) => l.length > 15) || lines.length > 2;
  const baseSize = isPortrait ? Math.min(TYPE.headline, 54) : compact ? TYPE.headline - 6 : TYPE.headline;
  const fontSize = Math.max(32, long ? baseSize - 6 : baseSize);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: isPortrait ? 12 : 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span
          style={{
            background: palette.band,
            color: palette.inkOnBand,
            fontSize: Math.max(16, TYPE.badge - 2),
            fontWeight: 900,
            padding: "4px 12px",
            letterSpacing: 1,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {String(newsIndex).padStart(2, "0")} / {String(newsCount).padStart(2, "0")}
          {story.part ? ` · ${story.part}` : ""}
        </span>
        <span style={{ color: palette.accentSoft, fontSize: Math.max(18, TYPE.badge), fontWeight: 800, letterSpacing: 1 }}>
          {story.tag}
        </span>
      </div>

      <div
        style={{
          fontSize,
          fontWeight: 900,
          lineHeight: 1.2,
          color: STUDIO2.textStrong,
          whiteSpace: "pre-line",
          letterSpacing: 0.4,
        }}
      >
        {lines.join("\n")}
      </div>

      {story.subheadline ? (
        <div
          style={{
            borderLeft: `4px solid ${palette.accent}`,
            paddingLeft: 14,
            color: STUDIO2.textSoft,
            fontSize: isPortrait ? Math.min(TYPE.subheadline + 2, 28) : compact ? TYPE.subheadline - 2 : TYPE.subheadline,
            fontWeight: 500,
            lineHeight: 1.42,
          }}
        >
          {story.subheadline}
        </div>
      ) : null}
    </div>
  );
};

const RollingHeroNumber: React.FC<{
  keyData: BriefStory["keyData"];
  palette: StudioMoodPalette;
  animFrame: number;
  fps: number;
  scale?: number;
  align?: "left" | "right";
}> = ({ keyData, palette, animFrame, fps, scale = 1, align = "left" }) => {
  const TYPE = useType();
  const raw = String(keyData?.value || "");
  const parsed = parseRollingNumber(raw);
  const countProgress = ramp(animFrame, 0, f30(26, fps), true);
  const displayValue = parsed ? formatRollingNumber(parsed, countProgress) : raw;
  const len = raw.length;
  const rawSize = len > 9 ? TYPE.keyValue - 14 : len > 6 ? TYPE.keyValue - 6 : TYPE.keyValue;
  const valueSize = Math.max(38, Math.round(rawSize * scale));

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: align === "right" ? "flex-end" : "flex-start",
        textAlign: align,
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 24, height: 4, background: palette.accent }} />
        <span
          style={{
            color: palette.accentSoft,
            fontSize: Math.max(16, Math.round(TYPE.keyLabel * (scale > 1.1 ? 1.1 : 1))),
            fontWeight: 800,
            letterSpacing: 1.4,
          }}
        >
          {keyData.label}
        </span>
      </div>
      <div
        style={{
          fontSize: valueSize,
          fontWeight: 900,
          lineHeight: 1.05,
          letterSpacing: -1,
          color: STUDIO2.textStrong,
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
        }}
      >
        {displayValue}
      </div>
      {keyData.note ? (
        <div style={{ color: STUDIO2.textSoft, fontSize: Math.max(16, TYPE.keyNote), fontWeight: 600 }}>
          {keyData.note}
        </div>
      ) : null}
    </div>
  );
};

const EditorialPoints: React.FC<{
  points: string[];
  palette: StudioMoodPalette;
  animFrame: number;
  fps: number;
  storyProgress: number;
  isPortrait: boolean;
  compact?: boolean;
}> = ({ points, palette, animFrame, fps, storyProgress, isPortrait, compact = false }) => {
  const TYPE = useType();
  const list = (points || []).slice(0, 4);
  if (!list.length) return null;
  const activeIdx = Math.min(list.length - 1, Math.max(0, Math.floor(storyProgress * list.length)));
  const fontSize = isPortrait
    ? Math.min(TYPE.point + 2, 30)
    : compact
      ? Math.max(18, TYPE.point - 3)
      : TYPE.point;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: isPortrait ? 16 : compact ? 12 : 16 }}>
      {list.map((text, i) => {
        const start = f30(4 + i * 5, fps);
        const enter = ramp(animFrame, start, start + f30(10, fps), true);
        const focused = i === activeIdx;
        return (
          <div
            key={i}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 14,
              padding: focused ? "10px 14px" : "6px 14px",
              background: focused ? palette.surfaceWash : "transparent",
              borderLeft: `4px solid ${focused ? palette.accent : STUDIO2.lineStrong}`,
              opacity: enter,
              transform: `translateX(${(1 - enter) * 16}px)`,
            }}
          >
            <span
              style={{
                color: focused ? palette.accent : STUDIO2.textMuted,
                fontSize: Math.max(16, fontSize - 4),
                fontWeight: 900,
                lineHeight: 1.5,
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              {String(i + 1).padStart(2, "0")}
            </span>
            <span
              style={{
                color: focused ? STUDIO2.textStrong : STUDIO2.textSoft,
                fontSize,
                fontWeight: focused ? 700 : 500,
                lineHeight: 1.45,
              }}
            >
              {text}
            </span>
          </div>
        );
      })}
    </div>
  );
};

const StoryImagePanel: React.FC<{
  image: string;
  palette: StudioMoodPalette;
  progress: number;
  aiLabel: boolean;
  height?: number | string;
  flex?: number;
}> = ({ image, palette, progress, aiLabel, height, flex }) => {
  const scale = 1.02 + 0.08 * Math.max(0, Math.min(1, progress));
  return (
    <div
      style={{
        position: "relative",
        flex,
        height,
        minHeight: 0,
        overflow: "hidden",
        borderTop: `5px solid ${palette.accent}`,
        background: STUDIO2.bgDeep,
      }}
    >
      <Img
        src={staticFile(image)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `scale(${scale})`,
          willChange: "transform",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(180deg, rgba(10, 24, 46, 0.04) 45%, rgba(10, 24, 46, 0.65) 100%)",
        }}
      />
      {aiLabel ? (
        <div
          style={{
            position: "absolute",
            right: 14,
            bottom: 12,
            padding: "4px 12px",
            background: "rgba(9, 22, 42, 0.78)",
            borderLeft: `3px solid ${palette.accent}`,
            color: STUDIO2.textSoft,
            fontSize: 16,
            fontWeight: 600,
          }}
        >
          AI 生成示意图
        </div>
      ) : null}
    </div>
  );
};

export const StoryStage2: React.FC<{
  story: BriefStory;
  layoutKind: StoryLayoutKind;
  newsIndex: number;
  newsCount: number;
  palette: StudioMoodPalette;
  localFrame: number;
  storyLen: number;
  pace: number;
  fps: number;
  metrics: CanvasMetrics;
  image?: string;
  aiLabel: boolean;
  stageOpacity: number;
  stageTranslateY: number;
}> = ({
  story,
  layoutKind,
  newsIndex,
  newsCount,
  palette,
  localFrame,
  storyLen,
  pace,
  fps,
  metrics,
  image,
  aiLabel,
  stageOpacity,
  stageTranslateY,
}) => {
  const { isPortrait, sidePadding, stageTop, stageBottom } = metrics;
  const hasChart = Boolean(story.chart);
  const storyProgress = Math.max(0, Math.min(1, localFrame / Math.max(1, storyLen)));

  // 页内二段切换（Story Beats）：有插图且正文较长（≥7.5秒）且主版式含图表时，
  // 前 ~32%（上限 6 秒）先展示「大图 + 标题 + 滚动关键数字」，随后切入「图表 + 要点」，避免 60 秒静止且不丢图表。
  const enableTwoBeat = Boolean(image && hasChart && layoutKind !== "split-visual" && storyLen >= Math.round(fps * 7.5));
  const beat1Len = enableTwoBeat ? Math.min(Math.round(fps * 6), Math.round(storyLen * 0.32)) : 0;
  const inBeat1 = enableTwoBeat && localFrame < beat1Len;
  const beat2Frame = enableTwoBeat ? Math.max(0, localFrame - beat1Len) : localFrame;
  const beat2AnimFrame = beat2Frame / Math.max(0.5, pace);
  const beat2Progress = enableTwoBeat
    ? Math.max(0, Math.min(1, beat2Frame / Math.max(1, storyLen - beat1Len)))
    : storyProgress;
  const beat2Enter = enableTwoBeat ? ramp(beat2Frame, 0, f30(10, fps), true) : 1;

  const animFrame = localFrame / Math.max(0.5, pace);

  const stageStyle: React.CSSProperties = {
    position: "absolute",
    top: stageTop,
    left: sidePadding + (isPortrait ? 0 : 12),
    right: sidePadding,
    bottom: stageBottom,
    opacity: stageOpacity * (inBeat1 ? 1 - ramp(localFrame, beat1Len - f30(6, fps), beat1Len) : beat2Enter),
    transform: `translateY(${stageTranslateY + (inBeat1 ? 0 : (1 - beat2Enter) * 18)}px)`,
    display: "flex",
    flexDirection: isPortrait ? "column" : "row",
    gap: isPortrait ? 28 : 44,
    alignItems: "stretch",
  };

  // —— 阶段一：有图新闻的视觉导语拍（Visual Lead Beat） ——
  if (inBeat1 && image) {
    const beat1Progress = localFrame / Math.max(1, beat1Len);
    if (isPortrait) {
      return (
        <div style={stageStyle}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait />
          <StoryImagePanel image={image} palette={palette} progress={beat1Progress} aiLabel={aiLabel} flex={1} />
          <div style={{ padding: "20px 24px", background: palette.surfaceWash, borderLeft: `8px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={animFrame} fps={fps} scale={1.18} />
          </div>
        </div>
      );
    }
    return (
      <div style={stageStyle}>
        <div style={{ flex: 0.92, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 24 }}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait={false} />
          <div style={{ padding: "24px 28px", background: palette.surfaceWash, borderLeft: `8px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={animFrame} fps={fps} scale={1.26} />
          </div>
        </div>
        <StoryImagePanel image={image} palette={palette} progress={beat1Progress} aiLabel={aiLabel} flex={1.15} />
      </div>
    );
  }

  // —— 版式 1：quote-focus（人物 / 纪念 / 引言版） ——
  if (layoutKind === "quote-focus") {
    const quoteText =
      (story.chart && story.chart.type === "stats" && story.chart.quote) ||
      story.subheadline ||
      (story.points && story.points[0]) ||
      "";
    const chartWithoutDupQuote =
      story.chart && story.chart.type === "stats" ? { ...story.chart, quote: undefined } : story.chart;

    if (isPortrait) {
      return (
        <div style={stageStyle}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait />
          {quoteText ? (
            <div style={{ padding: "26px 28px", background: palette.surfaceWash, borderLeft: `8px solid ${palette.accent}` }}>
              <div style={{ color: palette.accent, fontSize: 52, fontWeight: 900, lineHeight: 0.8 }}>“</div>
              <div style={{ color: STUDIO2.textStrong, fontSize: 34, fontWeight: 700, lineHeight: 1.48, marginTop: 8 }}>
                {quoteText}
              </div>
            </div>
          ) : null}
          <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={1.15} />
          {chartWithoutDupQuote ? (
            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <BriefChartView chart={chartWithoutDupQuote} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
            </div>
          ) : (
            <EditorialPoints points={story.points || []} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait />
          )}
        </div>
      );
    }

    return (
      <div style={stageStyle}>
        <div style={{ flex: 1.12, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 22 }}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait={false} />
          {quoteText ? (
            <div style={{ padding: "26px 32px", background: palette.surfaceWash, borderLeft: `8px solid ${palette.accent}` }}>
              <div style={{ color: palette.accent, fontSize: 56, fontWeight: 900, lineHeight: 0.75 }}>“</div>
              <div style={{ color: STUDIO2.textStrong, fontSize: 34, fontWeight: 700, lineHeight: 1.5, marginTop: 8 }}>
                {quoteText}
              </div>
            </div>
          ) : null}
          <EditorialPoints points={(story.points || []).slice(0, 3)} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait={false} compact />
        </div>
        <div style={{ width: 2, background: STUDIO2.line }} />
        <div style={{ flex: 0.88, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 22 }}>
          <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={1.18} />
          <div style={{ height: 2, background: STUDIO2.line }} />
          {chartWithoutDupQuote ? (
            <BriefChartView chart={chartWithoutDupQuote} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
          ) : null}
        </div>
      </div>
    );
  }

  // —— 版式 2：split-visual（半屏插图慢推 + 去框信息区） ——
  if (layoutKind === "split-visual" && image) {
    if (isPortrait) {
      return (
        <div style={stageStyle}>
          <StoryImagePanel image={image} palette={palette} progress={storyProgress} aiLabel={aiLabel} height={500} />
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", background: palette.surfaceWash, borderLeft: `6px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={animFrame} fps={fps} scale={1.06} />
          </div>
          {hasChart ? (
            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <BriefChartView chart={story.chart} palette={palette} localFrame={animFrame} fps={fps} keyValue={story.keyData.value} />
            </div>
          ) : (
            <EditorialPoints points={story.points || []} palette={palette} animFrame={animFrame} fps={fps} storyProgress={storyProgress} isPortrait />
          )}
        </div>
      );
    }

    return (
      <div style={stageStyle}>
        <div style={{ flex: 0.96, minWidth: 0, display: "flex", flexDirection: "column", gap: 20 }}>
          <StoryImagePanel image={image} palette={palette} progress={storyProgress} aiLabel={aiLabel} flex={1} />
          <div style={{ padding: "18px 24px", background: palette.surfaceWash, borderLeft: `8px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={animFrame} fps={fps} scale={1.1} />
          </div>
        </div>
        <div style={{ flex: 1.08, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 20 }}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait={false} />
          {hasChart ? (
            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <BriefChartView chart={story.chart} palette={palette} localFrame={animFrame} fps={fps} keyValue={story.keyData.value} />
            </div>
          ) : (
            <EditorialPoints points={story.points || []} palette={palette} animFrame={animFrame} fps={fps} storyProgress={storyProgress} isPortrait={false} />
          )}
        </div>
      </div>
    );
  }

  // —— 版式 3：chart-wide（宽幅图表铺满版：图表占 60% 宽无外框，左栏精简标题 + 数字 + 要点） ——
  if (layoutKind === "chart-wide" && hasChart) {
    if (isPortrait) {
      return (
        <div style={stageStyle}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait />
          <div style={{ padding: "16px 20px", background: palette.surfaceWash, borderLeft: `6px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={1.06} />
          </div>
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", paddingTop: 6, borderTop: `2px solid ${STUDIO2.line}` }}>
            <BriefChartView chart={story.chart} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
          </div>
          <EditorialPoints points={(story.points || []).slice(0, 3)} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait compact />
        </div>
      );
    }

    return (
      <div style={stageStyle}>
        <div style={{ flex: 0.78, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 18 }}>
          <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait={false} compact />
          <div style={{ padding: "14px 18px", background: palette.surfaceWash, borderLeft: `6px solid ${palette.accent}` }}>
            <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={0.96} />
          </div>
          <EditorialPoints points={story.points || []} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait={false} compact />
        </div>
        <div style={{ width: 2, background: STUDIO2.line }} />
        <div style={{ flex: 1.24, minWidth: 0, display: "flex", flexDirection: "column", paddingLeft: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 14, borderBottom: `3px solid ${palette.accent}`, marginBottom: 14 }}>
            <span style={{ color: palette.accentSoft, fontSize: 19, fontWeight: 800, letterSpacing: 2 }}>DATA FOCUS · 核心数据可视化</span>
            <span style={{ color: STUDIO2.textMuted, fontSize: 17, fontWeight: 700 }}>{story.tag}</span>
          </div>
          <BriefChartView chart={story.chart} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
        </div>
      </div>
    );
  }

  // —— 版式 4：hero-number（大数字主导版：滚动巨型关键数字占视觉重心，搭配开放画布图表与高亮要点） ——
  if (isPortrait) {
    return (
      <div style={stageStyle}>
        <div style={{ padding: "24px 26px", background: palette.surfaceWash, borderLeft: `10px solid ${palette.accent}` }}>
          <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={1.34} />
        </div>
        <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait />
        {hasChart ? (
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", paddingTop: 10, borderTop: `2px solid ${STUDIO2.line}` }}>
            <BriefChartView chart={story.chart} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
          </div>
        ) : null}
        <EditorialPoints points={story.points || []} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait />
      </div>
    );
  }

  return (
    <div style={stageStyle}>
      <div style={{ flex: 1.06, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 22 }}>
        <HeadlineBlock story={story} newsIndex={newsIndex} newsCount={newsCount} palette={palette} isPortrait={false} />
        <EditorialPoints points={story.points || []} palette={palette} animFrame={beat2AnimFrame} fps={fps} storyProgress={beat2Progress} isPortrait={false} />
      </div>
      <div style={{ width: 2, background: STUDIO2.line }} />
      <div style={{ flex: 0.96, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: hasChart ? "space-between" : "center", gap: 22 }}>
        <div style={{ padding: hasChart ? "20px 24px" : "34px 32px", background: palette.surfaceWash, borderLeft: `10px solid ${palette.accent}` }}>
          <RollingHeroNumber keyData={story.keyData} palette={palette} animFrame={beat2AnimFrame} fps={fps} scale={hasChart ? 1.24 : 1.5} />
        </div>
        {hasChart ? (
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <BriefChartView chart={story.chart} palette={palette} localFrame={beat2AnimFrame} fps={fps} keyValue={story.keyData.value} />
          </div>
        ) : null}
      </div>
    </div>
  );
};

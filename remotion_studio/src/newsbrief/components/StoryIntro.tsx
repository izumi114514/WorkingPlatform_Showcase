// 新闻过场页：每条新闻正文之前先停一下，上面是序号 + 标题，下面是这条新闻的插图（没有插图时只放序号和标题，居中放大）。
// 标题那句读完就切正文（时长由 layout.ts 按字幕算好），工作台「默认设置」里可关掉过场或插图。
import React from "react";
import { Img, interpolate, spring, staticFile } from "remotion";
import { BASE, LAYOUT, MoodPalette, f30 } from "../theme";
import { useType } from "../typography";
import { ramp } from "../motion";
import type { BriefStory } from "../types";

const STAGE_H = LAYOUT.height - LAYOUT.stageTop - LAYOUT.stageBottom;

export const StoryIntro: React.FC<{
  story: BriefStory;
  newsIndex: number;
  palette: MoodPalette;
  frame: number; // 过场页内的第几帧
  length: number; // 过场页总帧数
  fps: number;
  image?: string; // 已放进渲染目录的插图路径；不放插图时为空
  aiLabel: boolean;
}> = ({ story, newsIndex, palette, frame, length, fps, image, aiLabel }) => {
  const TYPE = useType();
  const number = String(newsIndex).padStart(2, "0");
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 140 } });
  const exitLen = Math.max(1, Math.min(f30(10, fps), Math.floor(length / 4)));
  const exit = ramp(frame, length - exitLen, length);
  const titleIn = ramp(frame, f30(4, fps), f30(14, fps), true);
  const imageIn = ramp(frame, f30(8, fps), f30(22, fps), true);
  const headlineLines = String(story.headline || "").split("\n").filter(Boolean);

  const wrapper: React.CSSProperties = {
    position: "absolute",
    top: LAYOUT.stageTop,
    left: LAYOUT.sidePadding,
    right: LAYOUT.sidePadding,
    height: STAGE_H,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 26,
    opacity: 1 - exit,
    transform: `scale(${1 + exit * 0.03})`,
  };

  const numberBlock = (size: number) => (
    <div
      style={{
        fontSize: size,
        fontWeight: 900,
        lineHeight: 1,
        color: palette.accent,
        letterSpacing: -2,
        opacity: ramp(frame, 0, f30(8, fps)),
        transform: `scale(${interpolate(pop, [0, 1], [0.6, 1])})`,
        textShadow: `0 0 40px ${palette.glow}`,
      }}
    >
      {number}
    </div>
  );

  const tagLine = (
    <div style={{ color: palette.accentSoft, fontSize: TYPE.badge, fontWeight: 700, letterSpacing: 2 }}>
      NEWS {number} · {story.tag}
    </div>
  );

  if (!image) {
    // 没有插图：序号和标题居中放大
    return (
      <div style={wrapper}>
        {numberBlock(Math.round(TYPE.openingTitle * 1.4))}
        <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 24}px)`, display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
          {tagLine}
          <div style={{ fontSize: TYPE.headline + 12, fontWeight: 900, lineHeight: 1.25, color: BASE.textStrong, textAlign: "center", whiteSpace: "pre-line", textShadow: "0 4px 20px rgba(0,0,0,0.45)" }}>
            {headlineLines.join("\n")}
          </div>
        </div>
      </div>
    );
  }

  // 有插图：上面序号 + 两行标题，下面 16:9 插图卡片缓慢推近
  const titleH = Math.round(Math.max(headlineLines.length, 1) * TYPE.headline * 1.22);
  const imageH = Math.max(240, STAGE_H - titleH - 26 - 8);
  const imageW = Math.round((imageH * 16) / 9);
  return (
    <div style={wrapper}>
      <div style={{ display: "flex", alignItems: "center", gap: 28, maxWidth: LAYOUT.width - LAYOUT.sidePadding * 2 }}>
        {numberBlock(Math.round(TYPE.headline * 2.1))}
        <div style={{ width: 4, alignSelf: "stretch", background: palette.accent, borderRadius: 2, opacity: titleIn }} />
        <div style={{ opacity: titleIn, transform: `translateX(${(1 - titleIn) * 30}px)`, minWidth: 0 }}>
          <div style={{ fontSize: TYPE.headline, fontWeight: 900, lineHeight: 1.22, color: BASE.textStrong, whiteSpace: "pre-line", textShadow: "0 4px 20px rgba(0,0,0,0.45)" }}>
            {headlineLines.join("\n")}
          </div>
        </div>
      </div>
      <div
        style={{
          position: "relative",
          width: imageW,
          maxWidth: "100%",
          height: imageH,
          borderRadius: 22,
          overflow: "hidden",
          border: `2px solid ${palette.badgeBorder}`,
          boxShadow: `0 24px 60px rgba(0,0,0,0.5), 0 0 50px ${palette.glow}`,
          opacity: imageIn,
          transform: `translateY(${(1 - imageIn) * 28}px)`,
          background: BASE.panelBg,
        }}
      >
        <Img
          src={staticFile(image)}
          style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${1.02 + 0.06 * (frame / Math.max(1, length))})` }}
        />
        {aiLabel ? (
          <div style={{ position: "absolute", right: 14, bottom: 12, padding: "4px 12px", borderRadius: 8, background: "rgba(7,13,26,0.72)", color: BASE.textSoft, fontSize: 16, fontWeight: 600 }}>
            AI 生成示意图
          </div>
        ) : null}
      </div>
    </div>
  );
};

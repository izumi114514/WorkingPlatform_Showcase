// 左栏：「NEWS 03 / 10」编号牌 + 分类 + 两行大标题 + 左侧色条副标题 + 3 条依次滑入的要点。
import React from "react";
import { BASE, LAYOUT, MoodPalette } from "../theme";
import { useType } from "../typography";
import { pointMotion } from "../motion";
import type { BriefStory } from "../types";

export const StoryColumn: React.FC<{
  story: BriefStory;
  newsIndex: number;
  newsCount: number;
  palette: MoodPalette;
  localFrame: number;
  fps: number;
}> = ({ story, newsIndex, newsCount, palette, localFrame, fps }) => {
  const TYPE = useType();
  const points = (story.points || []).slice(0, 4);
  // 标题超过两行或单行太长时略微缩小字号，保证不挤掉要点
  const headlineLines = String(story.headline || "").split("\n");
  const longest = Math.max(...headlineLines.map((l) => l.length));
  const headlineSize = headlineLines.length > 2 || longest > 17 ? TYPE.headline - 8 : TYPE.headline;

  return (
    <div style={{ flex: LAYOUT.leftFlex, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <div style={{ background: palette.accent, color: BASE.bg, fontWeight: 900, fontSize: TYPE.badge, padding: "6px 18px", borderRadius: 8, letterSpacing: 1, whiteSpace: "nowrap" }}>
          NEWS {String(newsIndex).padStart(2, "0")} / {String(newsCount).padStart(2, "0")}
          {story.part ? ` · ${story.part}` : ""}
        </div>
        <div style={{ color: palette.accentSoft, fontSize: TYPE.badge, fontWeight: 700, whiteSpace: "nowrap" }}>{story.tag}</div>
        <div style={{ flex: 1, height: 2, background: `linear-gradient(90deg, ${palette.accent}99, transparent)` }} />
      </div>

      <div style={{ fontSize: headlineSize, fontWeight: 900, lineHeight: 1.24, letterSpacing: -0.5, color: BASE.textStrong, whiteSpace: "pre-line", textShadow: "0 4px 20px rgba(0,0,0,0.45)" }}>
        {story.headline}
      </div>

      {story.subheadline ? (
        <div style={{ fontSize: TYPE.subheadline, lineHeight: 1.48, color: BASE.textSoft, fontWeight: 500, borderLeft: `4px solid ${palette.accent}`, paddingLeft: 18 }}>
          {story.subheadline}
        </div>
      ) : null}

      {points.length ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 6 }}>
          {points.map((point, idx) => {
            const m = pointMotion(localFrame, fps, idx);
            return (
              <div
                key={idx}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  background: BASE.rowBg,
                  border: `1px solid ${BASE.line}`,
                  borderRadius: LAYOUT.rowRadius,
                  padding: "15px 20px",
                  opacity: m.opacity,
                  transform: `translateX(${m.translateX}px)`,
                }}
              >
                <div style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: palette.accent, flexShrink: 0 }} />
                <span style={{ fontSize: TYPE.point, color: BASE.text, fontWeight: 600, lineHeight: 1.38 }}>{point}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

// 右栏：上面是本段最重要的一个数字（标签 / 大数字 / 说明），中间是图表并撑满剩余空间，底部是本段播放进度。
import React from "react";
import { BASE, LAYOUT, MoodPalette } from "../theme";
import { useType } from "../typography";
import { BriefChartView } from "../charts";
import type { BriefStory } from "../types";

export const KeyDataPanel: React.FC<{
  story: BriefStory;
  palette: MoodPalette;
  localFrame: number;
  fps: number;
  progress: number; // 0～1，本段已播放比例
}> = ({ story, palette, localFrame, fps, progress }) => {
  const TYPE = useType();
  const key = story.keyData || { label: "", value: "" };
  const hasChart = Boolean(story.chart);
  return (
    <div
      style={{
        flex: LAYOUT.rightFlex,
        minWidth: 0,
        background: BASE.panelBg,
        border: `1px solid ${palette.badgeBorder}`,
        borderRadius: LAYOUT.panelRadius,
        padding: LAYOUT.panelPadding,
        display: "flex",
        flexDirection: "column",
        boxShadow: "0 24px 60px rgba(0, 0, 0, 0.45)",
      }}
    >
      <div style={{ flexShrink: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: TYPE.keyLabel, color: BASE.textMuted, fontWeight: 700 }}>{key.label}</span>
          <span style={{ fontSize: 14, color: palette.accentSoft, background: palette.badgeBg, padding: "4px 12px", borderRadius: 999, fontWeight: 700 }}>KEY DATA</span>
        </div>
        <div style={{ fontSize: hasChart ? TYPE.keyValue : TYPE.keyValue + 24, fontWeight: 900, color: BASE.textStrong, marginTop: 8, letterSpacing: -1, lineHeight: 1.1 }}>
          {key.value}
        </div>
        {key.note ? <div style={{ fontSize: TYPE.keyNote, fontWeight: 700, color: palette.accentSoft, marginTop: 8 }}>{key.note}</div> : null}
        <div style={{ height: 1, background: "rgba(148, 163, 184, 0.2)", marginTop: 20 }} />
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", paddingTop: 16 }}>
        <BriefChartView chart={story.chart} palette={palette} localFrame={localFrame} fps={fps} keyValue={key.value} />
      </div>

      <div style={{ flexShrink: 0, marginTop: 12, height: 4, background: BASE.track, borderRadius: 99, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.min(100, progress * 100)}%`, background: palette.accent }} />
      </div>
    </div>
  );
};

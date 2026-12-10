// 片尾：「节目名 · 播报完毕」+ 两列回顾格子（每条新闻一句短标题，依次浮现）+ 感谢语。
import React from "react";
import { BASE, MoodPalette } from "../theme";
import { useType } from "../typography";
import { ramp } from "../motion";

export const ClosingScene: React.FC<{
  frame: number; // 从片尾开始计的帧
  kicker: string;
  programName: string;
  recap: { text: string; color: string }[];
  closingNote: string;
  palette: MoodPalette;
}> = ({ frame, kicker, programName, recap, closingNote, palette }) => {
  const TYPE = useType();
  const columns = recap.length > 5 ? 2 : 1;
  return (
    <div
      style={{
        position: "absolute",
        top: 100,
        left: 88,
        right: 88,
        bottom: 150, // 底部留给结尾语的字幕条
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        gap: 30,
        opacity: ramp(frame, 0, 16),
      }}
    >
      <div style={{ textAlign: "center" }}>
        <div style={{ color: palette.accent, fontSize: 20, fontWeight: 800, letterSpacing: 4 }}>{kicker}</div>
        <div style={{ color: BASE.textStrong, fontSize: TYPE.closingTitle, fontWeight: 900, marginTop: 12 }}>{programName} · 播报完毕</div>
        <div style={{ color: BASE.textMuted, fontSize: 24, marginTop: 10 }}>本期 {recap.length} 条要闻回顾</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 14, width: "100%", maxWidth: columns === 2 ? 1360 : 760 }}>
        {recap.map((item, i) => (
          <div
            key={i}
            style={{
              background: "rgba(15, 23, 42, 0.78)",
              border: `1px solid ${BASE.line}`,
              borderLeft: `4px solid ${item.color}`,
              borderRadius: 12,
              padding: "14px 22px",
              fontSize: 21,
              fontWeight: 700,
              color: "#E2E8F0",
              opacity: ramp(frame, 8 + i * 3, 16 + i * 3),
              transform: `translateY(${(1 - ramp(frame, 8 + i * 3, 18 + i * 3, true)) * 12}px)`,
            }}
          >
            <span style={{ color: item.color, marginRight: 12, fontWeight: 900 }}>{String(i + 1).padStart(2, "0")}</span>
            {item.text}
          </div>
        ))}
      </div>
      <div style={{ color: palette.accentSoft, fontSize: 24, fontWeight: 700, letterSpacing: 2, opacity: ramp(frame, 30, 42) }}>{closingNote}</div>
    </div>
  );
};

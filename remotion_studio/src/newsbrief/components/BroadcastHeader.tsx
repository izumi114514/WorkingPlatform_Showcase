// 顶栏：左边节目名和日期；中间 01～N 的新闻进度格（当前条加宽高亮，播过的变灰）；右边当前板块标签。
import React from "react";
import { BASE, LAYOUT, MoodPalette } from "../theme";

export const BroadcastHeader: React.FC<{
  programName: string;
  date: string;
  newsCount: number;
  activeNews: number; // 0 = 开场，newsCount+1 = 片尾
  tag: string;
  palette: MoodPalette;
}> = ({ programName, date, newsCount, activeNews, tag, palette }) => {
  // 新闻超过 12 条时格子缩窄，避免挤出屏幕
  const cell = newsCount > 12 ? 26 : 34;
  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: LAYOUT.headerHeight,
        padding: `0 ${LAYOUT.sidePadding}px`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        background: "rgba(7, 13, 26, 0.82)",
        borderBottom: `1px solid ${BASE.line}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16, minWidth: 380 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            background: palette.badgeBg,
            border: `1px solid ${palette.badgeBorder}`,
            padding: "8px 18px",
            borderRadius: 999,
          }}
        >
          <div style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: palette.accent, boxShadow: `0 0 12px ${palette.accent}` }} />
          <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1.5, color: BASE.textStrong }}>{programName}</span>
        </div>
        <span style={{ fontSize: 18, color: BASE.textMuted, fontWeight: 600 }}>{date}</span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {Array.from({ length: newsCount }, (_, i) => {
          const num = i + 1;
          const isActive = activeNews === num;
          const isDone = activeNews > num;
          return (
            <div
              key={num}
              style={{
                width: isActive ? cell + 20 : cell,
                height: 30,
                borderRadius: 8,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 14,
                fontWeight: 800,
                background: isActive ? palette.accent : isDone ? "rgba(148, 163, 184, 0.24)" : "rgba(255, 255, 255, 0.06)",
                color: isActive ? BASE.bg : isDone ? "#E2E8F0" : BASE.textFaint,
                border: isActive ? "none" : "1px solid rgba(255,255,255,0.08)",
              }}
            >
              {String(num).padStart(2, "0")}
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", minWidth: 380 }}>
        {tag ? (
          <span
            style={{
              fontSize: 20,
              color: palette.accentSoft,
              fontWeight: 700,
              letterSpacing: 0.8,
              padding: "8px 18px",
              borderRadius: 10,
              background: palette.badgeBg,
              border: `1px solid ${palette.badgeBorder}`,
            }}
          >
            {tag}
          </span>
        ) : null}
      </div>
    </div>
  );
};

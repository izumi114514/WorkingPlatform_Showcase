// 新闻简讯 2.0 · 精简演播室顶栏：横屏单行利落、竖屏双行紧凑，去边框改实体色标
import React from "react";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const BroadcastHeader2: React.FC<{
  programName: string;
  date: string;
  newsCount: number;
  activeNews: number; // 0 = 开场，1..N = 第几条，N+1 = 片尾
  tag: string;
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
}> = ({ programName, date, newsCount, activeNews, tag, palette, metrics }) => {
  const { isPortrait, sidePadding, headerHeight } = metrics;
  const shown = Math.min(newsCount, 12);

  const pills = (
    <div style={{ display: "flex", alignItems: "center", gap: isPortrait ? 6 : 7 }}>
      {Array.from({ length: shown }, (_, i) => {
        const n = i + 1;
        const active = n === activeNews;
        const done = activeNews > n;
        return (
          <div
            key={n}
            style={{
              width: active ? (isPortrait ? 38 : 42) : isPortrait ? 18 : 22,
              height: isPortrait ? 8 : 9,
              borderRadius: 2,
              background: active ? palette.accent : done ? "rgba(255,255,255,0.52)" : "rgba(255,255,255,0.18)",
            }}
          />
        );
      })}
    </div>
  );

  if (isPortrait) {
    return (
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 0,
          right: 0,
          height: headerHeight - 10,
          padding: `14px ${sidePadding}px 12px`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: STUDIO2.headerBg,
          borderBottom: `1px solid ${STUDIO2.line}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span
              style={{
                background: palette.band,
                color: palette.inkOnBand,
                fontSize: 24,
                fontWeight: 900,
                letterSpacing: 1.5,
                padding: "5px 14px",
              }}
            >
              {programName}
            </span>
            <span style={{ color: STUDIO2.textMuted, fontSize: 22, fontWeight: 600 }}>{date}</span>
          </div>
          <div
            style={{
              color: palette.accentSoft,
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: 1,
              whiteSpace: "nowrap",
            }}
          >
            {activeNews >= 1 && activeNews <= newsCount
              ? `${String(activeNews).padStart(2, "0")}/${String(newsCount).padStart(2, "0")} · ${tag}`
              : tag}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>{pills}</div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 10,
        right: 0,
        height: headerHeight,
        padding: `0 ${sidePadding}px 0 ${sidePadding - 10}px`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        background: STUDIO2.headerBg,
        borderBottom: `1px solid ${STUDIO2.line}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <div
          style={{
            background: palette.band,
            color: palette.inkOnBand,
            fontSize: 24,
            fontWeight: 900,
            letterSpacing: 2,
            padding: "6px 18px",
          }}
        >
          {programName}
        </div>
        <div style={{ width: 2, height: 22, background: STUDIO2.lineStrong }} />
        <div style={{ color: STUDIO2.textSoft, fontSize: 20, fontWeight: 600, letterSpacing: 1 }}>{date}</div>
      </div>

      {pills}

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 8, height: 8, background: palette.accent }} />
        <span style={{ color: STUDIO2.textStrong, fontSize: 21, fontWeight: 800, letterSpacing: 1.5 }}>{tag}</span>
      </div>
    </div>
  );
};

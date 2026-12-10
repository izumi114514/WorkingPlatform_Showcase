// 开场：英文副名和日期 → 大标题弹入 → 主色横线展开 → 今天各条新闻的分类标签依次亮起。
import React from "react";
import { spring } from "remotion";
import { BASE, MOTION, MoodPalette } from "../theme";
import { useType } from "../typography";
import { ramp } from "../motion";

// 将开场标签按数量均匀拆排，避免 flex-wrap 出现「上多下少」（如 8+2）的孤儿行：
// 1~5 条单排；6~12 条均分两排（如 10 条为 5+5、9 条为 5+4、8 条为 4+4）；超过 12 条按每排最多 6 条均分。
export function splitOpeningTopicRows<T>(items: T[]): { item: T; index: number }[][] {
  const n = items.length;
  if (n === 0) return [];
  const rowCount = n <= 5 ? 1 : n <= 12 ? 2 : Math.ceil(n / 6);
  const base = Math.floor(n / rowCount);
  const extra = n % rowCount;
  const rows: { item: T; index: number }[][] = [];
  let cursor = 0;
  for (let r = 0; r < rowCount; r++) {
    const size = base + (r < extra ? 1 : 0);
    rows.push(items.slice(cursor, cursor + size).map((item, offset) => ({ item, index: cursor + offset })));
    cursor += size;
  }
  return rows;
}

export const OpeningScene: React.FC<{
  frame: number;
  fps: number;
  kicker: string;
  title: string;
  note?: string;
  topics: { tag: string; color: string }[];
  palette: MoodPalette;
  exitOpacity: number;
}> = ({ frame, fps, kicker, title, note, topics, palette, exitOpacity }) => {
  const TYPE = useType();
  const s = spring({ frame, fps, config: MOTION.enterSpring });
  const lineW = ramp(frame, 8, 28, true) * 520;
  const topicRows = splitOpeningTopicRows(topics);
  return (
    <div
      style={{
        position: "absolute",
        top: 84,
        left: 120,
        right: 120,
        bottom: 60,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 28,
        opacity: exitOpacity,
      }}
    >
      <div style={{ color: palette.accent, fontSize: 22, fontWeight: 900, letterSpacing: 5, opacity: ramp(frame, 0, 10) }}>{kicker}</div>
      <div
        style={{
          color: BASE.textStrong,
          fontSize: TYPE.openingTitle,
          fontWeight: 900,
          letterSpacing: 2,
          textAlign: "center",
          lineHeight: 1.2,
          opacity: s,
          transform: `translateY(${(1 - s) * 40}px)`,
          textShadow: "0 6px 30px rgba(0,0,0,0.5)",
        }}
      >
        {title}
      </div>
      <div style={{ width: lineW, height: 6, borderRadius: 99, background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})` }} />
      {note ? <div style={{ color: BASE.textSoft, fontSize: 26, fontWeight: 500, opacity: ramp(frame, 14, 26) }}>{note}</div> : null}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
          maxWidth: 1400,
          marginTop: 10,
        }}
      >
        {topicRows.map((row, rowIndex) => (
          <div
            key={rowIndex}
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: 12,
            }}
          >
            {row.map(({ item: t, index: i }) => {
              const start = 18 + i * 3;
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 18px",
                    borderRadius: 999,
                    background: "rgba(15, 23, 42, 0.78)",
                    border: `1px solid ${BASE.lineStrong}`,
                    color: BASE.text,
                    fontSize: 20,
                    fontWeight: 650,
                    whiteSpace: "nowrap",
                    opacity: ramp(frame, start, start + 8),
                    transform: `scale(${0.9 + 0.1 * ramp(frame, start, start + 8, true)})`,
                  }}
                >
                  <span style={{ color: t.color, fontWeight: 900 }}>{String(i + 1).padStart(2, "0")}</span>
                  {t.tag}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};

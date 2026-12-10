// 图表共用的小零件：小数字格子、提示条。几种图表的底部都会用到。
import React from "react";
import { BASE, MoodPalette } from "../theme";
import { useChartFont } from "../typography";
import { ramp } from "../motion";

export interface ChartBaseProps {
  palette: MoodPalette;
  localFrame: number;
  fps: number;
  keyValue: string; // 右栏关键数字，用来去重：图表里不再重复显示同一个数
}

// 去掉和关键数字一模一样的条目，避免同一个数在右栏出现两次
export const withoutKeyValue = <T,>(items: T[], keyValue: string, pick: (item: T) => string) => {
  const norm = (v: string) => String(v || "").replace(/\s+/g, "");
  const rest = items.filter((item) => norm(pick(item)) !== norm(keyValue));
  return rest.length ? rest : items;
};

export const StatRow: React.FC<{
  stats: { label: string; value: string }[];
  palette: MoodPalette;
  localFrame: number;
  delay: number;
}> = ({ stats, palette, localFrame, delay }) => {
  const F = useChartFont();
  if (!stats.length) return null;
  return (
    <div style={{ display: "flex", gap: 14 }}>
      {stats.slice(0, 3).map((s, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            background: "rgba(255,255,255,0.04)",
            border: `1px solid ${palette.badgeBorder}`,
            borderRadius: 12,
            padding: "14px 18px",
            opacity: ramp(localFrame, delay + i * 4, delay + i * 4 + 10),
          }}
        >
          <div style={{ fontSize: F(15), color: BASE.textMuted, fontWeight: 600 }}>{s.label}</div>
          <div style={{ fontSize: F(28), color: BASE.textStrong, fontWeight: 800, marginTop: 4 }}>{s.value}</div>
        </div>
      ))}
    </div>
  );
};

export const Callout: React.FC<{
  label: string;
  value: string;
  direction?: "up" | "down";
  palette: MoodPalette;
  opacity: number;
}> = ({ label, value, direction, palette, opacity }) => {
  const F = useChartFont();
  return (
    <div
      style={{
        background: palette.badgeBg,
        border: `1px solid ${palette.badgeBorder}`,
        borderRadius: 14,
        padding: "16px 22px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        opacity,
      }}
    >
      <div>
        <div style={{ color: palette.accentSoft, fontSize: F(16), fontWeight: 600 }}>{label}</div>
        <div style={{ color: BASE.textStrong, fontSize: F(24), fontWeight: 800, marginTop: 2 }}>{value}</div>
      </div>
      {direction ? (
        <div style={{ color: direction === "up" ? "#10B981" : "#F43F5E", fontSize: F(30), fontWeight: 900 }}>
          {direction === "up" ? "▲" : "▼"}
        </div>
      ) : null}
    </div>
  );
};

export const Footnote: React.FC<{ text: string; palette: MoodPalette; opacity: number }> = ({ text, palette, opacity }) => {
  const F = useChartFont();
  return (
    <div
      style={{
        background: palette.badgeBg,
        border: `1px solid ${palette.badgeBorder}`,
        borderRadius: 12,
        padding: "14px 20px",
        color: palette.accentSoft,
        fontSize: F(18),
        fontWeight: 600,
        lineHeight: 1.45,
        opacity,
      }}
    >
      {text}
    </div>
  );
};

// 所有图表的外框：撑满右栏剩余高度，内容上下均匀分布，避免下半截空着
export const ChartFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      flex: 1,
      minHeight: 0,
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-evenly",
      gap: 18,
    }}
  >
    {children}
  </div>
);

// 底部进度条：贴着屏幕最下沿的细条，显示整期节目播到哪里，颜色随当前段情绪渐变。
import React from "react";
import { LAYOUT, MoodPalette } from "../theme";

export const ProgressTicker: React.FC<{ progress: number; palette: MoodPalette }> = ({ progress, palette }) => (
  <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: LAYOUT.tickerHeight, background: "rgba(255, 255, 255, 0.1)" }}>
    <div style={{ height: "100%", width: `${Math.max(0, Math.min(1, progress)) * 100}%`, background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})` }} />
  </div>
);

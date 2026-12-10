// 背景：深蓝底 + 缓慢平移的细网格 + 右上角跟随本段情绪变色的光晕。
import React from "react";
import { AbsoluteFill } from "remotion";
import { BASE, MOTION, MoodPalette } from "../theme";

export const Backdrop: React.FC<{ frame: number; palette: MoodPalette }> = ({ frame, palette }) => {
  const shift = (frame * MOTION.bgDriftPerFrame) % 80;
  return (
    <AbsoluteFill
      style={{
        backgroundImage: `
          radial-gradient(circle at 78% 36%, ${palette.glow} 0%, transparent 52%),
          radial-gradient(circle at 18% 72%, ${BASE.ambientBlue} 0%, transparent 50%),
          linear-gradient(${BASE.gridLine} 1px, transparent 1px),
          linear-gradient(90deg, ${BASE.gridLine} 1px, transparent 1px)
        `,
        backgroundSize: "100% 100%, 100% 100%, 80px 80px, 80px 80px",
        backgroundPosition: `0 0, 0 0, ${shift}px ${shift}px, ${shift}px ${shift}px`,
      }}
    />
  );
};

// 新闻简讯 2.0 · 明亮演播室背景：中蓝通透渐变 + 缓慢流动光带 + 边缘主题色条（无重阴影/模糊，GPU 渲染轻量）
import React from "react";
import { STUDIO2, type CanvasMetrics, type StudioMoodPalette } from "../theme2";

export const StudioBackdrop2: React.FC<{
  frame: number;
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
}> = ({ frame, palette, metrics }) => {
  const { designWidth, designHeight, isPortrait } = metrics;
  // 缓慢持续流动的斜向演播室光带，消除静态底图感
  const sweepX = ((frame * 0.65) % (designWidth + 600)) - 300;
  const gridShift = (frame * 0.35) % 88;

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
      {/* 通透演播室中蓝底色 */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: isPortrait
            ? `linear-gradient(175deg, ${STUDIO2.bgBright} 0%, ${STUDIO2.bgMid} 42%, ${STUDIO2.bgDeep} 100%)`
            : `linear-gradient(130deg, ${STUDIO2.bgBright} 0%, ${STUDIO2.bgMid} 48%, ${STUDIO2.bgDeep} 100%)`,
        }}
      />

      {/* 右上/底部柔和情绪光晕 */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: isPortrait
            ? `radial-gradient(ellipse 90% 42% at 88% 8%, ${palette.glow} 0%, transparent 65%), radial-gradient(ellipse 80% 36% at 12% 86%, rgba(56, 189, 248, 0.16) 0%, transparent 62%)`
            : `radial-gradient(ellipse 56% 62% at 86% 14%, ${palette.glow} 0%, transparent 66%), radial-gradient(ellipse 46% 52% at 10% 88%, rgba(56, 189, 248, 0.16) 0%, transparent 64%)`,
        }}
      />

      {/* 极轻演播室建筑斜纹光带（纯 transform，零模糊开销） */}
      <div
        style={{
          position: "absolute",
          top: -designHeight * 0.2,
          left: 0,
          width: isPortrait ? 280 : 420,
          height: designHeight * 1.45,
          background: "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.045) 50%, transparent 100%)",
          transform: `translate3d(${sweepX}px, 0, 0) skewX(-18deg)`,
          willChange: "transform",
        }}
      />

      {/* 极淡演播室基准网格 */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage:
            "linear-gradient(rgba(226, 238, 255, 0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(226, 238, 255, 0.04) 1px, transparent 1px)",
          backgroundSize: "88px 88px",
          backgroundPosition: `${gridShift}px ${gridShift * 0.5}px`,
        }}
      />

      {/* 左侧/顶部实体情绪色带（电视新闻频道色标，让情绪色有存在感） */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: isPortrait ? designWidth : 10,
          height: isPortrait ? 10 : designHeight,
          background: `linear-gradient(${isPortrait ? "90deg" : "180deg"}, ${palette.accent} 0%, ${palette.band} 65%, ${palette.secondary} 100%)`,
        }}
      />
    </div>
  );
};

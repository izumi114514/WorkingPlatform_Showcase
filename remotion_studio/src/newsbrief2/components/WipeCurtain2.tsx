// 新闻简讯 2.0 · 色块划过转场（Wipe Curtain）：纯 translate3d 扫过硬切点，无需同时挂载两页 DOM，性能极轻。
import React from "react";
import { interpolate } from "remotion";
import { f30 } from "../../newsbrief/theme";
import type { CanvasMetrics, StudioMoodPalette } from "../theme2";

export const WipeCurtain2: React.FC<{
  frame: number;
  fps: number;
  cuts: number[];
  palette: StudioMoodPalette;
  metrics: CanvasMetrics;
  enabled: boolean;
}> = ({ frame, fps, cuts, palette, metrics, enabled }) => {
  if (!enabled || !cuts.length) return null;
  const lead = f30(5, fps);
  const trail = f30(7, fps);
  const activeCut = cuts.find((cut) => frame >= cut - lead && frame <= cut + trail);
  if (activeCut === undefined) return null;

  const progress = (frame - (activeCut - lead)) / Math.max(1, lead + trail);
  const { designWidth, designHeight } = metrics;
  const bandW = Math.round(designWidth * 0.42);
  const x = interpolate(progress, [0, 1], [-bandW - 120, designWidth + 120]);
  const stripeW = Math.round(designWidth * 0.045);

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none", zIndex: 40 }}>
      <div
        style={{
          position: "absolute",
          top: -80,
          left: 0,
          width: bandW,
          height: designHeight + 160,
          background: `linear-gradient(90deg, ${palette.band}E8 0%, ${palette.accent}F4 85%, ${palette.bandLight} 100%)`,
          transform: `translate3d(${x}px, 0, 0) skewX(-12deg)`,
          willChange: "transform",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: -80,
          left: 0,
          width: stripeW,
          height: designHeight + 160,
          background: "rgba(255, 255, 255, 0.85)",
          transform: `translate3d(${x + bandW + 18}px, 0, 0) skewX(-12deg)`,
          willChange: "transform",
        }}
      />
    </div>
  );
};

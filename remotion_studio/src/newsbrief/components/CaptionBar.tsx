// 字幕条：屏幕底部居中的深色圆角条，按配音时间轴逐句淡入淡出。
import React from "react";
import { BASE, LAYOUT, MOTION, f30 } from "../theme";
import { useType } from "../typography";
import { ramp } from "../motion";

export const CaptionBar: React.FC<{
  captions: { from: number; to: number; text: string }[];
  frame: number;
  fps: number;
}> = ({ captions, frame, fps }) => {
  const TYPE = useType();
  const active = captions.find((c) => frame >= c.from && frame < c.to);
  if (!active) return null;
  const opacity = Math.min(
    ramp(frame, active.from, active.from + f30(MOTION.captionFadeIn, fps)),
    1 - ramp(frame, active.to - f30(MOTION.captionFadeOut, fps), active.to),
  );
  return (
    <div style={{ position: "absolute", left: 120, right: 120, bottom: LAYOUT.captionBottom + TYPE.captionOffsetY, display: "flex", justifyContent: "center", opacity }}>
      <div
        style={{
          maxWidth: 1620,
          background: "rgba(6, 11, 22, 0.88)",
          border: `1px solid ${BASE.lineStrong}`,
          borderRadius: 16,
          padding: "16px 34px",
          boxShadow: "0 12px 36px rgba(0, 0, 0, 0.55)",
          textAlign: "center",
        }}
      >
        <span style={{ fontSize: TYPE.caption, fontWeight: 700, lineHeight: 1.42, color: BASE.textStrong, letterSpacing: 0.6, textShadow: "0 2px 8px rgba(0,0,0,0.8)" }}>
          {active.text}
        </span>
      </div>
    </div>
  );
};

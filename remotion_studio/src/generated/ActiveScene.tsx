import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export const ActiveScene: React.FC<Record<string, any>> = (props) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const y = interpolate(enter, [0, 1], [30, 0]);
  return (
    <AbsoluteFill
      style={{
        background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)",
        justifyContent: "center",
        alignItems: "center",
        color: "#f8fafc",
        fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
      }}
    >
      <div style={{ transform: `translateY(${y}px)`, opacity: enter, textAlign: "center" }}>
        <div style={{ fontSize: 64, fontWeight: 800 }}>{props.title || "Remotion 自由动效场景"}</div>
      </div>
    </AbsoluteFill>
  );
};

export default ActiveScene;

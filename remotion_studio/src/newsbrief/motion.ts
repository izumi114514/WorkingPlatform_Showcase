// 新闻简报 · 动画小工具：把「第几帧」换算成 0～1 的进度，所有组件共用同一套节奏。
import { Easing, interpolate, spring } from "remotion";
import { MOTION, f30 } from "./theme";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

// 在 [from, to] 之间从 0 走到 1（可以是帧，也可以是 0～1 的进度）；ease=true 时先快后慢
export const ramp = (frame: number, from: number, to: number, ease = false) =>
  interpolate(frame, [from, to > from ? to : from + 1e-6], [0, 1], {
    ...clamp,
    ...(ease ? { easing: Easing.out(Easing.cubic) } : {}),
  });

// 内容卡入场：弹性上滑 + 淡入
export const enterMotion = (localFrame: number, fps: number) => {
  const s = spring({ frame: localFrame, fps, config: MOTION.enterSpring });
  return {
    opacity: ramp(localFrame, 0, f30(MOTION.enterFadeFrames, fps)),
    translateY: interpolate(s, [0, 1], [MOTION.enterSlidePx, 0]),
  };
};

// 第 idx 条要点的入场
export const pointMotion = (localFrame: number, fps: number, idx: number) => {
  const start = f30(MOTION.pointDelay + idx * MOTION.pointStagger, fps);
  return {
    opacity: ramp(localFrame, start, start + f30(MOTION.pointFadeFrames, fps)),
    translateX: (1 - ramp(localFrame, start, start + f30(MOTION.pointFadeFrames + 2, fps), true)) * MOTION.pointSlidePx,
  };
};

// 图表绘制进度（约 1 秒画完）；idx 用于同一图表里多个元素错开出现
export const chartProgress = (localFrame: number, fps: number, idx = 0) => {
  const offset = idx * MOTION.chartItemStagger;
  return ramp(localFrame, f30(MOTION.chartStart + offset, fps), f30(MOTION.chartEnd + offset, fps), true);
};

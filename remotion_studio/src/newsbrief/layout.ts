// 新闻简报 · 时间排布：算出开场、每条新闻、片尾各从第几帧开始。
// 有配音时间轴时严格跟着切点走；配音里没有开场白时，自动在前面补一段开场，并把配音整体往后推。
import { f30, MOTION, resolveMotionSettings, sec } from "./theme";
import type { NewsBriefingProps } from "./types";

const NARRATION_TAIL_SEC = 0.8;
const LAST_CAPTION_HOLD_SEC = 0.5;
const LAST_CAPTION_END_TOLERANCE_SEC = 0.5;

export interface BriefingLayout {
  pad: number; // 配音整体后移的帧数（补出来的开场）
  // introTo：过场页到第几帧结束、正文从这里开始；没有过场时等于 from
  stories: { from: number; to: number; introTo: number }[];
  closingStart: number;
  narrationEnd?: number;
  totalFrames: number;
}

const estimateStorySec = (props: NewsBriefingProps, i: number) => {
  const s = props.stories[i];
  if (typeof s.durationSec === "number" && s.durationSec > 1) return s.durationSec;
  const chars = (s.headline || "").length + (s.subheadline || "").length + (s.points || []).join("").length;
  return Math.max(6, Math.min(20, chars / 12));
};

// 过场页长度：同一条新闻拆成 A/B 段时只在第一段放；有字幕时停到这一段第一句（标题句）读完，
// 没字幕时按「过场最长停留」；都不超过这一段的 1/3，免得正文太短
const introLength = (
  props: NewsBriefingProps, i: number, from: number, to: number, fps: number, withCaptions: boolean,
) => {
  const motion = resolveMotionSettings(props.motion);
  if (!motion.interstitial) return 0;
  const indexes = resolveNewsIndexes(props);
  if (i > 0 && indexes[i] === indexes[i - 1]) return 0;
  const maxLen = sec(motion.interstitialMaxSec, fps);
  const minLen = sec(MOTION.interstitialMinSec, fps);
  let len = maxLen;
  if (withCaptions) {
    const first = (props.captions || []).find((cue) => cue.to > from && cue.from < to);
    if (first) len = Math.min(maxLen, Math.max(minLen, first.to - from + sec(0.25, fps)));
  }
  return Math.max(0, Math.min(len, Math.floor((to - from) / 3)));
};

export function computeBriefingLayout(props: NewsBriefingProps, fps: number): BriefingLayout {
  const stories = Array.isArray(props.stories) ? props.stories : [];
  const motion = resolveMotionSettings(props.motion);
  const minOpen = sec(motion.openingMinSec, fps);
  const minClose = sec(motion.closingMinSec, fps);
  const timing = props.narrationTiming;

  if (timing && timing.itemStarts.length === stories.length && stories.length > 0) {
    const pad = Math.max(0, minOpen - timing.itemStarts[0]);
    const bounds = [...timing.itemStarts, timing.outroStart];
    const closingStart = timing.outroStart + pad;
    const narrationEnd = timing.totalFrames + pad;
    const tailFrames = Math.ceil(NARRATION_TAIL_SEC * fps);
    return {
      pad,
      stories: stories.map((_, i) => {
        // 字幕的帧号和时间轴一样，都还没加 pad
        const intro = introLength(props, i, bounds[i], bounds[i + 1], fps, true);
        return { from: bounds[i] + pad, to: bounds[i + 1] + pad, introTo: bounds[i] + pad + intro };
      }),
      closingStart,
      narrationEnd,
      totalFrames: Math.max(closingStart + minClose, narrationEnd + tailFrames),
    };
  }

  // 没有时间轴：按每段 durationSec（或字数估算）排，过场页另外加在前面；有配音总长时按比例拉伸到配音长度
  const introSec = (i: number) => (introLength(props, i, 0, Number.MAX_SAFE_INTEGER, fps, false) > 0 ? motion.interstitialMaxSec : 0);
  let lengths = stories.map((_, i) => sec(estimateStorySec(props, i) + introSec(i), fps));
  if (typeof props.totalDurationSec === "number" && props.totalDurationSec > 3 && lengths.length) {
    const available = Math.max(lengths.length * fps, sec(props.totalDurationSec, fps) - minOpen - minClose);
    const sum = lengths.reduce((a, b) => a + b, 0) || 1;
    lengths = lengths.map((l) => Math.max(fps, Math.round((l / sum) * available)));
  }
  let cursor = minOpen;
  const ranges = lengths.map((len, i) => {
    const intro = introLength(props, i, cursor, cursor + len, fps, false);
    const r = { from: cursor, to: cursor + len, introTo: cursor + intro };
    cursor += len;
    return r;
  });
  return { pad: 0, stories: ranges, closingStart: cursor, totalFrames: cursor + minClose };
}

export function computeBriefingCaptions(captions: NewsBriefingProps["captions"], layout: BriefingLayout, fps: number) {
  const shifted = (captions || []).map((cue) => ({ ...cue, from: cue.from + layout.pad, to: cue.to + layout.pad }));
  const last = shifted.at(-1);
  const { closingStart, narrationEnd, totalFrames } = layout;
  // 仅延长贴近配音末尾的片尾字幕，保留较长的无字幕间隔。
  if (
    last && narrationEnd !== undefined && last.to > closingStart &&
    last.to >= narrationEnd - sec(LAST_CAPTION_END_TOLERANCE_SEC, fps)
  ) {
    const fadeEnd = narrationEnd + sec(LAST_CAPTION_HOLD_SEC, fps) + f30(MOTION.captionFadeOut, fps);
    last.to = Math.min(totalFrames, Math.max(last.to, fadeEnd));
  }
  return shifted;
}

// 给每条新闻编号：填了 newsIndex 用填的，没填就接着上一条 +1
export function resolveNewsIndexes(props: NewsBriefingProps): number[] {
  let prev = 0;
  return (props.stories || []).map((s) => {
    const idx = typeof s.newsIndex === "number" && s.newsIndex >= 1 ? Math.round(s.newsIndex) : prev + 1;
    prev = idx;
    return idx;
  });
}

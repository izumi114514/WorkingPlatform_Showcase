// 新闻简报模板（NewsBriefing）：把组件库拼成一整期节目。
// 结构：开场 → 每条新闻（左栏文字 + 右栏关键数字与图表）→ 片尾回顾；顶栏、字幕、进度条贯穿全片。
import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BASE, FONT_FAMILY, LAYOUT, MOODS, MOTION, f30, normalizeMood, resolveMotionSettings, resolveTypeSettings } from "./theme";
import { TypeProvider } from "./typography";
import { enterMotion, ramp } from "./motion";
import { computeBriefingCaptions, computeBriefingLayout, resolveNewsIndexes } from "./layout";
import type { NewsBriefingProps } from "./types";
import { Backdrop } from "./components/Backdrop";
import { BroadcastHeader } from "./components/BroadcastHeader";
import { StoryColumn } from "./components/StoryColumn";
import { KeyDataPanel } from "./components/KeyDataPanel";
import { CaptionBar } from "./components/CaptionBar";
import { ProgressTicker } from "./components/ProgressTicker";
import { OpeningScene } from "./components/OpeningScene";
import { ClosingScene } from "./components/ClosingScene";
import { StoryIntro } from "./components/StoryIntro";

// 换页音效：开场进第 1 条、每换一条新闻（同一条拆成 A/B 段的中间不响）、进片尾各响一次
const TRANSITION_SFX = "sfx/transition-whoosh.wav";
const TRANSITION_SFX_PEAK_SEC = 0.17; // 音效最响处离开头的时间，对准画面切点

export function transitionCutFrames(starts: number[], indexes: number[], closingStart: number): number[] {
  if (!starts.length) return [];
  const cuts = starts.filter((from, i) => (i === 0 ? from > 0 : indexes[i] !== indexes[i - 1]));
  return [...cuts, closingStart];
}

export type { NewsBriefingProps } from "./types";
export { computeBriefingLayout } from "./layout";

const firstLine = (text: string) => String(text || "").split("\n")[0];

export const NewsBriefing: React.FC<NewsBriefingProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const stories = Array.isArray(props.stories) ? props.stories : [];
  const layout = computeBriefingLayout(props, fps);
  const motion = resolveMotionSettings(props.motion);
  const typography = resolveTypeSettings(props.typography);
  const indexes = resolveNewsIndexes(props);
  const newsCount = Math.max(0, ...indexes);
  const shellPalette = MOODS[props.theme === "tech" ? "tech" : "policy"];
  const kicker = `${props.programNameEn || "DAILY BRIEFING"} · ${props.date || ""}`;

  // 当前处在哪一段
  const storyIdx = layout.stories.findIndex((r) => frame >= r.from && frame < r.to);
  const isOpening = stories.length > 0 && frame < layout.stories[0].from;
  const isClosing = frame >= layout.closingStart;
  const story = storyIdx >= 0 ? stories[storyIdx] : null;
  const palette = story ? MOODS[normalizeMood(story.mood)] : shellPalette;

  // 每条新闻先放过场页（from～introTo），正文从 introTo 开始；正文的动画和进度都从正文开头算
  const range = story ? layout.stories[storyIdx] : null;
  const inIntro = Boolean(range && frame < range.introTo);
  const localFrame = range ? frame - range.introTo : 0;
  const storyLen = range ? Math.max(1, range.to - range.introTo) : 1;
  // 只认渲染工具已放进渲染目录的插图；其他写法（如直接写 news01.png）当没有插图，避免渲染时找不到文件而整片失败
  const introImage =
    story && motion.interstitialImage && typeof story.image === "string" && story.image.startsWith("_render_images/") ? story.image : undefined;
  // 页内动画按「动画速度倍数」放慢：给组件的是「放慢后的帧」，图表、要点、入场一起变慢
  const animFrame = localFrame / motion.pace;
  const enter = enterMotion(animFrame, fps);
  // 换页前旧内容淡出并上移，再切到下一页
  const exitLen = Math.min(Math.round(motion.exitSec * fps), Math.floor(storyLen / 3));
  const exit = story ? ramp(localFrame, storyLen - exitLen, storyLen) : 0;

  // 同一条新闻只出现一次回顾和开场标签（拆成 A/B 段时合并）
  const seen = new Set<number>();
  const topics: { tag: string; color: string; recap: string }[] = [];
  stories.forEach((s, i) => {
    if (seen.has(indexes[i])) return;
    seen.add(indexes[i]);
    const color = MOODS[normalizeMood(s.mood)].accent;
    topics.push({ tag: s.tag, color, recap: s.recap || firstLine(s.headline) });
  });

  const activeNews = isOpening ? 0 : isClosing ? newsCount + 1 : story ? indexes[storyIdx] : 0;
  const headerTag = isOpening ? "节目导视" : isClosing ? "播报完毕" : story ? story.tag : "";
  const contentEnd = Math.max(1, layout.closingStart);
  const openingEnd = stories.length ? layout.stories[0].from : layout.closingStart;
  // 开场一般只有 2～3 秒：放慢后要保证最后一个话题标签在淡出前出完，放不下就少放慢一点
  const openingExit = Math.round(motion.exitSec * fps);
  const openingAnimFrames = f30(18 + Math.max(0, topics.length - 1) * 3 + 8, fps);
  const openingPace = Math.min(motion.pace, Math.max(1, (openingEnd - openingExit) / Math.max(1, openingAnimFrames)));
  const captions = computeBriefingCaptions(props.captions, layout, fps);
  const sfxLead = Math.round(TRANSITION_SFX_PEAK_SEC * fps);
  const sfxCuts =
    props.transitionSfx === false || !motion.sfx || motion.sfxVolume <= 0 ? [] : transitionCutFrames(layout.stories.map((r) => r.from), indexes, layout.closingStart);

  // 1920×1080 设计稿，其他尺寸等比缩放居中
  const scale = Math.min(width / LAYOUT.width, height / LAYOUT.height);

  return (
    <TypeProvider value={typography}>
    <AbsoluteFill style={{ backgroundColor: BASE.bg, fontFamily: FONT_FAMILY, color: BASE.text, overflow: "hidden" }}>
      {props.audioFile ? (
        <Sequence from={layout.pad}>
          <Audio src={staticFile(props.audioFile)} />
        </Sequence>
      ) : null}
      {sfxCuts.map((cut) => (
        <Sequence key={`sfx-${cut}`} from={Math.max(0, cut - sfxLead)} durationInFrames={Math.round(fps * 0.6)}>
          <Audio src={staticFile(TRANSITION_SFX)} volume={motion.sfxVolume / 100} />
        </Sequence>
      ))}
      <div
        style={{
          position: "absolute",
          left: (width - LAYOUT.width * scale) / 2,
          top: (height - LAYOUT.height * scale) / 2,
          width: LAYOUT.width,
          height: LAYOUT.height,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          willChange: "transform",
        }}
      >
        <Backdrop frame={frame} palette={palette} />

        <BroadcastHeader
          programName={props.programName || "今日新闻"}
          date={props.date || ""}
          newsCount={newsCount}
          activeNews={activeNews}
          tag={headerTag}
          palette={palette}
        />

        {isOpening ? (
          <OpeningScene
            frame={frame / openingPace}
            fps={fps}
            kicker={kicker}
            title="今日速报"
            note={props.openingNote}
            topics={topics}
            palette={shellPalette}
            exitOpacity={1 - ramp(frame, openingEnd - openingExit, openingEnd)}
          />
        ) : null}

        {story && range && inIntro ? (
          <StoryIntro
            story={story}
            newsIndex={indexes[storyIdx]}
            palette={palette}
            frame={frame - range.from}
            length={range.introTo - range.from}
            fps={fps}
            image={introImage}
            aiLabel={motion.interstitialAiLabel}
          />
        ) : null}

        {story && !inIntro ? (
          <div
            style={{
              position: "absolute",
              top: LAYOUT.stageTop,
              left: LAYOUT.sidePadding,
              right: LAYOUT.sidePadding,
              bottom: LAYOUT.stageBottom,
              display: "flex",
              gap: LAYOUT.columnGap,
              alignItems: "stretch",
              opacity: enter.opacity * (1 - exit),
              transform: `translateY(${enter.translateY - exit * MOTION.exitSlidePx}px)`,
            }}
          >
            <StoryColumn story={story} newsIndex={indexes[storyIdx]} newsCount={newsCount} palette={palette} localFrame={animFrame} fps={fps} />
            <KeyDataPanel story={story} palette={palette} localFrame={animFrame} fps={fps} progress={localFrame / storyLen} />
          </div>
        ) : null}

        {isClosing ? (
          <ClosingScene
            frame={(frame - layout.closingStart) / motion.pace}
            kicker={kicker}
            programName={props.programName || "今日新闻"}
            recap={topics.map((t) => ({ text: t.recap, color: t.color }))}
            closingNote={props.closingNote || "感谢收看 · 下期再会"}
            palette={shellPalette}
          />
        ) : null}

        <CaptionBar captions={captions} frame={frame} fps={fps} />
        <ProgressTicker progress={frame / contentEnd} palette={palette} />
      </div>
    </AbsoluteFill>
    </TypeProvider>
  );
};

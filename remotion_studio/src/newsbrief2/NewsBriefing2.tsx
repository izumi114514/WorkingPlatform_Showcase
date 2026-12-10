// 新闻简讯 2.0（NewsBriefing2）：明亮演播室配色 + 去框色带分区 + 自动多版式 + 色块划过转场 + 页内二段切换 + 横竖屏双画幅。
// 与 1.0 完全共用 layout.ts 时间排布、types.ts 参数结构、7 种图表和工作台设置，已有提示词/JSON 零改动即可出片。
import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_FAMILY, MOTION, f30, resolveMotionSettings, resolveTypeSettings } from "../newsbrief/theme";
import { TypeProvider } from "../newsbrief/typography";
import { enterMotion, ramp } from "../newsbrief/motion";
import { computeBriefingCaptions, computeBriefingLayout, resolveNewsIndexes } from "../newsbrief/layout";
import { transitionCutFrames } from "../newsbrief/NewsBriefing";
import type { NewsBriefingProps } from "../newsbrief/types";
import { MOODS2, STUDIO2, getCanvasMetrics, normalizeMood2 } from "./theme2";
import { hasRenderableImage, selectBriefing2Layouts } from "./layoutSelect";
import { StudioBackdrop2 } from "./components/StudioBackdrop2";
import { BroadcastHeader2 } from "./components/BroadcastHeader2";
import { OpeningScene2 } from "./components/OpeningScene2";
import { StoryIntro2 } from "./components/StoryIntro2";
import { StoryStage2 } from "./components/StoryStage2";
import { ClosingScene2 } from "./components/ClosingScene2";
import { LowerThirdCaption2 } from "./components/LowerThirdCaption2";
import { WipeCurtain2 } from "./components/WipeCurtain2";

const TRANSITION_SFX = "sfx/transition-whoosh.wav";
const TRANSITION_SFX_PEAK_SEC = 0.17;

const firstLine = (text: string) => String(text || "").split("\n")[0];

export const NewsBriefing2: React.FC<NewsBriefingProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width || (width === height && Boolean(props.motion?.portrait));
  const metrics = getCanvasMetrics(isPortrait);

  const stories = Array.isArray(props.stories) ? props.stories : [];
  const layout = computeBriefingLayout(props, fps);
  const motion = resolveMotionSettings(props.motion);
  const typography = resolveTypeSettings(props.typography);
  const indexes = resolveNewsIndexes(props);
  const newsCount = Math.max(0, ...indexes);
  const shellPalette = MOODS2[props.theme === "tech" ? "tech" : "policy"];
  const kicker = `${props.programNameEn || "DAILY BRIEFING"} · ${props.date || ""}`;

  const storyLayouts = selectBriefing2Layouts(stories, {
    allowImages: motion.interstitialImage,
    newsIndexes: indexes,
  });

  const storyIdx = layout.stories.findIndex((r) => frame >= r.from && frame < r.to);
  const isOpening = stories.length > 0 && frame < layout.stories[0].from;
  const isClosing = frame >= layout.closingStart;
  const story = storyIdx >= 0 ? stories[storyIdx] : null;
  const palette = story ? MOODS2[normalizeMood2(story.mood)] : shellPalette;

  const range = story ? layout.stories[storyIdx] : null;
  const inIntro = Boolean(range && frame < range.introTo);
  const localFrame = range ? frame - range.introTo : 0;
  const storyLen = range ? Math.max(1, range.to - range.introTo) : 1;
  const storyImage = story && hasRenderableImage(story, motion.interstitialImage) ? story.image : undefined;

  const animFrame = localFrame / motion.pace;
  const enter = enterMotion(animFrame, fps);
  const exitLen = Math.min(Math.round(motion.exitSec * fps), Math.floor(storyLen / 3));
  const exit = story ? ramp(localFrame, storyLen - exitLen, storyLen) : 0;

  const seen = new Set<number>();
  const topics: { tag: string; color: string; recap: string }[] = [];
  stories.forEach((s, i) => {
    if (seen.has(indexes[i])) return;
    seen.add(indexes[i]);
    const color = MOODS2[normalizeMood2(s.mood)].accent;
    topics.push({ tag: s.tag, color, recap: s.recap || firstLine(s.headline) });
  });

  const activeNews = isOpening ? 0 : isClosing ? newsCount + 1 : story ? indexes[storyIdx] : 0;
  const headerTag = isOpening ? "节目导视" : isClosing ? "播报完毕" : story ? story.tag : "";
  const headlineHint = isOpening
    ? "今日速报"
    : isClosing
      ? props.closingNote || "感谢收看 · 下期再会"
      : story
        ? story.recap || firstLine(story.headline)
        : "";

  const contentEnd = Math.max(1, layout.closingStart);
  const openingEnd = stories.length ? layout.stories[0].from : layout.closingStart;
  const openingExit = Math.round(motion.exitSec * fps);
  const openingAnimFrames = f30(18 + Math.max(0, topics.length - 1) * 3 + 8, fps);
  const openingPace = Math.min(motion.pace, Math.max(1, (openingEnd - openingExit) / Math.max(1, openingAnimFrames)));
  const captions = computeBriefingCaptions(props.captions, layout, fps);

  const majorCuts = transitionCutFrames(layout.stories.map((r) => r.from), indexes, layout.closingStart);
  const sfxLead = Math.round(TRANSITION_SFX_PEAK_SEC * fps);
  const sfxCuts = props.transitionSfx === false || !motion.sfx || motion.sfxVolume <= 0 ? [] : majorCuts;
  const scale = Math.min(width / metrics.designWidth, height / metrics.designHeight);

  return (
    <TypeProvider value={typography}>
      <AbsoluteFill style={{ backgroundColor: STUDIO2.bgDeep, fontFamily: FONT_FAMILY, color: STUDIO2.text, overflow: "hidden" }}>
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
            left: (width - metrics.designWidth * scale) / 2,
            top: (height - metrics.designHeight * scale) / 2,
            width: metrics.designWidth,
            height: metrics.designHeight,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            willChange: "transform",
          }}
        >
          <StudioBackdrop2 frame={frame} palette={palette} metrics={metrics} />

          <BroadcastHeader2
            programName={props.programName || "今日新闻"}
            date={props.date || ""}
            newsCount={newsCount}
            activeNews={activeNews}
            tag={headerTag}
            palette={palette}
            metrics={metrics}
          />

          {isOpening ? (
            <OpeningScene2
              frame={frame / openingPace}
              fps={fps}
              kicker={kicker}
              title="今日速报"
              note={props.openingNote}
              topics={topics}
              palette={shellPalette}
              metrics={metrics}
              exitOpacity={1 - ramp(frame, openingEnd - openingExit, openingEnd)}
            />
          ) : null}

          {story && range && inIntro ? (
            <StoryIntro2
              story={story}
              newsIndex={indexes[storyIdx]}
              palette={palette}
              frame={frame - range.from}
              length={range.introTo - range.from}
              fps={fps}
              metrics={metrics}
              image={storyImage}
              aiLabel={motion.interstitialAiLabel}
            />
          ) : null}

          {story && !inIntro ? (
            <StoryStage2
              story={story}
              layoutKind={storyLayouts[storyIdx]}
              newsIndex={indexes[storyIdx]}
              newsCount={newsCount}
              palette={palette}
              localFrame={localFrame}
              storyLen={storyLen}
              pace={motion.pace}
              fps={fps}
              metrics={metrics}
              image={storyImage}
              aiLabel={motion.interstitialAiLabel}
              stageOpacity={enter.opacity * (1 - exit)}
              stageTranslateY={enter.translateY - exit * MOTION.exitSlidePx}
            />
          ) : null}

          {isClosing ? (
            <ClosingScene2
              frame={(frame - layout.closingStart) / motion.pace}
              kicker={kicker}
              programName={props.programName || "今日新闻"}
              recap={topics.map((t) => ({ text: t.recap, color: t.color }))}
              closingNote={props.closingNote || "感谢收看 · 下期再会"}
              palette={shellPalette}
              metrics={metrics}
            />
          ) : null}

          <LowerThirdCaption2
            captions={captions}
            frame={frame}
            fps={fps}
            progress={frame / contentEnd}
            programName={props.programName || "今日新闻"}
            activeNews={activeNews}
            newsCount={newsCount}
            tag={headerTag}
            headlineHint={headlineHint}
            palette={palette}
            metrics={metrics}
          />

          <WipeCurtain2
            frame={frame}
            fps={fps}
            cuts={majorCuts}
            palette={palette}
            metrics={metrics}
            enabled={motion.exitSec > 0}
          />
        </div>
      </AbsoluteFill>
    </TypeProvider>
  );
};

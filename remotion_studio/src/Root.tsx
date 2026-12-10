import React from "react";
import { Composition } from "remotion";
import { NewsFlash, NewsFlashProps, computeNewsFlashLayout } from "./compositions/NewsFlash";
import { FreeformWrapper, FreeformSceneProps } from "./compositions/FreeformWrapper";
import { NewsBriefing, NewsBriefingProps, computeBriefingLayout } from "./newsbrief/NewsBriefing";
import { NewsBriefing2 } from "./newsbrief2/NewsBriefing2";
import { NEWS_BRIEFING_DEFAULTS } from "./newsbrief/defaults";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="NewsFlash"
        component={NewsFlash}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{
          title: "今日财经与科技要闻",
          subtitle: "每日精选快讯",
          badge: "财经速递",
          theme: "finance",
          items: [
            {
              headline: "示例要闻标题",
              summary: "示例摘要内容，用于模板默认预览。",
              durationSec: 4,
            },
          ],
          footerNote: "AI 工作台 · Remotion 动效引擎",
          introDurationSec: 2,
          outroDurationSec: 1.5,
        }}
        calculateMetadata={({ props }: { props: NewsFlashProps }) => {
          const fps = Math.max(15, Math.min(60, Number(props.fps) || 30));
          const width = Math.max(360, Math.min(1920, Number(props.width) || 1920));
          const height = Math.max(360, Math.min(1920, Number(props.height) || 1080));
          const { totalFrames } = computeNewsFlashLayout(props, fps);
          return {
            fps,
            width,
            height,
            durationInFrames: props.narrationTiming ? totalFrames : Math.max(30, totalFrames),
          };
        }}
      />
      <Composition
        id="NewsBriefing"
        component={NewsBriefing}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={NEWS_BRIEFING_DEFAULTS}
        calculateMetadata={({ props }: { props: NewsBriefingProps }) => {
          const fps = Math.max(15, Math.min(60, Number(props.fps) || 30));
          const width = Math.max(360, Math.min(1920, Number(props.width) || 1920));
          const height = Math.max(360, Math.min(1920, Number(props.height) || 1080));
          const { totalFrames } = computeBriefingLayout(props, fps);
          return { fps, width, height, durationInFrames: Math.max(30, totalFrames) };
        }}
      />
      <Composition
        id="NewsBriefing2"
        component={NewsBriefing2}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={NEWS_BRIEFING_DEFAULTS}
        calculateMetadata={({ props }: { props: NewsBriefingProps }) => {
          const fps = Math.max(15, Math.min(60, Number(props.fps) || 30));
          const portrait = Boolean(props.motion?.portrait);
          const width = Math.max(360, Math.min(1920, Number(props.width) || (portrait ? 1080 : 1920)));
          const height = Math.max(360, Math.min(1920, Number(props.height) || (portrait ? 1920 : 1080)));
          const { totalFrames } = computeBriefingLayout(props, fps);
          return { fps, width, height, durationInFrames: Math.max(30, totalFrames) };
        }}
      />
      <Composition
        id="CustomScene"
        component={FreeformWrapper}
        durationInFrames={180}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{
          durationSec: 6,
          fps: 30,
          width: 1920,
          height: 1080,
          autoMountAudio: true,
        }}
        calculateMetadata={({ props }: { props: FreeformSceneProps }) => {
          const fps = Math.max(15, Math.min(60, Number(props.fps) || 30));
          const width = Math.max(360, Math.min(1920, Number(props.width) || 1920));
          const height = Math.max(360, Math.min(1920, Number(props.height) || 1080));
          const durationSec = Math.max(1, Math.min(600, Number(props.durationSec) || 6));
          return {
            fps,
            width,
            height,
            durationInFrames: Math.max(30, Math.round(durationSec * fps)),
          };
        }}
      />
    </>
  );
};

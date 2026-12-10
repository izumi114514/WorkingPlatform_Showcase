import React from "react";
import { AbsoluteFill, Audio, staticFile } from "remotion";
import ActiveScene from "../generated/ActiveScene";

export interface FreeformSceneProps {
  audioFile?: string;
  autoMountAudio?: boolean;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  sceneProps?: Record<string, any>;
  [key: string]: any;
}

export const FreeformWrapper: React.FC<FreeformSceneProps> = (props) => {
  const { audioFile, autoMountAudio = true, sceneProps, ...rest } = props;
  const merged = { ...rest, ...(sceneProps || {}), audioFile };
  return (
    <AbsoluteFill>
      {audioFile && autoMountAudio !== false ? <Audio src={staticFile(audioFile)} /> : null}
      <ActiveScene {...merged} />
    </AbsoluteFill>
  );
};

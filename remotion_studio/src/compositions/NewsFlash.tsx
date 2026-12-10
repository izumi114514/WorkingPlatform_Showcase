import React from "react";
import {
  AbsoluteFill,
  Audio,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface NewsFlashItem {
  index?: number;
  tag?: string;
  headline: string;
  summary: string;
  metric?: string;
  durationSec?: number;
}

export type NewsFlashProps = {
  title: string;
  subtitle?: string;
  badge?: string;
  theme?: "finance" | "tech" | "editorial";
  items: NewsFlashItem[];
  footerNote?: string;
  introDurationSec?: number;
  outroDurationSec?: number;
  audioFile?: string;
  width?: number;
  height?: number;
  fps?: number;
  totalDurationSec?: number;
  narrationTiming?: {
    itemStarts: number[];
    outroStart: number;
    totalFrames: number;
  };
  captions?: { from: number; to: number; text: string }[];
};

const THEMES = {
  finance: {
    bgFrom: "#071124",
    bgTo: "#0f2342",
    cardBg: "rgba(15, 29, 54, 0.86)",
    cardBorder: "rgba(245, 193, 92, 0.34)",
    accent: "#f5c15c",
    accentSoft: "rgba(245, 193, 92, 0.16)",
    accentText: "#fde68a",
    textPrimary: "#f8fafc",
    textSecondary: "#cbd5e1",
    muted: "#94a3b8",
    gridColor: "rgba(245, 193, 92, 0.06)",
  },
  tech: {
    bgFrom: "#060b18",
    bgTo: "#0e1d3a",
    cardBg: "rgba(12, 24, 48, 0.86)",
    cardBorder: "rgba(56, 189, 248, 0.38)",
    accent: "#38bdf8",
    accentSoft: "rgba(56, 189, 248, 0.16)",
    accentText: "#bae6fd",
    textPrimary: "#f8fafc",
    textSecondary: "#cbd5e1",
    muted: "#94a3b8",
    gridColor: "rgba(56, 189, 248, 0.07)",
  },
  editorial: {
    bgFrom: "#faf7f2",
    bgTo: "#efe8dc",
    cardBg: "rgba(255, 255, 255, 0.94)",
    cardBorder: "rgba(180, 83, 9, 0.22)",
    accent: "#b45309",
    accentSoft: "rgba(180, 83, 9, 0.11)",
    accentText: "#92400e",
    textPrimary: "#18181b",
    textSecondary: "#3f3f46",
    muted: "#71717a",
    gridColor: "rgba(24, 24, 27, 0.04)",
  },
};

const FONT_FAMILY =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';

export function computeNewsFlashLayout(props: NewsFlashProps, fps: number) {
  const safeItems = Array.isArray(props.items) && props.items.length > 0
    ? props.items
    : [{ headline: props.title || "今日要闻", summary: "暂无详细内容", durationSec: 4 }];
  if (props.narrationTiming) {
    const { itemStarts, outroStart, totalFrames } = props.narrationTiming;
    const boundaries = [...itemStarts, outroStart];
    const segments = safeItems.map((item, idx) => ({
      item,
      index: item.index ?? idx + 1,
      from: boundaries[idx],
      durationInFrames: boundaries[idx + 1] - boundaries[idx],
    }));
    return { introFrames: itemStarts[0], outroFrames: totalFrames - outroStart, segments, totalFrames };
  }
  const introFrames = Math.max(15, Math.round((props.introDurationSec ?? 2.2) * fps));
  const outroFrames = Math.max(15, Math.round((props.outroDurationSec ?? 1.8) * fps));

  const rawItemFrames = safeItems.map((it) => {
    if (typeof it.durationSec === "number" && it.durationSec > 0.5) {
      return Math.round(it.durationSec * fps);
    }
    const chars = (it.headline || "").length + (it.summary || "").length;
    const estSec = Math.max(3.5, Math.min(18, chars / 13));
    return Math.round(estSec * fps);
  });

  let itemFrames = rawItemFrames;
  if (typeof props.totalDurationSec === "number" && props.totalDurationSec > 3) {
    const targetTotal = Math.round(props.totalDurationSec * fps);
    const available = Math.max(safeItems.length * fps, targetTotal - introFrames - outroFrames);
    const rawSum = rawItemFrames.reduce((a, b) => a + b, 0) || 1;
    itemFrames = rawItemFrames.map((f) => Math.max(fps, Math.round((f / rawSum) * available)));
  }

  let cursor = introFrames;
  const segments = safeItems.map((item, idx) => {
    const dur = itemFrames[idx];
    const seg = { item, index: item.index ?? idx + 1, from: cursor, durationInFrames: dur };
    cursor += dur;
    return seg;
  });

  const totalFrames = cursor + outroFrames;
  return { introFrames, outroFrames, segments, totalFrames };
}

const IntroSlide: React.FC<{
  title: string;
  subtitle: string;
  badge: string;
  themeKey: "finance" | "tech" | "editorial";
  isVertical: boolean;
}> = ({ title, subtitle, badge, themeKey, isVertical }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = THEMES[themeKey] || THEMES.finance;

  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const titleY = interpolate(enter, [0, 1], [isVertical ? 42 : 63, 0]);
  const lineW = interpolate(frame, [6, 26], [0, isVertical ? 260 : 510], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        padding: isVertical ? "80px 64px" : "120px 180px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          opacity: enter,
          transform: `translateY(${titleY}px)`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: isVertical ? 28 : 33,
          maxWidth: isVertical ? "92%" : "82%",
        }}
      >
        <div
          style={{
            padding: isVertical ? "10px 26px" : "15px 39px",
            borderRadius: 999,
            background: t.accentSoft,
            border: `${isVertical ? 1.5 : 2.25}px solid ${t.cardBorder}`,
            color: t.accentText,
            fontSize: isVertical ? 30 : 36,
            fontWeight: 700,
            letterSpacing: "0.14em",
          }}
        >
          {badge}
        </div>
        <div
          style={{
            fontSize: isVertical ? 76 : 108,
            fontWeight: 800,
            color: t.textPrimary,
            lineHeight: 1.22,
            letterSpacing: "0.02em",
          }}
        >
          {title}
        </div>
        <div
          style={{
            width: lineW,
            height: isVertical ? 6 : 9,
            borderRadius: 999,
            background: t.accent,
          }}
        />
        {subtitle ? (
          <div
            style={{
              fontSize: isVertical ? 34 : 45,
              color: t.textSecondary,
              fontWeight: 500,
              marginTop: isVertical ? 6 : 9,
            }}
          >
            {subtitle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

const NewsItemSlide: React.FC<{
  item: NewsFlashItem;
  index: number;
  total: number;
  durationInFrames: number;
  badge: string;
  subtitle: string;
  themeKey: "finance" | "tech" | "editorial";
  isVertical: boolean;
}> = ({ item, index, total, durationInFrames, badge, subtitle, themeKey, isVertical }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = THEMES[themeKey] || THEMES.finance;

  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 135 } });
  const exitStart = Math.max(0, durationInFrames - 10);
  const exitOpacity = interpolate(frame, [exitStart, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const cardY = interpolate(enter, [0, 1], [isVertical ? 34 : 51, 0]);
  const numStr = String(index).padStart(2, "0");
  const segProgress = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        padding: isVertical ? "74px 56px 70px" : "84px 138px 81px",
        justifyContent: "space-between",
        opacity: exitOpacity,
      }}
    >
      {/* Top header strip */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: `${isVertical ? 1 : 1.5}px solid ${t.cardBorder}`,
          paddingBottom: isVertical ? 18 : 27,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: isVertical ? 14 : 21 }}>
          <span
            style={{
              width: isVertical ? 12 : 18,
              height: isVertical ? 12 : 18,
              borderRadius: "50%",
              background: t.accent,
              display: "inline-block",
            }}
          />
          <span style={{ fontSize: isVertical ? 28 : 36, fontWeight: 700, color: t.accentText }}>
            {badge}
          </span>
          {subtitle ? (
            <span style={{ fontSize: isVertical ? 24 : 31.5, color: t.muted }}>· {subtitle}</span>
          ) : null}
        </div>
        <div
          style={{
            fontSize: isVertical ? 28 : 36,
            fontWeight: 700,
            color: t.textSecondary,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {numStr} / {String(total).padStart(2, "0")}
        </div>
      </div>

      {/* Center News Card */}
      <div
        style={{
          position: "relative",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          margin: isVertical ? "36px 0" : "42px 0",
          padding: isVertical ? "56px 46px" : "72px 87px",
          borderRadius: isVertical ? 28 : 42,
          background: t.cardBg,
          border: `${isVertical ? 1.5 : 2.25}px solid ${t.cardBorder}`,
          boxShadow: isVertical ? "0 24px 64px rgba(0, 0, 0, 0.28)" : "0 36px 96px rgba(0, 0, 0, 0.28)",
          transform: `translateY(${cardY}px)`,
          opacity: enter,
          overflow: "hidden",
        }}
      >
        {/* Oversized watermark index */}
        <div
          style={{
            position: "absolute",
            right: isVertical ? 26 : 60,
            top: isVertical ? 14 : 15,
            fontSize: isVertical ? 170 : 285,
            fontWeight: 900,
            color: t.accent,
            opacity: 0.08,
            lineHeight: 1,
            pointerEvents: "none",
          }}
        >
          {numStr}
        </div>

        {/* Tag + Metric row */}
        <div style={{ display: "flex", alignItems: "center", gap: isVertical ? 14 : 21, flexWrap: "wrap", marginBottom: isVertical ? 22 : 33 }}>
          <span
            style={{
              padding: isVertical ? "6px 18px" : "9px 27px",
              borderRadius: isVertical ? 10 : 15,
              background: t.accent,
              color: themeKey === "editorial" ? "#ffffff" : "#071124",
              fontSize: isVertical ? 26 : 33,
              fontWeight: 800,
            }}
          >
            TOP {numStr}
          </span>
          {item.tag ? (
            <span
              style={{
                padding: isVertical ? "6px 18px" : "9px 27px",
                borderRadius: 999,
                background: t.accentSoft,
                border: `${isVertical ? 1 : 1.5}px solid ${t.cardBorder}`,
                color: t.accentText,
                fontSize: isVertical ? 25 : 31.5,
                fontWeight: 650,
              }}
            >
              {item.tag}
            </span>
          ) : null}
          {item.metric ? (
            <span
              style={{
                padding: isVertical ? "6px 18px" : "9px 27px",
                borderRadius: 999,
                background: "rgba(16, 185, 129, 0.16)",
                border: `${isVertical ? 1 : 1.5}px solid rgba(52, 211, 153, 0.4)`,
                color: themeKey === "editorial" ? "#047857" : "#6ee7b7",
                fontSize: isVertical ? 25 : 31.5,
                fontWeight: 700,
              }}
            >
              {item.metric}
            </span>
          ) : null}
        </div>

        {/* Headline */}
        <div
          style={{
            fontSize: isVertical ? 52 : 69,
            fontWeight: 800,
            color: t.textPrimary,
            lineHeight: 1.32,
            marginBottom: isVertical ? 26 : 39,
            maxWidth: "96%",
          }}
        >
          {item.headline}
        </div>

        {/* Accent divider */}
        <div
          style={{
            width: isVertical ? 84 : 126,
            height: isVertical ? 5 : 7.5,
            borderRadius: 999,
            background: t.accent,
            marginBottom: isVertical ? 24 : 36,
          }}
        />

        {/* Summary */}
        <div
          style={{
            fontSize: isVertical ? 34 : 45,
            color: t.textSecondary,
            lineHeight: 1.65,
            fontWeight: 450,
            maxWidth: "96%",
          }}
        >
          {item.summary}
        </div>
      </div>

      {/* Bottom progress bar */}
      <div style={{ display: "flex", flexDirection: "column", gap: isVertical ? 10 : 15 }}>
        <div
          style={{
            width: "100%",
            height: isVertical ? 6 : 9,
            borderRadius: 999,
            background: t.accentSoft,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${segProgress}%`,
              height: "100%",
              background: t.accent,
              borderRadius: 999,
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};

const OutroSlide: React.FC<{
  title: string;
  footerNote: string;
  themeKey: "finance" | "tech" | "editorial";
  isVertical: boolean;
}> = ({ title, footerNote, themeKey, isVertical }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = THEMES[themeKey] || THEMES.finance;
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 120 } });

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        padding: isVertical ? "80px 64px" : "120px 180px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          opacity: enter,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: isVertical ? 20 : 30,
        }}
      >
        <div style={{ fontSize: isVertical ? 54 : 72, fontWeight: 800, color: t.textPrimary }}>
          {title}
        </div>
        <div style={{ width: isVertical ? 120 : 180, height: isVertical ? 5 : 7.5, borderRadius: 999, background: t.accent }} />
        <div style={{ fontSize: isVertical ? 28 : 36, color: t.textSecondary, maxWidth: "85%", lineHeight: 1.6 }}>
          {footerNote || "感谢观看 · 每日精选速递"}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const CaptionLayer: React.FC<{
  captions: { from: number; to: number; text: string }[];
  isVertical: boolean;
  themeKey: "finance" | "tech" | "editorial";
}> = ({ captions, isVertical, themeKey }) => {
  const frame = useCurrentFrame();
  const active = captions.find((item) => frame >= item.from && frame < item.to);
  if (!active) {
    return null;
  }
  const stroke = isVertical ? 5 : 6;
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", pointerEvents: "none" }}>
      <div
        style={{
          maxWidth: isVertical ? "88%" : "80%",
          marginBottom: isVertical ? 196 : 90,
          padding: isVertical ? "4px 10px" : "6px 15px",
          color: "#ffffff",
          fontSize: isVertical ? 36 : 48,
          lineHeight: 1.4,
          fontWeight: 700,
          letterSpacing: isVertical ? 0.5 : 0.75,
          textAlign: "center",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          WebkitTextStroke: `${stroke}px rgba(0, 0, 0, 0.92)`,
          paintOrder: "stroke fill",
          textShadow: isVertical ? "0 3px 10px rgba(0, 0, 0, 0.72)" : "0 4.5px 15px rgba(0, 0, 0, 0.72)",
        }}
      >
        {active.text}
      </div>
    </AbsoluteFill>
  );
};

export const NewsFlash: React.FC<NewsFlashProps> = (props) => {
  const { width, height, fps } = useVideoConfig();
  const isVertical = height > width;
  const themeKey: "finance" | "tech" | "editorial" =
    props.theme && THEMES[props.theme] ? props.theme : "finance";
  const t = THEMES[themeKey];
  const { introFrames, outroFrames, segments } = computeNewsFlashLayout(props, fps);
  const badge = props.badge || (themeKey === "tech" ? "科技前沿" : "财经速递");
  const subtitle = props.subtitle || "";
  const outroStart = segments.length > 0
    ? segments[segments.length - 1].from + segments[segments.length - 1].durationInFrames
    : introFrames;

  // 横屏和竖屏直接按 1080p 画布排版，其余输出尺寸沿用等比缩放。
  const designWidth = isVertical ? 1080 : 1920;
  const designHeight = isVertical ? 1920 : 1080;
  const scale = Math.min(width / designWidth, height / designHeight);
  const offsetX = (width - designWidth * scale) / 2;
  const offsetY = (height - designHeight * scale) / 2;
  const gridStroke = isVertical ? "1px" : "1.5px";

  return (
    <AbsoluteFill
      style={{
        fontFamily: FONT_FAMILY,
        background: `linear-gradient(135deg, ${t.bgFrom} 0%, ${t.bgTo} 100%)`,
        overflow: "hidden",
      }}
    >
      {props.audioFile ? <Audio src={staticFile(props.audioFile)} /> : null}

      <div
        style={{
          position: "absolute",
          top: offsetY,
          left: offsetX,
          width: designWidth,
          height: designHeight,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          willChange: "transform",   // 让 Chromium 按缩放后的分辨率栅格化，避免放大发虚
        }}
      >
      {/* Subtle geometric grid overlay */}
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${t.gridColor} ${gridStroke}, transparent ${gridStroke}), linear-gradient(90deg, ${t.gridColor} ${gridStroke}, transparent ${gridStroke})`,
          backgroundSize: isVertical ? "64px 64px" : "96px 96px",
        }}
      />

      {introFrames > 0 && (
        <Sequence from={0} durationInFrames={introFrames}>
          <IntroSlide
            title={props.title || "今日要闻速递"}
            subtitle={subtitle}
            badge={badge}
            themeKey={themeKey}
            isVertical={isVertical}
          />
        </Sequence>
      )}

      {segments.map((seg, i) => (
        <Sequence key={i} from={seg.from} durationInFrames={seg.durationInFrames}>
          <NewsItemSlide
            item={seg.item}
            index={seg.index}
            total={segments.length}
            durationInFrames={seg.durationInFrames}
            badge={badge}
            subtitle={subtitle}
            themeKey={themeKey}
            isVertical={isVertical}
          />
        </Sequence>
      ))}

      <Sequence from={outroStart} durationInFrames={outroFrames}>
        <OutroSlide
          title={props.title || "今日要闻速递"}
          footerNote={props.footerNote || "感谢观看"}
          themeKey={themeKey}
          isVertical={isVertical}
        />
      </Sequence>

      {props.captions && props.captions.length > 0 ? (
        <CaptionLayer captions={props.captions} isVertical={isVertical} themeKey={themeKey} />
      ) : null}
      </div>
    </AbsoluteFill>
  );
};

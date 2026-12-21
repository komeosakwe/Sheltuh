import type { CSSProperties, ReactNode } from "react";
import { DOTS_MARK, WORDMARK, type BrandMark } from "@/components/brand/marks";
import { storyTemplateTitleSize, type StoryCardTemplate } from "@/lib/story-card";

/**
 * One story template as Latte's "Story share · 1201" draws it (Figma 802:8933; 805:8933 Photo, 805:8934 Statement +
 * photo, 805:8935 Statement): 360 × 640 at `scale` 1, exported at 3 (1080 × 1920), its top 96 and bottom 112 kept
 * clear for Instagram. The same drawing serves the share screens' previews (in the browser, at 1× and scaled down
 * with CSS) and the exported JPEG (Satori, lib/server/story-card-render.tsx, at 3×), so the preview is the card.
 * Inline styles only, in the subset Satori reads: every box with more than one child is a flex box, and every piece
 * of text is its own block.
 *
 * The dashed "Link sticker zone" with the white SHELTUH.COM.AU sticker is a guide: the previews show it (as the
 * Figma does), the export leaves the space empty, since the sticker is added in Instagram by the person sharing.
 */

const ORANGE = "#ff4800";
const WHITE = "#ffffff";
const BLACK = "#000000";

export interface StoryArtText {
  /** The event's title, as written (the Statement headline sets it in capitals). */
  title: string;
  /** The Photo template's kicker: the category in capitals ("POP-UP"). */
  kicker: string;
  /** "Sat 20 Nov". */
  date: string;
  /** "Brunswick Town Hall". */
  venue: string;
}

export interface StoryArtProps {
  template: StoryCardTemplate;
  text: StoryArtText;
  /**
   * The event's photo: a URL (the previews, drawn with object-fit) or, for the export, a data URL already cropped to
   * the size it's drawn at (`photoStrip` for Statement + photo). Null for none: a photo template is drawn as Statement.
   */
  photo: string | null;
  /** The browser only: where the photo is centred (object-position, as the event's focus point). */
  photoPosition?: string;
  /** Statement + photo's strip, for the export: a data URL cropped to 312 × 120 at the scale. Else `photo` is used. */
  photoStrip?: string | null;
  /** 1 for the 360 × 640 drawing, 3 for the 1080 × 1920 export. */
  scale: number;
  /** The previews: show the Link sticker zone and its sticker (never on the export). */
  stickerZone?: boolean;
  /** The face names: the site's CSS faces in the browser, the registered fonts' names in Satori. */
  fonts: { sans: string; mono: string };
}

function MarkSvg({ mark, width, color }: { mark: BrandMark; width: number; color: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={mark.viewBox} width={width} height={width / mark.ratio} fill={color} aria-hidden="true">
      {mark.paths.map((d, index) => (
        <path key={index} d={d} />
      ))}
    </svg>
  );
}

/** Text as its own block (Satori: no inline runs). */
function Line({ style, children }: { style: CSSProperties; children: ReactNode }) {
  return <div style={{ display: "block", ...style }}>{children}</div>;
}

export default function StoryArt({ template: asked, text, photo, photoPosition, photoStrip, scale: s, stickerZone = false, fonts }: StoryArtProps) {
  const template: StoryCardTemplate = photo ? asked : "statement";
  const bold = (size: number, lineHeight: number, color: string): CSSProperties => ({
    fontFamily: fonts.sans,
    fontWeight: 700,
    fontSize: size * s,
    lineHeight,
    letterSpacing: -0.06 * size * s,
    color,
  });
  const mono = (size: number, color: string): CSSProperties => ({ fontFamily: fonts.mono, fontWeight: 400, fontSize: size * s, lineHeight: 1.3, color });
  const width = 360 * s;
  const height = 640 * s;
  const titleSize = storyTemplateTitleSize(text.title, template);
  // Satori rejects an undefined style value: the position only when there is one (the server's photos are cut already).
  const position: CSSProperties = photoPosition ? { objectPosition: photoPosition } : {};
  const imageFill: CSSProperties = { position: "absolute", top: 0, left: 0, width, height, objectFit: "cover", ...position };

  // Link sticker zone (keep clear): 56 tall, the full width.
  const zone = (
    <div
      data-sticker-zone={stickerZone ? "" : undefined}
      style={{
        display: "flex",
        position: "relative",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        height: 56 * s,
        borderRadius: 8 * s,
        border: stickerZone ? `${s}px dashed rgba(255, 255, 255, 0.6)` : "none",
      }}
    >
      {stickerZone ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8 * s, padding: `${8 * s}px ${16 * s}px`, borderRadius: 8 * s, background: WHITE }}>
          <Line style={{ ...bold(16, 0.9, BLACK) }}>↗</Line>
          <Line style={{ fontFamily: fonts.sans, fontWeight: 500, fontSize: 14 * s, lineHeight: 1.3, letterSpacing: -0.105 * s, color: BLACK }}>SHELTUH.COM.AU</Line>
        </div>
      ) : null}
    </div>
  );
  const spacer = (size: number) => <div style={{ display: "flex", flexShrink: 0, height: size * s }} />;
  const grow = <div style={{ display: "flex", flexGrow: 1, minHeight: 0 }} />;
  const frame: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    position: "relative",
    width,
    height,
    overflow: "hidden",
    paddingTop: 96 * s,
    paddingLeft: 24 * s,
    paddingRight: 24 * s,
    background: BLACK,
  };

  if (template === "photo" && photo) {
    return (
      <div data-story-template="photo" style={{ ...frame, paddingBottom: 112 * s }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- also drawn by Satori, where next/image can't apply */}
        <img src={photo} alt="" width={width} height={height} style={imageFill} />
        <div style={{ position: "absolute", top: 0, left: 0, width, height, background: "rgba(0, 0, 0, 0.6)" }} />
        <div style={{ display: "flex", position: "relative", flexShrink: 0, alignItems: "center", justifyContent: "space-between", width: "100%" }}>
          <Line style={{ ...bold(16, 0.9, WHITE), whiteSpace: "nowrap", minWidth: 0 }}>{text.kicker}</Line>
          <MarkSvg mark={DOTS_MARK} width={40 * s} color={ORANGE} />
          <Line style={{ ...mono(12, WHITE), whiteSpace: "nowrap" }}>{text.date}</Line>
        </div>
        {spacer(16)}
        <div style={{ display: "flex", position: "relative", flexDirection: "column", flexShrink: 0, gap: 8 * s, width: "100%" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Line style={bold(88, 0.88, WHITE)}>I’M</Line>
            <Line style={bold(88, 0.88, WHITE)}>GOING.</Line>
          </div>
          <Line style={bold(32, 1.2, ORANGE)}>SEE YOÜ THERE.</Line>
        </div>
        {spacer(32)}
        <div style={{ display: "flex", position: "relative", flexDirection: "column", flexShrink: 0, gap: 8 * s, width: "100%" }}>
          <Line style={{ ...bold(titleSize, 1.2, WHITE), wordBreak: "break-word" }}>{text.title}</Line>
          {text.venue ? <Line style={mono(14, WHITE)}>{text.venue}</Line> : null}
        </div>
        {grow}
        {zone}
        {spacer(16)}
        <div style={{ display: "flex", position: "relative", flexShrink: 0, alignItems: "center", justifyContent: "space-between", width: "100%" }}>
          <Line style={mono(12, WHITE)}>sheltuh.com.au</Line>
          <MarkSvg mark={WORDMARK} width={88 * s} color={ORANGE} />
        </div>
      </div>
    );
  }

  const header = (
    <div style={{ display: "flex", flexShrink: 0, alignItems: "center", justifyContent: "space-between", width: "100%", height: 25.594 * s }}>
      <MarkSvg mark={WORDMARK} width={88 * s} color={ORANGE} />
      <Line style={{ ...mono(12, ORANGE), whiteSpace: "nowrap" }}>{text.date}</Line>
    </div>
  );
  const dots = (
    <div style={{ display: "flex", flexShrink: 0, justifyContent: "flex-end", width: "100%", paddingTop: template === "statement-photo" ? 8 * s : 0 }}>
      <MarkSvg mark={DOTS_MARK} width={40 * s} color={ORANGE} />
    </div>
  );
  const headline = (
    <div style={{ display: "flex", flexDirection: "column", flexShrink: 0, width: "100%" }}>
      <Line style={bold(titleSize, 1.05, WHITE)}>SEE WHAT</Line>
      <Line style={{ ...bold(titleSize, 1.05, WHITE), wordBreak: "break-word" }}>{`[${text.title.toUpperCase()}]`}</Line>
      <Line style={bold(titleSize, 1.05, WHITE)}>IS COMING ÜP.</Line>
    </div>
  );
  const venue = text.venue ? <Line style={{ ...mono(14, WHITE), flexShrink: 0 }}>{text.venue}</Line> : null;

  if (template === "statement-photo" && photo) {
    const strip = photoStrip ?? photo;
    return (
      <div data-story-template="statement-photo" style={{ ...frame, paddingBottom: 112 * s }}>
        {header}
        {spacer(16)}
        <div style={{ display: "flex", flexShrink: 0, position: "relative", width: 312 * s, height: 120 * s, borderRadius: 8 * s, overflow: "hidden" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- also drawn by Satori, where next/image can't apply */}
          <img
            src={strip}
            alt=""
            width={312 * s}
            height={120 * s}
            style={{ width: 312 * s, height: 120 * s, objectFit: "cover", ...position }}
          />
        </div>
        {dots}
        {spacer(16)}
        {headline}
        {spacer(16)}
        {venue}
        {grow}
        {zone}
      </div>
    );
  }

  return (
    <div data-story-template="statement" style={{ ...frame, gap: 16 * s }}>
      {header}
      {dots}
      {headline}
      {venue}
      {zone}
    </div>
  );
}

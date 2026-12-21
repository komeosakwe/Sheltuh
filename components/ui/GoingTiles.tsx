"use client";

import { useState } from "react";
import DotsMark from "@/components/brand/DotsMark";
import UMark from "@/components/brand/UMark";
import { GOING_TILES, type GoingFiller, type GoingFillerSource } from "@/lib/going-display";
import { initialsFor } from "@/lib/initials";
import { responsivePhoto } from "@/lib/responsive-image";

/**
 * The going row's squares (the app's Avatar stack: rounded squares, each over the last, edged in the
 * surface's colour). `card`: an event card's 24px, radius 6, each 8px over the last, as the app draws
 * them (plain squares there: no initials at that size). `row`: the event page's Who's going row, 32px
 * with the logo radius (8), so a photo stays readable and a linked face is a 32px target, each only 4px
 * over the last so two-letter initials aren't cut (as the panel's faces).
 */
export type GoingTileSize = "card" | "row";

export const GOING_TILE_BOX: Record<GoingTileSize, string> = {
  card: "size-6 rounded-md",
  row: "size-8 rounded-dot",
};

/** Each square after the first sits over the one before: the app's 8px on a card, 4px in the row (initials). */
export const GOING_TILE_OVERLAP: Record<GoingTileSize, string> = { card: "-ml-2", row: "-ml-1" };

/**
 * The brand squares, in turn: cream with the orange dots (a black edge, so it shows on white and on the
 * row's cream), orange with a black Ü, black (white in Dark) with the dots.
 */
const BRAND_TILES = [
  { fill: "bg-brand-cream text-signal border border-foreground", mark: "dots" },
  { fill: "bg-signal text-ink", mark: "u" },
  { fill: "bg-foreground text-background", mark: "dots" },
] as const;

/** The photo's crop across the three squares, left to right, so they read as one picture. */
const PHOTO_X = ["0%", "50%", "100%"] as const;

/** Where in the row the photo filler's photo is shown (the box's width, for the browser's pick of copy). */
const PHOTO_SIZES: Record<GoingTileSize, string> = { card: "24px", row: "32px" };

/**
 * The squares that fill a going row out to GOING_TILES when there aren't enough faces (docs: lib/going-display.ts).
 * Decorative (aria-hidden): the row's words carry the meaning. `from` is the first filler square's place in the
 * row (the faces before it), so the overlap, the photo's crop and the host's logo follow on from them.
 */
export default function GoingFillerTiles({
  filler,
  source,
  from,
  size,
  ring,
}: {
  filler: GoingFiller;
  source: GoingFillerSource;
  /** How many faces come before the filler on the row (0: the filler is the whole row). */
  from: number;
  size: GoingTileSize;
  /** The edge between squares: a ring in the surface's own colour. */
  ring: string;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const count = Math.max(0, GOING_TILES - from);
  if (count === 0) return null;

  const photoUrl = filler === "photo" && source.imageUrl && failedPhoto !== source.imageUrl ? source.imageUrl : null;
  const photo = photoUrl ? responsivePhoto(photoUrl, PHOTO_SIZES[size]) : null;
  // No photo to crop (poster art, or it failed): the brand squares.
  const kind: GoingFiller = filler === "photo" && !photo ? "brand" : filler;
  const logoUrl = source.organiserLogoThumbUrl && failedLogo !== source.organiserLogoThumbUrl ? source.organiserLogoThumbUrl : null;

  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const place = from + i;
        // A card's square under the next one shows only its left 16px: its mark is centred there.
        const covered = size === "card" && i < count - 1 ? "pr-2" : "";
        const box = `relative flex shrink-0 items-center justify-center overflow-hidden ${GOING_TILE_BOX[size]} ${ring} ${
          place > 0 ? GOING_TILE_OVERLAP[size] : ""
        }`;

        if (kind === "photo" && photo && photoUrl) {
          const y = source.imageFocus ? `${source.imageFocus.y}%` : "50%";
          return (
            <span key={place} aria-hidden="true" data-going-filler="photo" className={`${box} bg-ink`.replace(/\s+/g, " ").trim()}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the event's own photo (local ones resized by responsivePhoto); decorative */}
              <img
                src={photo.src}
                srcSet={photo.srcSet}
                sizes={photo.sizes}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setFailedPhoto(photoUrl)}
                style={{ objectPosition: `${PHOTO_X[place % PHOTO_X.length]} ${y}` }}
                className="size-full object-cover grayscale"
              />
              {/* The orange duotone: the photo's lights go orange and its darks stay black. */}
              <span className="absolute inset-0 bg-signal mix-blend-multiply" />
            </span>
          );
        }

        if (kind === "host") {
          if (place === 0) {
            return (
              <span
                key={place}
                aria-hidden="true"
                data-going-filler="host-logo"
                className={`${box} ${logoUrl ? "bg-paper" : `bg-foreground text-background ${covered}`}`.replace(/\s+/g, " ").trim()}
              >
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a same-origin API image, already sized by the server
                  <img
                    src={logoUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailedLogo(logoUrl)}
                    className="size-full object-cover"
                  />
                ) : (
                  // One letter in the card's 24px square, both initials in the row's 32px.
                  <span className="text-xs leading-none font-semibold">
                    {size === "card" ? Array.from(initialsFor(source.organiserName))[0] : initialsFor(source.organiserName)}
                  </span>
                )}
              </span>
            );
          }
          return (
            <span
              key={place}
              aria-hidden="true"
              data-going-filler="host-open"
              className={`${box} border-2 border-dashed border-muted bg-background`.replace(/\s+/g, " ").trim()}
            />
          );
        }

        const tile = BRAND_TILES[i % BRAND_TILES.length];
        return (
          <span key={place} aria-hidden="true" data-going-filler="brand" className={`${box} ${covered} ${tile.fill}`.replace(/\s+/g, " ").trim()}>
            {tile.mark === "u" ? (
              <UMark className={size === "card" ? "h-4 w-auto" : "h-5 w-auto"} />
            ) : (
              <DotsMark size={size === "card" ? "xs" : "sm"} />
            )}
          </span>
        );
      })}
    </>
  );
}

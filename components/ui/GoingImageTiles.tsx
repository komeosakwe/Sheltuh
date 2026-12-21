"use client";

import { useState } from "react";
import GoingBrandTiles from "@/components/ui/GoingBrandTiles";
import { goingTileBox, tidyClasses, type GoingTileSize, type GoingFillerSource } from "@/lib/going-display";
import { initialsFor } from "@/lib/initials";
import { responsivePhoto } from "@/lib/responsive-image";

/** The photo's crop across the three squares, left to right, so they read as one picture. */
const PHOTO_X = ["0%", "50%", "100%"] as const;

/** Where in the row the photo filler's photo is shown (the box's width, for the browser's pick of copy). */
const PHOTO_SIZES: Record<GoingTileSize, string> = { card: "24px", row: "32px" };

/**
 * The `photo` and `host` fillers: they load an image, so they're client-side to fall back when it fails
 * (the photo to the brand squares, the host's logo to its initials). Only GoingFillerTiles renders these.
 */
export default function GoingImageTiles({
  filler,
  source,
  from,
  count,
  size,
  ring,
  afterYou = false,
}: {
  filler: "photo" | "host";
  source: GoingFillerSource;
  from: number;
  count: number;
  size: GoingTileSize;
  ring: string;
  /** After the viewer's orange "you" square: passed to the brand squares (the photo's fallback). */
  afterYou?: boolean;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);

  if (filler === "photo") {
    const photoUrl = source.imageUrl && failedPhoto !== source.imageUrl ? source.imageUrl : null;
    // No photo to crop (poster art, or it failed): the brand squares.
    if (!photoUrl) return <GoingBrandTiles from={from} count={count} size={size} ring={ring} afterYou={afterYou} />;
    const photo = responsivePhoto(photoUrl, PHOTO_SIZES[size]);
    const y = source.imageFocus ? `${source.imageFocus.y}%` : "50%";
    return (
      <>
        {Array.from({ length: count }, (_, i) => {
          const place = from + i;
          return (
            <span key={place} aria-hidden="true" data-going-filler="photo" className={tidyClasses(`${goingTileBox(size, place, ring)} bg-ink`)}>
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
        })}
      </>
    );
  }

  const logoUrl = source.organiserLogoThumbUrl && failedLogo !== source.organiserLogoThumbUrl ? source.organiserLogoThumbUrl : null;
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const place = from + i;
        const box = goingTileBox(size, place, ring);
        if (place === 0) {
          // A card's square under the next one shows only its left 16px: its letter is centred there.
          const covered = size === "card" && i < count - 1 ? "pr-2" : "";
          return (
            <span
              key={place}
              aria-hidden="true"
              data-going-filler="host-logo"
              className={tidyClasses(`${box} ${logoUrl ? "bg-paper" : `bg-foreground text-background ${covered}`}`)}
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
            className={tidyClasses(`${box} border-2 border-dashed border-muted bg-background`)}
          />
        );
      })}
    </>
  );
}

"use client";

import { useState } from "react";
import EventArt from "@/components/EventArt";
import { assignPoster } from "@/lib/live/assign-poster";

/**
 * An organiser's cover across the top of their profile
 * (docs/design/organiser-profile.md §4.1; the owner's drawing, Dec 2026): a
 * 7:2 strip from edge to edge of the screen, square-cornered, at most 360px
 * tall (from about 1260px wide it trims a little off the top and bottom).
 * Nothing is ever written on it, and it's decorative (`alt=""`): the h1 below
 * names the organiser. With no cover, or one that fails (a takedown before a
 * cached page catches up, or the network), the same strip holds one of the
 * brand patterns events without a photo get, always the same one for the same
 * organiser. `smallUrl` (1120 px) is offered beside `url` (2240 px) when there
 * is one; the demo's sample photos have none.
 */
export default function OrganiserCover({
  organiserId,
  url,
  smallUrl,
}: {
  organiserId: string;
  url?: string;
  smallUrl?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const shownUrl = url && failedUrl !== url ? url : null;

  return (
    <div data-organiser-cover="" className="relative aspect-7/2 max-h-90 w-full overflow-hidden bg-surface">
      {shownUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- a same-origin API image, already sized (2240/1120 px) and versioned by the server
        <img
          src={shownUrl}
          srcSet={smallUrl ? `${smallUrl} 1120w, ${shownUrl} 2240w` : undefined}
          sizes={smallUrl ? "100vw" : undefined}
          width={2240}
          height={640}
          alt=""
          loading="eager"
          fetchPriority="high"
          decoding="async"
          // On a server-rendered page the image can fail before React attaches
          // onError; catch that here so the pattern still shows. A width of 0
          // isn't proof (with a srcset, a loaded photo can read 0: see EventArt),
          // so decode() decides: it rejects only for a photo that can't be shown.
          ref={(img) => {
            if (!img || !img.complete || !img.currentSrc || img.naturalWidth > 0) return;
            const src = img.currentSrc;
            img.decode().catch(() => {
              // Also rejects when the browser moves on to the other copy: that one's own load or error decides.
              if (img.complete && img.currentSrc === src && img.naturalWidth === 0) setFailedUrl(shownUrl);
            });
          }}
          onError={() => setFailedUrl(shownUrl)}
          className="absolute inset-0 size-full object-cover object-center"
        />
      ) : (
        // 1px past the strip on every side, so the edge EventArt gives a pattern in the page's own colour isn't drawn
        // as a box across the screen. No initial in it (`title`): the strip would cut it in half.
        <div className="absolute -inset-px">
          <EventArt poster={assignPoster(organiserId)} title="" className="size-full" />
        </div>
      )}
    </div>
  );
}

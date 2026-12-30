"use client";

import { useEffect, useState } from "react";
import type { GetToken } from "@/lib/api/client";
import { fetchLibraryCover } from "@/lib/api/organisers";

type State = { url: string; objectUrl: string | null };

/**
 * A library banner for an admin, hidden ones included (those need the
 * admin's token, so it's fetched with it and shown from an object URL,
 * revoked when it changes or leaves), as AdminOrganiserCover.
 */
export default function AdminLibraryCoverImage({
  url,
  alt,
  getToken,
  className = "",
}: {
  /** The banner's `smallUrl`. */
  url: string;
  alt: string;
  getToken: GetToken;
  className?: string;
}) {
  const [loaded, setLoaded] = useState<State | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    fetchLibraryCover(url, getToken, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ url, objectUrl });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ url, objectUrl: null });
      },
    );
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, getToken]);

  const current = loaded && loaded.url === url ? loaded : null;
  const frame = `aspect-7/2 w-full overflow-hidden rounded-control border border-surface-border bg-surface ${className}`;
  if (!current || !current.objectUrl) {
    return (
      <span className={`${frame} flex items-center justify-center px-2 text-center text-xs text-muted`}>
        {current ? "Couldn’t load this banner" : "Loading…"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a local object URL (a hidden banner needs the admin's token)
    <img src={current.objectUrl} alt={alt} width={1120} height={320} className={`${frame} object-cover`} />
  );
}

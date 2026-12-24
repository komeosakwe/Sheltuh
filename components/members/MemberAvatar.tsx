"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";
import InitialsAvatar from "@/components/ui/InitialsAvatar";
import type { GetToken } from "@/lib/api/client";
import { useAvatarObjectUrl } from "./useAvatarObjectUrl";

const SIZE_CLASS = { md: "size-8", face: "size-9", nav: "size-10", card: "size-12", lg: "size-24 sm:size-32", sidebar: "size-28" } as const;

/**
 * A member's photo in the avatar's circle (the rules' Shape board), or their
 * initials when there's none, it can't be seen or it hasn't
 * loaded yet. Decorative (`alt=""`): the name beside it is what's read.
 *
 * `lazy`: fetched only once it scrolls near the viewport (a long Who's Going
 * list fetches only the rows people see).
 *
 * `fallback="placeholder"`: a plain cream circle instead of the initials (the account's own avatar in
 * the avatar menu and the phone drawer, as the "Navigation" board draws it). An element: that, filling
 * the avatar's box (the account sidebar's orange initial).
 *
 * `shape="rounded"`: the photo, and the initials without one, in a rounded square (radius 8) rather
 * than the circle (the account sidebar, Latte's 1201 frames; Who's going's faces and list, as the app
 * draws them, owner 21 Dec 2026).
 */
export default function MemberAvatar({
  name,
  url,
  getToken,
  size = "md",
  index = 0,
  lazy = false,
  fallback = "initials",
  shape = "circle",
}: {
  name: string;
  /** `avatarUrl` / `avatarThumbUrl` from the API; unset: initials. */
  url?: string;
  getToken?: GetToken;
  size?: keyof typeof SIZE_CLASS;
  /** The row's place in its list, for the initials' fill. */
  index?: number;
  lazy?: boolean;
  fallback?: "initials" | "placeholder" | ReactElement;
  shape?: "circle" | "rounded";
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!lazy);

  useEffect(() => {
    if (visible || !url) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      // Nothing to watch with: load it now rather than never.
      queueMicrotask(() => setVisible(true));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, url]);

  const src = useAvatarObjectUrl(url, getToken, visible);

  return (
    <span ref={ref} aria-hidden="true" className={`flex shrink-0 ${SIZE_CLASS[size]}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL (the photo needs the bearer token)
        <img src={src} alt="" data-member-photo="" className={`size-full object-cover ${shape === "rounded" ? "rounded-control" : "rounded-full"}`} />
      ) : typeof fallback !== "string" ? (
        fallback
      ) : fallback === "placeholder" ? (
        <span data-avatar-placeholder="" className={`size-full bg-avatar-placeholder ${shape === "rounded" ? "rounded-control" : "rounded-full"}`} />
      ) : (
        <InitialsAvatar name={name} index={index} size={size} shape={shape === "rounded" ? "square" : "circle"} />
      )}
    </span>
  );
}

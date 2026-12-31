"use client";

import Link from "next/link";
import { useState, type MouseEvent } from "react";
import { photoMarkClass, photoMarkLabelClass, photoMarkTargetClass } from "@/components/ui/Button";
import { withNext } from "@/lib/safe-next-path";
import type { SaveTarget } from "./favourites-store";
import { useFavourites } from "./FavouritesProvider";
import HeartIcon from "./HeartIcon";

export type SaveButtonVariant = "overlay" | "glass" | "plain" | "photo";

/**
 * The 44px+ hit area and the visible mark, per variant and state. Saved, the heart fills Signal
 * Orange (the rules' card anatomy: "outline → filled orange"; a non-text mark, 3.4:1 on white).
 */
function classes(variant: SaveButtonVariant, saved: boolean, onPoster: boolean) {
  const heart = saved ? "text-signal" : "";
  switch (variant) {
    // The event page's photo, in its top-right corner beside Share (owner, 27 Nov 2026: Option A): the page's one Save.
    case "photo":
      return {
        target: `group/save ${photoMarkTargetClass}`,
        mark: photoMarkClass("save", onPoster),
        icon: `size-5 shrink-0 sm:size-4 ${heart}`.trim(),
      };
    case "plain":
      return {
        target: "group/save flex size-11 items-center justify-center text-foreground",
        mark: null,
        icon: `size-5 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active/save:scale-90 ${heart}`.trim(),
      };
    // An event card's photo corner (the rules' card anatomy and icon button): a 32px white
    // rounded square with a black heart, in a 48px target, and a 40px one from 1024px with a fine
    // pointer (brand-supplement.md §1.4). A 1px ink edge keeps the square clear of cream poster letters
    // (the scene word, docs/design/motion.md) and pale photos.
    // White and black in both themes (it sits on a photo, which can be dark or light): the mark pins
    // its tokens to Light (data-surface="paper", below), so its cream hover is cream in Dark too, not
    // Dark's near-black under the black heart; `!` because that unlayered rule paints the mark white.
    // Keyboard focus rings the mark, black on a white gap that shows on any photo (never orange); the
    // target's outline is `outline-hidden`, which forced colours still paint (the ring isn't drawn there).
    case "overlay":
      return {
        target: "group/save flex size-12 items-center justify-center rounded-control focus-visible:outline-hidden! lg-fine:size-10",
        mark: "flex size-8 items-center justify-center rounded-control bg-paper text-ink ring-1 ring-ink motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active/save:scale-90 group-hover/save:bg-hover! group-focus-visible/save:ring-2 group-focus-visible/save:ring-ink group-focus-visible/save:ring-offset-2 group-focus-visible/save:ring-offset-paper",
        icon: `size-5 ${heart}`.trim(),
      };
    // The This weekend card's photo corner (owner's mockup, 8 Nov 2026): a 32px rounded square of
    // dimmed glass with a white edge and heart, in the same 44px target, with the overlay's focus ring.
    case "glass":
      return {
        target: "group/save flex size-11 items-center justify-center rounded-control focus-visible:outline-hidden!",
        mark: `flex size-8 items-center justify-center rounded-control border border-paper/90 text-paper backdrop-blur-sm motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active/save:scale-90 group-focus-visible/save:ring-2 group-focus-visible/save:ring-ink group-focus-visible/save:ring-offset-2 group-focus-visible/save:ring-offset-paper ${
          // At least 45% ink, so the white heart and edge keep 3.3:1 even over a white poster (WCAG 1.4.11).
          saved ? "bg-ink/65" : "bg-ink/45 group-hover/save:bg-ink/60"
        }`,
        icon: "size-4.5",
      };
  }
}

/**
 * The save heart (docs/design/favourites-analytics.md §5.2). A toggle button
 * with a fixed name, "Save {title}", and `aria-pressed` for the state (the
 * spec's choice: one pattern, never a changing name as well). Signed out in
 * live mode it's a link to sign in that comes back and finishes the save.
 * While auth or the ids are loading it looks unsaved, is `aria-disabled` and
 * ignores taps. Renders nothing without a FavouritesProvider.
 */
export default function SaveButton({
  event,
  variant,
  className = "",
  onPoster = false,
}: {
  event: SaveTarget;
  variant: SaveButtonVariant;
  className?: string;
  /** `photo` only: the event has no photo, just the generated poster, so the white mark gets a faint edge. */
  onPoster?: boolean;
}) {
  const favourites = useFavourites();
  // A saving tap, not saved state loading: only then does the fill settle in (docs/design/motion.md, "Save"), so a
  // page of saved cards never all move at once. Unsaving is instant, and clears it for the next tap.
  const [justSaved, setJustSaved] = useState(false);
  const saved = favourites?.status === "ready" && favourites.isSaved(event.id);
  if (justSaved && !saved) setJustSaved(false);
  if (!favourites) return null;

  const c = classes(variant, saved, onPoster);
  const settle = justSaved && saved;
  // The photo's mark carries its word from 640px; "Save" whether or not it's saved (the fixed name, §5.2).
  const content = c.mark ? (
    // Paper and ink in both themes for the white marks (not the glass one, which paints its own dim fill).
    <span className={c.mark} data-surface={variant === "photo" || variant === "overlay" ? "paper" : undefined}>
      <HeartIcon filled={saved} settle={settle} className={c.icon} />
      {variant === "photo" && <span className={photoMarkLabelClass}>Save</span>}
    </span>
  ) : (
    <HeartIcon filled={saved} settle={settle} className={c.icon} />
  );

  if (favourites.signedOut) {
    return (
      <Link
        href={withNext("/login", `/events/${event.slug}?save=1`)}
        // One on every card: prefetching the sign-in page for each is a request per card that's seldom used.
        prefetch={false}
        aria-label={`Sign in to save ${event.title}`}
        className={`${c.target} ${className}`.trim()}
      >
        {content}
      </Link>
    );
  }

  // "error" stays operable: a tap explains the ids couldn't load and offers Try again.
  const waiting = favourites.status === "auth-loading" || favourites.status === "loading" || favourites.status === "idle";

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    if (waiting) {
      e.preventDefault();
      return;
    }
    if (!saved) setJustSaved(true);
    favourites?.toggle(event);
  }

  return (
    <button
      type="button"
      aria-label={`Save ${event.title}`}
      aria-pressed={saved}
      aria-disabled={waiting ? true : undefined}
      onClick={handleClick}
      data-save-variant={variant}
      // No faded look: loading is a wait, not a refusal (§5.2).
      className={`${c.target} aria-disabled:cursor-wait aria-disabled:opacity-100 ${className}`.trim()}
    >
      {content}
    </button>
  );
}

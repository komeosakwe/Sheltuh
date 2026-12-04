import { COMMUNITY_COLLAGE } from "@/components/community/community-content";
import { ORGANISERS_LEDE } from "@/components/organisers/organisers-content";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import type { EventCategory, EventPoster } from "@/lib/types";

/**
 * Static art and copy for the home page. Each image slot shows its poster
 * art (in the brand colourways, docs/design/brand-direction-one.md §8.2)
 * until an `imageUrl` is set (put the file in public/home/, see its README);
 * the slot's ratio is fixed, so adding a photo changes no layout.
 */
export interface HomeArt {
  poster: EventPoster;
  imageUrl?: string;
}

/**
 * The home h1, the slogan on the banner (Latte's 1203 frames): FIND YOÜR / NEXT THING. (two
 * lines at every width; banner-slogan sets the capitals). The Ü is the
 * brand's, for display headlines only (the rules' "Ü in headlines only"), so
 * the h1 shows these lines through BrandU, hidden from screen readers, and
 * reads `HOME_TITLE` instead.
 */
export const HOME_TITLE_LINES: readonly [string, string] = ["Find yoür", "next thing."];

/** The h1's text and accessible name: "Find your next thing.". */
export const HOME_TITLE = "Find your next thing.";

/** The line under the h1 (the proposal's and the 1203 frames', word for word). */
export const HOME_LEDE = "Curated creative events. See who’s going.";

/*
 * Promotional photos (owner, 23 Oct 2026: "avoid reusing the same DJ and market photos across
 * the hero, event listings and organiser section"). public/events/ has six licensed photos (see
 * its README), each also a sample event's image; street-market (no upcoming sample event uses it)
 * is the For organisers banner. Events always keep their own image.
 */

/** "After dark" (the guide card): there's no guide content yet, so this points at the map. */
export const HOME_GUIDE: HomeArt & {
  eyebrow: string;
  title: string;
  cta: { label: string; href: string };
} = {
  eyebrow: "Map guide",
  title: "Australia after dark, mapped",
  cta: { label: "Open the map", href: "/map" },
  imageUrl: "/events/street-market.jpg",
  poster: { pattern: "grid", background: "#fffae7", primary: "#000000", secondary: "#ff4800" },
};

/** For organisers: a street market (no upcoming sample event uses it; see above). */
export const HOME_CREATORS: HomeArt = {
  imageUrl: "/events/street-market.jpg",
  poster: { pattern: "curtain", background: "#000000", primary: "#ff4800", secondary: "#000000" },
};

/**
 * The banner's last slide, For organisers (the 1203 dev notes, 953:7901): the tag, the title, one line and Get
 * started to the For organisers page. The frame's own body line and photo weren't readable from Figma when this was
 * built, so the line is the For organisers page's lede and the photo its street market (HOME_CREATORS, the
 * organisers' photo in the repo), until the frame's are confirmed.
 */
export const HOME_ORGANISERS_SLIDE = {
  tag: "For organisers",
  title: "Your event. The right crowd.",
  line: ORGANISERS_LEDE,
  cta: { label: "Get started", href: ORGANISERS_HREF },
  art: HOME_CREATORS,
} as const;

/**
 * The portraits in Find your people's "A look inside" card
 * (components/home/CommunitySection.tsx): five illustrative Unsplash photos of people seen from behind
 * (public/home/people/, see public/home/README.md), shown in demo and live
 * alike as overlapping circles. They're illustration, never attendees: the
 * card shows no photo caption (owner, 31 Oct 2026).
 */
export const COMMUNITY_SAMPLE_FACES: readonly string[] = [1, 2, 3, 4, 5].map((n) => `/home/people/person-${n}.webp`);

/** A scene card's filler photo: a licensed photo (public/events/README.md) and its blurred placeholder. */
export interface SceneFiller {
  src: string;
  blurDataURL: string;
}

/** A /community collage photo (its licensed file and blurred placeholder), by file. */
function collagePhoto(src: string): SceneFiller {
  const photo = COMMUNITY_COLLAGE.flat().find((item) => item.src === src);
  if (!photo) throw new Error(`${src} isn't a collage photo`);
  return { src: photo.src, blurDataURL: photo.blurDataURL };
}

/**
 * Find your people's three scene cards (components/home/SceneCards.tsx), in order: the owner's
 * mockup's Music, Art and Fashion as the real categories Live music, Art and Pop-ups, each with
 * its short line. Names come from the category row (HOME_CATEGORIES). `filler`: the photo a card
 * shows whenever it has no lead event photo (no upcoming event, a lead without a photo, loading or
 * failed), so a card is never a grey tile (owner request, Round 2).
 */
export const COMMUNITY_SCENES: readonly { category: EventCategory; line: string; filler: SceneFiller }[] = [
  { category: "live-music", line: "Join the moment", filler: collagePhoto("/events/record-shop-dj.jpg") },
  { category: "art", line: "Find your crowd", filler: collagePhoto("/events/gallery-opening.jpg") },
  { category: "pop-up", line: "Meet the scene", filler: collagePhoto("/events/vintage-market-stall.jpg") },
];

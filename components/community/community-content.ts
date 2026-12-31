/**
 * /community's words (redesign PR 3): the proposal's, word for word, except where docs §7 and the
 * manager's decisions say otherwise (only the steps that exist; no follows, scenes or counts).
 */

/** The h1 as drawn (FIND YOÜR / PEOPLE.), shown through BrandU, and the sentence it's read as. */
export const COMMUNITY_TITLE_LINES: readonly [string, string] = ["Find yoür", "people."];
export const COMMUNITY_TITLE = "Find your people.";

export const COMMUNITY_LEDE = "The people and creative scenes behind the events — across music, art, fashion and culture.";

/** A panel's line under its title (the proposal: Instrument SemiBold, muted, about 20px). */
export const PANEL_LINE = "mt-2 text-xl leading-7 font-semibold text-muted";

export const LOCAL_DISCOVERY = {
  title: "Local discovery",
} as const;

/** The owner's newer "Your visibility, your choice" card (13 Nov 2026). */
export const WHO_SEES_YOU = {
  title: "Your visibility, your choice",
  body: "Who’s going is opt-in for each event.",
  points: [
    { icon: "eye", text: "Browse without joining the list" },
    { icon: "message", text: "Message eligible attendees when available" },
  ],
  link: { label: "How Who’s going works", href: "/privacy#whos-going" },
} as const;

export const SCENES_TITLE = "Scenes by city";

/** The join banner's one line: the hero has the title, and the visibility card has the choice. */
export const JOIN_TITLE = "See who’s going.";

/**
 * The hero's collage: licensed photos only, never the proposal's people photos, each used once (the
 * audit flagged repeats): eleven, in two staggered rows. Decorative. Four are the owner's own event
 * photos (public/brand/owner-collage-*.webp: a singer under orange light, a crowd filming a performer,
 * people dancing on stage by a red wall, a performer in a circle of the crowd; public/events/README.md,
 * "Brand photos"), square 512px crops; the other seven are Unsplash stock (public/events/README.md,
 * public/home/README.md) until the owner sends more.
 *
 * `blurDataURL`: each photo's own colours, shown blurred until it loads (Round 2: no grey boxes on
 * a slow connection). 8px on the longest side, WebP, made once with sharp, from the repo root:
 *   node -e 'require("sharp")("public"+process.argv[1]).resize(8,8,{fit:"inside"}).webp({quality:40})
 *     .toBuffer().then((b)=>console.log("data:image/webp;base64,"+b.toString("base64")))' /events/street-market.jpg
 * Re-run it for a photo whenever that photo changes.
 */
export const COMMUNITY_COLLAGE: readonly (readonly { src: string; width: number; height: number; blurDataURL: string }[])[] = [
  [
    {
      src: "/events/street-market.jpg",
      width: 1440,
      height: 1440,
      blurDataURL: "data:image/webp;base64,UklGRlAAAABXRUJQVlA4IEQAAADQAQCdASoIAAgAA4BaJZgCdAD0rDH/AAD+YMM02hGf+Ctqskz2LxrZx1eLrW+v0NuRG8PC8/AaR+N9jJpUbdkjlcAAAA==",
    },
    {
      src: "/brand/owner-collage-singer.webp",
      width: 512,
      height: 512,
      blurDataURL: "data:image/webp;base64,UklGRl4AAABXRUJQVlA4IFIAAADwAQCdASoIAAgAA4BaJbACdAEWPJ5rz4AA/OAU2XA1O5b/3vctKF2bqfBVkZdG07NcjWqlk+vksoXDuECHvqv4FHAH9TV6Ae94PunouI5agAAA",
    },
    {
      src: "/events/gallery-opening.jpg",
      width: 724,
      height: 522,
      blurDataURL: "data:image/webp;base64,UklGRkIAAABXRUJQVlA4IDYAAADQAQCdASoIAAYAA4BaJZQCdAEOu0QeAAD+rN96w/gipbyUaE+V4D+ByUJRaKxK9uNhkXoQAAA=",
    },
    {
      src: "/brand/owner-collage-crowd-phones.webp",
      width: 512,
      height: 512,
      blurDataURL: "data:image/webp;base64,UklGRj4AAABXRUJQVlA4IDIAAACwAQCdASoIAAgAA4BaJZwAAlqvIRQAAP70uC0KactS8E7+DK2bQw92kxKW5v6V+gAAAA==",
    },
    {
      src: "/events/dj-crate-digging.jpg",
      width: 1920,
      height: 1281,
      blurDataURL: "data:image/webp;base64,UklGRkQAAABXRUJQVlA4IDgAAACwAQCdASoIAAUAA4BaJbACdAD0cgEQAP70nsbJjNBW6PDZ/PYkiV/vGuS+Ur1jVG9V/l81rBeAAA==",
    },
    {
      src: "/brand/owner-collage-dancing.webp",
      width: 512,
      height: 512,
      blurDataURL: "data:image/webp;base64,UklGRkYAAABXRUJQVlA4IDoAAACwAQCdASoIAAgAA4BaJQBdgB6WmsoAAP70nfcKlCWih3IU1crNTns09fe7tsq0mYgAn8zz0kLtEXAA",
    },
  ],
  [
    {
      src: "/events/vintage-market-stall.jpg",
      width: 760,
      height: 507,
      blurDataURL: "data:image/webp;base64,UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoIAAUAA4BaJZwAApz9zgAA/niOp6Ic5plUQtejzAbtAhYEAAA=",
    },
    {
      src: "/brand/owner-collage-crowd-circle.webp",
      width: 512,
      height: 512,
      blurDataURL: "data:image/webp;base64,UklGRjwAAABXRUJQVlA4IDAAAACwAQCdASoIAAgAA4BaJZQAAp1tWr+AAP71nbm0TmLS3T6x14JMq0+aqyyBsYrAAAA=",
    },
    {
      src: "/events/record-shop-dj.jpg",
      width: 1080,
      height: 720,
      blurDataURL: "data:image/webp;base64,UklGRkIAAABXRUJQVlA4IDYAAADQAQCdASoIAAUAA4BaJbACdAD0jPJKIAD+9aHw+WloOst9woWbRePJA85yZyCFI7XW2cXgAAA=",
    },
    {
      src: "/home/people/person-5.webp",
      width: 320,
      height: 320,
      blurDataURL: "data:image/webp;base64,UklGRlwAAABXRUJQVlA4IFAAAAAQAgCdASoIAAgAA4BaJbACdEf/gbojkRjQAPhi76Rrw4nvWK7NAl6GrDYyDVtMctxjA5ac/oPrSta0/k/N/8DBzoxNq/cGqPW/WK1nsAAAAA==",
    },
    {
      src: "/events/jazz-drummer.webp",
      width: 768,
      height: 512,
      blurDataURL: "data:image/webp;base64,UklGRjwAAABXRUJQVlA4IDAAAACwAQCdASoIAAUAA4BaJYwCdADx+HEAAP7vK19KXZy5QM0ObwXnUjXX/IWCPWWYAAA=",
    },
  ],
];

/**
 * Scenes by city's photo: the owner's own photo of a performer at the centre of a crowd's circle, phones up
 * (public/events/README.md, "Brand photos"), cropped to the slot's 5:4 so it's shown whole at every width.
 */
export const SCENES_PHOTO = { src: "/brand/owner-crowd-circle-scenes.webp", width: 1520, height: 1216 } as const;

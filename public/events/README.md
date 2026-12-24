Drop event photos here as `<slug>.jpg` (e.g. `neon-static.jpg`), ideally square, ~1200px,
then reference it from `lib/sample-photos.ts` (`PHOTO_BY_SLUG` or `LIVE_MUSIC_PHOTOS`).
Sample events without a listed photo show the generated poster art. Only use images you have the rights to.

## Photo sources

Record where every photo came from and its licence here before deploying. A photo whose
metadata shows a stock-library credit (Getty/iStock) at preview size is NOT licensed for
the site: the "horn band" image was removed for that reason.

On 8 Nov 2026 all six photos below (previously received from the owner without provenance)
were replaced with free stock photos from Unsplash (owner decision). Each was downloaded from
Unsplash's own image CDN (`images.unsplash.com/<image id>`), cropped and resized with sharp to
the old file's exact dimensions (so no code or layout changed), and saved without EXIF/GPS/XMP
metadata. The `sha256` is of the committed file.

**Licence:** Unsplash License, <https://unsplash.com/license> (checked 8 Nov 2026): free to use,
including for commercial purposes, "without permission from or attributing the photographer or
Unsplash"; attribution is appreciated, not required. Limits that matter to us: photos can't be
sold unaltered, or used to build a competing photo service. The licence covers the photograph
only: it gives no model release (people's likeness) and no trademark/artwork clearance, which is
why these were picked without identifiable faces or legible logos.

| File | Used on the site | Source page | Image id | Photographer | People (identifiable?) | Logos / artworks visible | sha256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `dj-crate-digging.jpg` (1920×1281) | /community hero collage (`COMMUNITY_COLLAGE`); the sign-in, sign-up, verify and reset-password backdrop (`AUTH_PHOTO` in `components/auth/AuthShell.tsx`); sample live-music events (`LIVE_MUSIC_PHOTOS`); the demo's Static Collective profile cover (`SAMPLE_COVERS` in `lib/sample-organisers.ts`) | [Hands sifting through vinyl records in a store](https://unsplash.com/photos/hands-sifting-through-vinyl-records-in-a-store-ogeQkALj3Hg) | `photo-1761098281103-51bf33e39d7f` | Dmytro Yarish, <https://unsplash.com/@dmytro_yarish> | One hand and sleeve only; no face (n) | None. Cropped to the lower half of the photo so the crate's band-name divider cards are out of frame | `05ac85823c196857463b716427065a408416fba6a7f6fac03033900a4d5ae52d` |
| `gallery-opening.jpg` (724×522) | /community hero collage (`COMMUNITY_COLLAGE`); the home's Find your people Art scene card when it has no lead event photo (`COMMUNITY_SCENES` filler in `components/home/home-content.ts`); sample art events, `southbank-sketch-salon` | [People standing in front of paintings](https://unsplash.com/photos/people-standnig-in-front-of-paintings-kOvOmb9946Y) | `photo-1579281377071-7a589cc8c3e8` | Frank R, <https://unsplash.com/@frank041985> | Five visitors, small and far away (n) | Framed photographs on the walls, too small to make out; no logos | `c9a2656754ba714c9a9c56f44aeb739d533907227b8159444d10103238d3f79e` |
| `street-market.jpg` (1440×1440) | /events "After dark" guide card (`HOME_GUIDE`), the home's organiser banner (`HOME_CREATORS`), /community's hero collage and Scenes by city photo (`COMMUNITY_COLLAGE`, `SCENES_PHOTO`), the For organisers hero (`ORGANISERS_HERO_PHOTO`); sample pop-up events, `brunswick-zine-fair`; the demo's Small Press Melbourne profile cover (`SAMPLE_COVERS`) | [A crowd of people standing around a market](https://unsplash.com/photos/a-crowd-of-people-standing-around-a-market-NRJxDAf70cc) (Queen Victoria Summer Night Market, Melbourne) | `photo-1569846567041-789685cd9e90` | Mitchell Luo, <https://unsplash.com/@mitchel3uo> | None in the crop: the square is taken from the top of the 6000×4000 original (festoon lights, market roof, CBD towers), so the crowd and a stall's branded tent are out of frame | None | `9c698d1e80e6d56431ba4a75a440bd14abe1dc122c40de0b48b1412a5f2104ff` |
| `vintage-market-stall.jpg` (760×507) | /community hero collage (`COMMUNITY_COLLAGE`); the home's Find your people Pop-ups scene card when it has no lead event photo (`COMMUNITY_SCENES` filler in `components/home/home-content.ts`); sample pop-up events, `laneway-projections-after-dark` | [A rack of clothes and shoes in a store](https://unsplash.com/photos/a-rack-of-clothes-and-shoes-in-a-store-JGtPrdnMgQc) | `photo-1637228393246-c38a4b3d2011` | Hugo Clément, <https://unsplash.com/@hugo_cmt> | None in the crop (the two shoppers at the photo's edges were cropped out) | None legible (clothes and shoes, no visible labels) | `0fd92f58662ff42d2cf273173d0a812827f61adfbb9d03a8c02ea819ca0203e3` |
| `record-shop-dj.jpg` (1080×720) | Sample live-music events, `neon-static` (demo only); /community hero collage (`COMMUNITY_COLLAGE`); the home's Find your people Live music scene card when it has no lead event photo (`COMMUNITY_SCENES` filler in `components/home/home-content.ts`); the decorative backdrop of the event page's "Who's going?" card (`CARD_PHOTO` in `components/whos-going/WhosGoingCard.tsx`, dimmed under a gradient); the demo's Low End Theory Sound profile cover (`SAMPLE_COVERS`) | [DJ at work (silhouette at a red-lit DJ controller)](https://unsplash.com/photos/selective-focus-silhouette-photography-of-man-playing-red-lighted-dj-terminal-YrtFlrLo2DQ) | `photo-1470225620780-dba8ba36b745` | Marcela Laskoski, <https://unsplash.com/@marcelalaskoski> | A silhouetted hand only (n) | None legible | `f6a5ac42e335f5a4e6ff46e3939874a56caaa99705ca311a34a515b775e0adb7` |
| `jazz-drummer.webp` (768×512) | Sample live-music events, `fitzroy-poetry-and-noise` (demo only) | [Person playing trumpet during night time](https://unsplash.com/photos/person-playing-trumpet-during-night-time-A10y2Eq7OHY) | `photo-1511192336575-5a79af67a629` | Chris Bair, <https://unsplash.com/@chrisbair> | A hand and sleeve only; no face (n) | None legible. Subject changed from a drummer to a trumpet (warmer, reads as live jazz); the file name is kept so no code changes | `938be2bba5ce0ac8775a42466d38086629ad362bf2f825aff1fa7da4ee6d5e16` |
| `../email/organiser/meeting-hero.jpg` (1008×504; derived, not a new photo) | The organiser emails' hero photo, A1, A2 and B1 (`ORGANISER_MEETING_HERO_PATH` in `lib/server/onboarding-email.ts`), shown at 504×252 | Derived from `street-market.jpg` above (same source page) | `photo-1569846567041-789685cd9e90` | Mitchell Luo, <https://unsplash.com/@mitchel3uo> | None (as `street-market.jpg`) | None. A 1440×720 band of `street-market.jpg` (rows 360–1080: the towers and festoon lights) resized to 1008×504 with Pillow, the corners rounded (radius 32) onto black, JPEG quality 82, no metadata | `a7ad7461b8790cd6521fe2d684007952ccb1db1c24cd18f9c4adc5964514209f` |

All six (and the derived email crop): licence Unsplash License (<https://unsplash.com/license>), each photo page reads "Free to
use under the Unsplash License" (not Unsplash+); downloaded 8 Nov 2026; attribution not required.
If we ever credit them, use `Photo by <photographer> on Unsplash`.

## Brand photos (`public/brand/`)

| File | Used on the site | Source | People (identifiable?) | Logos / artworks visible | sha256 |
| --- | --- | --- | --- | --- | --- |
| `../brand/auth-smileys-party.jpg` (1200×1500) | Sign-in, sign-up, verify and reset-password backdrop's second photo, from 1024px (`AUTH_PHOTO_PAIR[1]` in `components/auth/AuthShell.tsx`) | Sheltüh brand photo supplied by the owner on 12 Dec 2026, with the orange Ü smiley drawn over the main subject's face; resized from 1600×2000, no metadata | Main subject covered by the smiley; **a second person in the background is identifiable** (y) | A graphic on a T-shirt; a crest on a polo | `09e18d29f2930316eaae84f0fe543f28d196c9a9357e7a21074a75f407cc6b4d` |
| `../brand/auth-smileys-street.jpg` (1200×1500) | Sign-in, sign-up, verify and reset-password backdrop, the band below 1024px (`AUTH_PHOTO_PAIR[0]` / `AUTH_PHOTO`); the app's opening page (App v8 A1's photo; an identical copy at `mobile/assets/images/opening-street.jpg`) | As above | Main subject covered by the smiley; **a passer-by is identifiable** (y) | "ALLS" on a cap; a shop sign | `5d9014be3cc6097b513e148071cc1629965c185ae81b44d2b3c25171d9e0dcfb` |

**Rights:** owner-supplied. Before deploying, the owner confirms they hold the photographer's
licence and a model release (or consent) for everyone identifiable, including the background people.

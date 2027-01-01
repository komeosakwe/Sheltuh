# Motion and visuals (web)

The owner's picks of 31 Dec 2026 from the motion options board, as built on the website. They take priority over
older lines in other `docs/design/` specs, which now point here. App-only spots (08 pressing a card, 09 tab bar,
11 sheets) live in the app.

## Rules

- CSS only, `transform` and `opacity` only, no bounce, no new dependencies.
- Every movement sits behind `prefers-reduced-motion: no-preference`. With reduced motion: a fade of 100ms at most
  (`--motion-reduced`) or a colour change for Save, I'm going and the check-in stamp; nothing animates anywhere else.
- Never on the largest paint: a `priority` image never waits or fades, and nothing holds the first screen.

## Tokens (`app/globals.css`)

| Token | Value | Use |
| --- | --- | --- |
| `--motion-press` | 100ms | presses |
| `--motion-quick` | 150ms | Save, photo fade, stamp, pin scale |
| `--motion-base` | 200ms | I'm going, map card |
| `--motion-mark` | 400ms | the dots joining |
| `--motion-moment` | 600ms | a moment's whole sequence |
| `--motion-reduced` | 100ms | the reduced-motion fade |
| `ease-settle` | `cubic-bezier(0.2, 0.7, 0.2, 1)` | arrivals |
| `ease-move` | `cubic-bezier(0.2, 0, 0, 1)` | page push |
| `ease-breathe` | `cubic-bezier(0.45, 0, 0.55, 1)` | slow loops (none on the web yet) |

## Spots

- **You're in** (`BookedSharePrompt`): the two dots fade in apart and join (`dots-arrive dots-join`, 400ms from
  150ms); the heading and details rise together at 200ms. The mark is drawn joined, so with reduced motion (or
  without CSS) it is simply joined, and nothing animates.
- **Save** (`SaveButton`, `HeartIcon`): only on the tap that saves, the heart's fill settles from 60% scale over
  150ms (`heart-settle`). Loading a saved heart never animates. Reduced: a 100ms fade of the fill.
- **I'm going** (`GoingFaces`, `WhosGoing`, `WhosGoingCard`): on opt-in your square slides in from the left
  (`going-you-in`, 200ms) and the faces after it shift one place (`going-shift`); the count shifts too, but only
  where the row actually got wider (`stackGrew`). Reduced: your square fades in, nothing slides. The numeral changes
  at once (no count-up).
- **Late photo** (`EventArt`): a non-priority photo that isn't loaded when it mounts waits transparent over the
  grey placeholder and fades in over 150ms when it loads (`data-art-wait` / `data-art-fade`). Cached photos and
  `priority` photos show at once.
- **Event is live** (`PublishOutcomeView`): only for Published (never In review), the dots join beside the heading
  and, under View your event page, the event's card rises (`rise`) as buyers will see it (inert, captioned "How it
  looks in listings").
- **Waiting**: the event feeds and /saved show a flat `bg-surface` skeleton of the final shape, no shimmer and no
  progress bar; the summary line keeps its space so nothing shifts. The placeholders are the real cards' parts at their
  real line heights (`EventCardPlaceholder`: 318px at 375, 322px at 1440, as a typical card; `SavedLoading`: 328px,
  as a saved card), two rows of them, so what follows is below the fold. /saved says its loading, then its result,
  in one status line that's always there (outside the busy skeleton).
- **Check-in stamp** (`FullTicket`): the stamp fades in as the QR dims, and its dots (in place of the ✓) join from
  100ms. The web ticket only learns of a check-in when it renders (it doesn't poll), so this plays whenever a
  checked-in ticket opens. Reduced: a 100ms fade, the dots joined.
- **Map card** (`SceneMapEventCard`): the selected event's card grows (from 85% and transparent, 200ms) out of
  where its pin lands: the map's middle for a selection that recentres the map (it flies the pin there), or, for the
  one Near me opened (no recentre), the pin or its cluster where it is, if that's inside the map as shown; else the
  card's own bottom middle (`pinLanding`). Each pin chosen grows a new card; the phone sheet's height is measured from
  its layout box (not its shrunk first frame), per sheet. Reduced: it
  appears at once. The pin's own selected scale uses 150ms `ease-settle`.
- **Card to page**: an event card's link carries the `push` view transition type; the event page's
  `ViewTransition` boundary (`components/events/EventPageTransition.tsx`) lets React run that navigation as a view
  transition, and the CSS slides the new page in from the right (250ms `ease-move`) while the old drifts a quarter
  left, under a still header. Every other navigation, reduced motion, and browsers without view transition types
  (Firefox) cut. Soft navigations only, so it never touches a first load's largest paint.

## Visuals

- **Poster fallback** (`EventArt`, `scene`): an event without a photo shows its scene word (FASHION, MUSIC...)
  repeated in Bootzy in the poster's colour, cropped by the frame (a two-word scene kept whole: "POP UPS · POP UPS"). The
  white Save and Share squares over it carry a 1px ink edge. Map markers, ticket thumbnails and the home banner keep the
  patterns (the banner's slogan sits over its art, and the word would fight it). Bootzy is already embedded on this site under the owner's web licence (`app/fonts/bootzy/README.md`); the app waits for its own licence.
- **Ticket mark**: the two dots, top centre, on the ticket (already built: `data-ticket-mark`).
- **Empty states** (`EmptyState voice`): a short Bootzy statement (`display-m`, seven words at most, with its full
  stop), no mark: "No events yet.", "No events match your filters.", "Nothing loaded matches.", "Nothing saved yet.",
  "No tickets yet.". A heading where the results have no other.
- **Bands** (`InkBand`): "MUSIC ART FASHION CULTURE" in oversized white Bootzy on black (`display-l`, `display-xl` from
  1024px, lines set solid: 168px tall at 390, as the board), cropped, static, decorative (`aria-hidden`). Marketing pages only: the home and For organisers.

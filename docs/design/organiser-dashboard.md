# Organiser dashboard: Overview and Events

The owner's compact, mobile-first layout for `/dashboard` and `/dashboard/events` (27 Dec 2026). It replaces the card,
stat and spacing rules of Latte's FINAL frames (807:11407, 807:11451, 807:11772) on these two pages; their colours,
statuses and words stay. Tokens only: `border-surface-border` for the 1px card edges, `rounded-card` (16px) and
`rounded-control` (8px). What the numbers mean is in `docs/architecture.md`, "Organiser dashboard summaries".

## The frame on a phone (every organiser page)

- The white panel is the screen's full width (no 16px inset round it), so every page sits 16px from the edges.
- The tab row (`OrganiserTabs`) shows all six places from 375px: `dash-tab`, 14px Regular, the current one Bold with a
  2px underline. Bold is tracked in so the row doesn't move when the place changes. Below 375px, or with larger text, it
  scrolls sideways, fades where there's more, and opens on the current place.

## Event card (`components/dashboard/OrgEventCard.tsx`)

One card for both pages, horizontal at every width: 12px padding, 12px between its photo and words.

| Part | Rule |
| --- | --- |
| Photo | 72px square, 80 from 768px, radius 8, cropped to its focus point. No photo: the event's own generated art (`assignPoster`, by slug) |
| Title | Bold 16, two lines at most |
| Status | `StatusPill size="sm"`: 20px tall, Regular 12, at the title's right; under a title with no room beside it |
| Date · venue | Regular 14 Instrument Sans, `text-muted`, whole (the owner's exception to Plex Mono for dates, 27 Dec 2026) |
| Sales bar | 6px, decorative; none for an event sold on another site |
| Payouts line | A paid draft without payouts, Events tab only; its link is pressed on its own |
| Foot | Left: sales and revenue, or Sheltüh's note, or what a review takes. Right: Manage, Continue, View or Fix and resubmit → |

The card's one link is laid over the whole card, at its size. Browsers scroll to the focused link, so a link only as big
as the action's words left the rest of the card under the sticky header; keep the link the card's size. The drafts bar
works the same way.

Cards are one across, 12px apart, and two across where the page's own column is 672px or more (a container query, so
the open or closed side panel counts).

## Events

- Head: "Your events" (28px, 32 from 768px), its line, and + Create event under them (at the right from 640px).
- Filters (`events/EventFilterRow.tsx`): one row at every width. It scrolls sideways where it doesn't fit, without a
  scrollbar, fading at an edge that has more; the chosen filter is brought into view. Each is a 44px target round a 32px
  chip with 8px sides (12 from 768px), so five short counts fit at 390. In Dark the chosen one is white.

## Overview

- Greeting: `dash-greeting`, Bold 24 (28 from 768px), the date 4px under it. Parts are 20px apart, 24 from 768px.
- Stats: three cards equal in width and height whatever the label or number. The numbers are 20px (24 from 768px), or
  smaller, all three alike, when the longest wouldn't fit. With large text they drop to fewer a row.
- Upcoming events, none: `DashEmptyState compact`, "Live events and their sales will appear here.", with the orange
  Create event (a new organiser's is in the steps above).
- Drafts bar: 48px, with a 1px edge in Dark.
- Loading: grey blocks where each of these will be.

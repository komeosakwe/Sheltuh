[Architecture index](README.md)

## Dates of the same event

The same event on several dates, or in several cities, is one card in every
list, and its page offers the other dates. It's worked out from the events
themselves: no table, no step for the organiser (`lib/auto-event-groups.ts`
is the rule, `lib/server/event-groups.ts` applies it). Each date stays its own
event, with its own page, address, tickets, orders and payouts.

**The rule**: published events by the same organiser whose titles are the
same, ignoring case, spaces and trailing punctuation, or are the same once a
place at the end is left off, if it's that event's own: its suburb, its
state's capital, or its state ("Fashion Thrift Society Perth" in WA with
"Fashion Thrift Society Canberra" in the ACT). Never different organisers,
never a similar title: "Night 1" and "Night 2" stay apart. "Taste of Sydney"
keeps its place: what's left wouldn't be a name.

**The API**: `PublicEvent.group` `{id, moreDates, title?, cities?}` on the
feed, trending, an organiser profile's upcoming events and followed
organisers' events; the single event also has `dates`, soonest first.
`moreDates` counts the other dates that are published and haven't ended, so a
draft is never revealed. `title` is the shared name, only when the dates'
titles differ, there's another date to come, and what's left is a name ("We
Love Perth" keeps its full title on the card, though its dates still share
one). `cities` is there only when every date is in a different
state, when the number is certain. An event with no other date has no `group`.
**Lists stay one item per event** (the phone app and paging rely on it): a
client that shows one card per `group.id` folds what it has loaded. The group
always comes from all the organiser's dates, in one more query for the page
(`events_organiser_created_idx`), never from the page itself, so `id` and the
counts are the same on every page and filter. Same CDN windows as before.
**Grouping is optional**: if that query fails or takes over 2 seconds
(`EVENT_GROUPS_TIMEOUT_MS`, which cancels it), the events are still answered,
without `group`, and the error is logged and reported to error tracking.
Favourites and member profiles don't carry `group`. In lists, an event
whose other dates all ended in the last `RECENT_EVENT_DAYS` has `moreDates` 0,
so /events, which lists those too, still shows one card.

**On the web**: `lib/event-group.ts` `onePerGroup` folds a list after its own
filters and sorting, so the card is the first date that matched. A sold-out
date gives way to the group's next one with tickets, but never to one in
another distance band or, with a saved state, another state. It folds /events,
/search, the home, /swipe, /community, Nearby's list, an organiser's upcoming
events, the event page's rows and the search suggestions. The map has one pin
per place (`onePerPlace`). Saved events, past events and link addresses are
still by date. The card says "5 dates" or "2 cities"
(`datesLabel`). The event page shows the date on screen as one card, which
opens the others under it as links (`components/events/EventDates.tsx`, a
native disclosure); it starts open when that date is sold out or has ended.
The feed's "Load more" reads past pages that hold only other dates of what's
shown (at most 10 a press). The demo's sample events are all one-offs, so
nothing groups there.


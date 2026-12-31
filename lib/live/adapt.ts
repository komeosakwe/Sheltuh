import type { PublicEvent } from "@/lib/api/public-events";
import { ageRestrictionLabel } from "@/lib/age-restriction";
import { DEFAULT_REFUND_POLICY } from "@/lib/refund-policy";
import type { SheltuhEvent } from "@/lib/types";
import { assignPoster } from "./assign-poster";

/** Maps a live API event onto the same shape the existing demo screens render. */
export function adaptPublicEvent(event: PublicEvent): SheltuhEvent {
  return {
    id: event.eventId,
    organiserId: event.organiserId,
    slug: event.slug,
    title: event.title,
    description: event.description,
    category: event.category,
    suburb: event.suburb,
    venueName: event.venueName,
    venueAddress: event.venueAddress,
    // Only with a venue location: the linked Google place (for directions, never resolved to coordinates) and
    // the organiser's own pin as `coordinates` (exact on our maps and in the Apple Maps link). Without a pin,
    // `coordinates` stays absent and the maps place the event at its suburb's centre, as before.
    ...(event.location
      ? {
          ...(event.location.placeId ? { venuePlaceId: event.location.placeId } : {}),
          venuePinned: !!event.location.pin,
          ...(event.location.pin ? { coordinates: { lat: event.location.pin.lat, lng: event.location.pin.lng } } : {}),
        }
      : {}),
    // Only when sent: absent means VIC / Australia/Melbourne, so an older payload adapts as before.
    ...(event.state ? { state: event.state } : {}),
    ...(event.timeZone ? { timeZone: event.timeZone } : {}),
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    // Only when set: an event without it adapts exactly as before.
    ...(event.lastEntryAt ? { lastEntryAt: event.lastEntryAt } : {}),
    organiserName: event.organiserName,
    // Only while the organiser has a logo (and is approved): absent means initials.
    ...(event.organiserLogoThumbUrl ? { organiserLogoThumbUrl: event.organiserLogoThumbUrl } : {}),
    // Only while the organiser is approved and has an address: absent means their page is linked by id.
    ...(event.organiserSlug ? { organiserSlug: event.organiserSlug } : {}),
    // Only on feed events with at least 3 going: absent means no count to show.
    ...(typeof event.goingCount === "number" ? { goingCount: event.goingCount } : {}),
    // Only with other dates: an event without them adapts exactly as before.
    ...(event.group
      ? {
          group: {
            id: event.group.id,
            moreDates: event.group.moreDates,
            ...(event.group.title ? { title: event.group.title } : {}),
            ...(event.group.cities ? { cities: event.group.cities } : {}),
            ...(event.group.dates ? { dates: event.group.dates.map((date) => ({ ...date })) } : {}),
          },
        }
      : {}),
    // Only when the host switched Who's Going off (absent means shown): its cards have no going row.
    ...(event.whosGoingShown === false ? { whosGoingShown: false } : {}),
    // Host card extras, only on the single-event route and only when set.
    ...(event.organiserWebsiteUrl ? { organiserWebsiteUrl: event.organiserWebsiteUrl } : {}),
    ...(event.organiserSocialLinks && Object.keys(event.organiserSocialLinks).length > 0
      ? { organiserSocialLinks: { ...event.organiserSocialLinks } }
      : {}),
    ...(event.organiserBio ? { organiserBio: event.organiserBio } : {}),
    poster: assignPoster(event.slug),
    imageUrl: event.imageUrl,
    // Only with a focus point: an event without one adapts exactly as before.
    ...(event.imageFocus ? { imageFocus: { x: event.imageFocus.x, y: event.imageFocus.y } } : {}),
    // Only when the banner shows the whole photo: an event without it adapts exactly as before.
    ...(event.bannerFit === "whole" ? { bannerFit: "whole" as const } : {}),
    // Only on the single event, and only with extra photos.
    ...(event.extraPhotos?.length
      ? {
          extraPhotos: event.extraPhotos.map(({ photoId, url, description }) => ({
            photoId,
            url,
            ...(description ? { description } : {}),
          })),
        }
      : {}),
    // Only with rows: an event without them adapts exactly as before.
    ...(event.beforeYouGo?.length ? { beforeYouGo: event.beforeYouGo.map(({ label, value }) => ({ label, value })) } : {}),
    // The code as the page shows it ("18+", "All ages"; ageTagLabel reads it): only when set.
    ...(ageRestrictionLabel(event.ageRestriction) ? { ageRestriction: ageRestrictionLabel(event.ageRestriction) } : {}),
    // Only on the single event, and only with sections: copied, each section with its own keys only.
    ...(event.sections?.length
      ? {
          sections: event.sections.map((section) => {
            switch (section.type) {
              case "links":
                return { type: "links" as const, items: section.items.map(({ label, url }) => ({ label, url })) };
              case "lineup":
                return {
                  type: "lineup" as const,
                  items: section.items.map(({ name, detail }) => (detail !== undefined ? { name, detail } : { name })),
                };
              case "playlist":
                return { type: "playlist" as const, url: section.url };
              case "custom":
                return { type: "custom" as const, title: section.title, body: section.body };
            }
          }),
        }
      : {}),
    // The listing fields, each only when set: an event without them adapts exactly as before.
    ...(event.city ? { city: event.city } : {}),
    ...(event.summary ? { summary: event.summary } : {}),
    ...(event.accessDetails ? { accessDetails: event.accessDetails } : {}),
    ...(event.postcode ? { postcode: event.postcode } : {}),
    // Only with a clip: an event without one adapts exactly as before.
    ...(event.clip
      ? {
          clip: {
            url: event.clip.url,
            durationMs: event.clip.durationMs,
            width: event.clip.width,
            height: event.clip.height,
            description: event.clip.description,
          },
        }
      : {}),
    // Only the fields the UI knows: what's left comes from the server's own
    // `soldOut` / `remaining` (shown only at 10 or fewer), never worked out here.
    ticketTypes: event.ticketTypes.map((ticket) => ({
      id: ticket.id,
      name: ticket.name,
      ...(ticket.description !== undefined ? { description: ticket.description } : {}),
      priceCents: ticket.priceCents,
      feePolicy: ticket.feePolicy,
      quantityAvailable: ticket.quantityAvailable,
      ...(ticket.soldOut === true ? { soldOut: true } : {}),
      ...(typeof ticket.remaining === "number" ? { remaining: ticket.remaining } : {}),
      ...(ticket.seated === true ? { seated: true as const } : {}),
      ...(ticket.opensAfterPrevious === true ? { opensAfterPrevious: true } : {}),
      // Group tickets: only above 1 (a single ticket's shape is unchanged).
      ...(typeof ticket.admits === "number" && ticket.admits > 1 ? { admits: ticket.admits } : {}),
      ...(ticket.opensAfter ? { opensAfter: { ticketTypeId: ticket.opensAfter.ticketTypeId, name: ticket.opensAfter.name } } : {}),
    })),
    // An external event's stock isn't known, so it's never sold out here.
    ...(event.soldOut === true && event.ticketingMode !== "external" ? { soldOut: true } : {}),
    ticketingMode: event.ticketingMode ?? "sheltuh",
    // Reserved seating: only the map's version (the seat page loads the map itself).
    ...(event.seating && event.ticketingMode !== "external" ? { seating: { version: event.seating.version } } : {}),
    // Sheltüh-ticketed only (an external event's ticketing site has its own terms); days only for days_before.
    ...(event.ticketingMode !== "external"
      ? {
          refundPolicy: event.refundPolicy ?? DEFAULT_REFUND_POLICY,
          ...(event.refundPolicy === "days_before" && typeof event.refundDays === "number"
            ? { refundDays: event.refundDays }
            : {}),
        }
      : {}),
    ...(event.ticketingMode === "external"
      ? {
          externalTicketUrl: event.externalTicketUrl,
          externalFree: event.externalFree === true,
          ...(typeof event.externalPriceFromCents === "number" ? { externalPriceFromCents: event.externalPriceFromCents } : {}),
          externalProvider: event.externalProvider ?? null,
        }
      : {}),
  };
}

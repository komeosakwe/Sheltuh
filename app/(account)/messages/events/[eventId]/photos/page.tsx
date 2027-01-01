import type { Metadata } from "next";
import EventAlbumPage from "@/components/event-album/EventAlbumPage";

export const metadata: Metadata = { title: "Event photos — Sheltüh" };

/**
 * /messages/events/[eventId]/photos: an event's photo album, full width (MessagesFrame leaves the conversation list
 * out). `?event=` is the event's slug, for its title and date; `?photo=` opens the viewer on a photo.
 */
export default async function EventAlbumRoute({ searchParams, params }: PageProps<"/messages/events/[eventId]/photos">) {
  const { eventId } = await params;
  const { event, photo } = await searchParams;
  return (
    <EventAlbumPage
      eventId={eventId}
      slug={typeof event === "string" ? event : undefined}
      photoId={typeof photo === "string" ? photo : undefined}
    />
  );
}

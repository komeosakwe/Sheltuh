import type { Metadata } from "next";
import EventChatPage from "@/components/event-chat/EventChatPage";

export const metadata: Metadata = { title: "Event chat — Sheltüh" };

/**
 * /messages/events/[eventId]: an event's group chat, beside the conversation list (MessagesFrame). `?event=` is the
 * event's slug, for its title, date and image (components/event-chat/shared.ts eventChatHref).
 */
export default async function EventChatRoute({ params, searchParams }: PageProps<"/messages/events/[eventId]">) {
  const { eventId } = await params;
  const { event } = await searchParams;
  return <EventChatPage eventId={eventId} slug={typeof event === "string" ? event : undefined} />;
}

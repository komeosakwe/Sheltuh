"use client";

import DemoNotice from "@/components/DemoNotice";
import { chatFeatureOn, eventAlbumHref, eventChatHref } from "@/components/event-chat/shared";
import MessagesGate from "@/components/messages/MessagesGate";
import BackLink from "@/components/ui/BackLink";
import { eventAlbumViewingEnabled } from "@/lib/event-album-flag";
import EventAlbum from "./EventAlbum";

/**
 * /messages/events/[eventId]/photos: the album (live or demo) behind the messages pages' front door (MessagesGate: the
 * demo, signing in, keyed by account). With the web's chat or album viewing flag off there are no photos to show, and
 * nothing calls the album's API.
 */
export default function EventAlbumPage({ eventId, slug, photoId }: { eventId: string; slug?: string; photoId?: string }) {
  const back = <BackLink href={eventChatHref(eventId, slug)}>Back to the chat</BackLink>;
  return (
    <MessagesGate
      returnTo={eventAlbumHref(eventId, slug, photoId)}
      pageTitle="Photos"
      demo={
        <div className="flex flex-col items-start gap-6">
          {back}
          <h1 className="heading-page">Photos</h1>
          <DemoNotice>Photos aren&rsquo;t available in this demo.</DemoNotice>
        </div>
      }
    >
      {(getToken) =>
        chatFeatureOn() && eventAlbumViewingEnabled() ? (
          <EventAlbum key={eventId} eventId={eventId} slug={slug} getToken={getToken} initialPhotoId={photoId} />
        ) : (
          <div className="flex flex-col items-start gap-6">
            {back}
            <h1 className="heading-h4">These photos aren&rsquo;t available</h1>
          </div>
        )
      }
    </MessagesGate>
  );
}

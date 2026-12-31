"use client";

import DemoEventChat from "./DemoEventChat";
import EventChat from "./EventChat";
import { chatFeatureOn, eventChatHref } from "./shared";
import MessagesGate from "@/components/messages/MessagesGate";
import { THREAD_STATE_CLASS } from "@/components/messages/shared";

/**
 * /messages/events/[eventId]: the chat (live or demo) behind the messages pages' front door (MessagesGate: the demo,
 * signing in, keyed by account). With the web's flag off there's no chat to show.
 */
export default function EventChatPage({ eventId, slug }: { eventId: string; slug?: string }) {
  return (
    <MessagesGate
      returnTo={eventChatHref(eventId, slug)}
      frameClassName={THREAD_STATE_CLASS}
      pageTitle="Event chat"
      demo={<DemoEventChat />}
    >
      {(getToken) =>
        chatFeatureOn() ? (
          <EventChat key={eventId} eventId={eventId} slug={slug} getToken={getToken} />
        ) : (
          <div className={THREAD_STATE_CLASS}>
            <h1 className="heading-h4">This chat isn&rsquo;t available</h1>
          </div>
        )
      }
    </MessagesGate>
  );
}

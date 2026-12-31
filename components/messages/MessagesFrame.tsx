"use client";

import { usePathname, useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import AccountPageHead from "@/components/account/AccountPageHead";
import BackLink from "@/components/ui/BackLink";
import DemoInbox from "./DemoInbox";
import Inbox from "./Inbox";
import { InboxSyncProvider } from "./InboxSync";
import MessagesGate from "./MessagesGate";
import { THREAD_STATE_CLASS } from "./shared";

/**
 * /messages and its conversations as one split view (Latte's Messages frames): the page title,
 * then the conversation list (cream, 280px from 768px, 360px from 1280px) beside the open
 * conversation, which is the page (`children`: a thread, or on /messages a panel that says to
 * pick one). Below 768px it's one at a time: the title and list on /messages, only the conversation
 * under "All messages" on a conversation (useOneAtATimeFocus keeps the place). The list stays mounted while you
 * move between conversations, and reloads (InboxSync) when the open one changes something or you
 * move to another conversation or back to /messages. /messages/blocked is a page of its own.
 *
 * On /messages the title is the page's h1; on a conversation the other person's name is (the
 * thread's own heading), and the title is shown in the same style as a paragraph. Blocked members
 * is reached from Settings → Privacy (the frames have no link here).
 *
 * An event's chat (/messages/events/[eventId]) opens beside the list the same way, its row in the list's "Event
 * chats" group; its photos (…/photos) are a page of their own, as /messages/blocked is.
 */
/** The open conversation's id from its URL segment; a malformed escape is kept as it is rather than throwing. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Below 768px opening a conversation hides the list, and going back hides the conversation, each
 * with the link that was just pressed. Opening moves focus to "All messages" above the conversation;
 * going back, to that conversation's row (or the page's title, if it has gone from the list). From
 * 768px, where both stay on screen, focus is left alone; so is a page that opens on a conversation.
 */
function useOneAtATimeFocus(selectedId: string | null, selectedEventId: string | null) {
  const frameRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // A conversation and an event chat are told apart: "c:" or "e:" and the id.
  const openKey = selectedId ? `c:${selectedId}` : selectedEventId ? `e:${selectedEventId}` : null;
  const previousId = useRef(openKey);
  /** The open conversation was shown on its own (its back link was on screen). */
  const alone = useRef(false);

  useEffect(() => {
    const backLink = frameRef.current?.querySelector<HTMLElement>("[data-back-to-messages] a");
    const from = previousId.current;
    const wasAlone = alone.current;
    previousId.current = openKey;
    alone.current = Boolean(backLink?.getClientRects().length);
    if (from === openKey) return;
    if (openKey) {
      if (alone.current) backLink?.focus({ preventScroll: true });
      return;
    }
    if (!wasAlone || !from) return;
    const [kind, id] = [from.slice(0, 1), from.slice(2)];
    const rows = Array.from(frameRef.current?.querySelectorAll<HTMLElement>(kind === "c" ? "[data-conversation-id]" : "[data-event-chat-id]") ?? []);
    const row = rows
      .find((el) => (kind === "c" ? el.dataset.conversationId : el.dataset.eventChatId) === id)
      ?.querySelector<HTMLElement>("a");
    (row ?? titleRef.current)?.focus();
  }, [openKey]);

  return { frameRef, titleRef };
}

export default function MessagesFrame({ children }: { children: ReactNode }) {
  // Null outside the App Router (a component test, as useSelectedLayoutSegment was), though its type doesn't say so.
  const segments: readonly string[] = useSelectedLayoutSegments() ?? [];
  const segment = segments[0] ?? null;
  const pathname = usePathname() ?? "/messages";
  const eventChat = segment === "events";
  const selectedEventId = eventChat && segments[1] ? decodeSegment(segments[1]) : null;
  const selectedId = segment && segment !== "blocked" && !eventChat ? decodeSegment(segment) : null;
  const open = selectedId !== null || selectedEventId !== null;
  const { frameRef, titleRef } = useOneAtATimeFocus(selectedId, selectedEventId);
  // Pages of their own, full width: blocked members, and an event's photos (a contact sheet needs the width).
  if (segment === "blocked" || (eventChat && segments[2] === "photos")) return children;

  const split = (list: ReactNode) => (
    <div className="group/split flex flex-col gap-4 md:flex-row md:items-start">
      {/* No box of its own; it hides the list below 768px while a conversation is open. */}
      <div data-conversation-list="" className={open ? "hidden md:contents" : "contents"}>
        {list}
      </div>
      {children}
    </div>
  );

  return (
    <InboxSyncProvider>
      {/* No box of its own: its parts sit in the page's column. */}
      <div ref={frameRef} className="contents">
        {open && (
          <div data-back-to-messages="" className="md:hidden">
            <BackLink href="/messages">All messages</BackLink>
          </div>
        )}
        <div className={open ? "hidden md:block" : undefined}>
          <AccountPageHead
            as={open ? "p" : "h1"}
            title="Messages"
            titleRef={titleRef}
            intro="Chat with people going to the same events."
          />
        </div>
        <MessagesGate
          returnTo={pathname}
          frameClassName={THREAD_STATE_CLASS}
          pageTitle={selectedId ? "Conversation" : selectedEventId ? "Event chat" : undefined}
          demo={split(<DemoInbox selectedId={selectedId} />)}
        >
          {(getToken) => split(<Inbox getToken={getToken} selectedId={selectedId} selectedEventId={selectedEventId} />)}
        </MessagesGate>
      </div>
    </InboxSyncProvider>
  );
}

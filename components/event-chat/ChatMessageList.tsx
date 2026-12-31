"use client";

import type { ReactNode, Ref } from "react";
import type { EventChatMessage } from "@/lib/api/types";
import type { ChatRow, PendingMessage } from "@/lib/event-chat-view";
import { formatEventTime } from "@/lib/format";
import { initialsFor } from "@/lib/initials";
import { AlertIcon, MoreIcon } from "./ChatIcons";
import ChatMenu, { type ChatMenuItem } from "./ChatMenu";
import { CHAT_TEXT_BUTTON_CLASS } from "./shared";

const BUBBLE_CLASS = "flex w-fit min-w-0 max-w-[min(100%,24.5rem)] flex-col gap-1 rounded-card px-4 py-3";
const MORE_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground lg-fine:size-10 pointer-fine:opacity-0 pointer-fine:group-hover/message:opacity-100 pointer-fine:group-focus-within/message:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100";

/** What the list asks its owner for: the More menu's items, and the actions under your unsent messages and hidden ones. */
export interface ChatListHandlers {
  menuFor: (message: EventChatMessage) => ChatMenuItem[];
  pendingMenuFor: (pending: PendingMessage) => ChatMenuItem[];
  onRetry: (pending: PendingMessage) => void;
  onEdit: (pending: PendingMessage) => void;
  onDiscard: (pending: PendingMessage) => void;
  onUnhide: (message: EventChatMessage) => void;
}

/**
 * The chat's messages, oldest first (docs/design/event-chat.md §5.4, §5.5): runs of bubbles as the DM's
 * MessageList draws them (yours on the right in black, others' on the left on `surface`), the sender's name over a
 * run's first bubble (a host's with the two dots and "Host"), the time inside its last, a 32 square beside it, and a
 * More button beside every bubble. Day breaks and the event's start and end between them. Plain text, never HTML;
 * only a host's https links are links. Each message is focusable (tabIndex -1) so focus can be moved to it, and
 * starts with who sent it for screen readers. No `role="log"`: it would read every poll.
 */
export default function ChatMessageList({
  rows,
  eventTitle,
  timeZone,
  hostLogoUrl,
  listRef,
  newIds,
  handlers,
}: {
  rows: ChatRow[];
  eventTitle: string;
  timeZone: string;
  /** The host's logo, beside their messages (a round thumb); initials without one. */
  hostLogoUrl?: string;
  listRef?: Ref<HTMLOListElement>;
  /** Messages that just arrived while the reader was at the end: they fade in. */
  newIds: ReadonlySet<string>;
  handlers: ChatListHandlers;
}) {
  return (
    <ol ref={listRef} aria-label={`Messages in the ${eventTitle} chat`} className="flex flex-col">
      {rows.map((row) => {
        if (row.kind === "day" || row.kind === "moment") {
          return (
            <li key={row.key} className="mt-6 mb-2 first:mt-0">
              <div role="separator" aria-label={row.label} className="flex items-center gap-3 font-mono text-xs leading-4 text-muted">
                <span aria-hidden="true" className="h-px flex-1 bg-surface-border" />
                <span aria-hidden="true">{row.label}</span>
                <span aria-hidden="true" className="h-px flex-1 bg-surface-border" />
              </div>
            </li>
          );
        }
        const spacing = row.first ? "mt-4 first:mt-0" : "mt-1";
        if (row.kind === "pending") {
          return (
            <PendingItem key={row.key} pending={row.pending} className={spacing} handlers={handlers} />
          );
        }
        const message = row.message;
        return message.fromYou ? (
          <OwnItem
            key={row.key}
            message={message}
            last={row.last}
            className={`${spacing} ${newIds.has(message.messageId) ? "fade-in" : ""}`}
            timeZone={timeZone}
            handlers={handlers}
          />
        ) : (
          <OthersItem
            key={row.key}
            message={message}
            first={row.first}
            last={row.last}
            className={`${spacing} ${newIds.has(message.messageId) ? "fade-in" : ""}`}
            timeZone={timeZone}
            hostLogoUrl={hostLogoUrl}
            handlers={handlers}
          />
        );
      })}
    </ol>
  );
}

function Time({ iso, timeZone, className }: { iso: string; timeZone: string; className: string }) {
  return (
    <time dateTime={iso} className={`font-mono text-xs leading-4 ${className}`}>
      {formatEventTime(iso, timeZone)}
    </time>
  );
}

function MoreButton({ name, items, align }: { name: string; items: ChatMenuItem[]; align: "start" | "end" }) {
  if (items.length === 0) return null;
  const label = name === "You" ? "More actions for your message" : `More actions for ${name}’s message`;
  return (
    <ChatMenu
      label="Message options"
      items={items}
      align={align}
      buttonClassName={MORE_CLASS}
      buttonLabel={label}
      buttonData="message-more"
      buttonContent={<MoreIcon />}
    />
  );
}

/** A host's https links as links (underlined, opening in a new tab); everything else, and every member's text, as text. */
function MessageText({ body, links }: { body: string; links: boolean }) {
  if (!links) return <>{body}</>;
  const parts: ReactNode[] = [];
  const pattern = /https:\/\/[^\s<>"]+/g;
  let last = 0;
  for (const match of body.matchAll(pattern)) {
    const start = match.index ?? 0;
    // Trailing punctuation belongs to the sentence, not the link.
    const url = match[0].replace(/[.,;:!?)\]]+$/, "");
    parts.push(body.slice(last, start));
    parts.push(
      <a key={start} href={url} target="_blank" rel="noopener noreferrer nofollow ugc" className="underline underline-offset-4 hover:decoration-2">
        {url}
      </a>,
    );
    last = start + url.length;
  }
  parts.push(body.slice(last));
  return <>{parts}</>;
}

function Avatar({ message, hostLogoUrl }: { message: EventChatMessage; hostLogoUrl?: string }) {
  if (message.sender.isHost && hostLogoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- a 32px thumb from the API, as Who's Going's faces
    return <img src={hostLogoUrl} alt="" aria-hidden="true" className="size-8 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span aria-hidden="true" className="label-tag flex size-8 shrink-0 items-center justify-center rounded-control bg-surface text-foreground">
      {initialsFor(message.sender.displayName)}
    </span>
  );
}

function HostMark() {
  return (
    <span className="inline-flex items-center gap-1 text-foreground">
      <span aria-hidden="true" className="flex gap-0.5">
        <span className="size-1 rounded-[1px] bg-signal" />
        <span className="size-1 rounded-[1px] bg-signal" />
      </span>
      <span aria-hidden="true">Host</span>
    </span>
  );
}

function OthersItem({
  message,
  first,
  last,
  className,
  timeZone,
  hostLogoUrl,
  handlers,
}: {
  message: EventChatMessage;
  first: boolean;
  last: boolean;
  className: string;
  timeZone: string;
  hostLogoUrl?: string;
  handlers: ChatListHandlers;
}) {
  const { sender } = message;
  const hidden = message.hidden === true;
  return (
    <li
      data-message-id={message.messageId}
      tabIndex={-1}
      className={`group/message flex flex-col gap-1 self-start outline-offset-2 ${className}`.trim()}
    >
      <div className="flex items-end gap-2">
        <span className="flex w-8 shrink-0 items-end self-stretch">{last && <Avatar message={message} hostLogoUrl={hostLogoUrl} />}</span>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="sr-only">
            {sender.displayName}
            {sender.isHost ? ", host" : ""}:
          </span>
          {first && (
            <p aria-hidden="true" className={`label-tag flex flex-wrap items-center gap-2 ${sender.isHost ? "text-foreground" : "text-muted"}`}>
              <span>{sender.displayName}</span>
              {sender.isHost && <HostMark />}
            </p>
          )}
          <div className="flex min-w-0 items-center gap-1">
            <div className={`${BUBBLE_CLASS} ${hidden ? "border border-surface-border text-muted" : "bg-surface text-foreground"}`}>
              <p className="body-s max-w-full break-words whitespace-pre-wrap">
                <MessageText body={message.body} links={sender.isHost && !hidden} />
              </p>
              {last && <Time iso={message.sentAt} timeZone={timeZone} className="text-muted" />}
            </div>
            <MoreButton name={sender.displayName} items={handlers.menuFor(message)} align="end" />
          </div>
        </div>
      </div>
      {hidden && (
        <div className="flex flex-wrap items-center gap-x-3 pl-10">
          <p className="font-mono text-xs leading-4 text-muted">Hidden from members.</p>
          <button type="button" className={CHAT_TEXT_BUTTON_CLASS} onClick={() => handlers.onUnhide(message)}>
            Unhide<span className="sr-only"> {sender.displayName}’s message</span>
          </button>
        </div>
      )}
    </li>
  );
}

function OwnItem({
  message,
  last,
  className,
  timeZone,
  handlers,
}: {
  message: EventChatMessage;
  last: boolean;
  className: string;
  timeZone: string;
  handlers: ChatListHandlers;
}) {
  const hidden = message.hidden === true;
  return (
    <li
      data-message-id={message.messageId}
      tabIndex={-1}
      className={`group/message flex flex-col items-end gap-1 self-end outline-offset-2 ${className}`.trim()}
    >
      <span className="sr-only">You:</span>
      <div className="flex min-w-0 items-center justify-end gap-1">
        <MoreButton name="You" items={handlers.menuFor(message)} align="start" />
        <div
          className={`${BUBBLE_CLASS} items-end ${hidden ? "border border-surface-border text-muted" : "bg-foreground text-background"}`}
        >
          <p className="body-s max-w-full break-words whitespace-pre-wrap">
            <MessageText body={message.body} links={message.sender.isHost && !hidden} />
          </p>
          {last && <Time iso={message.sentAt} timeZone={timeZone} className={hidden ? "text-muted" : "text-disabled"} />}
        </div>
      </div>
      {hidden && (
        <div className="flex flex-wrap items-center justify-end gap-x-3">
          <p className="font-mono text-xs leading-4 text-muted">Hidden from members.</p>
          <button type="button" className={CHAT_TEXT_BUTTON_CLASS} onClick={() => handlers.onUnhide(message)}>
            Unhide<span className="sr-only"> your message</span>
          </button>
        </div>
      )}
    </li>
  );
}

const PENDING_TIME: Record<"sending" | "offline" | "waiting", string> = {
  sending: "Sending…",
  offline: "Waiting for connection",
  waiting: "Waiting to send",
};
const PENDING_SAID: Record<PendingMessage["status"], string> = {
  sending: ", sending",
  offline: ", waiting to send",
  waiting: ", waiting to send",
  failed: ", not sent",
  refused: ", not sent",
};

function PendingItem({ pending, className, handlers }: { pending: PendingMessage; className: string; handlers: ChatListHandlers }) {
  const status = pending.status;
  const problem = status === "failed" || status === "refused";
  const timeText = status === "failed" || status === "refused" ? null : PENDING_TIME[status];
  return (
    <li
      data-pending-id={pending.clientId}
      data-pending-status={pending.status}
      tabIndex={-1}
      className={`group/message flex flex-col items-end gap-1 self-end outline-offset-2 ${className}`.trim()}
    >
      <div className="flex min-w-0 items-center justify-end gap-1">
        {problem && <MoreButton name="You" items={handlers.pendingMenuFor(pending)} align="start" />}
        <div className={`${BUBBLE_CLASS} items-end bg-foreground text-background`}>
          <p className="body-s max-w-full break-words whitespace-pre-wrap">
            <span className="sr-only">You: </span>
            {pending.body}
            <span className="sr-only">{PENDING_SAID[pending.status]}</span>
          </p>
          {timeText && (
            <p aria-hidden="true" className="font-mono text-xs leading-4 text-disabled">
              {timeText}
            </p>
          )}
        </div>
      </div>
      {problem && (
        <div className="flex max-w-full flex-wrap items-center justify-end gap-x-3 text-danger">
          <p className="body-s flex items-center gap-1">
            {pending.status === "failed" && <AlertIcon className="size-4 shrink-0" />}
            {pending.status === "failed" ? "Not sent." : pending.error}
          </p>
          <span className="flex gap-2 text-foreground">
            {pending.status === "failed" ? (
              <button type="button" className={CHAT_TEXT_BUTTON_CLASS} onClick={() => handlers.onRetry(pending)}>
                Try again
              </button>
            ) : (
              <button type="button" className={CHAT_TEXT_BUTTON_CLASS} onClick={() => handlers.onEdit(pending)}>
                Edit
              </button>
            )}
            <button type="button" className={CHAT_TEXT_BUTTON_CLASS} onClick={() => handlers.onDiscard(pending)}>
              Delete
            </button>
          </span>
        </div>
      )}
    </li>
  );
}
